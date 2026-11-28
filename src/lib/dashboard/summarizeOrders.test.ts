import { describe, expect, test } from 'bun:test'
import { summarizeOrders } from './summarizeOrders'

describe('summarizeOrders', () => {
  test('empty list is all zeros', () => {
    const s = summarizeOrders([])
    expect(s.totalAmount).toBe(0)
    expect(s.billedCount).toBe(0)
    expect(s.paidPct).toBe(0)
    expect(s.pendingPct).toBe(0)
  })

  test('cancelled invoices are excluded from totals, counts and shares', () => {
    const s = summarizeOrders([
      { status: 'paid', amount: 300 },
      { status: 'pending', amount: 100 },
      { status: 'cancelled', amount: 5000 },
    ])
    expect(s.totalAmount).toBe(400)
    expect(s.billedCount).toBe(2)
    expect(s.paidPct).toBeCloseTo(0.75)
    expect(s.pendingPct).toBeCloseTo(0.25)
    expect(s.paidPct + s.pendingPct).toBeCloseTo(1)
    // Still reported on its own for the Cancelled tab.
    expect(s.cancelledAmount).toBe(5000)
    expect(s.cancelledCount).toBe(1)
  })

  test('only cancelled invoices: nothing owed, nothing paid', () => {
    const s = summarizeOrders([{ status: 'cancelled', amount: 900 }])
    expect(s.totalAmount).toBe(0)
    expect(s.pendingAmount).toBe(0)
    expect(s.billedCount).toBe(0)
    expect(s.paidPct).toBe(0)
  })

  test('missing amounts count as zero; unset status counts as pending', () => {
    const s = summarizeOrders([
      { status: 'paid', amount: null },
      { status: null, amount: 50 },
      { amount: Number.NaN, status: 'pending' },
    ])
    expect(s.paidAmount).toBe(0)
    expect(s.pendingAmount).toBe(50)
    expect(s.pendingCount).toBe(2)
    expect(s.paidCount).toBe(1)
  })
})
