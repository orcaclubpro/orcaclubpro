import { describe, expect, test } from 'bun:test'

import { signVaultSession, VAULT_MAX_AGE, verifyVaultSession } from './session'

const SECRET = 'test-secret-value'
const now = 1_800_000_000_000

describe('vault session cookie', () => {
  test('a signed value verifies for its own user', () => {
    const v = signVaultSession('u1', now, SECRET)
    expect(verifyVaultSession(v, 'u1', now + 1000, SECRET)).toBe(now)
  })

  test('the old plain-JSON cookie does not unlock', () => {
    const forged = JSON.stringify({ userId: 'u1', unlockedAt: new Date(now).toISOString() })
    expect(verifyVaultSession(forged, 'u1', now, SECRET)).toBeNull()
  })

  test('another user, a tampered time, or a wrong key is rejected', () => {
    const v = signVaultSession('u1', now, SECRET)
    expect(verifyVaultSession(v, 'u2', now, SECRET)).toBeNull()
    const [id, , sig] = v.split('.')
    expect(verifyVaultSession(`${id}.${now + 5000}.${sig}`, 'u1', now + 5000, SECRET)).toBeNull()
    expect(verifyVaultSession(v, 'u1', now, 'other-secret')).toBeNull()
    expect(verifyVaultSession(`u2.${now}.${sig}`, 'u2', now, SECRET)).toBeNull()
  })

  test('expires after VAULT_MAX_AGE of inactivity and refuses future times', () => {
    const v = signVaultSession('u1', now, SECRET)
    expect(verifyVaultSession(v, 'u1', now + VAULT_MAX_AGE * 1000 + 1, SECRET)).toBeNull()
    expect(verifyVaultSession(signVaultSession('u1', now + 10 * 60_000, SECRET), 'u1', now, SECRET)).toBeNull()
  })

  test('garbage is rejected without throwing', () => {
    for (const raw of [null, undefined, '', 'a.b', 'u1.x.y', `u1.${now}.zz`, 'u1.1.2.3']) {
      expect(verifyVaultSession(raw as any, 'u1', now, SECRET)).toBeNull()
    }
  })
})
