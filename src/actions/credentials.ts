'use server'

import { getCurrentUser } from '@/actions/auth'
import { getPayload } from 'payload'
import config from '@payload-config'
import { baseEmailTemplate } from '@/lib/email/templates/base'
import { cookies } from 'next/headers'
import type { Payload } from 'payload'
import {
  signVaultSession,
  VAULT_COOKIE,
  VAULT_MAX_AGE,
  verifyVaultSession,
} from '@/lib/vault/session'
import { accountAccessError, isAssignedTo, relId } from '@/lib/auth/staffScope'

const VAULT_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: VAULT_MAX_AGE,
}

/** Verify the currently-authenticated user's account password.
 *  On success, sends a security notification email to the account (awaited,
 *  non-fatal — a floating promise is dropped when the serverless function
 *  freezes after the action returns). */
export async function verifyCurrentPassword(password: string): Promise<{ success: boolean; error?: string }> {
  try {
    const user = await getCurrentUser()
    if (!user?.email) return { success: false, error: 'Not authenticated' }

    const payload = await getPayload({ config })
    await payload.login({ collection: 'users', data: { email: user.email, password } })

    // Security notification email — awaited, never fails the unlock.
    {
      try {
        const now = new Date()
        const formatted = now.toLocaleString('en-US', {
          timeZone: 'America/New_York',
          weekday: 'short',
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          timeZoneName: 'short',
        })

        const html = baseEmailTemplate({
          content: `
            <tr>
              <td style="padding:40px 40px 8px 40px;">
                <p class="oc-eyebrow" style="margin:0 0 12px 0;font-size:10px;font-weight:600;letter-spacing:0.2em;text-transform:uppercase;color:#555555;">Security Alert</p>
                <h1 class="oc-heading" style="margin:0 0 16px 0;font-size:22px;font-weight:700;color:#ffffff;line-height:1.25;">Credential Vault Unlocked</h1>
                <p class="oc-body-text" style="margin:0;font-size:14px;color:#aaaaaa;line-height:1.6;">
                  Your ORCACLUB credential vault was just unlocked using your account password.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 40px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%"
                  class="oc-detail-box-lborder"
                  style="background-color:#0d0d0d;border:1px solid #1a1a1a;border-left:3px solid #67e8f9;border-radius:6px;">
                  <tr>
                    <td style="padding:16px 20px;">
                      <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                        <tr>
                          <td style="padding-bottom:8px;">
                            <span class="oc-detail-key" style="font-size:10px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#555555;">Time</span><br>
                            <span class="oc-detail-val" style="font-size:13px;color:#dddddd;font-weight:500;">${formatted}</span>
                          </td>
                        </tr>
                        <tr>
                          <td>
                            <span class="oc-detail-key" style="font-size:10px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#555555;">Account</span><br>
                            <span class="oc-detail-val" style="font-size:13px;color:#dddddd;font-weight:500;">${user.email}</span>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 40px 40px 40px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%"
                  class="oc-warn-box"
                  style="background-color:#1a0a0a;border:1px solid #3a1010;border-left:3px solid #ef4444;border-radius:6px;">
                  <tr>
                    <td style="padding:14px 18px;">
                      <p class="oc-warn-text" style="margin:0;font-size:13px;color:#f87171;line-height:1.5;">
                        If this wasn't you, contact ORCACLUB support immediately — your credentials may be at risk.
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          `,
        })

        await payload.sendEmail({
          to: user.email,
          subject: 'Your Vault was accessed | ORCACLUB',
          html,
          text: `Your ORCACLUB credential vault was unlocked at ${formatted} by account ${user.email}. If this wasn't you, contact support immediately.`,
        })
      } catch (e) {
        console.error('[verifyCurrentPassword] Notification email failed:', e)
      }
    }

    return { success: true }
  } catch {
    return { success: false, error: 'Incorrect password' }
  }
}

/**
 * Verify password and persist a signed vault-session cookie (sliding,
 * VAULT_MAX_AGE of inactivity). Returns `expiresAt` (ms) for the countdown.
 */
export async function unlockVault(
  password: string,
): Promise<{ success: boolean; error?: string; expiresAt?: number }> {
  // Reuse existing verify logic (sends security email, validates via payload.login)
  const result = await verifyCurrentPassword(password)
  if (!result.success) return result

  const user = await getCurrentUser()
  if (!user?.id) return { success: false, error: 'Not authenticated' }

  const unlockedAt = Date.now()
  const cookieStore = await cookies()
  cookieStore.set(VAULT_COOKIE, signVaultSession(user.id, unlockedAt), VAULT_COOKIE_OPTIONS)

  return { success: true, expiresAt: unlockedAt + VAULT_MAX_AGE * 1000 }
}

/** The current user's verified vault session time (ms), or null. Never throws. */
async function readVaultSession(userId: string | number): Promise<number | null> {
  try {
    const cookieStore = await cookies()
    return verifyVaultSession(cookieStore.get(VAULT_COOKIE)?.value, userId)
  } catch {
    return null
  }
}

/**
 * Check whether the current user has an active vault session (signed cookie,
 * same user, within VAULT_MAX_AGE). A valid check slides the window.
 */
export async function checkVaultSession(): Promise<{ unlocked: boolean; expiresAt?: number }> {
  try {
    const user = await getCurrentUser()
    if (!user?.id) return { unlocked: false }
    if ((await readVaultSession(user.id)) === null) return { unlocked: false }

    // Sliding window: each valid check counts as activity and resets the timer.
    const refreshedAt = Date.now()
    const cookieStore = await cookies()
    cookieStore.set(VAULT_COOKIE, signVaultSession(user.id, refreshedAt), VAULT_COOKIE_OPTIONS)

    return { unlocked: true, expiresAt: refreshedAt + VAULT_MAX_AGE * 1000 }
  } catch {
    return { unlocked: false }
  }
}

/** Clear the vault session cookie (manual lock or logout). */
export async function lockVault(): Promise<void> {
  const cookieStore = await cookies()
  cookieStore.delete(VAULT_COOKIE)
}

// ── Authorization ─────────────────────────────────────────────────────────────

type CredUser = { id: string; role?: string | null; clientAccount?: unknown }

/**
 * May `user` act on credentials of `projectId`?
 *  - admin: always
 *  - `user`: assigned to the project, or to the project's client account
 *  - client (only when `allowClient`): the project belongs to their account
 */
async function credentialProjectAccess(
  payload: Payload,
  user: CredUser,
  projectId: string | null,
  { allowClient }: { allowClient: boolean },
  accountCache: Map<string, boolean> = new Map(),
): Promise<boolean> {
  if (!projectId) return false
  if (user.role === 'admin') return true
  const project = await payload
    .findByID({
      collection: 'projects',
      id: projectId,
      depth: 0,
      select: { client: true, assignedTo: true },
      overrideAccess: true,
    })
    .catch(() => null)
  if (!project) return false
  const clientId = relId((project as any).client)
  if (user.role === 'client') {
    return allowClient && !!clientId && clientId === relId(user.clientAccount)
  }
  if (user.role !== 'user') return false
  if (isAssignedTo(user, (project as any).assignedTo)) return true
  if (!clientId) return false
  if (!accountCache.has(clientId)) {
    const account = await payload
      .findByID({
        collection: 'client-accounts',
        id: clientId,
        depth: 0,
        select: { assignedTo: true },
        overrideAccess: true,
      })
      .catch(() => null)
    accountCache.set(clientId, accountAccessError(user, account) === null)
  }
  return accountCache.get(clientId) === true
}

// ── Secrets (after unlock) ────────────────────────────────────────────────────

export interface VaultSecrets {
  id: string
  username: string | null
  password: string | null
  secrets: Array<{ id?: string; key: string; value: string }>
}

/**
 * The vault-only fields (username, password, secrets) of the given credentials.
 * Page loaders send credential metadata only; the credentials tabs call this
 * after unlocking. Requires a valid signed vault session for the current user,
 * and returns only credentials the user may access (admin; staff assigned to
 * the project or its client; the client who owns the project).
 */
export async function getVaultSecrets(
  ids: string[],
): Promise<{ success: boolean; locked?: boolean; secrets?: VaultSecrets[]; error?: string }> {
  try {
    const user = await getCurrentUser()
    if (!user?.id) return { success: false, error: 'Not authenticated' }
    if ((await readVaultSession(user.id)) === null) return { success: false, locked: true, error: 'Vault is locked' }

    const wanted = Array.from(new Set((ids ?? []).map(String).filter(Boolean))).slice(0, 500)
    if (wanted.length === 0) return { success: true, secrets: [] }

    const payload = await getPayload({ config })
    const { docs } = await payload.find({
      collection: 'credentials',
      where: { id: { in: wanted } },
      depth: 0,
      limit: wanted.length,
      pagination: false,
      select: { project: true, username: true, password: true, secrets: true },
      overrideAccess: true,
    })

    const accountCache = new Map<string, boolean>()
    const projectCache = new Map<string, boolean>()
    const out: VaultSecrets[] = []
    for (const doc of docs as any[]) {
      const projectId = relId(doc.project)
      if (!projectId) continue
      if (!projectCache.has(projectId)) {
        projectCache.set(
          projectId,
          await credentialProjectAccess(payload, user as CredUser, projectId, { allowClient: true }, accountCache),
        )
      }
      if (!projectCache.get(projectId)) continue
      out.push({
        id: String(doc.id),
        username: doc.username ?? null,
        password: doc.password ?? null,
        secrets: Array.isArray(doc.secrets)
          ? doc.secrets.map((x: any) => ({ id: x.id, key: x.key ?? '', value: x.value ?? '' }))
          : [],
      })
    }
    return { success: true, secrets: out }
  } catch (error) {
    console.error('[getVaultSecrets]', error)
    return { success: false, error: 'Failed to load credentials' }
  }
}

interface SecretInput {
  key: string
  value: string
}

interface CredentialInput {
  projectId: string
  title: string
  website?: string
  username?: string
  password?: string
  secrets?: SecretInput[]
}

export async function createCredential(data: CredentialInput) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Access denied' }

    const payload = await getPayload({ config })

    // Admin, or staff assigned to the project (or its client account).
    if (!(await credentialProjectAccess(payload, user as CredUser, data.projectId, { allowClient: false }))) {
      return { success: false, error: 'Access denied' }
    }

    const credential = await payload.create({
      collection: 'credentials',
      data: {
        title: data.title,
        project: data.projectId,
        website: data.website || undefined,
        username: data.username || undefined,
        password: data.password || undefined,
        secrets: data.secrets || [],
      },
    })

    return { success: true, credential: { id: String(credential.id), title: credential.title } }
  } catch (error) {
    console.error('[createCredential]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to create credential',
    }
  }
}

export async function updateCredential(id: string, data: Partial<CredentialInput>) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }

    const payload = await getPayload({ config })

    // SECURITY: verify the caller may act on the credential's project before
    // editing — otherwise any signed-in user could overwrite any project's
    // credentials by enumerating ids (cross-tenant IDOR).
    const existing = await payload
      .findByID({ collection: 'credentials', id, depth: 0, select: { project: true }, overrideAccess: true })
      .catch(() => null)
    const authorized = await credentialProjectAccess(payload, user as CredUser, relId(existing?.project), {
      allowClient: true,
    })
    if (!authorized) {
      return { success: false, error: 'Access denied' }
    }

    const updateData: Record<string, unknown> = {}
    if (data.title !== undefined) updateData.title = data.title
    if (data.website !== undefined) updateData.website = data.website
    if (data.username !== undefined) updateData.username = data.username
    if (data.password !== undefined) updateData.password = data.password
    if (data.secrets !== undefined) updateData.secrets = data.secrets

    const credential = await payload.update({
      collection: 'credentials',
      id,
      data: updateData as any,
    })

    return { success: true, credential: { id: String(credential.id), title: credential.title } }
  } catch (error) {
    console.error('[updateCredential]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to update credential',
    }
  }
}

export async function deleteCredential(id: string) {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: 'Unauthorized' }
    if (user.role === 'client') return { success: false, error: 'Access denied' }

    const payload = await getPayload({ config })

    // Admin, or staff assigned to the credential's project (or its client account).
    const existing = await payload
      .findByID({ collection: 'credentials', id, depth: 0, select: { project: true }, overrideAccess: true })
      .catch(() => null)
    if (!existing) return { success: false, error: 'Credential not found' }
    if (!(await credentialProjectAccess(payload, user as CredUser, relId(existing.project), { allowClient: false }))) {
      return { success: false, error: 'Access denied' }
    }

    await payload.delete({
      collection: 'credentials',
      id,
    })

    return { success: true }
  } catch (error) {
    console.error('[deleteCredential]', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to delete credential',
    }
  }
}
