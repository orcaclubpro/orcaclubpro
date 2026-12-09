import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import ScrollReveal from '@/components/layout/scroll-reveal'
import { PageShell } from '@/components/marketing/PageShell'
import { Section } from '@/components/marketing/Section'
import { SectionHeader } from '@/components/marketing/SectionHeader'
import { CtaSection } from '@/components/marketing/CtaSection'
import { BRAND_NAME } from '@/lib/brand'
import { JsonLd } from '@/lib/seo/json-ld'
import { breadcrumbSchema, founderSchema } from '@/lib/seo/schema'
import { buildMetadata } from '@/lib/seo/meta'
import { BASE_URL, FOUNDER_ID } from '@/lib/seo/site'

// Every claim on this page already appears elsewhere on the site. Keep it that
// way: new biography (background, years, a portrait) comes from Chance.

const PATH = '/founder'
const DESCRIPTION =
  'Chance Noonan is the founder and operator of ORCACLUB in Orange County, California: the full-stack developer on every call, in every commit, and accountable for the result.'
const LINKEDIN_URL = 'https://www.linkedin.com/in/chancenooners/'

export const metadata = buildMetadata({
  title: `Chance Noonan, Founder & Operator | ${BRAND_NAME}`,
  description: DESCRIPTION,
  path: PATH,
  ogImage: null, // ./opengraph-image.tsx
})

const details = [
  { term: 'Role', value: 'Founder & Operator' },
  { term: 'Studio', value: 'ORCACLUB is based in Orange County, California' },
  { term: 'Builds with', value: 'Next.js, Payload CMS, Shopify' },
]

/** The four parts of the system, in the order the About page names them. */
const layers = [
  {
    title: 'The site your customers see',
    description: 'Custom sites and storefronts, designed and developed by the same person.',
    href: '/websites',
  },
  {
    title: 'The CMS your team edits',
    description: 'Fast marketing sites on Payload CMS that your team can update.',
    href: '/websites/payload-cms',
  },
  {
    title: 'The integrations between your tools',
    description: 'Commerce, APIs, and workflows that move data so nobody re-keys it by hand.',
    href: '/websites/custom-commerce',
  },
  {
    title: 'The search presence that brings people in',
    description: 'Google, Maps, ads, and AI search, run as one system.',
    href: '/get-found',
  },
]

const commitments = [
  {
    title: 'You talk to me',
    description: 'No account managers and no layers between a question and an answer.',
  },
  {
    title: 'NDA before details',
    description: 'Signed before you share anything about your business, by default.',
  },
  {
    title: 'A fixed quote',
    description: 'A real scoping conversation first, then a fixed price and a fixed timeline.',
  },
  {
    title: 'You own everything',
    description: 'Domain, hosting accounts, code, and content stay in your name from day one.',
  },
]

export default function FounderPage() {
  const jsonLd: object[] = [
    {
      '@type': 'ProfilePage',
      '@id': `${BASE_URL}${PATH}#webpage`,
      url: `${BASE_URL}${PATH}`,
      name: `Chance Noonan | ${BRAND_NAME}`,
      description: DESCRIPTION,
      mainEntity: { '@id': FOUNDER_ID },
    },
    { ...founderSchema(), sameAs: [LINKEDIN_URL] },
    breadcrumbSchema([
      { name: 'Home', path: '/' },
      { name: 'Founder', path: PATH },
    ]),
  ]

  return (
    <PageShell>
      <JsonLd data={jsonLd} />

      {/* Hero */}
      <Section spacing="hero" borderTop={false}>
        <div className="grid lg:grid-cols-12 gap-16 items-center">
          <ScrollReveal className="lg:col-span-7">
            <p className="text-xs tracking-[0.35em] uppercase text-intelligence-cyan mb-8 font-light">
              Founder
            </p>
            <h1 className="text-6xl sm:text-7xl lg:text-8xl leading-none tracking-tight text-white mb-10">
              Chance <span className="gradient-text block">Noonan</span>
            </h1>
            <p className="text-xl md:text-2xl text-gray-400 leading-relaxed font-light max-w-xl mb-12">
              I&apos;m the full-stack developer behind {BRAND_NAME}. When you hire the studio, I&apos;m
              who you get.
            </p>
            <div className="flex flex-col sm:flex-row gap-6 sm:items-center items-start">
              <Link
                href="/contact"
                className="inline-flex items-center gap-4 px-8 sm:px-10 py-5 bg-gradient-to-r from-blue-600/20 to-cyan-500/20 border border-cyan-400/30 rounded-full text-lg font-light text-cyan-400 hover:from-blue-600/30 hover:to-cyan-500/30 transition-all duration-500"
              >
                Start a conversation <ArrowRight size={20} />
              </Link>
              <a
                href={LINKEDIN_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-lg font-light text-gray-300 hover:text-white transition-colors"
              >
                LinkedIn <ArrowUpRight size={16} className="opacity-50" />
              </a>
            </div>
          </ScrollReveal>

          {/* The orca stands in until there is a portrait to put here. */}
          <ScrollReveal className="lg:col-span-5" delay={150}>
            <div className="rounded-2xl border border-white/10 bg-black/40 backdrop-blur-xl overflow-hidden">
              <div className="grid-pattern relative aspect-square border-b border-white/10">
                <div className="absolute inset-0 bg-linear-to-t from-intelligence-blue/20 via-intelligence-cyan/5 to-transparent" />
                <Image
                  src="/orcaclubpro.png"
                  alt=""
                  fill
                  priority
                  sizes="(min-width: 1024px) 28rem, 100vw"
                  className="object-contain"
                />
              </div>
              <dl className="divide-y divide-white/10 px-6">
                {details.map((item) => (
                  <div key={item.term} className="flex justify-between gap-6 py-4 text-sm">
                    <dt className="text-gray-400 font-light shrink-0">{item.term}</dt>
                    <dd className="text-white text-right">{item.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </ScrollReveal>
        </div>
      </Section>

      {/* In Chance's words (the byline on the Get Found pages) */}
      <Section spacing="closing">
        <ScrollReveal>
          <figure>
            <blockquote className="text-3xl md:text-5xl font-light leading-snug md:leading-tight tracking-tight text-white text-balance">
              &ldquo;I run every {BRAND_NAME} engagement personally: the audits, the builds, and the
              monthly search work.&rdquo;
            </blockquote>
            <figcaption className="mt-10 flex items-center gap-4 text-gray-400 font-light">
              <span aria-hidden="true" className="w-10 h-px bg-intelligence-cyan/60" />
              Chance Noonan
            </figcaption>
          </figure>
        </ScrollReveal>
      </Section>

      {/* What Chance builds */}
      <Section>
        <SectionHeader
          align="left"
          title={
            <>
              I Build the <span className="gradient-text font-light">Whole System</span>
            </>
          }
          sub="Most projects are really operations problems, and the site is just where the fix lives. So the work covers every part of it."
        />
        <ul className="border-t border-white/10">
          {layers.map((layer) => (
            <li key={layer.href} className="border-b border-white/10">
              <ScrollReveal>
                <Link
                  href={layer.href}
                  className="group grid grid-cols-[1fr_auto] lg:grid-cols-[7fr_5fr_auto] gap-x-8 gap-y-3 items-center py-8 md:py-10"
                >
                  <h3 className="text-2xl md:text-3xl text-white tracking-tight text-balance group-hover:text-intelligence-cyan transition-colors duration-300">
                    {layer.title}
                  </h3>
                  <p className="col-start-1 lg:col-start-2 text-gray-400 font-light leading-relaxed">
                    {layer.description}
                  </p>
                  <ArrowRight
                    size={24}
                    aria-hidden="true"
                    className="col-start-2 row-start-1 lg:col-start-3 text-white/30 group-hover:text-intelligence-cyan group-hover:translate-x-1 transition-all duration-300"
                  />
                </Link>
              </ScrollReveal>
            </li>
          ))}
        </ul>
      </Section>

      {/* How Chance works */}
      <Section>
        <div className="grid lg:grid-cols-12 gap-x-16">
          <div className="lg:col-span-5">
            <SectionHeader
              align="left"
              title={
                <>
                  What You Can <span className="gradient-text font-light inline-block">Hold Me To</span>
                </>
              }
              sub="The same person on every call, in every commit, accountable for the result."
            />
          </div>
          <div className="lg:col-span-7">
            <ScrollReveal>
              <dl className="grid sm:grid-cols-2 gap-x-12 gap-y-12">
                {commitments.map((item) => (
                  <div key={item.title} className="border-t border-intelligence-cyan/40 pt-6">
                    <dt className="text-xl font-medium text-white mb-3">{item.title}</dt>
                    <dd className="text-gray-400 font-light leading-relaxed">{item.description}</dd>
                  </div>
                ))}
              </dl>
              <Link
                href="/about"
                className="mt-12 inline-flex items-center gap-2 font-light text-gray-300 hover:text-white transition-colors"
              >
                How the studio works <ArrowRight size={16} className="opacity-50" />
              </Link>
            </ScrollReveal>
          </div>
        </div>
      </Section>

      <CtaSection
        heading={
          <>
            Tell Me What You&apos;re <span className="gradient-text font-light">Building</span>
          </>
        }
        sub="Or what's broken. You'll get a straight answer about whether it's a fit."
        primary={{ label: 'Start a conversation', href: '/contact' }}
        secondary={{ label: 'See pricing', href: '/pricing' }}
      />
    </PageShell>
  )
}
