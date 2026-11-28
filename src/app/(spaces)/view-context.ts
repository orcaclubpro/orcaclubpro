import { cache } from 'react'
import { getPayload } from 'payload'
import config from '@payload-config'
import { experienceFor, type Experience } from './experience'
import { getPreviewClientId } from './preview'
import { accountAccessError, relId } from '@/lib/auth/staffScope'

export type ViewContext = {
  /** What to render: 'client' for real clients AND staff previewing a client. */
  experience: Experience
  /** True when a staff member is in "view as client" mode. */
  previewing: boolean
  /**
   * The client account whose data the client experience may show: the
   * previewed account (only if this staff member may act on it), else the
   * client's own account. null for staff outside preview, for a `user`
   * previewing an account they aren't assigned to, and for a client with no account.
   */
  activeAccountId: string | null
}

type Userish = { id?: string | number; role?: string | null; clientAccount?: unknown } | null | undefined

/** May this staff member preview `accountId`? Admin: any. `user`: only assigned accounts. */
export async function canPreviewAccount(user: Userish, accountId: string): Promise<boolean> {
  if (!user || experienceFor(user.role) !== 'staff') return false
  if (user.role === 'admin') return true
  try {
    const payload = await getPayload({ config })
    const account = await payload.findByID({
      collection: 'client-accounts',
      id: accountId,
      depth: 0,
      select: { assignedTo: true },
      overrideAccess: true,
    })
    return accountAccessError({ id: user.id as string, role: user.role }, account) === null
  } catch {
    return false
  }
}

/**
 * Preview-aware view context for (spaces) routes. cache()d per request, so a
 * layout and page calling it in parallel share one lookup. Use it for route
 * guards and to decide which account a client view may load — never
 * experienceFor(user.role), which is preview-blind.
 */
export const getViewContext = cache(async (user: Userish): Promise<ViewContext> => {
  const previewId = await getPreviewClientId(user)
  if (previewId) {
    const allowed = await canPreviewAccount(user, previewId)
    return { experience: 'client', previewing: true, activeAccountId: allowed ? previewId : null }
  }
  const experience = experienceFor(user?.role)
  return {
    experience,
    previewing: false,
    activeAccountId: experience === 'client' ? relId(user?.clientAccount) : null,
  }
})
