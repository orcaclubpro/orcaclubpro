'use client'

import { useState } from 'react'
import {
  Receipt, CheckCircle, CalendarDays,
  CreditCard, ChevronDown, ExternalLink, Minus, Package,
} from 'lucide-react'
import { BillingPortalButton } from '@/components/dashboard/BillingPortalButton'
import { PaymentScheduleCard } from '@/components/dashboard/PaymentScheduleCard'
import Link from 'next/link'
import type { Order } from '@/types/payload-types'
import {
  fmtCurrency,
  fmtCurrencyFull,
  fmtDate,
  fmtMonthYear,
  orderDate,
  ORDER_STATUS_CFG,
  type OrderStatusKey,
  type ScheduledPackage,
} from '@/lib/dashboard/utils'

// ─── Types ────────────────────────────────────────────────────────────────────

interface OrdersViewProps {
  allOrders: Order[]
  /** Only what the view needs — the full account doc never crosses to the browser. */
  clientAccount: { id: string; hasBillingPortal: boolean }
  clientPackages?: ScheduledPackage[]
  username?: string
}

type TabType = 'all' | 'pending' | 'paid' | 'cancelled'

// ─── Donut Chart ──────────────────────────────────────────────────────────────

function AccountDonut({
  paidPct, pendingPct, cancelledPct, pendingAmount, hasOrders,
}: {
  paidPct: number
  pendingPct: number
  cancelledPct: number
  pendingAmount: number
  hasOrders: boolean
}) {
  const r = 34
  const c = 2 * Math.PI * r
  const segs = [
    { pct: paidPct, offset: 0, color: '#34d399' },
    { pct: pendingPct, offset: paidPct, color: '#fbbf24' },
    { pct: cancelledPct, offset: paidPct + pendingPct, color: 'rgba(255,255,255,0.06)' },
  ]
  return (
    <div className="relative w-[4.25rem] h-[4.25rem] shrink-0">
      <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="16" />
        {!hasOrders ? (
          <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="16"
            strokeDasharray={`${c} 0`} />
        ) : segs.filter(s => s.pct > 0.005).map((s, i) => (
          <circle key={i} cx="50" cy="50" r={r} fill="none" stroke={s.color} strokeWidth="16"
            strokeDasharray={`${s.pct * c} ${(1 - s.pct) * c}`}
            strokeDashoffset={-s.offset * c} strokeLinecap="butt" />
        ))}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        {pendingAmount > 0 ? (
          <div className="text-center px-1">
            <p className="text-[0.4375rem] text-amber-400/50 font-bold uppercase tracking-wider leading-none">due</p>
            <p className="text-[0.5625rem] font-black text-amber-400 tabular-nums leading-snug mt-px">{fmtCurrency(pendingAmount)}</p>
          </div>
        ) : hasOrders ? (
          <CheckCircle className="size-3.5 text-emerald-400" />
        ) : (
          <Minus className="size-3 text-[var(--space-text-muted)]" />
        )}
      </div>
    </div>
  )
}

// ─── Invoice Row ──────────────────────────────────────────────────────────────

function InvoiceRow({ order, isLast }: { order: Order; isLast: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const statusKey = (order.status ?? 'pending') as OrderStatusKey
  const cfg = ORDER_STATUS_CFG[statusKey] ?? ORDER_STATUS_CFG.pending
  const lineItems = (order.lineItems ?? []) as any[]
  const hasLineItems = lineItems.length > 0
  const showPay = statusKey === 'pending' && order.stripeInvoiceUrl
  const primaryTitle = lineItems[0]?.title ?? 'Invoice'
  const extraCount = lineItems.length - 1

  return (
    <div className="flex gap-0">
      {/* Timeline track */}
      <div className="flex flex-col items-center w-5 shrink-0">
        <div className={`size-2 rounded-full ring-[0.1875rem] ring-[#252525] shrink-0 mt-[1.125rem] ${cfg.dotClass}`} />
        {!isLast && (
          <div className={`w-px flex-1 mt-1.5 ${cfg.lineClass}`} style={{ minHeight: 28 }} />
        )}
      </div>

      {/* Invoice card */}
      <div className={`flex-1 ml-4 mb-4 rounded-xl border overflow-hidden transition-all duration-200 bg-[var(--space-bg-base)] ${cfg.cardClass}`}>

        {/* Card header */}
        <div className="flex items-start gap-3 p-4">
          <div className="flex-1 min-w-0">
            <p className={`text-sm font-semibold leading-snug truncate ${cfg.titleClass}`}>
              {primaryTitle}
              {extraCount > 0 && (
                <span className="text-[0.6875rem] text-[var(--space-text-muted)] font-normal ml-2">+{extraCount} more</span>
              )}
            </p>
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              <span className="text-[0.625rem] text-[var(--space-text-muted)] font-mono">
                #{order.orderNumber ?? `INV-${order.id.slice(-6).toUpperCase()}`}
              </span>
              <span className="text-[var(--space-text-muted)] text-[0.5rem]">·</span>
              <span className="text-[0.625rem] text-[var(--space-text-muted)]">{fmtDate(orderDate(order))}</span>
            </div>
          </div>
          <div className="flex items-start gap-2 shrink-0">
            <span className={`text-base font-bold tabular-nums leading-tight ${cfg.amountClass}`}>
              {fmtCurrencyFull(order.amount ?? 0)}
            </span>
            <span className={`mt-0.5 text-[0.5625rem] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border ${cfg.badgeClass}`}>
              {cfg.label}
            </span>
          </div>
        </div>

        {/* Line items expandable */}
        {hasLineItems && (
          <div className="border-t border-[var(--space-border-hard)]">
            <button
              onClick={() => setExpanded(e => !e)}
              className="w-full flex items-center justify-between px-4 py-2 hover:bg-[var(--space-bg-card-hover)] transition-colors group"
            >
              <span className="flex items-center gap-1.5 text-[0.625rem] text-[var(--space-text-muted)] group-hover:text-[var(--space-text-secondary)] transition-colors font-medium">
                <Package className="size-3 group-hover:opacity-80 transition-colors" style={{ color: 'var(--space-accent)', opacity: 0.5 }} />
                {lineItems.length} line {lineItems.length === 1 ? 'item' : 'items'}
              </span>
              <ChevronDown className={`size-3 text-[var(--space-text-muted)] group-hover:text-[var(--space-text-secondary)] transition-all duration-200 ${expanded ? 'rotate-180' : ''}`} />
            </button>
            {expanded && (
              <div className="pb-3 px-4 space-y-1.5">
                {lineItems.map((item: any, i: number) => (
                  <div key={i} className="flex items-center justify-between gap-4 py-1.5 px-3 rounded-lg bg-[var(--space-bg-card)] border border-[var(--space-border-hard)]">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-[var(--space-text-tertiary)] font-medium truncate">{item.title}</p>
                      <p className="text-[0.625rem] text-[var(--space-text-muted)] mt-0.5">{item.quantity ?? 1} × {fmtCurrencyFull(item.price ?? 0)}</p>
                    </div>
                    <p className="text-xs font-semibold text-[var(--space-text-primary)] tabular-nums shrink-0">
                      {fmtCurrencyFull((item.quantity ?? 1) * (item.price ?? 0))}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Pay Now footer */}
        {showPay && (
          <div className="border-t border-amber-400/[0.08] bg-amber-400/[0.015] px-4 py-3">
            <a
              href={order.stripeInvoiceUrl!}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-400/[0.08] border border-amber-400/20 text-amber-400 text-xs font-semibold hover:bg-amber-400/[0.14] hover:border-amber-400/30 transition-all"
            >
              <CreditCard className="size-3.5" />
              Pay {fmtCurrencyFull(order.amount ?? 0)}
              <ExternalLink className="size-3 opacity-60" />
            </a>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Month Group ──────────────────────────────────────────────────────────────

function MonthGroup({ monthLabel, orders, isLastGroup }: {
  monthLabel: string
  orders: Order[]
  isLastGroup: boolean
}) {
  return (
    <div>
      {/* Month label */}
      <div className="flex items-center gap-3 mb-3">
        <div className="flex items-center gap-0">
          <div className="w-5 flex justify-center shrink-0">
            <div className="size-1 rounded-full bg-[#555555]" />
          </div>
          <span className="ml-4 text-[0.5625rem] font-bold uppercase tracking-[0.22em] text-[var(--space-accent)] font-semibold">
            {monthLabel}
          </span>
        </div>
        <div className="flex-1 h-px bg-[var(--space-divider)]" />
      </div>

      {/* Invoices in this month */}
      {orders.map((order, i) => (
        <InvoiceRow
          key={order.id}
          order={order}
          isLast={isLastGroup && i === orders.length - 1}
        />
      ))}
    </div>
  )
}

// ─── Main Export ──────────────────────────────────────────────────────────────

export function OrdersView({ allOrders, clientAccount, clientPackages = [], username }: OrdersViewProps) {
  const [activeTab, setActiveTab] = useState<TabType>('all')

  const pendingOrders = allOrders.filter(o => o.status === 'pending')
  const paidOrders = allOrders.filter(o => o.status === 'paid')
  const cancelledOrders = allOrders.filter(o => o.status === 'cancelled')

  const pendingAmount = pendingOrders.reduce((s, o) => s + (o.amount ?? 0), 0)
  const paidAmount = paidOrders.reduce((s, o) => s + (o.amount ?? 0), 0)
  const cancelledAmount = cancelledOrders.reduce((s, o) => s + (o.amount ?? 0), 0)
  const totalAmount = pendingAmount + paidAmount + cancelledAmount

  const paidPct = totalAmount > 0 ? paidAmount / totalAmount : 0
  const pendingPct = totalAmount > 0 ? pendingAmount / totalAmount : 0
  const cancelledPct = totalAmount > 0 ? cancelledAmount / totalAmount : 0

  const displayedOrders: Order[] = (() => {
    switch (activeTab) {
      case 'pending': return pendingOrders
      case 'paid': return paidOrders
      case 'cancelled': return cancelledOrders
      default: return allOrders
    }
  })()

  // Group by month for timeline
  const monthGroups: { monthKey: string; monthLabel: string; orders: Order[] }[] = []
  for (const order of displayedOrders) {
    // Group on the effective date, so a backdated invoice files under the month
    // it belongs to rather than the month the row happened to be written.
    const effective = orderDate(order)
    const monthKey = effective.slice(0, 7)
    const monthLabel = fmtMonthYear(effective)
    const existing = monthGroups.find(g => g.monthKey === monthKey)
    if (existing) {
      existing.orders.push(order)
    } else {
      monthGroups.push({ monthKey, monthLabel, orders: [order] })
    }
  }

  const tabs: { id: TabType; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: allOrders.length },
    { id: 'pending', label: 'Pending', count: pendingOrders.length },
    { id: 'paid', label: 'Paid', count: paidOrders.length },
    ...(cancelledOrders.length > 0
      ? [{ id: 'cancelled' as TabType, label: 'Cancelled', count: cancelledOrders.length }]
      : []),
  ]

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-20">

      {/* Page header */}
      <div className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--space-accent)] font-semibold mb-1.5">Billing</p>
        <h1 className="text-3xl font-bold text-[var(--space-text-primary)] tracking-tight">Invoices &amp; Payments</h1>
      </div>

      <div className="flex flex-col lg:flex-row gap-7 items-start">

        {/* ── SIDEBAR ──────────────────────────────────────────────────── */}
        <div className="w-full lg:w-[16.75rem] xl:w-[18rem] shrink-0 space-y-4 lg:sticky lg:top-24">

          {/* Account Balance Card */}
          <div className="rounded-2xl border border-[var(--space-border-hard)] bg-[var(--space-bg-card)] overflow-hidden">
            <div className="px-5 pt-5 pb-4">
              <p className="text-[0.5625rem] font-bold uppercase tracking-[0.28em] text-[var(--space-accent)] font-semibold mb-4">
                Account Overview
              </p>

              {/* Donut + primary balance */}
              <div className="flex items-center gap-4 mb-5">
                <AccountDonut
                  paidPct={paidPct}
                  pendingPct={pendingPct}
                  cancelledPct={cancelledPct}
                  pendingAmount={pendingAmount}
                  hasOrders={allOrders.length > 0}
                />
                <div className="flex-1 min-w-0">
                  {pendingAmount > 0 ? (
                    <>
                      <p className="text-2xl font-black text-amber-400 tabular-nums leading-none">
                        {fmtCurrency(pendingAmount)}
                      </p>
                      <p className="text-[0.6875rem] text-[var(--space-text-muted)] mt-1">outstanding balance</p>
                      {paidAmount > 0 && (
                        <div className="flex items-center gap-1.5 mt-2">
                          <span className="size-1.5 rounded-full bg-emerald-400 shrink-0" />
                          <span className="text-[0.625rem] text-[var(--space-text-muted)]">{fmtCurrency(paidAmount)} paid</span>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="text-xl font-black text-emerald-400 leading-none">
                        {allOrders.length > 0 ? 'All clear' : 'No invoices'}
                      </p>
                      <p className="text-[0.6875rem] text-[var(--space-text-muted)] mt-1">
                        {allOrders.length > 0 ? 'No outstanding balance' : 'Nothing here yet'}
                      </p>
                      {paidAmount > 0 && (
                        <div className="flex items-center gap-1.5 mt-2">
                          <span className="size-1.5 rounded-full bg-emerald-400 shrink-0" />
                          <span className="text-[0.625rem] text-[var(--space-text-muted)]">{fmtCurrency(paidAmount)} total paid</span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Legend dots */}
              <div className="flex items-center gap-4 mb-5">
                {paidPct > 0 && (
                  <div className="flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span className="text-[0.625rem] text-[var(--space-text-tertiary)]">Paid</span>
                  </div>
                )}
                {pendingPct > 0 && (
                  <div className="flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-amber-400 shrink-0" />
                    <span className="text-[0.625rem] text-[var(--space-text-tertiary)]">Pending</span>
                  </div>
                )}
                {cancelledPct > 0 && (
                  <div className="flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-[#555555] shrink-0" />
                    <span className="text-[0.625rem] text-[var(--space-text-tertiary)]">Cancelled</span>
                  </div>
                )}
              </div>

              {/* Stats grid */}
              <div className="grid grid-cols-3 gap-3 pt-4 border-t border-[var(--space-border-hard)]">
                <div>
                  <p className="text-[0.5625rem] text-[var(--space-accent)] font-semibold uppercase tracking-wider font-semibold mb-0.5">Total</p>
                  <p className="text-xl font-bold text-[var(--space-text-primary)] tabular-nums">{allOrders.length}</p>
                </div>
                <div>
                  <p className="text-[0.5625rem] text-[var(--space-accent)] font-semibold uppercase tracking-wider font-semibold mb-0.5">Paid</p>
                  <p className={`text-xl font-bold tabular-nums ${paidOrders.length > 0 ? 'text-emerald-400' : 'text-[var(--space-text-muted)]'}`}>
                    {paidOrders.length}
                  </p>
                </div>
                <div>
                  <p className="text-[0.5625rem] text-[var(--space-accent)] font-semibold uppercase tracking-wider font-semibold mb-0.5">Due</p>
                  <p className={`text-xl font-bold tabular-nums ${pendingOrders.length > 0 ? 'text-amber-400' : 'text-[var(--space-text-muted)]'}`}>
                    {pendingOrders.length}
                  </p>
                </div>
              </div>
            </div>

            {/* Billing portal button */}
            {clientAccount?.id && clientAccount?.hasBillingPortal && (
              <div className="border-t border-[var(--space-border-hard)] px-5 py-3.5">
                <BillingPortalButton
                  clientAccountId={clientAccount.id}
                  variant="subtle"
                  label="Manage Billing"
                />
              </div>
            )}
          </div>

          {/* Payment Schedule */}
          <div className="rounded-2xl border border-[var(--space-border-hard)] bg-[var(--space-bg-card)] overflow-hidden">
            <div className="flex items-center gap-2 px-5 py-3.5 border-b border-[var(--space-border-hard)]">
              <CalendarDays className="size-3.5 shrink-0" style={{ color: 'var(--space-accent)', opacity: 0.6 }} />
              <p className="text-[0.5625rem] font-bold uppercase tracking-[0.25em] text-[var(--space-accent)] font-semibold">
                Payment Schedule
              </p>
            </div>
            <PaymentScheduleCard
              packages={clientPackages}
              getPackageHref={username ? (id) => `/u/${username}/packages/${id}/print` : undefined}
            />
          </div>
        </div>

        {/* ── MAIN CONTENT ──────────────────────────────────────────────── */}
        <div className="flex-1 min-w-0">

          {/* Tab strip */}
          <div className="flex items-center gap-1 mb-7 p-1 bg-[var(--space-bg-card-hover)] border border-[var(--space-border-hard)] rounded-xl w-fit">
            {tabs.map(tab => {
              const isActive = activeTab === tab.id
              const countClass =
                tab.id === 'pending' && tab.count > 0
                  ? 'text-amber-400 bg-amber-400/10'
                  : tab.id === 'paid' && tab.count > 0
                  ? 'text-emerald-400/80 bg-emerald-400/[0.07]'
                  : isActive
                  ? 'text-[var(--space-text-tertiary)] bg-[var(--space-divider)]'
                  : 'text-[var(--space-text-muted)] bg-[var(--space-bg-card-hover)]'
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 ${
                    isActive ? 'bg-[var(--space-bg-base)] text-[var(--space-text-primary)]' : 'text-[var(--space-text-muted)] hover:text-[var(--space-text-tertiary)]'
                  }`}
                >
                  {tab.label}
                  {tab.count > 0 && (
                    <span className={`text-[0.5625rem] font-bold px-1.5 py-0.5 rounded-full leading-none ${countClass}`}>
                      {tab.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Empty state */}
          {displayedOrders.length === 0 && (
            <div className="flex flex-col items-center justify-center py-10 sm:py-16 text-center">
              <div className="inline-flex p-3 rounded-xl border border-[var(--space-border-hard)] bg-[var(--space-bg-card)] mb-3">
                <Receipt className="size-5 text-[var(--space-text-muted)]" />
              </div>
              <p className="text-sm font-semibold text-[var(--space-text-secondary)]">
                {activeTab === 'all' ? 'No invoices yet' : `No ${activeTab} invoices`}
              </p>
              <p className="text-xs text-[var(--space-text-muted)] mt-1 max-w-xs leading-relaxed">
                {activeTab === 'all'
                  ? 'Invoices will appear here once work begins.'
                  : `You have no ${activeTab} invoices at this time.`}
              </p>
            </div>
          )}

          {/* Grouped timeline */}
          {monthGroups.length > 0 && (
            <div className="pl-1">
              {monthGroups.map((group, gi) => (
                <div
                  key={group.monthKey}
                  className="animate-in fade-in slide-in-from-bottom-2 duration-300"
                  style={{ animationDelay: `${Math.min(gi * 40, 160)}ms` }}
                >
                  <MonthGroup
                    monthLabel={group.monthLabel}
                    orders={group.orders}
                    isLastGroup={gi === monthGroups.length - 1}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
