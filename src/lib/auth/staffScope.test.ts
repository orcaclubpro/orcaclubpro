import { describe, expect, test } from 'bun:test'

import { accountAccessError, isAssignedTo, relId } from './staffScope'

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
