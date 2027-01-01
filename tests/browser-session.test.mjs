import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_SESSION_KEY } from '@nhost/nhost-js/session'

test('editor credentials stay on the current page and ignore old saved sessions', async t => {
  process.env.NEXT_PUBLIC_SUB = 'fixture'
  process.env.NEXT_PUBLIC_REGION = 'test'
  const session = {
    accessToken: 'test.e30.test',
    refreshToken: 'fixture',
    user: { email: 'owner@example.invalid' },
  }
  const saved = new Map([
    [DEFAULT_SESSION_KEY, JSON.stringify(session)],
    ['my2027.sound', 'on'],
  ])
  globalThis.window = {
    localStorage: {
      getItem: key => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
      removeItem: key => saved.delete(key),
    },
  }
  t.after(() => { delete globalThis.window })
  const first = await import('../app/data.ts?first')
  assert.equal(first.nhost.getUserSession(), null)
  first.clearLegacySession()
  first.nhost.sessionStorage.set(session)
  assert.equal(first.nhost.getUserSession().user.email, session.user.email)
  assert.equal(saved.has(DEFAULT_SESSION_KEY), false)
  assert.equal(saved.get('my2027.sound'), 'on')
  const second = await import('../app/data.ts?second')
  assert.equal(second.nhost.getUserSession(), null)
  first.nhost.clearSession()
  assert.equal(first.nhost.getUserSession(), null)
})
