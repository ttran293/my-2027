import { createClient } from '@nhost/nhost-js'
export type Day = {
  entry_date: string
  rating: number
  comment: string
  photo_id?: string | null
  blob?: Blob
}
export type Days = Record<string, Day>
export const nhost = createClient({
  subdomain: process.env.NEXT_PUBLIC_SUB!,
  region: process.env.NEXT_PUBLIC_REGION!,
})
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
    'query { entries { entry_date rating comment photo_id } }',
  )
  return Object.fromEntries(entries.map((d) => [d.entry_date, d])) as Days
}
export async function write(days: Days, entry: Day, remove = false) {
  const { entry_date, rating, comment, blob } = entry
  const old = days[entry_date]?.photo_id
  const result = { ...days }
  if (remove) delete result[entry_date]
  else result[entry_date] = entry
  let photo_id = entry.photo_id || null
  if (remove)
    await graphql(
      'mutation Delete($date:date!){delete_entries(where:{entry_date:{_eq:$date}}){affected_rows}}',
      { date: entry_date },
    )
  else {
    if (blob)
      photo_id = (
        await nhost.storage.uploadFiles({
          'bucket-id': 'daydot',
          'file[]': [
            new File([blob], entry_date + '.webp', { type: 'image/webp' }),
          ],
        })
      ).body.processedFiles[0].id
    await graphql(
      'mutation Save($day:entries_insert_input!){insert_entries_one(object:$day,on_conflict:{constraint:entries_owner_date,update_columns:[rating,comment,photo_id]}){id}}',
      { day: { entry_date, rating, comment, photo_id } },
    )
    result[entry_date] = { entry_date, rating, comment, photo_id }
  }
  if (old && (remove || old !== photo_id))
    await nhost.storage.deleteFile(old).catch(() => {})
  return result
}
export async function compress(file: File) {
  const img = await createImageBitmap(file)
  const canvas = document.createElement('canvas'),
    scale = Math.min(1, 1600 / Math.max(img.width, img.height))
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b && b.size < 3000000 ? resolve(b) : reject()),
      'image/webp',
      0.81,
    ),
  )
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
