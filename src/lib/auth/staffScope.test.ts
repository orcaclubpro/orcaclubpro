import { describe, expect, mock, test } from 'bun:test'

// The real `payload` package can't load under bun test (undici Agent); the MCP
// marker module only needs its APIError.
mock.module('payload', () => ({ APIError: class APIError extends Error {} }))

const { runAsMcp } = await import('@/lib/payload/access/mcpMoney')
const { accountAccessError, accountScopeWhere, assignedAccountIds, isAssignedTo, isScopeExempt, relId } =
  await import('./staffScope')

const admin = { id: 'a1', role: 'admin' }
const staff = { id: 'u1', role: 'user' }
const client = { id: 'c1', role: 'client' }

describe('relId', () => {
  test('handles ids, populated docs and empties', () => {
    expect(relId('x')).toBe('x')
    expect(relId({ id: 'y' })).toBe('y')
    expect(relId(null)).toBeNull()
    expect(relId({})).toBeNull()
  })
})

describe('isAssignedTo', () => {
  test('matches ids and populated users', () => {
    expect(isAssignedTo(staff, ['u2', 'u1'])).toBe(true)
    expect(isAssignedTo(staff, [{ id: 'u1' }])).toBe(true)
    expect(isAssignedTo(staff, ['u2'])).toBe(false)
    expect(isAssignedTo(staff, undefined)).toBe(false)
  })
})

describe('accountAccessError', () => {
  test('admin always passes, even unassigned', () => {
    expect(accountAccessError(admin, { assignedTo: [] })).toBeNull()
  })
  test('clients are rejected, even for their own account', () => {
    expect(accountAccessError(client, { assignedTo: ['c1'] })).toBe('Forbidden')
  })
  test('anonymous is rejected', () => {
    expect(accountAccessError(null, { assignedTo: ['u1'] })).toBe('Unauthorized')
  })
  test('user passes only when assigned', () => {
    expect(accountAccessError(staff, { assignedTo: ['u1'] })).toBeNull()
    expect(accountAccessError(staff, { assignedTo: [{ id: 'u1' }] })).toBeNull()
    expect(accountAccessError(staff, { assignedTo: ['u2'] })).not.toBeNull()
    expect(accountAccessError(staff, null)).not.toBeNull()
  })
})

describe('MCP exemption (D-2)', () => {
  // A payload stub that fails the test if the assignment lookup runs.
  const noLookup = {
    find: () => {
      throw new Error('assignment lookup must not run for an exempt caller')
    },
  } as any

  test('a `user` under the MCP marker skips assignment scoping', async () => {
    runAsMcp(() => {
      expect(isScopeExempt(staff)).toBe(true)
      expect(accountAccessError(staff, { assignedTo: ['u2'] })).toBeNull()
    })
    expect(await runAsMcp(() => assignedAccountIds(noLookup, staff))).toBe('all')
    expect(await runAsMcp(() => accountScopeWhere(noLookup, staff, 'client'))).toBeNull()
  })

  test('OAuth / API-key logins count as MCP without the async marker', () => {
    expect(isScopeExempt(staff, { user: { ...staff, _strategy: 'oauth-access-token' } } as any)).toBe(true)
    expect(isScopeExempt(staff, { context: { viaMcp: true } } as any)).toBe(true)
    expect(isScopeExempt(staff, { user: { ...staff, _strategy: 'local-jwt' } } as any)).toBe(false)
  })

  test('outside the marker a `user` is still scoped', async () => {
    expect(isScopeExempt(staff)).toBe(false)
    expect(accountAccessError(staff, { assignedTo: ['u2'] })).not.toBeNull()
    const payload = { find: async () => ({ docs: [{ id: 'acc1' }] }) } as any
    expect(await assignedAccountIds(payload, staff)).toEqual(['acc1'])
    expect(await accountScopeWhere(payload, staff, 'client')).toEqual({ client: { in: ['acc1'] } })
  })

  test('clients stay rejected under the marker', async () => {
    runAsMcp(() => {
      expect(isScopeExempt(client)).toBe(false)
      expect(accountAccessError(client, { assignedTo: ['c1'] })).toBe('Forbidden')
    })
    expect(await runAsMcp(() => assignedAccountIds(noLookup, client))).toEqual([])
  })
})
