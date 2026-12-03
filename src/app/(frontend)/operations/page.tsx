import { HubPage } from '@/components/templates/HubPage'
import { buildMetadata } from '@/lib/seo/meta'

export const metadata = buildMetadata({
  title: 'Operations | AI Automation for Business Workflows | ORCACLUB',
  description:
    'ORCACLUB builds AI automation into the workflows behind a business — intake, handoffs, follow-ups, and reporting — so routine operations run on their own and people keep the judgment calls.',
  path: '/operations',
})

export default function OperationsHubPage() {
  return (
    <HubPage
      path="/operations"
      schema={{
        name: 'Operations',
        description:
          'AI automation for business operations: connecting the systems a business runs on and automating the routine work between them.',
      }}
      hero={{
        eyebrow: 'Operations',
        title: (
          <>
            Operations that <span className="gradient-text font-light">run themselves</span>
          </>
        ),
        sub: 'The work behind the work — intake, handoffs, follow-ups, and reporting — mapped, connected, and automated with AI where it helps, with people kept on the decisions that matter.',
      }}
      intro={[
        'Most businesses lose more time between their tools than inside them: requests copied from an inbox into a spreadsheet, updates re-typed from one system into another, follow-ups that depend on someone remembering. Operations work is about closing those gaps.',
        'ORCACLUB is a technical operations development studio. The same person who builds your site and integrations maps how work actually moves through your business and builds the automation that carries it, so the result is working software connected to the tools you already use.',
      ]}
      cards={[
        {
          title: 'AI Integration for Operations',
          blurb:
            'How workflows and back-office operations get mapped, connected, and automated with AI, with a clear review step wherever a person needs to stay in the loop.',
          href: '/operations/ai-integration',
        },
      ]}
      cta={{
        heading: (
          <>
            Take the routine work <span className="gradient-text font-light">off your plate</span>
          </>
        ),
        sub: 'Tell us which workflow eats the most time each week. We will map it, show where automation fits, and say plainly where it does not.',
        primary: { label: 'Book a call', href: '/contact' },
        secondary: { label: 'See AI integration', href: '/operations/ai-integration' },
        note: 'Orange County based. Working with clients everywhere.',
      }}
    />
  )
}
