import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { app } from '../src/http/routes.js'
import { issueApiToken } from '../src/auth/flows.js'
import { issueAccessToken } from '../src/auth/tokens.js'
import { closeRealtime } from '../src/realtime.js'
import { addPerson, bearerFor, closeDb, makeOwner } from './helpers.js'

/*
 * The work model's first part (ovsw/ai-business-os#181 of #179): a project
 * switched to it, its nine stage lists, the size, and the rules for Triage,
 * Planning, rejecting and canceling. Driven from outside, through the HTTP
 * app, and read back the way a screen or an agent reads it.
 */

after(async () => {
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

type List = { id: string; name: string; stage: string | null; finishes: boolean; intake: boolean; tasks: number }
type Task = {
  id: string
  list_id: string | null
  size: string | null
  rejected_reason: string | null
  canceled_reason: string | null
  completed_at: string | null
  title: string
}

const STAGES = ['triage', 'planning', 'planned', 'work_started', 'internal_review', 'client_review', 'done', 'rejected', 'canceled']

async function project(token: string, name: string): Promise<string> {
  const r = await call('POST', '/projects', token, { name })
  assert.equal(r.status, 201)
  return ((await r.json()) as { id: string }).id
}

const listsOf = async (token: string, p: string) => (await json<{ lists: List[] }>(call('GET', `/projects/${p}/lists`, token))).lists
const taskOf = async (token: string, id: string) => (await json<{ task: Task }>(call('GET', `/tasks/${id}`, token))).task
const make = async (token: string, p: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/projects/${p}/tasks`, token, body)
  assert.equal(r.status, 201)
  return ((await r.json()) as { id: string }).id
}
const refusal = async (r: Response) => {
  assert.equal(r.status, 409)
  return ((await r.json()) as { error: { message: string } }).error.message
}

/** A switched project, and its stage lists by stage. */
async function switched(token: string, name: string): Promise<{ p: string; at: Record<string, string> }> {
  const p = await project(token, name)
  const r = await call('POST', `/projects/${p}/work-model`, token)
  assert.equal(r.status, 200)
  return { p, at: ((await r.json()) as { lists: Record<string, string> }).lists }
}

test('a project switched to the work model gets the nine stage lists, in order, and stays switched', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Switching')
  const before = await listsOf(me.token, p)
  assert.ok(before.every((l) => l.stage === null))
  assert.equal((await json<{ work_model: boolean }>(call('GET', `/projects/${p}`, me.token))).work_model, false)

  const r = await call('POST', `/projects/${p}/work-model`, me.token)
  assert.equal(r.status, 200)
  const { lists: at } = (await r.json()) as { lists: Record<string, string> }
  assert.deepEqual(Object.keys(at).sort(), [...STAGES].sort())

  const lists = await listsOf(me.token, p)
  assert.deepEqual(
    lists.map((l) => l.stage),
    STAGES,
  )
  assert.deepEqual(
    lists.map((l) => l.name),
    ['Triage', 'Planning', 'Planned', 'Work Started', 'Internal Review', 'Client Review', 'Done', 'Rejected', 'Canceled'],
  )
  // Done, Rejected and Canceled finish a task; Triage is the project's triage.
  assert.deepEqual(
    lists.filter((l) => l.finishes).map((l) => l.stage),
    ['done', 'rejected', 'canceled'],
  )
  assert.deepEqual(
    lists.filter((l) => l.intake).map((l) => l.stage),
    ['triage'],
  )
  // The Done and Canceled it started with are the stages, not doubled.
  assert.equal(before.find((l) => l.name === 'Done')!.id, at.done)
  assert.equal(before.find((l) => l.name === 'Canceled')!.id, at.canceled)
  assert.equal((await json<{ work_model: boolean }>(call('GET', `/projects/${p}`, me.token))).work_model, true)

  // Asked again, nothing changes.
  const again = await json<{ lists: Record<string, string> }>(call('POST', `/projects/${p}/work-model`, me.token))
  assert.deepEqual(again.lists, at)
  assert.equal((await listsOf(me.token, p)).length, 9)
})

test('a project with tasks is switched with them where they were, for moving by hand', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Busy')
  const todo = (await listsOf(me.token, p)).find((l) => l.name === 'Todo')!
  const old = await make(me.token, p, { title: 'From before', list_id: todo.id })
  await call('POST', `/projects/${p}/work-model`, me.token)
  const lists = await listsOf(me.token, p)
  // The stages first; the list holding a task after them; the empty ones gone.
  assert.deepEqual(
    lists.map((l) => l.stage ?? l.name),
    [...STAGES, 'Todo'],
  )
  assert.equal((await taskOf(me.token, old)).list_id, todo.id)
  // Moved on by hand, but not past the reviews (#186): not to Done or Client Review.
  for (const stage of ['done', 'client_review']) {
    const to = lists.find((l) => l.stage === stage)!
    assert.equal((await call('PATCH', `/tasks/${old}`, me.token, { list_id: to.id })).status, 409)
  }
  assert.equal((await taskOf(me.token, old)).list_id, todo.id)
})

test('a project is switched only by whoever runs its tools, by hand', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Guarded')
  const member = await addPerson(me.ctx, me.workspaceId, 'member', [p], ['task.edit'])
  assert.equal((await call('POST', `/projects/${p}/work-model`, await bearerFor(member.actorId, me.workspaceId))).status, 403)
  const agent = await issueApiToken(me.ctx.actorId, me.workspaceId, 'agent')
  assert.equal((await call('POST', `/projects/${p}/work-model`, agent)).status, 403)
  const other = await makeOwner()
  assert.equal((await call('POST', `/projects/${p}/work-model`, other.token)).status, 404)
  assert.equal((await json<{ work_model: boolean }>(call('GET', `/projects/${p}`, me.token))).work_model, false)
})

test('every new task in a switched project arrives in Triage, however it was made', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Arrivals')
  const byHand = await make(me.token, p, { title: 'Typed by a person' })
  const named = await make(me.token, p, { title: 'Made straight into Planned', list_id: at.planned })
  const agent = await issueApiToken(me.ctx.actorId, me.workspaceId, 'agent')
  const byAgent = await make(agent, p, { title: 'Filed by an agent' })
  const github = await issueAccessToken({ sub: me.ctx.actorId, workspace_id: me.workspaceId, via: 'github' })
  const byGithub = await make(github, p, { title: 'Opened on GitHub' })
  for (const id of [byHand, named, byAgent, byGithub]) assert.equal((await taskOf(me.token, id)).list_id, at.triage)
  // A copy of a task is a new task too.
  const copied = await json<{ id: string }>(call('POST', `/tasks/${byHand}/duplicate`, me.token, {}))
  assert.equal((await taskOf(me.token, copied.id)).list_id, at.triage)
})

test('accepting a request needs a size and moves it to Planning; rejecting needs a reason and keeps it', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Triage rules')
  const ask = await make(me.token, p, { title: 'A new page' })

  // Out of Triage only to Planning or Rejected.
  assert.match(await refusal(await call('PATCH', `/tasks/${ask}`, me.token, { list_id: at.planned })), /accepted into Planning or rejected/)
  assert.match(await refusal(await call('PATCH', `/tasks/${ask}`, me.token, { completed: true })), /accepted into Planning or rejected/)
  // It arrives medium; with its size taken away, it is not accepted.
  assert.equal((await taskOf(me.token, ask)).size, 'medium')
  assert.equal((await call('PATCH', `/tasks/${ask}`, me.token, { size: null })).status, 200)
  assert.match(await refusal(await call('PATCH', `/tasks/${ask}`, me.token, { list_id: at.planning })), /size/)
  assert.equal((await taskOf(me.token, ask)).list_id, at.triage)
  // A size and the move, in one press.
  const accepted = await call('PATCH', `/tasks/${ask}`, me.token, { list_id: at.planning, size: 'small' })
  assert.equal(accepted.status, 200)
  const now = await taskOf(me.token, ask)
  assert.equal(now.list_id, at.planning)
  assert.equal(now.size, 'small')

  const no = await make(me.token, p, { title: 'Rebuild everything' })
  assert.match(await refusal(await call('PATCH', `/tasks/${no}`, me.token, { list_id: at.rejected })), /why/)
  assert.equal((await call('PATCH', `/tasks/${no}`, me.token, { list_id: at.rejected, reason: 'Out of scope' })).status, 200)
  const rejected = await taskOf(me.token, no)
  assert.equal(rejected.list_id, at.rejected)
  assert.equal(rejected.rejected_reason, 'Out of scope')
  assert.ok(rejected.completed_at, 'Rejected finishes a task')
  // Its history keeps the reason with the move.
  const feed = await json<{ events: { action: string; meta: Record<string, unknown> }[] }>(call('GET', `/activity?object=${no}`, me.token))
  assert.ok(feed.events.some((e) => e.meta.reason === 'Out of scope' && e.meta.moved_to === 'Rejected'))
})

test('a task is canceled with a reason from any stage after Triage, and only then', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Canceling')
  const t = await make(me.token, p, { title: 'A banner' })
  // A request is rejected, not canceled; a task is canceled, not rejected.
  assert.match(
    await refusal(await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.canceled, reason: 'No' })),
    /rejected, not canceled/,
  )
  await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.planning, size: 'tiny' })
  assert.match(await refusal(await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.rejected, reason: 'No' })), /Cancel the task/)
  // Client Review is entered only through the owner's approval (#186), and
  // canceling from there is in `work-model-reviews.test.ts`.
  for (const stage of ['planned', 'work_started', 'internal_review']) {
    if (stage === 'internal_review') {
      const said = await call('POST', `/tasks/${t}/comments`, me.token, {
        body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The banner: https://example.com' }] }] },
      })
      assert.equal(said.status, 201)
    }
    assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { list_id: at[stage] })).status, 200)
  }
  assert.match(await refusal(await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.canceled })), /why/)
  assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.canceled, reason: 'The client dropped it' })).status, 200)
  const canceled = await taskOf(me.token, t)
  assert.equal(canceled.list_id, at.canceled)
  assert.equal(canceled.canceled_reason, 'The client dropped it')
  assert.ok(canceled.completed_at)
  // A reason with nothing to give it to is refused rather than lost.
  const other = await make(me.token, p, { title: 'Words only' })
  assert.match(await refusal(await call('PATCH', `/tasks/${other}`, me.token, { title: 'Words', reason: 'Why not' })), /reason/)
})

test('the stage lists cannot be deleted or change whether they finish, and Triage stays on', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Held lists')
  for (const stage of STAGES) {
    assert.match(await refusal(await call('DELETE', `/lists/${at[stage]}?into=nowhere`, me.token)), /stage/)
  }
  assert.match(await refusal(await call('PATCH', `/lists/${at.done}`, me.token, { finishes: false })), /stage/)
  assert.match(await refusal(await call('PATCH', `/lists/${at.planning}`, me.token, { finishes: true })), /stage/)
  assert.match(await refusal(await call('PUT', `/projects/${p}/triage`, me.token, { on: false })), /Triage stays/)
  // Its name is still the person's, and it keeps its stage.
  assert.equal((await call('PATCH', `/lists/${at.client_review}`, me.token, { name: 'With the client' })).status, 200)
  const lists = await listsOf(me.token, p)
  assert.equal(lists.find((l) => l.id === at.client_review)!.stage, 'client_review')
  assert.equal(lists.length, 9)
})

test('a split closes the request in Canceled and makes every piece a new task in Planning, each with its size', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Splitting')
  const key = (await json<{ key: string }>(call('GET', `/projects/${p}`, me.token))).key
  const ask = await make(me.token, p, { title: 'A whole new site' })
  const sub = await make(me.token, p, { title: 'A part of it', parent_id: ask })
  const waiting = await make(me.token, p, { title: 'Already planned' })
  await call('PATCH', `/tasks/${waiting}`, me.token, { list_id: at.planning, size: 'small' })
  const parts = [
    { title: 'Home page', size: 'medium' },
    { title: 'Contact form', size: 'small' },
  ]
  // No size is asked of the request: it is closed, not accepted. One sent by
  // an older screen is ignored.
  const r = await call('POST', `/tasks/${ask}/split`, me.token, { size: 'large', tasks: parts })
  assert.equal(r.status, 201)
  const { tasks, rows, canceled_reason } = (await r.json()) as {
    tasks: { id: string; number: number }[]
    rows: { id: string; list_id: string }[]
    canceled_reason: string
  }
  assert.equal(tasks.length, 2)
  const handles = tasks.map((t) => `${key}-${t.number}`)
  assert.equal(canceled_reason, `Split into ${handles.join(', ')}`)

  // The request: in Canceled, with the reason naming what replaced it, finished, its size untouched.
  const request = await taskOf(me.token, ask)
  assert.equal(request.list_id, at.canceled)
  assert.equal(request.canceled_reason, `Split into ${handles.join(', ')}`)
  assert.ok(request.completed_at)
  assert.equal(request.size, 'medium')
  // Its subtask follows it.
  assert.equal((await taskOf(me.token, sub)).list_id, at.canceled)
  // Its history says where it went and why.
  const feed = await json<{ events: { meta: Record<string, unknown> }[] }>(call('GET', `/activity?object=${ask}`, me.token))
  assert.ok(feed.events.some((e) => e.meta.moved_to === 'Canceled' && e.meta.moved_from === 'Triage' && e.meta.reason === canceled_reason))

  // The new tasks: in Planning at the top, in the order given, each with its size and a link back.
  for (const [i, made] of tasks.entries()) {
    const t = await json<{ task: Task & { body: unknown } }>(call('GET', `/tasks/${made.id}`, me.token))
    assert.equal(t.task.list_id, at.planning)
    assert.equal(t.task.title, parts[i]!.title)
    assert.equal(t.task.size, parts[i]!.size)
    const body = JSON.stringify(t.task.body)
    assert.ok(body.includes('"taskref"') && body.includes(ask), body)
  }
  const planning = await json<{ tasks: { id: string; list_id: string; parent_id: string | null }[] }>(
    call('GET', `/projects/${p}/tasks?list=${at.planning}`, me.token),
  )
  const order = planning.tasks.filter((x) => !x.parent_id).map((x) => x.id)
  assert.deepEqual(order.slice(0, 3), [...tasks.map((t) => t.id), waiting])

  // The original, its subtask and the new tasks as the list draws them, for the screen that asked to put in place.
  assert.deepEqual(rows.map((x) => x.id).sort(), [ask, sub, ...tasks.map((t) => t.id)].sort())
  for (const x of rows) assert.equal(x.list_id, x.id === ask || x.id === sub ? at.canceled : at.planning)

  // Closed, it is not split again.
  assert.match(await refusal(await call('POST', `/tasks/${ask}/split`, me.token, { tasks: parts })), /Triage or a task in Planning/)

  // From Planning too — a piece of a split is split again — and never into one task.
  const one = tasks[0]!.id
  assert.equal((await call('POST', `/tasks/${one}/split`, me.token, { tasks: [{ title: 'Blog', size: 'tiny' }] })).status, 400)
  const again = await json<{ tasks: { number: number }[] }>(
    call('POST', `/tasks/${one}/split`, me.token, {
      tasks: [
        { title: 'Blog', size: 'tiny' },
        { title: 'News', size: 'tiny' },
      ],
    }),
  )
  const replaced = await taskOf(me.token, one)
  assert.equal(replaced.list_id, at.canceled)
  assert.equal(replaced.canceled_reason, `Split into ${key}-${again.tasks[0]!.number}, ${key}-${again.tasks[1]!.number}`)
  const feedTwo = await json<{ events: { meta: Record<string, unknown> }[] }>(call('GET', `/activity?object=${one}`, me.token))
  assert.ok(feedTwo.events.some((e) => e.meta.moved_to === 'Canceled' && e.meta.moved_from === 'Planning'))

  // From anywhere later, refused; and at least one new task is asked.
  assert.equal((await call('PATCH', `/tasks/${waiting}`, me.token, { list_id: at.planned, size: 'tiny' })).status, 200)
  assert.match(await refusal(await call('POST', `/tasks/${waiting}/split`, me.token, { tasks: parts })), /Triage or a task in Planning/)
  const empty = await make(me.token, p, { title: 'Nothing in it' })
  assert.equal((await call('POST', `/tasks/${empty}/split`, me.token, { tasks: [] })).status, 400)
  assert.equal((await taskOf(me.token, empty)).list_id, at.triage)
  // A subtask is not split.
  assert.match(await refusal(await call('POST', `/tasks/${sub}/split`, me.token, { tasks: parts })), /subtask/)
})

test('a project that has not been switched behaves as before', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'As before')
  const lists = await listsOf(me.token, p)
  assert.ok(lists.every((l) => l.stage === null))
  const todo = lists.find((l) => l.name === 'Todo')!
  const done = lists.find((l) => l.name === 'Done')!
  const backlog = lists.find((l) => l.name === 'Backlog')!
  // Made where it was asked for, moved anywhere, no size asked.
  const t = await make(me.token, p, { title: 'Ordinary', list_id: todo.id })
  assert.equal((await taskOf(me.token, t)).list_id, todo.id)
  assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { list_id: done.id })).status, 200)
  assert.equal((await taskOf(me.token, t)).size, null)
  // No split, and its lists go as they always did.
  assert.equal(
    (
      await call('POST', `/tasks/${t}/split`, me.token, {
        tasks: [
          { title: 'A', size: 'tiny' },
          { title: 'B', size: 'tiny' },
        ],
      })
    ).status,
    409,
  )
  assert.equal((await call('DELETE', `/lists/${backlog.id}?into=nowhere`, me.token)).status, 200)
  assert.equal((await call('PUT', `/projects/${p}/triage`, me.token, { on: true })).status, 200)
  assert.equal((await call('PUT', `/projects/${p}/triage`, me.token, { on: false })).status, 200)
})
