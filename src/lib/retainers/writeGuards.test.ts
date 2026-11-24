import { describe, expect, test } from 'bun:test'

import { retainerOwnershipError } from './writeGuards'

describe('retainerOwnershipError: entries land only on the named client retainer', () => {
  test('missing retainer is refused (logHours wording kept)', () => {
    expect(retainerOwnershipError(null, 'r1', 'c1')).toContain('not found. Hours must be logged against an existing retainer')
  })

  test("another client's retainer is refused (create_draft_entry, audit 2026-11-24)", () => {
    const err = retainerOwnershipError({ clientAccount: 'cA' }, 'r1', 'cB', {
      noun: 'Planned work must be added',
      nothing: 'nothing was planned',
    })
    expect(err).toBe('Retainer r1 does not belong to client account cB; nothing was planned.')
  })

  test('matching client passes, populated or bare relation', () => {
    expect(retainerOwnershipError({ clientAccount: 'cA' }, 'r1', 'cA')).toBeNull()
    expect(retainerOwnershipError({ clientAccount: { id: 'cA' } }, 'r1', 'cA')).toBeNull()
  })
})
