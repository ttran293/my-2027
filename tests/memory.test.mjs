import test from 'node:test'
import assert from 'node:assert/strict'
import { GET } from '../app/api/memory/route.ts'

const load = (date) =>
  GET(new Request('http://localhost/api/memory?date=' + date))
test('visitor sees only saved content for valid 2027 dates', async () => {
  globalThis.fetch = async (url, options) => {
    if (url.includes('/signin/'))
      return Response.json({
        session: { accessToken: 'testing', accessTokenExpiresIn: 900 },
      })
    assert.equal(options.headers.authorization, 'Bearer testing')
    if (url.includes('.graphql.')) {
      const { date } = JSON.parse(options.body).variables
      return Response.json({
        data: {
          entries:
            date === '2027-04-03'
              ? [{ comment: 'note', photo_id: 'attached' }]
              : [],
        },
      })
    }
    assert.ok(url.endsWith('/files/attached'))
    return new Response('test image', {
      headers: { 'Content-Type': 'image/webp' },
    })
  }
  assert.equal((await load('2026-12-31')).status, 400)
  assert.equal((await load('2027-02-29')).status, 400)
  assert.equal((await load('2027-04-04')).status, 404)
  assert.deepEqual(await (await load('2027-04-03')).json(), {
    comment: 'note',
    hasPhoto: true,
  })
  const image = await load('2027-04-03&photo=1&id=different')
  assert.equal(image.headers.get('content-type'), 'image/webp')
  assert.equal(await image.text(), 'test image')
})
