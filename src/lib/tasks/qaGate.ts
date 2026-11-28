/**
 * Close gate for tracked dev tasks (a task with a `ccqTaskId`): it can only be
 * completed once QA has passed it with proof, either a recorded commit or a
 * report link (read-only reviews, reports and ops work have no commit; Chance,
 * Nov 3 2026). Ordinary portal tasks are unaffected.
 *
 * Pure (no payload import) so it is unit-testable; the Tasks collection's
 * beforeChange hooks throw an APIError with the returned messages.
 */
export function qaCompletionError(
  data: Record<string, any> | undefined | null,
  originalDoc: Record<string, any> | undefined | null,
): string | null {
  if (!data) return null
  const completing = data.status === 'completed' && originalDoc?.status !== 'completed'
  const merged = { ...(originalDoc ?? {}), ...data } as Record<string, any>
  // A task tracked in the stored doc stays gated even if this same write clears
  // its ccqTaskId (audit 2026-11-24: `ccqTaskId: null` + complete skipped QA).
  const ccqTaskId = originalDoc?.ccqTaskId || merged.ccqTaskId
  if (!completing || !ccqTaskId) return null
  const qa = (merged.qa ?? {}) as { status?: string; commit?: string | null; reportLink?: string | null }
  const commit = String(qa.commit ?? '').trim()
  const reportLink = String(qa.reportLink ?? '').trim()
  if (qa.status === 'pass' && (commit || reportLink)) return null
  return (
    `Task ${ccqTaskId} cannot be completed: qa.status must be "pass" with qa.commit or qa.reportLink set ` +
    `(got status "${qa.status ?? 'none'}", commit "${commit}", reportLink "${reportLink}").`
  )
}

const hasRows = (v: unknown) => Array.isArray(v) && v.length > 0

/** The fields of a deliverable/checklist row that carry meaning (ids aside). */
const ITEM_KEYS = ['text', 'status', 'owner', 'link', 'proof', 'dropReason'] as const
const normField = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v))

/**
 * True when `next` restates `stored` exactly: same rows (by id), same order, same
 * values. A REST client that reads a task and writes the whole doc back sends
 * this; it changes nothing, so it is not a replace.
 */
export function sameItemRows(next: unknown, stored: unknown): boolean {
  const a = Array.isArray(next) ? (next as Record<string, unknown>[]) : []
  const b = Array.isArray(stored) ? (stored as Record<string, unknown>[]) : []
  if (a.length !== b.length) return false
  return a.every((row, i) => {
    const old = b[i] ?? {}
    if (!row?.id || String(row.id) !== String(old.id)) return false
    return ITEM_KEYS.every((k) => normField(row[k]) === normField(old[k]))
  })
}

/**
 * Edits refused on MCP writes (task_update, and a Payload REST/GraphQL write with
 * an OAuth bearer or API key; see the Tasks `rejectMcpTrackedEdits` hook) because
 * they would switch a gate off or lose the audit trail:
 *
 * - clearing the ccqTaskId of a tracked task (QA close gate);
 * - replacing a deliverables/checklist list that already has rows. A whole-list
 *   replace drops stored items without a reason, and an empty list turns the
 *   item close gate off (a task with no items is treated as legacy). Items are
 *   appended, marked or dropped with a dropReason via task_add_items instead. An
 *   unchanged restatement of the stored list is allowed.
 */
export function trackedUpdateError(
  input: { ccqTaskId?: string | null; deliverables?: unknown[] | null; checklist?: unknown[] | null },
  current: Record<string, any> | undefined | null,
): string | null {
  if (input.ccqTaskId !== undefined && !String(input.ccqTaskId ?? '').trim() && current?.ccqTaskId) {
    return `Task ${current.ccqTaskId} is tracked: its ccqTaskId can't be cleared (it would turn off the QA close gate).`
  }
  for (const key of ['deliverables', 'checklist'] as const) {
    const next = input[key]
    if (next === undefined || !hasRows(current?.[key])) continue
    if (!hasRows(next)) {
      return `${key} can't be emptied once it has items; drop single items with a dropReason via task_add_items instead.`
    }
    if (!sameItemRows(next, current?.[key])) {
      return (
        `${key} already has items, so it can't be replaced as a whole list (stored items would be lost without a ` +
        'reason). Use task_add_items: append new items, mark items done with `set`, drop items with a dropReason, ' +
        'reorder with `order`.'
      )
    }
  }
  return null
}
