import { Hono } from 'hono'
import { z } from 'zod'
import { v7 as uuidv7 } from 'uuid'
import { IssueStage, type TaskStage } from '@tracker/shared-schema'
import { withActor, type Tx } from '../db.js'
import { allowIn, type AuthContext } from '../auth/context.js'
import { LINES, doer, notify } from '../notify.js'
import { ISSUE_RANK, SET_HERE, issuesOf, taskStageFromIssues } from '../issues.js'
import { type Holder, heldBy, issueHolder } from '../blockers.js'
import { record } from './activity.js'
import { forbidden, mayEdit, missing } from './objects.js'
import { assigneesBelong } from './tasks.js'

/*
 * A task's issues, in a project switched to the work model
 * (ovsw/ai-business-os#183), Magoris's own and apart from Tuff's code.
 *
 * `POST /api/tasks/:id/issues` makes one under a task, and `PATCH
 * /api/issues/:id` changes its title, its stage or its one assignee. A
 * person or an agent sets To Spec and To Build; Building and Built are set
 * only for what GitHub said, by the worker, which comes through these same
 * doors with a token that says GitHub caused it (`githubWork.ts`). Made or
 * changed here, an issue is owed to GitHub (`github_out`, kind `issue`).
 * Every change of stage asks `taskStageFromIssues` where the task now is.
 */

type Vars = { ctx: AuthContext }
export const issues = new Hono<{ Variables: Vars }>()

const ISSUE_WORDS = {
  notSwitched: 'Only a task in a project that works by stages has issues.',
  subtask: 'A subtask has no issues of its own. Add the issue to its task.',
  ended: 'This task has ended, so it takes no new issues.',
  inReview: 'This task is in review. A fix gets its issue when the task is sent back or the client wants changes.',
  byGithub: 'An issue moves to Building when a branch or pull request names it, and to Built when that pull request is merged.',
  started: 'This issue is already being built, so its stage is GitHub’s to set.',
  assignee: 'An issue is given to somebody on the project.',
  numbered: 'This GitHub issue is already on a task.',
} as const

/** The issue's one assignee, said as a list for the checks a task's assignees get. */
const one = (a: string | null | undefined) => (a ? [a] : [])

/** Owed to GitHub, when the project syncs its issues and GitHub did not cause it. */
export async function owed(tx: Tx, ctx: AuthContext, projectId: string, issueId: string): Promise<void> {
  if (ctx.viaGithub) return
  await tx`
    insert into github_out (id, workspace_id, project_id, kind, object_id, actor_id)
    select ${uuidv7()}, ${ctx.workspaceId}, ${projectId}, 'issue', ${issueId}, ${ctx.actorId}
    from github_link
    where project_id = ${projectId} and issues and deleted_at is null`
}

/**
 * Whoever an issue in To Build is given to hears it is theirs — the PM
 * agent woken, through the same delivery as a task given to it. Not for
 * what GitHub caused: giving an agent work is a person's decision
 * (`notify` holds to that too).
 */
async function given(tx: Tx, ctx: AuthContext, taskId: string, to: string): Promise<void> {
  const who = await doer(tx, ctx.actorId)
  await notify(tx, ctx, {
    objectType: 'task',
    objectId: taskId,
    assignees: [to],
    watchers: false,
    kind: 'gave',
    whatFor: { assigned: (l) => LINES(l).gaveYou(who(l)) },
  })
}

const NewIssue = z.object({
  title: z.string().trim().min(1).max(300),
  stage: z.enum(['to_spec', 'to_build']).optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  /* The GitHub issue it is, when GitHub made it first: the worker's alone. */
  number: z.number().int().positive().max(2_000_000_000).optional(),
  github_id: z.number().int().positive().optional(),
})

type TaskHere = {
  author_id: string
  project_id: string
  parent_id: string | null
  work_model: boolean
  stage: TaskStage | null
}

issues.post('/tasks/:id/issues', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = NewIssue.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const d = body.data
  if ((d.number !== undefined || d.github_id !== undefined) && !ctx.viaGithub) return c.json({ error: { code: 'invalid' } }, 400)
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [t] = await tx<TaskHere[]>`
      select t.author_id, t.project_id, t.parent_id, p.work_model, l.stage
      from task t join project p on p.id = t.project_id left join task_list l on l.id = t.list_id
      where t.id = ${id} and t.deleted_at is null
      for update of t`
    if (!t) return 'missing' as const
    if (!mayEdit(ctx, t.author_id, t.project_id) || !allowIn(ctx, 'task.create', t.project_id)) return 'forbidden' as const
    if (!t.work_model) return ISSUE_WORDS.notSwitched
    if (t.parent_id) return ISSUE_WORDS.subtask
    if (t.stage === 'done' || t.stage === 'rejected' || t.stage === 'canceled') return ISSUE_WORDS.ended
    /* In review, a fix comes as the issue a send-back or the client's
       changes make (#186): one added by hand would sit unbuilt in a review
       nothing brings it back from. What GitHub made still arrives. */
    if ((t.stage === 'internal_review' || t.stage === 'client_review') && !ctx.viaGithub) return ISSUE_WORDS.inReview
    if (!(await assigneesBelong(tx, ctx, t.project_id, one(d.assignee_id)))) return ISSUE_WORDS.assignee
    /* GitHub's number is kept under the link it came by. */
    const [link] =
      d.number !== undefined
        ? await tx<{ id: string }[]>`
            select id from github_link where project_id = ${t.project_id} and issues and deleted_at is null`
        : []
    if (d.number !== undefined && !link) return 'missing' as const
    const issueId = uuidv7()
    const made = await tx`
      insert into task_issue (id, workspace_id, project_id, task_id, author_id, title, stage, assignee_id, link_id, number, github_id, seen)
      values (${issueId}, ${ctx.workspaceId}, ${t.project_id}, ${id}, ${ctx.actorId}, ${d.title}, ${d.stage ?? 'to_spec'},
              ${d.assignee_id ?? null}, ${link?.id ?? null}, ${d.number ?? null}, ${d.github_id ?? null},
              ${tx.json((d.number !== undefined ? { title: d.title } : {}) as never)})
      on conflict do nothing
      returning 1`
    if (!made.length) return ISSUE_WORDS.numbered
    await record(tx, ctx, 'task.update', {
      projectId: t.project_id,
      objectType: 'task',
      objectId: id,
      meta: { issue_added: d.title },
    })
    await owed(tx, ctx, t.project_id, issueId)
    if (d.stage === 'to_build' && d.assignee_id) await given(tx, ctx, id, d.assignee_id)
    const [issue] = await issuesOf(tx, { issue: issueId })
    return { issue: issue! }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return c.json(done, 201)
})

const IssuePatch = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    stage: IssueStage.optional(),
    assignee_id: z.string().uuid().nullable().optional(),
  })
  .refine((p) => Object.keys(p).length > 0)

issues.patch('/issues/:id', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = IssuePatch.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const d = body.data
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [i] = await tx<
      {
        task_id: string
        project_id: string
        author_id: string
        task_author_id: string
        title: string
        stage: IssueStage
        assignee_id: string | null
      }[]
    >`
      select i.task_id, i.project_id, i.author_id, t.author_id as task_author_id, i.title, i.stage, i.assignee_id
      from task_issue i join task t on t.id = i.task_id
      where i.id = ${id} and t.deleted_at is null
      /* The task's row too: a move out of Planning checks its issues
         holding it, so the two cannot pass each other. */
      for update of i, t`
    if (!i) return 'missing' as const
    if (!mayEdit(ctx, i.task_author_id, i.project_id) && !mayEdit(ctx, i.author_id, i.project_id)) return 'forbidden' as const
    let stage = i.stage
    if (d.stage !== undefined && d.stage !== i.stage) {
      if (ctx.viaGithub) {
        /* What GitHub says only moves an issue forwards. */
        if (ISSUE_RANK[d.stage] > ISSUE_RANK[i.stage]) stage = d.stage
      } else {
        if (!SET_HERE.includes(d.stage)) return ISSUE_WORDS.byGithub
        if (!SET_HERE.includes(i.stage)) return ISSUE_WORDS.started
        stage = d.stage
      }
    }
    /* Not started while an external blocker holds it — named, or its whole
       task held (#184). The refusal names the blocker. A merge is let
       through: Built is work already done, and a refused one was lost,
       since nothing replays it once the blocker closes (#200). */
    if (stage === 'building' && ISSUE_RANK[i.stage] < ISSUE_RANK.building) {
      const holder = await issueHolder(tx, id)
      if (holder) {
        if (ctx.viaGithub) await heldOnTask(tx, ctx, { ...i, id }, holder)
        return heldBy(holder)
      }
    }
    const assignee = d.assignee_id !== undefined ? d.assignee_id : i.assignee_id
    const newly = assignee !== i.assignee_id
    if (newly && !(await assigneesBelong(tx, ctx, i.project_id, one(assignee)))) return ISSUE_WORDS.assignee
    const title = d.title ?? i.title
    if (title === i.title && stage === i.stage && !newly) {
      const [same] = await issuesOf(tx, { issue: id })
      return { issue: same! }
    }
    await tx`update task_issue set title = ${title}, stage = ${stage}, assignee_id = ${assignee} where id = ${id}`
    await record(tx, ctx, 'task.update', {
      projectId: i.project_id,
      objectType: 'task',
      objectId: i.task_id,
      meta: {
        issue: title,
        ...(stage !== i.stage ? { issue_stage: stage } : {}),
        ...(newly ? { issue_given_to: assignee } : {}),
      },
    })
    if (title !== i.title || newly) await owed(tx, ctx, i.project_id, id)
    /* Theirs to build once it is To Build and theirs. */
    if (assignee && stage === 'to_build' && (newly || i.stage !== 'to_build')) await given(tx, ctx, i.task_id, assignee)
    if (stage !== i.stage) await taskStageFromIssues(tx, ctx, i.task_id)
    const [issue] = await issuesOf(tx, { issue: id })
    return { issue: issue! }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return c.json(done)
})

/**
 * A branch or pull request that names a held issue, refused: said in the
 * task's thread, as GitHub's moves are, so whoever reads the task sees why
 * the issue did not start (#200). Once for each issue and blocker — every
 * push and edit to the pull request asks again.
 */
async function heldOnTask(
  tx: Tx,
  ctx: AuthContext,
  i: { id: string; task_id: string; project_id: string; title: string },
  holder: Holder,
): Promise<void> {
  const [said] = await tx`
    select 1 from activity_event
    where workspace_id = ${ctx.workspaceId} and object_id = ${i.task_id} and object_type = 'task'
      and meta->>'issue_id' = ${i.id} and meta->>'blocker_id' = ${holder.id}
    limit 1`
  if (said) return
  await record(tx, ctx, 'task.update', {
    projectId: i.project_id,
    objectType: 'task',
    objectId: i.task_id,
    meta: { issue: i.title, held_by: holder.needed, issue_id: i.id, blocker_id: holder.id },
  })
}

/**
 * An issue deleted or transferred away on GitHub leaves its task: GitHub's
 * word alone removes one, and the task's stage is worked out again from
 * the issues it has left.
 */
issues.delete('/issues/:id', async (c) => {
  const ctx = c.get('ctx')
  if (!ctx.viaGithub) return c.json(forbidden, 403)
  const id = c.req.param('id')
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [i] = await tx<{ task_id: string; project_id: string; author_id: string; task_author_id: string; title: string }[]>`
      select i.task_id, i.project_id, i.author_id, t.author_id as task_author_id, i.title
      from task_issue i join task t on t.id = i.task_id
      where i.id = ${id} and t.deleted_at is null
      for update of i, t`
    if (!i) return 'missing' as const
    if (!mayEdit(ctx, i.task_author_id, i.project_id) && !mayEdit(ctx, i.author_id, i.project_id)) return 'forbidden' as const
    await tx`delete from task_issue where id = ${id}`
    await record(tx, ctx, 'task.update', {
      projectId: i.project_id,
      objectType: 'task',
      objectId: i.task_id,
      meta: { issue_removed: i.title },
    })
    await taskStageFromIssues(tx, ctx, i.task_id)
    return 'ok' as const
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  return c.body(null, 204)
})
