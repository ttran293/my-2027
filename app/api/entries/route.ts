import sharp from 'sharp'
import { deletePhoto, putPhoto } from '../photos.js'

const base = (service: string) =>
  `https://${process.env.NHOST_SUBDOMAIN}.${service}.${process.env.NHOST_REGION}.nhost.run/v1`

export async function POST(request: Request) {
  const fail = (status: number, error: string) => Response.json({ error }, { status })
  const authorization = request.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ')) return fail(401, 'session')
  if (Number(request.headers.get('content-length')) > 3100000) return fail(413, 'image')
  const headers = { authorization, 'Content-Type': 'application/json' }
  async function query(query: string, variables: object) {
    const response = await fetch(base('graphql'), {
      method: 'POST', headers, body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15000), cache: 'no-store',
    })
    if (!response.ok) throw Error('Nhost unavailable')
    return response.json()
  }
  try {
    const user = await fetch(base('auth') + '/user', {
      headers: { authorization }, cache: 'no-store', signal: AbortSignal.timeout(10000),
    })
    if (!user.ok) return fail(401, 'session')
    const owner = await user.json()
    if (!owner.id || !owner.email || owner.email !== process.env.JOURNAL_EMAIL)
      return fail(403, 'owner')

    const form = await request.formData()
    const date = String(form.get('date'))
    const version = form.get('version')
    const rating = Number(form.get('rating'))
    const comment = String(form.get('comment') || '')
    const action = form.get('action')
    const file = form.get('photo')
    if (!/^2027-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date ||
        !['delete', 'remove', 'keep', 'upload'].includes(String(action)) ||
        (action !== 'delete' && (!Number.isInteger(rating) || rating < 1 || rating > 10 || comment.length > 5000)))
      return fail(400, 'entry')

    const previous = await query(
      'query Prior($date:date!){entries(where:{entry_date:{_eq:$date}},limit:1){id updated_at photo_id s3_photo_id}}',
      { date },
    )
    if (previous.errors || !previous.data?.entries) return fail(502, 'database')
    const old = previous.data.entries[0]
    if (version !== (old?.updated_at ?? '')) return fail(409, 'conflict')
    const deleting = action === 'delete'
    const day = {
      entry_date: date, rating, comment,
      photo_id: action === 'keep' ? old?.photo_id ?? null : null,
      s3_photo_id: action === 'keep' ? old?.s3_photo_id ?? null : null,
    }
    if (action === 'upload') {
      if (!(file instanceof File) || !['image/webp', 'image/jpeg'].includes(file.type) || file.size >= 3000000)
        return fail(400, 'image')
      const input = Buffer.from(await file.arrayBuffer())
      const image = sharp(input, { limitInputPixels: 1600 * 1600 })
      const info = await image.metadata().catch(() => null)
      if (!info || file.type !== 'image/' + info.format || info.width > 1600 || info.height > 1600 || info.pages > 1)
        return fail(400, 'image')
      // Verify the full image, preserving WebP quality when the browser encoded it.
      const bytes = await (info.format === 'webp'
        ? image.raw().toBuffer().then(() => input)
        : image.webp({ quality: 81 }).toBuffer()).catch(() => null)
      if (!bytes || bytes.length >= 3000000) return fail(400, 'image')
      day.s3_photo_id = crypto.randomUUID()
      try {
        const preview = await sharp(bytes).resize(24, 24, { fit: 'inside' })
          .webp({ quality: 35 }).toBuffer()
        await putPhoto(date, day.s3_photo_id, bytes, preview.toString('base64'))
      } catch {
        return fail(502, 'upload')
      }
    }

    // Only replace the version we read. Never delete a file on an ambiguous network failure.
    const where = old && { id: { _eq: old.id }, updated_at: { _eq: old.updated_at } }
    if (deleting && !old) return Response.json({ day: null })
    const result = deleting
      ? await query('mutation Delete($where:entries_bool_exp!){delete_entries(where:$where){affected_rows}}', { where })
      : old
        ? await query('mutation Update($where:entries_bool_exp!,$day:entries_set_input!){update_entries(where:$where,_set:$day){affected_rows returning{updated_at}}}', { where, day })
        : await query('mutation Insert($day:entries_insert_input!){insert_entries_one(object:$day){id updated_at}}', { day })
    const saved = result.data?.insert_entries_one?.id ||
      result.data?.update_entries?.affected_rows === 1 || result.data?.delete_entries?.affected_rows === 1
    if (!saved) {
      if (action === 'upload' && (result.errors || result.data?.update_entries?.affected_rows === 0))
        await deletePhoto(date, day.s3_photo_id).catch(() => console.warn('Unused photo cleanup failed'))
      const conflict = !result.errors || result.errors.some(e => e.extensions?.code === 'constraint-violation')
      return conflict ? fail(409, 'conflict') : fail(502, 'database')
    }

    let cleanupFailed = false
    try {
      if (old?.s3_photo_id && old.s3_photo_id !== day.s3_photo_id)
        await deletePhoto(date, old.s3_photo_id)
      if (old?.photo_id && old.photo_id !== day.photo_id) {
        const removed = await fetch(base('storage') + '/files/' + encodeURIComponent(old.photo_id), {
          method: 'DELETE', headers: { authorization }, signal: AbortSignal.timeout(10000),
        })
        if (!removed.ok && removed.status !== 404) cleanupFailed = true
      }
    } catch {
      cleanupFailed = true
    }
    const updated_at = result.data.insert_entries_one?.updated_at ?? result.data.update_entries?.returning?.[0]?.updated_at
    return Response.json({ day: deleting ? null : { ...day, updated_at }, cleanupFailed })
  } catch {
    return fail(503, 'unavailable')
  }
}
