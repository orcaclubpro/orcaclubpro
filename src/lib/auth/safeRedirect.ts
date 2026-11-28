/**
 * Post-login redirect guard. A `callbackUrl` from the query string is user
 * input: `//evil.com`, `/\evil.com` and `https://evil.com` all leave the site
 * if handed to `redirect()` / `router.push()`. Only same-origin paths pass.
 */
const BASE = 'https://orcaclub.invalid'

export function safeCallbackUrl(cb: string | null | undefined, fallback: string): string {
  if (typeof cb !== 'string' || cb.length === 0 || cb.length > 2048) return fallback
  if (!cb.startsWith('/')) return fallback
  // Protocol-relative and backslash variants (browsers treat `\` as `/`).
  if (cb.startsWith('//') || cb.startsWith('/\\')) return fallback
  // Control characters / whitespace get stripped by URL parsers and can smuggle `//`.
  if (/[\u0000-\u001F\u007F\s]/.test(cb)) return fallback
  try {
    const url = new URL(cb, BASE)
    if (url.origin !== BASE) return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}
