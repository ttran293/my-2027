import test from 'node:test'
import assert from 'node:assert/strict'
import { S3Client } from '@aws-sdk/client-s3'
import sharp from 'sharp'
import { POST } from '../app/api/entries/route.ts'
import { GET } from '../app/api/memory/route.ts'

test('only the owner can upload, and photo bytes go only to S3', async t => {
  Object.assign(process.env, {
    JOURNAL_EMAIL: 'owner@example.invalid', NHOST_SUBDOMAIN: 'fixture', NHOST_REGION: 'test',
    JOURNAL_S3_REGION: 'us-east-1', JOURNAL_S3_BUCKET: 'fixture',
    JOURNAL_S3_ACCESS_KEY_ID: 'fixture', JOURNAL_S3_SECRET_ACCESS_KEY: 'fixture',
    JOURNAL_ASSET_BASE_URL: '',
  })
  const objects = new Map()
  const date = '2027-02-01'
  let row, metadata, conflict = false, unexpected = false
  t.mock.method(S3Client.prototype, 'send', async command => {
    const { Key, Body } = command.input
    assert.match(Key, /^my-2027\/2027-02-01\/[a-f0-9-]{36}\.webp$/)
    if (command.constructor.name === 'GetObjectCommand')
      return { Metadata: metadata, Body: { transformToWebStream: () => new Response(objects.get(Key)).body } }
    if (command.constructor.name === 'PutObjectCommand') {
      metadata = command.input.Metadata
      objects.set(Key, Body)
    }
    else if (command.constructor.name === 'DeleteObjectCommand') objects.delete(Key)
    else unexpected = true
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/user')) return Response.json({
      id: 'user', email: options.headers.authorization === 'Bearer owner' ? process.env.JOURNAL_EMAIL : 'other',
    })
    if (url.includes('/signin/')) return Response.json({ session: { accessToken: 'viewer', accessTokenExpiresIn: 900 } })
    if (!url.includes('.graphql.')) {
      unexpected = true
      throw Error('Unexpected request')
    }
    const { query, variables } = JSON.parse(options.body)
    if (query.startsWith('query')) return Response.json({ data: { entries: row ? [row] : [] } })
    if (conflict) return Response.json({ data: { update_entries: { affected_rows: 0 } } })
    if (row) assert.equal(variables.where.updated_at._eq, row.updated_at)
    row = variables.day && { ...variables.day, id: 'entry', updated_at: crypto.randomUUID() }
    if (query.includes('insert_entries_one')) return Response.json({ data: { insert_entries_one: row } })
    const op = row ? 'update_entries' : 'delete_entries'
    return Response.json({ data: { [op]: { affected_rows: 1, returning: [row] } } })
  })
  const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'green' } }).webp().toBuffer()
  function save(action, token = 'owner', image = bytes, version = row?.updated_at ?? '', type = 'image/webp') {
    const form = new FormData()
    form.set('date', date)
    form.set('version', version)
    form.set('rating', '7')
    form.set('action', action)
    if (action === 'upload') form.set('photo', new Blob([image], { type }), 'day')
    return POST(new Request('http://localhost/api/entries', {
      method: 'POST', headers: { authorization: 'Bearer ' + token }, body: form,
    }))
  }
  const photo = () => GET(new Request('http://localhost/api/memory?date=' + date + '&photo=1'))
  assert.equal((await save('upload', 'other')).status, 403)
  assert.equal((await save('upload', 'owner', 'invalid')).status, 400)
  assert.equal(objects.size, 0)
  const inserted = await save('upload')
  assert.equal(inserted.status, 200)
  const firstVersion = (await inserted.json()).day.updated_at
  assert.equal(firstVersion, row.updated_at)
  assert.equal(row.photo_id, null)
  assert.equal(objects.size, 1)
  assert.deepEqual(Buffer.from(await (await photo()).arrayBuffer()), bytes)
  const view = await GET(new Request('http://localhost/api/memory?date=' + date + '&view=1'))
  const length = Number(view.headers.get('X-Memory-Bytes'))
  const body = Buffer.from(await view.arrayBuffer())
  const prefix = JSON.parse(body.subarray(0, length))
  assert.equal(prefix.preview, metadata.preview)
  assert.equal((await sharp(Buffer.from(prefix.preview, 'base64')).metadata()).width, 24)
  assert.deepEqual(body.subarray(length), bytes)
  const first = row.s3_photo_id
  const updated = await save('keep')
  assert.equal(updated.status, 200)
  assert.equal((await updated.json()).day.updated_at, row.updated_at)
  for (const action of ['keep', 'upload', 'delete', 'remove']) {
    assert.equal((await save(action, 'owner', bytes, firstVersion)).status, 409)
  }
  assert.equal(objects.size, 1)
  assert.equal(row.s3_photo_id, first)
  conflict = true
  assert.equal((await save('upload')).status, 409)
  assert.equal(objects.size, 1)
  conflict = false
  const jpeg = await sharp(bytes).jpeg().toBuffer()
  assert.equal((await save('upload', 'owner', jpeg, row.updated_at, 'image/jpeg')).status, 200)
  assert.equal((await sharp(Buffer.from(await (await photo()).arrayBuffer())).metadata()).format, 'webp')
  assert.notEqual(row.s3_photo_id, first)
  assert.equal(objects.size, 1)
  assert.equal((await save('remove')).status, 200)
  assert.equal(objects.size, 0)
  assert.equal((await photo()).status, 404)
  assert.equal((await save('upload')).status, 200)
  assert.equal((await save('delete')).status, 200)
  assert.equal(objects.size, 0)
  assert.equal(unexpected, false)
})
