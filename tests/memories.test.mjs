import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryFor, forgetMemory } from '../app/memories.ts'

test('hover shares the request, reads a split UTF-8 note before the photo, and invalidates after edits', async t => {
  const date = '2027-01-01'
  const comment = 'winter\n雪'
  const prefix = Buffer.from(JSON.stringify({ comment, preview: 'YWJj' }))
  let finish
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(prefix.subarray(0, prefix.length - 20))
      controller.enqueue(Buffer.concat([prefix.subarray(prefix.length - 20), Buffer.from('ab')]))
      finish = () => {
        controller.enqueue(Buffer.from('cd'))
        controller.close()
      }
    },
  }), { headers: { 'X-Memory-Bytes': String(prefix.length) } }))
  const hover = memoryFor(date)
  assert.equal(memoryFor(date), hover)
  const view = await hover
  assert.equal(view.comment, comment)
  assert.equal(view.preview, 'data:image/webp;base64,YWJj')
  finish()
  assert.equal(await (await view.photo).text(), 'abcd')
  forgetMemory(date)
  await memoryFor(date)
  finish()
  assert.equal(mock.mock.callCount(), 2)
})
