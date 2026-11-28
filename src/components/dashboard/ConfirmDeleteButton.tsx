'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Two-click delete — the first click only arms the button ("Confirm"), the second
 * runs `onConfirm`. Disarms on blur or after a few seconds. Same pattern as the
 * retainer invoice reset in RetainerTab. The first click never sends a request.
 *
 * `hoverReveal` keeps the row's hover-to-reveal look on pointer devices, but the
 * button is always visible on touch screens (no hover) and while armed.
 */
export function ConfirmDeleteButton({
  onConfirm,
  busy = false,
  title = 'Delete',
  size = 'md',
  hoverReveal = false,
}: {
  onConfirm: () => void | Promise<void>
  busy?: boolean
  title?: string
  size?: 'sm' | 'md'
  hoverReveal?: boolean
}) {
  const [armed, setArmed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const disarm = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setArmed(false)
  }

  const handleClick = () => {
    if (busy) return
    if (!armed) {
      setArmed(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setArmed(false), 4000)
      return
    }
    disarm()
    void onConfirm()
  }

  const icon = size === 'sm' ? 'size-3' : 'size-3.5'

  return (
    <button
      type="button"
      onClick={handleClick}
      onBlur={() => setTimeout(disarm, 200)}
      disabled={busy}
      title={armed ? 'Click again to confirm' : title}
      aria-label={armed ? `Confirm: ${title}` : title}
      className={cn(
        'shrink-0 flex items-center justify-center gap-1 rounded-md transition-all disabled:opacity-50',
        armed
          ? 'px-2 h-6 text-[0.625rem] font-semibold text-[var(--space-status-danger)] border border-[var(--space-status-danger-line)] bg-[var(--space-status-danger-soft)] opacity-100'
          : 'size-6 text-[var(--space-text-muted)] hover:text-[var(--space-status-danger)] hover:bg-[var(--space-bg-card)]',
        hoverReveal && !armed && !busy && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
      )}
    >
      {busy ? <Loader2 className={cn(icon, 'animate-spin')} /> : <Trash2 className={icon} />}
      {armed && !busy ? 'Confirm' : null}
    </button>
  )
}
