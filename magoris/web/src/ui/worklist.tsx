import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectInList, WhyMe, WorklistItem } from '@tracker/shared-schema'
import { WORKLIST as W, REASON_SAID, TASK_STAGE_SAID } from '../words/worklist.js'
import { ISSUE_STAGE_SAID } from '../words/workModel.js'
import { api } from '../data/api.js'
import { Button, EmptyState, Hairline, Panel, ProjectChip, SectionHead } from './kit.jsx'
import { WaitingOnClient } from './blockers.jsx'

/*
 * The owner's worklist (ovsw/ai-business-os#187), Magoris's own: a tab of
 * My tasks, there only when a project works by stages. Everything assigned
 * to you in those projects, grouped by why it is yours — internal blockers,
 * Internal Review, Triage and Planning, then work you build — or by
 * project; filtered to one project or one reason; and the work you built
 * yourself only because it was not set up yet, which is what to automate
 * next. The server decides the order (`GET /api/my/worklist`); this draws
 * it in runs.
 */

type Sort = 'reason' | 'project'
const REASONS = ['internal_blocker', 'internal_review', 'triage_planning', 'build'] as const

/** A field's name, with what it is for a hover away. */
function Labelled({ label, tip, children }: { label: string; tip: string; children: React.ReactNode }) {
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

const selectLook = 'h-9 min-w-px rounded-[var(--r-tile)] px-2 text-base outline-none bg-surface text-ink'
const selectRing = { boxShadow: 'inset 0 0 0 1px var(--line)' }

/** The address a read asks, from what is picked. */
function asking(sort: Sort, project: string, reason: string, notSetUp: boolean): string {
  const q = new URLSearchParams()
  if (sort === 'project') q.set('sort', 'project')
  if (project) q.set('project', project)
  if (reason && !notSetUp) q.set('reason', reason)
  if (notSetUp) q.set('why_me', 'not_set_up_yet')
  const s = q.toString()
  return `/my/worklist${s ? `?${s}` : ''}`
}

/** Items in runs of one group: by reason, or by project. */
function runs(items: WorklistItem[], sort: Sort): { key: string; head: string; items: WorklistItem[] }[] {
  const out: { key: string; head: string; items: WorklistItem[] }[] = []
  for (const it of items) {
    const key = sort === 'project' ? it.project_id : it.reason
    const last = out.at(-1)
    if (last && last.key === key) last.items.push(it)
    else out.push({ key, head: sort === 'project' ? it.project_name : (REASON_SAID[it.reason] ?? it.reason), items: [it] })
  }
  return out
}

export function Worklist({
  projects,
  refresh = 0,
  onOpen,
}: {
  /** The projects that work by stages, to filter by. */
  projects: { id: string; name: string }[]
  /** Changes when news addressed to you arrives: read the list again. */
  refresh?: number
  onOpen: (projectId: string, taskId: string) => void
}) {
  const [sort, setSort] = useState<Sort>('reason')
  const [project, setProject] = useState('')
  const [reason, setReason] = useState('')
  const [notSetUp, setNotSetUp] = useState(false)
  /* The items with the sort they were read in: grouped by that, not by a
     sort just picked whose answer has not come yet. */
  const [read, setRead] = useState<{ items: WorklistItem[]; sort: Sort } | null>(null)
  const [failed, setFailed] = useState(false)
  const [trouble, setTrouble] = useState(false)
  /* The projects to filter by, read again with the list: one switched or
     joined since the page opened is there without a reload. Until then, and
     if that read fails, the ones the page was opened with. */
  const [switched, setSwitched] = useState<{ id: string; name: string }[] | null>(null)
  /* The latest read only: an older answer landing late would draw another filter. */
  const asked = useRef(0)
  const load = useCallback(async () => {
    const mine = ++asked.current
    void api<{ projects: ProjectInList[] }>('/projects')
      .then((r) => {
        if (mine !== asked.current) return
        const now = r.projects.filter((p) => p.work_model).map((p) => ({ id: p.id, name: p.name }))
        setSwitched(now)
        /* A project picked that has gone — archived, or left — is no filter
           anybody can see: dropped, so the picker and the list agree. */
        if (project && !now.some((p) => p.id === project)) setProject('')
      })
      .catch(() => {})
    try {
      const r = await api<{ items: WorklistItem[] }>(asking(sort, project, reason, notSetUp))
      if (mine !== asked.current) return
      setRead({ items: r.items, sort })
      setFailed(false)
    } catch {
      if (mine === asked.current) setFailed(true)
    }
  }, [sort, project, reason, notSetUp])
  /* A mark read back after its write reads what is picked by then. */
  const latest = useRef(load)
  latest.current = load
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh is a signal to read again
  useEffect(() => {
    void load()
  }, [load, refresh])

  const mark = async (it: WorklistItem, why: WhyMe | null) => {
    const path = it.kind === 'issue' ? `/issues/${it.issue_id}/why-me` : `/tasks/${it.task_id}/why-me`
    try {
      await api(path, { method: 'PUT', body: JSON.stringify({ why_me: why }) })
      setTrouble(false)
    } catch {
      setTrouble(true)
    }
    void latest.current()
  }

  const items = read?.items ?? null
  const grouped = runs(items ?? [], read?.sort ?? sort)
  return (
    <section data-testid="worklist" className="flex flex-col gap-4">
      <span className="px-1 text-sm text-ink-3">{W.hint}</span>
      <div className="flex flex-wrap items-end gap-3">
        <Labelled label={W.sort} tip={W.sortTip}>
          <div role="radiogroup" className="flex h-9 shrink-0 items-center gap-1 rounded-full p-1 bg-track">
            {(['reason', 'project'] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={sort === s}
                data-testid={`worklist-by-${s}`}
                onClick={() => setSort(s)}
                className="h-7 rounded-full px-3 text-sm font-medium transition-colors"
                style={{
                  background: sort === s ? 'var(--track-on)' : 'transparent',
                  boxShadow: sort === s ? 'var(--control-shadow)' : undefined,
                  color: sort === s ? 'var(--ink)' : 'var(--ink-2)',
                }}
              >
                {s === 'reason' ? W.byReason : W.byProject}
              </button>
            ))}
          </div>
        </Labelled>
        <Labelled label={W.project} tip={W.projectTip}>
          <select
            data-testid="worklist-project"
            value={project}
            onChange={(e) => setProject(e.target.value)}
            className={selectLook}
            style={selectRing}
          >
            <option value="">{W.everyProject}</option>
            {(switched ?? projects).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label={W.reason} tip={W.reasonTip}>
          <select
            data-testid="worklist-reason"
            value={reason}
            disabled={notSetUp}
            onChange={(e) => setReason(e.target.value)}
            className={selectLook}
            style={selectRing}
          >
            <option value="">{W.everyReason}</option>
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {REASON_SAID[r]}
              </option>
            ))}
          </select>
        </Labelled>
        <label className="flex h-9 items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" data-testid="worklist-not-set-up" checked={notSetUp} onChange={(e) => setNotSetUp(e.target.checked)} />
          {W.notSetUp}
          <span
            title={W.notSetUpTip}
            aria-label={W.notSetUpTip}
            className="flex size-4 items-center justify-center rounded-full text-[10px] font-semibold text-ink-3 bg-track"
          >
            ?
          </span>
        </label>
      </div>

      {items && items.length === 0 && (
        <EmptyState art="inbox" title={notSetUp ? W.nothingNotSetUp : W.nothing}>
          {notSetUp ? W.nothingNotSetUpBody : W.nothingBody}
        </EmptyState>
      )}
      {grouped.map((g) => (
        <div key={g.key} data-worklist-group={g.key} className="flex flex-col gap-2">
          <SectionHead>{g.head}</SectionHead>
          <Panel>
            {g.items.map((it, n) => (
              <div key={it.issue_id ?? it.task_id} className="contents">
                {n > 0 && <Hairline inset={16} />}
                <Row it={it} sort={read?.sort ?? sort} onOpen={onOpen} onMark={(why) => void mark(it, why)} />
              </div>
            ))}
          </Panel>
        </div>
      ))}
      {trouble && <span className="px-1 text-sm text-danger">{W.notMarked}</span>}
      {failed && (
        <div className="flex items-center gap-2 px-1">
          <span className="text-sm text-danger">{W.notRead}</span>
          <Button data-testid="worklist-retry" onClick={() => void load()}>
            {W.retry}
          </Button>
        </div>
      )}
    </section>
  )
}

function Row({
  it,
  sort,
  onOpen,
  onMark,
}: {
  it: WorklistItem
  sort: Sort
  onOpen: (projectId: string, taskId: string) => void
  onMark: (why: WhyMe | null) => void
}) {
  /* What stage it stands at: an issue's own, or its task's. */
  const stage = it.issue_stage ? ISSUE_STAGE_SAID[it.issue_stage] : it.task_stage ? TASK_STAGE_SAID[it.task_stage] : null
  return (
    <div
      data-worklist-row={it.issue_id ?? it.task_id}
      data-reason={it.reason}
      className="flex flex-wrap items-center gap-3 py-3 pr-4"
      style={{ paddingLeft: 16 }}
    >
      <button
        type="button"
        data-open-worklist
        onClick={() => onOpen(it.project_id, it.task_id)}
        className="flex min-w-px flex-1 flex-col text-left text-base text-ink"
      >
        <span className="truncate">
          {it.task_title}
          {it.issue_title && <span className="text-ink-2"> · {it.issue_title}</span>}
        </span>
        <span className="truncate text-xs text-ink-3">
          {it.project_key}-{it.task_number}
          {it.issue_number ? ` · #${it.issue_number}` : ''}
          {stage ? ` · ${stage}` : ''}
          {/* By project, the reason is the one thing a run does not say —
              unless the stage already said it. */}
          {sort === 'project' && REASON_SAID[it.reason] !== stage ? ` · ${REASON_SAID[it.reason]}` : ''}
          {it.internal_blocker_id ? ` · ${W.stuck}` : ''}
        </span>
      </button>
      {it.waits_on_client && <WaitingOnClient />}
      {it.reason === 'build' && (
        <label className="flex shrink-0 items-center gap-1 text-sm text-ink-2">
          <span className="max-sm:hidden">{W.whyMe}</span>
          <span
            title={W.whyMeTip}
            aria-label={W.whyMeTip}
            className="flex size-4 items-center justify-center rounded-full text-[10px] font-semibold text-ink-3 bg-track max-sm:hidden"
          >
            ?
          </span>
          <select
            data-testid="worklist-why-me"
            aria-label={W.whyMe}
            value={it.why_me ?? ''}
            onChange={(e) => onMark((e.target.value || null) as WhyMe | null)}
            className="h-7 rounded-full px-2 text-sm font-medium bg-track text-ink"
          >
            <option value="">{W.notSaid}</option>
            <option value="had_to_be_me">{W.had_to_be_me}</option>
            <option value="not_set_up_yet">{W.not_set_up_yet}</option>
          </select>
        </label>
      )}
      {sort === 'reason' && (
        <span className="flex shrink-0 items-center max-sm:hidden">
          <ProjectChip id={it.project_id} name={it.project_name} />
        </span>
      )}
    </div>
  )
}
