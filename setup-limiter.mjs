import { readFileSync } from 'node:fs'

const { NHOST_SUBDOMAIN: sub, NHOST_REGION: region, NHOST_ADMIN_SECRET: key } = process.env
if (!key || ![sub, region].every(s => s && /^[a-z0-9-]+$/.test(s)))
  throw Error('Check Nhost settings')
const response = await fetch(`https://${sub}.hasura.${region}.nhost.run/v2/query`, {
  method: 'POST',
  redirect: 'error',
  headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': key },
  body: JSON.stringify({
    type: 'run_sql',
    args: { source: 'default', sql: readFileSync(new URL('./limiter.sql', import.meta.url), 'utf8') },
  }),
})
const data = await response.json()
if (!response.ok || data.result_type !== 'CommandOk')
  throw Error(data.internal?.error?.message ?? data.error ?? response.status)
console.log('Nhost sign-in limits installed. Replay, minute, hour and expiration checks passed.')
