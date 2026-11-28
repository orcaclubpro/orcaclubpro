'use client'

import { useParams } from 'next/navigation'
import { PortalMessage } from './_views/PortalMessage'

// Portal 404 — renders inside the SPACES layout (header, nav, theme) instead of
// dropping the user onto the marketing site's black 404.
export default function PortalNotFound() {
  const params = useParams<{ username?: string }>()
  const username = typeof params?.username === 'string' ? params.username : ''
  return (
    <PortalMessage
      eyebrow="Not found"
      title="We couldn't find that page"
      body="It may have moved, or you may not have access to it."
      homeHref={username ? `/u/${username}` : '/login'}
    />
  )
}
