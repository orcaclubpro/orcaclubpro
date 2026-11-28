/**
 * Signed vault-session cookie.
 *
 * The cookie used to be plain JSON (`{userId, unlockedAt}`), so anyone signed in
 * could write their own and skip the password step. Now its value is
 * `<userId>.<lastActiveMs>.<hmac>` with
 * `hmac = HMAC-SHA256(PAYLOAD_SECRET, "vault:<userId>.<lastActiveMs>")` (hex),
 * verified in constant time. A valid cookie only says "this user re-entered
 * their password within VAULT_MAX_AGE"; every secret read still checks the
 * user's authorization for the credential.
 *
 * Pure (no Next imports) so it can be unit-tested; the server actions in
 * src/actions/credentials.ts own the cookie I/O.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export const VAULT_COOKIE = 'orcaclub-vault-session'
/** Seconds of inactivity before the vault re-locks (sliding). */
export const VAULT_MAX_AGE = 60 * 60

function vaultSecret(secret?: string): string {
  const s = secret ?? process.env.PAYLOAD_SECRET
  if (!s) throw new Error('PAYLOAD_SECRET is not set — cannot sign vault sessions')
  return s
}

function mac(userId: string, at: number, secret?: string): string {
  return createHmac('sha256', vaultSecret(secret)).update(`vault:${userId}.${at}`).digest('hex')
}

/** Cookie value for a vault session last active at `at` (ms). */
export function signVaultSession(userId: string | number, at: number, secret?: string): string {
  const id = String(userId)
  return `${id}.${at}.${mac(id, at, secret)}`
}

/**
 * Verify a cookie value for `userId`. Returns the last-active time (ms) when the
 * signature is valid, belongs to this user, and is within VAULT_MAX_AGE of `now`
 * (and not from the future); null otherwise.
 */
export function verifyVaultSession(
  raw: string | null | undefined,
  userId: string | number,
  now: number = Date.now(),
  secret?: string,
): number | null {
  if (!raw || raw.length > 256) return null
  const parts = raw.split('.')
  if (parts.length !== 3) return null
  const [id, atStr, sig] = parts
  if (id !== String(userId)) return null
  if (!/^\d{1,16}$/.test(atStr) || !/^[0-9a-f]{64}$/.test(sig)) return null
  const at = Number(atStr)
  const expected = Buffer.from(mac(id, at, secret), 'hex')
  const given = Buffer.from(sig, 'hex')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  if (at > now + 60_000) return null // clock skew allowance only
  if (now - at > VAULT_MAX_AGE * 1000) return null
  return at
}
