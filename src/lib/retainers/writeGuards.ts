/**
 * Pure checks for writes to retainer time entries (no payload import, so they are
 * unit-testable). The server actions in src/actions/retainers.ts load the docs and
 * turn a returned message into `{ success: false, error }`.
 */
import { cycleFor } from './cycle'

type RetainerRef = { clientAccount?: unknown } | null | undefined

const idOf = (v: unknown): string =>
  typeof v === 'object' && v ? String((v as { id?: unknown }).id ?? '') : String(v ?? '')

/**
 * An entry is only ever written against a real retainer of the named client.
 * Without the pairing check, client A's retainer id plus client B's account id
 * lands the entry in B's cycle (and B's client-facing recap).
 */
export function retainerOwnershipError(
  retainer: RetainerRef,
  retainerId: string,
  clientAccountId: string,
  what: { noun: string; nothing: string } = { noun: 'Hours must be logged', nothing: 'nothing was logged' },
): string | null {
  const { noun, nothing } = what
  if (!retainer) {
    return `Retainer ${retainerId} not found. ${noun} against an existing retainer; ${nothing}.`
  }
  if (idOf(retainer.clientAccount) !== String(clientAccountId)) {
    return `Retainer ${retainerId} does not belong to client account ${clientAccountId}; ${nothing}.`
  }
  return null
}

/** Normalize an ISO/Date to its UTC day key (orders store `retainerCycleStart` as a date). */
export const dayKey = (v: string | Date | null | undefined): string => {
  if (!v) return ''
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}

/** An order as the billed-hours check needs it: which cycle it bills, and its stored status. */
export type CycleOrder = { retainerCycleStart?: string | Date | null; status?: string | null }

/** Shown with a successful MCP hours write while the arrears invoice is sent but unpaid. */
export const UNBILLED_HOURS_WARNING =
  "The invoice for this cycle was already sent (unpaid); these hours are not on it and will need to be billed separately."

/**
 * MCP lock on billed hours (audit 2026-11-24; rule #4 as decided 2026-11-27: "Lock
 * only once the invoice is paid"). Over MCP, logged hours may only be added, moved
 * or re-sized inside the CURRENT cycle (old and new date). Retainers bill a month
 * ahead: the order for cycle N+1 (`retainerCycleStart` = this cycle's end) carries
 * this cycle's overage in arrears, so it is "the invoice that bills this cycle".
 *
 * Read from the stored order status:
 * - `paid` → the cycle is locked for MCP;
 * - `pending` (sent, unpaid) → allowed, with `UNBILLED_HOURS_WARNING`: the Stripe
 *   invoice was finalized when sent, so new hours are not on it;
 * - `cancelled` (incl. a voided / uncollectible invoice, which the Stripe webhook
 *   records as cancelled) → not paid and no live invoice: allowed, no warning;
 * - no order → allowed.
 *
 * `orders` are the retainer's orders (any status). Returns an error (refusal) and a
 * non-blocking warning; at most one is set.
 */
export function mcpLoggedHoursCheck(input: {
  anchor: string
  now: string | Date
  dates: (string | Date)[]
  orders: CycleOrder[]
}): { error: string | null; warning: string | null } {
  const current = cycleFor(input.anchor, input.now)
  for (const d of input.dates) {
    const c = cycleFor(input.anchor, d)
    if (c.start !== current.start) {
      return {
        error:
          `${dayKey(d)} is in the ${c.label} cycle, not the current one (${current.label}). Over MCP, logged hours ` +
          'can only be added or changed in the current cycle; ask staff to edit other cycles from the dashboard.',
        warning: null,
      }
    }
  }
  const arrears = input.orders.filter((o) => dayKey(o.retainerCycleStart) === dayKey(current.end))
  if (arrears.some((o) => o.status === 'paid')) {
    return {
      error:
        `The invoice that bills the current cycle (${current.label}) is paid. Over MCP its logged hours are ` +
        'locked; ask staff to edit them from the dashboard.',
      warning: null,
    }
  }
  if (arrears.some((o) => o.status !== 'cancelled')) return { error: null, warning: UNBILLED_HOURS_WARNING }
  return { error: null, warning: null }
}

/**
 * MCP lock on planned (draft) work: drafts never count against the cap, so they
 * may be placed in the current or any later cycle (planning ahead is the point),
 * but not back-dated into a cycle that has already closed.
 */
export function mcpDraftLockError(input: { anchor: string; now: string | Date; dates: (string | Date)[] }): string | null {
  const current = cycleFor(input.anchor, input.now)
  for (const d of input.dates) {
    const c = cycleFor(input.anchor, d)
    if (c.start < current.start) {
      return (
        `${dayKey(d)} is in the closed ${c.label} cycle. Over MCP, planned work can only be placed in the ` +
        `current cycle (${current.label}) or later.`
      )
    }
  }
  return null
}
