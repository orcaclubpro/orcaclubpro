import { cache } from 'react'
import { getPayload } from 'payload'
import config from '@payload-config'
import type { ClientAccount } from '@/types/payload-types'
import { getViewContext } from '@/app/(spaces)/view-context'
import { accountAccessError } from '@/lib/auth/staffScope'

// Layout, page, and generateMetadata all need this document in the same
// request — cache() collapses their three findByID calls into one.
// Returns null on missing/invalid id; callers decide notFound() vs fallback.
export const getClientAccountDetail = cache(
  async (clientId: string): Promise<ClientAccount | null> => {
    try {
      const payload = await getPayload({ config })
      return await payload.findByID({
        collection: 'client-accounts',
        id: clientId,
        depth: 2,
      })
    } catch {
      return null
    }
  },
)

export type ClientDetailAccess =
  | { decision: 'allow'; account: ClientAccount }
  | { decision: 'not-staff' | 'not-found' | 'denied'; account: null }

/**
 * THE gate for client-detail routes (layout, page, package detail, metadata).
 * A layout's gate doesn't protect its pages — they render in parallel — so each
 * calls this; cache() makes it one lookup per request.
 *  - not-staff: real clients and staff in "view as client" leave staff routes
 *  - denied:    a `user` not in the account's `assignedTo` (admin always passes)
 */
export const resolveClientDetailAccess = cache(
  async (
    user: { id: string; role?: string | null; clientAccount?: unknown },
    clientId: string,
  ): Promise<ClientDetailAccess> => {
    if ((await getViewContext(user)).experience !== 'staff') return { decision: 'not-staff', account: null }
    const account = await getClientAccountDetail(clientId)
    if (!account) return { decision: 'not-found', account: null }
    if (accountAccessError(user, account)) return { decision: 'denied', account: null }
    return { decision: 'allow', account }
  },
)
