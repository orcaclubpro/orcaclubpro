import { describe, expect, test } from 'bun:test'

import { mcpDraftLockError, mcpLoggedHoursCheck, retainerOwnershipError, UNBILLED_HOURS_WARNING } from './writeGuards'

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

describe('mcpLoggedHoursCheck: MCP hours stay in the current cycle until its invoice is paid (rule #4)', () => {
  const arrears = (status: string) => [{ retainerCycleStart: '2026-12-10T00:00:00.000Z', status }]
  const inCycle = ['2026-11-20T12:00:00.000Z']

  test('no order: allowed, no warning', () => {
    expect(mcpLoggedHoursCheck({ anchor, now, dates: inCycle, orders: [] })).toEqual({ error: null, warning: null })
  })

  test("this cycle's own (in-advance) order does not count, whatever its status", () => {
    expect(
      mcpLoggedHoursCheck({ anchor, now, dates: inCycle, orders: [{ retainerCycleStart: '2026-11-10T00:00:00.000Z', status: 'paid' }] }),
    ).toEqual({ error: null, warning: null })
  })

  test('arrears invoice sent but unpaid: allowed, with the not-on-the-invoice warning', () => {
    expect(mcpLoggedHoursCheck({ anchor, now, dates: inCycle, orders: arrears('pending') })).toEqual({
      error: null,
      warning: UNBILLED_HOURS_WARNING,
    })
  })

  test('arrears invoice paid: refused', () => {
    const r = mcpLoggedHoursCheck({ anchor, now, dates: inCycle, orders: arrears('paid') })
    expect(r.error).toMatch(/is paid/)
    expect(r.warning).toBeNull()
  })

  test('arrears invoice voided / cancelled: not paid, allowed without a warning', () => {
    expect(mcpLoggedHoursCheck({ anchor, now, dates: inCycle, orders: arrears('cancelled') })).toEqual({
      error: null,
      warning: null,
    })
  })

  test('a voided order plus a paid reissue locks', () => {
    const orders = [...arrears('cancelled'), ...arrears('paid')]
    expect(mcpLoggedHoursCheck({ anchor, now, dates: inCycle, orders }).error).toMatch(/is paid/)
  })

  test('back-dating or future-dating is refused regardless of orders', () => {
    expect(mcpLoggedHoursCheck({ anchor, now, dates: ['2026-11-09T12:00:00.000Z'], orders: [] }).error).toMatch(/not the current one/)
    expect(mcpLoggedHoursCheck({ anchor, now, dates: ['2026-12-10T12:00:00.000Z'], orders: [] }).error).toMatch(/not the current one/)
  })

  test('an edit is judged on both its old and new date', () => {
    expect(
      mcpLoggedHoursCheck({ anchor, now, dates: ['2026-10-15T12:00:00.000Z', '2026-11-15T12:00:00.000Z'], orders: [] }).error,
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
