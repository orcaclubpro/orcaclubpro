/**
 * POST /api/ops-views: Fedora's outbound push of the Carbonara read-view snapshots (orcaclub-ops-mcp v3 stage 1a).
 *
 * Three checks, all required:
 * 1. Staff auth, same as /api/mcp (payload.auth on the Authorization header: OAuth bearer or `users API-Key`).
 * 2. The publisher secret: header `x-ops-views-secret` must equal OPS_VIEWS_PUBLISH_SECRET (timing-safe). Only
 *    Fedora holds it, so a staff session, the shared MCP API key or a bot's OAuth token can't publish on their
 *    own (audit 2026-11-24). Fails closed: unset (or < 32 chars) refuses every publish.
 * 3. `actor: "orca"` in the body.
 * The body is validated by checkPublish (view names, keys, sizes, sha256 of every text) and stored verbatim in the
 * cards database (CARDS_DATABASE_URI); each publish replaces only the views it is authoritative for: the ones it
 * carries rows for, plus any listed in an optional body `views` array (Fedora should list all four, so a view that went
 * empty, e.g. no open cards, is swept instead of left stale). Every publish attempt that
 * passes the secret writes one `activity` row (kind `agent-write`, tool `ops_views_publish`). Off when the cards
 * database is unset (503, nothing stored). Readers use the read-only MCP tools ops_my_queue / ops_card_get /
 * ops_waiting_on_chance / ops_machine_busy; nothing else reads or writes here.
 */
import { getCurrentUser } from '@/actions/auth'
import { cardsEnabled, storeOpsViews } from '@/lib/cards/db'
import { checkPublish, PUBLISH_SECRET_HEADER, publisherSecretOk } from '@/lib/cards/opsViews'
import { recordAgentWrite } from '@/lib/mcp/audit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_BODY = 4 * 1024 * 1024
const TOOL = 'ops_views_publish'

export async function POST(req: Request): Promise<Response> {
  const user = await getCurrentUser()
  if (!user) return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  if (user.role !== 'admin' && user.role !== 'user') {
    return Response.json({ ok: false, error: 'Forbidden: staff only' }, { status: 403 })
  }
  if (!publisherSecretOk(req.headers.get(PUBLISH_SECRET_HEADER), process.env.OPS_VIEWS_PUBLISH_SECRET)) {
    return Response.json({ ok: false, error: 'Forbidden: publisher only' }, { status: 403 })
  }

  // From here the caller is the publisher: every outcome is recorded.
  const fail = async (error: string, status: number) => {
    await recordAgentWrite({ actor: 'orca', tool: TOOL, ok: false, error })
    return Response.json({ ok: false, error }, { status })
  }
  if (!cardsEnabled()) return fail('cards database is off', 503)
  const raw = await req.text()
  if (raw.length > MAX_BODY) return fail('body too large', 413)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return fail('body is not JSON', 400)
  }
  const check = checkPublish(body)
  if (!check.ok) return fail(check.error, 400)
  let stored: number
  try {
    stored = await storeOpsViews(check.snapshots, check.views)
  } catch {
    return fail('cards database is unavailable; try again', 503)
  }
  const views = check.views
  await recordAgentWrite({ actor: 'orca', tool: TOOL, ok: true, targetId: `${stored} snapshots: ${views.join(', ')}` })
  return Response.json({ ok: true, stored, views })
}
