'use client'

import { useEffect, useMemo, useState } from 'react'
import { getVaultSecrets, type VaultSecrets } from '@/actions/credentials'

type WithId = { id: string }

/**
 * Page loaders send credential metadata only (title, website, project). Once
 * the vault is unlocked this fetches the vault fields (username, password,
 * secrets) through `getVaultSecrets`, which re-checks the signed vault session
 * and the viewer's access server-side. Locking clears them from memory.
 *
 * Refetches whenever the credential list changes (router.refresh after an edit
 * hands down a new array), so edited values show up.
 */
export function useVaultSecrets<T extends WithId>(
  credentials: T[],
  unlocked: boolean | null,
  onLocked?: () => void,
) {
  const [byId, setById] = useState<Record<string, VaultSecrets>>({})
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!unlocked) {
      setById({})
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    getVaultSecrets(credentials.map((c) => c.id))
      .then((r) => {
        if (cancelled) return
        if (r.locked) {
          setById({})
          onLocked?.()
          return
        }
        if (r.success) setById(Object.fromEntries((r.secrets ?? []).map((s) => [s.id, s])))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // onLocked is a callback prop; re-running on its identity would refetch every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlocked, credentials])

  const merged = useMemo(
    () =>
      credentials.map((c) => {
        const v = unlocked ? byId[c.id] : undefined
        return {
          ...c,
          username: v?.username ?? null,
          password: v?.password ?? null,
          secrets: v?.secrets ?? [],
        }
      }),
    [credentials, byId, unlocked],
  )

  return { credentials: merged, loading }
}
