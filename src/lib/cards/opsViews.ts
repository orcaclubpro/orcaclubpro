/**
 * Carbonara read-view mirror (orcaclub-ops-mcp v3 stage 1a, board 6afce49c).
 *
 * Fedora computes four read views (CARBONARA `core/views`: my_queue, card_get, waiting_on_chance, machine_busy)
 * and pushes them OUTBOUND to `POST /api/ops-views` (CARBONARA `core/board/http.py` publish_views). They are
 * stored here verbatim in the optional cards database (CARDS_DATABASE_URI, collection `ops_views`; not the Payload
 * board schema) and served by the read-only MCP tools ops_my_queue / ops_card_get / ops_waiting_on_chance /
 * ops_machine_busy. The tools return the stored text unchanged (plus a separate `publishedAt` line), so a bot without
 * Fedora access (Marin, Finn, Toji) reads exactly what Fedora's MCP returns. No write tool exists; the only writer is
 * the publish route, behind staff auth, the `orca` actor AND the publisher secret (`OPS_VIEWS_PUBLISH_SECRET`, sent as
 * the `x-ops-views-secret` header), which only Fedora holds: a staff session, API key or OAuth token alone can't
 * publish. Views carry no finance data (Fedora strips it before publishing).
 * Retired when the Carbonara MCP moves to Coolify (stage 3).
 */
import { createHash, timingSafeEqual } from 'node:crypto'

export const VIEW_NAMES = ['my_queue', 'card_get', 'waiting_on_chance', 'machine_busy'] as const
export type ViewName = (typeof VIEW_NAMES)[number]
export type Snapshot = { view: ViewName; key: string; text: string; sha256: string }

/** The only actor that may publish (Fedora's publisher runs as orca). */
export const PUBLISH_ACTORS = ['orca'] as const
/** Header carrying the publisher secret on POST /api/ops-views. */
export const PUBLISH_SECRET_HEADER = 'x-ops-views-secret'

/**
 * Is `given` the publisher secret? Timing-safe (both sides hashed to equal length first). Fails closed: an unset
 * or short (< 32 chars) configured secret refuses every publish. Pure (unit-tested).
 */
export function publisherSecretOk(given: string | null | undefined, configured: string | null | undefined): boolean {
  const want = (configured ?? '').trim()
  if (want.length < 32 || typeof given !== 'string' || !given) return false
  const a = createHash('sha256').update(given, 'utf8').digest()
  const b = createHash('sha256').update(want, 'utf8').digest()
  return timingSafeEqual(a, b)
}

/**
 * The views one publish is authoritative for: the ones it carries rows for, plus any it declares in `views`.
 * The stale-row sweep is scoped to these. Declaring a view with no rows is how Fedora says "this view is now
 * empty" (the last card closed, a bot's queue drained): its old rows are swept instead of served forever.
 */
export function publishedViews(snaps: Array<{ view: string }>, declared: readonly string[] = []): string[] {
  return [...new Set([...snaps.map((s) => s.view), ...declared])].sort()
}

export const MAX_SNAPSHOTS = 2000
export const MAX_TEXT = 256 * 1024

/**
 * Same aliases as CARBONARA bots.toml (the routing key is canonical). Unknown names pass through lowercased, so
 * a new bot works as soon as Fedora publishes its queue under its key.
 */
const ALIASES: Record<string, string> = {
  lucy: 'shaka', 'turbo granny': 'shaka', 'turbo-granny': 'shaka', turbogranny: 'shaka',
  senku: 'edison', marcy: 'kris', kaguya: 'kris', toji: 'gojo', marin: 'sia', mirin: 'sia',
}

export function canonBot(name: string): string {
  const n = name.trim().toLowerCase().replace(/^turbo[ \t-]*granny$/, 'turbo granny')
  return ALIASES[n] ?? n
}

const KEY_RE: Record<ViewName, RegExp> = {
  my_queue: /^[a-z][a-z0-9-]{0,31}$/,
  card_get: /^[0-9a-f]{24}$/,
  waiting_on_chance: /^$/,
  machine_busy: /^$/,
}

export type CheckResult =
  | { ok: true; snapshots: Snapshot[]; views: ViewName[] }
  | { ok: false; error: string }

/**
 * Validates a publish body. Pure (unit-tested): shape, view names, keys, size, and sha256 of every text.
 *
 * Optional `views`: the full list of views this publish is authoritative for (R4). Every view listed is swept
 * of rows the publish doesn't carry, so a view that went empty (no open cards → no card_get rows) stops serving
 * stale snapshots. A snapshot for a view missing from a declared list is refused (inconsistent body). With
 * `views` declared, `snapshots` may be empty. Without it, only the views the snapshots carry are swept (the
 * pre-R4 contract, still accepted).
 */
export function checkPublish(body: unknown): CheckResult {
  if (!body || typeof body !== 'object') return { ok: false, error: 'body must be a JSON object' }
  const { actor, snapshots, views } = body as { actor?: unknown; snapshots?: unknown; views?: unknown }
  if (typeof actor !== 'string' || !(PUBLISH_ACTORS as readonly string[]).includes(actor.trim().toLowerCase())) {
    return { ok: false, error: `actor must be one of ${PUBLISH_ACTORS.join('|')}` }
  }
  let declared: ViewName[] = []
  if (views !== undefined) {
    if (
      !Array.isArray(views) ||
      views.length === 0 ||
      views.some((v) => typeof v !== 'string' || !(VIEW_NAMES as readonly string[]).includes(v)) ||
      new Set(views).size !== views.length
    ) {
      return { ok: false, error: `views must be a non-empty list of distinct view names (${VIEW_NAMES.join('|')})` }
    }
    declared = views as ViewName[]
  }
  const minSnapshots = declared.length ? 0 : 1
  if (!Array.isArray(snapshots) || snapshots.length < minSnapshots || snapshots.length > MAX_SNAPSHOTS) {
    return { ok: false, error: `snapshots must be ${minSnapshots}-${MAX_SNAPSHOTS} items` }
  }
  const out: Snapshot[] = []
  for (const [i, s] of snapshots.entries()) {
    if (!s || typeof s !== 'object') return { ok: false, error: `snapshot ${i}: not an object` }
    const extra = Object.keys(s).filter((k) => !['view', 'key', 'text', 'sha256'].includes(k))
    if (extra.length) return { ok: false, error: `snapshot ${i}: unknown keys ${extra.join(',')}` }
    const { view, key, text, sha256 } = s as Record<string, unknown>
    if (typeof view !== 'string' || !(VIEW_NAMES as readonly string[]).includes(view)) {
      return { ok: false, error: `snapshot ${i}: unknown view` }
    }
    if (typeof key !== 'string' || !KEY_RE[view as ViewName].test(key)) {
      return { ok: false, error: `snapshot ${i}: bad key for ${view}` }
    }
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TEXT) {
      return { ok: false, error: `snapshot ${i}: text must be 1-${MAX_TEXT} chars` }
    }
    if (typeof sha256 !== 'string' || createHash('sha256').update(text, 'utf8').digest('hex') !== sha256) {
      return { ok: false, error: `snapshot ${i}: sha256 does not match the text` }
    }
    if (declared.length && !declared.includes(view as ViewName)) {
      return { ok: false, error: `snapshot ${i}: view ${view} is not in the declared views` }
    }
    out.push({ view: view as ViewName, key, text, sha256 })
  }
  return { ok: true, snapshots: out, views: publishedViews(out, declared) as ViewName[] }
}

export type LookupResult = { ok: true; text: string; publishedAt: string | null } | { ok: false; error: string }
type Stored = { key: string; text: string; publishedAt?: string | null }

const found = (s: Stored): LookupResult => ({ ok: true, text: s.text, publishedAt: s.publishedAt ?? null })

/** Picks the snapshot for one tool call from the stored keys of that view. Pure (unit-tested). */
export function pickSnapshot(view: ViewName, arg: string, stored: Stored[]): LookupResult {
  if (view === 'my_queue') {
    const bot = canonBot(arg)
    const hit = stored.find((s) => s.key === bot)
    return hit ? found(hit) : { ok: false, error: `no published queue for ${bot}` }
  }
  if (view === 'card_get') {
    const key = arg.trim().toLowerCase()
    if (!/^[0-9a-f]{8,24}$/.test(key)) return { ok: false, error: 'card must be a 24-hex board id or an 8+ hex prefix' }
    const hits = stored.filter((s) => s.key.startsWith(key))
    if (hits.length > 1) return { ok: false, error: `ambiguous card prefix ${key}: ${hits.map((h) => h.key).join(', ')}` }
    return hits.length ? found(hits[0]) : { ok: false, error: `no card ${key}` }
  }
  const hit = stored.find((s) => s.key === '')
  return hit ? found(hit) : { ok: false, error: `no published ${view} snapshot yet` }
}
