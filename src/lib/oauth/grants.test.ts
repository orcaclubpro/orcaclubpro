import { describe, expect, test } from 'bun:test'

import { REFRESH_GRACE_MS, hashToken, mcpResource } from './core'
import { OAuthError, refreshTokens } from './grants'
import { lockedAt } from './strategy'

/**
 * In-memory stand-in for the oauth-grants Mongoose model: one document, and
 * just enough of the filter language refreshTokens uses (equality incl. null,
 * `$gt` on dates). findOneAndUpdate is atomic by construction here.
 */
function fakePayload(doc: Record<string, any>) {
  const matches = (filter: Record<string, any>) =>
    Object.entries(filter).every(([k, cond]) => {
      const v = doc[k] ?? null
      if (cond && typeof cond === 'object' && !(cond instanceof Date) && '$gt' in cond) {
        return v !== null && new Date(v).getTime() > new Date(cond.$gt).getTime()
      }
      return v === cond
    })
  const model = {
    findOneAndUpdate: async (filter: Record<string, any>, update: { $set: Record<string, any> }) => {
      if (!matches(filter)) return null
      const before = { ...doc }
      Object.assign(doc, update.$set)
      return before
    },
  }
  return { payload: { db: { collections: { 'oauth-grants': model } } } as any, doc }
}

const CLIENT = 'client-1'

async function freshGrant() {
  const r1 = 'oc_rt_first'
  const { payload, doc } = fakePayload({
    _id: 'g1',
    clientId: CLIENT,
    resource: mcpResource(),
    revokedAt: null,
    refreshTokenHash: hashToken(r1),
    refreshExpiresAt: new Date(Date.now() + 86_400_000),
  })
  return { payload, doc, r1 }
}

const refresh = (payload: any, refreshToken: string) => refreshTokens(payload, { refreshToken, clientId: CLIENT })

describe('refresh rotation (#8)', () => {
  test('normal rotation works and the old token gets one grace retry', async () => {
    const { payload, doc, r1 } = await freshGrant()
    const t2 = await refresh(payload, r1)
    expect(doc.refreshTokenHash).toBe(hashToken(t2.refresh_token))
    expect(doc.previousRefreshTokenHash).toBe(hashToken(r1))

    // Lost response: the client retries with r1 inside the window → served once.
    const t3 = await refresh(payload, r1)
    expect(doc.refreshTokenHash).toBe(hashToken(t3.refresh_token))
    expect(doc.rotatedAt).toBeNull()
    expect(doc.revokedAt).toBeNull()
  })

  test('a second use of the grace token is a replay and revokes the grant', async () => {
    const { payload, doc, r1 } = await freshGrant()
    await refresh(payload, r1)
    const t3 = await refresh(payload, r1) // grace use
    await expect(refresh(payload, r1)).rejects.toThrow(/already used; the grant has been revoked/)
    expect(doc.revokedAt).toBeInstanceOf(Date)
    // The legitimate holder's newest token dies with the grant.
    await expect(refresh(payload, t3.refresh_token)).rejects.toBeInstanceOf(OAuthError)
  })

  test('the old token after the grace window revokes the grant', async () => {
    const { payload, doc, r1 } = await freshGrant()
    await refresh(payload, r1)
    doc.rotatedAt = new Date(Date.now() - REFRESH_GRACE_MS - 1000)
    await expect(refresh(payload, r1)).rejects.toThrow(/revoked/)
    expect(doc.revokedAt).toBeInstanceOf(Date)
  })

  test('an unknown token is refused without touching the grant', async () => {
    const { payload, doc } = await freshGrant()
    await expect(refresh(payload, 'oc_rt_nope')).rejects.toThrow(/invalid, expired, or revoked/)
    expect(doc.revokedAt).toBeNull()
  })
})

describe('OAuth strategy lockUntil (#9)', () => {
  const now = Date.parse('2026-11-27T12:00:00Z')
  test('a future lockUntil locks', () => expect(lockedAt('2026-11-27T12:10:00Z', now)).toBe(true))
  test('a past or missing lockUntil does not', () => {
    expect(lockedAt('2026-11-27T11:59:00Z', now)).toBe(false)
    expect(lockedAt(null, now)).toBe(false)
    expect(lockedAt(undefined, now)).toBe(false)
    expect(lockedAt('garbage', now)).toBe(false)
  })
})
