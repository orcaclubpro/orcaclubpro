import { CheckCircle2, Clock, XCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

// ─── Formatters ───────────────────────────────────────────────────────────────

/** Currency without cents — e.g. $1,234 */
export const fmtCurrency = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n)

/** Currency with cents — e.g. $1,234.56 */
export const fmtCurrencyFull = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n)

/** Short date with year — e.g. "Jan 1, 2025". Use for full ISO datetime strings. */
export const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso))

// The order-date rules live in ./order-date (UI-free, so server loaders share them).
// Re-exported here because the dashboard components already import from this module.
export { orderDate, orderTime, byOrderDateDesc, byOrderDateAsc, sortByOrderDate } from './order-date'

/** Month + year — e.g. "January 2025" */
export const fmtMonthYear = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(iso))

/**
 * Timezone-safe date for schedule entries stored as "YYYY-MM-DD".
 * Parses date parts directly to avoid UTC→local offset issues.
 * Returns "Jan 1" format (no year, since schedule items are near-term).
 */
export function fmtScheduleDate(iso: string): string {
  const parts = iso.split('T')[0].split('-').map(Number)
  if (parts.length !== 3 || parts.some(isNaN)) return iso
  const [y, m, d] = parts
  const dt = new Date(y, m - 1, d)
  if (!isFinite(dt.getTime())) return iso
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(dt)
}

// ─── isDueSoon ────────────────────────────────────────────────────────────────

/**
 * Returns true if the given date-only string ("YYYY-MM-DD") falls within
 * `days` days from today (default: 30). Timezone-safe.
 */
export function isDueSoon(dueDate: string | null | undefined, days = 30): boolean {
  if (!dueDate) return false
  const parts = dueDate.split('T')[0].split('-').map(Number)
  if (parts.length !== 3 || parts.some(isNaN)) return false
  const due = new Date(parts[0], parts[1] - 1, parts[2])
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() + days)
  return due <= cutoff
}

// ─── Shared types ─────────────────────────────────────────────────────────────

export type OrderStatusKey = 'paid' | 'pending' | 'cancelled'

export type ClientOrderSummary = {
  id: string
  orderNumber: string | null
  title?: string | null
  amount: number
  status: OrderStatusKey
  createdAt: string
  /** Staff-set effective date. Overrides createdAt wherever the order is dated. */
  issuedAt?: string | null
  stripeInvoiceUrl?: string | null
}

export type ScheduledEntry = {
  id: string
  label: string
  amount: number
  dueDate?: string | null
  orderId?: string | null
}

export type ScheduledPackage = {
  id: string
  name: string
  paymentSchedule?: ScheduledEntry[]
}

// ─── Order status config ──────────────────────────────────────────────────────

export type OrderStatusCfg = {
  label: string
  icon: LucideIcon
  /** For icon-based displays (ClientInvoiceTimeline compact list) */
  iconColor: string
  /** For dot-based displays (OrdersView vertical timeline) */
  dotClass: string
  badgeClass: string
  /** Amount text color */
  amountClass: string
  /** Invoice card border */
  cardClass: string
  /** Vertical connector line color */
  lineClass: string
  /** Invoice title color */
  titleClass: string
}

// Theme tokens only (`--space-*`) — raw palette classes (emerald-400, text-white)
// disappear on the light themes.
export const ORDER_STATUS_CFG: Record<OrderStatusKey, OrderStatusCfg> = {
  paid: {
    label: 'Paid',
    icon: CheckCircle2,
    iconColor: 'text-[var(--space-status-ok)]',
    dotClass: 'bg-[var(--space-status-ok)]',
    badgeClass: 'text-[var(--space-status-ok)] bg-[var(--space-status-ok-soft)] border-[var(--space-status-ok-line)]',
    amountClass: 'text-[var(--space-text-primary)]',
    cardClass: 'border-[var(--space-border-hard)] hover:border-[var(--space-status-ok-line)]',
    lineClass: 'bg-[var(--space-status-ok-line)]',
    titleClass: 'text-[var(--space-text-primary)]',
  },
  pending: {
    label: 'Pending',
    icon: Clock,
    iconColor: 'text-[var(--space-status-warn)]',
    dotClass: 'bg-[var(--space-status-warn)]',
    badgeClass: 'text-[var(--space-status-warn)] bg-[var(--space-status-warn-soft)] border-[var(--space-status-warn-line)]',
    amountClass: 'text-[var(--space-status-warn)]',
    cardClass: 'border-[var(--space-status-warn-line)] hover:border-[var(--space-status-warn)]',
    lineClass: 'bg-[var(--space-status-warn-line)]',
    titleClass: 'text-[var(--space-text-primary)]',
  },
  cancelled: {
    label: 'Cancelled',
    icon: XCircle,
    iconColor: 'text-[var(--space-status-danger)]',
    dotClass: 'bg-[var(--space-status-idle)]',
    badgeClass: 'text-[var(--space-text-tertiary)] bg-[var(--space-status-idle-soft)] border-[var(--space-status-idle-line)]',
    amountClass: 'text-[var(--space-text-tertiary)] line-through',
    cardClass: 'border-[var(--space-divider)] hover:border-[var(--space-border-hard)]',
    lineClass: 'bg-[var(--space-divider)]',
    titleClass: 'text-[var(--space-text-tertiary)]',
  },
}

// ─── Project status config ────────────────────────────────────────────────────

export const PROJECT_STATUS_CFG = {
  'in-progress': {
    label: 'In Progress',
    stripe: 'bg-cyan-400',
    dot: 'bg-cyan-400',
    color: 'text-cyan-400',
    badgeClasses: 'text-cyan-400 bg-cyan-400/[0.07] border border-cyan-400/20',
    ringColor: 'rgb(34,211,238)',
  },
  pending: {
    label: 'Pending',
    stripe: 'bg-yellow-400',
    dot: 'bg-yellow-400',
    color: 'text-yellow-400',
    badgeClasses: 'text-yellow-400 bg-yellow-400/[0.07] border border-yellow-400/20',
    ringColor: 'rgb(250,204,21)',
  },
  'on-hold': {
    label: 'On Hold',
    stripe: 'bg-orange-400',
    dot: 'bg-orange-400',
    color: 'text-orange-400',
    badgeClasses: 'text-orange-400 bg-orange-400/[0.07] border border-orange-400/20',
    ringColor: 'rgb(251,146,60)',
  },
  completed: {
    label: 'Completed',
    stripe: 'bg-emerald-400',
    dot: 'bg-emerald-400',
    color: 'text-emerald-400',
    badgeClasses: 'text-emerald-400 bg-emerald-400/[0.07] border border-emerald-400/20',
    ringColor: 'rgb(52,211,153)',
  },
  cancelled: {
    label: 'Cancelled',
    stripe: 'bg-red-400/60',
    dot: 'bg-red-400',
    color: 'text-red-400',
    badgeClasses: 'text-red-400 bg-red-400/[0.07] border border-red-400/20',
    ringColor: 'rgb(248,113,113)',
  },
} as const

// ─── Sprint status config ─────────────────────────────────────────────────────

export const SPRINT_STATUS_CFG = {
  pending: {
    label: 'Pending',
    dot: 'bg-gray-500',
    color: 'text-gray-400',
    badgeClasses: 'text-gray-400 bg-gray-400/[0.07] border border-gray-400/20',
    bar: 'bg-gray-500/60',
  },
  'in-progress': {
    label: 'In Progress',
    dot: 'bg-[#67e8f9]',
    color: 'text-[#67e8f9]',
    badgeClasses: 'text-[#67e8f9] bg-[#67e8f9]/[0.07] border border-[#67e8f9]/20',
    bar: 'bg-[#67e8f9]/70',
  },
  delayed: {
    label: 'Delayed',
    dot: 'bg-yellow-400',
    color: 'text-yellow-400',
    badgeClasses: 'text-yellow-400 bg-yellow-400/[0.07] border border-yellow-400/20',
    bar: 'bg-yellow-400/70',
  },
  finished: {
    label: 'Finished',
    dot: 'bg-emerald-400',
    color: 'text-emerald-400',
    badgeClasses: 'text-emerald-400 bg-emerald-400/[0.07] border border-emerald-400/20',
    bar: 'bg-emerald-400/70',
  },
} as const

// ─── Task status config ───────────────────────────────────────────────────────

export const TASK_STATUS_CFG = {
  pending: {
    label: 'Pending',
    dot: 'bg-gray-500',
    color: 'text-gray-400',
  },
  'in-progress': {
    label: 'In Progress',
    dot: 'bg-[#67e8f9]',
    color: 'text-[#67e8f9]',
  },
  completed: {
    label: 'Completed',
    dot: 'bg-emerald-400',
    color: 'text-emerald-400',
  },
  blocked: {
    label: 'Blocked',
    dot: 'bg-red-400',
    color: 'text-red-400',
  },
} as const
