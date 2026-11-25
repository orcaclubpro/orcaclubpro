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

/**
 * MCP lock on billed hours (audit 2026-11-24). Over MCP, logged hours may only be
 * added, moved or re-sized inside the CURRENT cycle, and only while that cycle's
 * hours are still unbilled. Retainers bill a month ahead: the order for cycle N+1
 * (`retainerCycleStart` = this cycle's end) carries this cycle's overage in
 * arrears, so once it exists (not cancelled) the current cycle is invoiced too.
 *
 * `dates` are every date the write touches (an entry's old and new date).
 * `invoicedCycleStarts` are the `retainerCycleStart` values of the retainer's
 * non-cancelled orders. Returns an error message, or null when the write is fine.
 */
export function mcpLoggedHoursLockError(input: {
  anchor: string
  now: string | Date
  dates: (string | Date)[]
  invoicedCycleStarts: (string | null | undefined)[]
}): string | null {
  const current = cycleFor(input.anchor, input.now)
  for (const d of input.dates) {
    const c = cycleFor(input.anchor, d)
    if (c.start !== current.start) {
      return (
        `${dayKey(d)} is in the ${c.label} cycle, not the current one (${current.label}). Over MCP, logged hours ` +
        'can only be added or changed in the current cycle; ask staff to edit other cycles from the dashboard.'
      )
    }
  }
  const billed = new Set(input.invoicedCycleStarts.map(dayKey).filter(Boolean))
  if (billed.has(dayKey(current.end))) {
    return (
      `The current cycle (${current.label}) is already invoiced: next month's invoice carries its overage. ` +
      'Over MCP its logged hours are locked; ask staff to edit them from the dashboard.'
    )
  }
  return null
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
