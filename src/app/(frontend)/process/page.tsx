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

const PATH = '/process'
const TITLE = 'How We Work'
const DESCRIPTION =
  'How ORCACLUB runs a project: a real scoping conversation and a fixed quote, built by the person you talk to, checked against the scope, and shipped only when you approve it.'

export const metadata = buildMetadata({
  title: `${TITLE} | ${BRAND_NAME}`,
  description: DESCRIPTION,
  path: PATH,
})

/** The four steps every project goes through, in order. */
const steps = [
  {
    step: '01',
    name: 'Scope',
    title: 'Agree on the work first',
    description:
      'It starts with a real conversation about what you need. Then you get a written scope and a fixed quote before any work starts.',
  },
  {
    step: '02',
    name: 'Build',
    title: 'Built by the person you talk to',
    description:
      'The person you scoped it with is the person who builds it. The work is checkpointed as it goes, so nothing drifts out of sight.',
  },
  {
    step: '03',
    name: 'QA',
    title: 'Checked before you see it',
    description:
      'It is checked in a running site against the agreed scope before you see it.',
  },
  {
    step: '04',
    name: 'Ship',
    title: 'Live when you say so',
    description:
      'It goes live only after you approve that exact version. What was built is yours to own.',
  },
]

/** Plain promises already made elsewhere on the site. */
const promises = [
  {
    title: 'A fixed quote',
    description: 'You get a fixed quote after a real scoping conversation.',
  },
  {
    title: 'One person, start to finish',
    description: 'You talk to the person doing the work.',
  },
  {
    title: 'You own it',
    description: 'You own everything that gets built.',
  },
]

export default function ProcessPage() {
  const jsonLd: object[] = [
    {
      '@type': 'WebPage',
      '@id': `${BASE_URL}${PATH}#webpage`,
      url: `${BASE_URL}${PATH}`,
      name: `${TITLE} | ${BRAND_NAME}`,
      description: DESCRIPTION,
      about: { '@id': ORG_ID },
    },
    breadcrumbSchema([
      { name: 'Home', path: '/' },
      { name: TITLE, path: PATH },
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
              The process
            </p>
            <h1 className="text-5xl sm:text-6xl md:text-8xl font-extralight tracking-tight text-white mb-8">
              How We <span className="gradient-text font-light">Work</span>
            </h1>
            <p className="text-xl md:text-2xl text-gray-400 max-w-3xl mx-auto leading-relaxed font-light mb-12">
              Four steps, the same every time: scope it, build it, check it, ship it when you say so.
            </p>
            <div className="flex flex-col sm:flex-row gap-6 justify-center items-center">
              <Link
                href="/contact"
                className="inline-flex items-center gap-3 sm:gap-4 px-8 sm:px-10 py-5 bg-gradient-to-r from-blue-600/20 to-cyan-500/20 border border-cyan-400/30 rounded-full text-lg font-light text-cyan-400 hover:from-blue-600/30 hover:to-cyan-500/30 transition-all duration-500"
              >
                Start a conversation <ArrowRight size={20} />
              </Link>
              <Link
                href="#steps"
                className="inline-flex items-center gap-2 text-lg font-light text-gray-300 hover:text-white transition-colors"
              >
                See the steps <ArrowRight size={16} className="opacity-50" />
              </Link>
            </div>
          </ScrollReveal>
        </div>
      </Section>

      {/* The four steps */}
      <Section id="steps">
        <SectionHeader
          eyebrow="The steps"
          title={
            <>
              From Scope to <span className="gradient-text font-light">Ship</span>
            </>
          }
          sub="Every project runs through the same four steps, in the same order."
        />
        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          {steps.map((item, index) => (
            <ScrollReveal key={item.step} delay={index * 75}>
              <div className="flex flex-col p-8 rounded-2xl bg-black/40 border border-white/10 backdrop-blur-xl h-full">
                <p className="font-mono text-xs text-white/30 mb-6">{item.step}</p>
                <p className="text-xs tracking-[0.35em] uppercase text-intelligence-cyan mb-3 font-light">
                  {item.name}
                </p>
                <h3 className="text-xl font-medium text-white mb-3">{item.title}</h3>
                <p className="text-gray-400 font-light leading-relaxed">{item.description}</p>
              </div>
            </ScrollReveal>
          ))}
        </div>
      </Section>

      {/* What you can count on */}
      <Section>
        <SectionHeader
          eyebrow="The promises"
          title={
            <>
              What You Can <span className="gradient-text font-light">Count On</span>
            </>
          }
          sub="No agency layers. The same three things hold on every project."
        />
        <div className="grid md:grid-cols-3 gap-6">
          {promises.map((item, index) => (
            <ScrollReveal key={item.title} delay={index * 75}>
              <div className="p-8 rounded-2xl bg-black/40 border border-white/10 backdrop-blur-xl h-full">
                <h3 className="text-2xl font-light text-white mb-3">{item.title}</h3>
                <p className="text-gray-400 font-light leading-relaxed">{item.description}</p>
              </div>
            </ScrollReveal>
          ))}
        </div>
      </Section>

      <CtaSection
        heading={
          <>
            Ready to <span className="gradient-text font-light">Start</span>?
          </>
        }
        sub="Tell us what you are building. The first step is a real conversation about scope."
        primary={{ label: 'Start a conversation', href: '/contact' }}
        secondary={{ label: 'See pricing', href: '/pricing' }}
        note={`${BRAND_NAME} · ${TITLE}`}
      />
    </PageShell>
  )
}
