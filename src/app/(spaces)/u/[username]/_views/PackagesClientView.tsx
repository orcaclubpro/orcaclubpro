'use client'

import { useState, useEffect, useRef } from 'react'
import {
  ChevronLeft, ChevronRight, Check, Plus,
  Sparkles, CalendarDays,
} from 'lucide-react'
import { cn } from '@/lib/utils'

// ── Types ──────────────────────────────────────────────────────────────────────

interface LineItem {
  name: string
  description?: string | null
  price: number
  adjustedPrice?: number | null
  quantity?: number
  isRecurring?: boolean
  recurringInterval?: 'month' | 'year'
  /** An optional extra — shown apart from what's included, and left out of the total. */
  isAddOn?: boolean
}

interface ScheduledEntry {
  id: string
  label: string
  amount: number
  dueDate?: string | null
  orderId?: string | null
}

interface PackageDoc {
  id: string
  name: string
  description?: string | null
  coverMessage?: string | null
  lineItems?: LineItem[]
  paymentSchedule?: ScheduledEntry[]
  status?: string
}

interface PackagesClientViewProps {
  clientPackages: PackageDoc[]
  username: string
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function fmt(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n)
}

/** Add-ons are an offer, not a charge — they never enter a total. */
function computeTotals(lineItems: LineItem[] = []) {
  let oneTime = 0, monthly = 0, annual = 0
  for (const item of lineItems) {
    if (item.isAddOn) continue
    const total = (item.adjustedPrice ?? item.price ?? 0) * (item.quantity ?? 1)
    if (item.isRecurring) {
      if (item.recurringInterval === 'year') annual += total
      else monthly += total
    } else {
      oneTime += total
    }
  }
  return { oneTime, monthly, annual }
}

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return ''
  const parts = isoDate.split('T')[0].split('-').map(Number)
  if (parts.length !== 3 || parts.some(isNaN)) return ''
  const [y, m, d] = parts
  const date = new Date(y, m - 1, d)
  if (!isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

function statusStyle(status?: string) {
  switch (status) {
    case 'accepted': return 'text-[var(--space-status-ok)] border-[var(--space-status-ok-line)] bg-[var(--space-status-ok-soft)]'
    case 'sent':     return 'text-[var(--space-accent)] border-[var(--space-border-hard)] bg-[var(--space-accent-soft)]'
    default:         return 'text-[var(--space-text-muted)] border-[var(--space-border-hard)] bg-[var(--space-bg-surface)]'
  }
}

// ── Package Detail Modal ────────────────────────────────────────────────────────

function PackageModal({
  pkg,
  username,
  onClose,
}: {
  pkg: PackageDoc
  username: string
  onClose: () => void
}) {
  const allLineItems = pkg.lineItems ?? []
  const lineItems = allLineItems.filter((i) => !i.isAddOn)
  const addOns = allLineItems.filter((i) => i.isAddOn)
  const schedule = pkg.paymentSchedule ?? []
  const { oneTime, monthly, annual } = computeTotals(allLineItems)
  const scheduleTotal = schedule.reduce((s, e) => s + e.amount, 0)

  // ESC close
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [onClose])

  // Lock body scroll
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  const hasPricing = oneTime > 0 || monthly > 0 || annual > 0

  return (
    /* ── Single overlay div that IS the constraint ── */
    <div
      className="fixed inset-0 z-[300] flex items-end sm:items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(10px)' }}
    >
      {/* Tap-backdrop to close (only visible area outside panel) */}
      <div className="absolute inset-0" onClick={onClose} />

      {/*
        Panel:
        • Mobile  — sits at bottom, max 96dvh tall (leaves a tiny gap at top so user can tap-dismiss)
        • Desktop — centered card, 700px wide, max 82vh
        `overflow-hidden` + explicit height constraints = flex children (flex-1) actually constrain
      */}
      <div
        className={cn(
          'relative z-10 flex flex-col w-full overflow-hidden',
          'rounded-t-3xl sm:rounded-2xl',
          'border-t border-x border-[var(--space-border)] sm:border',
          // height constraints — the only source of truth
          'max-h-[96dvh] sm:max-h-[82vh] sm:max-w-[43.75rem]',
        )}
        style={{ background: 'var(--space-bg-card)' }}
      >
        {/* ── CYAN ACCENT LINE ── */}
        <div className="shrink-0 h-px" style={{ background: 'linear-gradient(90deg,transparent,var(--space-accent),transparent)', opacity: 0.4 }} />

        {/* ── HEADER BAR ── */}
        <div
          className="shrink-0 flex items-center gap-3 px-4 py-3.5 border-b border-[var(--space-border)]"
          style={{ paddingTop: 'max(0.875rem, env(safe-area-inset-top))' }}
        >
          <button
            onClick={onClose}
            className="flex items-center justify-center size-8 rounded-lg transition-all active:scale-90 shrink-0"
            style={{ background: 'var(--space-bg-card-hover)', border: '1px solid var(--space-border-hard)' }}
            aria-label="Close"
          >
            <ChevronLeft className="size-4 text-[var(--space-text-secondary)]" />
          </button>

          <div className="flex-1 min-w-0">
            <p className="text-[0.5625rem] font-semibold tracking-[0.28em] uppercase text-[var(--space-text-muted)]">Service Package</p>
            <h2 className="text-sm font-semibold text-[var(--space-text-primary)] truncate leading-tight">{pkg.name}</h2>
          </div>

          {pkg.status === 'accepted' && (
            <span className="shrink-0 text-[0.5625rem] font-bold uppercase tracking-[0.15em] px-2.5 py-1 rounded-full"
              style={{ color: 'var(--space-status-ok)', background: 'var(--space-status-ok-soft)', border: '1px solid var(--space-status-ok-line)' }}
            >Accepted</span>
          )}
        </div>

        {/* ── BODY: single column mobile / two-column desktop ── */}
        <div className="flex-1 overflow-y-auto sm:overflow-hidden flex flex-col sm:flex-row min-h-0">

          {/* ── LEFT COLUMN — identity + pricing (sticky on desktop) ── */}
          <div
            className={cn(
              'shrink-0 flex flex-col gap-4 px-5 py-5',
              'border-b sm:border-b-0 sm:border-r border-[var(--space-border)]',
              // mobile: compact horizontal strip; desktop: fixed-width sidebar
              'sm:w-[15rem] sm:overflow-y-auto',
            )}
            style={{ background: 'var(--space-accent-soft)' }}
          >
            {/* Pricing hero */}
            {hasPricing && (
              <div>
                {oneTime > 0 && (
                  <div className="mb-3">
                    <p
                      className="font-bold leading-none tabular-nums"
                      style={{ fontSize: 'clamp(28px, 5vw, 36px)', color: 'var(--space-text-primary)', letterSpacing: '-0.02em' }}
                    >
                      {fmt(oneTime)}
                    </p>
                    <p className="text-[0.625rem] uppercase tracking-[0.22em] text-[var(--space-text-muted)] mt-1.5">one-time</p>
                  </div>
                )}
                {monthly > 0 && (
                  <div className="mb-3">
                    <div className="flex items-baseline gap-1">
                      <p className="text-3xl font-bold tabular-nums leading-none" style={{ color: 'var(--space-text-primary)', letterSpacing: '-0.02em' }}>{fmt(monthly)}</p>
                      <span className="text-sm text-[var(--space-text-muted)]">/mo</span>
                    </div>
                    <p className="text-[0.625rem] uppercase tracking-[0.22em] text-[var(--space-text-muted)] mt-1.5">monthly</p>
                  </div>
                )}
                {annual > 0 && (
                  <div>
                    <div className="flex items-baseline gap-1">
                      <p className="text-3xl font-bold tabular-nums leading-none" style={{ color: 'var(--space-text-primary)', letterSpacing: '-0.02em' }}>{fmt(annual)}</p>
                      <span className="text-sm text-[var(--space-text-muted)]">/yr</span>
                    </div>
                    <p className="text-[0.625rem] uppercase tracking-[0.22em] text-[var(--space-text-muted)] mt-1.5">annually</p>
                  </div>
                )}
              </div>
            )}

            {/* Description */}
            {pkg.description && (
              <p className="text-[0.75rem] text-[var(--space-text-tertiary)] leading-relaxed">{pkg.description}</p>
            )}

            {/* Cover message */}
            {pkg.coverMessage && (
              <div className="rounded-xl px-3.5 py-3" style={{ background: 'var(--space-bg-surface)', borderLeft: '2px solid var(--space-accent)' }}>
                <p className="text-[0.75rem] text-[var(--space-text-tertiary)] leading-relaxed whitespace-pre-wrap">{pkg.coverMessage}</p>
              </div>
            )}

          </div>

          {/* ── RIGHT COLUMN — scrollable details ── */}
          <div className="sm:flex-1 sm:overflow-y-auto overscroll-contain min-w-0">

            {/* What's Included */}
            {lineItems.length > 0 && (
              <div className="px-5 py-5 border-b border-[var(--space-border)]">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[0.5625rem] font-bold tracking-[0.25em] uppercase text-[var(--space-text-muted)]">Included</span>
                  <span className="text-[0.5625rem] font-semibold tabular-nums" style={{ color: 'var(--space-accent)' }}>
                    {lineItems.length} {lineItems.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div>
                  {lineItems.map((item, i) => {
                    const qty = item.quantity ?? 1
                    const basePrice = item.price ?? 0
                    const adjustedTotal = (item.adjustedPrice ?? basePrice) * qty
                    const baseTotal = basePrice * qty
                    const hasDiscount = item.adjustedPrice != null && item.adjustedPrice !== basePrice
                    const isLast = i === lineItems.length - 1
                    return (
                      <div
                        key={i}
                        className={cn('flex items-start gap-3 py-3', !isLast && 'border-b border-[var(--space-border)]')}
                      >
                        <div
                          className="mt-0.5 size-5 rounded-full flex items-center justify-center shrink-0"
                          style={{ background: 'var(--space-accent-soft)', border: '1px solid var(--space-border-hard)' }}
                        >
                          <Check className="size-3" style={{ color: 'var(--space-accent)' }} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[0.8125rem] font-medium text-[var(--space-text-primary)] leading-snug">{item.name}</p>
                          {item.description && (
                            <p className="text-[0.6875rem] text-[var(--space-text-muted)] mt-0.5 leading-relaxed">{item.description}</p>
                          )}
                        </div>
                        <div className="flex flex-col items-end shrink-0 gap-0.5 pl-2">
                          {hasDiscount && (
                            <span className="text-[0.6875rem] text-[var(--space-text-muted)] line-through tabular-nums">{fmt(baseTotal)}</span>
                          )}
                          <span
                            className="text-[0.8125rem] font-semibold tabular-nums"
                            style={{ color: hasDiscount ? 'var(--space-accent)' : 'var(--space-text-primary)' }}
                          >
                            {fmt(adjustedTotal)}
                            {item.isRecurring && (
                              <span className="text-[0.6875rem] font-normal text-[var(--space-text-muted)]">/{item.recurringInterval === 'year' ? 'yr' : 'mo'}</span>
                            )}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Available add-ons — priced, but not part of what was quoted */}
            {addOns.length > 0 && (
              <div className="px-5 py-5 border-b border-[var(--space-border)]">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[0.5625rem] font-bold tracking-[0.25em] uppercase text-[var(--space-text-muted)]">Available Add-ons</span>
                  <span className="text-[0.5625rem] font-semibold tabular-nums text-[var(--space-text-muted)]">
                    {addOns.length} option{addOns.length === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="text-[0.6875rem] text-[var(--space-text-muted)] leading-relaxed mb-3">
                  Not included in the total. Reply to your proposal if you&rsquo;d like any of these added.
                </p>
                <div>
                  {addOns.map((item, i) => {
                    const qty = item.quantity ?? 1
                    const unit = item.adjustedPrice ?? item.price ?? 0
                    const isLast = i === addOns.length - 1
                    return (
                      <div key={i} className={cn('flex items-start gap-3 py-3', !isLast && 'border-b border-[var(--space-border)]')}>
                        <div
                          className="mt-0.5 size-5 rounded-full flex items-center justify-center shrink-0 border border-dashed"
                          style={{ borderColor: 'var(--space-border-hard)' }}
                        >
                          <Plus className="size-3 text-[var(--space-text-muted)]" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[0.8125rem] font-medium text-[var(--space-text-secondary)] leading-snug">
                            {item.name}
                            {qty > 1 && <span className="text-[var(--space-text-muted)]"> &times; {qty}</span>}
                          </p>
                          {item.description && (
                            <p className="text-[0.6875rem] text-[var(--space-text-muted)] mt-0.5 leading-relaxed whitespace-pre-line">{item.description}</p>
                          )}
                        </div>
                        <span className="shrink-0 pl-2 text-[0.8125rem] font-semibold tabular-nums text-[var(--space-text-muted)]">
                          {fmt(unit * qty)}
                          {item.isRecurring && (
                            <span className="text-[0.6875rem] font-normal">/{item.recurringInterval === 'year' ? 'yr' : 'mo'}</span>
                          )}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Payment Schedule */}
            {schedule.length > 0 && (
              <div className="px-5 py-5">
                <div className="flex items-center gap-2 mb-3">
                  <CalendarDays className="size-3 text-[var(--space-text-muted)]" />
                  <span className="text-[0.5625rem] font-bold tracking-[0.25em] uppercase text-[var(--space-text-muted)]">Payment Schedule</span>
                </div>
                <div className="space-y-1.5">
                  {schedule.map((entry, i) => {
                    const isInvoiced = !!entry.orderId
                    return (
                      <div
                        key={entry.id ?? i}
                        className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl"
                        style={{
                          background: isInvoiced ? 'var(--space-bg-surface)' : 'var(--space-bg-card-hover)',
                          border: `1px solid ${isInvoiced ? 'var(--space-divider)' : 'var(--space-border-hard)'}`,
                        }}
                      >
                        <div className="size-1.5 rounded-full shrink-0"
                          style={{ background: isInvoiced ? 'var(--space-status-ok)' : 'var(--space-accent)' }}
                        />
                        <div className="flex-1 min-w-0">
                          <p className={cn('text-[0.8125rem] font-medium leading-snug', isInvoiced ? 'text-[var(--space-text-muted)]' : 'text-[var(--space-text-secondary)]')}>
                            {entry.label}
                          </p>
                          {entry.dueDate && (
                            <p className="text-[0.625rem] text-[var(--space-text-muted)] mt-0.5">Due {formatDisplayDate(entry.dueDate)}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {isInvoiced && (
                            <span className="text-[0.5625rem] font-bold uppercase tracking-[0.1em] px-1.5 py-0.5 rounded"
                              style={{ color: 'var(--space-status-ok)', background: 'var(--space-status-ok-soft)', border: '1px solid var(--space-status-ok-line)' }}
                            >Invoiced</span>
                          )}
                          <span className="text-[0.8125rem] font-semibold tabular-nums"
                            style={{ color: isInvoiced ? 'var(--space-text-muted)' : 'var(--space-text-primary)' }}
                          >{fmt(entry.amount)}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {/* Total */}
                {scheduleTotal > 0 && (
                  <div className="flex items-center justify-between mt-3 pt-3 border-t border-[var(--space-border)]">
                    <span className="text-[0.625rem] font-semibold uppercase tracking-[0.2em] text-[var(--space-text-muted)]">Total</span>
                    <span className="text-[0.9375rem] font-bold tabular-nums" style={{ color: 'var(--space-text-primary)' }}>{fmt(scheduleTotal)}</span>
                  </div>
                )}
              </div>
            )}

            {/* Empty state */}
            {lineItems.length === 0 && schedule.length === 0 && (
              <div className="flex items-center justify-center px-6 py-12">
                <p className="text-[0.8125rem] text-[var(--space-text-muted)] text-center">Your team is still configuring this package.</p>
              </div>
            )}
          </div>
        </div>

        {/* ── FOOTER ── */}
        <div
          className="shrink-0 flex items-center gap-2.5 px-4 border-t border-[var(--space-border)]"
          style={{
            background: 'var(--space-bg-card)',
            paddingTop: '0.75rem',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
        >
          <button
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-[0.8125rem] font-medium transition-all active:scale-95"
            style={{ color: 'var(--space-text-secondary)', background: 'var(--space-bg-card-hover)', border: '1px solid var(--space-border-hard)' }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main Component ─────────────────────────────────────────────────────────────

export function PackagesClientView({ clientPackages, username }: PackagesClientViewProps) {
  const [activeIdx, setActiveIdx] = useState(0)
  const [modalPkg, setModalPkg] = useState<PackageDoc | null>(null)
  const total = clientPackages.length
  const containerRef = useRef<HTMLDivElement>(null)

  const goTo = (idx: number) => setActiveIdx(Math.max(0, Math.min(total - 1, idx)))

  // Keyboard nav (only when modal closed)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (modalPkg) return
      if (e.key === 'ArrowLeft') goTo(activeIdx - 1)
      if (e.key === 'ArrowRight') goTo(activeIdx + 1)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [activeIdx, modalPkg])

  // ── Empty state ─────────────────────────────────────────────────────────────

  if (total === 0) {
    return (
      <div className="flex items-center justify-center min-h-[60vh] px-6">
        <div className="text-center max-w-xs">
          <div className="inline-flex p-5 rounded-2xl bg-[var(--space-bg-card-hover)] border border-[var(--space-border-hard)] mb-6 relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-[var(--space-bg-surface)] to-transparent" />
            <Sparkles className="size-8 text-[var(--space-text-muted)] relative z-10" />
          </div>
          <h3 className="text-lg font-semibold text-[var(--space-text-primary)] mb-2">Your packages are on the way</h3>
          <p className="text-sm text-[var(--space-text-muted)] leading-relaxed">
            Your team is curating custom service packages for you. They&apos;ll appear here once ready.
          </p>
        </div>
      </div>
    )
  }

  // ── Carousel ────────────────────────────────────────────────────────────────

  return (
    <>
      <div className="flex flex-col">

        {/* Header */}
        <div className="px-6 lg:px-10 pt-8 pb-6 flex items-end justify-between">
          <div>
            <p className="text-[0.5625rem] font-bold tracking-[0.32em] uppercase mb-1.5" style={{ color: 'var(--space-accent)' }}>
              Service Packages
            </p>
            <h2 className="text-xl font-bold text-[var(--space-text-primary)] tracking-tight">Your Packages</h2>
          </div>
          {total > 1 && (
            <span className="text-sm font-mono text-[var(--space-text-tertiary)] tabular-nums">
              {pad(activeIdx + 1)}<span className="text-[var(--space-text-muted)] mx-1">/</span>{pad(total)}
            </span>
          )}
        </div>

        {/* ── Main carousel ────────────────────────────────────────────────── */}
        <div ref={containerRef} className="px-6 lg:px-10 overflow-hidden select-none">
          <div
            className="flex"
            style={{
              transform: `translateX(-${activeIdx * 100}%)`,
              transition: 'transform 420ms cubic-bezier(0.36, 0.66, 0.04, 1)',
            }}
          >
            {clientPackages.map((pkg, i) => {
              const { oneTime, monthly, annual } = computeTotals(pkg.lineItems ?? [])
              const lineItems = pkg.lineItems ?? []
              const isActive = i === activeIdx

              return (
                <div key={pkg.id} className="min-w-full">
                  <div
                    className={cn(
                      'relative rounded-2xl border overflow-hidden transition-all duration-500',
                      isActive ? 'border-[var(--space-accent-glow)]' : 'border-[var(--space-border-hard)]',
                    )}
                    style={{ background: 'var(--space-bg-card)' }}
                  >
                    {/* Top accent line */}
                    <div className={cn(
                      'h-px transition-all duration-700',
                      isActive
                        ? 'bg-gradient-to-r from-transparent via-[var(--space-accent)]/30 to-transparent'
                        : 'bg-gradient-to-r from-transparent via-[var(--space-divider)] to-transparent',
                    )} />

                    <div className="p-5 sm:p-8 lg:p-10">
                      {/* Eyebrow + status */}
                      <div className="flex items-center justify-between mb-5 lg:mb-8">
                        <p className="text-[0.5625rem] font-bold tracking-[0.32em] uppercase" style={{ color: 'var(--space-accent)' }}>
                          Service Package
                        </p>
                        {pkg.status && pkg.status !== 'draft' && (
                          <span className={cn(
                            'text-[0.5625rem] font-bold uppercase tracking-[0.18em] px-2.5 py-1 rounded-full border',
                            statusStyle(pkg.status),
                          )}>
                            {pkg.status}
                          </span>
                        )}
                      </div>

                      {/* Name */}
                      <h3 className="text-2xl sm:text-3xl lg:text-[2.5rem] font-bold text-[var(--space-text-primary)] leading-tight tracking-tight mb-4">
                        {pkg.name}
                      </h3>

                      {pkg.description && (
                        <p className="text-sm text-[var(--space-text-secondary)] leading-relaxed mb-5 lg:mb-8 max-w-xl">
                          {pkg.description}
                        </p>
                      )}

                      {/* Pricing */}
                      {(oneTime > 0 || monthly > 0 || annual > 0) && (
                        <div className="flex items-end gap-8 flex-wrap mb-8">
                          {oneTime > 0 && (
                            <div>
                              <p className="text-3xl sm:text-4xl font-bold text-[var(--space-text-primary)] tabular-nums tracking-tight">{fmt(oneTime)}</p>
                              <p className="text-[0.5625rem] text-[var(--space-text-tertiary)] mt-1.5 uppercase tracking-[0.2em]">one-time</p>
                            </div>
                          )}
                          {monthly > 0 && (
                            <div>
                              <div className="flex items-baseline gap-1">
                                <p className="text-3xl sm:text-4xl font-bold text-[var(--space-text-primary)] tabular-nums tracking-tight">{fmt(monthly)}</p>
                                <p className="text-xl text-[var(--space-text-tertiary)] font-normal">/mo</p>
                              </div>
                              <p className="text-[0.5625rem] text-[var(--space-text-tertiary)] mt-1.5 uppercase tracking-[0.2em]">monthly</p>
                            </div>
                          )}
                          {annual > 0 && (
                            <div>
                              <div className="flex items-baseline gap-1">
                                <p className="text-3xl sm:text-4xl font-bold text-[var(--space-text-primary)] tabular-nums tracking-tight">{fmt(annual)}</p>
                                <p className="text-xl text-[var(--space-text-tertiary)] font-normal">/yr</p>
                              </div>
                              <p className="text-[0.5625rem] text-[var(--space-text-tertiary)] mt-1.5 uppercase tracking-[0.2em]">annually</p>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Services cluster */}
                      {lineItems.length > 0 && (
                        <div className="flex items-center gap-3 mb-6 lg:mb-9">
                          <div className="flex -space-x-1.5">
                            {Array.from({ length: Math.min(6, lineItems.length) }).map((_, j) => (
                              <div
                                key={j}
                                className="size-6 rounded-full bg-[var(--space-accent-soft)] border-2 flex items-center justify-center"
                                style={{ borderColor: 'var(--space-border-hard)' }}
                              >
                                <Check className="size-3" style={{ color: 'var(--space-accent)' }} />
                              </div>
                            ))}
                            {lineItems.length > 6 && (
                              <div
                                className="size-6 rounded-full bg-[var(--space-bg-card-hover)] border-2 flex items-center justify-center"
                                style={{ borderColor: 'var(--space-border-hard)' }}
                              >
                                <span className="text-[0.5625rem] text-[var(--space-text-secondary)] font-bold">+{lineItems.length - 6}</span>
                              </div>
                            )}
                          </div>
                          <p className="text-xs text-[var(--space-text-muted)]">
                            {lineItems.length} service{lineItems.length !== 1 ? 's' : ''} included
                          </p>
                        </div>
                      )}

                      {/* Actions */}
                      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                        {/* View Details — primary action */}
                        <button
                          onClick={() => setModalPkg(pkg)}
                          className="flex items-center justify-center gap-2 w-full sm:w-auto px-6 py-2.5 rounded-xl text-sm font-semibold bg-[var(--space-bg-card-hover)] border border-[var(--space-border-hard)] text-[var(--space-text-primary)] hover:bg-[var(--space-bg-card-hover)] hover:border-[var(--space-border-hard)] transition-all duration-200"
                        >
                          View Details
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* ── Navigation ───────────────────────────────────────────────────── */}
        {total > 1 && (
          <div className="flex items-center justify-between px-6 lg:px-10 pt-5 pb-2">
            {/* Arrow buttons */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => goTo(activeIdx - 1)}
                disabled={activeIdx === 0}
                className={cn(
                  'size-9 rounded-xl border flex items-center justify-center transition-all duration-200',
                  activeIdx === 0
                    ? 'border-[var(--space-border-hard)] text-[var(--space-text-muted)] cursor-not-allowed'
                    : 'border-[var(--space-border-hard)] text-[var(--space-text-secondary)] hover:border-[var(--space-accent-glow)] hover:bg-[var(--space-accent-soft)]',
                )}
                style={activeIdx !== 0 ? { } : {}}
              >
                <ChevronLeft className="size-4" />
              </button>
              <button
                onClick={() => goTo(activeIdx + 1)}
                disabled={activeIdx === total - 1}
                className={cn(
                  'size-9 rounded-xl border flex items-center justify-center transition-all duration-200',
                  activeIdx === total - 1
                    ? 'border-[var(--space-border-hard)] text-[var(--space-text-muted)] cursor-not-allowed'
                    : 'border-[var(--space-border-hard)] text-[var(--space-text-secondary)] hover:border-[var(--space-accent-glow)] hover:bg-[var(--space-accent-soft)]',
                )}
              >
                <ChevronRight className="size-4" />
              </button>
            </div>

            {/* Dot indicators */}
            <div className="flex items-center gap-1.5">
              {clientPackages.map((_, i) => (
                <button
                  key={i}
                  onClick={() => goTo(i)}
                  className={cn(
                    'rounded-full transition-all duration-300',
                    i === activeIdx
                      ? 'w-5 h-1.5'
                      : 'w-1.5 h-1.5 bg-[var(--space-divider)] hover:bg-[var(--space-text-muted)]',
                  )}
                  style={i === activeIdx ? { background: 'var(--space-accent)', width: '1.25rem', height: '0.375rem' } : {}}
                />
              ))}
            </div>

            {/* Spacer to balance arrows */}
            <div className="w-20" />
          </div>
        )}

        {/* ── Package selector strip ────────────────────────────────────────── */}
        {total > 1 && (
          <div className="px-6 lg:px-10 pt-4 pb-10">
            <p className="text-[0.5625rem] font-bold tracking-[0.28em] uppercase text-[var(--space-accent)] mb-3">
              All Packages
            </p>
            <div className="flex gap-2.5 overflow-x-auto scrollbar-none pb-1">
              {clientPackages.map((pkg, i) => {
                const { oneTime, monthly } = computeTotals(pkg.lineItems ?? [])
                const isActive = i === activeIdx
                return (
                  <button
                    key={pkg.id}
                    onClick={() => { goTo(i); setModalPkg(pkg) }}
                    className={cn(
                      'shrink-0 flex flex-col gap-1.5 p-3.5 rounded-xl border text-left transition-all duration-200',
                      isActive
                        ? 'border-[var(--space-accent-glow)] bg-[var(--space-accent-soft)]'
                        : 'border-[var(--space-border-hard)] bg-[var(--space-bg-card)] hover:border-[var(--space-border-hard)] hover:bg-[var(--space-bg-card-hover)]',
                    )}
                    style={{ minWidth: 150, maxWidth: 200 }}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={cn('text-[0.5625rem] font-bold tabular-nums', isActive ? '' : 'text-[var(--space-text-muted)]')} style={isActive ? { color: 'var(--space-accent)', opacity: 0.6 } : {}}>
                        {pad(i + 1)}
                      </span>
                    </div>
                    <p className={cn('text-xs font-semibold leading-snug line-clamp-2', isActive ? 'text-[var(--space-text-primary)]' : 'text-[var(--space-text-secondary)]')}>
                      {pkg.name}
                    </p>
                    {(oneTime > 0 || monthly > 0) && (
                      <p className={cn('text-xs font-mono tabular-nums')} style={isActive ? { color: 'var(--space-accent)' } : { color: 'var(--space-text-muted)' }}>
                        {oneTime > 0 ? fmt(oneTime) : `${fmt(monthly)}/mo`}
                      </p>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        )}

      </div>

      {/* ── Detail modal ─────────────────────────────────────────────────────── */}
      {modalPkg && (
        <PackageModal
          pkg={modalPkg}
          username={username}
          onClose={() => setModalPkg(null)}
        />
      )}
    </>
  )
}
