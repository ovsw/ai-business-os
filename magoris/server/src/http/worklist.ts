import { Hono } from 'hono'
import { z } from 'zod'
import { WhyMe, WorklistReason, type WorklistItem } from '@tracker/shared-schema'
import { withActor } from '../db.js'
import type { AuthContext } from '../auth/context.js'
import { forbidden, mayEdit, missing } from './objects.js'

/*
 * The owner's worklist, in projects switched to the work model
 * (ovsw/ai-business-os#187, the seventh part of #179), Magoris's own and
 * apart from Tuff's code.
 *
 * Everything assigned to the reader in switched projects, by why it is
 * theirs, in the order that frees the most work first: internal blockers
 * (an agent waits on them), Internal Review, Triage and Planning, then work
 * they build themselves. It is a view over what is assigned; it replaces
 * nothing, and the inbox stays as it is.
 *
 * `GET /api/my/worklist` reads it, filtered by `project` and by `reason`,
 * sorted by reason (the default) or by project. Work somebody built
 * themselves can say why — it had to be them, or it was only not set up
 * yet — with `PUT /api/tasks/:id/why-me` and `PUT /api/issues/:id/why-me`;
 * `?why_me=` lists the work that says it, finished or not, which is what
 * to automate next.
 */

type Vars = { ctx: AuthContext }
export const worklist = new Hono<{ Variables: Vars }>()

const WORKLIST_WORDS = {
  notSwitched: 'Only work in a project that works by stages can say why you built it yourself.',
} as const

/** Why something is on the worklist, in the order the worklist puts them. */
const REASONS = WorklistReason.options

const Asked = z.object({
  project: z.string().uuid().optional(),
  reason: WorklistReason.optional(),
  sort: z.enum(['reason', 'project']).optional(),
  why_me: WhyMe.optional(),
})

/** The most a worklist answers with. */
const MOST = 500

worklist.get('/my/worklist', async (c) => {
  const ctx = c.get('ctx')
  const asked = Asked.safeParse(c.req.query())
  if (!asked.success) return c.json({ error: { code: 'invalid' } }, 400)
  const { project, reason, sort, why_me } = asked.data
  const items = await withActor(ctx.actorId, ctx.workspaceId, (tx) => {
    /* Work that has ended is nobody's to do, and work in Client Review waits
       on the client — the task and its issues alike; work that says why it
       was built by hand is listed finished or not, as what to automate next. */
    const live = why_me ? tx`true` : tx`coalesce(l.stage, '') not in ('client_review', 'done', 'rejected', 'canceled')`
    /* A task is theirs for its internal blocker first, then for its stage.
       In Planned or Work Started it is work they build only when it has no
       issues (a tiny task): otherwise it is built through its issues, and
       those are listed for whoever they are on. Client Review waits on the
       client, not on them. */
    const taskReason = why_me
      ? tx`'build'::text`
      : tx`case
          when b.id is not null then 'internal_blocker'
          when l.stage = 'internal_review' then 'internal_review'
          when l.stage in ('triage', 'planning') then 'triage_planning'
          when l.stage in ('planned', 'work_started')
            and not exists (select 1 from task_issue x where x.task_id = t.id) then 'build'
        end::text`
    /* An issue: its internal blocker first; To Spec is planning; To Build
       and Building are building; Built is done with. */
    const issueReason = why_me
      ? tx`'build'::text`
      : tx`case
          when b.id is not null then 'internal_blocker'
          when i.stage = 'to_spec' then 'triage_planning'
          when i.stage in ('to_build', 'building') then 'build'
        end::text`
    const order =
      sort === 'project'
        ? tx`project_name, project_id, rank, task_number, kind desc, issue_at, issue_id`
        : tx`rank, project_name, project_id, task_number, kind desc, issue_at, issue_id`
    return tx<(WorklistItem & { rank: number; issue_at: Date | null })[]>`
      with mine as (
        select 'task'::text as kind, ${taskReason} as reason,
               t.id as task_id, t.number as task_number, t.title as task_title, l.stage as task_stage, t.size as task_size,
               null::uuid as issue_id, null::text as issue_title, null::text as issue_stage, null::int as issue_number,
               null::timestamptz as issue_at,
               p.id as project_id, p.name as project_name, p.key as project_key,
               b.id as internal_blocker_id, t.why_me, task_waits_on_client(t.id) as waits_on_client
        from task t
        /* Not a project put away, nor the sample: as My tasks reads it. */
        join project p on p.id = t.project_id and p.work_model and p.archived_at is null and not p.sample
        left join task_list l on l.id = t.list_id
        left join internal_blocker b on b.task_id = t.id and b.issue_id is null and b.cleared_at is null
        where t.workspace_id = ${ctx.workspaceId} and t.deleted_at is null
          and t.assignee_ids @> array[${ctx.actorId}]::uuid[]
          and ${live}
          ${why_me ? tx`and t.why_me = ${why_me}` : tx``}
          ${project ? tx`and p.id = ${project}` : tx``}
        union all
        select 'issue'::text as kind, ${issueReason} as reason,
               t.id, t.number, t.title, l.stage, t.size,
               i.id, i.title, i.stage, i.number, i.created_at,
               p.id, p.name, p.key,
               b.id, i.why_me, task_waits_on_client(t.id)
        from task_issue i
        join task t on t.id = i.task_id and t.deleted_at is null
        join project p on p.id = i.project_id and p.work_model and p.archived_at is null and not p.sample
        left join task_list l on l.id = t.list_id
        left join internal_blocker b on b.issue_id = i.id and b.cleared_at is null
        where i.workspace_id = ${ctx.workspaceId} and i.assignee_id = ${ctx.actorId}
          and ${live}
          ${why_me ? tx`and i.why_me = ${why_me}` : tx``}
          ${project ? tx`and p.id = ${project}` : tx``}
      )
      select *, array_position(${[...REASONS]}::text[], reason) as rank
      from mine
      where reason is not null ${reason ? tx`and reason = ${reason}` : tx``}
      order by ${order}
      limit ${MOST}`
  })
  return c.json({
    items: items.map(({ rank: _rank, issue_at: _at, ...item }) => item),
  })
})

const Mark = z.object({ why_me: WhyMe.nullable() })

/** Says why somebody built a task themselves, or takes that back. */
worklist.put('/tasks/:id/why-me', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = Mark.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [t] = await tx<{ author_id: string; project_id: string; work_model: boolean }[]>`
      select t.author_id, t.project_id, p.work_model
      from task t join project p on p.id = t.project_id
      where t.id = ${id} and t.deleted_at is null
      for update of t`
    if (!t) return 'missing' as const
    if (!mayEdit(ctx, t.author_id, t.project_id)) return 'forbidden' as const
    if (!t.work_model) return WORKLIST_WORDS.notSwitched
    await tx`update task set why_me = ${body.data.why_me} where id = ${id}`
    return { why_me: body.data.why_me }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return c.json(done)
})

/** Says why somebody built an issue themselves, or takes that back. */
worklist.put('/issues/:id/why-me', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = Mark.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const [i] = await tx<{ author_id: string; task_author_id: string; project_id: string; work_model: boolean }[]>`
      select i.author_id, t.author_id as task_author_id, i.project_id, p.work_model
      from task_issue i join task t on t.id = i.task_id join project p on p.id = i.project_id
      where i.id = ${id} and t.deleted_at is null
      for update of i`
    if (!i) return 'missing' as const
    /* As an issue is changed: by whoever may change its task, or it. */
    if (!mayEdit(ctx, i.task_author_id, i.project_id) && !mayEdit(ctx, i.author_id, i.project_id)) return 'forbidden' as const
    if (!i.work_model) return WORKLIST_WORDS.notSwitched
    await tx`update task_issue set why_me = ${body.data.why_me} where id = ${id}`
    return { why_me: body.data.why_me }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return c.json(done)
})
