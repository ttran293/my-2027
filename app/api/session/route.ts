import { timingSafeEqual } from 'node:crypto'

const windowMs = 60_000
let localAttempts: number[] = []

// One shared budget for this single-owner journal, including distributed clients.
async function permitted(local: boolean) {
  const now = Date.now()
  if (local) {
    localAttempts = localAttempts.filter((time) => now - time < windowMs)
    if (localAttempts.length >= 5) return false
    localAttempts.push(now)
    return true
  }

  const { NHOST_SUBDOMAIN: sub, NHOST_REGION: region, NHOST_ADMIN_SECRET: key } = process.env
  if (!key || ![sub, region].every(s => s && /^[a-z0-9-]+$/.test(s)))
    throw Error('Missing limiter configuration')

  // Fixed SQL only. Neither the PIN nor the request metadata goes to Hasura.
  const response = await fetch(`https://${sub}.hasura.${region}.nhost.run/v2/query`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'x-hasura-admin-secret': key },
    body: JSON.stringify({
      type: 'run_sql',
      args: {
        source: 'default',
        sql: "SELECT CASE WHEN journal_private.allow_pin_attempt() THEN '1' ELSE '0' END AS allowed",
      },
    }),
    signal: AbortSignal.timeout(6000),
    cache: 'no-store',
  })
  if (!response.ok) throw Error('Limiter unavailable')
  const { result } = await response.json()
  const value = result?.[1]?.[0]
  if (result?.[0]?.[0] !== 'allowed' || (value !== '1' && value !== '0'))
    throw Error('Invalid limiter response')
  return value === '1'
}

export async function POST(request: Request) {
  const host = request.headers.get('host')
  const origin = request.headers.get('origin')
  const headers = { 'Cache-Control': 'no-store' }
  const deny = (status: number, error = 'invalid_request') =>
    Response.json({ error }, { status, headers })
  const local =
    !process.env.VERCEL &&
    !!host &&
    /^(127\.0\.0\.1|localhost):\d+$/.test(host) &&
    new URL(request.url).protocol === 'http:'
  const allowed = new Set([process.env.JOURNAL_ORIGIN?.trim().replace(/\/$/, '')])
  if (process.env.VERCEL === '1') {
    for (const domain of [
      process.env.VERCEL_URL,
      process.env.VERCEL_BRANCH_URL,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
    ]) {
      if (domain) allowed.add('https://' + domain)
    }
  }
  if (
    !host ||
    !origin ||
    origin !== (local ? 'http://' : 'https://') + host ||
    (!local && (!allowed.has(origin) || process.env.NODE_ENV !== 'production'))
  )
    return deny(403, 'origin')
  const {
    JOURNAL_PASSCODE: code,
    JOURNAL_EMAIL: email,
    JOURNAL_PASSWORD: password,
    NHOST_SUBDOMAIN: sub,
    NHOST_REGION: region,
  } = process.env
  if (!email || !password || !sub || !region)
    return deny(503, 'journal_config')
  if (!code || !/^\d{6}$/.test(code)) return deny(503, 'pin_config')
  if (
    process.env.NODE_ENV === 'production' &&
    (/^(\d)\1{5}$/.test(code) || ['123456', '654321'].includes(code))
  )
    return deny(503, 'pin_config')
  const length = request.headers.get('content-length')
  if ((length !== null && length !== '6') || !request.body) return deny(400)
  const reader = request.body.getReader()
  let pin = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (pin.length + value.byteLength > 6) {
      await reader.cancel()
      return deny(400)
    }
    pin += Buffer.from(value).toString('latin1')
  }
  if (!/^\d{6}$/.test(pin)) return deny(400)
  try {
    if (!(await permitted(local))) return deny(429, 'limit')
  } catch {
    return deny(503, 'limiter_config')
  }
  if (!timingSafeEqual(Buffer.from(code), Buffer.from(pin)))
    return deny(401, 'pin')
  try {
    const res = await fetch(
      'https://' +
        sub +
        '.auth.' +
        region +
        '.nhost.run/v1/signin/email-password',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      },
    )
    if (!res.ok) return deny(502, 'nhost')
    const { session } = await res.json()
    if (!session) return deny(502, 'nhost')
    if (local) localAttempts = []
    return Response.json(session, { headers })
  } catch {
    return deny(502, 'nhost')
  }
}
