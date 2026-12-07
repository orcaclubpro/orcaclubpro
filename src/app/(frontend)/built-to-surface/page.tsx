import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import ScrollReveal from '@/components/layout/scroll-reveal'
import { PageShell } from '@/components/marketing/PageShell'
import { Section } from '@/components/marketing/Section'
import { SectionHeader } from '@/components/marketing/SectionHeader'
import { CtaSection } from '@/components/marketing/CtaSection'
import { cinzelDecorative as gothic } from '@/fonts'
import { BRAND_NAME } from '@/lib/brand'
import { JsonLd } from '@/lib/seo/json-ld'
import { breadcrumbSchema } from '@/lib/seo/schema'
import { buildMetadata } from '@/lib/seo/meta'
import { BASE_URL, ORG_ID } from '@/lib/seo/site'

const PATH = '/built-to-surface'
const TAGLINE = 'Built to Surface'
const ESTABLISHED = 'Est. 2025'
const DESCRIPTION =
  'Built to Surface is the idea ORCACLUB runs on: build things that get found and get used. What the line means, and how websites, search visibility, and operations work together under it.'

export const metadata = buildMetadata({
  title: `${TAGLINE} | The ${BRAND_NAME} Brand Story`,
  description: DESCRIPTION,
  path: PATH,
})

/** The two halves of the tagline: found, then used. */
const meanings = [
  {
    label: 'Found',
    title: 'It shows up where people look',
    description:
      'A site nobody can find is a brochure in a drawer. We build for the places people actually search: Google, maps, and the AI assistants that now answer questions directly. Structure, speed, and clear answers are part of the build, not a coat of paint afterward.',
  },
  {
    label: 'Used',
    title: 'It earns its place in the day',
    description:
      'Launch is the start. The work counts when customers act on it and your team reaches for it without being told to: a page that gets the inquiry, a CMS people enjoy editing, a workflow that quietly runs.',
  },
]

/** The three practices, each linking to its hub. */
const practices = [
  {
    step: '01',
    name: 'Websites',
    title: 'Build the thing worth finding',
    description:
      'Custom sites and commerce builds on a modern stack, designed and developed by the same person. Fast, editable, and yours to keep.',
    href: '/websites',
    linkLabel: 'Explore websites',
  },
  {
    step: '02',
    name: 'Get Found',
    title: 'Bring it to the surface',
    description:
      'Technical SEO, content, ads, local visibility, and AI search run as one system, so the right people reach what was built.',
    href: '/get-found',
    linkLabel: 'Explore get found',
  },
  {
    step: '03',
    name: 'Operations',
    title: 'Keep it working underneath',
    description:
      'The intake, handoffs, follow-ups, and reporting behind the business get mapped, connected, and automated where it helps.',
    href: '/operations',
    linkLabel: 'Explore operations',
  },
]

export default function BuiltToSurfacePage() {
  const jsonLd: object[] = [
    {
      '@type': 'AboutPage',
      '@id': `${BASE_URL}${PATH}#webpage`,
      url: `${BASE_URL}${PATH}`,
      name: `${TAGLINE} | ${BRAND_NAME}`,
      description: DESCRIPTION,
      about: { '@id': ORG_ID },
    },
    breadcrumbSchema([
      { name: 'Home', path: '/' },
      { name: TAGLINE, path: PATH },
    ]),
  ]

  return (
    <PageShell>
      <JsonLd data={jsonLd} />

      {/* Hero */}
      <Section spacing="hero" borderTop={false}>
        <div className="text-center">
          <ScrollReveal>
            <p className={`${gothic.className} text-2xl md:text-3xl text-white mb-4`}>
              {BRAND_NAME}
            </p>
            <p className="text-xs tracking-[0.35em] uppercase text-intelligence-cyan mb-10 font-light">
              {ESTABLISHED}
            </p>
            <h1 className="text-5xl sm:text-6xl md:text-8xl font-extralight tracking-tight text-white mb-8">
              Built to <span className="gradient-text font-light">Surface</span>
            </h1>
            <p className="text-xl md:text-2xl text-gray-400 max-w-3xl mx-auto leading-relaxed font-light mb-12">
              Good work that stays hidden does nothing for anyone. We build things that get found
              and get used, then keep them running.
            </p>
            <div className="flex flex-col sm:flex-row gap-6 justify-center items-center">
              <Link
                href="/contact"
                className="inline-flex items-center gap-3 sm:gap-4 px-8 sm:px-10 py-5 bg-gradient-to-r from-blue-600/20 to-cyan-500/20 border border-cyan-400/30 rounded-full text-lg font-light text-cyan-400 hover:from-blue-600/30 hover:to-cyan-500/30 transition-all duration-500"
              >
                Start a conversation <ArrowRight size={20} />
              </Link>
              <Link
                href="#how-it-works"
                className="inline-flex items-center gap-2 text-lg font-light text-gray-300 hover:text-white transition-colors"
              >
                See how it works <ArrowRight size={16} className="opacity-50" />
              </Link>
            </div>
          </ScrollReveal>
        </div>
      </Section>

      {/* What the tagline means */}
      <Section id="meaning">
        <SectionHeader
          eyebrow="The line"
          title={
            <>
              What &ldquo;Built to Surface&rdquo;{' '}
              <span className="gradient-text font-light">Means</span>
            </>
          }
          sub="An orca does its work in deep water and comes up on purpose. That is the standard we hold our own work to."
        />
        <div className="grid md:grid-cols-2 gap-6">
          {meanings.map((item, index) => (
            <ScrollReveal key={item.label} delay={index * 75}>
              <div className="p-8 rounded-2xl bg-black/40 border border-white/10 backdrop-blur-xl h-full">
                <p className="text-xs tracking-[0.35em] uppercase text-intelligence-cyan mb-4 font-light">
                  {item.label}
                </p>
                <h3 className="text-2xl font-light text-white mb-3">{item.title}</h3>
                <p className="text-gray-400 font-light leading-relaxed">{item.description}</p>
              </div>
            </ScrollReveal>
          ))}
        </div>
        <ScrollReveal>
          <p className="mt-12 text-lg text-gray-400 font-light leading-relaxed max-w-3xl mx-auto text-center">
            Most projects stall on one side or the other: a beautiful build nobody sees, or traffic
            sent to something that does not hold up. Built to Surface means we take responsibility
            for both.
          </p>
        </ScrollReveal>
      </Section>

      {/* How ORCACLUB works */}
      <Section id="how-it-works">
        <SectionHeader
          eyebrow="The work"
          title={
            <>
              How {BRAND_NAME} <span className="gradient-text font-light">Works</span>
            </>
          }
          sub="Three practices, one operator. Each stands on its own, and they are strongest together."
        />
        <div className="grid md:grid-cols-3 gap-6">
          {practices.map((practice, index) => (
            <ScrollReveal key={practice.href} delay={index * 75}>
              <Link
                href={practice.href}
                className="group flex flex-col p-8 rounded-2xl bg-black/40 border border-white/10 backdrop-blur-xl hover:border-cyan-400/30 transition-all duration-300 h-full"
              >
                <p className="font-mono text-xs text-white/30 mb-6">{practice.step}</p>
                <p className="text-xs tracking-[0.35em] uppercase text-intelligence-cyan mb-3 font-light">
                  {practice.name}
                </p>
                <h3 className="text-xl font-medium text-white mb-3">{practice.title}</h3>
                <p className="text-gray-400 font-light leading-relaxed mb-6">
                  {practice.description}
                </p>
                <span className="mt-auto inline-flex items-center gap-2 text-sm font-light text-gray-300 group-hover:text-white transition-colors">
                  {practice.linkLabel}
                  <ArrowRight
                    size={16}
                    className="text-white/20 group-hover:text-white/50 group-hover:translate-x-0.5 transition-all duration-200"
                  />
                </span>
              </Link>
            </ScrollReveal>
          ))}
        </div>
      </Section>

      {/* Est. 2025 */}
      <Section width="prose">
        <SectionHeader
          align="left"
          eyebrow={ESTABLISHED}
          title={
            <>
              Young on Purpose, <span className="gradient-text font-light">Senior Where It Counts</span>
            </>
          }
        />
        <ScrollReveal>
          <div className="space-y-6 text-lg text-gray-400 font-light leading-relaxed">
            <p>
              {BRAND_NAME} was established in 2025 as a studio without the agency layers. You talk
              to the person doing the work, you get a fixed quote after a real scoping conversation,
              and you own everything that gets built.
            </p>
            <p>
              No invented numbers, no borrowed logos. The work is meant to speak for itself, which
              is the whole point of building it to surface.{' '}
              <Link
                href="/about"
                className="text-gray-300 underline underline-offset-4 decoration-white/20 hover:text-white transition-colors"
              >
                More about the studio
              </Link>
              .
            </p>
          </div>
        </ScrollReveal>
      </Section>

      <CtaSection
        heading={
          <>
            Ready to <span className="gradient-text font-light">Surface</span>?
          </>
        }
        sub="Tell us what you are building or what is not getting seen. You will get a straight answer about where to start."
        primary={{ label: 'Start a conversation', href: '/contact' }}
        secondary={{ label: 'See pricing', href: '/pricing' }}
        note={`${BRAND_NAME} · ${TAGLINE} · ${ESTABLISHED}`}
      />
    </PageShell>
  )
}
