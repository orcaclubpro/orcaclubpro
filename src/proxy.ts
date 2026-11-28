import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { findExploitPattern } from '@/lib/security/exploit-patterns'
import { GONE_PATHS } from '@/lib/seo/redirect-map.mjs'

// ---------------------------------------------------------------------------
// Simple in-memory rate limiter
// Works within a single server process. For multi-instance deployments,
// replace with an external store (e.g. Upstash Redis).
// ---------------------------------------------------------------------------
interface RateEntry { count: number; resetAt: number }
const rateLimits = new Map<string, RateEntry>()

const MAX_RATE_KEYS = 10_000

function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { allowed: boolean; retryAfter: number } {
  const now = Date.now()
  // Per-path keys (/u/*) can grow the map; drop expired windows once it gets big.
  if (rateLimits.size > MAX_RATE_KEYS) {
    for (const [k, e] of rateLimits) if (now > e.resetAt) rateLimits.delete(k)
  }
  const entry = rateLimits.get(key)

  if (!entry || now > entry.resetAt) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, retryAfter: 0 }
  }

  if (entry.count >= limit) {
    return { allowed: false, retryAfter: Math.ceil((entry.resetAt - now) / 1000) }
  }

  entry.count++
  return { allowed: true, retryAfter: 0 }
}

// Rate limit configs: [maxRequests, windowMs]
const RATE_LIMIT_RULES: Record<string, [number, number]> = {
  '/api/users/login':              [10, 15 * 60 * 1000], // 10 attempts / 15 min — admin brute-force
  '/api/users/forgot-password':    [5,  15 * 60 * 1000], // 5 / 15 min
  '/api/auth/request-login-code':  [5,  15 * 60 * 1000], // 5 / 15 min
  '/api/auth/verify-login-code':   [10, 15 * 60 * 1000], // 10 / 15 min
  '/api/auth/forgot-password':     [5,  15 * 60 * 1000], // 5 / 15 min
  '/api/contact':                  [5,  60 * 60 * 1000], // 5 / hour — spam prevention
  '/api/booking':                  [5,  60 * 60 * 1000], // 5 / hour
  // Account recovery / setup — token- or code-guessing surfaces.
  '/api/auth/reset-password':      [10, 15 * 60 * 1000],
  '/api/auth/request-unlock':      [5,  15 * 60 * 1000],
  '/api/auth/unlock-account':      [10, 15 * 60 * 1000],
  '/api/auth/complete-setup':      [10, 15 * 60 * 1000],
  '/api/verify-2fa':               [10, 15 * 60 * 1000],
  '/api/resend-2fa':               [5,  15 * 60 * 1000],
  // Payload's built-in equivalents (same tokens, different door).
  '/api/users/reset-password':     [10, 15 * 60 * 1000],
  '/api/users/unlock':             [5,  15 * 60 * 1000],
  // Passkey sign-in. Options are fetched once per attempt, so a little roomier.
  '/api/auth/passkey/authenticate-options': [30, 15 * 60 * 1000],
  '/api/auth/passkey/verify-authenticate':  [20, 15 * 60 * 1000],
  // OAuth for /api/mcp. Claude calls these from Anthropic's shared egress range, so the
  // per-IP budget is shared by every connected staff member — keep it roomy.
  '/api/oauth/register':           [30, 15 * 60 * 1000],
  '/api/oauth/token':              [120, 15 * 60 * 1000],
}

// Server actions POST to the page URL with a `next-action` header, so path rules
// above never see them. These pages host credential/code checks as actions:
// /login → loginAction (password), /c/[slug] → verifyTimelineAccess (access code).
// /u/* → the dashboard, where every tab's mutations are server actions, including
// unlockVault / verifyCurrentPassword (each failure is a password check). Keyed by
// IP + exact path with a generous burst, so normal dashboard use never trips it but
// scripted password guessing against the vault is capped (Payload's own login
// lockout still applies on top).
const SERVER_ACTION_RATE_LIMITS: {
  key: string
  match: (path: string) => boolean
  rule: [number, number]
  /** Bucket by IP + exact path (rule), plus an IP-wide cap across matching paths (aggregate). */
  perPath?: boolean
  aggregate?: [number, number]
}[] = [
  { key: 'action:/login', match: (p) => p === '/login', rule: [10, 15 * 60 * 1000] },
  { key: 'action:/c', match: (p) => p.startsWith('/c/'), rule: [10, 15 * 60 * 1000] },
  { key: 'action:/u', match: (p) => p.startsWith('/u/'), rule: [120, 60 * 1000], perPath: true, aggregate: [600, 60 * 1000] },
]

function getClientIp(request: NextRequest): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  )
}

function rateLimitedResponse(retryAfter: number): NextResponse {
  return new NextResponse(
    JSON.stringify({ errors: [{ message: 'Too many requests. Please try again later.' }] }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfter),
      },
    },
  )
}

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const url = pathname + request.nextUrl.search

  // Case-variant URLs (e.g. /get-found/AEO) 308 to the lowercase canonical. Lives here, not in
  // next.config redirects(), whose case-insensitive matching would loop on the canonical itself.
  const lowerPath = pathname.toLowerCase()
  if (lowerPath === '/get-found/aeo' && pathname !== lowerPath) {
    const target = request.nextUrl.clone()
    target.pathname = lowerPath
    return NextResponse.redirect(target, 308)
  }

  // Retired pages with no topical successor: honest 410 (see redirect-map.mjs —
  // next.config redirects() cannot emit 410, so these live here).
  if (GONE_PATHS.includes(pathname)) {
    return new NextResponse('Gone', { status: 410 })
  }

  // SECURITY: Block requests containing exploit patterns (see
  // src/lib/security/exploit-patterns.ts — command patterns require shell
  // semantics so dev-topic content slugs like "bash-scripting" don't 403)
  const exploitPattern = findExploitPattern(url)
  if (exploitPattern) {
    const clientIp = getClientIp(request)
    console.error(`[SECURITY] Blocked malicious request from ${clientIp}: ${url} (${exploitPattern})`)
    return new NextResponse('Forbidden', { status: 403 })
  }

  // SECURITY: Additional check for suspicious User-Agent strings
  const userAgent = request.headers.get('user-agent') || ''
  if (/bot|crawler|spider|scraper/i.test(userAgent) &&
      !/(googlebot|bingbot|duckduckbot)/i.test(userAgent)) {
    console.warn(`[SECURITY] Suspicious user-agent: ${userAgent}`)
  }

  // SECURITY: Block /api/access for unauthenticated users.
  // This endpoint exposes the full permission map for every collection.
  if (pathname === '/api/access') {
    const token = request.cookies.get('payload-token')?.value
    if (!token) {
      return new NextResponse(
        JSON.stringify({ errors: [{ message: 'You are not allowed to perform this action.' }] }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      )
    }
  }

  // SECURITY: Rate limiting on sensitive endpoints
  const ruleKey = Object.keys(RATE_LIMIT_RULES).find((k) => pathname === k || pathname.startsWith(k + '/'))
  if (ruleKey) {
    const [limit, windowMs] = RATE_LIMIT_RULES[ruleKey]
    const ip = getClientIp(request)
    const { allowed, retryAfter } = checkRateLimit(`${ruleKey}:${ip}`, limit, windowMs)
    if (!allowed) {
      console.warn(`[SECURITY] Rate limit hit for ${ruleKey} from ${ip}`)
      return rateLimitedResponse(retryAfter)
    }
  }

  if (request.method === 'POST' && request.headers.has('next-action')) {
    const actionRule = SERVER_ACTION_RATE_LIMITS.find((r) => r.match(pathname))
    if (actionRule) {
      const [limit, windowMs] = actionRule.rule
      const ip = getClientIp(request)
      const bucket = actionRule.perPath ? `${actionRule.key}:${ip}:${pathname}` : `${actionRule.key}:${ip}`
      let { allowed, retryAfter } = checkRateLimit(bucket, limit, windowMs)
      if (allowed && actionRule.aggregate) {
        ;({ allowed, retryAfter } = checkRateLimit(`${actionRule.key}:${ip}:*`, ...actionRule.aggregate))
      }
      if (!allowed) {
        console.warn(`[SECURITY] Rate limit hit for ${actionRule.key} from ${ip}`)
        return rateLimitedResponse(retryAfter)
      }
    }
  }

  // SONAR lives at orcaclub.pro/sonar since the Phase-2 cutover. The old
  // subdomain (sonar.orcaclub.pro) and internal /s mount 301 to it via
  // next.config.mjs redirects() — no host-based routing left here.

  // Smart redirect: returning visitors with an active session go straight to their dashboard
  if (pathname === '/') {
    const payloadToken = request.cookies.get('payload-token')?.value
    const sessionCookie = request.cookies.get('orcaclub-session')?.value

    if (payloadToken && sessionCookie) {
      try {
        const session = JSON.parse(sessionCookie) as { username?: string; role?: string }
        if (session.username) {
          return NextResponse.redirect(new URL(`/u/${session.username}`, request.url))
        }
      } catch {
        // Malformed cookie — fall through
      }
    }

    // Fallback: JWT is still valid but orcaclub-session expired (edge case after long inactivity).
    // Redirect to /login — the login page calls getCurrentUser() and auto-redirects authenticated users.
    if (payloadToken && !sessionCookie) {
      return NextResponse.redirect(new URL('/login', request.url))
    }
  }

  // Check if accessing a protected dashboard route
  const isProtectedRoute = pathname.startsWith('/u/')

  if (isProtectedRoute) {
    // Check for authentication token
    const token = request.cookies.get('payload-token')?.value

    if (!token) {
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('callbackUrl', pathname + request.nextUrl.search)
      return NextResponse.redirect(loginUrl)
    }

    // Refresh the 2-day session window on each dashboard visit
    const sessionCookie = request.cookies.get('orcaclub-session')?.value
    if (sessionCookie) {
      const response = NextResponse.next()
      response.cookies.set('orcaclub-session', sessionCookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 30, // reset 30-day window on activity — matches JWT expiry
      })
      return response
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    /*
     * Run on all routes except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico
     * - files with extensions (public assets)
     * - admin (Payload CMS admin — Payload handles its own auth)
     *
     * Intentionally includes /api/* so rate limiting and /api/access
     * protection apply to Payload's REST API endpoints.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\..*|admin).*)',
  ],
}
