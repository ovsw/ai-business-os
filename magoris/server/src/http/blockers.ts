import { Hono } from 'hono'
import { z } from 'zod'
import { v7 as uuidv7 } from 'uuid'
import { BlockerReach, BlockerStage, type TaskStage } from '@tracker/shared-schema'
import { withActor, type Tx } from '../db.js'
import { allowIn, type AuthContext } from '../auth/context.js'
import { blockersOf, clientReviewOf, heldNow, ordered, sayOnTasks, wakeFreed, type BlockerRow } from '../blockers.js'
import { taskStageFromIssues } from '../issues.js'
import { backToOwner, clientApproved, reopen, reviewed } from '../reviews.js'
import { forbidden, isInProject, mayEdit, missing } from './objects.js'

/*
 * External blockers, in a project switched to the work model
 * (ovsw/ai-business-os#184), Magoris's own and apart from Tuff's code.
 *
 * `POST /api/tasks/:id/blockers` raises one on a task, naming issues of it
 * or none to hold it wholly; `POST /api/blockers/:id/holds` has it hold
 * another task of the project too. `PATCH /api/blockers/:id` changes what
 * it says or moves it — To Spec, Ready to send, Scheduled (a call) or Sent
 * (async), then Solved, or Dropped with a reason. `POST
 * /api/blockers/:id/chases` writes a day it was chased. `GET
 * /api/projects/:id/blockers` is everything the project waits on, by stage
 * or by how overdue.
 *
 * Raising, solving and dropping say so in the thread of every task it
 * holds; chasing does not. Closing the last blocker that holds work wakes
 * the agent on it, and the task's stage is worked out again. What holding
 * stops is in `blockers.ts`.
 *
 * A blocker raised as a task's client review (#186) holds that one task and
 * no work: it is the ask to the client to look at it. Its task cannot enter
 * Client Review without it, and the client's answer is recorded on it —
 * `outcome` approved or changes wanted — which solves it and moves the task
 * on (`reviews.ts`).
 */

type Vars = { ctx: AuthContext }
export const blockers = new Hono<{ Variables: Vars }>()

const BLOCKER_WORDS = {
  notSwitched: 'Only a task in a project that works by stages has external blockers.',
  subtask: 'A subtask is held with its task. Add the blocker to its task.',
  ended: 'This task has ended, so nothing holds it.',
  notItsIssue: 'A blocker names issues of the task it holds.',
  closed: 'This blocker is closed.',
  holdsIt: 'This blocker already holds that task.',
  callOrAsync: 'A call is scheduled and an async ask is sent.',
  dropReason: 'Say why it is dropped.',
  reasonWithoutDrop: 'A reason goes with dropping a blocker.',
  notAsked: 'A blocker is chased once it has been sent or scheduled.',
  otherProject: 'A blocker holds tasks of its own project.',
  reviewWhole: 'A client review is of the whole task, so it names no issues.',
  reviewOnce: 'This task already has a client review blocker.',
  reviewOneTask: 'A client review is of one task, so it holds no other.',
  notReview: 'Only a client review blocker records the client’s answer.',
  notInClientReview: 'Its task is not in Client Review, so there is no answer to record yet.',
  reviewNeedsAnswer: 'Record the client’s answer, approved or changes wanted, to solve a client review.',
  reviewInProgress: 'Its task is in Client Review. Record the client’s answer instead of dropping it.',
  notOnMain: 'Its pull request isn’t merged to main yet, so the client can’t have seen it there. Record their approval once it is.',
  saysFix: 'Say what the client wants changed.',
  fixWithoutChanges: 'A fix goes with the client wanting changes.',
} as const

/* A day of the calendar: one that is not (2026-02-30) is refused here, not by the database. */
const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => {
    const at = new Date(`${d}T00:00:00Z`)
    return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === d
  })

type TaskHere = {
  author_id: string
  project_id: string
  parent_id: string | null
  work_model: boolean
  stage: TaskStage | null
  finished: boolean
}

/** The task a blocker is to hold, held for this transaction, and why it cannot be, if it cannot. */
async function holdable(tx: Tx, ctx: AuthContext, taskId: string, issueIds: string[]): Promise<TaskHere | string> {
  const [t] = await tx<TaskHere[]>`
    select t.author_id, t.project_id, t.parent_id, p.work_model, l.stage, t.completed_at is not null as finished
    from task t join project p on p.id = t.project_id left join task_list l on l.id = t.list_id
    where t.id = ${taskId} and t.deleted_at is null
    for update of t`
  if (!t) return 'missing'
  if (!mayEdit(ctx, t.author_id, t.project_id) || !allowIn(ctx, 'task.create', t.project_id)) return 'forbidden'
  if (!t.work_model) return BLOCKER_WORDS.notSwitched
  if (t.parent_id) return BLOCKER_WORDS.subtask
  if (t.finished || t.stage === 'done' || t.stage === 'rejected' || t.stage === 'canceled') return BLOCKER_WORDS.ended
  if (issueIds.length) {
    const [n] = await tx<{ n: number }[]>`
      select count(*)::int as n from task_issue where task_id = ${taskId} and id = any(${issueIds}::uuid[])`
    if (n?.n !== issueIds.length) return BLOCKER_WORDS.notItsIssue
  }
  return t
}

/** The task held, wholly or by these issues of it. */
async function hold(tx: Tx, ctx: AuthContext, blockerId: string, projectId: string, taskId: string, issueIds: string[]): Promise<void> {
  const ids: (string | null)[] = issueIds.length ? issueIds : [null]
  for (const issueId of ids) {
    await tx`
      insert into external_blocker_hold (blocker_id, workspace_id, project_id, task_id, issue_id)
      values (${blockerId}, ${ctx.workspaceId}, ${projectId}, ${taskId}, ${issueId})
      on conflict do nothing`
  }
}

const answer = (done: unknown, ok: (d: never) => Response, c: { json: (b: unknown, s?: number) => Response }) => {
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return ok(done as never)
}

const NewBlocker = z.object({
  /* Said for a client review unless given: "Client review for" the task. */
  needed: z.string().trim().min(1).max(500).optional(),
  from: z.string().trim().min(1).max(200),
  reach: BlockerReach,
  /* Raised To Spec unless it is ready to go out already. */
  stage: z.enum(['to_spec', 'ready_to_send']).optional(),
  /* The issues of the task it holds; none holds the whole task. */
  issue_ids: z.array(z.string().uuid()).max(50).optional(),
  /* The task's client review (#186). */
  client_review: z.boolean().optional(),
})

blockers.post('/tasks/:id/blockers', async (c) => {
  const ctx = c.get('ctx')
  const taskId = c.req.param('id')
  const body = NewBlocker.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const d = body.data
  const review = d.client_review === true
  if (!review && !d.needed) return c.json({ error: { code: 'invalid' } }, 400)
  const issueIds = [...new Set(d.issue_ids ?? [])]
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const t = await holdable(tx, ctx, taskId, issueIds)
    if (typeof t === 'string') return t
    if (review && issueIds.length) return BLOCKER_WORDS.reviewWhole
    /* One client review a task, asked of the task held above. */
    if (review && (await clientReviewOf(tx, taskId))) return BLOCKER_WORDS.reviewOnce
    const [title] = review && !d.needed ? await tx<{ title: string }[]>`select title from task where id = ${taskId}` : []
    const needed = d.needed ?? `Client review for ${title?.title ?? ''}`.slice(0, 500).trim()
    /* The owner's, as every ask to a client goes through them for now. */
    const [p] = await tx<{ owner_id: string | null }[]>`select owner_id from project where id = ${t.project_id}`
    const id = uuidv7()
    await tx`
      insert into external_blocker (id, workspace_id, project_id, author_id, needed, from_whom, reach, stage, assignee_id, client_review)
      values (${id}, ${ctx.workspaceId}, ${t.project_id}, ${ctx.actorId}, ${needed}, ${d.from}, ${d.reach},
              ${d.stage ?? 'to_spec'}, ${p?.owner_id ?? null}, ${review})`
    await hold(tx, ctx, id, t.project_id, taskId, issueIds)
    await sayOnTasks(tx, ctx, t.project_id, [taskId], {
      blocker_raised: needed,
      blocker_from: d.from,
      ...(review ? { client_review: true } : {}),
    })
    const [b] = await blockersOf(tx, { blocker: id })
    return { blocker: b! }
  })
  return answer(done, (d: { blocker: BlockerRow }) => c.json(d, 201), c)
})

const NewHold = z.object({
  task_id: z.string().uuid(),
  issue_ids: z.array(z.string().uuid()).max(50).optional(),
})

/** One blocker holding another task of its project, so the ask is made once. */
blockers.post('/blockers/:id/holds', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = NewHold.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const issueIds = [...new Set(body.data.issue_ids ?? [])]
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [b] = await tx<{ project_id: string; needed: string; from_whom: string; closed: boolean; client_review: boolean }[]>`
      select project_id, needed, from_whom, closed_at is not null as closed, client_review
      from external_blocker where id = ${id} for update`
    if (!b) return 'missing' as const
    const t = await holdable(tx, ctx, body.data.task_id, issueIds)
    if (typeof t === 'string') return t
    if (b.client_review) return BLOCKER_WORDS.reviewOneTask
    if (t.project_id !== b.project_id) return BLOCKER_WORDS.otherProject
    if (b.closed) return BLOCKER_WORDS.closed
    const [had] = await tx`select 1 from external_blocker_hold where blocker_id = ${id} and task_id = ${body.data.task_id} limit 1`
    if (had) return BLOCKER_WORDS.holdsIt
    await hold(tx, ctx, id, b.project_id, body.data.task_id, issueIds)
    await sayOnTasks(tx, ctx, b.project_id, [body.data.task_id], { blocker_raised: b.needed, blocker_from: b.from_whom })
    const [row] = await blockersOf(tx, { blocker: id })
    return { blocker: row! }
  })
  return answer(done, (d: { blocker: BlockerRow }) => c.json(d, 201), c)
})

const BlockerPatch = z
  .object({
    needed: z.string().trim().min(1).max(500).optional(),
    from: z.string().trim().min(1).max(200).optional(),
    reach: BlockerReach.optional(),
    stage: BlockerStage.optional(),
    asked_on: Day.nullable().optional(),
    /* Why, sent with a move to Dropped and with nothing else. */
    reason: z.string().trim().min(1).max(2000).optional(),
    /* The client's answer on a client review (#186), which solves it — with
       the fix, the new issue's title, when they want changes. Sent alone. */
    outcome: z.enum(['approved', 'changes']).optional(),
    fix: z.string().trim().min(1).max(300).optional(),
  })
  .refine((p) => Object.keys(p).length > 0)

type Here = {
  project_id: string
  author_id: string
  needed: string
  from_whom: string
  reach: z.infer<typeof BlockerReach>
  stage: z.infer<typeof BlockerStage>
  asked_on: Date | null
  closed: boolean
  sent_limit: number
  client_review: boolean
}

/**
 * A blocker changed or moved. Sending an async ask while the project
 * already has its limit in Sent goes through, and the answer warns. Solved
 * or Dropped closes it: the tasks it held say so, the agents on what it
 * freed are woken, and each task's stage is worked out again.
 */
blockers.patch('/blockers/:id', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = BlockerPatch.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const d = body.data
  if (d.outcome !== undefined && Object.keys(d).some((k) => k !== 'outcome' && k !== 'fix'))
    return c.json({ error: { code: 'invalid' } }, 400)
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [b] = await tx<Here[]>`
      select b.project_id, b.author_id, b.needed, b.from_whom, b.reach, b.stage, b.asked_on,
             b.closed_at is not null as closed, p.sent_limit, b.client_review
      from external_blocker b join project p on p.id = b.project_id
      where b.id = ${id}
      for update of b`
    if (!b) return 'missing' as const
    if (!mayEdit(ctx, b.author_id, b.project_id) || !allowIn(ctx, 'task.create', b.project_id)) return 'forbidden' as const
    if (b.closed) return BLOCKER_WORDS.closed
    if (d.fix !== undefined && d.outcome !== 'changes') return BLOCKER_WORDS.fixWithoutChanges
    /* A client review's own task, held for the transaction, and where it stands. */
    const reviewing = async () => {
      const [h] = await tx<{ task_id: string }[]>`select task_id from external_blocker_hold where blocker_id = ${id} limit 1`
      return h ? reviewed(tx, h.task_id) : null
    }
    if (d.outcome !== undefined) {
      if (!b.client_review) return BLOCKER_WORDS.notReview
      const t = await reviewing()
      if (!t || t.stage !== 'client_review') return BLOCKER_WORDS.notInClientReview
      if (d.outcome === 'changes' && !d.fix) return BLOCKER_WORDS.saysFix
      /* Not launched, the client looks at main: approved only once the merge there is through. */
      if (d.outcome === 'approved' && !t.launched && t.merge_due === 'main' && t.merged_at === null) return BLOCKER_WORDS.notOnMain
      await tx`update external_blocker set stage = 'solved', outcome = ${d.outcome}, closed_at = now() where id = ${id}`
      await sayOnTasks(tx, ctx, b.project_id, [t.id], { blocker_solved: b.needed, client_review: true, outcome: d.outcome })
      if (d.outcome === 'approved') await clientApproved(tx, ctx, t)
      else {
        await reopen(tx, ctx, t, d.fix!, { client_answer: 'changes' })
        await backToOwner(tx, ctx, t)
      }
      const [row] = await blockersOf(tx, { blocker: id })
      return { blocker: row! }
    }
    const stage = d.stage ?? b.stage
    if (b.client_review && stage === 'solved') return BLOCKER_WORDS.reviewNeedsAnswer
    if (b.client_review && stage === 'dropped' && (await reviewing())?.stage === 'client_review') return BLOCKER_WORDS.reviewInProgress
    const reach = d.reach ?? b.reach
    if ((reach === 'call' && stage === 'sent') || (reach === 'async' && stage === 'scheduled')) return BLOCKER_WORDS.callOrAsync
    if (stage === 'dropped' && !d.reason) return BLOCKER_WORDS.dropReason
    if (stage !== 'dropped' && d.reason !== undefined) return BLOCKER_WORDS.reasonWithoutDrop
    const closing = stage === 'solved' || stage === 'dropped'
    /* Asked the day it goes out, unless a day is said. */
    const goesOut = (stage === 'sent' || stage === 'scheduled') && stage !== b.stage
    const askedOn = d.asked_on !== undefined ? d.asked_on : goesOut && !b.asked_on ? new Date().toISOString().slice(0, 10) : undefined
    /* The asks already out, before this one joins them. */
    let warning: { in_sent: number; limit: number } | null = null
    if (stage === 'sent' && b.stage !== 'sent') {
      const [n] = await tx<{ n: number }[]>`
        select count(*)::int as n from external_blocker
        where project_id = ${b.project_id} and stage = 'sent' and reach = 'async' and closed_at is null and id <> ${id}`
      if ((n?.n ?? 0) >= b.sent_limit) warning = { in_sent: n!.n, limit: b.sent_limit }
    }
    const held = closing
      ? (await tx<{ task_id: string }[]>`select distinct task_id from external_blocker_hold where blocker_id = ${id}`).map((r) => r.task_id)
      : []
    /* The tasks it held, locked before what holds them is read: another
       blocker on them closing at the same time waits, and reads this one closed. */
    if (held.length) await tx`select id from task where id = any(${held}::uuid[]) order by id for update`
    const before = closing ? await heldNow(tx, held) : new Set<string>()
    await tx`
      update external_blocker set
        needed = ${d.needed ?? b.needed},
        from_whom = ${d.from ?? b.from_whom},
        reach = ${reach},
        stage = ${stage},
        asked_on = case when ${askedOn !== undefined} then ${askedOn ?? null}::date else asked_on end,
        dropped_reason = ${stage === 'dropped' ? d.reason! : null},
        closed_at = case when ${closing} then now() else null end
      where id = ${id}`
    if (closing) {
      const needed = d.needed ?? b.needed
      await sayOnTasks(
        tx,
        ctx,
        b.project_id,
        held,
        stage === 'solved' ? { blocker_solved: needed } : { blocker_dropped: needed, reason: d.reason },
      )
      await wakeFreed(tx, ctx, held, before, needed)
      /* Nothing holding it now, a task whose issues are all Built goes on to Internal Review. */
      for (const taskId of held) await taskStageFromIssues(tx, ctx, taskId)
    }
    const [row] = await blockersOf(tx, { blocker: id })
    return { blocker: row!, ...(warning ? { warning } : {}) }
  })
  return answer(done, (d: { blocker: BlockerRow }) => c.json(d), c)
})

/** A day it was chased — today unless said. Chasing is kept off the tasks' threads. */
blockers.post('/blockers/:id/chases', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = z.object({ on: Day.optional() }).safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const on = body.data.on ?? new Date().toISOString().slice(0, 10)
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [b] = await tx<{ project_id: string; author_id: string; stage: string; closed: boolean }[]>`
      select project_id, author_id, stage, closed_at is not null as closed from external_blocker where id = ${id} for update`
    if (!b) return 'missing' as const
    if (!mayEdit(ctx, b.author_id, b.project_id) || !allowIn(ctx, 'task.create', b.project_id)) return 'forbidden' as const
    if (b.closed) return BLOCKER_WORDS.closed
    if (b.stage !== 'sent' && b.stage !== 'scheduled') return BLOCKER_WORDS.notAsked
    await tx`update external_blocker set chased_on = chased_on || ${on}::date where id = ${id}`
    const [row] = await blockersOf(tx, { blocker: id })
    return { blocker: row! }
  })
  return answer(done, (d: { blocker: BlockerRow }) => c.json(d), c)
})

/**
 * Everything a project waits on from the client: its open blockers, by
 * stage — Ready to send ordered by how much work each holds — or by how
 * overdue (`?sort=overdue`). `?closed=1` adds the closed ones.
 */
blockers.get('/projects/:projectId/blockers', async (c) => {
  const ctx = c.get('ctx')
  const projectId = c.req.param('projectId')
  const by = c.req.query('sort') === 'overdue' ? 'overdue' : 'stage'
  const closed = c.req.query('closed') === '1'
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    if (!(await isInProject(tx, projectId))) return 'missing' as const
    const [p] = await tx<{ sent_limit: number }[]>`select sent_limit from project where id = ${projectId}`
    if (!p) return 'missing' as const
    const rows = await blockersOf(tx, { project: projectId }, closed)
    const open = ordered(
      rows.filter((r) => !r.closed_at),
      by,
    )
    const shut = rows.filter((r) => r.closed_at).sort((a, b) => b.closed_at!.localeCompare(a.closed_at!))
    const inSent = rows.filter((r) => !r.closed_at && r.stage === 'sent' && r.reach === 'async').length
    return { blockers: [...open, ...shut], sent_limit: p.sent_limit, in_sent: inSent }
  })
  return answer(done, (d: unknown) => c.json(d), c)
})
