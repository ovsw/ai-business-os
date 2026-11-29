import { useEffect, useState } from 'react'
import type { InternalBlockerOnTask } from '@tracker/shared-schema'
import { INTERNAL_BLOCKERS as W } from '../words/internalBlockers.js'
import { api } from '../data/api.js'
import { dayAndClock } from '../data/said.js'
import { Button, Panel, SectionHead, notALogin } from './kit.jsx'
import { Doc } from './Doc.jsx'
import { Icon } from './glyphs.jsx'

/*
 * Internal blockers (ovsw/ai-business-os#185), Magoris's own: an agent
 * stuck on a task or one of its issues because it needs something from a
 * person. Pinned to the top of the task's thread while it is on, with the
 * comment saying what is missing; cleared here with a line on what
 * planning missed, which hands the work back to the agent and wakes it.
 * A project's count of them over time is in its settings.
 */

/** Plain lines as a body: one paragraph a line. */
const asBody = (text: string) => ({
  type: 'doc',
  content: text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })),
})

/** A task's internal blockers still on, at the top of its thread. */
export function InternalBlockersOnTask({
  blockers,
  canWrite,
  onChanged,
}: {
  blockers: InternalBlockerOnTask[]
  canWrite: boolean
  /** After one is cleared, for the screen to read the task again. */
  onChanged: () => Promise<void>
}) {
  return (
    <section data-testid="internal-blockers" className="flex flex-col gap-2">
      <SectionHead>{W.head}</SectionHead>
      {blockers.map((b) => (
        <Pinned key={b.id} blocker={b} canWrite={canWrite} onChanged={onChanged} />
      ))}
    </section>
  )
}

function Pinned({
  blocker: b,
  canWrite,
  onChanged,
}: {
  blocker: InternalBlockerOnTask
  canWrite: boolean
  onChanged: () => Promise<void>
}) {
  const [clearing, setClearing] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  /* Cleared on the server; only the task's reread is left. */
  const [cleared, setCleared] = useState(false)

  /* The task read again after the clear: a failure here is not the clear's,
     and trying again only reads, it never clears a second time. */
  async function reread() {
    setTrouble(null)
    try {
      await onChanged()
    } catch {
      setTrouble(W.clearedNotReread)
    }
  }

  async function clear() {
    const said = text.trim()
    if (!said) return
    setBusy(true)
    setTrouble(null)
    try {
      await api(`/internal-blockers/${b.id}/clear`, { method: 'POST', body: JSON.stringify({ body: asBody(said) }) })
    } catch (e) {
      setTrouble(e instanceof Error && e.message ? e.message : W.notCleared)
      setBusy(false)
      return
    }
    setBusy(false)
    setClearing(false)
    setCleared(true)
    await reread()
  }

  return (
    <Panel>
      <div data-internal-blocker={b.id} className="flex flex-col gap-2 px-4 py-3" style={{ boxShadow: 'inset 3px 0 0 var(--danger)' }}>
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
          <Icon name="pin" size={14} />
          <span className="min-w-px flex-1">{W.raisedBy(b.raised_by_name || W.anAgent, dayAndClock(b.raised_at))}</span>
        </div>
        {b.issue_title && <span className="text-sm text-ink-3">{W.onIssue(b.issue_title)}</span>}
        {b.comment ? <Doc body={b.comment.body} /> : <span className="text-sm text-ink-3">{W.commentGone}</span>}
        {canWrite && !clearing && !cleared && (
          <span>
            <Button data-testid="internal-blocker-clear" onClick={() => setClearing(true)}>
              <Icon name="check" size={14} />
              {W.clear}
            </Button>
          </span>
        )}
        {canWrite && clearing && (
          <form
            {...notALogin}
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void clear()
            }}
          >
            <span className="flex items-center gap-1 text-sm font-medium text-ink">
              <label htmlFor={`missed-${b.id}`}>{W.missed}</label>
              <span title={W.missedTip} aria-label={W.missedTip} className="cursor-help text-ink-3">
                ⓘ
              </span>
            </span>
            <textarea
              {...notALogin}
              id={`missed-${b.id}`}
              data-testid="internal-blocker-missed"
              autoFocus
              rows={2}
              maxLength={2000}
              value={text}
              placeholder={W.missedExample}
              onChange={(e) => setText(e.target.value)}
              className="min-h-[64px] w-full resize-y rounded-[var(--r-tile)] px-3 py-2 text-base outline-none bg-surface text-ink placeholder:text-[var(--ink-3)]"
              style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}
            />
            <div className="flex items-center gap-2">
              <span className="flex-1" />
              <Button type="button" disabled={busy} onClick={() => setClearing(false)}>
                {W.clearNo}
              </Button>
              <Button type="submit" tone="primary" data-testid="internal-blocker-clear-go" disabled={busy || !text.trim()}>
                {W.clearGo}
              </Button>
            </div>
          </form>
        )}
        {trouble && <span className="text-sm text-danger">{trouble}</span>}
        {cleared && trouble && (
          <span>
            <Button data-testid="internal-blocker-reread" onClick={() => void reread()}>
              {W.reread}
            </Button>
          </span>
        )}
      </div>
    </Panel>
  )
}

type Count = { weeks: { week: string; raised: number }[]; raised: number; open: number }

/** A project's internal blockers over time, in its settings: raised each week, the last twelve. */
export function InternalBlockerCount({ projectId }: { projectId: string }) {
  const [count, setCount] = useState<Count | null>(null)
  const [trouble, setTrouble] = useState(false)
  useEffect(() => {
    let live = true
    /* Another project's count is not this one's, nor its failure. */
    setCount(null)
    setTrouble(false)
    api<Count>(`/projects/${projectId}/internal-blockers`)
      .then((c) => live && setCount(c))
      .catch(() => live && setTrouble(true))
    return () => {
      live = false
    }
  }, [projectId])
  const most = Math.max(1, ...(count?.weeks ?? []).map((w) => w.raised))
  return (
    <div data-testid="internal-blocker-count" className="flex flex-col gap-2 px-4 py-3">
      <span className="flex flex-col gap-1">
        <span className="text-base text-ink">{W.countHead}</span>
        <span className="text-sm text-ink-3">{W.countHint}</span>
      </span>
      {trouble && <span className="text-sm text-danger">{W.countGone}</span>}
      {count && (
        <>
          <div className="flex h-12 items-end gap-1" role="list">
            {count.weeks.map((w) => (
              <span
                key={w.week}
                role="listitem"
                data-week={w.week}
                data-raised={w.raised}
                title={W.weekOf(w.week, w.raised)}
                aria-label={W.weekOf(w.week, w.raised)}
                className="min-w-px flex-1 rounded-t-[3px]"
                style={{
                  height: `${Math.max(2, (w.raised / most) * 100)}%`,
                  background: w.raised ? 'var(--ink-2)' : 'var(--line)',
                }}
              />
            ))}
          </div>
          <span className="text-sm tabular-nums text-ink-2">{W.countNow(count.raised, count.open)}</span>
        </>
      )}
    </div>
  )
}
