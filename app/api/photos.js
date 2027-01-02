import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3'

let client
function object(date, id) {
  if (!/^2027-\d\d-\d\d$/.test(date) || !/^[0-9a-f-]{36}$/.test(id))
    throw Error('Invalid photo reference')
  const region = process.env.JOURNAL_S3_REGION?.trim()
  const Bucket = process.env.JOURNAL_S3_BUCKET?.trim()
  const accessKeyId = process.env.JOURNAL_S3_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.JOURNAL_S3_SECRET_ACCESS_KEY?.trim()
  if (!region || !Bucket || !accessKeyId || !secretAccessKey)
    throw Error('Missing S3 configuration')
  client ??= new S3Client({ region, credentials: { accessKeyId, secretAccessKey } })
  return { Bucket, Key: `my-2027/${date}/${id}.webp` }
}

export async function putPhoto(date, id, bytes, preview) {
  const ref = object(date, id)
  await client.send(new PutObjectCommand({
    ...ref, Body: bytes, ContentType: 'image/webp', IfNoneMatch: '*',
    Metadata: { preview },
    CacheControl: 'max-age=3600',
  }), { abortSignal: AbortSignal.timeout(20000) })
}

export async function deletePhoto(date, id) {
  const ref = object(date, id)
  await client.send(new DeleteObjectCommand(ref), { abortSignal: AbortSignal.timeout(10000) })
}

export async function readPhoto(date, id, direct = false) {
  const ref = object(date, id)
  const base = process.env.JOURNAL_ASSET_BASE_URL?.trim()
  if (base && !direct) {
    const url = new URL(base)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw Error('Invalid asset URL')
    url.pathname = url.pathname.replace(/\/+$/, '') + '/' + ref.Key
    const response = await fetch(url, {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000),
    }).catch(() => null)
    if (response?.ok && response.headers.get('content-type')?.startsWith('image/webp'))
      return { body: response.body, preview: response.headers.get('x-amz-meta-preview') }
    await response?.body?.cancel()
  }
  const result = await client.send(new GetObjectCommand(ref), { abortSignal: AbortSignal.timeout(15000) })
  return { body: result.Body.transformToWebStream(), preview: result.Metadata?.preview }
}

export async function getPhoto(date, id, direct = false) {
  return (await readPhoto(date, id, direct)).body
}
