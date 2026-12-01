import { useEffect, useRef, useState } from 'react'
import type { IssueOnTask, PersonInWorkspace } from '@tracker/shared-schema'
import { WORK_MODEL as W, ISSUE_STAGE_SAID, SIZES, SIZE_SAID } from '../words/workModel.js'
import { api } from '../data/api.js'
import { format, goTo, type Route } from '../data/route.js'
import { type Placed, Button, Fluid, Hairline, Over, Panel, SectionHead, WhoPick, inWindow, notALogin } from './kit.jsx'
import { Glass } from './Glass.jsx'
import { Icon } from './glyphs.jsx'
import { Labelled } from './blockers.jsx'

/*
 * The work model on a task's screen (ovsw/ai-business-os#181), Magoris's
 * own: its size, a request in Triage accepted with a size, split or
 * rejected, a task in Planning split, and a task after Triage canceled. Each act is a move through
 * the same door a drag uses, `PATCH /api/tasks/:id`, apart from splitting,
 * which closes the original in Canceled and makes new tasks in its place.
 */

/** Whether a project works by stages: its lists carry them. */
export const byStages = (lists: { stage?: string | null }[]) => lists.some((l) => l.stage)

/** The list that stands for a stage, in a switched project. */
export const stageList = (lists: Placed[], stage: string) => lists.find((l) => l.stage === stage) ?? null

/** The stages after Triage a task can still be canceled from: not one it has ended in. */
const CANCELABLE = new Set(['planning', 'planned', 'work_started', 'internal_review', 'client_review'])

/** The stages that finish a task. */
export const ENDED = new Set(['done', 'rejected', 'canceled'])

/**
 * The lists a person can move a task to by hand. A task with issues is
 * moved into Work Started and Internal Review by Magoris, from its issues,
 * so those are not offered — unless it is already there.
 */
export function handLists<L extends Placed>(lists: L[], issues: number, here: string | null): L[] {
  if (!issues) return lists
  return lists.filter((l) => l.id === here || (l.stage !== 'work_started' && l.stage !== 'internal_review'))
}

/** What a move sends, and what it changes on the screen. */
export type StageMove = (sent: Record<string, unknown>) => Promise<void>

/** Four sizes on a rail, largest first; the one picked is raised. */
export function SizePick({
  value,
  disabled = false,
  onPick,
}: {
  value: string | null
  disabled?: boolean
  onPick: (size: string) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label={W.size}
      data-testid="size-pick"
      className="flex shrink-0 items-center gap-1 rounded-full p-1 bg-track"
    >
      {SIZES.map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          data-size={s}
          aria-checked={value === s}
          disabled={disabled}
          onClick={() => onPick(s)}
          className="h-7 rounded-full px-3 text-sm font-medium transition-colors"
          style={{
            background: value === s ? 'var(--track-on)' : 'transparent',
            boxShadow: value === s ? 'var(--control-shadow)' : undefined,
            color: value === s ? 'var(--ink)' : 'var(--ink-2)',
          }}
        >
          {SIZE_SAID[s]}
        </button>
      ))}
    </div>
  )
}

/**
 * A task's size among its facts: the word it is, and the four sizes in a
 * menu when it is pressed — the way its status and its priority are picked.
 * Four pills standing open beside every other fact's one word were a
 * control shouting over the row. The rail stays where a size is the
 * decision being made: accepting a request, and splitting one.
 */
export function SizeMenu({
  value,
  said,
  empty = W.noSize,
  disabled = false,
  onPick,
}: {
  value: string | null
  /** What this is the size of, for whoever cannot see the word. */
  said: string
  /** The word for no size yet. */
  empty?: string
  disabled?: boolean
  onPick: (size: string) => void
}) {
  const [at, setAt] = useState<{ x: number; y: number; r: number } | null>(null)
  const face = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const open = at !== null
  /* The newest pick, read when a key is pressed: the screen hands a new
     function every render, and the menu is not set up again for each. */
  const pick = useRef(onPick)
  pick.current = onPick

  /* Open, the size it is has the focus — the first when it has none — so
     the arrows, Enter and Space work as a menu's do. Closed, the focus is
     back on the word it was opened from, when it was in the menu. */
  useEffect(() => {
    if (!open) return
    const rows = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[data-size-pick]') ?? [])]
    ;(rows().find((b) => b.getAttribute('aria-checked') === 'true') ?? rows()[0])?.focus()
    /* Keys are the menu's only while the focus is on it or on its word;
       the focus gone elsewhere — Tab into the title — closes it. */
    const ours = (el: EventTarget | null) => el instanceof Node && (menu.current?.contains(el) || face.current?.contains(el))
    const left = (e: FocusEvent) => {
      if (!ours(e.target)) setAt(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return setAt(null)
      if (!ours(document.activeElement)) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const all = rows()
        const here = all.indexOf(document.activeElement as HTMLButtonElement)
        const step = e.key === 'ArrowDown' ? 1 : -1
        all[(here + step + all.length) % all.length]?.focus()
        return
      }
      /* A digit alone picks; with Ctrl, Command or Alt it is the browser's. */
      if (e.ctrlKey || e.metaKey || e.altKey || !/^[1-4]$/.test(e.key)) return
      e.preventDefault()
      setAt(null)
      pick.current(SIZES[Number(e.key) - 1]!)
    }
    window.addEventListener('keydown', key)
    document.addEventListener('focusin', left)
    return () => {
      window.removeEventListener('keydown', key)
      document.removeEventListener('focusin', left)
      if (!document.activeElement || document.activeElement === document.body || menu.current?.contains(document.activeElement))
        face.current?.focus()
    }
  }, [open])

  const below = at ? at.y + 6 + SIZES.length * 36 + 8 <= window.innerHeight : true
  return (
    <>
      <button
        ref={face}
        type="button"
        data-size={value ?? ''}
        /* The size it is, after what it is the size of: a label replaces the word it is on. */
        aria-label={`${W.sizeOf(said)}: ${value ? SIZE_SAID[value] : empty}`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        disabled={disabled}
        onClick={() => {
          if (at) return setAt(null)
          const box = face.current?.getBoundingClientRect()
          if (box) setAt({ x: box.left, y: box.bottom, r: box.right })
        }}
        className="min-w-px truncate text-left"
        style={{ color: value ? 'var(--ink)' : 'var(--ink-3)' }}
      >
        {value ? SIZE_SAID[value] : empty}
      </button>
      {at && <Over onClose={() => setAt(null)} />}
      {at && (
        <div
          ref={menu}
          data-over
          data-size-menu
          role="menu"
          aria-label={W.size}
          className="fixed z-40"
          style={{
            left: inWindow(at.x, 180, at.r),
            top: below ? at.y + 6 : undefined,
            bottom: below ? undefined : window.innerHeight - at.y + 26,
            width: 180,
          }}
        >
          <Glass data-fluid data-menu radius={16} className="overflow-hidden py-1">
            <Fluid />
            {SIZES.map((s, i) => (
              <button
                key={s}
                type="button"
                role="menuitemradio"
                aria-checked={value === s}
                data-row
                data-size-pick={s}
                onClick={() => {
                  setAt(null)
                  onPick(s)
                }}
                className="flex w-full items-center gap-3 px-3 text-left text-base text-ink"
                style={{ height: 'var(--row-h)' }}
              >
                <span className="min-w-px flex-1 truncate">{SIZE_SAID[s]}</span>
                {value === s && <Icon name="tasks" size={14} className="text-ink-2" />}
                <span className="shrink-0 text-sm text-ink-3">{i + 1}</span>
              </button>
            ))}
          </Glass>
        </div>
      )}
    </>
  )
}

/** A reason asked for in one field, confirmed by a press. */
function Reason({
  label,
  example,
  tip,
  go,
  testId,
  onSay,
}: {
  label: string
  example: string
  tip: string
  go: string
  testId: string
  onSay: (why: string) => void
}) {
  const [text, setText] = useState('')
  return (
    <form
      {...notALogin}
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim()) onSay(text.trim())
      }}
    >
      <span className="flex min-w-px flex-1 flex-col">
        <Labelled label={label} tip={tip}>
          <span
            className="flex h-9 min-w-px items-center rounded-[var(--r-tile)] px-3 bg-surface"
            style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}
          >
            <input
              {...notALogin}
              autoFocus
              data-testid={`${testId}-text`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={label}
              placeholder={example}
              maxLength={2000}
              className="h-full min-w-px flex-1 bg-transparent text-base outline-none text-ink placeholder:text-[var(--ink-3)]"
            />
          </span>
        </Labelled>
      </span>
      <Button type="submit" data-testid={`${testId}-confirm`} disabled={!text.trim()}>
        {go}
      </Button>
    </form>
  )
}

/**
 * A request in Triage: accepted into Planning with a size, split into new
 * tasks there — which closes it — or rejected with a reason. The size is
 * the one among the task's facts, medium unless changed there: a second
 * picker here said the same thing twice, one above the other.
 */
export function WorkTriage({
  lists,
  taskId,
  size,
  onMove,
  onSplit,
}: {
  lists: Placed[]
  taskId: string
  size: string | null
  onMove: StageMove
  /** After a split, with the rows it changed and made, for the screen to read the task again and the list behind to take them. */
  onSplit: (rows: unknown[]) => void
}) {
  const [asking, setAsking] = useState<'reject' | 'split' | null>(null)
  const planning = stageList(lists, 'planning')
  const rejected = stageList(lists, 'rejected')

  const open = (which: 'reject' | 'split') => setAsking(asking === which ? null : which)

  return (
    <div data-testid="work-triage" className="mt-4 flex flex-col gap-3 overflow-hidden rounded-[16px] px-4 py-3 bg-sunken">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex min-w-[200px] flex-1 flex-col">
          <span className="text-base font-medium text-ink">{W.triageHead}</span>
          <span className="text-sm text-ink-2">{W.triageWaits}</span>
        </span>
        {rejected && (
          <Button data-testid="work-reject" aria-expanded={asking === 'reject'} onClick={() => open('reject')}>
            <Icon name="close" size={14} />
            {W.reject}
          </Button>
        )}
        {planning && (
          <Button data-testid="work-split" aria-expanded={asking === 'split'} onClick={() => open('split')}>
            <Icon name="list" size={14} />
            {W.split}
          </Button>
        )}
        {planning && (
          <Button
            tone="primary"
            data-testid="work-accept"
            disabled={!size}
            title={size ? undefined : W.pickSize}
            onClick={() => void onMove({ list_id: planning.id, size })}
          >
            <Icon name="check" size={14} />
            {size ? W.acceptAs(SIZE_SAID[size]!.toLowerCase()) : W.accept}
          </Button>
        )}
      </div>
      {asking === 'reject' && rejected && (
        <Reason
          label={W.rejectWhy}
          example={W.rejectExample}
          tip={W.rejectTip}
          go={W.reject}
          testId="work-reject"
          onSay={(why) => void onMove({ list_id: rejected.id, reason: why })}
        />
      )}
      {asking === 'split' && <SplitForm taskId={taskId} hint={W.splitHint} onSplit={onSplit} />}
    </div>
  )
}

/**
 * One request or task replaced by new tasks in Planning: their titles, each
 * with its size. The original is closed in Canceled, so it needs no size of
 * its own (#200).
 */
function SplitForm({ taskId, hint, onSplit }: { taskId: string; hint: string; onSplit: (rows: unknown[]) => void }) {
  /* Each row by a number of its own, so one taken away leaves the others,
     and the caret in them, where they were. */
  const [parts, setParts] = useState<{ id: number; title: string; size: string | null }[]>([
    { id: 0, title: '', size: 'medium' },
    { id: 1, title: '', size: 'medium' },
  ])
  const nextId = useRef(2)
  /* The row the caret goes to: the first when the form opens, a row Enter
     or Add a task just reached after. */
  const [at, setAt] = useState(0)
  const titles = useRef(new Map<number, HTMLInputElement>())
  useEffect(() => {
    titles.current.get(at)?.focus()
  }, [at])
  /* Two at least: one task in place of one is a rename, not a split. */
  const enough = parts.filter((p) => p.title.trim()).length >= 2
  function addRow() {
    /* An empty last row is the one to write in, not a reason for another. */
    const last = parts[parts.length - 1]
    if (last && !last.title.trim()) return titles.current.get(last.id)?.focus()
    if (parts.length >= 20) return
    const id = nextId.current++
    setParts([...parts, { id, title: '', size: 'medium' }])
    setAt(id)
  }
  const [trouble, setTrouble] = useState<string | null>(null)
  /* Sent once: a second press while the first is on its way would make every task twice. */
  const [splitting, setSplitting] = useState(false)
  const sending = useRef(false)

  async function split() {
    if (sending.current) return
    setTrouble(null)
    const tasks = parts.filter((p) => p.title.trim())
    if (tasks.length < 2) return
    if (tasks.some((p) => !p.size)) return setTrouble(W.pickSizes)
    sending.current = true
    setSplitting(true)
    try {
      const made = await api<{ rows?: unknown[] }>(`/tasks/${taskId}/split`, {
        method: 'POST',
        body: JSON.stringify({ tasks: tasks.map((p) => ({ title: p.title.trim(), size: p.size })) }),
      })
      onSplit(made.rows ?? [])
    } catch (e) {
      setTrouble(e instanceof Error && e.message ? e.message : W.notMoved)
    } finally {
      sending.current = false
      setSplitting(false)
    }
  }

  return (
    <>
      <form
        {...notALogin}
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void split()
        }}
      >
        <span className="text-sm text-ink-2">{hint}</span>
        {parts.map((p, i) => (
          <div
            key={p.id}
            data-split-row
            className="flex flex-wrap items-end gap-2"
            /* Left empty, a row past the first two goes: there is no other
               way to take one back. Not while the caret stays in the row
               (its size), nor on the way to the buttons under the rows,
               which would move from under the press. */
            onBlur={(e) => {
              if (p.title.trim()) return
              const to = e.relatedTarget as HTMLElement | null
              if (to && (e.currentTarget.contains(to) || to.closest('[data-split-foot]'))) return
              setParts((now) => (now.length > 2 ? now.filter((q) => q.id !== p.id) : now))
            }}
          >
            <span className="flex min-w-[12rem] flex-1 flex-col">
              <Labelled label={W.splitTitle} tip={W.splitTip}>
                <span
                  className="flex h-9 min-w-px items-center rounded-[var(--r-tile)] px-3 bg-surface"
                  style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}
                >
                  <input
                    {...notALogin}
                    ref={(el) => {
                      if (el) titles.current.set(p.id, el)
                      else titles.current.delete(p.id)
                    }}
                    /* Enter goes on to the next title, making one after the
                       last; only the button confirms the split. */
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                      e.preventDefault()
                      const next = parts[i + 1]
                      if (next) titles.current.get(next.id)?.focus()
                      else if (p.title.trim()) addRow()
                    }}
                    value={p.title}
                    maxLength={300}
                    aria-label={W.splitTitle}
                    placeholder={W.splitExample}
                    onChange={(e) => setParts(parts.map((q) => (q.id === p.id ? { ...q, title: e.target.value } : q)))}
                    className="h-full min-w-px flex-1 bg-transparent text-base outline-none text-ink placeholder:text-[var(--ink-3)]"
                  />
                </span>
              </Labelled>
            </span>
            <SizePick value={p.size} onPick={(s) => setParts(parts.map((q) => (q.id === p.id ? { ...q, size: s } : q)))} />
          </div>
        ))}
        <div data-split-foot className="flex items-center gap-2">
          <Button type="button" onClick={addRow} disabled={parts.length >= 20}>
            <Icon name="plus" size={14} />
            {W.splitAdd}
          </Button>
          <span className="flex-1" />
          <Button type="submit" tone="primary" data-testid="work-split-confirm" disabled={splitting || !enough}>
            {W.splitGo}
          </Button>
        </div>
      </form>
      {trouble && <span className="text-sm text-danger">{trouble}</span>}
    </>
  )
}

/** A task in Planning, split into new tasks there, as a request in Triage can be (#200). */
export function WorkPlanning({ taskId, onSplit }: { taskId: string; onSplit: (rows: unknown[]) => void }) {
  const [asking, setAsking] = useState(false)
  return (
    <div data-testid="work-planning" className="mt-3 flex flex-col gap-2">
      <span>
        <Button data-testid="work-split" aria-expanded={asking} onClick={() => setAsking(!asking)}>
          <Icon name="list" size={14} />
          {W.split}
        </Button>
      </span>
      {asking && (
        <SplitForm
          taskId={taskId}
          hint={W.splitHintPlanning}
          onSplit={(rows) => {
            setAsking(false)
            onSplit(rows)
          }}
        />
      )}
    </div>
  )
}

/** A task after Triage, canceled with a reason. */
export function CancelTask({ lists, stage, onMove }: { lists: Placed[]; stage: string | null; onMove: StageMove }) {
  const [asking, setAsking] = useState(false)
  const canceled = stageList(lists, 'canceled')
  if (!canceled || !stage || !CANCELABLE.has(stage)) return null
  return (
    <div data-testid="work-cancel" className="mt-3 flex flex-col gap-2">
      {!asking ? (
        <span>
          <Button tone="danger" data-testid="work-cancel-open" onClick={() => setAsking(true)}>
            <Icon name="close" size={14} />
            {W.cancel}
          </Button>
        </span>
      ) : (
        <Reason
          label={W.cancelWhy}
          example={W.cancelExample}
          tip={W.cancelTip}
          go={W.cancelGo}
          testId="work-cancel"
          onSay={(why) => void onMove({ list_id: canceled.id, reason: why })}
        />
      )}
    </div>
  )
}

/** The reason a split writes on what it closed: "Split into STU-17, STU-18" (`http/workModel.ts`). */
const SPLIT_INTO = /^Split into ([A-Za-z0-9]+-\d+(?:, [A-Za-z0-9]+-\d+)*)$/

/** A task's handle, as a link to it: opened here, or in a new tab as any link. */
function HandleLink({ handle, projectId, projectKey }: { handle: string; projectId: string; projectKey: string }) {
  const [key, n] = [handle.slice(0, handle.lastIndexOf('-')), Number(handle.slice(handle.lastIndexOf('-') + 1))]
  if (key.toLowerCase() !== projectKey.toLowerCase()) return <>{handle}</>
  const to: Route = { view: 'projects', projectId, tool: 'tasks', at: n }
  return (
    <a
      href={format(to)}
      data-split-into={handle}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        goTo(to)
      }}
      className="font-medium text-ink underline decoration-[var(--line)] underline-offset-2 mouse:hover:decoration-current"
    >
      {handle}
    </a>
  )
}

/** Why a task ended in Rejected or Canceled, said under its title. Split, it names what replaced it, each a link. */
export function EndedReason({
  stage,
  rejected,
  canceled,
  projectId,
  projectKey,
}: {
  stage: string | null
  rejected?: string | null
  canceled?: string | null
  projectId: string
  projectKey: string
}) {
  const into = stage === 'canceled' && canceled ? SPLIT_INTO.exec(canceled)?.[1]?.split(', ') : undefined
  if (into) {
    return (
      <p data-testid="work-ended" data-split className="mt-3 rounded-[12px] px-4 py-2 text-sm text-ink-2 bg-sunken">
        {W.splitInto}{' '}
        {into.map((h, i) => (
          <span key={h}>
            {i > 0 && (i === into.length - 1 ? ` ${W.and} ` : ', ')}
            <HandleLink handle={h} projectId={projectId} projectKey={projectKey} />
          </span>
        ))}
      </p>
    )
  }
  const said =
    stage === 'rejected' && rejected ? W.rejectedBecause(rejected) : stage === 'canceled' && canceled ? W.canceledBecause(canceled) : null
  if (!said) return null
  return (
    <p data-testid="work-ended" className="mt-3 rounded-[12px] px-4 py-2 text-sm text-ink-2 bg-sunken">
      {said}
    </p>
  )
}

/**
 * Internal Review (#186): the owner approves the task — for Client Review,
 * which needs its client review blocker, or skipping it — or sends it back
 * with what needs fixing, which becomes a new issue. Once approved, and
 * until its pull request is merged, it says which merge it waits for. The
 * server says who may give the verdict: only the project's owner.
 */
export function ReviewTask({
  taskId,
  stage,
  tiny = false,
  mergeDue,
  canWrite,
  onChanged,
}: {
  taskId: string
  stage: string | null
  /** A tiny task, which has no pull request: what is reviewed is the result its closing comment links. */
  tiny?: boolean
  mergeDue: string | null
  canWrite: boolean
  onChanged: () => void
}) {
  const [backing, setBacking] = useState(false)
  const [fix, setFix] = useState('')
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  const deciding = stage === 'internal_review' && !mergeDue && canWrite
  if (!deciding && !mergeDue) return null
  const send = async (body: Record<string, unknown>) => {
    setBusy(true)
    setTrouble(null)
    try {
      await api(`/tasks/${taskId}/review`, { method: 'POST', body: JSON.stringify(body) })
      setBacking(false)
      setFix('')
      onChanged()
    } catch (e) {
      setTrouble(e instanceof Error && e.message ? e.message : W.notReviewed)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div data-testid="work-review" className="mt-3 flex flex-col gap-2">
      {mergeDue && (
        <p data-testid="work-merge-due" className="rounded-[12px] px-4 py-2 text-sm text-ink-2 bg-sunken">
          {W.mergeDue(mergeDue)}
        </p>
      )}
      {deciding && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              tone="primary"
              data-testid="work-review-client"
              disabled={busy}
              onClick={() => void send({ verdict: 'approved', client_review: true })}
            >
              <Icon name="check" size={14} />
              {W.toClientReview}
            </Button>
            <Button data-testid="work-review-skip" disabled={busy} onClick={() => void send({ verdict: 'approved', client_review: false })}>
              {W.skipClientReview}
            </Button>
            {!backing && (
              <Button tone="danger" data-testid="work-review-back-open" disabled={busy} onClick={() => setBacking(true)}>
                {W.sendBack}
              </Button>
            )}
          </div>
          {backing && (
            <form
              {...notALogin}
              className="flex flex-col gap-1"
              onSubmit={(e) => {
                e.preventDefault()
                if (fix.trim()) void send({ verdict: 'sent_back', fix: fix.trim() })
              }}
            >
              <span className="flex items-center gap-1 text-sm text-ink-2">
                {W.sendBackWhat}
                <span
                  title={W.sendBackTip}
                  aria-label={W.sendBackTip}
                  className="flex size-4 items-center justify-center rounded-full text-[10px] font-semibold text-ink-3 bg-track"
                >
                  ?
                </span>
              </span>
              <span className="flex items-center gap-2">
                <label
                  className="flex h-9 min-w-px flex-1 items-center rounded-[var(--r-tile)] px-3 bg-surface"
                  style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}
                >
                  <input
                    {...notALogin}
                    autoFocus
                    data-testid="work-review-back-text"
                    value={fix}
                    onChange={(e) => setFix(e.target.value)}
                    aria-label={W.sendBackWhat}
                    placeholder={W.sendBackExample}
                    maxLength={300}
                    className="h-full min-w-px flex-1 bg-transparent text-base outline-none text-ink placeholder:text-[var(--ink-3)]"
                  />
                </label>
                <Button type="submit" data-testid="work-review-back-confirm" disabled={busy || !fix.trim()}>
                  {W.sendBackGo}
                </Button>
              </span>
            </form>
          )}
          {tiny && <span className="text-sm text-ink-2">{W.reviewTiny}</span>}
          <span className="text-sm text-ink-3">{W.reviewHint}</span>
        </>
      )}
      {trouble && <span className="text-sm text-danger">{trouble}</span>}
    </div>
  )
}

/** The stages an issue is set to here; Building and Built are GitHub's. */
const SET_HERE = ['to_spec', 'to_build'] as const

/** An issue's stage, coloured as GitHub colours a pull request at that point. */
const STAGE_TONE: Record<string, string> = {
  to_spec: 'var(--ink-3)',
  to_build: 'var(--ink-2)',
  building: 'var(--gh-open)',
  built: 'var(--gh-merged)',
}

/**
 * A task's issues, in a project working by stages (#183): each with its
 * stage, its number on GitHub and its one assignee, and a field to add one.
 * A task with one issue is one row here, and one card on the board. To Spec
 * and To Build are picked here; Building and Built come from GitHub and are
 * only shown.
 */
export function IssuesOnTask({
  taskId,
  stage = null,
  issues,
  people,
  canWrite,
  onChanged,
}: {
  taskId: string
  /** The stage the task is in: an ended one, or a review, takes no new issue. */
  stage?: string | null
  issues: IssueOnTask[]
  people: PersonInWorkspace[]
  canWrite: boolean
  /** After a change, for the screen to read the task again. */
  onChanged: () => void
}) {
  const [title, setTitle] = useState('')
  const [trouble, setTrouble] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /* Ended, it takes no new issue; in a review, a fix gets its issue from a
     send-back or the client's changes — the server refuses either by hand. */
  const adds = canWrite && !(stage && (ENDED.has(stage) || stage === 'internal_review' || stage === 'client_review'))

  async function send(path: string, method: 'POST' | 'PATCH', body: Record<string, unknown>) {
    setTrouble(null)
    setBusy(true)
    try {
      await api(path, { method, body: JSON.stringify(body) })
      onChanged()
      return true
    } catch (e) {
      setTrouble(e instanceof Error && e.message ? e.message : W.notSaved)
      return false
    } finally {
      setBusy(false)
    }
  }

  /* Nothing to show and nothing to add: no section. */
  if (!adds && issues.length === 0) return null
  return (
    <section data-testid="task-issues" className="flex flex-col gap-2">
      <SectionHead>{W.issues}</SectionHead>
      <Panel>
        {issues.map((i, n) => (
          <div key={i.id} className="contents">
            {n > 0 && <Hairline inset={16} />}
            <div data-issue-row={i.id} data-stage={i.stage} className="flex min-h-[48px] flex-wrap items-center gap-3 px-4 py-2">
              {canWrite && (SET_HERE as readonly string[]).includes(i.stage) ? (
                <select
                  aria-label={W.issueStage}
                  data-testid="issue-stage"
                  value={i.stage}
                  disabled={busy}
                  onChange={(e) => void send(`/issues/${i.id}`, 'PATCH', { stage: e.target.value })}
                  className="h-7 shrink-0 rounded-full px-2 text-sm font-medium bg-track text-ink"
                >
                  {SET_HERE.map((s) => (
                    <option key={s} value={s}>
                      {ISSUE_STAGE_SAID[s]}
                    </option>
                  ))}
                </select>
              ) : (
                <span
                  data-testid="issue-stage"
                  className="shrink-0 rounded-full px-2 py-0.5 text-sm font-medium bg-track"
                  style={{ color: STAGE_TONE[i.stage] }}
                >
                  {ISSUE_STAGE_SAID[i.stage] ?? i.stage}
                </span>
              )}
              <span className="min-w-px flex-1 truncate text-base text-ink">{i.title}</span>
              {i.url && i.number !== null && (
                <a
                  href={i.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={W.issueOnGithub(i.number)}
                  className="flex shrink-0 items-center gap-1 text-sm tabular-nums text-ink-3 mouse:hover:text-ink"
                >
                  <Icon name="github" size={14} />#{i.number}
                </a>
              )}
              <WhoPick
                people={people}
                value={i.assignee_id ? [i.assignee_id] : []}
                said={i.title}
                single
                size={20}
                label={W.issueGivenTo}
                disabled={!canWrite || busy}
                onPick={(to) => void send(`/issues/${i.id}`, 'PATCH', { assignee_id: to[0] ?? null })}
              />
            </div>
          </div>
        ))}
        {adds && (
          <>
            {issues.length > 0 && <Hairline inset={16} />}
            <form
              {...notALogin}
              className="flex items-end gap-2 px-4 py-2"
              onSubmit={(e) => {
                e.preventDefault()
                const t = title.trim()
                if (!t) return
                void send(`/tasks/${taskId}/issues`, 'POST', { title: t }).then(
                  (ok) => ok && setTitle((now) => (now.trim() === t ? '' : now)),
                )
              }}
            >
              <span className="flex min-w-px flex-1 flex-col">
                <Labelled label={W.issueTitle} tip={W.issueTip}>
                  <input
                    {...notALogin}
                    data-testid="issue-title"
                    value={title}
                    maxLength={300}
                    aria-label={W.issueTitle}
                    placeholder={W.issueExample}
                    onChange={(e) => setTitle(e.target.value)}
                    className="h-9 min-w-px bg-transparent text-base outline-none text-ink placeholder:text-[var(--ink-3)]"
                  />
                </Labelled>
              </span>
              <Button type="submit" data-testid="issue-add" disabled={busy || !title.trim()}>
                <Icon name="plus" size={14} />
                {W.issueAdd}
              </Button>
            </form>
          </>
        )}
      </Panel>
      {issues.length === 0 && adds && <span className="px-1 text-sm text-ink-3">{W.issuesHint}</span>}
      {trouble && <span className="px-1 text-sm text-danger">{trouble}</span>}
    </section>
  )
}
