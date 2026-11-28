'use client'

import { useEffect } from 'react'
import { useParams } from 'next/navigation'
import { PortalMessage } from './_views/PortalMessage'

// Portal error boundary — a failed tab render shows a themed message with retry
// instead of the default Next.js error screen. Details stay in the console/logs.
export default function PortalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const params = useParams<{ username?: string }>()
  const username = typeof params?.username === 'string' ? params.username : ''

  useEffect(() => {
    console.error('[spaces] render error', error.digest ?? '', error)
  }, [error])

  return (
    <PortalMessage
      eyebrow="Something went wrong"
      title="This page didn't load"
      body={
        error.digest
          ? `Try again in a moment. If it keeps happening, send us this reference: ${error.digest}`
          : 'Try again in a moment. If it keeps happening, let us know.'
      }
      homeHref={username ? `/u/${username}` : '/login'}
    >
      <button
        type="button"
        onClick={() => reset()}
        className="inline-flex items-center px-4 py-2 rounded-lg text-sm font-semibold bg-[var(--space-accent)] text-[var(--space-bg-base)] hover:opacity-90 transition-opacity"
      >
        Try again
      </button>
    </PortalMessage>
  )
}
