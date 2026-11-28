/**
 * Staff scoping for money/account operations.
 *
 *   admin  → always passes
 *   client → always rejected (clients use their own-account paths)
 *   user   → must be in the client account's `assignedTo`
 *
 * The pure checks (`accountAccessError`) are unit-tested; the async helpers
 * load the doc with `overrideAccess: true` (the gate itself is the check) and
 * throw `StaffScopeError` on refusal.
 */
import { cache } from 'react'
import type { Payload } from 'payload'

export type ScopeUser = { id: string | number; role?: string | null }

export class StaffScopeError extends Error {
  status: number
  constructor(message: string, status = 403) {
    super(message)
    this.name = 'StaffScopeError'
    this.status = status
  }
}

/** Relationship value (id or populated doc) → id string. */
export const relId = (value: unknown): string | null => {
  if (value == null) return null
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (typeof value === 'object' && 'id' in (value as any) && (value as any).id != null) {
    return String((value as any).id)
  }
  return null
}

export const isAdmin = (user: ScopeUser | null | undefined) => user?.role === 'admin'
export const isStaff = (user: ScopeUser | null | undefined) =>
  user?.role === 'admin' || user?.role === 'user'

/** True when `user` appears in an `assignedTo` relationship value. */
export function isAssignedTo(user: ScopeUser, assignedTo: unknown): boolean {
  const me = String(user.id)
  const list = Array.isArray(assignedTo) ? assignedTo : assignedTo == null ? [] : [assignedTo]
  return list.some((v) => relId(v) === me)
}

/**
 * Pure decision for "may this user act on this client account?".
 * Returns null when allowed, else a refusal message.
 */
export function accountAccessError(
  user: ScopeUser | null | undefined,
  account: { assignedTo?: unknown } | null | undefined,
): string | null {
  if (!user) return 'Unauthorized'
  if (user.role === 'admin') return null
  if (user.role !== 'user') return 'Forbidden'
  if (!account) return 'Client account not found'
  return isAssignedTo(user, account.assignedTo) ? null : 'You are not assigned to this client'
}

/**
 * Ids of the client accounts this user may act on. `'all'` for admins,
 * `[]` for clients and anonymous. cache()d per request.
 */
export const assignedAccountIds = cache(
  async (payload: Payload, user: ScopeUser | null | undefined): Promise<'all' | string[]> => {
    if (!user) return []
    if (user.role === 'admin') return 'all'
    if (user.role !== 'user') return []
    const { docs } = await payload.find({
      collection: 'client-accounts',
      where: { assignedTo: { contains: user.id } },
      depth: 0,
      limit: 0,
      pagination: false,
      select: { name: true },
      overrideAccess: true,
    })
    return docs.map((d: any) => String(d.id))
  },
)

/** Loads the account and throws StaffScopeError unless the user may act on it. */
export async function assertAccountAccess(
  payload: Payload,
  user: ScopeUser | null | undefined,
  accountId: string,
) {
  if (!user) throw new StaffScopeError('Unauthorized', 401)
  if (!isStaff(user)) throw new StaffScopeError('Forbidden')
  let account: any = null
  try {
    account = await payload.findByID({
      collection: 'client-accounts',
      id: accountId,
      depth: 0,
      overrideAccess: true,
    })
  } catch {
    account = null
  }
  if (!account) throw new StaffScopeError('Client account not found', 404)
  const err = accountAccessError(user, account)
  if (err) throw new StaffScopeError(err)
  return account
}

/** Loads the order, then checks access to its client account. */
export async function assertOrderAccess(
  payload: Payload,
  user: ScopeUser | null | undefined,
  orderId: string,
) {
  if (!user) throw new StaffScopeError('Unauthorized', 401)
  if (!isStaff(user)) throw new StaffScopeError('Forbidden')
  let order: any = null
  try {
    order = await payload.findByID({ collection: 'orders', id: orderId, depth: 0, overrideAccess: true })
  } catch {
    order = null
  }
  if (!order) throw new StaffScopeError('Order not found', 404)
  if (isAdmin(user)) return order
  const accountId = relId(order.clientAccount)
  if (!accountId) throw new StaffScopeError('Order has no client account')
  await assertAccountAccess(payload, user, accountId)
  return order
}
