import { getPayload } from 'payload'
import config from '@payload-config'

export function cookieName(slug: string): string {
  return `tl_access_${slug.replace(/[^a-z0-9]/gi, '_')}`
}

export async function computeHash(code: string, slug: string): Promise<string> {
  const salt = process.env.ACCESS_CODE_SALT ?? 'orca-default-salt'
  const data = new TextEncoder().encode(`${code}:${slug}:${salt}`)
  const buf = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(buf))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

// ── Viewer gate (server only) ──────────────────────────────────────────────────
// One decision for every surface that renders a timeline (the /c/[slug] page and
// the PDF export). `/c/[slug]` is the only public URL; the older
// /timelines/[slug] and /orcaclub/projects/[slug] permanently redirect to it.

type CookieReader = { get(name: string): { value: string } | undefined }

export type TimelineViewerResult =
  | { status: 'not-found' }
  /** Gated and the viewer has neither a valid code cookie nor a staff session. */
  | { status: 'locked'; timeline: { slug: string; eyebrow?: string | null; title?: string | null } }
  /** Allowed. `accessCode` is stripped. */
  | { status: 'allowed'; timeline: any }

/** Constant-time string compare (both are hex digests of equal length when valid). */
function safeEqual(a: string | undefined, b: string): boolean {
  if (typeof a !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function resolveTimelineForViewer(
  slug: string,
  { cookies, headers }: { cookies: CookieReader; headers: Headers },
): Promise<TimelineViewerResult> {
  const payload = await getPayload({ config })

  const { docs } = await payload.find({
    collection: 'timelines',
    where: { slug: { equals: slug } },
    limit: 1,
    overrideAccess: true,
  })
  const doc = docs[0] as any
  if (!doc) return { status: 'not-found' }

  const { accessCode, ...timeline } = doc
  const code = typeof accessCode === 'string' ? accessCode.trim() : ''

  if (!code) return { status: 'allowed', timeline }

  const expected = await computeHash(code, slug)
  if (safeEqual(cookies.get(cookieName(slug))?.value, expected)) {
    return { status: 'allowed', timeline }
  }

  // Staff (admin / user) can always open a timeline — the dashboard "View" links.
  try {
    const { user } = await payload.auth({ headers })
    if (user && ((user as any).role === 'admin' || (user as any).role === 'user')) {
      return { status: 'allowed', timeline }
    }
  } catch {
    // Not signed in / bad token — fall through to the gate.
  }

  return {
    status: 'locked',
    timeline: { slug, eyebrow: timeline.eyebrow ?? null, title: timeline.title ?? null },
  }
}
