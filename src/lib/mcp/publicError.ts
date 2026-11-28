/**
 * What an MCP tool may say about a failure (audit low #13).
 *
 * MCP callers are bots; an unexpected exception's message can carry internals
 * (Mongo/driver text, ids, stack-ish detail). Under the MCP marker such errors
 * come back as a generic line and the detail goes to the server log only.
 *
 * Messages written for the caller still pass through, MCP or not:
 *   - Payload APIError family (ValidationError, NotFound, Forbidden, hook gate
 *     refusals) and StaffScopeError: a numeric 4xx `status`;
 *   - errors that set `status` 4xx on purpose (StructureError).
 *
 * Outside MCP (the staff dashboard) behaviour is unchanged: the raw message is
 * returned, as the catch blocks did before.
 */
import { isMcpRequest } from '@/lib/payload/access/mcpMoney'

export const GENERIC_TOOL_ERROR = 'Unexpected server error; the details are in the server logs.'

/** An error whose message was written for the caller (4xx). */
export function isCallerFacingError(e: unknown): e is Error {
  if (!(e instanceof Error)) return false
  const status = (e as { status?: unknown }).status
  return typeof status === 'number' && status >= 400 && status < 500
}

/**
 * The message a server action returns for a caught error. `fallback` is the
 * action's own generic line (e.g. "Failed to create milestone").
 */
export function publicErrorMessage(e: unknown, fallback: string = GENERIC_TOOL_ERROR): string {
  if (isCallerFacingError(e)) return e.message
  if (!isMcpRequest(null)) return e instanceof Error ? e.message : fallback
  console.error('[mcp] internal error (generic message returned to the caller):', e)
  return fallback
}
