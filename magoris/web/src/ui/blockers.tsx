import { useCallback, useEffect, useRef, useState } from 'react'
import type { BlockerOnTask, IssueOnTask } from '@tracker/shared-schema'
import { BLOCKERS as W, BLOCKER_STAGE_SAID } from '../words/blockers.js'
import { ACTS, dayMonth } from '../data/words.js'
import { api } from '../data/api.js'
import { Button, Hairline, Panel, SectionHead, notALogin } from './kit.jsx'
import { Icon } from './glyphs.jsx'

/*
 * External blockers in the work model (ovsw/ai-business-os#184), Magoris's
 * own: what a switched project waits for from a client or another
 * contractor. On a task's screen, the blockers that hold it and a form to
 * raise one; on the board, the tasks waiting on the client gathered at the
 * foot of their column; in the project's settings, everything it waits on
 * and how many asks may be out before sending one more warns.
 *
 * A task's client review is one too (#186): raised with "Client review"
 * ticked, it holds no work, and is closed by the client's answer —
 * approved, or changes wanted with what to change — rather than solved.
 */

/** The stages a blocker can be moved to by hand, for its reach. */
const STAGES_FOR = {
  call: ['to_spec', 'ready_to_send', 'scheduled', 'solved'],
  async: ['to_spec', 'ready_to_send', 'sent', 'solved'],
} as const

/** A day as a line says it. */
const said = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return y && m && d ? dayMonth(new Date(y, m - 1, d), y !== new Date().getFullYear()) : iso
}

/** A field's name, with what it is for a hover away. */
export function Labelled({ label, tip, children }: { label: string; tip: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-px flex-col gap-1">
      <span className="flex items-center gap-1 text-sm text-ink-2">
        {label}
        <span
          title={tip}
          aria-label={tip}
          className="flex size-4 items-center justify-center rounded-full text-[10px] font-semibold text-ink-3 bg-track"
        >
          ?
        </span>
      </span>
      {children}
    </label>
  )
}

const fieldLook = 'h-9 min-w-px rounded-[var(--r-tile)] px-3 text-base outline-none bg-surface text-ink placeholder:text-[var(--ink-3)]'
const fieldRing = { boxShadow: 'inset 0 0 0 1px var(--line)' }

/** "Waiting on client", on a task's screen while nothing left in it can move. */
export function WaitingOnClient() {
  return (
    <span
      data-testid="waits-on-client"
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-sm font-medium text-ink-2 bg-track"
    >
      <Icon name="wait" size={14} />
      {W.waitsOnClient}
    </span>
  )
}

/**
 * The tasks of a column waiting on the client, gathered at its foot under
 * one line with their count, folded until somebody opens them: the tasks
 * that are moving stay in view.
 */
export function WaitingGroup<T extends { id: string }>({ tasks, render }: { tasks: T[]; render: (t: T) => React.ReactNode }) {
  const [open, setOpen] = useState(false)
  if (!tasks.length) return null
  return (
    <div data-testid="waiting-group" className="flex flex-col gap-2">
      <button
        type="button"
        data-testid="waiting-group-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 shrink-0 items-center gap-2 rounded-full px-3 text-sm font-medium text-ink-2 bg-track"
      >
        <Icon name="chevR" size={12} style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform 120ms' }} />
        <Icon name="wait" size={14} />
        {W.waitingGroup(tasks.length)}
      </button>
      {open && tasks.map((t) => <div key={t.id}>{render(t)}</div>)}
    </div>
  )
}

/** One blocker, as a row: its stage, what it asks and of whom, what it holds, and its asking. */
function BlockerRow({
  b,
  issues,
  taskId,
  canWrite,
  busy,
  send,
}: {
  b: BlockerOnTask
  issues: IssueOnTask[]
  /** The task whose screen it is on, or none in the project's list. */
  taskId: string | null
  canWrite: boolean
  busy: boolean
  send: (path: string, method: 'POST' | 'PATCH', body: Record<string, unknown>) => Promise<boolean>
}) {
  const [dropping, setDropping] = useState(false)
  const [why, setWhy] = useState('')
  const [changing, setChanging] = useState(false)
  const [change, setChange] = useState('')
  const open = !b.closed_at
  const review = b.client_review === true
  const here = taskId ? b.holds.find((h) => h.task_id === taskId) : null
  const others = taskId ? b.holds.filter((h) => h.task_id !== taskId).length : 0
  const titles = (ids: string[]) =>
    ids
      .map((id) => issues.find((i) => i.id === id)?.title)
      .filter(Boolean)
      .join(', ')
  const holding = review
    ? W.reviewHolds
    : here
      ? here.whole
        ? W.holdsWhole
        : W.holdsIssues(titles(here.issue_ids))
      : b.holds.map((h) => `#${h.number} ${h.title}`).join(', ')
  const asking = [
    b.asked_on ? W.askedOn(said(b.asked_on)) : null,
    b.chased_on.length ? W.chasedOn(said(b.chased_on.at(-1)!), b.chased_on.length) : null,
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <div data-blocker-row={b.id} data-stage={b.stage} className="flex flex-col gap-2 px-4 py-2">
      <div className="flex min-h-[32px] flex-wrap items-center gap-3">
        {canWrite && open ? (
          <select
            aria-label={W.stage}
            data-testid="blocker-stage"
            value={b.stage}
            disabled={busy}
            onChange={(e) => void send(`/blockers/${b.id}`, 'PATCH', { stage: e.target.value })}
            className="h-7 shrink-0 rounded-full px-2 text-sm font-medium bg-track text-ink"
          >
            {STAGES_FOR[b.reach]
              .filter((s) => !(review && s === 'solved'))
              .map((s) => (
                <option key={s} value={s}>
                  {BLOCKER_STAGE_SAID[s]}
                </option>
              ))}
          </select>
        ) : (
          <span data-testid="blocker-stage" className="shrink-0 rounded-full px-2 py-0.5 text-sm font-medium text-ink-3 bg-track">
            {BLOCKER_STAGE_SAID[b.stage] ?? b.stage}
          </span>
        )}
        {review && (
          <span data-testid="blocker-client-review" className="shrink-0 rounded-full px-2 py-0.5 text-sm font-medium text-ink-2 bg-track">
            {W.clientReview}
          </span>
        )}
        <span className="min-w-px flex-1 text-base text-ink" style={{ textDecoration: open ? undefined : 'line-through' }}>
          {b.needed}
        </span>
        <span className="shrink-0 text-sm text-ink-3">
          {b.from} · {b.reach === 'call' ? W.call : W.async}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-3">
        <span>
          {holding}
          {others > 0 && ` ${W.alsoHolds(others)}`}
        </span>
        {asking && <span>{asking}</span>}
        {b.dropped_reason && <span>{W.droppedBecause(b.dropped_reason)}</span>}
        {b.outcome && <span data-testid="blocker-outcome">{W.answered(b.outcome)}</span>}
        <span className="min-w-px flex-1" />
        {canWrite && open && review && (
          <Button
            data-testid="blocker-client-approved"
            disabled={busy}
            onClick={() => void send(`/blockers/${b.id}`, 'PATCH', { outcome: 'approved' })}
          >
            {W.clientApproved}
          </Button>
        )}
        {canWrite && open && review && !changing && (
          <Button data-testid="blocker-client-changes" disabled={busy} onClick={() => setChanging(true)}>
            {W.clientChanges}
          </Button>
        )}
        {canWrite && open && (b.stage === 'sent' || b.stage === 'scheduled') && (
          <Button data-testid="blocker-chase" disabled={busy} onClick={() => void send(`/blockers/${b.id}/chases`, 'POST', {})}>
            {W.chase}
          </Button>
        )}
        {canWrite && open && !dropping && (
          <Button tone="danger" data-testid="blocker-drop" disabled={busy} onClick={() => setDropping(true)}>
            {W.drop}
          </Button>
        )}
      </div>
      {canWrite && open && review && changing && (
        <form
          {...notALogin}
          className="flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (change.trim()) void send(`/blockers/${b.id}`, 'PATCH', { outcome: 'changes', fix: change.trim() })
          }}
        >
          <Labelled label={W.changesWhat} tip={W.changesTip}>
            <span className="flex items-center gap-2">
              <input
                {...notALogin}
                autoFocus
                data-testid="blocker-changes-text"
                value={change}
                maxLength={300}
                placeholder={W.changesExample}
                onChange={(e) => setChange(e.target.value)}
                className={`${fieldLook} flex-1`}
                style={fieldRing}
              />
              <Button type="submit" data-testid="blocker-changes-confirm" disabled={busy || !change.trim()}>
                {W.changesGo}
              </Button>
            </span>
          </Labelled>
        </form>
      )}
      {canWrite && open && dropping && (
        <form
          {...notALogin}
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (why.trim()) void send(`/blockers/${b.id}`, 'PATCH', { stage: 'dropped', reason: why.trim() })
          }}
        >
          <input
            {...notALogin}
            autoFocus
            data-testid="blocker-drop-text"
            value={why}
            maxLength={2000}
            aria-label={W.dropWhy}
            placeholder={W.dropExample}
            onChange={(e) => setWhy(e.target.value)}
            className={`${fieldLook} flex-1`}
            style={fieldRing}
          />
          <Button type="submit" data-testid="blocker-drop-confirm" disabled={busy || !why.trim()}>
            {W.dropGo}
          </Button>
        </form>
      )}
    </div>
  )
}

/** Sending, with the warning a Sent past the project's limit brings back. */
function useSend(onChanged: () => void) {
  const [trouble, setTrouble] = useState<string | null>(null)
  const [warned, setWarned] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const send = useCallback(
    async (path: string, method: 'POST' | 'PATCH', body: Record<string, unknown>) => {
      setTrouble(null)
      setWarned(null)
      setBusy(true)
      try {
        const r = await api<{ warning?: { in_sent: number } }>(path, { method, body: JSON.stringify(body) })
        if (r?.warning) setWarned(W.sentPast(r.warning.in_sent))
        onChanged()
        return true
      } catch (e) {
        setTrouble(e instanceof Error && e.message ? e.message : W.notSaved)
        return false
      } finally {
        setBusy(false)
      }
    },
    [onChanged],
  )
  return { send, trouble, warned, busy }
}

/**
 * The external blockers that hold a task, on its screen, and a form to
 * raise one: what is needed, who from, call or async, and the issues it
 * holds — none for the whole task.
 */
export function BlockersOnTask({
  taskId,
  projectId,
  blockers,
  issues,
  waits,
  ended = false,
  canWrite,
  onChanged,
}: {
  taskId: string
  /** Its project, whose other open blockers this task can be added to. */
  projectId: string
  blockers: BlockerOnTask[]
  issues: IssueOnTask[]
  /** Whether it is waiting on the client, as the server worked out. */
  waits: boolean
  /** Whether it has ended — Done, Rejected or Canceled — so nothing can hold it now. */
  ended?: boolean
  canWrite: boolean
  /** After a change, for the screen to read the task again. */
  onChanged: () => void
}) {
  const { send, trouble, warned, busy } = useSend(onChanged)
  const [adding, setAdding] = useState(false)
  const [needed, setNeeded] = useState('')
  const [from, setFrom] = useState('')
  const [reach, setReach] = useState<'call' | 'async'>('async')
  const [held, setHeld] = useState<string[]>([])
  const [review, setReview] = useState(false)
  /* Adding it to one raised for another task: the project's open blockers
     that do not hold it yet, read when the form opens. */
  const [joining, setJoining] = useState(false)
  const [others, setOthers] = useState<BlockerOnTask[] | null>(null)
  const [joinFailed, setJoinFailed] = useState(false)
  const [picked, setPicked] = useState('')
  const open = blockers.filter((b) => !b.closed_at)
  const shut = blockers.filter((b) => b.closed_at)

  const openJoin = () => {
    setAdding(false)
    setHeld([])
    setJoining(true)
    setOthers(null)
    setJoinFailed(false)
    setPicked('')
    api<{ blockers: BlockerOnTask[] }>(`/projects/${projectId}/blockers`)
      /* Not another task's client review: that is of its one task, and holds no other. */
      .then((r) => setOthers(r.blockers.filter((b) => !b.closed_at && !b.client_review && !b.holds.some((h) => h.task_id === taskId))))
      .catch(() => setJoinFailed(true))
  }

  /* Which issues it holds, the same for a new blocker and one joined. */
  const holdsPick = issues.length > 0 && (
    <fieldset className="flex flex-col gap-1">
      <legend className="flex items-center gap-1 text-sm text-ink-2">
        {W.holds}
        <span
          title={W.holdsTip}
          aria-label={W.holdsTip}
          className="flex size-4 items-center justify-center rounded-full text-[10px] font-semibold text-ink-3 bg-track"
        >
          ?
        </span>
      </legend>
      {issues.map((i) => (
        <label key={i.id} className="flex items-center gap-2 text-base text-ink">
          <input
            type="checkbox"
            data-testid="blocker-holds-issue"
            checked={held.includes(i.id)}
            onChange={(e) => setHeld((h) => (e.target.checked ? [...h, i.id] : h.filter((x) => x !== i.id)))}
          />
          {i.title}
        </label>
      ))}
      {held.length === 0 && <span className="text-sm text-ink-3">{W.wholeTask}</span>}
    </fieldset>
  )

  /* An ended task takes no blocker: only what held it is left to show. */
  if (ended && blockers.length === 0) return null
  return (
    <section data-testid="task-blockers" className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <SectionHead>{W.head}</SectionHead>
        {waits && <WaitingOnClient />}
      </div>
      <Panel>
        {[...open, ...shut].map((b, n) => (
          <div key={b.id} className="contents">
            {n > 0 && <Hairline inset={16} />}
            <BlockerRow b={b} issues={issues} taskId={taskId} canWrite={canWrite} busy={busy} send={send} />
          </div>
        ))}
        {canWrite && !ended && (
          <>
            {blockers.length > 0 && <Hairline inset={16} />}
            {joining ? (
              <form
                {...notALogin}
                data-testid="blocker-join"
                className="flex flex-col gap-3 px-4 py-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!picked) return
                  void send(`/blockers/${picked}/holds`, 'POST', {
                    task_id: taskId,
                    ...(held.length ? { issue_ids: held } : {}),
                  }).then((ok) => {
                    if (!ok) return
                    setHeld([])
                    setJoining(false)
                  })
                }}
              >
                {others && others.length === 0 ? (
                  <span className="text-sm text-ink-3">{W.joinNone}</span>
                ) : (
                  <Labelled label={W.joinWhich} tip={W.joinTip}>
                    <select
                      autoFocus
                      data-testid="blocker-join-pick"
                      value={picked}
                      disabled={!others}
                      onChange={(e) => setPicked(e.target.value)}
                      className={`${fieldLook} w-96 max-w-full`}
                      style={fieldRing}
                    >
                      <option value="" disabled>
                        {W.joinPick}
                      </option>
                      {(others ?? []).map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.needed} · {b.from}
                        </option>
                      ))}
                    </select>
                  </Labelled>
                )}
                {joinFailed && <span className="text-sm text-danger">{W.notRead}</span>}
                {others && others.length > 0 && holdsPick}
                <span className="flex items-center gap-2">
                  {others && others.length > 0 && (
                    <Button type="submit" tone="primary" data-testid="blocker-join-go" disabled={busy || !picked}>
                      {W.joinGo}
                    </Button>
                  )}
                  {/* Not while the hold is on its way: its answer closes this form. */}
                  <Button type="button" disabled={busy} onClick={() => setJoining(false)}>
                    {ACTS.close}
                  </Button>
                </span>
              </form>
            ) : !adding ? (
              <div className="flex flex-wrap gap-2 px-4 py-2">
                <Button data-testid="blocker-raise-open" onClick={() => setAdding(true)}>
                  <Icon name="plus" size={14} />
                  {W.raise}
                </Button>
                <Button data-testid="blocker-join-open" onClick={openJoin}>
                  {W.join}
                </Button>
              </div>
            ) : (
              <form
                {...notALogin}
                data-testid="blocker-raise"
                className="flex flex-col gap-3 px-4 py-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  if ((!review && !needed.trim()) || !from.trim()) return
                  void send(`/tasks/${taskId}/blockers`, 'POST', {
                    ...(needed.trim() ? { needed: needed.trim() } : {}),
                    from: from.trim(),
                    reach,
                    ...(review ? { client_review: true } : held.length ? { issue_ids: held } : {}),
                  }).then((ok) => {
                    if (!ok) return
                    setNeeded('')
                    setFrom('')
                    setHeld([])
                    setReview(false)
                    setAdding(false)
                  })
                }}
              >
                <div className="flex flex-wrap gap-3">
                  <Labelled label={W.needed} tip={W.neededTip}>
                    <input
                      {...notALogin}
                      autoFocus
                      data-testid="blocker-needed"
                      value={needed}
                      maxLength={500}
                      placeholder={review ? W.reviewNeededExample : W.neededExample}
                      onChange={(e) => setNeeded(e.target.value)}
                      className={`${fieldLook} w-64`}
                      style={fieldRing}
                    />
                  </Labelled>
                  <Labelled label={W.from} tip={W.fromTip}>
                    <input
                      {...notALogin}
                      data-testid="blocker-from"
                      value={from}
                      maxLength={200}
                      placeholder={W.fromExample}
                      onChange={(e) => setFrom(e.target.value)}
                      className={`${fieldLook} w-56`}
                      style={fieldRing}
                    />
                  </Labelled>
                  <Labelled label={W.reach} tip={W.reachTip}>
                    <select
                      data-testid="blocker-reach"
                      value={reach}
                      onChange={(e) => setReach(e.target.value === 'call' ? 'call' : 'async')}
                      className={`${fieldLook} w-36`}
                      style={fieldRing}
                    >
                      <option value="async">{W.async}</option>
                      <option value="call">{W.call}</option>
                    </select>
                  </Labelled>
                  <Labelled label={W.clientReview} tip={W.clientReviewTip}>
                    <span className="flex h-9 items-center">
                      <input
                        type="checkbox"
                        data-testid="blocker-client-review-pick"
                        checked={review}
                        onChange={(e) => setReview(e.target.checked)}
                      />
                    </span>
                  </Labelled>
                </div>
                {!review && holdsPick}
                <span>
                  <Button
                    type="submit"
                    tone="primary"
                    data-testid="blocker-raise-go"
                    disabled={busy || (!review && !needed.trim()) || !from.trim()}
                  >
                    {W.raiseGo}
                  </Button>
                </span>
              </form>
            )}
          </>
        )}
      </Panel>
      {blockers.length === 0 && <span className="px-1 text-sm text-ink-3">{W.hint}</span>}
      {warned && (
        <span data-testid="blocker-warning" className="px-1 text-sm text-ink-2">
          {warned}
        </span>
      )}
      {trouble && <span className="px-1 text-sm text-danger">{trouble}</span>}
    </section>
  )
}

type Listed = { blockers: BlockerOnTask[]; sent_limit: number; in_sent: number }

/**
 * Everything a switched project waits on from the client, in one list —
 * by stage, Ready to send with the ask holding most work first, or by how
 * overdue — and how many asks may be in Sent before sending one more warns.
 */
export function ProjectBlockers({ projectId, may }: { projectId: string; may: boolean }) {
  const [by, setBy] = useState<'stage' | 'overdue'>('stage')
  const [got, setGot] = useState<Listed | null>(null)
  const [failed, setFailed] = useState(false)
  const [limit, setLimit] = useState('')
  /* The latest read only: an older answer landing late would draw the other order. */
  const asked = useRef(0)
  const load = useCallback(async () => {
    const mine = ++asked.current
    try {
      const r = await api<Listed>(`/projects/${projectId}/blockers${by === 'overdue' ? '?sort=overdue' : ''}`)
      if (mine !== asked.current) return
      setGot(r)
      setFailed(false)
      setLimit((had) => had || String(r.sent_limit))
    } catch {
      /* The list already drawn stays; the failure is said, with a way to read again. */
      if (mine === asked.current) setFailed(true)
    }
  }, [projectId, by])
  useEffect(() => {
    void load()
  }, [load])
  const { send, trouble, warned, busy } = useSend(() => void load())

  return (
    <section className="flex flex-col gap-3" data-testid="project-blockers">
      <SectionHead>{W.head}</SectionHead>
      <span className="px-1 text-sm text-ink-3">{W.listHint}</span>
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" className="flex shrink-0 items-center gap-1 rounded-full p-1 bg-track">
          {(['stage', 'overdue'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={by === s}
              data-testid={`blockers-by-${s}`}
              onClick={() => setBy(s)}
              className="h-7 rounded-full px-3 text-sm font-medium transition-colors"
              style={{
                background: by === s ? 'var(--track-on)' : 'transparent',
                boxShadow: by === s ? 'var(--control-shadow)' : undefined,
                color: by === s ? 'var(--ink)' : 'var(--ink-2)',
              }}
            >
              {s === 'stage' ? W.byStage : W.byOverdue}
            </button>
          ))}
        </div>
        {got && <span className="text-sm text-ink-3">{W.inSent(got.in_sent, got.sent_limit)}</span>}
      </div>
      <Panel>
        {got && got.blockers.length === 0 && <p className="px-4 py-3 text-sm text-ink-3">{W.nothing}</p>}
        {got?.blockers.map((b, n) => (
          <div key={b.id} className="contents">
            {n > 0 && <Hairline inset={16} />}
            <BlockerRow b={b} issues={[]} taskId={null} canWrite={may} busy={busy} send={send} />
          </div>
        ))}
      </Panel>
      {failed && (
        <div className="flex items-center gap-2 px-1">
          <span className="text-sm text-danger">{W.notRead}</span>
          <Button data-testid="blockers-retry" onClick={() => void load()}>
            {W.retry}
          </Button>
        </div>
      )}
      {may && (
        <form
          {...notALogin}
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const n = Number(limit)
            if (Number.isInteger(n) && n >= 1 && n <= 99) void send(`/projects/${projectId}/work-model`, 'PATCH', { sent_limit: n })
          }}
        >
          <Labelled label={W.sentLimit} tip={W.sentLimitTip}>
            <input
              {...notALogin}
              data-testid="sent-limit"
              inputMode="numeric"
              value={limit}
              placeholder={W.limitExample}
              onChange={(e) => setLimit(e.target.value.replace(/\D/g, '').slice(0, 2))}
              className={`${fieldLook} w-24`}
              style={fieldRing}
            />
          </Labelled>
          <Button type="submit" data-testid="sent-limit-save" disabled={busy || !limit || limit === String(got?.sent_limit ?? '')}>
            {W.save}
          </Button>
        </form>
      )}
      {warned && <span className="px-1 text-sm text-ink-2">{warned}</span>}
      {trouble && <span className="px-1 text-sm text-danger">{trouble}</span>}
    </section>
  )
}
