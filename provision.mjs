import { randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import bcrypt from 'bcryptjs'
const e = process.env
if (!e.JOURNAL_PASSWORD) {
  appendFileSync(
    '.env',
    '\nJOURNAL_EMAIL=' +
      randomUUID() +
      '@example.invalid\nJOURNAL_PASSWORD=' +
      randomBytes(24).toString('hex') +
      '\n',
  )
  process.loadEnvFile('.env')
}
const response = await fetch(
  'https://' +
    e.NHOST_SUBDOMAIN +
    '.graphql.' +
    e.NHOST_REGION +
    '.nhost.run/v1',
  {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-hasura-admin-secret': e.NHOST_ADMIN_SECRET,
    },
    body: JSON.stringify({
      query:
        'mutation Create($email:citext!, $hash:String!){insertUser(object:{email:$email,passwordHash:$hash,emailVerified:true,locale:"en",displayName:"my 2027",defaultRole:"user",roles:{data:[{role:"user"}]}}){id}}',
      variables: {
        email: e.JOURNAL_EMAIL,
        hash: await bcrypt.hash(e.JOURNAL_PASSWORD, 12),
      },
    }),
  },
)
const result = await response.json()
if (!result.data?.insertUser) {
  console.log(result.errors?.map((x) => x.message.split('Detail:')[0]))
  process.exit(1)
}
console.log('Journal account created')
