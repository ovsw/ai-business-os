import { Hono } from 'hono'
import { z } from 'zod'
import { v7 as uuidv7 } from 'uuid'
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing'
import { TaskSize, WORK_MODEL_LISTS, type TaskStage } from '@tracker/shared-schema'
import { withActor, type Tx } from '../db.js'
import { allowIn, type AuthContext } from '../auth/context.js'
import { record } from './activity.js'
import { dropWithTask } from '../blockers.js'
import { linkMentionedObjects } from '../notify.js'
import { forbidden, isInProject, mayEdit, missing, subscribe } from './objects.js'
import { listRows } from './tasks.js'

/*
 * The work model's own endpoints (ovsw/ai-business-os#179, #181, #182), Magoris's
 * and apart from Tuff's code: switching a project to it, and turning one
 * request into several tasks in Planning. Moving a task between stages is
 * still `PATCH /api/tasks/:id`, which asks `stages.ts`.
 */

type Vars = { ctx: AuthContext }
export const workModel = new Hono<{ Variables: Vars }>()

type ListRow = { id: string; name: string; finishes: boolean; intake: boolean; stage: TaskStage | null; held: boolean }

/**
 * Switched on, inside a transaction already open. Each stage takes the
 * list it already has — the Triage for Triage, a list of the same name for
 * the rest, so the Done and Canceled a project starts with stay itself —
 * or a new one. The lists left over that never held a task go; the ones
 * that hold tasks stay, after the stages, for their tasks to be moved by
 * hand. Then the stages are put in order, first.
 */
async function switchOn(tx: Tx, ctx: AuthContext, projectId: string): Promise<void> {
  const lists = await tx<ListRow[]>`
    select l.id, l.name, l.finishes, l.intake, l.stage,
           exists (select 1 from task t where t.list_id = l.id) as held
    from task_list l
    where l.project_id = ${projectId} and l.deleted_at is null
    order by l.sort_key, l.id`
  const claimed = new Set<string>()
  const order: string[] = []
  for (const s of WORK_MODEL_LISTS) {
    const have =
      lists.find((l) => l.stage === s.stage) ??
      (s.stage === 'triage' ? lists.find((l) => l.intake && !l.stage) : undefined) ??
      lists.find((l) => !l.stage && !l.intake && !claimed.has(l.id) && l.name.trim().toLowerCase() === s.name.toLowerCase())
    if (have) {
      claimed.add(have.id)
      order.push(have.id)
      if (have.stage) continue
      await tx`
        update task_list set stage = ${s.stage}, name = ${s.name}, icon = ${s.icon}, finishes = ${s.finishes},
                             intake = ${s.stage === 'triage'}, updated_at = now()
        where id = ${have.id}`
      /* The tasks already in it follow, as `PATCH /lists/:id` has them do. */
      if (have.finishes !== s.finishes) {
        await tx`
          update task set completed_at = ${s.finishes ? tx`now()` : null}
          where list_id = ${have.id} and deleted_at is null
            and completed_at is ${s.finishes ? tx`null` : tx`not null`}`
      }
      continue
    }
    const id = uuidv7()
    await tx`
      insert into task_list (id, workspace_id, project_id, author_id, name, sort_key, icon, color, finishes, narrow, intake, stage)
      values (${id}, ${ctx.workspaceId}, ${projectId}, ${ctx.actorId}, ${s.name}, ${generateKeyBetween(null, null)},
              ${s.icon}, ${s.color}, ${s.finishes}, ${s.narrow}, ${s.stage === 'triage'}, ${s.stage})`
    order.push(id)
    claimed.add(id)
  }
  for (const l of lists) {
    if (claimed.has(l.id)) continue
    if (!l.held) {
      await tx`update task_list set deleted_at = now(), updated_at = now() where id = ${l.id}`
      await record(tx, ctx, 'list.delete', { projectId, meta: { list_id: l.id, moved: 0, into: null } })
      continue
    }
    order.push(l.id)
  }
  const keys = generateNKeysBetween(null, null, order.length)
  for (let i = 0; i < order.length; i++) {
    await tx`update task_list set sort_key = ${keys[i]!} where id = ${order[i]!}`
  }
  /* Whoever switches it owns it: Triage, Planning and Internal Review are
     their steps, and a task entering one is given to them (migration 318c). */
  await tx`update project set work_model = true, owner_id = ${ctx.actorId}, updated_at = now() where id = ${projectId}`
  /* A task given to several before the switch keeps its first: a switched
     project's task has one assignee (#182). */
  await tx`
    update task set assignee_ids = assignee_ids[1:1]
    where project_id = ${projectId} and cardinality(assignee_ids) > 1`
  /* A task with no size is medium, as one made in a switched project is
     (migration 334). Subtasks have no size. */
  await tx`
    update task set size = 'medium'
    where project_id = ${projectId} and parent_id is null and size is null and deleted_at is null`
  /* A task already in Triage, Planning or Internal Review is the owner's
     too, as one entering it is — while the owner can be given work here,
     as the trigger asks (migration 318c). Subtasks go where their task goes. */
  await tx`
    update task t set assignee_ids = array[${ctx.actorId}::uuid]
    from task_list l
    where l.id = t.list_id and t.project_id = ${projectId} and t.parent_id is null and t.deleted_at is null
      and l.stage in ('triage', 'planning', 'internal_review')
      and t.assignee_ids is distinct from array[${ctx.actorId}::uuid]
      and exists (
        select 1 from membership m
        where m.workspace_id = t.workspace_id and m.actor_id = ${ctx.actorId}
          and m.deleted_at is null and m.joined_at is not null
          and (m.role = 'owner' or exists (
            select 1 from project_member pm
            where pm.project_id = t.project_id and pm.actor_id = ${ctx.actorId} and pm.deleted_at is null)))`
  await record(tx, ctx, 'project.update', { projectId, meta: { work_model: true } })
}

/**
 * A project switched to the work model, by whoever runs its tools, by hand
 * — as Triage is switched. Once: a switched project stays switched, and
 * asking again changes nothing. Answers its lists' ids by stage.
 */
workModel.post('/projects/:projectId/work-model', async (c) => {
  const ctx = c.get('ctx')
  const projectId = c.req.param('projectId')
  if (ctx.viaMcp || ctx.viaGithub || ctx.viaImport || !allowIn(ctx, 'project.tools', projectId)) return c.json(forbidden, 403)
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    if (!(await isInProject(tx, projectId))) return 'missing' as const
    /* Held, so two presses at once switch it once. */
    const [p] = await tx<{ work_model: boolean }[]>`select work_model from project where id = ${projectId} for update`
    if (!p) return 'missing' as const
    const [busy] = await tx<{ on: boolean }[]>`select project_importing(${projectId}) as on`
    if (busy?.on) return 'importing' as const
    if (!p.work_model) await switchOn(tx, ctx, projectId)
    const stages = await tx<{ id: string; stage: TaskStage }[]>`
      select id, stage from task_list where project_id = ${projectId} and stage is not null and deleted_at is null`
    return Object.fromEntries(stages.map((s) => [s.stage, s.id]))
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'importing') {
    return c.json({ error: { code: 'conflict', message: 'This project is still being imported. Try again when it’s done.' } }, 409)
  }
  return c.json({ work_model: true, lists: done })
})

const SETTING_WORDS = {
  notSwitched: 'Only a project that works by stages has this setting.',
} as const

/**
 * A switched project's own settings, by whoever runs its tools: how many
 * asks it may have in Sent before sending one more warns (#184), and
 * whether its site is launched, which decides when a task's pull request is
 * merged (#186). Either or both.
 */
workModel.patch('/projects/:projectId/work-model', async (c) => {
  const ctx = c.get('ctx')
  const projectId = c.req.param('projectId')
  if (ctx.viaGithub || ctx.viaImport || !allowIn(ctx, 'project.tools', projectId)) return c.json(forbidden, 403)
  const body = z
    .object({ sent_limit: z.number().int().min(1).max(99).optional(), launched: z.boolean().optional() })
    .refine((p) => p.sent_limit !== undefined || p.launched !== undefined)
    .safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const d = body.data
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    if (!(await isInProject(tx, projectId))) return 'missing' as const
    const [p] = await tx<{ work_model: boolean; sent_limit: number; launched: boolean }[]>`
      select work_model, sent_limit, launched from project where id = ${projectId} for update`
    if (!p) return 'missing' as const
    if (!p.work_model) return 'plain' as const
    const sentLimit = d.sent_limit ?? p.sent_limit
    const launched = d.launched ?? p.launched
    const meta = {
      ...(sentLimit !== p.sent_limit ? { sent_limit: sentLimit } : {}),
      ...(launched !== p.launched ? { launched } : {}),
    }
    if (Object.keys(meta).length) {
      await tx`update project set sent_limit = ${sentLimit}, launched = ${launched}, updated_at = now() where id = ${projectId}`
      await record(tx, ctx, 'project.update', { projectId, meta })
    }
    return { sent_limit: sentLimit, launched }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'plain') return c.json({ error: { code: 'conflict', message: SETTING_WORDS.notSwitched } }, 409)
  return c.json(done)
})

/** "Split from STU-17.", the handle drawn as the task it names. */
const splitFrom = (from: { id: string; projectId: string; number: number; key: string; title: string }) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Split from ' },
        { type: 'taskref', attrs: { id: from.id, projectId: from.projectId, number: from.number, key: from.key, title: from.title } },
        { type: 'text', text: '.' },
      ],
    },
  ],
})

/* The tasks that replace it, each with its size. Its own size is not asked:
   it is closed, not accepted. An older screen that still sends one has it
   dropped, as any field this does not name. */
const Split = z.object({
  tasks: z
    .array(z.object({ title: z.string().trim().min(1).max(300), size: TaskSize }))
    /* Two at least: one task in place of one is a rename, not a split. */
    .min(2)
    .max(20),
})

const SPLIT_WORDS = {
  notSwitched: 'Only a task in a project that works by stages can be split.',
  notHere: 'Only a request in Triage or a task in Planning can be split.',
  subtask: 'A subtask can’t be split.',
} as const

/**
 * One request or task replaced by new tasks in Planning (#200). The new
 * tasks are made at the top of Planning in the order given, each with its
 * size and a line saying what it was split from. The original is closed:
 * moved to Canceled with the reason "Split into STU-17, STU-18", from
 * Triage too — the split's own move, not one by hand, which Triage would
 * refuse. A single new task is allowed: it replaces the original.
 */
workModel.post('/tasks/:id/split', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = Split.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [t] = await tx<
      {
        author_id: string
        project_id: string
        list_id: string | null
        parent_id: string | null
        number: number
        title: string
        key: string
        work_model: boolean
        stage: TaskStage | null
        list_name: string | null
      }[]
    >`
      select t.author_id, t.project_id, t.list_id, t.parent_id, t.number, t.title, p.key::text as key, p.work_model,
             l.stage, l.name as list_name
      from task t join project p on p.id = t.project_id left join task_list l on l.id = t.list_id
      where t.id = ${id} and t.deleted_at is null
      for update of t`
    if (!t) return 'missing' as const
    if (!mayEdit(ctx, t.author_id, t.project_id) || !allowIn(ctx, 'task.create', t.project_id)) return 'forbidden' as const
    if (!t.work_model) return SPLIT_WORDS.notSwitched
    if (t.parent_id) return SPLIT_WORDS.subtask
    if (t.stage !== 'triage' && t.stage !== 'planning') return SPLIT_WORDS.notHere
    const ends = await tx<{ id: string; name: string; stage: TaskStage }[]>`
      select id, name, stage from task_list
      where project_id = ${t.project_id} and stage in ('planning', 'canceled') and deleted_at is null`
    const planning = ends.find((l) => l.stage === 'planning')
    const canceled = ends.find((l) => l.stage === 'canceled')
    if (!planning || !canceled) return 'missing' as const
    const [top] = await tx<{ sort_key: string }[]>`
      select sort_key from task
      where project_id = ${t.project_id} and deleted_at is null and parent_id is null and list_id = ${planning.id}
      order by sort_key asc limit 1`
    /* The new tasks in the order given, all above what Planning already holds. */
    const keys = generateNKeysBetween(null, top?.sort_key ?? null, body.data.tasks.length)
    const from = splitFrom({ id, projectId: t.project_id, number: t.number, key: t.key, title: t.title })
    const made: { id: string; number: number }[] = []
    for (const [i, part] of body.data.tasks.entries()) {
      const partId = uuidv7()
      /* Made, it arrives in Triage as everything does (migration 318b);
         accepted into Planning in the same transaction, with its size. */
      await tx`
        insert into task (id, workspace_id, project_id, author_id, title, body, assignee_ids, sort_key)
        values (${partId}, ${ctx.workspaceId}, ${t.project_id}, ${ctx.actorId}, ${part.title},
                ${tx.json(from as never)}, ${[]}::uuid[], ${keys[i]!})`
      await tx`update task set list_id = ${planning.id}, size = ${part.size} where id = ${partId}`
      await subscribe(tx, ctx, 'task', partId)
      await linkMentionedObjects(tx, ctx, { type: 'task', id: partId }, from)
      await record(tx, ctx, 'task.create', {
        projectId: t.project_id,
        objectType: 'task',
        objectId: partId,
        meta: { split_from: id, size: part.size },
      })
      const [n] = await tx<{ number: number }[]>`select number from task where id = ${partId}`
      made.push({ id: partId, number: n!.number })
    }
    /* The original, closed: to the top of Canceled with the handles of what
       replaced it, as a cancel by hand writes it (`PATCH /api/tasks/:id`).
       The trigger stamps it finished; its subtasks go where it goes. */
    const reason = `Split into ${made.map((m) => `${t.key}-${m.number}`).join(', ')}`
    const [first] = await tx<{ sort_key: string }[]>`
      select sort_key from task
      where project_id = ${t.project_id} and deleted_at is null and parent_id is null and list_id = ${canceled.id}
      order by sort_key asc limit 1`
    await tx`
      update task set list_id = ${canceled.id}, sort_key = ${generateKeyBetween(null, first?.sort_key ?? null)},
                      canceled_reason = ${reason}, decided_at = now(), updated_at = now()
      where id = ${id}`
    const parts = await tx<{ id: string }[]>`
      update task set list_id = ${canceled.id} where parent_id = ${id} and deleted_at is null returning id`
    await dropWithTask(tx, ctx, t.project_id, id)
    await record(tx, ctx, 'task.update', {
      projectId: t.project_id,
      objectType: 'task',
      objectId: id,
      meta: { moved_to: canceled.name, moved_from: t.list_name, reason },
    })
    /* The original, its subtasks and the new tasks as the list draws them,
       so the screen that asked puts them in place rather than reading the
       project again. */
    const rows = await listRows(tx, ctx.actorId, { ids: [id, ...parts.map((s) => s.id), ...made.map((m) => m.id)] })
    return { tasks: made, rows, reason }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return c.json({ id, tasks: done.tasks, rows: done.rows, canceled_reason: done.reason }, 201)
})
