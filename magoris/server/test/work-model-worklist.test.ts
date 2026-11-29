import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { addPerson, bearerFor, closeDb, makeOwner } from './helpers.js'

/*
 * The work model's seventh part (ovsw/ai-business-os#187 of #179): the
 * owner's worklist. Everything assigned to the reader in switched
 * projects, grouped in this order: internal blockers, Internal Review,
 * Triage and Planning, work they build themselves; filtered and sorted by
 * project and by reason; and work built by hand saying whether it had to
 * be them or was only not set up yet. Driven from outside, through the
 * HTTP app, and read back the way the screen reads it.
 */

const owner = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

after(async () => {
  await owner.end()
  await closeRealtime()
  await closeDb()
})

const call = (method: string, path: string, token: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

const json = async <T>(r: Response | Promise<Response>): Promise<T> => (await (await r).json()) as T

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

type Item = {
  kind: 'task' | 'issue'
  reason: string
  task_id: string
  task_title: string
  task_stage: string | null
  issue_id: string | null
  issue_title: string | null
  issue_stage: string | null
  project_id: string
  project_name: string
  internal_blocker_id: string | null
  why_me: string | null
  waits_on_client: boolean
}

const worklist = async (token: string, query = '') => {
  const r = await call('GET', `/my/worklist${query}`, token)
  assert.equal(r.status, 200, await r.clone().text())
  return ((await r.json()) as { items: Item[] }).items
}
/** What a row says: a task by its title, an issue as its task's title and its own. */
const said = (items: Item[]) => items.map((i) => [i.reason, i.issue_title ? `${i.task_title} / ${i.issue_title}` : i.task_title])

const make = async (token: string, p: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/projects/${p}/tasks`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { id: string }).id
}
const move = async (token: string, task: string, body: Record<string, unknown>) =>
  assert.equal((await call('PATCH', `/tasks/${task}`, token, body)).status, 200, JSON.stringify(body))
const issueOn = async (token: string, task: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/tasks/${task}/issues`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { issue: { id: string } }).issue.id
}
/** The comment a task with no issues needs to go to Internal Review: one that links its result. */
const linked = async (token: string, task: string) =>
  assert.equal((await call('POST', `/tasks/${task}/comments`, token, { body: doc('Done: https://example.com/result') })).status, 201)
const raise = async (token: string, task: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/tasks/${task}/internal-blockers`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { internal_blocker: { id: string } }).internal_blocker.id
}

async function switched(token: string, name: string): Promise<{ p: string; at: Record<string, string> }> {
  const r = await call('POST', '/projects', token, { name })
  assert.equal(r.status, 201)
  const p = ((await r.json()) as { id: string }).id
  const s = await call('POST', `/projects/${p}/work-model`, token)
  assert.equal(s.status, 200)
  return { p, at: ((await s.json()) as { lists: Record<string, string> }).lists }
}

/** An agent on the project, with its own token. */
async function agentOn(token: string, p: string, name: string): Promise<{ id: string; token: string }> {
  const made = await call('POST', '/agents', token, { name, project_ids: [p], reach: 'webhook', url: 'https://93.184.215.14/hook' })
  assert.equal(made.status, 201, await made.clone().text())
  const a = (await made.json()) as { agent_id: string; token: string }
  return { id: a.agent_id, token: a.token }
}

test('the worklist groups what is on the owner: internal blockers, Internal Review, Triage and Planning, then work they build', async () => {
  const me = await makeOwner()
  const { p: alpha, at } = await switched(me.token, 'Alpha')
  const pm = await agentOn(me.token, alpha, 'PM')

  // Work they build: a tiny task, and an issue of a bigger task. The bigger
  // task itself is built through its issues, so it is not listed; its other
  // issue is the PM agent's.
  const byHand = await make(me.token, alpha, { title: 'Rename the footer link' })
  await move(me.token, byHand, { list_id: at.planning, size: 'tiny' })
  await move(me.token, byHand, { list_id: at.planned })
  const checkout = await make(me.token, alpha, { title: 'Checkout' })
  await move(me.token, checkout, { list_id: at.planning, size: 'medium' })
  await issueOn(me.token, checkout, { title: 'Cart', stage: 'to_build', assignee_id: me.ctx.actorId })
  const payment = await issueOn(me.token, checkout, { title: 'Payment', stage: 'to_build', assignee_id: pm.id })
  await move(me.token, checkout, { list_id: at.planned })

  // Internal blockers: one on a task the PM agent was building, one on the
  // agent's issue. Each is the owner's now.
  const chore = await make(me.token, alpha, { title: 'Update the logo' })
  await move(me.token, chore, { list_id: at.planning, size: 'tiny' })
  await move(me.token, chore, { list_id: at.planned, assignee_ids: [pm.id] })
  const onChore = await raise(pm.token, chore, { body: doc('Which logo file?') })
  const onPayment = await raise(pm.token, checkout, { body: doc('I need the Stripe login.'), issue_id: payment })

  // Internal Review, Planning and Triage: stages that are always the owner's.
  const review = await make(me.token, alpha, { title: 'Contact form' })
  await move(me.token, review, { list_id: at.planning, size: 'tiny' })
  await move(me.token, review, { list_id: at.planned, assignee_ids: [pm.id] })
  await linked(me.token, review)
  await move(me.token, review, { list_id: at.internal_review })
  const plan = await make(me.token, alpha, { title: 'Blog' })
  await move(me.token, plan, { list_id: at.planning, size: 'large' })
  await make(me.token, alpha, { title: 'New request' })

  // Not on it: work that has ended, work on somebody else, work in a
  // project that works as before.
  const dropped = await make(me.token, alpha, { title: 'Old idea' })
  await move(me.token, dropped, { list_id: at.planning, size: 'small' })
  await move(me.token, dropped, { list_id: at.canceled, reason: 'Not wanted' })
  const theirs = await make(me.token, alpha, { title: 'Agent’s chore' })
  await move(me.token, theirs, { list_id: at.planning, size: 'tiny' })
  await move(me.token, theirs, { list_id: at.planned, assignee_ids: [pm.id] })
  // A task in Client Review waits on the client, and so do its issues.
  const gallery = await make(me.token, alpha, { title: 'Gallery' })
  await move(me.token, gallery, { list_id: at.planning, size: 'medium' })
  await issueOn(me.token, gallery, { title: 'Lightbox', stage: 'to_build', assignee_id: me.ctx.actorId })
  await move(me.token, gallery, { list_id: at.planned })
  /* Put in Client Review as it stands: getting there through the reviews (#186) would build its issue. */
  await owner`update task set list_id = ${at.client_review!} where id = ${gallery}`
  const plainProject = ((await json<{ id: string }>(call('POST', '/projects', me.token, { name: 'As before' }))) as { id: string }).id
  await make(me.token, plainProject, { title: 'Ordinary task', assignee_id: me.ctx.actorId })

  const items = await worklist(me.token)
  assert.deepEqual(said(items), [
    ['internal_blocker', 'Checkout / Payment'],
    ['internal_blocker', 'Update the logo'],
    ['internal_review', 'Contact form'],
    ['triage_planning', 'Blog'],
    ['triage_planning', 'New request'],
    ['build', 'Rename the footer link'],
    ['build', 'Checkout / Cart'],
  ])
  // A blocked row names its blocker; the rest say their stage.
  const byTitle = Object.fromEntries(items.map((i) => [i.issue_title ?? i.task_title, i]))
  assert.equal(byTitle['Update the logo']!.internal_blocker_id, onChore)
  assert.equal(byTitle.Payment!.internal_blocker_id, onPayment)
  assert.equal(byTitle.Payment!.kind, 'issue')
  assert.equal(byTitle.Payment!.issue_stage, 'to_build')
  assert.equal(byTitle['Contact form']!.task_stage, 'internal_review')
  assert.equal(byTitle['New request']!.task_stage, 'triage')
  assert.equal(byTitle['Rename the footer link']!.waits_on_client, false)

  // The PM agent's own worklist is the work on it, and nothing of the owner's.
  assert.deepEqual(said(await worklist(pm.token)), [['build', 'Agent’s chore']])

  // My tasks is as it was: it still lists the task of the project that works as before.
  const mine = await json<{ tasks: { title: string }[] }>(call('GET', '/my/tasks?tab=assigned', me.token))
  assert.ok(mine.tasks.some((t) => t.title === 'Ordinary task'))
})

test('the worklist is filtered and sorted by project and by reason', async () => {
  const me = await makeOwner()
  const { p: alpha, at: a } = await switched(me.token, 'Alpha')
  const { p: beta, at: b } = await switched(me.token, 'Beta')

  const tiny = async (p: string, at: Record<string, string>, title: string, to: string) => {
    const id = await make(me.token, p, { title })
    await move(me.token, id, { list_id: at.planning, size: 'tiny' })
    if (to !== 'planning') await move(me.token, id, { list_id: at.planned })
    if (to === 'internal_review') {
      await linked(me.token, id)
      await move(me.token, id, { list_id: at.internal_review })
    }
    return id
  }
  await tiny(beta, b, 'Beta review', 'internal_review')
  await tiny(beta, b, 'Beta build', 'planned')
  await tiny(alpha, a, 'Alpha planning', 'planning')
  await tiny(alpha, a, 'Alpha build', 'planned')

  // By reason, the default: the groups first, then the project.
  assert.deepEqual(said(await worklist(me.token)), [
    ['internal_review', 'Beta review'],
    ['triage_planning', 'Alpha planning'],
    ['build', 'Alpha build'],
    ['build', 'Beta build'],
  ])
  // By project: each project's own, in the order of the groups.
  assert.deepEqual(said(await worklist(me.token, '?sort=project')), [
    ['triage_planning', 'Alpha planning'],
    ['build', 'Alpha build'],
    ['internal_review', 'Beta review'],
    ['build', 'Beta build'],
  ])
  // One reason, one project, or both.
  assert.deepEqual(said(await worklist(me.token, '?reason=build')), [
    ['build', 'Alpha build'],
    ['build', 'Beta build'],
  ])
  assert.deepEqual(said(await worklist(me.token, `?project=${beta}`)), [
    ['internal_review', 'Beta review'],
    ['build', 'Beta build'],
  ])
  assert.deepEqual(said(await worklist(me.token, `?project=${alpha}&reason=triage_planning`)), [['triage_planning', 'Alpha planning']])
  // A reason or a sort that is not one is refused, not ignored.
  assert.equal((await call('GET', '/my/worklist?reason=lunch', me.token)).status, 400)
  assert.equal((await call('GET', '/my/worklist?sort=colour', me.token)).status, 400)
  assert.equal((await call('GET', '/my/worklist?project=nope', me.token)).status, 400)

  // A project somebody cannot see is nothing on their worklist.
  const sam = await addPerson(me.ctx, me.workspaceId, 'member', [alpha])
  const samToken = await bearerFor(sam.actorId, me.workspaceId)
  assert.deepEqual(await worklist(samToken, `?project=${beta}`), [])
})

test('work built by hand says whether it had to be them or was not set up yet, and the worklist shows the second kind', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Automate')

  const footer = await make(me.token, p, { title: 'Footer copy' })
  await move(me.token, footer, { list_id: at.planning, size: 'tiny' })
  await move(me.token, footer, { list_id: at.planned })
  const login = await make(me.token, p, { title: 'Login' })
  await move(me.token, login, { list_id: at.planning, size: 'small' })
  const form = await issueOn(me.token, login, { title: 'Form', stage: 'to_build', assignee_id: me.ctx.actorId })
  const errors = await issueOn(me.token, login, { title: 'Errors', stage: 'to_build', assignee_id: me.ctx.actorId })
  await move(me.token, login, { list_id: at.planned })

  // Not said yet, until it is.
  assert.deepEqual(
    (await worklist(me.token)).map((i) => i.why_me),
    [null, null, null],
  )
  const mark = (path: string, why: string | null) => call('PUT', path, me.token, { why_me: why })
  assert.deepEqual(await json(mark(`/tasks/${footer}/why-me`, 'not_set_up_yet')), { why_me: 'not_set_up_yet' })
  assert.equal((await mark(`/issues/${form}/why-me`, 'had_to_be_me')).status, 200)
  assert.equal((await mark(`/issues/${errors}/why-me`, 'not_set_up_yet')).status, 200)

  const byTitle = async (query = '') =>
    Object.fromEntries((await worklist(me.token, query)).map((i) => [i.issue_title ?? i.task_title, i.why_me]))
  assert.deepEqual(await byTitle(), { 'Footer copy': 'not_set_up_yet', Form: 'had_to_be_me', Errors: 'not_set_up_yet' })

  // The second kind on its own: what to automate next, finished or not.
  assert.deepEqual(await byTitle('?why_me=not_set_up_yet'), { 'Footer copy': 'not_set_up_yet', Errors: 'not_set_up_yet' })
  await move(me.token, footer, { list_id: at.canceled, reason: 'Done another way' })
  assert.deepEqual(await byTitle('?why_me=not_set_up_yet'), { 'Footer copy': 'not_set_up_yet', Errors: 'not_set_up_yet' })
  assert.deepEqual(await byTitle(), { Form: 'had_to_be_me', Errors: 'not_set_up_yet' })
  assert.deepEqual(await byTitle('?why_me=had_to_be_me'), { Form: 'had_to_be_me' })

  // Taken back.
  assert.equal((await mark(`/issues/${errors}/why-me`, null)).status, 200)
  assert.deepEqual(await byTitle('?why_me=not_set_up_yet'), { 'Footer copy': 'not_set_up_yet' })

  // Only one of the two, only in a switched project, only by whoever may change it.
  assert.equal((await mark(`/tasks/${footer}/why-me`, 'lazy')).status, 400)
  assert.equal((await call('GET', '/my/worklist?why_me=lazy', me.token)).status, 400)
  const plainProject = ((await json<{ id: string }>(call('POST', '/projects', me.token, { name: 'As before' }))) as { id: string }).id
  const plain = await make(me.token, plainProject, { title: 'Ordinary task', assignee_id: me.ctx.actorId })
  const refused = await mark(`/tasks/${plain}/why-me`, 'had_to_be_me')
  assert.equal(refused.status, 409)
  assert.match(((await refused.json()) as { error: { message: string } }).error.message, /works by stages/)
  const stranger = await makeOwner()
  assert.equal((await call('PUT', `/tasks/${footer}/why-me`, stranger.token, { why_me: 'had_to_be_me' })).status, 404)
  assert.equal((await call('PUT', `/issues/${form}/why-me`, stranger.token, { why_me: 'had_to_be_me' })).status, 404)
})
