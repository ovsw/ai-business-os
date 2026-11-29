import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { closeDb, makeOwner } from './helpers.js'

/*
 * The work model's fourth part (ovsw/ai-business-os#184 of #179): external
 * blockers — raised on a task, holding it wholly or by the issues they
 * name, holding more than one task; what holding stops; the Sent warning;
 * the project's list of what it waits on; the thread's entries; "Waiting
 * on client"; the agent woken when the last one closes; and canceling. What
 * GitHub does to a held issue is in `github.test.ts`, beside the fake
 * GitHub. Driven from outside, through the HTTP app, and read back the way
 * a screen or an agent reads it.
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

type Issue = { id: string; title: string; stage: string; assignee_id: string | null }
type Blocker = {
  id: string
  needed: string
  from: string
  reach: string
  stage: string
  assignee_id: string | null
  asked_on: string | null
  chased_on: string[]
  last_asked_on: string | null
  dropped_reason: string | null
  closed_at: string | null
  holds: { task_id: string; whole: boolean; issue_ids: string[] }[]
  work: number
}
type Read = { task: { id: string; list_id: string | null }; issues: Issue[]; blockers: Blocker[]; waits_on_client: boolean }
type Row = { id: string; list_id: string; waits_on_client?: boolean }

const read = (token: string, id: string) => json<Read>(call('GET', `/tasks/${id}`, token))
const make = async (token: string, p: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/projects/${p}/tasks`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { id: string }).id
}
const issueOn = async (token: string, task: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/tasks/${task}/issues`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { issue: Issue }).issue
}
const raise = async (token: string, task: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/tasks/${task}/blockers`, token, { reach: 'async', from: 'Acme', ...body })
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { blocker: Blocker }).blocker
}
const move = async (token: string, blocker: string, body: Record<string, unknown>) => {
  const r = await call('PATCH', `/blockers/${blocker}`, token, body)
  assert.equal(r.status, 200, await r.clone().text())
  return (await r.json()) as { blocker: Blocker; warning?: { in_sent: number; limit: number } }
}
const refusal = async (r: Response) => {
  assert.equal(r.status, 409, await r.clone().text())
  return ((await r.json()) as { error: { message: string } }).error.message
}
const thread = async (token: string, task: string) =>
  (await json<{ events: { meta: Record<string, unknown> }[] }>(call('GET', `/activity?object=${task}`, token))).events.map((e) => e.meta)

async function switched(token: string, name: string): Promise<{ p: string; at: Record<string, string> }> {
  const r = await call('POST', '/projects', token, { name })
  assert.equal(r.status, 201)
  const p = ((await r.json()) as { id: string }).id
  const s = await call('POST', `/projects/${p}/work-model`, token)
  assert.equal(s.status, 200)
  return { p, at: ((await s.json()) as { lists: Record<string, string> }).lists }
}

/** A task in Planned with these issues, all To Build; tiny when it has none. */
async function planned(token: string, p: string, at: Record<string, string>, title: string, issues: string[]) {
  const id = await make(token, p, { title })
  assert.equal((await call('PATCH', `/tasks/${id}`, token, { list_id: at.planning, size: issues.length ? 'medium' : 'tiny' })).status, 200)
  const made: Record<string, Issue> = {}
  for (const t of issues) made[t] = await issueOn(token, id, { title: t, stage: 'to_build' })
  assert.equal((await call('PATCH', `/tasks/${id}`, token, { list_id: at.planned })).status, 200)
  return { id, issues: made }
}

test('a blocker is raised on a task, holds it wholly or by the issues it names, and can hold more than one task', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Blockers')
  const home = await planned(me.token, p, at, 'Home page', ['Hero', 'Footer'])
  const about = await planned(me.token, p, at, 'About page', [])

  // Naming one issue of the task: it holds that one, and is the owner's.
  const photos = await raise(me.token, home.id, { needed: 'Brand photos', issue_ids: [home.issues.Hero!.id] })
  assert.equal(photos.stage, 'to_spec')
  assert.equal(photos.reach, 'async')
  assert.equal(photos.assignee_id, me.ctx.actorId)
  assert.deepEqual(
    photos.holds.map((h) => [h.task_id, h.whole, h.issue_ids]),
    [[home.id, false, [home.issues.Hero!.id]]],
  )
  // Naming none: the whole task.
  const copy = await raise(me.token, home.id, { needed: 'Final copy', from: 'Their writer', reach: 'call' })
  assert.deepEqual(
    copy.holds.map((h) => [h.whole, h.issue_ids]),
    [[true, []]],
  )
  // The same ask holding a second task, asked once.
  const r = await call('POST', `/blockers/${photos.id}/holds`, me.token, { task_id: about.id })
  assert.equal(r.status, 201, await r.clone().text())
  assert.deepEqual(
    ((await r.json()) as { blocker: Blocker }).blocker.holds.map((h) => [h.task_id, h.whole]),
    [
      [home.id, false],
      [about.id, true],
    ],
  )
  assert.match(await refusal(await call('POST', `/blockers/${photos.id}/holds`, me.token, { task_id: about.id })), /already holds/)
  // Both tasks read it.
  assert.deepEqual(
    (await read(me.token, about.id)).blockers.map((b) => b.needed),
    ['Brand photos'],
  )
  assert.deepEqual(
    (await read(me.token, home.id)).blockers.map((b) => b.needed),
    ['Brand photos', 'Final copy'],
  )

  // An issue of another task is not this task's to name; nor a subtask, an
  // ended task, or a project that works as before.
  assert.match(
    await refusal(
      await call('POST', `/tasks/${about.id}/blockers`, me.token, {
        needed: 'X',
        from: 'Y',
        reach: 'async',
        issue_ids: [home.issues.Footer!.id],
      }),
    ),
    /names issues of the task/,
  )
  const sub = await make(me.token, p, { title: 'Alt text', parent_id: home.id })
  assert.match(await refusal(await call('POST', `/tasks/${sub}/blockers`, me.token, { needed: 'X', from: 'Y', reach: 'async' })), /subtask/)
  const no = await make(me.token, p, { title: 'Nope' })
  assert.equal((await call('PATCH', `/tasks/${no}`, me.token, { list_id: at.rejected, reason: 'Not ours' })).status, 200)
  assert.match(await refusal(await call('POST', `/tasks/${no}/blockers`, me.token, { needed: 'X', from: 'Y', reach: 'async' })), /ended/)
  const plain = (await json<{ id: string }>(call('POST', '/projects', me.token, { name: 'As before' }))).id
  const old = await make(me.token, plain, { title: 'Old way' })
  assert.match(
    await refusal(await call('POST', `/tasks/${old}/blockers`, me.token, { needed: 'X', from: 'Y', reach: 'async' })),
    /works by stages/,
  )
  assert.deepEqual((await read(me.token, old)).blockers, [])
  assert.equal((await read(me.token, old)).waits_on_client, false)

  // Somebody else's workspace sees none of it.
  const other = await makeOwner()
  assert.equal((await call('PATCH', `/blockers/${photos.id}`, other.token, { stage: 'solved' })).status, 404)
  assert.equal((await call('POST', `/tasks/${home.id}/blockers`, other.token, { needed: 'X', from: 'Y', reach: 'async' })).status, 404)
  assert.equal((await call('GET', `/projects/${p}/blockers`, other.token)).status, 404)
})

test('a held task cannot go to Internal Review, and the refusal names the blocker', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Holding')
  const chore = await planned(me.token, p, at, 'Swap the logo', [])
  const logo = await raise(me.token, chore.id, { needed: 'The new logo file', from: 'Acme' })

  const refused = await refusal(await call('PATCH', `/tasks/${chore.id}`, me.token, { list_id: at.internal_review }))
  assert.match(refused, /The new logo file/)
  assert.match(refused, /Acme/)
  assert.equal((await read(me.token, chore.id)).task.list_id, at.planned)

  // Solved: it goes, its result linked.
  await move(me.token, logo.id, { stage: 'solved' })
  const said = await call('POST', `/tasks/${chore.id}/comments`, me.token, {
    body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Swapped: https://example.com' }] }] },
  })
  assert.equal(said.status, 201)
  assert.equal((await call('PATCH', `/tasks/${chore.id}`, me.token, { list_id: at.internal_review })).status, 200)
})

test('blockers move through their stages; sending past the limit warns and still goes through', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Sent limit')
  const t = await planned(me.token, p, at, 'Gallery', [])
  const asks = []
  for (const needed of ['Photos', 'Captions', 'Logo', 'Fonts']) asks.push(await raise(me.token, t.id, { needed }))

  // A call is scheduled, an async ask sent.
  assert.match(await refusal(await call('PATCH', `/blockers/${asks[0]!.id}`, me.token, { stage: 'scheduled' })), /call is scheduled/)
  const call1 = await raise(me.token, t.id, { needed: 'Kick-off', reach: 'call' })
  assert.match(await refusal(await call('PATCH', `/blockers/${call1.id}`, me.token, { stage: 'sent' })), /call is scheduled/)
  const scheduled = await move(me.token, call1.id, { stage: 'ready_to_send' })
  assert.equal(scheduled.blocker.stage, 'ready_to_send')
  const onCall = await move(me.token, call1.id, { stage: 'scheduled' })
  assert.equal(onCall.blocker.asked_on, new Date().toISOString().slice(0, 10))

  // Three out: no warning, and asked today unless a day is said.
  const first = await move(me.token, asks[0]!.id, { stage: 'sent' })
  assert.equal(first.warning, undefined)
  assert.equal(first.blocker.asked_on, new Date().toISOString().slice(0, 10))
  assert.equal((await move(me.token, asks[1]!.id, { stage: 'sent', asked_on: '2026-01-05' })).blocker.asked_on, '2026-01-05')
  assert.equal((await move(me.token, asks[2]!.id, { stage: 'sent' })).warning, undefined)
  // The fourth: warned, and sent all the same. A call scheduled never counts.
  const fourth = await move(me.token, asks[3]!.id, { stage: 'sent' })
  assert.deepEqual(fourth.warning, { in_sent: 3, limit: 3 })
  assert.equal(fourth.blocker.stage, 'sent')

  // The number is the project's: raised, the next one goes out without a word.
  assert.equal((await call('PATCH', `/projects/${p}/work-model`, me.token, { sent_limit: 5 })).status, 200)
  assert.equal((await json<{ sent_limit: number }>(call('GET', `/projects/${p}`, me.token))).sent_limit, 5)
  const fifth = await raise(me.token, t.id, { needed: 'Sitemap' })
  assert.equal((await move(me.token, fifth.id, { stage: 'sent' })).warning, undefined)
  const sixth = await raise(me.token, t.id, { needed: 'Analytics' })
  assert.deepEqual((await move(me.token, sixth.id, { stage: 'sent' })).warning, { in_sent: 5, limit: 5 })
  // Not a setting a project that works as before has.
  const plain = (await json<{ id: string }>(call('POST', '/projects', me.token, { name: 'Plain' }))).id
  assert.match(await refusal(await call('PATCH', `/projects/${plain}/work-model`, me.token, { sent_limit: 2 })), /works by stages/)

  // Dropped only with a reason; closed, it stays closed.
  assert.match(await refusal(await call('PATCH', `/blockers/${asks[3]!.id}`, me.token, { stage: 'dropped' })), /why it is dropped/)
  assert.match(await refusal(await call('PATCH', `/blockers/${asks[3]!.id}`, me.token, { reason: 'x' })), /reason goes with dropping/)
  const dropped = await move(me.token, asks[3]!.id, { stage: 'dropped', reason: 'They use a stock font' })
  assert.equal(dropped.blocker.stage, 'dropped')
  assert.equal(dropped.blocker.dropped_reason, 'They use a stock font')
  assert.ok(dropped.blocker.closed_at)
  assert.match(await refusal(await call('PATCH', `/blockers/${asks[3]!.id}`, me.token, { stage: 'sent' })), /closed/)
})

test('a project has one list of what it waits on: Ready to send by the work each holds, or sorted by how overdue', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Waiting list')
  const big = await planned(me.token, p, at, 'Shop', ['Cart', 'Checkout', 'Account'])
  const small = await planned(me.token, p, at, 'Blog', ['Posts'])
  const chore = await planned(me.token, p, at, 'Favicon', [])

  // Ready to send: one holding a task's three issues, one holding one issue
  // and a chore, one holding a single issue.
  const one = await raise(me.token, small.id, { needed: 'Post list', stage: 'ready_to_send' })
  const three = await raise(me.token, big.id, { needed: 'Payment keys', stage: 'ready_to_send' })
  const two = await raise(me.token, big.id, { needed: 'Account rules', stage: 'ready_to_send', issue_ids: [big.issues.Account!.id] })
  assert.equal((await call('POST', `/blockers/${two.id}/holds`, me.token, { task_id: chore.id })).status, 201)
  const spec = await raise(me.token, chore.id, { needed: 'Icon', from: 'Designer' })
  const list = async (q = '') =>
    (await json<{ blockers: Blocker[]; sent_limit: number; in_sent: number }>(call('GET', `/projects/${p}/blockers${q}`, me.token)))
      .blockers
  assert.deepEqual(
    (await list()).map((b) => [b.needed, b.stage, b.work]),
    [
      ['Icon', 'to_spec', 1],
      ['Payment keys', 'ready_to_send', 3],
      ['Account rules', 'ready_to_send', 2],
      ['Post list', 'ready_to_send', 1],
    ],
  )

  // Out, asked on different days and chased: the longest since last asked first.
  await move(me.token, one.id, { stage: 'sent', asked_on: '2026-03-01' })
  await move(me.token, three.id, { stage: 'sent', asked_on: '2026-02-01' })
  await move(me.token, two.id, { stage: 'sent', asked_on: '2026-01-01' })
  // Chasing before it is asked: refused.
  assert.match(await refusal(await call('POST', `/blockers/${spec.id}/chases`, me.token, {})), /once it has been sent/)
  // A day the calendar does not have: refused as asked, not failed.
  assert.equal((await call('POST', `/blockers/${two.id}/chases`, me.token, { on: '2026-02-30' })).status, 400)
  assert.equal((await call('POST', `/blockers/${two.id}/chases`, me.token, { on: '2026-13-01' })).status, 400)
  assert.equal((await call('PATCH', `/blockers/${two.id}`, me.token, { asked_on: '2026-02-30' })).status, 400)
  const chased = await json<{ blocker: Blocker }>(call('POST', `/blockers/${two.id}/chases`, me.token, { on: '2026-04-01' }))
  assert.deepEqual(chased.blocker.chased_on, ['2026-04-01'])
  assert.equal(chased.blocker.last_asked_on, '2026-04-01')
  assert.deepEqual(
    (await list('?sort=overdue')).map((b) => b.needed),
    ['Payment keys', 'Post list', 'Account rules', 'Icon'],
  )

  // Closed ones leave the list, unless asked for. All three Sent: oldest first.
  await move(me.token, spec.id, { stage: 'solved' })
  assert.deepEqual(
    (await list()).map((b) => b.needed),
    ['Post list', 'Payment keys', 'Account rules'],
  )
  assert.deepEqual(
    (await list('?closed=1')).map((b) => [b.needed, b.stage]),
    [
      ['Post list', 'sent'],
      ['Payment keys', 'sent'],
      ['Account rules', 'sent'],
      ['Icon', 'solved'],
    ],
  )
})

test('raising, solving and dropping say so in the thread of every task held; chasing does not', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Thread')
  const a = await planned(me.token, p, at, 'Pricing page', [])
  const b = await planned(me.token, p, at, 'Plans page', [])
  const prices = await raise(me.token, a.id, { needed: 'Price list' })
  assert.equal((await call('POST', `/blockers/${prices.id}/holds`, me.token, { task_id: b.id })).status, 201)
  const tone = await raise(me.token, a.id, { needed: 'Tone of voice' })

  await move(me.token, prices.id, { stage: 'sent' })
  assert.equal((await call('POST', `/blockers/${prices.id}/chases`, me.token, {})).status, 200)
  await move(me.token, prices.id, { stage: 'solved' })
  await move(me.token, tone.id, { stage: 'dropped', reason: 'Not needed after all' })

  const said = (metas: Record<string, unknown>[]) =>
    metas
      .filter((m) => m.blocker_raised || m.blocker_solved || m.blocker_dropped)
      .map((m) =>
        m.blocker_raised
          ? `raised ${m.blocker_raised}`
          : m.blocker_solved
            ? `solved ${m.blocker_solved}`
            : `dropped ${m.blocker_dropped}: ${m.reason}`,
      )
      .sort()
  assert.deepEqual(said(await thread(me.token, a.id)), [
    'dropped Tone of voice: Not needed after all',
    'raised Price list',
    'raised Tone of voice',
    'solved Price list',
  ])
  assert.deepEqual(said(await thread(me.token, b.id)), ['raised Price list', 'solved Price list'])
  // Nothing about the chase, nor the stage it moved through.
  const metas = await thread(me.token, a.id)
  assert.equal(metas.filter((m) => m.blocker_raised || m.blocker_solved || m.blocker_dropped).length, 4)
})

test('a task waits on the client when nothing left in it can move, and sits apart in its column', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Waiting')
  const t = await planned(me.token, p, at, 'Contact page', ['Form', 'Map'])
  const waits = async () => (await read(me.token, t.id)).waits_on_client
  const row = async () => (await json<{ tasks: Row[] }>(call('GET', `/projects/${p}/tasks`, me.token))).tasks.find((r) => r.id === t.id)!

  assert.equal(await waits(), false)
  // One issue held, the other free to build: it can still move.
  const map = await raise(me.token, t.id, { needed: 'Map address', issue_ids: [t.issues.Map!.id] })
  assert.equal(await waits(), false)
  assert.equal((await row()).waits_on_client, false)
  // Both held: waiting, on the screen and on the row.
  const form = await raise(me.token, t.id, { needed: 'Form fields', issue_ids: [t.issues.Form!.id] })
  assert.equal(await waits(), true)
  assert.equal((await row()).waits_on_client, true)
  // One solved: moving again.
  await move(me.token, form.id, { stage: 'solved' })
  assert.equal(await waits(), false)
  // A blocker naming no issue holds it all.
  const all = await raise(me.token, t.id, { needed: 'Sign-off on the brief' })
  assert.equal(await waits(), true)
  await move(me.token, all.id, { stage: 'dropped', reason: 'Signed off in the meeting' })
  await move(me.token, map.id, { stage: 'solved' })
  assert.equal(await waits(), false)

  // Only in Planned and Work Started: a request in Triage or a task in Planning never waits.
  const early = await make(me.token, p, { title: 'Careers page' })
  assert.equal((await call('PATCH', `/tasks/${early}`, me.token, { list_id: at.planning, size: 'tiny' })).status, 200)
  await raise(me.token, early, { needed: 'Job list' })
  assert.equal((await read(me.token, early)).waits_on_client, false)
  assert.equal((await call('PATCH', `/tasks/${early}`, me.token, { list_id: at.planned })).status, 200)
  assert.equal((await read(me.token, early)).waits_on_client, true)
})

test('solving or dropping the last blocker that holds work wakes the agent on it, and not before', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Wake on solve')
  const made = await call('POST', '/agents', me.token, {
    name: 'PM',
    project_ids: [p],
    reach: 'webhook',
    url: 'https://93.184.215.14/hook',
  })
  assert.equal(made.status, 201, await made.clone().text())
  const pm = (await made.json()) as { agent_id: string }
  const woken = async () =>
    owner<{ object_id: string; chain: string | null }[]>`
      select d.payload->>'object_id' as object_id, d.payload->>'chain' as chain
      from webhook_delivery d join webhook w on w.id = d.webhook_id
      where w.agent_id = ${pm.agent_id} and d.event = 'agent.assigned' order by d.created_at`
  const t = await planned(me.token, p, at, 'Menu page', [])
  const s = await planned(me.token, p, at, 'Reviews page', ['Widget'])
  assert.equal((await call('PATCH', `/issues/${s.issues.Widget!.id}`, me.token, { assignee_id: pm.agent_id })).status, 200)
  const before = (await woken()).length
  assert.equal(before, 1, 'given the issue in To Build')
  assert.equal((await call('PATCH', `/tasks/${t.id}`, me.token, { assignee_ids: [pm.agent_id] })).status, 200)
  const given = (await woken()).length

  // Two blockers hold the chore: the first closed wakes nobody.
  const menu = await raise(me.token, t.id, { needed: 'Menu PDF' })
  const prices = await raise(me.token, t.id, { needed: 'Prices' })
  await move(me.token, menu.id, { stage: 'solved' })
  assert.equal((await woken()).length, given)
  // The last one: woken, as a person's act.
  await move(me.token, prices.id, { stage: 'dropped', reason: 'Prices stay off the site' })
  const after1 = await woken()
  assert.equal(after1.length, given + 1)
  assert.deepEqual(after1.at(-1), { object_id: t.id, chain: '0' })

  // An issue named by a blocker: solving it wakes the issue's agent.
  const widget = await raise(me.token, s.id, { needed: 'Review account login', issue_ids: [s.issues.Widget!.id] })
  await move(me.token, widget.id, { stage: 'sent' })
  await move(me.token, widget.id, { stage: 'solved' })
  const after2 = await woken()
  assert.equal(after2.length, given + 2)
  assert.equal(after2.at(-1)?.object_id, s.id)

  // A whole-task blocker keeping a task whose issues are all Built from
  // Internal Review: closing it wakes the task's agent too.
  const g = await planned(me.token, p, at, 'Gallery page', ['Grid'])
  assert.equal((await call('PATCH', `/tasks/${g.id}`, me.token, { assignee_ids: [pm.agent_id] })).status, 200)
  const shots = await raise(me.token, g.id, { needed: 'Gallery shots' })
  // Built as GitHub would have said it before the hold; only GitHub moves an issue that far.
  await owner`update task_issue set stage = 'built' where id = ${g.issues.Grid!.id}`
  assert.equal((await read(me.token, g.id)).task.list_id, at.planned)
  const held = (await woken()).length
  await move(me.token, shots.id, { stage: 'solved' })
  const after3 = await woken()
  assert.equal(after3.length, held + 1)
  assert.equal(after3.at(-1)?.object_id, g.id)
  assert.equal((await read(me.token, g.id)).task.list_id, at.internal_review)
})

test('canceling a task drops the blockers that hold nothing else, with the reason “task canceled”', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Cancel')
  const a = await planned(me.token, p, at, 'Events page', [])
  const b = await planned(me.token, p, at, 'Calendar', [])
  const only = await raise(me.token, a.id, { needed: 'Event list' })
  const shared = await raise(me.token, a.id, { needed: 'Venue photos' })
  assert.equal((await call('POST', `/blockers/${shared.id}/holds`, me.token, { task_id: b.id })).status, 201)

  assert.equal((await call('PATCH', `/tasks/${a.id}`, me.token, { list_id: at.canceled, reason: 'No events this year' })).status, 200)
  const list = (await json<{ blockers: Blocker[] }>(call('GET', `/projects/${p}/blockers?closed=1`, me.token))).blockers
  const byName = Object.fromEntries(list.map((x) => [x.needed, x]))
  assert.equal(byName['Event list']!.stage, 'dropped')
  assert.equal(byName['Event list']!.dropped_reason, 'task canceled')
  // The shared one goes on holding the other task.
  assert.equal(byName['Venue photos']!.stage, 'to_spec')
  assert.deepEqual(
    byName['Venue photos']!.holds.map((h) => h.task_id),
    [b.id],
  )
  assert.ok((await thread(me.token, a.id)).some((m) => m.blocker_dropped === 'Event list' && m.reason === 'task canceled'))
  assert.equal(only.id, byName['Event list']!.id)
})

test('a switched project does not use the task-to-task “Blocked by”; a link made before the switch is still read and taken away', async () => {
  const me = await makeOwner()
  // Linked while the project worked as before, then switched.
  const p = (await json<{ id: string }>(call('POST', '/projects', me.token, { name: 'Old links' }))).id
  const page = await make(me.token, p, { title: 'Page' })
  const copy = await make(me.token, p, { title: 'Copy' })
  assert.equal((await call('POST', `/tasks/${page}/blocked-by`, me.token, { task_id: copy })).status, 201)
  assert.equal((await call('POST', `/projects/${p}/work-model`, me.token)).status, 200)
  type Linked = { task: { blocked_by: { id: string }[] } }
  assert.deepEqual(
    (await json<Linked>(call('GET', `/tasks/${page}`, me.token))).task.blocked_by.map((b) => b.id),
    [copy],
  )

  // No new link, on the task's screen or on a new task, either way round.
  const other = await make(me.token, p, { title: 'Other' })
  assert.match(await refusal(await call('POST', `/tasks/${other}/blocked-by`, me.token, { task_id: copy })), /external blocker/)
  assert.match(
    await refusal(await call('POST', `/projects/${p}/tasks`, me.token, { title: 'New', blocked_by: [copy] })),
    /external blocker/,
  )
  assert.match(await refusal(await call('POST', `/projects/${p}/tasks`, me.token, { title: 'New', blocks: page })), /external blocker/)
  assert.deepEqual((await json<Linked>(call('GET', `/tasks/${other}`, me.token))).task.blocked_by, [])

  // The old link is taken away as before.
  assert.equal((await call('DELETE', `/tasks/${page}/blocked-by/${copy}`, me.token)).status, 200)
  assert.deepEqual((await json<Linked>(call('GET', `/tasks/${page}`, me.token))).task.blocked_by, [])

  // A project that works as before links as before.
  const plain = (await json<{ id: string }>(call('POST', '/projects', me.token, { name: 'As before' }))).id
  const a = await make(me.token, plain, { title: 'A' })
  const b = await make(me.token, plain, { title: 'B' })
  assert.equal((await call('POST', `/tasks/${a}/blocked-by`, me.token, { task_id: b })).status, 201)
  assert.equal((await call('POST', `/projects/${plain}/tasks`, me.token, { title: 'C', blocked_by: [b] })).status, 201)
})
