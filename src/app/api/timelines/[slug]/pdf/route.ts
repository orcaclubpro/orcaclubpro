import { NextRequest, NextResponse } from 'next/server'
import type { Timeline } from '@/types/payload-types'
import { generateTimelinePDF } from '@/lib/generate-timeline-pdf'
import { resolveTimelineForViewer } from '@/lib/timeline-access'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params

  // Same gate as /c/[slug]: no code, a valid code cookie, or a staff session.
  const result = await resolveTimelineForViewer(slug, { cookies: req.cookies, headers: req.headers })

  if (result.status === 'not-found') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  if (result.status === 'locked') {
    return NextResponse.json({ error: 'Access code required' }, { status: 403 })
  }

  const timeline = result.timeline as Timeline

  try {
    const pdf = await generateTimelinePDF(timeline)
    const filename = `timeline-${slug}.pdf`

    return new NextResponse(pdf as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(pdf.length),
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (err) {
    console.error('[timeline-pdf] generation failed:', err)
    return NextResponse.json({ error: 'PDF generation failed' }, { status: 500 })
  }
}
