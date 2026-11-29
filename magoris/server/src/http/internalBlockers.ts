import { Hono } from 'hono'
import { z } from 'zod'
import { v7 as uuidv7 } from 'uuid'
import type { TaskStage } from '@tracker/shared-schema'
import { withActor, type Tx } from '../db.js'
import { allow, type AuthContext } from '../auth/context.js'
import { LINES, doer, notify } from '../notify.js'
import { record } from './activity.js'
import { RichBody } from './body.js'
import { addComment, forbidden, isInProject, mayEdit, missing } from './objects.js'
import { owed } from './issues.js'
import { assigneesBelong } from './tasks.js'

/*
 * Internal blockers, in a project switched to the work model
 * (ovsw/ai-business-os#185, the fifth part of #179), Magoris's own and
 * apart from Tuff's code.
 *
 * An internal blocker is an agent stuck in the middle of its work because
 * it needs something from a person. The agent raises it on a task, or on
 * one issue of a task, with a comment saying what is missing: that task or
 * issue is given to the project's owner, and the comment is pinned to the
 * top of the task while the marker is on. A person clears it with a
 * closing comment saying what planning missed — any person who may change
 * the task, not only the project's owner (decided in #200). The task or
 * issue goes back to the agent that raised it, and the agent is woken — a
 * person's act, so the agent chain starts again (`notify`). Raising and
 * clearing each write
 * an entry in the task's thread, in the same transaction.
 *
 * `POST /api/tasks/:id/internal-blockers` raises one, `POST
 * /api/internal-blockers/:id/clear` clears it, `GET
 * /api/projects/:id/internal-blockers` counts a project's, week by week.
 * The task's read carries the ones still on (`blockersOn`).
 */

type Vars = { ctx: AuthContext }
export const internalBlockers = new Hono<{ Variables: Vars }>()

const BLOCKER_WORDS = {
  notSwitched: 'Only a task in a project that works by stages can have an internal blocker.',
  subtask: 'A subtask has no internal blocker of its own. Raise it on its task.',
  ended: 'This task has ended, so nothing on it can be blocked.',
  byAgent: 'An internal blocker is raised by an agent that needs something from a person.',
  byPerson: 'An internal blocker is cleared by a person, once what was missing is there.',
  already: 'This already has an internal blocker on it. Add to its comment instead.',
  noOwner: 'This project’s owner can’t be given work on it, so there is nobody to raise it to.',
  saysWhat: 'Say what is missing.',
  saysMissed: 'Say what planning missed, to clear it.',
  cleared: 'This internal blocker has already been cleared.',
} as const

/** Whether a body says anything: a comment with no words is no comment. */
function hasWords(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false
  const node = body as { text?: unknown; content?: unknown; type?: unknown }
  if (typeof node.text === 'string' && node.text.trim()) return true
  /* A mention or a picture says something too. */
  if (node.type === 'mention' || node.type === 'image' || node.type === 'file') return true
  return Array.isArray(node.content) && node.content.some(hasWords)
}

export type InternalBlockerRow = {
  id: string
  task_id: string
  issue_id: string | null
  issue_title: string | null
  raised_by: string
  raised_by_name: string | null
  raised_at: string
  hand_back_to: string
  /** What is missing, pinned to the top of the task — null if that comment was taken away. */
  comment: { id: string; body: unknown } | null
  cleared_by: string | null
  cleared_at: string | null
}

/** A task's internal blockers still on, oldest first; or one marker, by its id, on or cleared. */
export async function blockersOn(tx: Tx, of: { task: string } | { blocker: string }): Promise<InternalBlockerRow[]> {
  const task = 'task' in of ? of.task : null
  const blocker = 'blocker' in of ? of.blocker : null
  const rows = await tx<
    (Omit<InternalBlockerRow, 'raised_at' | 'cleared_at' | 'comment'> & {
      raised_at: Date
      cleared_at: Date | null
      comment_id: string | null
      comment_body: unknown
    })[]
  >`
    select b.id, b.task_id, b.issue_id, i.title as issue_title, b.raised_by, a.name as raised_by_name, b.raised_at,
           b.hand_back_to, c.id as comment_id, c.body as comment_body, b.cleared_by, b.cleared_at
    from internal_blocker b
    left join task_issue i on i.id = b.issue_id
    left join actor a on a.id = b.raised_by
    left join comment c on c.id = b.comment_id and c.deleted_at is null
    where (${task}::uuid is null or (b.task_id = ${task}::uuid and b.cleared_at is null))
      and (${blocker}::uuid is null or b.id = ${blocker}::uuid)
    order by b.raised_at, b.id`
  return rows.map(({ comment_id, comment_body, raised_at, cleared_at, ...b }) => ({
    ...b,
    raised_at: raised_at.toISOString(),
    cleared_at: cleared_at ? cleared_at.toISOString() : null,
    comment: comment_id ? { id: comment_id, body: comment_body } : null,
  }))
}

/** Given to somebody, as a task given to them is told: the PM agent woken, a person told. */
async function handTo(tx: Tx, ctx: AuthContext, taskId: string, to: string): Promise<void> {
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

/** Who somebody is, by name, as a task's history says who it was given to. */
async function nameOf(tx: Tx, id: string): Promise<string> {
  const [a] = await tx<{ name: string }[]>`select name from actor where id = ${id}`
  return a?.name ?? ''
}

/** The task, or its issue, given to one person or agent. */
async function giveTo(tx: Tx, ctx: AuthContext, on: { task: string; issue: string | null; project: string }, to: string) {
  if (on.issue) {
    await tx`update task_issue set assignee_id = ${to} where id = ${on.issue}`
    await owed(tx, ctx, on.project, on.issue)
  } else {
    await tx`update task set assignee_ids = array[${to}]::uuid[], updated_at = now() where id = ${on.task}`
  }
}

const Raise = z.object({
  body: RichBody,
  /* The issue of this task it is on; none for the task itself. */
  issue_id: z.uuid().nullish(),
})

type TaskHere = {
  author_id: string
  project_id: string
  parent_id: string | null
  work_model: boolean
  owner_id: string | null
  stage: TaskStage | null
}

internalBlockers.post('/tasks/:id/internal-blockers', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = Raise.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const d = body.data
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [t] = await tx<TaskHere[]>`
      select t.author_id, t.project_id, t.parent_id, p.work_model, p.owner_id, l.stage
      from task t join project p on p.id = t.project_id left join task_list l on l.id = t.list_id
      where t.id = ${id} and t.deleted_at is null
      for update of t`
    if (!t) return 'missing' as const
    if (!mayEdit(ctx, t.author_id, t.project_id) || !allow(ctx, 'content.create', { inProject: true })) return 'forbidden' as const
    if (!t.work_model) return BLOCKER_WORDS.notSwitched
    if (t.parent_id) return BLOCKER_WORDS.subtask
    if (t.stage === 'done' || t.stage === 'rejected' || t.stage === 'canceled') return BLOCKER_WORDS.ended
    if (!ctx.agent) return BLOCKER_WORDS.byAgent
    if (!hasWords(d.body)) return BLOCKER_WORDS.saysWhat
    const [issue] = d.issue_id
      ? await tx<{ id: string; title: string }[]>`
          select id, title from task_issue where id = ${d.issue_id} and task_id = ${id} for update`
      : []
    if (d.issue_id && !issue) return 'missing' as const
    const [on] = await tx`
      select 1 from internal_blocker
      where task_id = ${id} and cleared_at is null
        and ${issue ? tx`issue_id = ${issue.id}` : tx`issue_id is null`}`
    if (on) return BLOCKER_WORDS.already
    const owner = t.owner_id
    if (!owner || !(await assigneesBelong(tx, ctx, t.project_id, [owner]))) return BLOCKER_WORDS.noOwner
    const said = await addComment(ctx, 'task', id, t.project_id, d.body, null, null, null, null, tx)
    if (!said || typeof said !== 'object') return 'forbidden' as const
    const blockerId = uuidv7()
    await tx`
      insert into internal_blocker (id, workspace_id, project_id, task_id, issue_id, raised_by, comment_id, hand_back_to)
      values (${blockerId}, ${ctx.workspaceId}, ${t.project_id}, ${id}, ${issue?.id ?? null}, ${ctx.actorId}, ${said.id}, ${ctx.actorId})`
    await giveTo(tx, ctx, { task: id, issue: issue?.id ?? null, project: t.project_id }, owner)
    await record(tx, ctx, 'task.update', {
      projectId: t.project_id,
      objectType: 'task',
      objectId: id,
      meta: { internal_blocker: 'raised', ...(issue ? { blocker_issue: issue.title } : {}), given_to: await nameOf(tx, owner) },
    })
    await handTo(tx, ctx, id, owner)
    const [made] = await blockersOn(tx, { blocker: blockerId })
    return { internal_blocker: made! }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return c.json(done, 201)
})

const Clear = z.object({ body: RichBody })

internalBlockers.post('/internal-blockers/:id/clear', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = Clear.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [b] = await tx<
      {
        task_id: string
        issue_id: string | null
        issue_title: string | null
        project_id: string
        author_id: string
        hand_back_to: string
        cleared_at: Date | null
        stage: TaskStage | null
      }[]
    >`
      select b.task_id, b.issue_id, i.title as issue_title, b.project_id, t.author_id, b.hand_back_to, b.cleared_at, l.stage
      from internal_blocker b join task t on t.id = b.task_id left join task_issue i on i.id = b.issue_id
        left join task_list l on l.id = t.list_id
      where b.id = ${id} and t.deleted_at is null
      for update of b, t`
    if (!b) return 'missing' as const
    if (!mayEdit(ctx, b.author_id, b.project_id) || !allow(ctx, 'content.create', { inProject: true })) return 'forbidden' as const
    if (b.cleared_at) return BLOCKER_WORDS.cleared
    if (ctx.agent) return BLOCKER_WORDS.byPerson
    if (!hasWords(body.data.body)) return BLOCKER_WORDS.saysMissed
    const said = await addComment(ctx, 'task', b.task_id, b.project_id, body.data.body, null, null, null, null, tx)
    if (!said || typeof said !== 'object') return 'forbidden' as const
    await tx`
      update internal_blocker set cleared_by = ${ctx.actorId}, cleared_at = now(), closing_comment_id = ${said.id}
      where id = ${id}`
    /* Back to the agent that raised it, while it can still be given work
       here — and not when the task has ended meanwhile: nothing is left
       for the agent to do, so it is neither given it nor woken. */
    const ended = b.stage === 'done' || b.stage === 'rejected' || b.stage === 'canceled'
    const back = !ended && (await assigneesBelong(tx, ctx, b.project_id, [b.hand_back_to])) ? b.hand_back_to : null
    if (back) await giveTo(tx, ctx, { task: b.task_id, issue: b.issue_id, project: b.project_id }, back)
    await record(tx, ctx, 'task.update', {
      projectId: b.project_id,
      objectType: 'task',
      objectId: b.task_id,
      meta: {
        internal_blocker: 'cleared',
        ...(b.issue_title ? { blocker_issue: b.issue_title } : {}),
        ...(back ? { given_to: await nameOf(tx, back) } : {}),
      },
    })
    if (back) await handTo(tx, ctx, b.task_id, back)
    const [cleared] = await blockersOn(tx, { blocker: id })
    return { internal_blocker: cleared! }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return c.json(done)
})

/** How many weeks a project's count goes back. */
const WEEKS = 12

/**
 * A project's internal blockers over time: how many were raised each week,
 * the last twelve weeks oldest first, each week starting on its Monday;
 * how many are on now, and how many were ever raised. Each one means
 * planning missed something, so the count says whether planning is getting
 * better.
 */
internalBlockers.get('/projects/:projectId/internal-blockers', async (c) => {
  const ctx = c.get('ctx')
  const projectId = c.req.param('projectId')
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    if (!(await isInProject(tx, projectId))) return null
    const weeks = await tx<{ week: string; raised: number }[]>`
      select to_char(w, 'YYYY-MM-DD') as week, count(b.id)::int as raised
      from generate_series(date_trunc('week', now()) - ${WEEKS - 1}::int * interval '1 week', date_trunc('week', now()), interval '1 week') w
      left join internal_blocker b on b.project_id = ${projectId} and date_trunc('week', b.raised_at) = w
      group by w order by w`
    const [all] = await tx<{ raised: number; open: number }[]>`
      select count(*)::int as raised, count(*) filter (where cleared_at is null)::int as open
      from internal_blocker where project_id = ${projectId}`
    return { weeks, raised: all?.raised ?? 0, open: all?.open ?? 0 }
  })
  if (!done) return c.json(missing, 404)
  return c.json(done)
})
