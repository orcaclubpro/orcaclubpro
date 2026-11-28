'use client'

import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ExternalLink } from 'lucide-react'
import { orderDate } from '@/lib/dashboard/utils'
import { summarizeOrders } from '@/lib/dashboard/summarizeOrders'

export interface OrderSummary {
  id: string
  orderNumber?: string | null
  amount: number
  status: 'pending' | 'paid' | 'cancelled'
  stripeInvoiceUrl?: string | null
  createdAt: string
  /** Staff-set effective date. Overrides createdAt wherever the order is dated. */
  issuedAt?: string | null
}

interface BalanceCardProps {
  orders: OrderSummary[]
  activeProjectCount: number
  mostRecentOrder: OrderSummary | null
}

const fmt = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n)

const fmtCompact = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n)

function DonutSegment({
  pct,
  offset,
  color,
  r = 40,
}: {
  pct: number
  offset: number
  color: string
  r?: number
}) {
  const circumference = 2 * Math.PI * r
  return (
    <circle
      cx="50"
      cy="50"
      r={r}
      fill="none"
      stroke={color}
      strokeWidth="10"
      strokeDasharray={`${pct * circumference} ${(1 - pct) * circumference}`}
      strokeDashoffset={-offset * circumference}
      transform="rotate(-90 50 50)"
      strokeLinecap="butt"
    />
  )
}

export function BalanceCard({ orders, activeProjectCount, mostRecentOrder }: BalanceCardProps) {
  const [dialogOpen, setDialogOpen] = useState(false)

  // Cancelled (void) invoices are excluded from every total, count and donut share.
  const summary = summarizeOrders(orders)
  const { paidAmount, pendingAmount, totalAmount, billedCount } = summary

  const pendingOrders = orders.filter(o => o.status === 'pending')

  // A $0-only history still reads as fully paid rather than an empty ring.
  const paidPct = totalAmount > 0 ? summary.paidPct : (billedCount === 0 ? 0 : 1)
  const pendingPct = summary.pendingPct

  const paidOffset = 0
  const pendingOffset = paidPct

  const hasOrders = billedCount > 0

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[var(--space-border-hard)] bg-[var(--space-bg-card)] p-6 sm:p-7">
      {pendingAmount > 0 && (
        <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-[var(--space-status-warn-soft)] blur-3xl pointer-events-none animate-pulse" />
      )}

      <div className="relative z-10">
        <p className="text-[0.5625rem] font-semibold uppercase tracking-[0.25em] text-[var(--space-text-muted)] mb-5">
          Account Overview
        </p>

        {/* Top: donut + summary */}
        <div className="flex items-center gap-6 mb-5">

          {/* SVG donut */}
          <div className="relative shrink-0 w-24 h-24">
            <svg viewBox="0 0 100 100" className="w-full h-full">
              {/* Background track */}
              <circle cx="50" cy="50" r="40" fill="none" stroke="var(--space-divider)" strokeWidth="10" />
              {!hasOrders ? (
                <DonutSegment pct={1} offset={0} color="var(--space-divider)" />
              ) : (
                <>
                  {paidPct > 0 && <DonutSegment pct={paidPct} offset={paidOffset} color="var(--space-status-ok)" />}
                  {pendingPct > 0 && <DonutSegment pct={pendingPct} offset={pendingOffset} color="var(--space-status-warn)" />}
                </>
              )}
            </svg>
            {/* Center label */}
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-center px-1">
                {pendingAmount > 0 ? (
                  <>
                    <p className="text-[0.5rem] text-[var(--space-status-warn)] opacity-70 font-semibold uppercase tracking-wider leading-none mb-0.5">due</p>
                    <p className="text-[0.625rem] font-black text-[var(--space-status-warn)] tabular-nums leading-none">
                      {fmtCompact(pendingAmount)}
                    </p>
                  </>
                ) : hasOrders ? (
                  <p className="text-base font-bold text-[var(--space-status-ok)] leading-none">✓</p>
                ) : (
                  <p className="text-[0.5625rem] text-[var(--space-text-muted)] leading-none">—</p>
                )}
              </div>
            </div>
          </div>

          {/* Summary text */}
          <div className="flex-1 space-y-2">
            {pendingAmount > 0 ? (
              <>
                <div>
                  <p className="text-2xl sm:text-3xl font-black tabular-nums tracking-tight text-[var(--space-status-warn)]">
                    {fmt(pendingAmount)}
                  </p>
                  <p className="text-xs text-[var(--space-text-secondary)] mt-0.5">
                    {pendingOrders.length} pending invoice{pendingOrders.length !== 1 ? 's' : ''}
                  </p>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  {paidAmount > 0 && (
                    <span className="flex items-center gap-1 text-[0.625rem] text-[var(--space-text-secondary)]">
                      <span className="size-1.5 rounded-full bg-[var(--space-status-ok)] shrink-0" />
                      {fmt(paidAmount)} paid
                    </span>
                  )}
                  <span className="flex items-center gap-1 text-[0.625rem] text-[var(--space-text-secondary)]">
                    <span className="size-1.5 rounded-full bg-[var(--space-status-warn)] shrink-0" />
                    {fmt(pendingAmount)} due
                  </span>
                </div>
                <button
                  onClick={() => setDialogOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--space-status-warn-soft)] border border-[var(--space-status-warn-line)] text-[var(--space-status-warn)] hover:border-[var(--space-status-warn)] transition-all"
                >
                  View &amp; Pay Invoices
                  <ExternalLink className="size-3" />
                </button>
              </>
            ) : (
              <>
                <div>
                  <p className="text-2xl sm:text-3xl font-black text-[var(--space-status-ok)]">
                    {hasOrders ? 'All clear' : 'No invoices'}
                  </p>
                  <p className="text-xs text-[var(--space-text-secondary)] mt-0.5">
                    {hasOrders ? 'No outstanding invoices' : 'Nothing yet'}
                  </p>
                </div>
                {paidAmount > 0 && (
                  <span className="flex items-center gap-1 text-[0.625rem] text-[var(--space-text-secondary)]">
                    <span className="size-1.5 rounded-full bg-[var(--space-status-ok)] shrink-0" />
                    {fmt(paidAmount)} paid total
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* Divider */}
        <div className="border-t border-[var(--space-border-hard)] mb-5" />

        {/* Bottom metrics */}
        <div className="grid grid-cols-3 gap-4">
          <div>
            <p className="text-[0.5625rem] text-[var(--space-text-muted)] uppercase tracking-wider font-semibold mb-1">Projects</p>
            <p className="text-2xl font-bold text-[var(--space-text-primary)] tabular-nums">{activeProjectCount}</p>
            <p className="text-[0.625rem] text-[var(--space-text-muted)]">Active</p>
          </div>
          <div>
            <p className="text-[0.5625rem] text-[var(--space-text-muted)] uppercase tracking-wider font-semibold mb-1">Invoices</p>
            <p className="text-2xl font-bold text-[var(--space-text-primary)] tabular-nums">{billedCount}</p>
            <p className="text-[0.625rem] text-[var(--space-text-muted)]">Total</p>
          </div>
          {mostRecentOrder && (
            <div>
              <p className="text-[0.5625rem] text-[var(--space-text-muted)] uppercase tracking-wider font-semibold mb-1">Latest</p>
              <span className={`inline-flex items-center gap-1 text-[0.625rem] font-semibold px-2 py-0.5 rounded-full border mt-1 ${
                mostRecentOrder.status === 'paid'
                  ? 'text-[var(--space-status-ok)] bg-[var(--space-status-ok-soft)] border-[var(--space-status-ok-line)]'
                  : mostRecentOrder.status === 'pending'
                    ? 'text-[var(--space-status-warn)] bg-[var(--space-status-warn-soft)] border-[var(--space-status-warn-line)]'
                    : 'text-[var(--space-status-danger)] bg-[var(--space-status-danger-soft)] border-[var(--space-status-danger-line)]'
              }`}>
                <span className={`size-1 rounded-full ${
                  mostRecentOrder.status === 'paid' ? 'bg-[var(--space-status-ok)]' :
                  mostRecentOrder.status === 'pending' ? 'bg-[var(--space-status-warn)]' : 'bg-[var(--space-status-danger)]'
                }`} />
                {mostRecentOrder.status === 'paid' ? 'Paid' : mostRecentOrder.status === 'pending' ? 'Pending' : 'Cancelled'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Pay Invoices Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="bg-[var(--space-bg-base)] border-[var(--space-border-hard)] max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[var(--space-text-primary)] text-base font-semibold">
              Outstanding Invoices
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 mt-2">
            {pendingOrders.map(order => (
              <div
                key={order.id}
                className="flex items-center justify-between gap-4 px-4 py-3 rounded-xl bg-[var(--space-bg-card-hover)] border border-[var(--space-border-hard)]"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--space-text-primary)] truncate">
                    {/* The number is the Stripe invoice number — never invent one. */}
                    {order.orderNumber ?? 'Draft'}
                  </p>
                  <p className="text-[0.625rem] text-[var(--space-text-secondary)] mt-0.5">
                    {new Date(orderDate(order)).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <p className="text-sm font-bold text-[var(--space-status-warn)] tabular-nums">
                    {fmt(order.amount)}
                  </p>
                  {order.stripeInvoiceUrl ? (
                    <a
                      href={order.stripeInvoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--space-status-warn-soft)] border border-[var(--space-status-warn-line)] text-[var(--space-status-warn)] hover:border-[var(--space-status-warn)] transition-all whitespace-nowrap"
                    >
                      Pay <ExternalLink className="size-3" />
                    </a>
                  ) : (
                    <span className="text-xs text-[var(--space-text-muted)] italic">No link</span>
                  )}
                </div>
              </div>
            ))}
          </div>
          {pendingOrders.length > 1 && (
            <div className="pt-3 mt-2 border-t border-[var(--space-border-hard)] flex items-center justify-between">
              <p className="text-xs text-[var(--space-text-secondary)]">Total outstanding</p>
              <p className="text-sm font-bold text-[var(--space-status-warn)] tabular-nums">{fmt(pendingAmount)}</p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
