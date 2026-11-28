// Pure roll-up of a client's orders for the money views (BalanceCard, OrdersView).
//
// Cancelled (void) invoices are never money the client owes or paid, so they are
// excluded from every total, count and donut share here. Views that list
// cancelled invoices (the Cancelled tab) read `cancelledCount` / `cancelledAmount`
// separately.

export interface SummarizableOrder {
  amount?: number | null
  status?: string | null
}

export interface OrdersSummary {
  paidAmount: number
  pendingAmount: number
  cancelledAmount: number
  /** paid + pending — cancelled excluded. */
  totalAmount: number
  paidCount: number
  pendingCount: number
  cancelledCount: number
  /** paid + pending invoices — cancelled excluded. */
  billedCount: number
  /** Share of totalAmount, 0..1. */
  paidPct: number
  /** Share of totalAmount, 0..1. */
  pendingPct: number
}

function safeAmount(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}

export function summarizeOrders(orders: readonly SummarizableOrder[]): OrdersSummary {
  let paidAmount = 0
  let pendingAmount = 0
  let cancelledAmount = 0
  let paidCount = 0
  let pendingCount = 0
  let cancelledCount = 0

  for (const o of orders) {
    const amount = safeAmount(o.amount)
    switch (o.status) {
      case 'paid':
        paidAmount += amount
        paidCount++
        break
      case 'cancelled':
        cancelledAmount += amount
        cancelledCount++
        break
      case 'pending':
      default:
        // Orders default to pending (Orders.status defaultValue) — an unset
        // status is still an open invoice, never silently dropped.
        pendingAmount += amount
        pendingCount++
        break
    }
  }

  const totalAmount = paidAmount + pendingAmount
  return {
    paidAmount,
    pendingAmount,
    cancelledAmount,
    totalAmount,
    paidCount,
    pendingCount,
    cancelledCount,
    billedCount: paidCount + pendingCount,
    paidPct: totalAmount > 0 ? paidAmount / totalAmount : 0,
    pendingPct: totalAmount > 0 ? pendingAmount / totalAmount : 0,
  }
}
