import { generateKeyBetween } from 'fractional-indexing'
import type { IssueStage, TaskStage } from '@tracker/shared-schema'
import type { Tx } from './db.js'
import type { AuthContext } from './auth/context.js'
import { record } from './http/activity.js'
import { handlesIn } from './github.js'
import { taskHolder } from './blockers.js'

/*
 * Issues in the work model (ovsw/ai-business-os#183, the third part of
 * #179), Magoris's own, apart from Tuff's code. An issue is one piece of how
 * a task gets built: it belongs to one task of a switched project, has a
 * GitHub issue number once GitHub made it, a stage and one assignee.
 *
 * To Spec and To Build are set in Magoris. Building is set when a branch or
 * a pull request names the issue; Built when that pull request is merged
 * into the task's branch, the one branch a task has, named for its handle.
 * Magoris works out the task's stage from its issues here, in the one place
 * every change to an issue's stage, and every blocker closed, calls.
 */

/** The stages a person or an agent sets; the other two are GitHub's. */
export const SET_HERE: readonly IssueStage[] = ['to_spec', 'to_build']

/** How far an issue has gone, for moving only forwards on what GitHub says. */
export const ISSUE_RANK: Record<IssueStage, number> = { to_spec: 0, to_build: 1, building: 2, built: 3 }

/** The stages a task leaves by what its issues say. */
const FOLLOWS: TaskStage[] = ['triage', 'planning', 'planned', 'work_started']

/**
 * The task's stage, worked out from its issues: Work Started once its first
 * issue starts building, Internal Review once all of them are Built and no
 * external blocker holds it. Only
 * forwards, from any stage before Internal Review, and only for a task (not
 * a subtask) of a switched project with at least one issue. Triage and
 * Planning are among them (OS-29): GitHub builds an issue whatever stage its
 * task is in, and a task left in Triage with everything Built said the
 * work had not been accepted yet when it was waiting for its review. Every
 * other move is a person's or the PM agent's act. Moved inside the transaction that
 * changed the issue, as whoever changed it, and said in the task's history.
 * Answers the stage it moved the task to, or null.
 */
export async function taskStageFromIssues(tx: Tx, ctx: AuthContext, taskId: string): Promise<TaskStage | null> {
  const [t] = await tx<
    { project_id: string; parent_id: string | null; stage: TaskStage | null; list_name: string | null; work_model: boolean }[]
  >`
    select t.project_id, t.parent_id, l.stage, l.name as list_name, p.work_model
    from task t join project p on p.id = t.project_id left join task_list l on l.id = t.list_id
    where t.id = ${taskId} and t.deleted_at is null
    for update of t`
  if (!t?.work_model || t.parent_id || !t.stage || !FOLLOWS.includes(t.stage)) return null
  const issues = await tx<{ stage: IssueStage }[]>`select stage from task_issue where task_id = ${taskId}`
  if (!issues.length) return null
  const built = issues.every((i) => i.stage === 'built')
  const started = issues.some((i) => i.stage === 'building' || i.stage === 'built')
  const begun: TaskStage | null = t.stage === 'work_started' ? null : 'work_started'
  let to: TaskStage | null = built ? 'internal_review' : started ? begun : null
  /* Not to Internal Review while an external blocker holds it (#184). */
  if (to === 'internal_review' && (await taskHolder(tx, taskId))) to = begun
  if (!to) return null
  const [list] = await tx<{ id: string; name: string }[]>`
    select id, name from task_list where project_id = ${t.project_id} and stage = ${to} and deleted_at is null`
  if (!list) return null
  /* At the top of its new column, as a move that names no place lands. */
  const [top] = await tx<{ sort_key: string }[]>`
    select sort_key from task
    where project_id = ${t.project_id} and list_id = ${list.id} and parent_id is null and deleted_at is null
    order by sort_key asc limit 1`
  await tx`
    update task set list_id = ${list.id}, sort_key = ${generateKeyBetween(null, top?.sort_key ?? null)},
                    decided_at = now(), updated_at = now()
    where id = ${taskId}`
  /* Its subtasks go where it goes. */
  await tx`update task set list_id = ${list.id} where parent_id = ${taskId} and deleted_at is null`
  await record(tx, ctx, 'task.update', {
    projectId: t.project_id,
    objectType: 'task',
    objectId: taskId,
    meta: { moved_to: list.name, moved_from: t.list_name, from_issues: true },
  })
  return to
}

export type IssueRow = {
  id: string
  task_id: string
  title: string
  stage: IssueStage
  assignee_id: string | null
  number: number | null
  url: string | null
  created_at: string
}

/** A task's issues as a screen or an agent reads them, oldest first; or one issue, by its id. */
export async function issuesOf(tx: Tx, of: { task: string } | { issue: string }): Promise<IssueRow[]> {
  const task = 'task' in of ? of.task : null
  const issue = 'issue' in of ? of.issue : null
  const rows = await tx<(Omit<IssueRow, 'url' | 'created_at'> & { repo_name: string | null; created_at: Date })[]>`
    select i.id, i.task_id, i.title, i.stage, i.assignee_id, i.number, l.repo_name, i.created_at
    from task_issue i left join github_link l on l.id = i.link_id and l.deleted_at is null
    where (${task}::uuid is null or i.task_id = ${task}::uuid) and (${issue}::uuid is null or i.id = ${issue}::uuid)
    order by i.created_at, i.id`
  return rows.map(({ repo_name, created_at, ...i }) => ({
    ...i,
    url: repo_name && i.number ? `https://github.com/${repo_name}/issues/${i.number}` : null,
    created_at: created_at.toISOString(),
  }))
}

/* ------------------------------------------------------------ the names */

/**
 * The GitHub issue numbers a pull request's words name — `#34`,
 * `Closes #34` — ten at most: a pull request is about a few.
 */
export function issueRefsIn(text: string): number[] {
  /* Bounded, as `handlesIn` is. */
  const found = new Set<number>()
  for (const m of text.slice(0, 20_000).matchAll(/(?<![A-Za-z0-9&#/=?])#(\d{1,9})(?![A-Za-z0-9])/g)) found.add(Number(m[1]))
  return [...found].slice(0, 10)
}

/**
 * The issue a branch is named for: a part of its name that starts with the
 * number — `34-fix-login`, as GitHub names a branch made from an issue,
 * `fix/34-login` — or says it, `issue-34`. A task's own branch, `red-12`,
 * names no issue.
 */
export function issueOfBranch(ref: string): number | null {
  for (const part of ref.slice(0, 300).split('/')) {
    const m = /^(?:issues?[-_]?)?(\d{1,9})(?:-|$)/i.exec(part)
    if (m) return Number(m[1])
  }
  return null
}

/** Whether a branch is the task's own, named for its handle — `red-12`,
    `RED-12-sign-in` — and not one of its issues' (`34-fix`). */
export function isTaskBranch(ref: string, key: string, number: number): boolean {
  return handlesIn(ref.slice(0, 300), key).named.includes(number) && issueOfBranch(ref) === null
}
