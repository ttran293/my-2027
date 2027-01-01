import test from 'node:test'
import assert from 'node:assert/strict'
import { POST } from '../app/api/session/route.ts'

const origin = 'https://calendar.example'
Object.assign(process.env, {
  NODE_ENV: 'production',
  VERCEL: '1',
  JOURNAL_ORIGIN: origin,
  JOURNAL_PASSCODE: '512634',
  JOURNAL_EMAIL: 'test@example.invalid',
  JOURNAL_PASSWORD: 'fixture',
  NHOST_SUBDOMAIN: 'fixture',
  NHOST_REGION: 'fixture',
  UPSTASH_REDIS_REST_URL: 'https://redis.example',
  UPSTASH_REDIS_REST_TOKEN: 'fixture',
})
function attempt(pin = '512634', source = origin) {
  return POST(
    new Request(origin + '/api/session', {
      method: 'POST',
      headers: {
        host: 'calendar.example',
        origin: source,
        'content-length': String(pin.length),
      },
      body: pin,
    }),
  )
}
let count = 0,
  hourly = 0
globalThis.fetch = async (url, options) => {
  if (url === 'https://redis.example/multi-exec') {
    const commands = JSON.parse(options.body)
    assert.deepEqual(
      commands.map((c) => c[0]),
      ['INCR', 'EXPIRE', 'INCR', 'EXPIRE'],
    )
    return Response.json(
      [++count, 1, ++hourly, 1].map((result) => ({ result })),
    )
  }
  assert.equal(
    url,
    'https://fixture.auth.fixture.nhost.run/v1/signin/email-password',
  )
  return Response.json({ session: { accessToken: 'mock' } })
}
test('production rejects foreign origins, malformed PINs and development defaults', async () => {
  assert.equal((await attempt('512634', 'https://other.example')).status, 403)
  assert.equal((await attempt('1')).status, 400)
  process.env.JOURNAL_PASSCODE = '999999'
  assert.equal((await attempt('999999')).status, 503)
  process.env.JOURNAL_PASSCODE = '512634'
})
test('invalid PIN, successful login, minute and hourly limits', async () => {
  assert.equal((await attempt('512633')).status, 401)
  const response = await attempt()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { accessToken: 'mock' })
  count = 5
  assert.equal((await attempt()).status, 429)
  count = 0
  hourly = 20
  assert.equal((await attempt()).status, 429)
})
test('no login if shared limiter is missing or offline', async () => {
  globalThis.fetch = async () => {
    throw Error('offline')
  }
  assert.equal((await attempt()).status, 503)
  delete process.env.UPSTASH_REDIS_REST_TOKEN
  assert.equal((await attempt()).status, 503)
})

test('Vercel deployment origins work without a fixed origin or content length', async () => {
  const site = 'my-2027-fixture.vercel.app'
  process.env.VERCEL_URL = site
  delete process.env.JOURNAL_ORIGIN
  const post = (host, pin) => POST(new Request('https://' + host + '/api/session', {
    method: 'POST', headers: { host, origin: 'https://' + host }, body: pin,
  }))
  const blocked = await post('other.vercel.app', '512634')
  assert.equal(blocked.status, 403)
  assert.equal((await blocked.json()).error, 'origin')
  assert.equal((await post(site, '5126347')).status, 400)
  delete process.env.UPSTASH_REDIS_REST_TOKEN
  const missing = await post(site, '512634')
  assert.equal((await missing.json()).error, 'limiter_config')
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test'
  globalThis.fetch = async url => url.includes('/multi-exec')
    ? Response.json(Array.from({length:4},()=>({result:1})))
    : Response.json({session:{accessToken:'mock'}})
  assert.equal((await post(site,'512634')).status, 200)
})
