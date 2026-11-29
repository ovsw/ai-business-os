import { generateKeyBetween } from 'fractional-indexing'
import { v7 as uuidv7 } from 'uuid'
import type { TaskSize, TaskStage } from '@tracker/shared-schema'
import type { Tx } from './db.js'
import type { AuthContext } from './auth/context.js'
import { record } from './http/activity.js'
import { owed } from './http/issues.js'
import { assigneesBelong } from './http/tasks.js'
import { notify } from './notify.js'
import { say, type Language } from './words.js'

/*
 * The two reviews of the work model and the merging that goes with them
 * (ovsw/ai-business-os#186, the sixth part of #179), Magoris's own, apart
 * from Tuff's code. Reviews happen once, on the task.
 *
 * In Internal Review the project's owner approves the task or sends it
 * back. Sending it back reopens the same task in Work Started with a new
 * issue for the fix. Approving it, the owner sends it to Client Review —
 * which needs its client review blocker — or skips that.
 *
 * Whether the project's site is launched decides when the task's pull
 * request is merged. Not launched: approval means it merges to main, before
 * Client Review. Launched: it stays open through Client Review, and once
 * the client approves — or straight after the owner's approval, when Client
 * Review is skipped — the PM agent is woken to merge it to Production. A
 * task waiting for its merge keeps which one (`merge_due`), and is Done
 * once GitHub says its pull request is merged (`merged`). A tiny task has
 * no pull request, so nothing waits for one: what is reviewed is the result
 * linked in its closing comment.
 *
 * The client's answer is recorded on the client review blocker: approved
 * makes the task Done, or wakes the PM agent to merge it on a launched
 * site; changes wanted reopens it, as sending it back does, and gives it
 * back to the owner. A task with no issues approved tells whoever moved it
 * to Internal Review, to send a draft that waited for the approval.
 */

/** The merge a task waits for once approved. */
export type Merge = 'main' | 'production'

/** A task as the reviews read it, held for the transaction. */
export type Reviewed = {
  id: string
  project_id: string
  parent_id: string | null
  author_id: string
  title: string
  size: TaskSize | null
  stage: TaskStage | null
  merge_due: Merge | null
  merged_at: Date | null
  reopened_at: Date | null
  work_model: boolean
  launched: boolean
  owner_id: string | null
}

export async function reviewed(tx: Tx, taskId: string): Promise<Reviewed | null> {
  const [t] = await tx<Reviewed[]>`
    select t.id, t.project_id, t.parent_id, t.author_id, t.title, t.size, l.stage, t.merge_due, t.merged_at,
           t.reopened_at, p.work_model, p.launched, p.owner_id
    from task t join project p on p.id = t.project_id left join task_list l on l.id = t.list_id
    where t.id = ${taskId} and t.deleted_at is null
    for update of t`
  return t ?? null
}

const LINES = (language: Language) =>
  say(
    {
      merge: [
        (merge: Merge): string =>
          merge === 'production' ? 'Approved. Merge its pull request to Production.' : 'Approved. Merge its pull request to main.',
        (merge: Merge): string =>
          merge === 'production'
            ? 'Approuvée. Fusionnez sa pull request en production.'
            : 'Approuvée. Fusionnez sa pull request dans main.',
      ],
      clientChanges: ['The client wants changes. It is yours again.', 'Le client veut des modifications. Elle est de nouveau à vous.'],
      approvedResult: ['Approved. If it was a draft, send it now.', 'Approuvée. Si c’était un brouillon, envoyez-le maintenant.'],
    },
    language,
  )

/**
 * The project's PM agent: its one agent seat, connected and not stopped —
 * the oldest, if it has more. Null when it has none.
 */
export async function pmAgent(tx: Tx, projectId: string): Promise<string | null> {
  const [a] = await tx<{ actor_id: string }[]>`
    select g.actor_id from agent g
    join project_member pm on pm.actor_id = g.actor_id and pm.project_id = ${projectId} and pm.deleted_at is null
    where g.deleted_at is null and g.stopped_at is null
    order by g.created_at, g.actor_id
    limit 1`
  return a?.actor_id ?? null
}

/**
 * Whether the task has a pull request of its own to merge. A tiny task has
 * none; nor has a task of a project with no repository linked, where
 * nothing could ever say it was merged.
 */
async function hasPull(tx: Tx, t: Reviewed): Promise<boolean> {
  if (t.size === 'tiny') return false
  const [l] = await tx`select 1 from github_link where project_id = ${t.project_id} and deleted_at is null limit 1`
  return Boolean(l)
}

/**
 * Moved by Magoris to the list of a stage, at the top of its column as a
 * move that names no place lands, its subtasks with it, and said in its
 * history with what moved it.
 */
export async function toStage(tx: Tx, ctx: AuthContext, t: Reviewed, stage: TaskStage, meta: Record<string, unknown>): Promise<void> {
  const [list] = await tx<{ id: string; name: string }[]>`
    select id, name from task_list where project_id = ${t.project_id} and stage = ${stage} and deleted_at is null`
  if (!list) return
  const [was] = await tx<{ name: string }[]>`
    select l.name from task t join task_list l on l.id = t.list_id where t.id = ${t.id}`
  const [top] = await tx<{ sort_key: string }[]>`
    select sort_key from task
    where project_id = ${t.project_id} and list_id = ${list.id} and parent_id is null and deleted_at is null
    order by sort_key asc limit 1`
  await tx`
    update task set list_id = ${list.id}, sort_key = ${generateKeyBetween(null, top?.sort_key ?? null)},
                    decided_at = now(), updated_at = now()
    where id = ${t.id}`
  await tx`update task set list_id = ${list.id} where parent_id = ${t.id} and deleted_at is null`
  await record(tx, ctx, 'task.update', {
    projectId: t.project_id,
    objectType: 'task',
    objectId: t.id,
    meta: { moved_to: list.name, moved_from: was?.name ?? null, ...meta },
  })
  t.stage = stage
}

/**
 * The merge an approval asks for, left to the PM agent: the task given to
 * it, and the agent woken through the same delivery as "assigned" — a
 * person's act, so the agent chain starts again. With no agent to give it
 * to, the owner keeps it and merges it by hand; either way GitHub saying it
 * is merged is what moves it on.
 */
async function askMerge(tx: Tx, ctx: AuthContext, t: Reviewed, merge: Merge): Promise<void> {
  await tx`update task set merge_due = ${merge} where id = ${t.id}`
  t.merge_due = merge
  const agent = await pmAgent(tx, t.project_id)
  if (!agent || !(await assigneesBelong(tx, ctx, t.project_id, [agent]))) return
  await tx`update task set assignee_ids = array[${agent}]::uuid[], updated_at = now() where id = ${t.id}`
  const [a] = await tx<{ name: string }[]>`select name from actor where id = ${agent}`
  await record(tx, ctx, 'task.update', {
    projectId: t.project_id,
    objectType: 'task',
    objectId: t.id,
    meta: { given_to: a?.name ?? null, given_ids: [agent], merge_due: merge },
  })
  await notify(tx, ctx, {
    objectType: 'task',
    objectId: t.id,
    assignees: [agent],
    watchers: false,
    kind: 'gave',
    whatFor: { assigned: (l) => LINES(l).merge(merge) },
  })
}

/**
 * Reopened in Work Started — sent back from Internal Review, or with
 * changes the client wants — with a new issue for the fix, To Spec and the
 * owner's, so Magoris brings the task back to Internal Review once it is
 * built. A tiny task has no issues, so it reopens alone, the fix said in
 * its history. Whatever merge it waited for, and its pull request having
 * been merged, are forgotten: the fix makes it a pull request to merge again.
 */
export async function reopen(tx: Tx, ctx: AuthContext, t: Reviewed, fix: string, meta: Record<string, unknown>): Promise<void> {
  const [r] = await tx<{ reopened_at: Date }[]>`
    update task set merge_due = null, merged_at = null, reopened_at = now() where id = ${t.id} returning reopened_at`
  t.merge_due = null
  t.merged_at = null
  t.reopened_at = r?.reopened_at ?? null
  await toStage(tx, ctx, t, 'work_started', { ...meta, fix })
  if (t.size === 'tiny') return
  const owner = t.owner_id && (await assigneesBelong(tx, ctx, t.project_id, [t.owner_id])) ? t.owner_id : null
  const issueId = uuidv7()
  await tx`
    insert into task_issue (id, workspace_id, project_id, task_id, author_id, title, stage, assignee_id)
    values (${issueId}, ${ctx.workspaceId}, ${t.project_id}, ${t.id}, ${ctx.actorId}, ${fix}, 'to_spec', ${owner})`
  await record(tx, ctx, 'task.update', {
    projectId: t.project_id,
    objectType: 'task',
    objectId: t.id,
    meta: { issue_added: fix },
  })
  await owed(tx, ctx, t.project_id, issueId)
}

/**
 * Given back to the project's owner, with the changes the client wants
 * (#200): the task's next step is the owner's, as its fix issue is. Said in
 * its history and told as a task given to them is; nothing changes when it
 * is already theirs, or when they can't be given work on it.
 */
export async function backToOwner(tx: Tx, ctx: AuthContext, t: Reviewed): Promise<void> {
  const owner = t.owner_id
  if (!owner || !(await assigneesBelong(tx, ctx, t.project_id, [owner]))) return
  const [now] = await tx<{ assignee_ids: string[] }[]>`select assignee_ids from task where id = ${t.id}`
  if (now?.assignee_ids.length === 1 && now.assignee_ids[0] === owner) return
  await tx`update task set assignee_ids = array[${owner}]::uuid[], updated_at = now() where id = ${t.id}`
  const [a] = await tx<{ name: string }[]>`select name from actor where id = ${owner}`
  await record(tx, ctx, 'task.update', {
    projectId: t.project_id,
    objectType: 'task',
    objectId: t.id,
    meta: { given_to: a?.name ?? null, given_ids: [owner] },
  })
  await notify(tx, ctx, {
    objectType: 'task',
    objectId: t.id,
    assignees: [owner],
    watchers: false,
    kind: 'gave',
    whatFor: { assigned: (l) => LINES(l).clientChanges },
  })
}

/**
 * A task with no issues — a tiny one — approved: whoever moved it to
 * Internal Review is told, through the same delivery as "assigned", so the
 * PM agent is woken to send a draft that waited for this (#200). Who has
 * the task, and where it goes, follow the approval as for any task.
 */
async function approvedResult(tx: Tx, ctx: AuthContext, t: Reviewed): Promise<void> {
  const [n] = await tx<{ issues: number }[]>`select count(*)::int as issues from task_issue where task_id = ${t.id}`
  if ((n?.issues ?? 0) > 0) return
  /* The latest move is the one into Internal Review: out of it is only by a review. */
  const [moved] = await tx<{ actor_id: string }[]>`
    select actor_id from activity_event
    where workspace_id = ${ctx.workspaceId} and object_id = ${t.id} and object_type = 'task'
      and action = 'task.update' and meta ? 'moved_to'
    order by at desc, id desc limit 1`
  if (!moved) return
  /* Told only while they can still read the task: they may have left the project since. */
  const [may] = await tx<{ ok: boolean }[]>`select may_read(${moved.actor_id}::uuid, 'task'::object_kind, ${t.id}) as ok`
  if (!may?.ok) return
  await notify(tx, ctx, {
    objectType: 'task',
    objectId: t.id,
    also: { ids: [moved.actor_id], reason: 'assigned' },
    watchers: false,
    kind: 'moved',
    whatFor: { assigned: (l) => LINES(l).approvedResult },
  })
}

/**
 * Approved in Internal Review. To Client Review — its client review blocker
 * already raised, which the caller has checked — or Client Review skipped.
 * Not launched, the task's pull request merges to main either way, and a
 * skipped review makes the task Done once it has. Launched, it stays open
 * through Client Review; skipped, the PM agent merges it to Production
 * straight away. A task with no pull request, or one already merged, has
 * nothing to wait for.
 */
export async function approve(tx: Tx, ctx: AuthContext, t: Reviewed, clientReview: boolean): Promise<void> {
  await approvedResult(tx, ctx, t)
  const pull = (await hasPull(tx, t)) && t.merged_at === null
  if (clientReview) {
    await toStage(tx, ctx, t, 'client_review', { approved: true, client_review: true })
    if (pull && !t.launched) await askMerge(tx, ctx, t, 'main')
    return
  }
  if (!pull) {
    await toStage(tx, ctx, t, 'done', { approved: true, client_review: false })
    return
  }
  await record(tx, ctx, 'task.update', {
    projectId: t.project_id,
    objectType: 'task',
    objectId: t.id,
    meta: { approved: true, client_review: false },
  })
  await askMerge(tx, ctx, t, t.launched ? 'production' : 'main')
}

/**
 * The client approved, on the client review blocker. Not launched, the
 * work is on main already, and the task is Done. Launched, the PM agent is
 * woken to merge it to Production, and it is Done once that is through —
 * at once if there is nothing to merge.
 */
export async function clientApproved(tx: Tx, ctx: AuthContext, t: Reviewed): Promise<void> {
  if (t.launched && (await hasPull(tx, t)) && t.merged_at === null) {
    await askMerge(tx, ctx, t, 'production')
    return
  }
  await tx`update task set merge_due = null where id = ${t.id}`
  t.merge_due = null
  await toStage(tx, ctx, t, 'done', { client_answer: 'approved' })
}

/**
 * The task's own pull request — from its branch, named for its handle —
 * merged into the default branch, as GitHub said. Kept, so an approval
 * after it waits for nothing. A task that waited for it moves on: Done,
 * when Client Review was skipped or the client has approved; still in
 * Client Review on a site that is not launched, where main is what the
 * client looks at. A merge from before the task was last reopened is of
 * the pull request its fix replaces — an event late from GitHub — and
 * changes nothing.
 */
export async function merged(tx: Tx, ctx: AuthContext, t: Reviewed, at?: Date): Promise<void> {
  if (at && t.reopened_at && at <= t.reopened_at) return
  await tx`update task set merged_at = now(), merge_due = null where id = ${t.id}`
  const due = t.merge_due
  if (!due) return
  if (t.stage === 'internal_review' || (t.stage === 'client_review' && due === 'production')) {
    await toStage(tx, ctx, t, 'done', { merged: due })
    return
  }
  await record(tx, ctx, 'task.update', { projectId: t.project_id, objectType: 'task', objectId: t.id, meta: { merged: due } })
}
