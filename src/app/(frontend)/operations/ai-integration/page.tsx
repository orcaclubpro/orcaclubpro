import Link from 'next/link'
import { SpokePage } from '@/components/templates/SpokePage'
import { buildMetadata } from '@/lib/seo/meta'
import type { Faq } from '@/lib/seo/schema'

export const metadata = buildMetadata({
  title: 'AI Integration for Business Operations | Workflow Automation | ORCACLUB',
  description:
    'How ORCACLUB integrates AI automation into business operations: mapping your workflows, connecting the systems they run through, automating the routine steps, and keeping people on approvals and exceptions.',
  path: '/operations/ai-integration',
  ogType: 'article',
})

const linkClass = 'text-cyan-400 hover:text-cyan-300 transition-colors'

const faqs: Faq[] = [
  {
    question: 'How is this different from the AI Integration page under Get Found?',
    answer:
      'That page covers what AI can do inside a business — automate, create, decide, and assess. This page is about operations: how a whole workflow gets mapped, connected across your systems, and automated end to end, and how it is kept running afterwards. One is the toolbox; this is how it gets wired into the way work moves day to day.',
  },
  {
    question: 'Do we need to change the tools we use?',
    answer:
      'Usually not. The aim is to connect the systems you already run — inbox, CRM, calendar, forms, storefront, accounting, project tools — rather than move you onto new ones. If a tool has no way to connect, that comes up during mapping, before anything is built.',
  },
  {
    question: 'What if a workflow is not a good fit for automation?',
    answer:
      'Then we say so. Some work is too rare, too variable, or too sensitive to automate well, and some only needs a simpler process or a plain form. Mapping the workflow first is what makes that call honest.',
  },
  {
    question: 'Who keeps it running once it is live?',
    answer:
      'The same person who built it. ORCACLUB is run by one senior operator, so the person who mapped the workflow is the one who adjusts it when your process, your tools, or your volume changes.',
  },
]

export default function OperationsAiIntegrationPage() {
  return (
    <SpokePage
      path="/operations/ai-integration"
      schema={{
        headline: 'How ORCACLUB Integrates AI Into Business Operations',
        description:
          'How ORCACLUB maps business workflows, connects the systems they run through, and automates routine operations with AI while people keep approvals, money, and exceptions.',
      }}
      breadcrumbs={[
        { name: 'Home', path: '/' },
        { name: 'Operations', path: '/operations' },
        { name: 'AI Integration', path: '/operations/ai-integration' },
      ]}
      title={
        <>
          AI integration for <span className="gradient-text font-light">business operations</span>
        </>
      }
      answer={
        <>
          <strong>
            AI integration for operations means taking the routine work that keeps a business
            running — intake, handoffs between systems, follow-ups, scheduling, and reporting — and
            turning it into connected workflows that run on their own, with AI handling the steps
            that need reading or writing and people keeping the approvals and exceptions.
          </strong>{' '}
          The goal is less manual workload and smoother operations, not a new tool to manage. For
          what AI itself can do inside your business, see{' '}
          <Link href="/get-found/ai-integration" className={linkClass}>
            automate, create, decide, assess
          </Link>
          .
        </>
      }
      qa={[
        {
          id: 'what-it-covers',
          heading: 'What does AI integration cover in business operations?',
          body: (
            <>
              <p>
                <strong>
                  The work between the work: everything that has to happen so the actual job gets
                  done.
                </strong>{' '}
                New requests arriving by email or form and needing to be sorted, records that have
                to be updated in two places, reminders and follow-ups, status updates to the team,
                weekly reports pulled together from several tools. None of it is hard, but it adds
                up, and it usually depends on someone remembering to do it.
              </p>
              <p>
                Integration means those steps stop being separate chores. Your systems are
                connected so information moves on its own, plain automation handles the parts that
                follow fixed rules, and AI is added only where a step needs reading, summarizing,
                or drafting.
              </p>
            </>
          ),
        },
        {
          id: 'which-workflows-first',
          heading: 'Which workflows are worth automating first?',
          body: (
            <>
              <p>
                <strong>
                  The ones that happen often, follow a recognizable pattern, and pass through more
                  than one system.
                </strong>{' '}
                Typical candidates are request intake and routing, moving data between your CRM,
                inbox, and project tools, scheduling and reminders, drafting routine replies and
                documents, and assembling recurring reports.
              </p>
              <p>
                The order is set by where time actually goes. A workflow that eats a few hours
                every week is a better first build than an impressive one that runs once a quarter.
                Starting small also means the team sees results quickly and trusts the system
                before more is handed to it.
              </p>
            </>
          ),
        },
        {
          id: 'map-before-build',
          heading: 'How is a workflow mapped before it is automated?',
          body: (
            <>
              <p>
                <strong>
                  By writing down how the work really moves today: each step, who does it, which
                  system it touches, and where it stalls.
                </strong>{' '}
                That map is often the most useful part of the project on its own, because it shows
                the duplicate entry, the waiting, and the steps nobody owns.
              </p>
              <p>
                From the map, each step is sorted into one of three groups: steps plain automation
                can take over, steps where AI helps with reading or drafting, and steps that stay
                with a person. Only then is anything built, so the automation fits your process
                instead of forcing a new one on your team.
              </p>
            </>
          ),
        },
        {
          id: 'connected-systems',
          heading: 'How does it connect to the tools a business already runs?',
          body: (
            <>
              <p>
                <strong>
                  Through the APIs and webhooks your existing tools already offer, so data flows
                  between them without anyone copying it by hand.
                </strong>{' '}
                Inbox, CRM, calendar, forms, storefront, accounting, and project tools can usually
                be connected directly, with one system treated as the source of truth for each kind
                of record.
              </p>
              <p>
                This is the same integration work behind the{' '}
                <Link href="/websites/custom-commerce" className={linkClass}>
                  custom builds and multi-system workflows
                </Link>{' '}
                ORCACLUB already delivers. Because the person building the automation also builds
                sites and platforms, the result ships as working software rather than a diagram.
              </p>
            </>
          ),
        },
        {
          id: 'people-in-the-loop',
          heading: 'Where do people stay in the loop?',
          body: (
            <>
              <p>
                <strong>
                  Anywhere a decision involves money, a customer, or a judgment call.
                </strong>{' '}
                Approvals, anything sent outside the business, and anything the system is unsure
                about go to a person, with the context already gathered so the review takes moments
                instead of a dig through several tabs.
              </p>
              <p>
                Each workflow is built with a clear checkpoint and a clear owner. When the system
                hits something it was not built for, it stops and asks rather than guessing, and
                that exception becomes the next thing to improve.
              </p>
            </>
          ),
        },
        {
          id: 'after-launch',
          heading: 'What happens after an automation goes live?',
          body: (
            <>
              <p>
                <strong>
                  It is watched, logged, and adjusted, because business processes keep changing.
                </strong>{' '}
                Every run leaves a record of what it did, so you can see what happened and why, and
                failures surface instead of failing silently.
              </p>
              <p>
                As volume grows or a tool changes, the workflow is updated by the same person who
                built it. When the first workflow is steady, the next one on the map is picked up.{' '}
                <Link href="/contact" className={linkClass}>
                  Start with a call
                </Link>{' '}
                about the work you want off your team&apos;s plate.
              </p>
            </>
          ),
        },
      ]}
      faqs={faqs}
      lastUpdated="2026-12-02"
      cta={{
        heading: (
          <>
            Streamline the work <span className="gradient-text font-light">behind your business</span>
          </>
        ),
        sub: 'Pick the workflow that takes the most time each week. We will map it with you, show where automation and AI fit, and build the first piece into the tools you already use.',
        primary: { label: 'Book a call', href: '/contact' },
        secondary: { label: 'What AI can do', href: '/get-found/ai-integration' },
        note: 'Orange County based. Working with clients everywhere.',
      }}
    />
  )
}
