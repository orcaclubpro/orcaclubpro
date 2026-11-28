/**
 * Staff scoping for money/account operations.
 *
 *   admin  → always passes
 *   client → always rejected (clients use their own-account paths)
 *   user   → must be in the client account's `assignedTo`
 *   MCP    → staff under the MCP marker (`runAsMcp`, `req.context.viaMcp`, or an
 *            OAuth/API-key login) pass like admin, whatever the role (decision
 *            D-2): the shared MCP account keeps its full staff reach. The MCP
 *            route already rejects clients at the door; clients stay rejected here.
 *
 * The pure checks (`accountAccessError`) are unit-tested; the async helpers
 * load the doc with `overrideAccess: true` (the gate itself is the check) and
 * throw `StaffScopeError` on refusal.
 */
import { cache } from 'react'
import type { Payload, PayloadRequest } from 'payload'
import { isMcpRequest } from '@/lib/payload/access/mcpMoney'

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

/**
 * Staff who skip assignment scoping: admins, and any staff member acting under
 * the MCP marker. `req` is optional — server actions called by MCP tools carry
 * the marker on AsyncLocalStorage, which `isMcpRequest` reads without a req.
 */
export function isScopeExempt(
  user: ScopeUser | null | undefined,
  req?: Partial<PayloadRequest> | null,
): boolean {
  if (!user) return false
  if (user.role === 'admin') return true
  return user.role === 'user' && isMcpRequest(req ?? null)
}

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
  if (user.role !== 'admin' && user.role !== 'user') return 'Forbidden'
  if (isScopeExempt(user)) return null
  if (!account) return 'Client account not found'
  return isAssignedTo(user, account.assignedTo) ? null : 'You are not assigned to this client'
}

const lookupAssignedAccountIds = cache(
  async (payload: Payload, user: ScopeUser): Promise<string[]> => {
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

/**
 * Ids of the client accounts this user may act on. `'all'` for admins and
 * MCP-marked staff, `[]` for clients and anonymous. The lookup is cache()d per
 * request; the MCP check runs outside the cache so it can't be memoised across
 * marker boundaries.
 */
export async function assignedAccountIds(
  payload: Payload,
  user: ScopeUser | null | undefined,
): Promise<'all' | string[]> {
  if (!user) return []
  if (isScopeExempt(user)) return 'all'
  if (user.role !== 'user') return []
  return lookupAssignedAccountIds(payload, user)
}

/**
 * Payload `where` that limits a collection to the accounts this user may act
 * on, via `field` (a client-account relationship). null = no constraint.
 * A `user` with no assignments gets a where that matches nothing.
 */
export async function accountScopeWhere(
  payload: Payload,
  user: ScopeUser | null | undefined,
  field: string,
): Promise<Record<string, unknown> | null> {
  const ids = await assignedAccountIds(payload, user)
  if (ids === 'all') return null
  return { [field]: { in: ids.length ? ids : ['000000000000000000000000'] } }
}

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
  if (isScopeExempt(user)) return order
  const accountId = relId(order.clientAccount)
  if (!accountId) throw new StaffScopeError('Order has no client account')
  await assertAccountAccess(payload, user, accountId)
  return order
}
