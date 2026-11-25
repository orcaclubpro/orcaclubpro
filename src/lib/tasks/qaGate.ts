/**
 * Close gate for tracked dev tasks (a task with a `ccqTaskId`): it can only be
 * completed once QA has passed it with proof, either a recorded commit or a
 * report link (read-only reviews, reports and ops work have no commit; Chance,
 * Nov 3 2026). Ordinary portal tasks are unaffected.
 *
 * Pure (no payload import) so it is unit-testable; the Tasks collection's
 * beforeChange hook throws an APIError with the returned message.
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

/**
 * Edits `updateTrackedTask` (task_update over MCP) refuses because they would
 * switch a gate off: clearing the ccqTaskId of a tracked task (QA gate), and
 * emptying a deliverables/checklist list that has rows (item close gate — a
 * task with no items is treated as legacy and not gated). Items that no longer
 * apply are dropped with a reason (task_add_items), never deleted.
 */
export function trackedUpdateError(
  input: { ccqTaskId?: string | null; deliverables?: unknown[]; checklist?: unknown[] },
  current: Record<string, any> | undefined | null,
): string | null {
  if (input.ccqTaskId !== undefined && !String(input.ccqTaskId ?? '').trim() && current?.ccqTaskId) {
    return `Task ${current.ccqTaskId} is tracked: its ccqTaskId can't be cleared (it would turn off the QA close gate).`
  }
  for (const key of ['deliverables', 'checklist'] as const) {
    const next = input[key]
    if (next !== undefined && !hasRows(next) && hasRows(current?.[key])) {
      return `${key} can't be emptied once it has items; drop single items with a dropReason via task_add_items instead.`
    }
  }
  return null
}
