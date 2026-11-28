import { permanentRedirect } from 'next/navigation'
import type { Metadata } from 'next'

// Legacy timeline URL. /c/[slug] is the one gated URL — this path used to render
// the timeline without checking its access code.
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default async function LegacyTimelineRedirect({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  permanentRedirect(`/c/${encodeURIComponent(slug)}`)
}
