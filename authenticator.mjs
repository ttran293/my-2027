import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { Secret, TOTP } from 'otpauth'
import QRCode from 'qrcode'

const file = '.env.local'
const contents = existsSync(file) ? readFileSync(file, 'utf8') : ''
const saved = parseEnv(contents).JOURNAL_TOTP_SECRET
if (saved !== undefined && !/^[A-Z2-7]{32}$/.test(saved))
  throw Error('Check JOURNAL_TOTP_SECRET in .env.local')
const secret = saved ? Secret.fromBase32(saved) : new Secret({ size: 20 })
const otp = new TOTP({ issuer: 'My 2027', label: 'Journal', secret, digits: 6, period: 30 })
const png = await QRCode.toBuffer(otp.toString(), { width: 512, margin: 4 })
if (!saved) {
  writeFileSync(file, (contents && !contents.endsWith('\n') ? '\n' : '') +
    'JOURNAL_TOTP_SECRET=' + secret.base32 + '\n', { flag: 'a', mode: 0o600 })
}
writeFileSync('.env.authenticator.png', png, { mode: 0o600 })
console.log('Scan .env.authenticator.png privately. Back up JOURNAL_TOTP_SECRET from .env.local in a password manager.')
