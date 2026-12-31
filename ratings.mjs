const {
  NHOST_SUBDOMAIN: sub,
  NHOST_REGION: region,
  NHOST_ADMIN_SECRET: key,
} = process.env
if (!key) throw Error('Missing NHOST_ADMIN_SECRET in .env')
async function call(type, args, path = 'v1/metadata') {
  const res = await fetch(
    'https://' + sub + '.hasura.' + region + '.nhost.run/' + path,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hasura-admin-secret': key,
      },
      body: JSON.stringify({ type, args }),
    },
  )
  const data = await res.json()
  if (!res.ok)
    throw Error(data.internal?.error?.message ?? data.error ?? res.status)
  return data
}
const meta = await call('export_metadata', {})
const source = meta.sources.find((s) =>
  s.tables.some(
    (t) => t.table.schema === 'storage' && t.table.name === 'files',
  ),
)
if (!source) throw Error('Missing storage source')
const db = source.name
const email = process.env.JOURNAL_EMAIL
if (!/^[a-f0-9-]+@example\.invalid$/.test(email))
  throw Error('Missing journal owner')
const sql = (query) => call('run_sql', { source: db, sql: query }, 'v2/query')
const owner = await sql("select id from auth.users where email='" + email + "'")
const id = owner.result[1]?.[0]
if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Journal not found')
await sql(
  "create or replace view public.year_ratings with (security_barrier=true) as select entry_date,rating from public.entries where user_id='" +
    id +
    "' and entry_date >= date '2027-01-01' and entry_date < date '2028-01-01'",
)
const table = { schema: 'public', name: 'year_ratings' }
const existing = source.tables.find(
  (t) => t.table.name === table.name && t.table.schema === 'public',
)
if (!existing) await call('pg_track_table', { source: db, table })
if (!existing?.select_permissions?.some((p) => p.role === 'public'))
  await call('pg_create_select_permission', {
    source: db,
    table,
    role: 'public',
    permission: { filter: {}, columns: ['entry_date', 'rating'] },
  })
console.log('Public 2027 ratings view configured')
