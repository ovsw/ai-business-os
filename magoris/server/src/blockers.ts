import type { BlockerReach, BlockerStage } from '@tracker/shared-schema'
import type { Tx } from './db.js'
import type { AuthContext } from './auth/context.js'
import { record } from './http/activity.js'
import { notify } from './notify.js'
import { say, type Language } from './words.js'

/*
 * External blockers in the work model (ovsw/ai-business-os#184, the fourth
 * part of #179), Magoris's own, apart from Tuff's code. An external blocker
 * is something we wait for from a client or another contractor. It holds
 * work: a task wholly, or the issues it names within one.
 *
 * Holding is enforced here, for the doors that ask: an issue named by an
 * open blocker cannot start building, nor can any issue of a task held
 * wholly; a held task cannot move to Internal Review, by a person's move or
 * by the stage Magoris works out from its issues. The refusal names the
 * blocker. "Waiting on client" is worked out by `task_waits_on_client`
 * (migration 318e), never stored.
 *
 * A task's client review is an external blocker too (#186), but it holds
 * no work: the task is built already, and the blocker is the ask to the
 * client to look at it. So none of the holding here counts it.
 */

/** The stages a blocker is open in; Solved and Dropped close it. */
export const OPEN_STAGES: readonly BlockerStage[] = ['to_spec', 'ready_to_send', 'scheduled', 'sent']

export type Holder = { id: string; needed: string; from_whom: string }

/** The refusal, naming the blocker that holds the work. */
export const heldBy = (b: Holder) => `Held by the external blocker “${b.needed}” from ${b.from_whom}. Solve or drop it first.`

/**
 * The open blocker that holds this issue — naming it, or holding its whole
 * task — or null. The oldest, when several do.
 */
export async function issueHolder(tx: Tx, issueId: string): Promise<Holder | null> {
  const [b] = await tx<Holder[]>`
    select b.id, b.needed, b.from_whom
    from task_issue i
    join external_blocker_hold h on h.task_id = i.task_id and (h.issue_id = i.id or h.issue_id is null)
    join external_blocker b on b.id = h.blocker_id
    where i.id = ${issueId} and b.closed_at is null and not b.client_review
    order by b.created_at, b.id
    limit 1`
  return b ?? null
}

/** The open blocker that holds any of this task — wholly or by an issue — or null. */
export async function taskHolder(tx: Tx, taskId: string): Promise<Holder | null> {
  const [b] = await tx<Holder[]>`
    select b.id, b.needed, b.from_whom
    from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
    where h.task_id = ${taskId} and b.closed_at is null and not b.client_review
    order by b.created_at, b.id
    limit 1`
  return b ?? null
}

/** The task's open client review blocker (#186), or null. */
export async function clientReviewOf(tx: Tx, taskId: string): Promise<{ id: string } | null> {
  const [b] = await tx<{ id: string }[]>`
    select b.id
    from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
    where h.task_id = ${taskId} and b.client_review and b.closed_at is null
    order by b.created_at, b.id
    limit 1`
  return b ?? null
}

export type HoldRow = { task_id: string; number: number; title: string; whole: boolean; issue_ids: string[] }

export type BlockerRow = {
  id: string
  project_id: string
  needed: string
  from: string
  reach: BlockerReach
  stage: BlockerStage
  assignee_id: string | null
  asked_on: string | null
  chased_on: string[]
  /** The last day it was asked or chased, for how overdue it is. */
  last_asked_on: string | null
  dropped_reason: string | null
  /** Whether it is its task's client review (#186), and the client's answer once solved. */
  client_review: boolean
  outcome: 'approved' | 'changes' | null
  closed_at: string | null
  created_at: string
  holds: HoldRow[]
  /** How much work it holds: the issues not yet Built it holds, a task with none counted once. */
  work: number
}

const day = (d: Date | string | null): string | null =>
  d === null ? null : typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10)

/**
 * Blockers as a screen or an agent reads them: those holding a task, those
 * of a project, or one by its id. Open ones only unless `closed` is asked.
 * Oldest first; the caller orders them as it is asked.
 */
export async function blockersOf(
  tx: Tx,
  of: { task: string } | { project: string } | { blocker: string },
  closed = false,
): Promise<BlockerRow[]> {
  const task = 'task' in of ? of.task : null
  const project = 'project' in of ? of.project : null
  const blocker = 'blocker' in of ? of.blocker : null
  const rows = await tx<
    {
      id: string
      project_id: string
      needed: string
      from_whom: string
      reach: BlockerReach
      stage: BlockerStage
      assignee_id: string | null
      asked_on: Date | null
      chased_on: Date[]
      dropped_reason: string | null
      client_review: boolean
      outcome: 'approved' | 'changes' | null
      closed_at: Date | null
      created_at: Date
      holds: HoldRow[] | null
      work: number
    }[]
  >`
    select b.id, b.project_id, b.needed, b.from_whom, b.reach, b.stage, b.assignee_id, b.asked_on,
           b.chased_on, b.dropped_reason, b.client_review, b.outcome, b.closed_at, b.created_at,
           (select json_agg(json_build_object(
                     'task_id', x.task_id, 'number', x.number, 'title', x.title, 'whole', x.whole, 'issue_ids', x.issue_ids)
                   order by x.first, x.task_id)
            from (select t.id as task_id, t.number, t.title, bool_or(h.issue_id is null) as whole,
                         coalesce(array_agg(h.issue_id order by h.created_at) filter (where h.issue_id is not null), '{}') as issue_ids,
                         min(h.created_at) as first
                  from external_blocker_hold h join task t on t.id = h.task_id
                  where h.blocker_id = b.id and t.deleted_at is null
                  group by t.id, t.number, t.title) x) as holds,
           (select coalesce(sum(greatest(1, (
                     select count(*) from task_issue i
                     where i.task_id = x.task_id and i.stage <> 'built'
                       and (x.whole or i.id = any(x.issue_ids))))), 0)::int
            from (select h.task_id, bool_or(h.issue_id is null) as whole, array_agg(h.issue_id) as issue_ids
                  from external_blocker_hold h join task t on t.id = h.task_id
                  where h.blocker_id = b.id and t.deleted_at is null
                  group by h.task_id) x) as work
    from external_blocker b
    where (${project}::uuid is null or b.project_id = ${project}::uuid)
      and (${blocker}::uuid is null or b.id = ${blocker}::uuid)
      and (${task}::uuid is null or exists (
            select 1 from external_blocker_hold h where h.blocker_id = b.id and h.task_id = ${task}::uuid))
      and (${closed} or ${blocker}::uuid is not null or b.closed_at is null)
    order by b.created_at, b.id`
  return rows.map((r) => {
    const chased = r.chased_on.map((d) => day(d)!).sort()
    const asked = day(r.asked_on)
    const last = [asked, ...chased].filter((d): d is string => d !== null).sort()
    return {
      id: r.id,
      project_id: r.project_id,
      needed: r.needed,
      from: r.from_whom,
      reach: r.reach,
      stage: r.stage,
      assignee_id: r.assignee_id,
      asked_on: asked,
      chased_on: chased,
      last_asked_on: last.at(-1) ?? null,
      dropped_reason: r.dropped_reason,
      client_review: r.client_review,
      outcome: r.outcome,
      closed_at: r.closed_at ? r.closed_at.toISOString() : null,
      created_at: r.created_at.toISOString(),
      holds: r.holds ?? [],
      /* A client review holds no work: the task is already built. */
      work: r.client_review ? 0 : r.work,
    }
  })
}

const STAGE_ORDER: Record<BlockerStage, number> = { to_spec: 0, ready_to_send: 1, scheduled: 2, sent: 3, solved: 4, dropped: 5 }

/**
 * A project's blockers in the order its list shows them. By stage: To Spec,
 * Ready to send — the one holding most work first, so the most useful ask
 * goes out first — then Scheduled and Sent. By how overdue: the one asked
 * or chased longest ago first, and those not asked yet after them.
 */
export function ordered(rows: BlockerRow[], by: 'stage' | 'overdue'): BlockerRow[] {
  const made = (a: BlockerRow, b: BlockerRow) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
  if (by === 'overdue') {
    return [...rows].sort((a, b) => {
      if (a.last_asked_on && b.last_asked_on) return a.last_asked_on.localeCompare(b.last_asked_on) || made(a, b)
      if (a.last_asked_on) return -1
      if (b.last_asked_on) return 1
      return made(a, b)
    })
  }
  return [...rows].sort(
    (a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] || (a.stage === 'ready_to_send' ? b.work - a.work : 0) || made(a, b),
  )
}

/* ------------------------------------------------------- what it holds */

/**
 * What of these tasks is held now, as `task:issue` keys for the issues not
 * yet Built, and `task:` for a held task with nothing left to build — no
 * issues, or all of them Built — which the hold keeps from Internal Review.
 * Read before and after a blocker closes, to know what it freed.
 */
export async function heldNow(tx: Tx, taskIds: string[]): Promise<Set<string>> {
  if (!taskIds.length) return new Set()
  const rows = await tx<{ key: string }[]>`
    select i.task_id || ':' || i.id as key
    from task_issue i
    where i.task_id = any(${taskIds}::uuid[]) and i.stage <> 'built'
      and exists (
        select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
        where h.task_id = i.task_id and (h.issue_id = i.id or h.issue_id is null) and b.closed_at is null
          and not b.client_review)
    union all
    select t.id || ':' as key
    from task t
    where t.id = any(${taskIds}::uuid[])
      and not exists (select 1 from task_issue i where i.task_id = t.id and i.stage <> 'built')
      and exists (
        select 1 from external_blocker_hold h join external_blocker b on b.id = h.blocker_id
        where h.task_id = t.id and b.closed_at is null and not b.client_review)`
  return new Set(rows.map((r) => r.key))
}

const LINES = (language: Language) =>
  say(
    {
      freed: [
        (needed: string) => `Nothing holds it any more: “${needed}” is settled. You can carry on.`,
        (needed: string) => `Plus rien ne la retient : « ${needed} » est réglé. Vous pouvez continuer.`,
      ],
    },
    language,
  )

/**
 * The agents on what a closed blocker freed, woken — the task's and each
 * freed issue's — through the same delivery as "assigned". Only when the
 * last blocker holding that work closed: work still held by another stays
 * asleep. A person's act, so the agent chain starts again.
 */
export async function wakeFreed(tx: Tx, ctx: AuthContext, taskIds: string[], before: Set<string>, needed: string): Promise<void> {
  const after = await heldNow(tx, taskIds)
  const freed = [...before].filter((k) => !after.has(k))
  const byTask = new Map<string, string[]>()
  for (const k of freed) {
    const [task, issue] = k.split(':') as [string, string]
    byTask.set(task, [...(byTask.get(task) ?? []), ...(issue ? [issue] : [])])
  }
  for (const [taskId, issueIds] of byTask) {
    const on = await tx<{ id: string }[]>`
      select distinct x.id from (
        select unnest(assignee_ids) as id from task where id = ${taskId}
        union all
        select assignee_id from task_issue where id = any(${issueIds}::uuid[]) and assignee_id is not null) x
      join agent g on g.actor_id = x.id and g.deleted_at is null`
    if (!on.length) continue
    await notify(tx, ctx, {
      objectType: 'task',
      objectId: taskId,
      assignees: on.map((a) => a.id),
      watchers: false,
      kind: 'unblocked',
      whatFor: { assigned: (l) => LINES(l).freed(needed) },
    })
  }
}

/**
 * A line in the thread of each task a blocker holds: raised, solved or
 * dropped. Written by the same transaction that changed the blocker, as
 * the history's own entry, not a comment by a person. Chasing writes none.
 */
export async function sayOnTasks(
  tx: Tx,
  ctx: AuthContext,
  projectId: string,
  taskIds: string[],
  meta: Record<string, unknown>,
): Promise<void> {
  for (const taskId of taskIds) {
    await record(tx, ctx, 'task.update', { projectId, objectType: 'task', objectId: taskId, meta })
  }
}

/**
 * A task canceled: the open blockers that hold nothing else are dropped,
 * with the reason "task canceled", and say so in its thread; the ones that
 * hold other tasks too let go of this one and go on holding the rest.
 */
export async function dropWithTask(tx: Tx, ctx: AuthContext, projectId: string, taskId: string): Promise<void> {
  const open = await tx<{ id: string; needed: string }[]>`
    select b.id, b.needed
    from external_blocker b
    where b.closed_at is null
      and exists (select 1 from external_blocker_hold h where h.blocker_id = b.id and h.task_id = ${taskId})
    order by b.created_at, b.id
    for update of b`
  for (const b of open) {
    /* Asked once the blocker is locked, by a statement of its own: one that
       waited on the lock sees a hold another cancellation let go of since. */
    const [others] = await tx`
      select 1 from external_blocker_hold where blocker_id = ${b.id} and task_id <> ${taskId} limit 1`
    if (others) {
      await tx`delete from external_blocker_hold where blocker_id = ${b.id} and task_id = ${taskId}`
      continue
    }
    await tx`
      update external_blocker set stage = 'dropped', dropped_reason = ${TASK_CANCELED}, closed_at = now()
      where id = ${b.id}`
    await sayOnTasks(tx, ctx, projectId, [taskId], { blocker_dropped: b.needed, reason: TASK_CANCELED })
  }
}

/** The reason a blocker is dropped with when the only task it held is canceled. */
export const TASK_CANCELED = 'task canceled'
