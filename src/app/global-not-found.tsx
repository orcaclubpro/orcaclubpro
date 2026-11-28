import type { Metadata } from 'next'
import { SiteDocument } from '@/components/layout/site-document'
import { NotFoundContent } from '@/components/layout/not-found-content'

// Unmatched URLs. There is no app/layout.tsx (each route group is its own root
// layout, see site-document.tsx), so the root 404 renders its own document.
// Enabled by experimental.globalNotFound in next.config.mjs.
export const metadata: Metadata = {
  title: '404 — Page Not Found | ORCACLUB',
  description: "The page you're looking for doesn't exist or has been moved.",
  robots: { index: false, follow: true },
}

export default function GlobalNotFound() {
  return (
    <SiteDocument>
      <NotFoundContent />
    </SiteDocument>
  )
}
