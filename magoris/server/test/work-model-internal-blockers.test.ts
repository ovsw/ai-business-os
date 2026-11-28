import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { closeDb, makeOwner } from './helpers.js'

/*
 * The work model's fifth part (ovsw/ai-business-os#185 of #179): internal
 * blockers. The PM agent raises one on a task or an issue with a comment
 * saying what is missing; that task or issue is given to the project's
 * owner and the comment is pinned to the top of the task; a person clears
 * it with a closing comment, and the task or issue goes back to the agent,
 * which is woken with the agent chain started again. Driven from outside,
 * through the HTTP app, and read back the way a screen or an agent reads it.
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
const naming = (id: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'mention', attrs: { id, label: 'x' } },
        { type: 'text', text: ' over to you' },
      ],
    },
  ],
})

type Blocker = {
  id: string
  task_id: string
  issue_id: string | null
  issue_title: string | null
  raised_by: string
  hand_back_to: string
  comment: { id: string; body: unknown } | null
  cleared_by: string | null
  cleared_at: string | null
}
type Issue = { id: string; title: string; stage: string; assignee_id: string | null }
type Read = {
  task: { id: string; assignee_ids: string[]; list_id: string | null }
  issues: Issue[]
  internal_blockers: Blocker[]
  comments: { id: string; body: unknown }[]
}

const read = (token: string, id: string) => json<Read>(call('GET', `/tasks/${id}`, token))
const make = async (token: string, p: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/projects/${p}/tasks`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { id: string }).id
}
const refusal = async (r: Response) => {
  assert.equal(r.status, 409, await r.clone().text())
  return ((await r.json()) as { error: { message: string } }).error.message
}
const raise = async (token: string, task: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/tasks/${task}/internal-blockers`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { internal_blocker: Blocker }).internal_blocker
}
const clear = (token: string, blocker: string, body: unknown) => call('POST', `/internal-blockers/${blocker}/clear`, token, { body })

async function switched(token: string, name: string): Promise<{ p: string; at: Record<string, string> }> {
  const r = await call('POST', '/projects', token, { name })
  assert.equal(r.status, 201)
  const p = ((await r.json()) as { id: string }).id
  const s = await call('POST', `/projects/${p}/work-model`, token)
  assert.equal(s.status, 200)
  return { p, at: ((await s.json()) as { lists: Record<string, string> }).lists }
}

/** An agent on the project, with a webhook to be woken through and its own token. */
async function agentOn(token: string, p: string, name: string): Promise<{ id: string; token: string }> {
  const made = await call('POST', '/agents', token, { name, project_ids: [p], reach: 'webhook', url: 'https://93.184.215.14/hook' })
  assert.equal(made.status, 201, await made.clone().text())
  const a = (await made.json()) as { agent_id: string; token: string }
  return { id: a.agent_id, token: a.token }
}

/** The agent's wake-ups for being given something, with the chain count each carried. */
const wakeups = (agent: string) =>
  owner<{ object_id: string; chain: string | null }[]>`
    select d.payload->>'object_id' as object_id, d.payload->>'chain' as chain
    from webhook_delivery d join webhook w on w.id = d.webhook_id
    where w.agent_id = ${agent} and d.event = 'agent.assigned' order by d.created_at, d.id`

test('an agent raises an internal blocker on a task, the owner gets it with the comment pinned, and clearing it hands it back and wakes the agent', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Blockers')
  const pm = await agentOn(me.token, p, 'PM')
  const other = await agentOn(me.token, p, 'Helper')

  // A tiny task in Planned, given to the PM agent to build.
  const task = await make(me.token, p, { title: 'Rename the pricing page' })
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planning, size: 'tiny' })).status, 200)
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planned, assignee_ids: [pm.id] })).status, 200)
  assert.deepEqual((await read(me.token, task)).task.assignee_ids, [pm.id])

  // The agent is stuck: it raises one, saying what is missing.
  const raised = await raise(pm.token, task, { body: doc('I need the new page name from the client.') })
  assert.equal(raised.raised_by, pm.id)
  assert.equal(raised.hand_back_to, pm.id)
  assert.equal(raised.issue_id, null)
  assert.equal(raised.cleared_at, null)

  // The task is the owner's now, and the comment is pinned to its top.
  let screen = await read(me.token, task)
  assert.deepEqual(screen.task.assignee_ids, [me.ctx.actorId])
  assert.equal(screen.internal_blockers.length, 1)
  assert.equal(screen.internal_blockers[0]!.id, raised.id)
  assert.match(JSON.stringify(screen.internal_blockers[0]!.comment?.body), /new page name/)
  // And it is a comment in the thread like any other.
  assert.ok(screen.comments.some((c) => c.id === raised.comment?.id))

  // Meanwhile another agent hands the PM agent something: one hop in its chain.
  assert.equal((await call('POST', `/tasks/${task}/comments`, other.token, { body: naming(pm.id) })).status, 201)
  const before = await owner<{ chain: string }[]>`
    select d.payload->>'chain' as chain from webhook_delivery d join webhook w on w.id = d.webhook_id
    where w.agent_id = ${pm.id} and d.event = 'agent.mentioned'`
  assert.deepEqual(
    before.map((d) => d.chain),
    ['1'],
  )

  // Clearing needs a closing comment that says what planning missed.
  assert.equal((await clear(me.token, raised.id, undefined)).status, 400)
  assert.match(await refusal(await clear(me.token, raised.id, doc('   '))), /planning missed/)
  // And it is a person's to clear, not the agent's own.
  assert.match(await refusal(await clear(pm.token, raised.id, doc('Done it myself'))), /cleared by a person/)
  const woken = (await wakeups(pm.id)).length

  const r = await clear(me.token, raised.id, doc('Planning missed that the page name was the client’s to choose. It is “Plans”.'))
  assert.equal(r.status, 200, await r.clone().text())
  const cleared = ((await r.json()) as { internal_blocker: Blocker }).internal_blocker
  assert.equal(cleared.cleared_by, me.ctx.actorId)
  assert.ok(cleared.cleared_at)

  // Handed back to the agent that raised it, nothing pinned any more.
  screen = await read(me.token, task)
  assert.deepEqual(screen.task.assignee_ids, [pm.id])
  assert.deepEqual(screen.internal_blockers, [])
  assert.ok(screen.comments.some((c) => /Plans/.test(JSON.stringify(c.body))))

  // And woken, as a person's act: the chain starts again.
  const wakes = await wakeups(pm.id)
  assert.equal(wakes.length, woken + 1)
  assert.deepEqual([wakes.at(-1)!.object_id, wakes.at(-1)!.chain], [task, '0'])

  // Once cleared, it stays cleared.
  assert.match(await refusal(await clear(me.token, raised.id, doc('Again'))), /already been cleared/)

  // Raising and clearing each wrote an entry in the task's thread, as who did it.
  const feed = await json<{ events: { action: string; actor_id: string; meta: Record<string, unknown> }[] }>(
    call('GET', `/activity?object=${task}`, me.token),
  )
  const said = feed.events.filter((e) => e.meta.internal_blocker).map((e) => [e.meta.internal_blocker, e.actor_id, e.meta.given_to])
  const [mine] = await owner<{ name: string }[]>`select name from actor where id = ${me.ctx.actorId}`
  assert.deepEqual(said.sort(), [
    ['cleared', me.ctx.actorId, 'PM'],
    ['raised', pm.id, mine!.name],
  ])
})

test('two internal blockers on two issues of one task do not interfere', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Two at once')
  const pm = await agentOn(me.token, p, 'PM')
  const task = await make(me.token, p, { title: 'Checkout' })
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planning, size: 'medium' })).status, 200)
  const issue = async (title: string) => {
    const r = await call('POST', `/tasks/${task}/issues`, me.token, { title, stage: 'to_build', assignee_id: pm.id })
    assert.equal(r.status, 201, await r.clone().text())
    return ((await r.json()) as { issue: Issue }).issue
  }
  const cart = await issue('Cart')
  const pay = await issue('Payment')
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planned })).status, 200)
  const taskBefore = (await read(me.token, task)).task.assignee_ids

  const onCart = await raise(pm.token, task, { body: doc('Which shipping rates?'), issue_id: cart.id })
  const onPay = await raise(pm.token, task, { body: doc('I need the Stripe login.'), issue_id: pay.id })
  assert.equal(onCart.issue_title, 'Cart')
  // One on each issue at a time.
  assert.match(
    await refusal(await call('POST', `/tasks/${task}/internal-blockers`, pm.token, { body: doc('And this'), issue_id: cart.id })),
    /already has an internal blocker/,
  )

  // Each issue is the owner's; the task itself is left as it was.
  let screen = await read(me.token, task)
  const given = () => Object.fromEntries(screen.issues.map((i) => [i.title, i.assignee_id]))
  assert.deepEqual(given(), { Cart: me.ctx.actorId, Payment: me.ctx.actorId })
  assert.deepEqual(screen.task.assignee_ids, taskBefore)
  assert.deepEqual(
    screen.internal_blockers.map((b) => b.issue_title),
    ['Cart', 'Payment'],
  )

  // Clearing one hands back only its issue; the other stays with the owner.
  assert.equal((await clear(me.token, onCart.id, doc('Planning missed the shipping rates. Flat 5.'))).status, 200)
  screen = await read(me.token, task)
  assert.deepEqual(given(), { Cart: pm.id, Payment: me.ctx.actorId })
  assert.deepEqual(
    screen.internal_blockers.map((b) => b.id),
    [onPay.id],
  )
  assert.deepEqual(screen.task.assignee_ids, taskBefore)
})

test('only an agent raises one, with words, on a task of a switched project that is still going', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Rules')
  const pm = await agentOn(me.token, p, 'PM')
  const task = await make(me.token, p, { title: 'Footer' })
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planning, size: 'tiny' })).status, 200)

  // Not a person: a person asks in a comment.
  assert.match(
    await refusal(await call('POST', `/tasks/${task}/internal-blockers`, me.token, { body: doc('Stuck') })),
    /raised by an agent/,
  )
  // Not without saying what is missing.
  assert.match(await refusal(await call('POST', `/tasks/${task}/internal-blockers`, pm.token, { body: doc(' ') })), /what is missing/)
  // Not on an issue of another task.
  const elsewhere = await make(me.token, p, { title: 'Header' })
  assert.equal((await call('PATCH', `/tasks/${elsewhere}`, me.token, { list_id: at.planning, size: 'small' })).status, 200)
  const r = await call('POST', `/tasks/${elsewhere}/issues`, me.token, { title: 'Logo' })
  const logo = ((await r.json()) as { issue: Issue }).issue
  assert.equal((await call('POST', `/tasks/${task}/internal-blockers`, pm.token, { body: doc('Stuck'), issue_id: logo.id })).status, 404)
  // Not on a subtask, nor on a task that has ended.
  const sub = await make(me.token, p, { title: 'Links', parent_id: task })
  assert.match(await refusal(await call('POST', `/tasks/${sub}/internal-blockers`, pm.token, { body: doc('Stuck') })), /subtask/)
  const ended = await make(me.token, p, { title: 'Nope' })
  assert.equal((await call('PATCH', `/tasks/${ended}`, me.token, { list_id: at.rejected, reason: 'Not ours' })).status, 200)
  assert.match(await refusal(await call('POST', `/tasks/${ended}/internal-blockers`, pm.token, { body: doc('Stuck') })), /ended/)

  // A project that has not been switched has none, and reads as before.
  const plain = (await json<{ id: string }>(call('POST', '/projects', me.token, { name: 'As before' }))).id
  const pmThere = await agentOn(me.token, plain, 'PM there')
  const old = await make(me.token, plain, { title: 'Old way' })
  assert.match(
    await refusal(await call('POST', `/tasks/${old}/internal-blockers`, pmThere.token, { body: doc('Stuck') })),
    /works by stages/,
  )
  assert.deepEqual((await read(me.token, old)).internal_blockers, [])

  // Somebody else's workspace sees none of it.
  const raised = await raise(pm.token, task, { body: doc('Which footer links?') })
  const stranger = await makeOwner()
  assert.equal((await clear(stranger.token, raised.id, doc('Mine now'))).status, 404)
  assert.equal((await call('POST', `/tasks/${task}/internal-blockers`, stranger.token, { body: doc('X') })).status, 404)
  assert.equal((await call('GET', `/projects/${p}/internal-blockers`, stranger.token)).status, 404)
})

test('one cleared on a task canceled meanwhile is cleared, and the task is neither handed back nor its agent woken', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Canceled meanwhile')
  const pm = await agentOn(me.token, p, 'PM')
  const task = await make(me.token, p, { title: 'Newsletter' })
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planning, size: 'tiny' })).status, 200)
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planned, assignee_ids: [pm.id] })).status, 200)
  const raised = await raise(pm.token, task, { body: doc('Which list do I send it to?') })
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.canceled, reason: 'The client dropped it' })).status, 200)
  const woken = (await wakeups(pm.id)).length

  const r = await clear(me.token, raised.id, doc('Planning missed that the client might drop it.'))
  assert.equal(r.status, 200, await r.clone().text())
  assert.ok(((await r.json()) as { internal_blocker: Blocker }).internal_blocker.cleared_at)
  const screen = await read(me.token, task)
  assert.equal(screen.task.list_id, at.canceled)
  assert.deepEqual(screen.task.assignee_ids, [me.ctx.actorId])
  assert.equal((await wakeups(pm.id)).length, woken)
})

test('a project counts its internal blockers over time', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Counting')
  const pm = await agentOn(me.token, p, 'PM')
  type Count = { weeks: { week: string; raised: number }[]; raised: number; open: number }
  const count = () => json<Count>(call('GET', `/projects/${p}/internal-blockers`, me.token))

  const none = await count()
  assert.equal(none.weeks.length, 12)
  assert.ok(none.weeks.every((w) => w.raised === 0))
  assert.deepEqual([none.raised, none.open], [0, 0])

  const ids: string[] = []
  for (const title of ['One', 'Two', 'Three']) {
    const t = await make(me.token, p, { title })
    assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.planning, size: 'tiny' })).status, 200)
    ids.push((await raise(pm.token, t, { body: doc(`Stuck on ${title}`) })).id)
  }
  assert.equal((await clear(me.token, ids[0]!, doc('Planning missed the copy.'))).status, 200)

  // One raised last month, cleared since: counted in its own week.
  await owner`update internal_blocker set raised_at = now() - interval '4 weeks' where id = ${ids[1]!}`

  const now = await count()
  assert.deepEqual([now.raised, now.open], [3, 2])
  assert.equal(now.weeks.at(-1)!.raised, 2)
  assert.equal(now.weeks.at(-5)!.raised, 1)
  assert.equal(
    now.weeks.reduce((n, w) => n + w.raised, 0),
    3,
  )
  // Weeks start on a Monday, oldest first.
  assert.ok(now.weeks.every((w) => new Date(`${w.week}T00:00:00Z`).getUTCDay() === 1))
  assert.ok(now.weeks[0]!.week < now.weeks.at(-1)!.week)
})
