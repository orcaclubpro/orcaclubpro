import { describe, expect, test } from 'bun:test'

import { mcpDraftLockError, mcpLoggedHoursLockError, retainerOwnershipError } from './writeGuards'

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

// Anchor day 10: cycles run Nov 10 – Dec 9, Dec 10 – Jan 9, ...
const anchor = '2026-07-10T00:00:00.000Z'
const now = '2026-11-24T18:00:00.000Z' // current cycle: Nov 10 – Dec 9, 2026

describe('mcpLoggedHoursLockError: MCP hours stay in the current, unbilled cycle (audit 2026-11-24)', () => {
  test('a date in the current cycle with no arrears invoice passes', () => {
    expect(
      mcpLoggedHoursLockError({ anchor, now, dates: ['2026-11-12T12:00:00.000Z'], invoicedCycleStarts: ['2026-11-10T00:00:00.000Z'] }),
    ).toBeNull() // the order for THIS cycle (billed in advance) does not lock its hours
  })

  test('back-dating into an earlier cycle is refused', () => {
    expect(
      mcpLoggedHoursLockError({ anchor, now, dates: ['2026-11-09T12:00:00.000Z'], invoicedCycleStarts: [] }),
    ).toMatch(/not the current one/)
  })

  test('a future-cycle date is refused', () => {
    expect(
      mcpLoggedHoursLockError({ anchor, now, dates: ['2026-12-10T12:00:00.000Z'], invoicedCycleStarts: [] }),
    ).toMatch(/not the current one/)
  })

  test("once next month's invoice exists, the current cycle's hours are locked", () => {
    expect(
      mcpLoggedHoursLockError({ anchor, now, dates: ['2026-11-20T12:00:00.000Z'], invoicedCycleStarts: ['2026-12-10T00:00:00.000Z'] }),
    ).toMatch(/already invoiced/)
  })

  test('an edit is judged on both its old and new date', () => {
    expect(
      mcpLoggedHoursLockError({
        anchor,
        now,
        dates: ['2026-10-15T12:00:00.000Z', '2026-11-15T12:00:00.000Z'],
        invoicedCycleStarts: [],
      }),
    ).toMatch(/2026-10-15/)
  })
})

describe('mcpDraftLockError: planned work can plan ahead but not back-date', () => {
  test('current and future cycles pass', () => {
    expect(mcpDraftLockError({ anchor, now, dates: ['2026-11-10T12:00:00.000Z'] })).toBeNull()
    expect(mcpDraftLockError({ anchor, now, dates: ['2026-12-15T12:00:00.000Z'] })).toBeNull()
  })

  test('a closed cycle is refused', () => {
    expect(mcpDraftLockError({ anchor, now, dates: ['2026-11-09T12:00:00.000Z'] })).toMatch(/closed/)
  })
})
