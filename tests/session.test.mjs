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
  NHOST_ADMIN_SECRET: 'fixture',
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
let allowed = '1'
globalThis.fetch = async (url, options) => {
  if (url === 'https://fixture.hasura.fixture.nhost.run/v2/query') {
    assert.equal(options.headers['x-hasura-admin-secret'], 'fixture')
    assert.deepEqual(JSON.parse(options.body), {
      type: 'run_sql',
      args: {
        source: 'default',
        sql: "SELECT CASE WHEN journal_private.allow_pin_attempt() THEN '1' ELSE '0' END AS allowed",
      },
    })
    return Response.json({ result: [['allowed'], [allowed]] })
  }
  assert.equal(options.headers['x-hasura-admin-secret'], undefined)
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
test('invalid PIN, successful login, shared limit and malformed response', async () => {
  assert.equal((await attempt('512633')).status, 401)
  const response = await attempt()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { accessToken: 'mock' })
  allowed = '0'
  assert.equal((await attempt()).status, 429)
  allowed = 'unexpected'
  assert.equal((await attempt()).status, 503)
  allowed = '1'
})
test('no login if shared limiter is missing or offline', async (t) => {
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
    process.env.NHOST_ADMIN_SECRET = 'fixture'
  })
  globalThis.fetch = async () => {
    throw Error('offline')
  }
  assert.equal((await attempt()).status, 503)
  delete process.env.NHOST_ADMIN_SECRET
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
  delete process.env.NHOST_ADMIN_SECRET
  const missing = await post(site, '512634')
  assert.equal((await missing.json()).error, 'limiter_config')
  process.env.NHOST_ADMIN_SECRET = 'fixture'
  assert.equal((await post(site,'512634')).status, 200)
})
