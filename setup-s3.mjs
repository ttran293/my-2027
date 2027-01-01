const { NHOST_SUBDOMAIN: sub, NHOST_REGION: region, NHOST_ADMIN_SECRET: key } = process.env
if (!key || ![sub, region].every(s => s && /^[a-z0-9-]+$/.test(s)))
  throw Error('Check Nhost settings')
async function call(type, args) {
  const path = type === 'run_sql' ? 'v2/query' : 'v1/metadata'
  const response = await fetch(`https://${sub}.hasura.${region}.nhost.run/${path}`, {
    method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': key },
    body: JSON.stringify({ type, args }),
  })
  if (!response.ok) throw Error(`Nhost ${type} failed (${response.status})`)
  return response.json()
}
const metadata = await call('export_metadata', {})
const table = { schema: 'public', name: 'entries' }
const source = 'default'
const entry = metadata.sources.find(s => s.name === source)?.tables.find(
  t => t.table.schema === table.schema && t.table.name === table.name)
const changes = []
for (const action of ['select', 'insert', 'update']) {
  const existing = entry?.[action + '_permissions']?.find(p => p.role === 'user')
  const columns = existing?.permission.columns
  if (!columns || !(columns === '*' || columns.includes('photo_id')))
    throw Error('Unexpected journal permissions')
  if (columns === '*' || columns.includes('s3_photo_id')) continue
  const args = { source, table, role: 'user' }
  changes.push({ type: 'pg_drop_' + action + '_permission', args })
  changes.push({ type: 'pg_create_' + action + '_permission', args: {
    ...args, permission: { ...existing.permission, columns: [...columns, 's3_photo_id'] },
    comment: existing.comment,
  } })
}
await call('run_sql', {
  source, sql: 'ALTER TABLE public.entries ADD COLUMN IF NOT EXISTS s3_photo_id uuid UNIQUE',
})
if (changes.length) await call('bulk', changes)
console.log('Nhost S3 reference ready. Existing photo references preserved.')
