import test from 'node:test'
import assert from 'node:assert/strict'
import { POST } from '../app/api/session/route.ts'

// RFC 6238 SHA-1 test vector, truncated to six digits.
Date.now = () => 1234567890000
const origin = 'https://calendar.example'
Object.assign(process.env, {
  NODE_ENV: 'production',
  VERCEL: '1',
  JOURNAL_ORIGIN: origin,
  JOURNAL_TOTP_SECRET: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  JOURNAL_PASSCODE: '000000',
  JOURNAL_EMAIL: 'test@example.invalid',
  JOURNAL_PASSWORD: 'fixture',
  NHOST_SUBDOMAIN: 'fixture',
  NHOST_REGION: 'fixture',
  NHOST_ADMIN_SECRET: 'fixture',
})
function attempt(pin = '005924', source = origin) {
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
let verdict = 'ok'
let step = 41152263
globalThis.fetch = async (url, options) => {
  if (url === 'https://fixture.hasura.fixture.nhost.run/v2/query') {
    assert.equal(options.headers['x-hasura-admin-secret'], 'fixture')
    assert.deepEqual(JSON.parse(options.body), {
      type: 'run_sql',
      args: {
        source: 'default',
        sql: `SELECT journal_private.claim_totp(${step}) AS verdict`,
      },
    })
    return Response.json({ result: [['verdict'], [verdict]] })
  }
  assert.equal(options.headers['x-hasura-admin-secret'], undefined)
  assert.equal(
    url,
    'https://fixture.auth.fixture.nhost.run/v1/signin/email-password',
  )
  return Response.json({ session: { accessToken: 'mock' } })
}
test('production rejects foreign origins and malformed input', async () => {
  assert.equal((await attempt('005924', 'https://other.example')).status, 403)
  assert.equal((await attempt('1')).status, 400)
})
test('missing or malformed secret fails closed even with a legacy PIN', async (t) => {
  const original = process.env.JOURNAL_TOTP_SECRET
  t.after(() => { process.env.JOURNAL_TOTP_SECRET = original })
  for (const secret of ['', '000000', '1'.repeat(32)]) {
    process.env.JOURNAL_TOTP_SECRET = secret
    const response = await attempt('000000')
    assert.equal(response.status, 503)
    assert.equal((await response.json()).error, 'totp_config')
  }
})
test('one step of clock skew is tolerated in either direction', async () => {
  step = 41152262
  assert.equal((await attempt('980357')).status, 200)
  step = 41152264
  assert.equal((await attempt('590587')).status, 200)
  step = -1
  for (const token of ['000000', '186057', '240500'])
    assert.equal((await attempt(token)).status, 401)
  step = 41152263
})
test('valid code, replay, shared limit and malformed response', async () => {
  const response = await attempt()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { accessToken: 'mock' })
  verdict = 'invalid'
  assert.equal((await attempt()).status, 401)
  verdict = 'limit'
  assert.equal((await attempt()).status, 429)
  verdict = 'unexpected'
  assert.equal((await attempt()).status, 503)
  verdict = 'ok'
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
  const blocked = await post('other.vercel.app', '005924')
  assert.equal(blocked.status, 403)
  assert.equal((await blocked.json()).error, 'origin')
  assert.equal((await post(site, '0059247')).status, 400)
  delete process.env.NHOST_ADMIN_SECRET
  const missing = await post(site, '005924')
  assert.equal((await missing.json()).error, 'limiter_config')
  process.env.NHOST_ADMIN_SECRET = 'fixture'
  assert.equal((await post(site,'005924')).status, 200)
})
