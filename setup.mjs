import { readFileSync } from 'node:fs'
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
const changes = []
for (const [name, fields] of Object.entries({
  profiles: ['username', 'display_name', 'timezone', 'theme', 'color_palette'],
  entries: ['entry_date', 'rating', 'comment', 'photo_id', 's3_photo_id'],
  files: ['name', 'bucket_id', 'id', 'metadata'],
})) {
  const file = name === 'files'
  const table = { schema: file ? 'storage' : 'public', name }
  const current = source.tables.find(
    (t) => t.table.name === name && t.table.schema === table.schema,
  )
  const add = (type, args = {}) =>
    changes.push({ type: 'pg_' + type, args: { source: db, table, ...args } })
  if (!current) add('track_table')
  const uid = 'X-Hasura-User-Id'
  const set = { [file ? 'uploaded_by_user_id' : 'user_id']: uid }
  const filter = file
    ? { bucket_id: { _eq: 'daydot' }, uploaded_by_user_id: { _eq: uid } }
    : { user_id: { _eq: uid } }
  const perms = {
    select: { filter, columns: '*' },
    insert: { check: filter, set, columns: fields },
    ...(!file && { update: { filter, check: filter, columns: fields } }),
    delete: { filter },
  }
  for (const [action, permission] of Object.entries(perms)) {
    const old = current?.[action + '_permissions']?.find(
      (p) => p.role === 'user',
    )
    if (old) {
      if (file && !JSON.stringify(old.permission).includes('daydot'))
        throw Error('Existing storage rules need review')
      continue
    }
    add('create_' + action + '_permission', { role: 'user', permission })
  }
}
await call(
  'run_sql',
  { source: db, sql: readFileSync('schema.sql', 'utf8') },
  'v2/query',
)
if (changes.length) await call('bulk', changes)
console.log('Journal schema and permissions installed')
