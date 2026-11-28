import { useEffect, useRef } from 'react'
import { ACTS } from '../data/words.js'
import { Refused } from '../data/api.js'
import { Glass } from './Glass.jsx'

/*
 * Why the server refused a change that was drawn before it answered — a
 * move the work model's stages forbid, above all (ovsw/ai-business-os#179):
 * the screen puts the task back, and this says why. Magoris's own, in the
 * look of the toast the board and the shell already draw for a delete, at
 * the foot and over everything.
 */

/** What the server said when it refused, or nothing when it said nothing a person can read. */
export function refusalSaid(e: unknown): string | null {
  if (!(e instanceof Refused)) return null
  const said = (e.said as { error?: { message?: unknown } } | undefined)?.error?.message
  return typeof said === 'string' && said.trim() ? said : null
}

/** A refusal on the screen, new each time so the same words said twice are shown twice. */
export type Refusal = { said: string; at: number }

export function RefusedToast({
  refusal,
  onGone,
  lift = false,
}: {
  refusal: Refusal | null
  onGone: () => void
  /** Above the delete toast, while that one offers Undo at the foot. */
  lift?: boolean
}) {
  const gone = useRef(onGone)
  gone.current = onGone
  /* Long enough to read a sentence or two; pressed away sooner. */
  useEffect(() => {
    if (!refusal) return
    const t = setTimeout(() => gone.current(), 10_000)
    return () => clearTimeout(t)
  }, [refusal])
  if (!refusal) return null
  return (
    <div
      data-testid="refused-toast"
      className="fixed left-1/2 z-50 -translate-x-1/2"
      /* Above a phone's tabs, which are at the foot too. */
      style={{ bottom: lift ? 'calc(88px + var(--foot))' : 'calc(24px + var(--foot))' }}
      role="alert"
    >
      <Glass radius={16} className="flex items-center gap-4 py-2 pr-2 pl-4">
        <span className="text-base text-ink" style={{ maxWidth: 'min(480px, calc(100vw - 120px))' }}>
          {refusal.said}
        </span>
        <button
          type="button"
          data-testid="refused-toast-close"
          onClick={() => gone.current()}
          className="flex h-8 shrink-0 items-center px-3 text-base font-medium text-accent"
          style={{ borderRadius: 'var(--r-pill)' }}
        >
          {ACTS.close}
        </button>
      </Glass>
    </div>
  )
}
