import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { closeDb, makeOwner } from './helpers.js'

/*
 * The work model's eighth part (ovsw/ai-business-os#188 of #179): the PM
 * agent works the model through MCP. It reads a task with its stage, its
 * issues and their stages and its blockers; it moves an issue, raises an
 * internal blocker and adds an external blocker to a task; and update_task
 * refuses the moves the stages do not allow, saying why. Driven as an agent
 * drives it, through the MCP endpoint of the HTTP app, and read back the
 * way a person's screen reads it.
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
type Held = {
  id: string
  needed: string
  from: string
  reach: string
  stage: string
  assignee_id: string | null
  holds: { task_id: string; whole: boolean; issue_ids: string[] }[]
}
type Internal = { id: string; issue_id: string | null; raised_by: string; hand_back_to: string; comment: { body: unknown } | null }
type Screen = {
  task: { id: string; list_id: string | null; assignee_ids: string[]; stage?: string }
  issues: Issue[]
  blockers: Held[]
  internal_blockers: Internal[]
  waits_on_client: boolean
}

const read = (token: string, id: string) => json<Screen>(call('GET', `/tasks/${id}`, token))
const make = async (token: string, p: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/projects/${p}/tasks`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { id: string }).id
}
const issue = async (token: string, task: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/tasks/${task}/issues`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { issue: Issue }).issue
}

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

let n = 0
const mcp = async (token: string, method: string, params: Record<string, unknown> = {}) =>
  json<{ result: Record<string, unknown> }>(
    app.request('/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
    }),
  )

/** A tool called as an agent calls it: its words, and whether it was refused. */
async function tool(token: string, name: string, args: Record<string, unknown>): Promise<{ text: string; refused: boolean }> {
  const out = (await mcp(token, 'tools/call', { name, arguments: args })).result as { content: { text?: string }[]; isError?: boolean }
  return { text: out.content.map((c) => c.text ?? '').join('\n'), refused: out.isError === true }
}
/** A tool that should do what it was asked, its answer read. */
async function done<T>(token: string, name: string, args: Record<string, unknown>): Promise<T> {
  const r = await tool(token, name, args)
  assert.ok(!r.refused, r.text)
  return JSON.parse(r.text) as T
}
/** A tool that should refuse, and the words it refused with. */
async function refused(token: string, name: string, args: Record<string, unknown>): Promise<string> {
  const r = await tool(token, name, args)
  assert.ok(r.refused, `${name} did what it should have refused: ${r.text}`)
  return r.text
}
/** read_task as the agent sees it: the task's data, out of its wrapper. */
async function readTask(token: string, task: string): Promise<Screen> {
  const r = await tool(token, 'read_task', { task })
  assert.ok(!r.refused, r.text)
  const wrapped = /<user_content source="task">\n([\s\S]*)\n<\/user_content>/.exec(r.text)
  assert.ok(wrapped, r.text)
  return JSON.parse(wrapped[1]!) as Screen
}

test('the MCP server says the work model in a few lines, and lists the PM agent’s tools', async () => {
  const me = await makeOwner()
  const { p } = await switched(me.token, 'Told')
  const pm = await agentOn(me.token, p, 'PM')
  const hello = (
    await mcp(pm.token, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } })
  ).result as { instructions?: string }
  const said = hello.instructions ?? ''
  assert.match(said, /Never build or guess an address/)
  assert.match(said, /Triage, Planning, Planned, Work Started, Internal Review, Client Review, Done/)
  assert.match(said, /To Spec, To Build, Building, Built/)
  for (const name of ['move_issue', 'raise_internal_blocker', 'add_external_blocker']) assert.match(said, new RegExp(name))

  const { tools } = (await mcp(pm.token, 'tools/list')).result as {
    tools: { name: string; title?: string; annotations?: Record<string, boolean> }[]
  }
  for (const name of ['move_issue', 'raise_internal_blocker', 'add_external_blocker']) {
    const t = tools.find((x) => x.name === name)
    assert.ok(t?.title && t.annotations?.openWorldHint === false, name)
    assert.equal(t.annotations?.readOnlyHint, false)
  }
})

test('an agent reads a task with its stage, its issues and their stages, and its blockers, and moves an issue', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Read through MCP')
  const pm = await agentOn(me.token, p, 'PM')

  // A small task in Planning with one issue still To Spec.
  const task = await make(me.token, p, { title: 'The pricing page' })
  assert.equal((await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planning, size: 'small' })).status, 200)
  const form = await issue(me.token, task, { title: 'The plans table' })

  let seen = await readTask(pm.token, task)
  assert.equal(seen.task.stage, 'planning')
  assert.deepEqual(
    seen.issues.map((i) => [i.title, i.stage]),
    [['The plans table', 'to_spec']],
  )
  assert.deepEqual(seen.blockers, [])
  assert.deepEqual(seen.internal_blockers, [])
  assert.equal(seen.waits_on_client, false)

  // update_task refuses to take it out of Planning, and says why; it stays.
  assert.match(await refused(pm.token, 'update_task', { task_id: task, list_id: at.planned }), /still To Spec/)
  assert.equal((await read(me.token, task)).task.list_id, at.planning)

  // Building is GitHub's to set: refused, with why.
  assert.match(await refused(pm.token, 'move_issue', { issue_id: form.id, stage: 'building' }), /branch or pull request/)
  assert.match(await refused(pm.token, 'move_issue', { issue_id: form.id }), /stage/)

  // To Build, given to the agent itself: done, and the task may leave Planning.
  const moved = await done<{ id: string; stage: string; assignee_id: string; url: string }>(pm.token, 'move_issue', {
    issue_id: form.id,
    stage: 'to_build',
    assignee_id: pm.id,
  })
  assert.equal(moved.id, form.id)
  assert.equal(moved.stage, 'to_build')
  assert.equal(moved.assignee_id, pm.id)
  assert.match(moved.url, /\/tasks\/\d+$/)
  assert.deepEqual(
    (await read(me.token, task)).issues.map((i) => [i.stage, i.assignee_id]),
    [['to_build', pm.id]],
  )
  await done(pm.token, 'update_task', { task_id: task, list_id: at.planned })
  seen = await readTask(pm.token, task)
  assert.equal(seen.task.stage, 'planned')

  // Starting it, or calling it ready for review, is Magoris's to say from its issue, not the agent's.
  for (const to of [at.work_started, at.internal_review]) {
    assert.match(
      await refused(pm.token, 'update_task', { task_id: task, list_id: to }),
      /This task has issues, so Magoris moves it from them/,
    )
  }
  assert.equal((await read(me.token, task)).task.list_id, at.planned)
})

test('an agent adds an external blocker to a task; held work cannot move, and update_task says which blocker holds it', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Held through MCP')
  const pm = await agentOn(me.token, p, 'PM')

  // A tiny task in Planned, with no issues, which the PM agent builds.
  const task = await make(me.token, p, { title: 'Swap the hero photo' })
  await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planning, size: 'tiny' })
  await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planned, assignee_ids: [pm.id] })

  // Mid-build it finds the client owes us the photo.
  const added = await done<{ id: string; task_id: string; stage: string; assignee_id: string | null }>(pm.token, 'add_external_blocker', {
    task,
    needed: 'The new hero photo',
    from: 'The client',
    reach: 'async',
  })
  assert.equal(added.task_id, task)
  assert.equal(added.stage, 'to_spec')
  // The owner's to ask, as every ask to a client is for now.
  assert.equal(added.assignee_id, me.ctx.actorId)

  // The agent reads it on the task, holding it wholly, and the task waiting on the client.
  const seen = await readTask(pm.token, task)
  assert.deepEqual(
    seen.blockers.map((b) => [b.id, b.needed, b.from, b.reach, b.holds.map((h) => [h.task_id, h.whole])]),
    [[added.id, 'The new hero photo', 'The client', 'async', [[task, true]]]],
  )
  assert.equal(seen.waits_on_client, true)

  // Not to Internal Review while it holds it: refused, naming the blocker.
  assert.match(await refused(pm.token, 'update_task', { task_id: task, list_id: at.internal_review }), /The new hero photo/)
  assert.notEqual((await read(me.token, task)).task.list_id, at.internal_review)

  // One that names an issue of another task is refused with the reason.
  const other = await make(me.token, p, { title: 'Another page' })
  await call('PATCH', `/tasks/${other}`, me.token, { list_id: at.planning, size: 'small' })
  const elsewhere = await issue(me.token, other, { title: 'Elsewhere' })
  assert.match(
    await refused(pm.token, 'add_external_blocker', { task, needed: 'X', from: 'Y', reach: 'call', issue_ids: [elsewhere.id] }),
    /issues of the task it holds/,
  )

  // Naming one issue of a task holds that issue alone: it cannot start.
  const named = await done<{ id: string }>(pm.token, 'add_external_blocker', {
    task: other,
    needed: 'The copy for it',
    from: 'The client',
    reach: 'call',
    issue_ids: [elsewhere.id],
  })
  const otherSeen = await readTask(pm.token, other)
  assert.deepEqual(
    otherSeen.blockers.map((b) => [b.id, b.holds.map((h) => [h.whole, h.issue_ids])]),
    [[named.id, [[false, [elsewhere.id]]]]],
  )

  // "Blocked by" is not used in a switched project: refused, and pointed at an external blocker.
  const said = await refused(pm.token, 'update_task', { task_id: task, blocked_by_add: [other] })
  assert.match(said, /add_external_blocker/)
  assert.equal((await owner`select 1 from task_block where task_id = ${task}`).length, 0)
})

test('an agent raises an internal blocker through MCP: the task goes to the owner with the comment pinned', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Stuck through MCP')
  const pm = await agentOn(me.token, p, 'PM')

  const task = await make(me.token, p, { title: 'The contact form' })
  await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planning, size: 'small' })
  const form = await issue(me.token, task, { title: 'Send the form', stage: 'to_build', assignee_id: pm.id })

  // Stuck on the issue: it goes to the owner, and the comment is pinned.
  const raised = await done<{ id: string; task_id: string; issue_id: string | null; url: string }>(pm.token, 'raise_internal_blocker', {
    task,
    issue_id: form.id,
    comment: 'I need the **address** the form sends to.',
  })
  assert.equal(raised.task_id, task)
  assert.equal(raised.issue_id, form.id)
  assert.match(raised.url, /\/tasks\/\d+$/)

  const seen = await readTask(pm.token, task)
  assert.equal(seen.internal_blockers.length, 1)
  assert.equal(seen.internal_blockers[0]!.id, raised.id)
  assert.equal(seen.internal_blockers[0]!.raised_by, pm.id)
  assert.equal(seen.internal_blockers[0]!.hand_back_to, pm.id)
  // Its words were read as Markdown, as every body an agent writes.
  assert.match(JSON.stringify(seen.internal_blockers[0]!.comment?.body), /"bold"/)
  assert.deepEqual(
    seen.issues.map((i) => i.assignee_id),
    [me.ctx.actorId],
  )

  // A second on the same issue is refused with the reason.
  assert.match(await refused(pm.token, 'raise_internal_blocker', { task, issue_id: form.id, comment: 'Again' }), /already/)
})

test('an agent moves a tiny task to Internal Review only after a comment that links the result', async () => {
  // #200: refused through MCP as through the screen, with the same words.
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Chores through MCP')
  const pm = await agentOn(me.token, p, 'PM')
  const task = await make(me.token, p, { title: 'File the logo files' })
  await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planning, size: 'tiny' })
  await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.planned, assignee_ids: [pm.id] })
  await done(pm.token, 'update_task', { task_id: task, list_id: at.work_started })
  assert.match(await refused(pm.token, 'update_task', { task_id: task, list_id: at.internal_review }), /links to the result/)
  await done(pm.token, 'comment', {
    object_type: 'task',
    object_id: task,
    body: 'Filed them in [the brand folder](https://example.com/brand).',
  })
  await done(pm.token, 'update_task', { task_id: task, list_id: at.internal_review })
  assert.equal((await read(me.token, task)).task.list_id, at.internal_review)
})

test('a project that has not been switched reads and moves as before through MCP', async () => {
  const me = await makeOwner()
  const r = await call('POST', '/projects', me.token, { name: 'As before' })
  const p = ((await r.json()) as { id: string }).id
  const lists = (await json<{ lists: { id: string; name: string }[] }>(call('GET', `/projects/${p}/lists`, me.token))).lists
  const pm = await agentOn(me.token, p, 'PM')
  const task = await make(me.token, p, { title: 'Plain' })
  const other = await make(me.token, p, { title: 'First this' })

  // No stage on the task; nothing of the work model said on it.
  const seen = await readTask(pm.token, task)
  assert.equal('stage' in seen.task, false)
  assert.deepEqual(seen.issues, [])
  assert.deepEqual(seen.blockers, [])

  // Moved between any lists, and blocked by another task, as ever.
  await done(pm.token, 'update_task', { task_id: task, list_id: lists.at(-1)!.id, blocked_by_add: [other] })
  assert.equal((await read(me.token, task)).task.list_id, lists.at(-1)!.id)
  assert.equal((await owner`select 1 from task_block where task_id = ${task} and blocker_id = ${other}`).length, 1)

  // The work model's tools refuse here, and say why.
  assert.match(await refused(pm.token, 'add_external_blocker', { task, needed: 'X', from: 'Y', reach: 'async' }), /works by stages/)
  assert.match(await refused(pm.token, 'raise_internal_blocker', { task, comment: 'Stuck' }), /works by stages/)
})
