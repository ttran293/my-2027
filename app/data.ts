import { createClient } from '@nhost/nhost-js'
import { DEFAULT_SESSION_KEY, MemoryStorage } from '@nhost/nhost-js/session'
export type Day = {
  entry_date: string
  updated_at?: string
  rating: number
  comment: string
  s3_photo_id?: string | null
  photo_id?: string | null
  blob?: Blob
}
export type Days = Record<string, Day>
export const nhost = createClient({
  subdomain: process.env.NEXT_PUBLIC_SUB!,
  region: process.env.NEXT_PUBLIC_REGION!,
  storage: new MemoryStorage(),
})

// Older versions persisted the owner's session across tabs and browser restarts.
export function clearLegacySession() {
  try {
    window.localStorage.removeItem(DEFAULT_SESSION_KEY)
  } catch {
    // Storage may be disabled. The current client never reads it.
  }
}
export function iso(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
async function graphql(query: string, variables: {} = {}) {
  const { body } = await nhost.graphql.request<{ entries: Day[] }>({
    query,
    variables,
  })
  if (body.errors?.length || !body.data) throw Error('Database unavailable')
  return body.data
}
export async function read() {
  const { entries } = await graphql(
    'query { entries { entry_date updated_at rating comment photo_id s3_photo_id } }',
  )
  return Object.fromEntries(entries.map((d) => [d.entry_date, d])) as Days
}
export async function write(days: Days, entry: Day, remove = false) {
  const { entry_date, rating, comment, blob } = entry
  const session = await nhost.refreshSession(60)
  if (!session) throw Error('session')
  const form = new FormData()
  form.set('date', entry_date)
  form.set('version', entry.updated_at || '')
  form.set('rating', String(rating))
  form.set('comment', comment || '')
  const hadPhoto = days[entry_date]?.photo_id || days[entry_date]?.s3_photo_id
  const cleared = hadPhoto && !entry.photo_id && !entry.s3_photo_id
  form.set('action', remove ? 'delete' : blob ? 'upload' : cleared ? 'remove' : 'keep')
  if (blob && !remove) form.set('photo', blob, entry_date + (blob.type === 'image/jpeg' ? '.jpg' : '.webp'))
  const response = await fetch('/api/entries', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.accessToken },
    body: form,
  })
  const { day, cleanupFailed, error } = await response.json()
  if (!response.ok) throw Error(error)
  const result = { ...days }
  if (remove) delete result[entry_date]
  else result[entry_date] = day
  return { result, cleanupFailed }
}
export async function compress(file: File) {
  const img = await createImageBitmap(file)
  const canvas = document.createElement('canvas'),
    scale = Math.min(1, 1600 / Math.max(img.width, img.height))
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  const encode = (type: string) => new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, 0.81),
  )
  const webp = await encode('image/webp')
  if (webp?.type === 'image/webp' && webp.size < 3000000) return webp
  const jpeg = await encode('image/jpeg')
  if (jpeg?.type !== 'image/jpeg' || jpeg.size >= 3000000) throw Error('image')
  return jpeg
}

export async function readRatings(): Promise<Days> {
  const url =
    'https://' +
    process.env.NEXT_PUBLIC_SUB +
    '.graphql.' +
    process.env.NEXT_PUBLIC_REGION +
    '.nhost.run/v1'
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '{year_ratings {entry_date rating}}' }),
    cache: 'no-store',
  })
  const { data } = await res.json()
  if (!data?.year_ratings) throw Error('Ratings unavailable')
  return Object.fromEntries(
    data.year_ratings.map((d: Pick<Day, 'entry_date' | 'rating'>) => [
      d.entry_date,
      { ...d, comment: '' },
    ]),
  )
}
