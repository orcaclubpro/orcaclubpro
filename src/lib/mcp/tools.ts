/**
 * MCP tool surface for ORCACLUB staff operations.
 *
 * Every tool here is a thin wrapper over an existing server action in `src/actions/`.
 * That is deliberate: the actions already carry the auth checks, the hook-safe Payload
 * calls, and the business rules (cap math, cycle anchoring, closed-retainer guards).
 * Re-implementing any of it against the Local API would mean maintaining two versions
 * of the same rule and eventually disagreeing with the app.
 *
 * The actions resolve their own caller via `getCurrentUser()` →
 * `payload.auth({ headers })`, which reads the inbound `Authorization` header (OAuth Bearer or
 * `users API-Key`). So they authenticate the agent exactly as they
 * authenticate a logged-in staff member in the browser, with no separate code path.
 *
 * ── What is deliberately NOT here ────────────────────────────────────────────────
 * Nothing that moves money or reaches a client. No order creation, no Stripe call, no
 * invoice, no email send. The shared MCP account is read-only on prices, Stripe ids, and
 * payment links: every write tool goes through `guardedWrite` (field allowlist + money
 * scan + required `actor`, see writeGuard.ts / actor.ts) and leaves an `agent-write`
 * activity row. The agent drafts; a human opens the composer, reads it, and
 * sends. `save_recap_draft` writes narrative to a review queue — it is not a send.
 */
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import {
  getRetainerPortfolio,
  getRetainerSummary,
  getRecapModel,
  getScopeRecapModel,
  saveRecapDraft,
  logHours,
  createDraft,
  updateTimeEntry,
} from '@/actions/retainers'
import type { RecapData } from '@/lib/retainers/recap'
import {
  getClientAccountsList,
  getPackages,
  createPackage,
  getPackageSowDraft,
  savePackageSowDocument,
} from '@/actions/packages'
import { listServiceItems } from '@/actions/package-builder'
import { createProject, createMilestone, updateMilestone, toggleMilestoneCompletion } from '@/actions/projects'
import { getDraftPdf } from '@/actions/draftDocuments'
import { DRAFT_TYPES } from '@/lib/documents/draftTypes'
import { checkProjectCreateScope, MCP_PROJECT_CLIENT_ID } from '@/lib/mcp/projectScope'
import {
  createTrackedTask,
  updateTrackedTask,
  claimTrackedTask,
  addTaskItems,
  myWork,
  listTrackedTasks,
  getTrackedTask,
  listProjects,
  getPackageOverview,
  getProjectProgress,
  getCard,
  listCards,
  listTaskEvents,
} from '@/actions/taskTracking'
import { getClientStatus } from '@/actions/clientStatus'
import { readOpsView, type OpsViewResult } from '@/actions/opsViews'
import type { SowFormData } from '@/lib/document-generators'
import { ACTOR, normalizeActor } from '@/lib/mcp/actor'
import { checkWriteInput, milestoneRef, prepareSowSave } from '@/lib/mcp/writeGuard'
import { runAsMcp } from '@/lib/payload/access/mcpMoney'
import { recordAgentWrite, targetIdOf } from '@/lib/mcp/audit'
import { isWriteTool } from '@/lib/mcp/writeGuard'
import { GENERIC_TOOL_ERROR, isCallerFacingError } from '@/lib/mcp/publicError'
import { sanitizeToolOutput } from '@/lib/mcp/sanitize'
import { CUSTOM_LINE_BLOCKED } from '@/lib/payload/fields/catalogLinePrice'

// ── Result plumbing ─────────────────────────────────────────────────────────────

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}

/**
 * JSON-encode a value as MCP text content. Every tool result passes through here,
 * so this is where `sanitizeToolOutput` runs: populated users collapse to
 * `{ id, name }` and API keys, sessions, passkeys and 2FA codes never leave.
 */
export function text(value: unknown, isError = false): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(sanitizeToolOutput(value), null, 2) }],
    ...(isError ? { isError: true } : {}),
  }
}

/** A thrown error as tool output: caller-facing (4xx) messages pass, anything else is logged and generic (#13). */
function thrownError(tool: string, error: unknown): ToolResult {
  if (isCallerFacingError(error)) return text({ error: error.message }, true)
  console.error(`[mcp] ${tool} threw:`, error)
  return text({ error: GENERIC_TOOL_ERROR }, true)
}

/**
 * Adapt an action's `{ success, ... }` envelope to an MCP result. A failed action is
 * surfaced as `isError` with its own message rather than thrown, so the agent can read
 * the reason ("No active retainer cycle to recap") and choose a different move instead
 * of seeing an opaque transport failure. The actions' catch blocks already turn
 * unexpected exceptions into a generic line under MCP (publicErrorMessage); an
 * exception that escapes an action is handled the same way here.
 */
async function run<T extends { success: boolean; error?: string }>(fn: () => Promise<T>): Promise<ToolResult> {
  try {
    // Every Payload call the action makes is marked as an MCP request, so the
    // Payload-level money guard (access/mcpMoney.ts) applies to it.
    const res = await runAsMcp(fn)
    if (!res?.success) return text({ error: res?.error ?? 'Action failed' }, true)
    return text(res)
  } catch (error) {
    return thrownError('tool', error)
  }
}

/** First line of an error result, for the audit row. */
const resultError = (res: ToolResult): string | null => (res.isError ? (res.content[0]?.text ?? 'error') : null)

/**
 * Wrap a write tool: require `actor`, enforce the field allowlist and the
 * price/Stripe read-only rule (see writeGuard.ts), run the action without
 * `actor`, and record one `agent-write` activity row either way. The row is
 * written in a `finally`, so a handler that throws outside `run()` (save_sow's
 * pre-read, project_create's scope check) is still recorded (#6).
 */
function guardedWrite<I extends Record<string, unknown>>(
  tool: string,
  handler: (input: I, actor: string) => Promise<ToolResult>,
): (input: I & { actor: string }) => Promise<ToolResult> {
  return (input) => runAsMcp(async () => {
    // Actor names are case-insensitive; everything downstream sees the canonical form.
    const actor = normalizeActor(input.actor)
    const { actor: _raw, ...restRaw } = input
    const rest = 'ownerBot' in restRaw && typeof restRaw.ownerBot === 'string'
      ? { ...restRaw, ownerBot: normalizeActor(restRaw.ownerBot) }
      : restRaw
    const check = checkWriteInput(tool, { ...rest, actor })
    if (!check.ok) {
      await recordAgentWrite({ actor, tool, ok: false, targetId: targetIdOf(rest), error: check.error })
      return text({ error: check.error }, true)
    }
    let res: ToolResult = text({ error: GENERIC_TOOL_ERROR }, true)
    try {
      res = await handler(rest as unknown as I, actor)
      return res
    } catch (error) {
      res = thrownError(tool, error)
      return res
    } finally {
      await recordAgentWrite({ actor, tool, ok: !res.isError, targetId: targetIdOf(rest), error: resultError(res) })
    }
  })
}

/**
 * Input schemas of the registered write tools, by name. The MCP SDK validates a
 * call against its schema before our handler runs, so a schema rejection never
 * reaches `guardedWrite`; `auditRejectedWriteCalls` (called by the route with the
 * request body) re-checks write calls against these and records the rejected
 * ones as `agent-write` rows (#6).
 */
const writeInputSchemas = new Map<string, z.ZodType>()

type RpcMessage = { method?: unknown; params?: { name?: unknown; arguments?: unknown } }

/**
 * Record an `agent-write` row (ok: false) for every write-tool call in a JSON-RPC
 * body whose arguments fail the tool's input schema. Never throws.
 */
export async function auditRejectedWriteCalls(body: unknown): Promise<void> {
  try {
    const messages = (Array.isArray(body) ? body : [body]) as RpcMessage[]
    for (const m of messages) {
      if (!m || m.method !== 'tools/call' || typeof m.params?.name !== 'string') continue
      const tool = m.params.name
      const schema = writeInputSchemas.get(tool)
      if (!schema) continue
      const args = (m.params.arguments ?? {}) as Record<string, unknown>
      const parsed = schema.safeParse(args)
      if (parsed.success) continue
      const rawActor = normalizeActor(typeof args === 'object' && args ? args.actor : undefined)
      const actor = typeof rawActor === 'string' && rawActor ? rawActor.slice(0, 64) : 'unknown'
      const issues = parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.') || '(input)'}: ${i.message}`)
        .join('; ')
      console.warn(`[mcp] ${tool} input rejected (${actor}): ${issues}`)
      await recordAgentWrite({
        actor,
        tool,
        ok: false,
        targetId: args && typeof args === 'object' ? targetIdOf(args) : null,
        error: `input validation: ${issues}`,
      })
    }
  } catch (error) {
    console.error('[mcp] auditRejectedWriteCalls failed', error)
  }
}

/** Input schema for a write tool: its own fields plus a required `actor`; unknown keys are rejected. */
const writeSchema = <S extends z.ZodRawShape>(shape: S) => z.object({ ...shape, actor: ACTOR }).strict()

// ── Shared shapes ───────────────────────────────────────────────────────────────

const CATEGORY = z.enum(['work', 'meeting', 'revision', 'reporting'])
const PRIORITY = z.enum(['low', 'medium', 'high'])

/**
 * The narrative half of a recap — exactly the fields `deriveRecapDefaults` leaves blank
 * for a human to write, and the only fields `saveRecapDraft` persists. Every number
 * (hours used/unused, items shipped, per-bucket hours, plan terms) is absent on purpose:
 * `mergeRecap` re-derives those from the cycle and is authoritative on them, so there is
 * no field here through which a wrong number could reach a client.
 */
const RECAP_NARRATIVE = z.object({
  headline: z.string().optional().describe('One-line summary of the month, client-facing.'),
  bucketsHeadline: z.string().optional().describe('Lead-in above the "where the hours went" breakdown.'),
  siteHealth: z
    .object({ label: z.string(), note: z.string() })
    .optional()
    .describe('Site health verdict, e.g. label "Healthy" plus a sentence of evidence.'),
  openRequests: z
    .object({ count: z.number(), note: z.string() })
    .optional()
    .describe('Count of outstanding client requests and a note on their status.'),
  buckets: z
    .array(z.object({ label: z.string(), note: z.string() }))
    .optional()
    .describe(
      'Per-category narrative, in the SAME ORDER as the buckets returned by get_recap_draft — ' +
        'they are zipped by index onto server-authoritative hours. Do not add, drop, or reorder rows.',
    ),
  showCampaigns: z.boolean().optional(),
  campaigns: z
    .array(z.object({ channel: z.string(), title: z.string(), note: z.string() }))
    .optional()
    .describe('Growth/Enterprise tiers only — campaign work shipped this cycle.'),
  recommendations: z
    .array(z.object({ title: z.string(), note: z.string() }))
    .optional()
    .describe('What the client should do next, and why. Usually three.'),
  notesDecided: z.array(z.string()).optional().describe('Decisions reached this cycle.'),
  notesOpen: z.array(z.string()).optional().describe('Questions still open.'),
  nextMonthPriorities: z.array(z.string()).optional().describe('What next cycle leads with.'),
  asksFromClient: z.array(z.string()).optional().describe('What is needed from the client to proceed.'),
  nextCallLabel: z.string().optional().describe('When the next check-in is, e.g. "Week of Oct 6".'),
})

// ── Registration ────────────────────────────────────────────────────────────────

export function registerOrcaclubTools(server: McpServer): void {
  // Same as server.registerTool, plus: remember each write tool's input schema (auditRejectedWriteCalls).
  const registerTool = ((name: string, config: { inputSchema?: unknown }, cb: unknown) => {
    if (isWriteTool(name) && config.inputSchema instanceof z.ZodType) writeInputSchemas.set(name, config.inputSchema)
    return (server.registerTool as (...args: unknown[]) => unknown)(name, config, cb)
  }) as McpServer['registerTool']

  // ── Context ───────────────────────────────────────────────────────────────────

  registerTool(
    'list_clients',
    {
      title: 'List client accounts',
      description: 'Every client account with its id, name, and company. Start here to resolve a name to an id.',
      inputSchema: z.object({}),
    },
    async () => run(() => getClientAccountsList()),
  )

  registerTool(
    'get_retainer_portfolio',
    {
      title: 'Retainer portfolio',
      description:
        'All retainers with their tier, cycle, hours used against cap, and health ' +
        '(healthy | warning | over | open | scoping). The fastest way to see which clients need a recap.',
      inputSchema: z.object({}),
    },
    async () => run(() => getRetainerPortfolio()),
  )

  registerTool(
    'get_retainer_summary',
    {
      title: 'Retainer cycle detail',
      description:
        'One retainer for one cycle: plan terms, the cycle window, every logged and draft time entry, ' +
        'and hour totals by category. This is the raw material a recap is written from.',
      inputSchema: z.object({
        clientAccountId: z.string(),
        ref: z
          .string()
          .optional()
          .describe('Any ISO date inside the cycle you want. Omit for the cycle happening now.'),
      }),
    },
    async ({ clientAccountId, ref }) => run(() => getRetainerSummary(clientAccountId, ref)),
  )

  // ── Reporting ─────────────────────────────────────────────────────────────────

  registerTool(
    'get_recap_draft',
    {
      title: 'Get recap draft',
      description:
        "A cycle's recap: all numbers already derived (hours used/unused, items shipped, per-bucket hours, " +
        'plan terms) plus the narrative fields, which arrive blank or lightly seeded from logged descriptions. ' +
        'Writing those narrative fields is the job. If a draft was saved earlier it is merged in and `draft` ' +
        'reports when and by what. Read the entries via get_retainer_summary first — the seeded bucket notes ' +
        'are raw joined descriptions, not prose.',
      inputSchema: z.object({
        clientAccountId: z.string(),
        ref: z.string().optional().describe('Any ISO date inside the cycle to recap. Omit for the current cycle.'),
      }),
    },
    async ({ clientAccountId, ref }) => run(() => getRecapModel(clientAccountId, ref)),
  )

  registerTool(
    'save_recap_draft',
    {
      title: 'Save recap draft',
      description:
        'Save recap narrative for staff review. This does NOT send anything — it fills the recap composer so ' +
        'a human can read, edit, and send it. Only narrative is stored; every number is re-derived from the ' +
        'cycle on read, so nothing here can alter an hour or a fee. Re-saving a cycle replaces its draft.',
      inputSchema: writeSchema({
        clientAccountId: z.string(),
        ref: z.string().optional().describe('Any ISO date inside the cycle being recapped.'),
        recap: RECAP_NARRATIVE,
      }),
    },
    guardedWrite('save_recap_draft', async ({ clientAccountId, ref, recap }) =>
      run(() =>
        saveRecapDraft({
          clientAccountId,
          ref,
          recap: recap as Partial<RecapData>,
          source: 'agent',
        }),
      ),
    ),
  )

  registerTool(
    'get_scope_recap',
    {
      title: 'Get scope recap',
      description:
        'The scoping-stage recap for a retainer being pitched: planned work and evidence gathered so far, ' +
        'before a plan exists. Use for engagements with status `scoping`, which have no billing cycle yet.',
      inputSchema: z.object({ retainerId: z.string() }),
    },
    async ({ retainerId }) => run(() => getScopeRecapModel(retainerId)),
  )

  // ── Work logs ─────────────────────────────────────────────────────────────────

  registerTool(
    'log_work',
    {
      title: 'Log completed hours',
      description:
        'Record work already done. Logged hours count against the monthly cap. Write the description the way ' +
        'the client should read it — every recap seeds its bucket notes from these strings, so a terse entry ' +
        'costs you twice. The date must fall in the current billing cycle, and is refused once the invoice that ' +
        "bills this cycle (next month's, carrying this cycle's overage) is paid. While that invoice is sent but " +
        'unpaid the hours are saved with a `warning`: they are not on it and need to be billed separately.',
      inputSchema: writeSchema({
        retainerId: z.string(),
        clientAccountId: z.string(),
        date: z.string().describe('ISO date the work happened.'),
        hours: z.number().positive(),
        category: CATEGORY.optional(),
        priority: PRIORITY.optional(),
        description: z.string().optional(),
      }),
    },
    // The self-reported actor is stored on the entry: all bots share one MCP user.
    guardedWrite('log_work', async (input, actor) => run(() => logHours({ ...input, actor }))),
  )

  registerTool(
    'create_draft_entry',
    {
      title: 'Plan work (draft entry)',
      description:
        'Add planned, not-yet-done work. Drafts carry an hour estimate but never count against the cap, and ' +
        "they seed the next cycle's priorities in its recap. The date may be in the current or a later cycle, " +
        'never a closed one. The retainer must belong to clientAccountId.',
      inputSchema: writeSchema({
        retainerId: z.string(),
        clientAccountId: z.string(),
        date: z.string().describe('ISO date the work is planned for.'),
        description: z.string(),
        category: CATEGORY.optional(),
        priority: PRIORITY.optional(),
        hours: z.number().optional().describe('Estimated hours.'),
      }),
    },
    guardedWrite('create_draft_entry', async (input) => run(() => createDraft(input))),
  )

  registerTool(
    'update_time_entry',
    {
      title: 'Edit a time entry',
      description:
        'Amend an existing entry — most usefully, rewrite a terse description into something client-readable, ' +
        'which improves this recap and every future one. Entries on a closed retainer are billed history and ' +
        'are rejected. Changing the hours or date of a logged entry is only allowed inside the current cycle (old ' +
        "and new date) until the invoice that bills it is paid (a sent, unpaid invoice gives a `warning`); wording " +
        'edits work on any cycle.',
      inputSchema: writeSchema({
        id: z.string(),
        date: z.string().optional(),
        hours: z.number().optional(),
        category: CATEGORY.optional(),
        priority: PRIORITY.optional(),
        completion: z.enum(['incomplete', 'complete']).optional(),
        description: z.string().optional(),
      }),
    },
    guardedWrite('update_time_entry', async (input) => run(() => updateTimeEntry(input))),
  )

  // ── Packages & SOW ────────────────────────────────────────────────────────────

  registerTool(
    'list_packages',
    {
      title: 'List packages',
      description:
        'Package templates with their status and line items. Pass clientId (list_clients) to list that ' +
        "client's packages and proposals instead.",
      inputSchema: z.object({ clientId: z.string().optional() }).strict(),
    },
    async ({ clientId }) => run(() => getPackages({ clientId })),
  )

  registerTool(
    'list_service_items',
    {
      title: 'List service catalog items',
      description:
        'The service catalog: id, name, billingType, defaultPrice, defaultRate, archived. Use an id as a ' +
        "create_package line's serviceItemId. A fixed/recurring item needs a positive defaultPrice; an hourly item " +
        'with a positive defaultRate is priced defaultRate × the line hours. Archived items are skipped unless ' +
        'includeArchived is true.',
      inputSchema: z.object({ includeArchived: z.boolean().optional() }),
    },
    async ({ includeArchived }) => run(() => listServiceItems({ includeArchived })),
  )

  registerTool(
    'create_package',
    {
      title: 'Create a package template',
      description:
        'Create a draft package template with itemized lines. Created as type `template`, status `draft` — ' +
        'it is not assigned to a client and nothing is billed. Every line must come from the service catalog: ' +
        "pass its `serviceItemId` (see list_service_items) and the server prices the line from that item's " +
        'locked price: an hourly item with a defaultRate is priced defaultRate × `hours` (hours required, > 0); ' +
        'any other item takes its defaultPrice. An item with neither is rejected, and so is a line with no ' +
        'service item. Prices are read-only over MCP: sending a price or Stripe id is rejected.',
      inputSchema: writeSchema({
        name: z.string(),
        description: z.string().optional(),
        coverMessage: z.string().optional(),
        notes: z.string().optional().describe('Internal notes — not client-facing.'),
        lineItems: z.array(
          z.object({
            // Optional in the schema only so a missing id gets the friendly catalog
            // error below instead of a bare "Required" validation failure.
            serviceItemId: z
              .string()
              .optional()
              .describe('Required. Service catalog item id (list_service_items); sets the price.'),
            name: z.string(),
            description: z.string().optional(),
            quantity: z.number().int().min(1).max(1000).optional().describe('Whole number, 1-1000. Default 1.'),
            hours: z
              .number()
              .positive()
              .max(1000)
              .optional()
              .describe('Required for an hourly service item: the line is priced defaultRate × hours.'),
            isRecurring: z.boolean().optional(),
            recurringInterval: z.enum(['month', 'year']).optional(),
          })
          // strict: a `price`/`stripePriceId` on a line is rejected, not silently dropped.
          .strict(),
        ),
      }),
    },
    guardedWrite('create_package', async ({ lineItems, ...rest }) => {
      if (lineItems.some((li) => !li.serviceItemId?.trim())) return text({ error: CUSTOM_LINE_BLOCKED }, true)
      // No price is sent: the Packages fill hook prices each catalog line from its service item.
      return run(() =>
        createPackage({
          ...rest,
          lineItems: lineItems.map(({ serviceItemId, ...item }) => ({ ...item, sourceServiceItem: serviceItemId })),
        }),
      )
    }),
  )

  registerTool(
    'get_sow_draft',
    {
      title: 'Get SOW draft',
      description:
        "A package's statement of work — scope items, deliverables, milestones, pricing, and terms. Returns the " +
        'saved document if one exists, otherwise a draft derived from the package. Always call this before ' +
        'save_sow and edit what comes back: save_sow replaces the whole document, so a partial payload drops fields.',
      inputSchema: z.object({ packageId: z.string() }),
    },
    async ({ packageId }) => run(() => getPackageSowDraft(packageId)),
  )

  registerTool(
    'save_sow',
    {
      title: 'Save SOW',
      description:
        'Write a package SOW. Pass the COMPLETE document from get_sow_draft with your edits applied — this is a ' +
        'whole-document replace, not a merge. Saving does not send it to anyone. Money fields (line items, payment ' +
        'schedule, rates, fees, money clauses) are read-only: send them back unchanged or leave them out.',
      inputSchema: writeSchema({
        packageId: z.string(),
        sowData: z
          .record(z.string(), z.unknown())
          .describe('The full SowFormData object, shaped exactly as get_sow_draft returned it.'),
      }),
    },
    guardedWrite('save_sow', async ({ packageId, sowData }) => {
      // The SOW carries prices it was handed by get_sow_draft. They may come back
      // unchanged or be left out (the stored value is kept); any change is
      // rejected (writeGuard.ts prepareSowSave).
      const current = await getPackageSowDraft(packageId)
      if (!current.success) return text({ error: current.error ?? 'Package not found' }, true)
      const prepared = prepareSowSave(current.sowData as unknown as Record<string, unknown>, sowData)
      if (!prepared.ok) return text({ error: prepared.error }, true)
      return run(() => savePackageSowDocument(packageId, prepared.sowData as unknown as SowFormData))
    }),
  )

  // ── Projects ──────────────────────────────────────────────────────────────────

  registerTool(
    'project_create',
    {
      title: 'Create a project',
      description:
        `Create a project (status pending) under the internal client account ${MCP_PROJECT_CLIENT_ID} only. ` +
        'Any other clientAccountId, or none, is refused with a needs-chance error: projects for real clients ' +
        'are created by Chance in the portal. No budget or currency: those are set by a human.',
      inputSchema: writeSchema({
        name: z.string().trim().min(1).max(120),
        description: z.string().optional(),
        clientAccountId: z
          .string()
          .optional()
          .describe(`Must be ${MCP_PROJECT_CLIENT_ID}; anything else returns needs-chance.`),
        startDate: z.union([z.iso.datetime({ offset: true }), z.iso.date()]).optional().describe('ISO date.'),
        projectedEndDate: z.union([z.iso.datetime({ offset: true }), z.iso.date()]).optional().describe('ISO date.'),
      }),
    },
    guardedWrite('project_create', async ({ clientAccountId, ...rest }) => {
      const scope = checkProjectCreateScope(clientAccountId)
      if (!scope.ok) return text({ error: scope.error, code: 'needs-chance' }, true)
      return run(async () => {
        const res = await createProject({ ...rest, clientId: scope.clientId })
        if (!res.success || !('project' in res) || !res.project) return res
        const p = res.project
        return { success: true, project: { id: p.id, name: p.name, status: p.status, clientAccountId: scope.clientId } }
      })
    }),
  )

  // ── Milestones ────────────────────────────────────────────────────────────────

  const MILESTONE_ID = z.string().min(1).describe('Milestone row id, from get_project_progress milestones[].id.')

  registerTool(
    'create_milestone',
    {
      title: 'Create a project milestone',
      description: 'Add a milestone to a project.',
      inputSchema: writeSchema({
        projectId: z.string(),
        title: z.string(),
        date: z.string().describe('ISO target date.'),
        description: z.string().optional(),
      }),
    },
    guardedWrite('create_milestone', async (input) =>
      run(() => createMilestone(input) as Promise<{ success: boolean; error?: string }>),
    ),
  )

  registerTool(
    'update_milestone',
    {
      title: 'Update a project milestone',
      description:
        'Replace one milestone, addressed by milestoneId (the row id from get_project_progress; preferred) or ' +
        'milestoneIndex (legacy: shifts when rows are added or removed). Pass exactly one. `title` and `date` are ' +
        'required — this overwrites the row, so carry forward any value you are not changing.',
      inputSchema: writeSchema({
        projectId: z.string(),
        milestoneId: MILESTONE_ID.optional(),
        milestoneIndex: z.number().int().min(0).optional(),
        title: z.string(),
        date: z.string(),
        description: z.string().optional(),
        completed: z.boolean().optional(),
      }),
    },
    guardedWrite('update_milestone', async (input) => {
      const ref = milestoneRef(input)
      if (!ref.ok) return text({ error: ref.error }, true)
      return run(() => updateMilestone(input) as Promise<{ success: boolean; error?: string }>)
    }),
  )

  registerTool(
    'toggle_milestone',
    {
      title: 'Toggle milestone completion',
      description:
        'Flip a milestone between complete and incomplete. Address it by milestoneId (preferred) or ' +
        'milestoneIndex (legacy); pass exactly one.',
      inputSchema: writeSchema({
        projectId: z.string(),
        milestoneId: MILESTONE_ID.optional(),
        milestoneIndex: z.number().int().min(0).optional(),
      }),
    },
    guardedWrite('toggle_milestone', async (input) => {
      const ref = milestoneRef(input)
      if (!ref.ok) return text({ error: ref.error }, true)
      return run(() => toggleMilestoneCompletion(input) as Promise<{ success: boolean; error?: string }>)
    }),
  )

  // ── Tasks & progress (plan step 2) ─────────────────────────────────────────────

  const TASK_STATUS = z.enum(['pending', 'in-progress', 'completed', 'cancelled'])
  const TASK_PRIORITY = z.enum(['low', 'medium', 'high', 'urgent'])
  const QA = z
    .object({
      status: z.enum(['pending', 'pass', 'fail']).optional(),
      commit: z.string().optional().describe('Full commit hash QA ran against.'),
      date: z.string().optional().describe('ISO date of the QA verdict.'),
      reportLink: z.string().optional().describe('Link to the QA report (Drive Team/QA/<branch> or #qa post).'),
    })
    .strict()
  const OWNER_BOT = ACTOR.describe('Bot (or ccq task id) that owns this task.')
  const CCQ_ID = z.string().regex(/^T\d{6}-\d{6}$/).describe('ccq queue id, e.g. T261101-232341.')

  // Structured task fields (board 6aea1fd4; rules in src/lib/tasks/structure.ts).
  const ITEM_OWNER = z
    .string()
    .min(1)
    .max(64)
    .describe('dev | cm | fin | <bot name>. Default dev.')
  const ITEM_STATUS = z.enum(['open', 'done', 'dropped'])
  const ITEM_BASE = {
    text: z.string().min(1).max(1000),
    status: ITEM_STATUS.optional().describe('Default open. dropped needs dropReason; dropped items stay visible.'),
    done: z.boolean().optional().describe('Shorthand for status done/open.'),
    dropReason: z.string().max(2000).nullable().optional(),
    owner: ITEM_OWNER.optional(),
  }
  const DELIVERABLE = z
    .object({ ...ITEM_BASE, link: z.string().max(2000).nullable().optional().describe('File path, URL or Discord link.') })
    .strict()
  const CHECK_ITEM = z
    .object({ ...ITEM_BASE, proof: z.string().max(2000).nullable().optional().describe('Commit, test output, path or URL.') })
    .strict()
  const NOTE = z
    .object({
      words: z.string().min(1).max(2000).describe("What changed, in the asker's words."),
      source: z.string().min(1).max(300).describe('Who asked and where, e.g. "Chance, Development 11:46 AM PT".'),
      at: z.string().datetime({ offset: true }).optional().describe('When it was asked (default now).'),
    })
    .strict()
  const SCREEN = z
    .object({
      path: z.string().min(1).max(2000).describe('Image path under ~/dev/orca/qa/ccrecap-shots/.'),
      caption: z.string().max(300).nullable().optional(),
      discordLink: z.string().max(2000).nullable().optional().describe('discord.com/channels/… message link.'),
      sentToDrive: z.boolean().optional(),
    })
    .strict()
  const STRUCTURE = {
    ask: z.string().min(1).max(4000).optional().describe("The request in the asker's words. Locked once set."),
    lead: z.string().min(1).max(64).nullable().optional().describe('The one bot leading the task.'),
    deliverables: z.array(DELIVERABLE).optional().describe('End deliverables (at least 1 on create, no maximum).'),
    checklist: z.array(CHECK_ITEM).optional().describe('Checklist (at least 1 on create, no maximum).'),
    screens: z.array(SCREEN).optional(),
  }
  const CREATE_ONLY = {
    askUpdates: z.array(NOTE).optional().describe('Seed ask updates (later: task_add_items).'),
    changes: z.array(NOTE).optional().describe('Seed change lines (later: automatic + task_add_items).'),
  }

  registerTool(
    'task_create',
    {
      title: 'Create a task',
      description:
        'Create a work item on a package and/or project. Pass packageId to file it under a package; the project is ' +
        "taken from the package's linked project, or pass projectId. A task with a ccqTaskId is a tracked dev task: " +
        'it can only be completed once qa.status is "pass" with qa.commit or qa.reportLink set. The returned task carries `url`, ' +
        'a deep link to its admin page (use it in pings). Intake: a new task needs an ask, at ' +
        'least 1 deliverable and at least 1 checklist item (no maximum), passed as fields or as Ask:/Deliverables:/' +
        'Checklist: sections in the description (copied into the fields; "- [ ] [cm] item — proof: x" lines keep their ' +
        'owner tag, untagged = dev). Otherwise it is refused with code "intake" and the missing list. No upper cap. ' +
        'Read-only reviews are exempt.',
      inputSchema: writeSchema({
        title: z.string().min(1),
        description: z.string().optional().describe('Plain text; one paragraph per line.'),
        packageId: z.string().optional(),
        projectId: z.string().optional(),
        clientAccountId: z.string().optional().describe('If set, the project must belong to this client account.'),
        status: TASK_STATUS.optional(),
        priority: TASK_PRIORITY.optional(),
        dueDate: z.string().optional().describe('ISO date.'),
        ownerBot: OWNER_BOT.optional(),
        ccqTaskId: CCQ_ID.optional(),
        qa: QA.optional(),
        ...STRUCTURE,
        ...CREATE_ONLY,
      }),
    },
    guardedWrite('task_create', async (input, actor) => run(() => createTrackedTask({ ...input, actor }))),
  )

  registerTool(
    'task_update',
    {
      title: 'Update a task',
      description:
        'Change a task: status, owner, links, QA record. `id` may be the full id or a unique 8+ hex-char prefix. ' +
        'Only the fields you pass change; `qa` is merged into the ' +
        'existing QA record. Completing a tracked task (one with a ccqTaskId) needs qa.status "pass" plus qa.commit or qa.reportLink. ' +
        'lead can change. deliverables/checklist can be set here only while that list is empty; once it has rows, ' +
        'a replace is refused (use task_add_items to append, mark done, drop with a dropReason or reorder). screens ' +
        'replace the whole list. ask is locked once set; askUpdates and changes are append-only (task_add_items). ' +
        'Every edit bumps version and writes one changes line. Completing needs every non-dropped item done. ' +
        "A tracked task's ccqTaskId can't be cleared.",
      inputSchema: writeSchema({
        id: z.string(),
        title: z.string().min(1).optional(),
        description: z.string().optional(),
        packageId: z.string().nullable().optional(),
        projectId: z.string().optional(),
        clientAccountId: z
          .string()
          .optional()
          .describe("If set, the task's resulting project must belong to this client account."),
        status: TASK_STATUS.optional(),
        priority: TASK_PRIORITY.optional(),
        dueDate: z.string().nullable().optional(),
        ownerBot: OWNER_BOT.nullable().optional(),
        ccqTaskId: CCQ_ID.nullable().optional(),
        qa: QA.optional(),
        ...STRUCTURE,
      }),
    },
    guardedWrite('task_update', async (input, actor) => run(() => updateTrackedTask({ ...input, actor }))),
  )

  registerTool(
    'task_add_items',
    {
      title: 'Add, edit, drop or reorder task items',
      description:
        'Change a task item by item, never rewriting it. Append askUpdates (dated direction changes in the ' +
        "asker's words), deliverables, checklist items, changes and screens; edit rows by id with `set` " +
        '(deliverable/checklist: text, status open|done|dropped + dropReason, owner, link/proof; screen: caption, ' +
        'discordLink, sentToDrive); reorder with `order` [{kind, ids: every current row id in the new order}]. ' +
        'Dropped items stay visible with their reason. New items get addedBy = you. Each call writes one changes ' +
        'line with you as actor and bumps version. Appends are atomic, so parallel writers never lose rows; a ' +
        'reorder is refused if the task changed since you read it. Screens already on the task are skipped. ' +
        'Returns the new row ids. At most 50 items per call.',
      inputSchema: writeSchema({
        id: z.string().describe('Task id (full, or a unique 8+ hex-char prefix).'),
        askUpdates: z.array(NOTE).optional(),
        deliverables: z.array(DELIVERABLE).optional(),
        checklist: z.array(CHECK_ITEM).optional(),
        changes: z.array(NOTE).optional(),
        screens: z.array(SCREEN).optional(),
        set: z
          .array(
            z
              .object({
                kind: z.enum(['deliverable', 'checklist', 'screen']),
                id: z.string().describe('Row id from task_get.'),
                text: z.string().min(1).max(1000).optional(),
                status: ITEM_STATUS.optional(),
                done: z.boolean().optional(),
                dropReason: z.string().max(2000).nullable().optional(),
                owner: ITEM_OWNER.optional(),
                link: z.string().max(2000).nullable().optional(),
                proof: z.string().max(2000).nullable().optional(),
                caption: z.string().max(300).nullable().optional(),
                discordLink: z.string().max(2000).nullable().optional(),
                sentToDrive: z.boolean().optional(),
              })
              .strict(),
          )
          .optional()
          .describe('Row edits by id.'),
        order: z
          .array(z.object({ kind: z.enum(['deliverable', 'checklist']), ids: z.array(z.string()).min(1) }).strict())
          .optional()
          .describe('New order: every current row id of that list, each once.'),
      }),
    },
    guardedWrite('task_add_items', async (input, actor) => run(() => addTaskItems({ ...input, actor }))),
  )

  registerTool(
    'my_work',
    {
      title: 'My work',
      description:
        "One owner's work across every open task (pending + in-progress), oldest task first: its Now lines (built " +
        'from the newest `next [lane]:` / `left off [lane]:` / `result [lane]:` lines; untagged = dev) and its open ' +
        'deliverable/checklist items. owner is a lane (dev, cm, fin) or a bot name (matches items it owns and Now ' +
        'lines waiting on it). Read-only.',
      inputSchema: z
        .object({
          owner: z.string().min(1).max(64),
          limit: z.number().int().min(1).max(200).optional().describe('Tasks returned (default 50).'),
        })
        .strict(),
    },
    async (input) => run(() => myWork(input)),
  )

  registerTool(
    'task_claim',
    {
      title: 'Claim a task',
      description:
        'Atomically take a pending task: it becomes in-progress with claimedBy = actor and a lease (default 30 ' +
        'minutes, 1–1440). Only one caller can win; the others get an error naming the holder. A task whose lease ' +
        'has expired can be reclaimed, and the holder can call again to renew its lease. A task moved to ' +
        'in-progress without a lease cannot be claimed. Setting a task back to pending (task_update) clears the claim.',
      inputSchema: writeSchema({
        id: z.string().describe('Task id.'),
        leaseMinutes: z.number().int().min(1).max(1440).optional().describe('Lease length in minutes (default 30).'),
      }),
    },
    guardedWrite('task_claim', async (input, actor) => run(() => claimTrackedTask({ ...input, actor }))),
  )

  registerTool(
    'task_list',
    {
      title: 'List tasks',
      description:
        'Tasks filtered by package, project, client account, status (one or several), owner bot (one or several, ' +
        'e.g. ["orca","vegapunk"]), ccq id, and updatedSince / createdSince (ISO date-time, inclusive). Owner + ' +
        'status together is one call, e.g. { ownerBot: ["orca","vegapunk"], status: ["pending","in-progress"] }. ' +
        'sort: -updatedAt (default), -createdAt, createdAt (oldest first, for pollers) or dueDate. Rows include ' +
        'createdAt, updatedAt and url (deep link to the task\'s admin page, for pings). Paged: limit (default 25, max 100) and page; the envelope carries nextPage (null ' +
        'on the last page).',
      inputSchema: z
        .object({
          packageId: z.string().optional(),
          projectId: z.string().optional(),
          clientAccountId: z.string().optional(),
          status: z.union([TASK_STATUS, z.array(TASK_STATUS)]).optional(),
          ownerBot: z
            .union([z.string().min(1), z.array(z.string().min(1)).min(1).max(20)])
            .optional()
            .describe('One owner bot / ccq id, or a list (matches any of them). Case-insensitive for bot names.'),
          ccqTaskId: z.string().optional(),
          sort: z.enum(['-updatedAt', '-createdAt', 'createdAt', 'dueDate']).optional(),
          updatedSince: z.string().datetime({ offset: true }).optional().describe('ISO date-time, inclusive.'),
          createdSince: z.string().datetime({ offset: true }).optional().describe('ISO date-time, inclusive.'),
          limit: z.number().int().min(1).max(100).optional(),
          page: z.number().int().min(1).optional(),
        })
        .strict(),
    },
    async (input) =>
      run(() =>
        listTrackedTasks({
          ...input,
          // Stored owners are canonical (guardedWrite normalizes them), so match on the same form.
          ownerBot: Array.isArray(input.ownerBot)
            ? input.ownerBot.map((o) => normalizeActor(o))
            : input.ownerBot === undefined
              ? undefined
              : normalizeActor(input.ownerBot),
        }),
      ),
  )

  registerTool(
    'task_get',
    {
      title: 'Get a task',
      description:
        'One task by id (full 24-hex id, or a unique prefix of 8+ hex chars like 6ae9184d; an ambiguous prefix ' +
        'is an error listing the matches): the task_list row (status, owner, ccq id, QA record, createdAt, updatedAt, url) plus its ' +
        'internal botContext (brief, repo, branch, live URL, decisions, notes), the structured fields (ask, ' +
        'askUpdates, deliverables, checklist, changes, screens; each item has a `line` in "- [ ] [dev] item — proof: x" ' +
        'form), summary ("v3, dev 4/6, cm 1/3, fin 0/1") and the Now block (one line per lane). With owner (dev, cm, ' +
        "fin or a bot) it returns that owner's pickup view instead: Ask + askUpdates, its Now line, its open items, " +
        'the last 5 changes and botContext links. Read-only.',
      inputSchema: z
        .object({
          id: z.string().min(1),
          owner: z.string().min(1).max(64).optional().describe('Lane (dev, cm, fin) or bot: return its pickup view.'),
        })
        .strict(),
    },
    async ({ id, owner }) => run(() => getTrackedTask(id, owner)),
  )

  // Cards DB (CARDS_DATABASE_URI). Unset: { enabled: false } and empty results, not an error.
  registerTool(
    'card_get',
    {
      title: 'Get a request card',
      description:
        'One request card by slug (newest version unless version is passed): Discord message and thread ids, prompt ' +
        'sha and text, status, approvals, and its task, project and client ids. Returns enabled: false when the cards ' +
        'database is off. Read-only.',
      inputSchema: z.object({ slug: z.string().min(1).max(200), version: z.number().int().min(1).optional() }).strict(),
    },
    async (input) => run(() => getCard(input)),
  )

  registerTool(
    'card_list',
    {
      title: 'List request cards for a task',
      description:
        "A task's request cards, newest version first. taskId is the full id or a unique 8+ hex-char prefix. Returns " +
        'enabled: false when the cards database is off. Read-only.',
      inputSchema: z.object({ taskId: z.string().min(1) }).strict(),
    },
    async (input) => run(() => listCards(input)),
  )

  // Carbonara read views (orcaclub-ops-mcp v3 stage 1a): Fedora's views, mirrored read-only. The text is returned
  // exactly as Fedora published it (no re-encoding), so it matches the Fedora MCP byte for byte; when the snapshot
  // was published is a second content item, so a reader can tell a stale mirror.
  const opsView = async (fn: () => Promise<OpsViewResult>): Promise<ToolResult> => {
    try {
      const r = await fn()
      return r.ok
        ? {
            content: [
              { type: 'text', text: r.text },
              { type: 'text', text: JSON.stringify({ publishedAt: r.publishedAt }) },
            ],
          }
        : text({ error: r.error }, true)
    } catch (error) {
      return thrownError('ops view', error)
    }
  }

  registerTool(
    'ops_my_queue',
    {
      title: "A bot's Carbonara queue (Fedora mirror)",
      description:
        "Cards whose next step is this bot's, what each waits on {person, reason, since} and stale flags; Marin " +
        "(sia) also gets research delivery state (QA sha, ✅, Drive, go-live, cleanup, cancelled / ✅'d-never-" +
        'uploaded flags). Mirrored read-only from Fedora; no finance data. Read-only.',
      inputSchema: z.object({ bot: z.string().min(1).max(32) }).strict(),
    },
    async ({ bot }) => opsView(() => readOpsView('my_queue', bot)),
  )

  registerTool(
    'ops_card_get',
    {
      title: 'A Carbonara card (Fedora mirror)',
      description:
        "One card's fields plus the last 10 events of its event log (24-hex id or 8+ hex prefix). Mirrored " +
        'read-only from Fedora; no finance data. Read-only.',
      inputSchema: z.object({ card: z.string().min(8).max(24) }).strict(),
    },
    async ({ card }) => opsView(() => readOpsView('card_get', card)),
  )

  registerTool(
    'ops_waiting_on_chance',
    {
      title: 'Cards waiting on Chance (Fedora mirror)',
      description: 'Every card waiting on Chance, grouped by client, oldest first. Mirrored read-only from Fedora.',
      inputSchema: z.object({}).strict(),
    },
    async () => opsView(() => readOpsView('waiting_on_chance')),
  )

  registerTool(
    'ops_machine_busy',
    {
      title: 'What Fedora is running (Fedora mirror)',
      description:
        'claude-run jobs (heartbeats + processes), armed cards (PASS waiting on ✅) and merging/pushing cards, as of ' +
        "Fedora's last publish. Mirrored read-only.",
      inputSchema: z.object({}).strict(),
    },
    async () => opsView(() => readOpsView('machine_busy')),
  )

  registerTool(
    'task_events',
    {
      title: 'List task progress events',
      description:
        "A task's append-only progress log, newest first: one row per next / left-off / result / decision line, with " +
        'kind, text, actor, at and plain project and client ids. taskId is the full id or a unique 8+ hex-char prefix. ' +
        'Returns enabled: false when the cards database is off. Read-only.',
      inputSchema: z
        .object({
          taskId: z.string().min(1),
          limit: z.number().int().min(1).max(500).optional().describe('Rows returned (default 100).'),
        })
        .strict(),
    },
    async (input) => run(() => listTaskEvents(input)),
  )

  registerTool(
    'list_projects',
    {
      title: 'List projects',
      description:
        'Projects you can see, newest-updated first, with status, client account, dates and progress (tasks + ' +
        'milestones done/total, percent). Filter by clientId and status. Paged: limit (default 25, max 100) and page.',
      inputSchema: z
        .object({
          clientId: z.string().optional(),
          status: z
            .union([
              z.enum(['pending', 'in-progress', 'on-hold', 'completed', 'cancelled']),
              z.array(z.enum(['pending', 'in-progress', 'on-hold', 'completed', 'cancelled'])),
            ])
            .optional(),
          limit: z.number().int().min(1).max(100).optional(),
          page: z.number().int().min(1).optional(),
        })
        .strict(),
    },
    async (input) => run(() => listProjects(input)),
  )

  registerTool(
    'get_package',
    {
      title: 'Get package progress',
      description:
        "One package with its tasks, its project's milestones, and progress (tasks and milestones done/total, " +
        'percent). Line items are listed by name and quantity only; no prices.',
      inputSchema: z.object({ packageId: z.string() }).strict(),
    },
    async ({ packageId }) => run(() => getPackageOverview(packageId)),
  )

  registerTool(
    'get_project_progress',
    {
      title: 'Get project progress',
      description:
        'One project in one call: milestones (with row ids for update_milestone / toggle_milestone), open tasks, ' +
        'task counts by status, progress percent, plus what links to it: packages (name, type, status), document ' +
        "files (template, draft/sent status) and the client's retainer (status, tier). No prices.",
      inputSchema: z.object({ projectId: z.string() }).strict(),
    },
    async ({ projectId }) => run(() => getProjectProgress(projectId)),
  )

  // ── Per-client digest (plan step 3, feature #8) ──────────────────────────────

  registerTool(
    'client_status',
    {
      title: 'Client status digest',
      description:
        'Per-client roll-up of open work: task counts (open, pending, in-progress, blocked, waiting-chance, overdue), ' +
        'the waiting-on-Chance and blocked tasks, open tasks oldest first, open projects with progress percent and ' +
        'next milestone, retainer hours (used/cap, cycle, health) and draft documents. One client with ' +
        'clientAccountId, or every client you can see (clients with nothing open are omitted unless includeEmpty). ' +
        'waitingOnChance also holds open tasks whose QA is PASS with a #qa post in qa.reportLink (waitingReason "qa-pass"). ' +
        'recentWork: the 20 most recently updated tasks across clients (any status) with project, client, status, ' +
        'one-line result, commit, live URL, recap/#qa link and key file from botContext. Every task row (recentWork and ' +
        'per-client) carries drive {deliverable, internal} from the task description lines "drive deliverable: <link>" and ' +
        '"drive internal: <link>" (newest line wins; botContext notes as fallback). ' +
        'Every task row also carries latest {next, decision, result, leftOff}: the newest "next:", "decision:" and ' +
        '"result:" lines appended to the task description, plus the newest Stop-hook "left off <time PT>: <state> | ' +
        'next: ... | commit: ... | result: ..." line (its next/result segments count too; the newest line wins). ' +
        'One call = full check-in. Most urgent client first. Read-only; no prices or amounts.',
      inputSchema: z
        .object({
          clientAccountId: z.string().optional(),
          includeDrafts: z.boolean().optional().describe('Default true.'),
          includeRetainer: z.boolean().optional().describe('Default true.'),
          includeEmpty: z.boolean().optional().describe('Keep clients with nothing open. Default false.'),
          taskLimit: z.number().int().min(1).max(200).optional().describe('Task rows per client (default 50); counts are always complete.'),
          recentLimit: z.number().int().min(0).max(100).optional().describe('recentWork rows (default 20; 0 skips it).'),
        })
        .strict(),
    },
    async (input) => run(() => getClientStatus(input)),
  )

  // ── Draft documents (plan step 6) ─────────────────────────────────────────────

  registerTool(
    'get_draft_pdf',
    {
      title: 'Render a draft document (PDF)',
      description:
        'Render one document as a PDF stamped DRAFT, not sent, from the same builders and derived numbers the ' +
        'staff preview uses. Read-only: nothing is created, billed, saved or sent; Chance sends the final from the ' +
        'portal. Address it by type: sow | proposal | invoice-copy (packageId); package-recap (packageId + ' +
        'entryId); recap | statement (clientAccountId, optional ref date inside the cycle); scope-recap | ' +
        'retainer-proposal (retainerId). Returns filename, size, sha256, the client and a sourceRef. The PDF ' +
        'bytes come back as base64 only with includeBytes: true; they are hundreds of KB, so an agent should ' +
        'leave it off and let the local drafts saver (mcploop/drafts.py) write the file to Drive. invoice-copy and ' +
        'statement are on hold (needs-review) until the money review lands.',
      inputSchema: z
        .object({
          type: z.enum(DRAFT_TYPES),
          packageId: z.string().optional(),
          clientAccountId: z.string().optional(),
          retainerId: z.string().optional(),
          ref: z.string().optional().describe('recap / statement: any ISO date inside the cycle. Omit for now.'),
          entryId: z.string().optional().describe('package-recap: payment-schedule entry id.'),
          includeBytes: z.boolean().optional(),
        })
        .strict(),
    },
    async (input) => run(() => getDraftPdf(input)),
  )
}
