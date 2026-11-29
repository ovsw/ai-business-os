import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { addManager, addPerson, bearerFor, closeDb, makeOwner } from './helpers.js'

/*
 * The work model's second part (ovsw/ai-business-os#182 of #179): a task of
 * a switched project has one assignee, whoever owns its next step, and
 * Triage, Planning and Internal Review are always the project's owner's.
 * Driven from outside, through the HTTP app and the MCP endpoint, and read
 * back the way a screen or an agent reads it.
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

type Task = { id: string; list_id: string | null; assignee_ids: string[] }

const taskOf = async (token: string, id: string) => (await json<{ task: Task }>(call('GET', `/tasks/${id}`, token))).task
const whoOn = async (token: string, id: string) => (await taskOf(token, id)).assignee_ids
const make = async (token: string, p: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/projects/${p}/tasks`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { id: string }).id
}
const refusedOne = async (r: Response) => {
  assert.equal(r.status, 400)
  assert.match(((await r.json()) as { error: { message: string } }).error.message, /one assignee/)
}

async function project(token: string, name: string): Promise<string> {
  const r = await call('POST', '/projects', token, { name })
  assert.equal(r.status, 201)
  return ((await r.json()) as { id: string }).id
}

/** A switched project, and its stage lists by stage. */
async function switched(token: string, name: string): Promise<{ p: string; at: Record<string, string> }> {
  const p = await project(token, name)
  const r = await call('POST', `/projects/${p}/work-model`, token)
  assert.equal(r.status, 200)
  return { p, at: ((await r.json()) as { lists: Record<string, string> }).lists }
}

/** An agent on the project, with the token it signs in with. */
async function agent(token: string, p: string, name: string): Promise<{ agent_id: string; token: string }> {
  const r = await call('POST', '/agents', token, { name, project_ids: [p], reach: 'webhook', url: 'https://93.184.215.14/hook' })
  assert.equal(r.status, 201, await r.clone().text())
  return (await r.json()) as { agent_id: string; token: string }
}

let n = 0
/** A tool called through MCP, as an agent calls it: its words, and whether it was refused. */
async function tool(token: string, name: string, args: Record<string, unknown>): Promise<{ text: string; refused: boolean }> {
  const r = await app.request('/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }),
  })
  const out = (await r.json()) as { result: { content: { text?: string }[]; isError?: boolean } }
  return { text: out.result.content[0]?.text ?? '', refused: out.result.isError === true }
}

test('a task in a switched project has one assignee, through the API, its subtasks and MCP', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'One each')
  const ana = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const bo = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const both = [ana.actorId, bo.actorId]

  // Made with two: refused, and nothing made.
  await refusedOne(await call('POST', `/projects/${p}/tasks`, me.token, { title: 'Two at once', assignee_ids: both }))
  const t = await make(me.token, p, { title: 'A page' })
  await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.planning, size: 'small' })
  await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.planned })

  // Given to two: refused, and it keeps who it had.
  const had = await whoOn(me.token, t)
  await refusedOne(await call('PATCH', `/tasks/${t}`, me.token, { assignee_ids: both }))
  assert.deepEqual(await whoOn(me.token, t), had)
  // Given to one: that one, alone.
  assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { assignee_ids: [ana.actorId] })).status, 200)
  assert.deepEqual(await whoOn(me.token, t), [ana.actorId])
  assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { assignee_id: bo.actorId })).status, 200)
  assert.deepEqual(await whoOn(me.token, t), [bo.actorId])

  // A subtask is a task too.
  await refusedOne(await call('POST', `/tasks/${t}/steps`, me.token, { title: 'A step', assignee_ids: both }))
  const step = await json<{ id: string }>(call('POST', `/tasks/${t}/steps`, me.token, { title: 'A step', assignee_ids: [ana.actorId] }))
  assert.deepEqual(await whoOn(me.token, step.id), [ana.actorId])

  // And an agent asking through MCP is refused with the same words.
  const pm = await agent(me.token, p, 'PM')
  const viaMcp = await tool(pm.token, 'update_task', { task_id: t, assignee_ids: both })
  assert.ok(viaMcp.refused, viaMcp.text)
  assert.match(viaMcp.text, /one assignee/)
  assert.deepEqual(await whoOn(me.token, t), [bo.actorId])
  const made = await tool(pm.token, 'create_task', { project_id: p, title: 'From the agent', assignee_ids: both })
  assert.ok(made.refused, made.text)
  assert.match(made.text, /one assignee/)
})

test('Triage, Planning and Internal Review give the task to the project’s owner', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Owner’s stages')
  const ana = await addPerson(me.ctx, me.workspaceId, 'member', [p], ['task.create', 'task.edit'])
  const pm = await agent(me.token, p, 'PM')

  // A request arrives in Triage as the owner's, whoever filed it and whoever
  // it named.
  const byMember = await make(await bearerFor(ana.actorId, me.workspaceId), p, { title: 'From a member', assignee_ids: [ana.actorId] })
  assert.deepEqual(await whoOn(me.token, byMember), [me.ctx.actorId])
  const byAgent = await tool(pm.token, 'create_task', { project_id: p, title: 'From the agent' })
  assert.ok(!byAgent.refused, byAgent.text)
  const filed = (await json<{ tasks: { id: string; title: string }[] }>(call('GET', `/projects/${p}/tasks`, me.token))).tasks.find(
    (x) => x.title === 'From the agent',
  )!
  assert.deepEqual(await whoOn(me.token, filed.id), [me.ctx.actorId])

  // Into Planning: the owner's again, after somebody else was given it.
  await call('PATCH', `/tasks/${byMember}`, me.token, { assignee_ids: [pm.agent_id] })
  assert.deepEqual(await whoOn(me.token, byMember), [pm.agent_id])
  // Tiny, so it leaves Planning below without an issue (#183).
  assert.equal((await call('PATCH', `/tasks/${byMember}`, me.token, { list_id: at.planning, size: 'tiny' })).status, 200)
  assert.deepEqual(await whoOn(me.token, byMember), [me.ctx.actorId])

  // Planned and Work Started are whoever does the work: the move keeps them.
  await call('PATCH', `/tasks/${byMember}`, me.token, { list_id: at.planned, assignee_ids: [pm.agent_id] })
  assert.deepEqual(await whoOn(me.token, byMember), [pm.agent_id])
  await call('PATCH', `/tasks/${byMember}`, me.token, { list_id: at.work_started })
  assert.deepEqual(await whoOn(me.token, byMember), [pm.agent_id])

  // Into Internal Review, by the agent that did the work: the owner's, and
  // the history says who it was given to.
  const done = await tool(pm.token, 'comment', { object_type: 'task', object_id: byMember, body: 'Done: https://example.com/result' })
  assert.ok(!done.refused, done.text)
  const moved = await tool(pm.token, 'update_task', { task_id: byMember, list_id: at.internal_review })
  assert.ok(!moved.refused, moved.text)
  assert.deepEqual(await whoOn(me.token, byMember), [me.ctx.actorId])
  const feed = await json<{ events: { meta: Record<string, unknown> }[] }>(call('GET', `/activity?object=${byMember}`, me.token))
  assert.ok(
    feed.events.some((e) => e.meta.moved_to === 'Internal Review' && (e.meta.given_ids as string[] | undefined)?.[0] === me.ctx.actorId),
  )

  // Split from a request: each new task is the owner's in Planning.
  const ask = await make(me.token, p, { title: 'A whole site' })
  const split = await json<{ tasks: { id: string }[] }>(
    call('POST', `/tasks/${ask}/split`, me.token, {
      tasks: [
        { title: 'Home', size: 'small' },
        { title: 'Shop', size: 'medium' },
      ],
    }),
  )
  assert.equal(split.tasks.length, 2)
  for (const { id } of split.tasks) assert.deepEqual(await whoOn(me.token, id), [me.ctx.actorId])

  // A copy arrives in Triage, the owner's, keeping one assignee.
  const copied = await json<{ id: string }>(call('POST', `/tasks/${byMember}/duplicate`, me.token, {}))
  assert.deepEqual(await whoOn(me.token, copied.id), [me.ctx.actorId])
})

test('the owner is whoever switched the project, and stays so when somebody else asks again', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Run by a manager')
  const lead = await addManager(me.ctx, me.workspaceId, [p])
  const leadToken = await bearerFor(lead.actorId, me.workspaceId)
  const r = await call('POST', `/projects/${p}/work-model`, leadToken)
  assert.equal(r.status, 200, await r.clone().text())
  // Asked again by the workspace's owner: nothing changes, the lead stays the owner.
  assert.equal((await call('POST', `/projects/${p}/work-model`, me.token)).status, 200)
  const t = await make(me.token, p, { title: 'Filed by the workspace owner' })
  assert.deepEqual(await whoOn(me.token, t), [lead.actorId])
})

test('a project that has not been switched keeps several assignees and moves keep them', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'As before')
  const ana = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const bo = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const lists = (await json<{ lists: { id: string; name: string }[] }>(call('GET', `/projects/${p}/lists`, me.token))).lists
  const todo = lists.find((l) => l.name === 'Todo')!
  const done = lists.find((l) => l.name === 'Done')!
  const t = await make(me.token, p, { title: 'Shared', list_id: todo.id, assignee_ids: [ana.actorId, bo.actorId] })
  assert.deepEqual(await whoOn(me.token, t), [ana.actorId, bo.actorId])
  assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { list_id: done.id })).status, 200)
  assert.deepEqual(await whoOn(me.token, t), [ana.actorId, bo.actorId])
  assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { assignee_ids: [bo.actorId, ana.actorId, me.ctx.actorId] })).status, 200)
  assert.deepEqual(await whoOn(me.token, t), [bo.actorId, ana.actorId, me.ctx.actorId])
})

test('switching a project keeps the first assignee of a task given to several', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Switched later')
  const ana = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const bo = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const t = await make(me.token, p, { title: 'Two on it', assignee_ids: [ana.actorId, bo.actorId] })
  assert.equal((await call('POST', `/projects/${p}/work-model`, me.token)).status, 200)
  assert.deepEqual(await whoOn(me.token, t), [ana.actorId])
})

test('switching a project gives a task already in Triage to the owner, and leaves a task elsewhere and a subtask as they were', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Triage first')
  assert.equal((await call('PUT', `/projects/${p}/triage`, me.token, { on: true })).status, 200)
  const ana = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const pm = await agent(me.token, p, 'PM')
  const lists = (await json<{ lists: { id: string; name: string; intake: boolean }[] }>(call('GET', `/projects/${p}/lists`, me.token)))
    .lists
  const triage = lists.find((l) => l.intake)!
  const todo = lists.find((l) => l.name === 'Todo')!
  const asked = await make(me.token, p, { title: 'Asked before', list_id: triage.id, assignee_ids: [pm.agent_id] })
  const step = await json<{ id: string }>(call('POST', `/tasks/${asked}/steps`, me.token, { title: 'A step', assignee_ids: [ana.actorId] }))
  const doing = await make(me.token, p, { title: 'Being done', list_id: todo.id, assignee_ids: [ana.actorId] })
  assert.deepEqual(await whoOn(me.token, asked), [pm.agent_id])

  assert.equal((await call('POST', `/projects/${p}/work-model`, me.token)).status, 200)
  assert.deepEqual(await whoOn(me.token, asked), [me.ctx.actorId])
  assert.deepEqual(await whoOn(me.token, step.id), [ana.actorId])
  assert.deepEqual(await whoOn(me.token, doing), [ana.actorId])
})
