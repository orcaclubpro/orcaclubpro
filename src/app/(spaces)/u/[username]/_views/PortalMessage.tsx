import Link from 'next/link'

/**
 * Shared shell for the portal's not-found and error boundaries. Theme tokens only,
 * so it reads on every dashboard theme and keeps the SPACES header around it.
 */
export function PortalMessage({
  eyebrow,
  title,
  body,
  homeHref,
  children,
}: {
  eyebrow: string
  title: string
  body: string
  homeHref: string
  children?: React.ReactNode
}) {
  return (
    <div className="max-w-xl mx-auto px-4 sm:px-6 pt-20 pb-24 text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--space-accent)] mb-2">{eyebrow}</p>
      <h1 className="text-2xl sm:text-3xl font-bold text-[var(--space-text-primary)] tracking-tight">{title}</h1>
      <p className="mt-3 text-sm text-[var(--space-text-secondary)] leading-relaxed">{body}</p>
      <div className="mt-8 flex items-center justify-center gap-3 flex-wrap">
        {children}
        <Link
          href={homeHref}
          className="inline-flex items-center px-4 py-2 rounded-lg text-sm font-semibold border border-[var(--space-border-hard)] bg-[var(--space-bg-card)] text-[var(--space-text-primary)] hover:bg-[var(--space-bg-card-hover)] transition-colors"
        >
          Back to dashboard
        </Link>
      </div>
    </div>
  )
}
