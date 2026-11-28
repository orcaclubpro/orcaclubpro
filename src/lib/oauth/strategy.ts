/**
 * Payload auth strategy: `Authorization: Bearer oc_at_…` → the staff user who approved it.
 *
 * Registered on Users (`auth.strategies`). Payload runs custom strategies before its
 * API-key and JWT strategies (payload/dist/index.js), so `payload.auth({ headers })`
 * — and through it `getCurrentUser()` and every server action the MCP tools wrap —
 * resolves an OAuth caller with no code path of its own.
 *
 * Any other Authorization value returns `{ user: null }` untouched, falling through to
 * the API-key and JWT strategies (Payload's JWT strategy also reads `Bearer`, which is
 * why the `oc_at_` prefix gates this one).
 */
import type { AuthStrategy, AuthStrategyResult, Payload } from 'payload'

import { ACCESS_PREFIX } from './core'
import { userIdForAccessToken } from './grants'

/**
 * Is the user locked out (`lockUntil` in the future)? `lockUntil` is a hidden auth
 * field, so it is read straight from the model rather than by widening the user
 * read with showHiddenFields (which would also put hash/salt on req.user).
 */
export async function isLocked(payload: Pick<Payload, 'db'>, userId: string, now = Date.now()): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const users = (payload.db as any).collections?.users
  const doc = await users?.findOne({ _id: userId }, { lockUntil: 1 }).lean()
  return lockedAt(doc?.lockUntil, now)
}

/** Pure: is a `lockUntil` value still in force at `now`? */
export function lockedAt(lockUntil: unknown, now = Date.now()): boolean {
  if (!lockUntil) return false
  const t = new Date(lockUntil as string | Date).getTime()
  return Number.isFinite(t) && t > now
}

export const oauthAccessTokenStrategy: AuthStrategy = {
  name: 'oauth-access-token',
  authenticate: async ({ headers, payload }) => {
    const header = headers.get('Authorization')
    if (!header?.startsWith(`Bearer ${ACCESS_PREFIX}`)) return { user: null }

    const userId = await userIdForAccessToken(payload, header.slice('Bearer '.length).trim())
    if (!userId) return { user: null }

    const user = await payload.findByID({ collection: 'users', id: userId, overrideAccess: true, depth: 0 }).catch(() => null)
    // Staff only — a client-role user can never hold a grant, but if a role changes after
    // approval the token dies with it.
    if (!user || user.role === 'client') return { user: null }
    // A locked account (too many failed logins) can't act through an OAuth token either.
    if (await isLocked(payload, userId)) return { user: null }

    // Same shape Payload's own API-key strategy returns (generated `sessions` is nullable,
    // BaseUser's is not — hence the cast).
    return {
      user: { ...user, collection: 'users', _strategy: 'oauth-access-token' } as AuthStrategyResult['user'],
    }
  },
}
