import { getPhoto, readPhoto } from '../photos.js'

const base = (service: string) =>
  'https://' +
  process.env.NHOST_SUBDOMAIN +
  '.' +
  service +
  '.' +
  process.env.NHOST_REGION +
  '.nhost.run/v1'

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
}
let access: Promise<{ token: string; expires: number }> | undefined

async function authenticate() {
  const response = await fetch(base('auth') + '/signin/email-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({
      email: process.env.JOURNAL_EMAIL,
      password: process.env.JOURNAL_PASSWORD,
    }),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw Error('Unavailable')
  const { session } = await response.json()
  if (!session?.accessToken) throw Error('Unavailable')
  return {
    token: session.accessToken,
    expires: Date.now() + (session.accessTokenExpiresIn - 30) * 1000,
  }
}

// Resolve the photo through the owner's entry. Never accept a storage ID from the visitor.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const date = params.get('date')
  const fail = (status: number) => new Response(null, { status, headers })
  if (
    !date ||
    !/^2027-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    return fail(400)
  try {
    if (access && (await access).expires <= Date.now()) access = undefined
    const { token } = await (access ??= authenticate())
    const authorization = 'Bearer ' + token
    const result = await fetch(base('graphql'), {
      method: 'POST',
      headers: { authorization, 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        query:
          'query Memory($date:date!) {entries(where:{entry_date:{_eq:$date}},limit:1){comment photo_id s3_photo_id}}',
        variables: { date },
      }),
    })
    if (!result.ok) throw Error('Unavailable')
    const { data, errors } = await result.json()
    if (errors?.length) throw Error('Unavailable')
    const entry = data?.entries?.[0]
    if (!entry) return fail(404)
    if (params.has('view') && entry.s3_photo_id) {
      const comment = entry.comment || ''
      const photo = await readPhoto(date, entry.s3_photo_id).catch(() => null)
      if (!photo?.body) return Response.json({ comment, hasPhoto: false, failed: true }, { headers })
      // Length-prefixed UTF-8 metadata lets the browser paint before the WebP finishes.
      const prefix = new TextEncoder().encode(JSON.stringify({ comment, preview: photo.preview }))
      const stream = photo.body.pipeThrough(new TransformStream({
        start(controller) { controller.enqueue(prefix) },
      }))
      return new Response(stream, { headers: {
        ...headers, 'Content-Type': 'application/octet-stream',
        'X-Memory-Bytes': String(prefix.length),
      } })
    }
    if (!params.has('photo'))
      return Response.json(
        { comment: entry.comment || '', hasPhoto: !!(entry.s3_photo_id || entry.photo_id) },
        { headers },
      )
    if (entry.s3_photo_id) {
      return new Response(await getPhoto(date, entry.s3_photo_id), {
        headers: { ...headers, 'Content-Type': 'image/webp' },
      })
    }
    if (!entry.photo_id) return fail(404)
    const image = await fetch(
      base('storage') + '/files/' + encodeURIComponent(entry.photo_id),
      {
        headers: { authorization },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      },
    )
    if (
      !image.ok ||
      !image.headers.get('content-type')?.startsWith('image/webp')
    )
      return fail(502)
    return new Response(image.body, {
      headers: { ...headers, 'Content-Type': 'image/webp' },
    })
  } catch {
    access = undefined
    return fail(503)
  }
}
