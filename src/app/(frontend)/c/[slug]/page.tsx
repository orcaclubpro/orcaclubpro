import { notFound } from 'next/navigation'
import { cookies, headers } from 'next/headers'
import { getPayload } from 'payload'
import config from '@payload-config'
import type { Metadata } from 'next'
import type { Timeline } from '@/types/payload-types'
import TimelineRenderer from '@/components/sections/TimelineRenderer'
import TimelineAccessGate from '@/components/sections/timelines/TimelineAccessGate'
import { resolveTimelineForViewer } from '@/lib/timeline-access'

// The one public URL for a timeline. /timelines/[slug] and
// /orcaclub/projects/[slug] permanently redirect here.

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: 'timelines',
    where: { slug: { equals: slug } },
    limit: 1,
    overrideAccess: true,
    select: { title: true, titleEmphasis: true },
  })
  const timeline = docs[0]
  if (!timeline) return { robots: { index: false, follow: false } }
  const fullTitle = [timeline.title, timeline.titleEmphasis].filter(Boolean).join(' ')
  return {
    title: `${fullTitle} — ORCACLUB`,
    robots: { index: false, follow: false },
  }
}

export default async function TimelineClientPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const result = await resolveTimelineForViewer(slug, {
    cookies: await cookies(),
    headers: await headers(),
  })

  if (result.status === 'not-found') return notFound()

  if (result.status === 'locked') {
    return (
      <TimelineAccessGate
        slug={slug}
        eyebrow={result.timeline.eyebrow}
        title={result.timeline.title}
      />
    )
  }

  return <TimelineRenderer timeline={result.timeline as Timeline} />
}
