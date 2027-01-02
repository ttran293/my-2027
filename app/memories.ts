type Memory = {
  comment: string
  failed?: boolean
  preview?: string
  photo?: Promise<Blob | null>
}

// Share hover and click requests, without persisting the journal to disk.
const recent = new Map<string, { expires: number, value: Promise<Memory> }>()

export function forgetMemory(date: string) {
  recent.delete(date)
}

export function memoryFor(date: string) {
  const cached = recent.get(date)
  if (cached && cached.expires > Date.now()) return cached.value
  recent.delete(date)
  if (recent.size >= 6) recent.delete(recent.keys().next().value!)
  const value = load(date)
  recent.set(date, { expires: Date.now() + 60000, value })
  const discard = () => {
    if (recent.get(date)?.value === value) recent.delete(date)
  }
  value.then(memory => {
    if (memory.failed) discard()
    memory.photo?.then(blob => { if (!blob) discard() })
  }, discard)
  return value
}

async function load(date: string): Promise<Memory> {
  const url = '/api/memory?date=' + date
  const res = await fetch(url + '&view=1', { cache: 'no-store' })
  if (!res.ok) throw Error('Memory unavailable')
  const size = Number(res.headers.get('X-Memory-Bytes'))
  if (!size) {
    const { comment, hasPhoto, failed } = await res.json()
    // Older entries may still have an Nhost photo.
    const photo = hasPhoto ? fetch(url + '&photo=1', { cache: 'no-store' })
      .then(r => r.ok ? r.blob() : null).catch(() => null) : undefined
    return { comment, failed, photo }
  }
  if (!res.body || size > 65536) throw Error('Invalid memory')
  const reader = res.body.getReader()
  const prefix = new Uint8Array(size)
  let offset = 0
  while (offset < size) {
    const { value, done } = await reader.read()
    if (done) throw Error('Incomplete memory')
    const take = Math.min(value.length, size - offset)
    prefix.set(value.subarray(0, take), offset)
    offset += take
    if (offset === size) {
      const { comment, preview } = JSON.parse(new TextDecoder().decode(prefix))
      const photo = readWebp(reader, value.subarray(take)).catch(() => null)
      return { comment, preview: preview && 'data:image/webp;base64,' + preview, photo }
    }
  }
  throw Error('Missing memory')
}

async function readWebp(reader: ReadableStreamDefaultReader<Uint8Array>, start: Uint8Array) {
  const chunks = [start]
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    chunks.push(value)
  }
  return new Blob(chunks as BlobPart[], { type: 'image/webp' })
}
