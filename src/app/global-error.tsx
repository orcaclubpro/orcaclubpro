'use client'

// Last-resort boundary for errors thrown by the root layout itself. It replaces
// the whole document, so it carries its own <html>/<body> and inline styles.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0a0a0a', color: '#f0f0f0', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
        <div style={{ textAlign: 'center', padding: 24, maxWidth: 480 }}>
          <h1 style={{ fontSize: 24, margin: '0 0 12px' }}>Something went wrong</h1>
          <p style={{ color: '#a0a0a0', fontSize: 14, lineHeight: 1.6, margin: '0 0 24px' }}>
            Please try again.{error.digest ? ` Reference: ${error.digest}` : ''}
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{ padding: '10px 18px', borderRadius: 8, border: 'none', background: '#67e8f9', color: '#000', fontWeight: 600, cursor: 'pointer' }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  )
}
