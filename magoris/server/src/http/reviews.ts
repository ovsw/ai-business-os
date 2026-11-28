import { Hono } from 'hono'
import { z } from 'zod'
import { withActor } from '../db.js'
import type { AuthContext } from '../auth/context.js'
import { clientReviewOf } from '../blockers.js'
import { approve, merged, reopen, reviewed } from '../reviews.js'
import { forbidden, mayEdit, missing } from './objects.js'

/*
 * Internal Review, in a project switched to the work model
 * (ovsw/ai-business-os#186), Magoris's own and apart from Tuff's code.
 *
 * `POST /api/tasks/:id/review` is the owner's verdict on a task in Internal
 * Review: approved, to Client Review or skipping it, or sent back with the
 * fix it needs. `POST /api/tasks/:id/merged` is GitHub saying the task's
 * own pull request is merged, through the worker alone. What each does is
 * `server/src/reviews.ts`; the client's answer is recorded on the client
 * review blocker (`http/blockers.ts`).
 */

type Vars = { ctx: AuthContext }
export const reviews = new Hono<{ Variables: Vars }>()

const REVIEW_WORDS = {
  notSwitched: 'Only a task in a project that works by stages is reviewed.',
  notInReview: 'Only a task in Internal Review can be approved or sent back.',
  ownerOnly: 'Only the project’s owner approves or sends back a task in Internal Review.',
  needsClientReview: 'Add a client review blocker to the task to send it to Client Review.',
  saysFix: 'Say what needs fixing, to send it back.',
} as const

const Verdict = z.discriminatedUnion('verdict', [
  z.object({ verdict: z.literal('approved'), client_review: z.boolean() }),
  /* The fix, which is the new issue's title. */
  z.object({ verdict: z.literal('sent_back'), fix: z.string().trim().max(300) }),
])

reviews.post('/tasks/:id/review', async (c) => {
  const ctx = c.get('ctx')
  const id = c.req.param('id')
  const body = Verdict.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const d = body.data
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const t = await reviewed(tx, id)
    if (!t) return 'missing' as const
    if (!mayEdit(ctx, t.author_id, t.project_id)) return 'forbidden' as const
    if (!t.work_model || t.parent_id) return REVIEW_WORDS.notSwitched
    if (t.stage !== 'internal_review') return REVIEW_WORDS.notInReview
    if (ctx.viaGithub || ctx.viaImport || t.owner_id !== ctx.actorId) return REVIEW_WORDS.ownerOnly
    if (d.verdict === 'approved') {
      if (d.client_review && !(await clientReviewOf(tx, id))) return REVIEW_WORDS.needsClientReview
      await approve(tx, ctx, t, d.client_review)
    } else {
      if (!d.fix) return REVIEW_WORDS.saysFix
      await reopen(tx, ctx, t, d.fix, { sent_back: true })
    }
    const [now] = await tx<{ list_id: string | null; merge_due: string | null; assignee_ids: string[] }[]>`
      select list_id, merge_due, assignee_ids from task where id = ${id}`
    return { task: { id, stage: t.stage, ...now! } }
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  if (typeof done === 'string') return c.json({ error: { code: 'conflict', message: done } }, 409)
  return c.json(done)
})

/**
 * The task's own pull request merged into the default branch: GitHub's word
 * alone, through the worker (`githubWork.ts`), as the person who linked the
 * repository.
 */
const Merged = z.object({ merged_at: z.iso.datetime({ offset: true }).nullish() })

reviews.post('/tasks/:id/merged', async (c) => {
  const ctx = c.get('ctx')
  if (!ctx.viaGithub) return c.json(forbidden, 403)
  const id = c.req.param('id')
  /* When GitHub says it was merged, so a late word about an earlier pull request is told apart. */
  const body = Merged.safeParse(await c.req.json().catch(() => ({})))
  if (!body.success) return c.json({ error: { code: 'invalid' } }, 400)
  const at = body.data.merged_at ? new Date(body.data.merged_at) : undefined
  const done = await withActor(ctx.actorId, ctx.workspaceId, async (tx) => {
    const t = await reviewed(tx, id)
    if (!t) return 'missing' as const
    if (!mayEdit(ctx, t.author_id, t.project_id)) return 'forbidden' as const
    if (!t.work_model || t.parent_id) return 'ok' as const
    await merged(tx, ctx, t, at)
    return 'ok' as const
  })
  if (done === 'missing') return c.json(missing, 404)
  if (done === 'forbidden') return c.json(forbidden, 403)
  return c.body(null, 204)
})
