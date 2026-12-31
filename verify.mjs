import assert from 'node:assert/strict'
const e = process.env
const host = (s) =>
  'https://' + e.NHOST_SUBDOMAIN + '.' + s + '.' + e.NHOST_REGION + '.nhost.run'
async function api(path, body, headers = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  return res.json()
}
const admin = { 'x-hasura-admin-secret': e.NHOST_ADMIN_SECRET }
const role = {
  ...admin,
  'x-hasura-role': 'user',
  'x-hasura-user-id': crypto.randomUUID(),
}
const query = '{entries(limit:1){entry_date rating comment photo_id}}'
const url = host('graphql') + '/v1'
const user = await api(url, { query }, role)
if (user.errors) console.log(user.errors.map((x) => x.message))
assert(user.data?.entries?.length === 0, 'Empty journal for new user')
const anon = await api(url, { query })
assert(anon.errors && !anon.data?.entries, 'Anonymous access blocked')
const meta = await api(
  host('hasura') + '/v1/metadata',
  { type: 'export_metadata', args: {} },
  admin,
)
for (const table of meta.sources
  .flatMap((s) => s.tables)
  .filter((t) => ['entries', 'files', 'profiles'].includes(t.table.name))) {
  console.log(
    table.table.name,
    table.select_permissions?.map((p) => [
      p.role,
      JSON.stringify(p.permission.filter),
    ]),
  )
}
console.log('Role checks passed')
const publicGraph = await api(url, {
  query: '{year_ratings {entry_date rating}}',
})
assert(Array.isArray(publicGraph.data?.year_ratings), 'Public graph available')
assert(
  publicGraph.data.year_ratings.every(
    (row) =>
      row.entry_date.startsWith('2027-') && row.rating >= 1 && row.rating <= 10,
  ),
)
for (const field of ['photo_id', 'comment', 'user_id']) {
  const blocked = await api(url, { query: '{year_ratings {' + field + '}}' })
  assert(blocked.errors && !blocked.data, 'Private field blocked')
}
console.log('Anonymous ratings verified, private fields blocked')
