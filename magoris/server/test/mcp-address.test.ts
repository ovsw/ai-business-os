import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { closeDb, makeOwner } from './helpers.js'

/*
 * An agent names a task, an announcement or a document by its Magoris
 * address — the url every answer gives, the one a person copies from the
 * browser (OS-15, ovsw/ai-business-os#203). Driven as an agent drives it,
 * through the MCP endpoint of the HTTP app, with addresses the tools
 * themselves answered with.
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

let n = 0
const mcp = async (token: string, method: string, params: Record<string, unknown> = {}) =>
  (await (
    await app.request('/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
    })
  ).json()) as { result: Record<string, unknown> }

async function tool(token: string, name: string, args: Record<string, unknown>): Promise<{ text: string; refused: boolean }> {
  const out = (await mcp(token, 'tools/call', { name, arguments: args })).result as { content: { text?: string }[]; isError?: boolean }
  return { text: out.content.map((c) => c.text ?? '').join('\n'), refused: out.isError === true }
}
async function done<T>(token: string, name: string, args: Record<string, unknown>): Promise<T> {
  const r = await tool(token, name, args)
  assert.ok(!r.refused, `${name}: ${r.text}`)
  return JSON.parse(r.text) as T
}
async function refused(token: string, name: string, args: Record<string, unknown>): Promise<string> {
  const r = await tool(token, name, args)
  assert.ok(r.refused, `${name} did what it should have refused: ${r.text}`)
  return r.text
}
/* What a read tool says, out of its wrapper. */
async function read<T>(token: string, name: string, source: string, args: Record<string, unknown>): Promise<T> {
  const r = await tool(token, name, args)
  assert.ok(!r.refused, `${name}: ${r.text}`)
  const wrapped = new RegExp(`<user_content source="${source}">\\n([\\s\\S]*)\\n</user_content>`).exec(r.text)
  assert.ok(wrapped, r.text)
  return JSON.parse(wrapped[1]!) as T
}
const taskOf = (token: string, task: string) => read<{ task: { id: string } }>(token, 'read_task', 'task', { task })

async function project(token: string, name: string): Promise<string> {
  const r = await call('POST', '/projects', token, { name })
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { id: string }).id
}
async function agentOn(token: string, p: string, name: string): Promise<string> {
  const made = await call('POST', '/agents', token, { name, project_ids: [p], reach: 'webhook', url: 'https://93.184.215.14/hook' })
  assert.equal(made.status, 201, await made.clone().text())
  return ((await made.json()) as { token: string }).token
}

type Made = { id: string; number: number; url: string }

test('read_task takes a task’s address on the first try, however it was copied', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Addressed')
  const agent = await agentOn(me.token, p, 'Builder')
  const t = await done<Made>(agent, 'create_task', { project_id: p, title: 'Named by its address' })
  assert.match(t.url, /\/tasks\/\d+$/)

  assert.equal((await taskOf(agent, t.url)).task.id, t.id)
  const other = t.url.startsWith('https:') ? t.url.replace(/^https:/, 'http:') : t.url.replace(/^http:/, 'https:')
  for (const copied of [`${t.url}?view=board`, `${t.url}#comment`, `${t.url}/`, `${t.url}/anything/after`, ` ${t.url} `, other]) {
    assert.equal((await taskOf(agent, copied)).task.id, t.id, copied)
  }
  /* By its id where the number goes, as the web app writes one. */
  assert.equal((await taskOf(agent, t.url.replace(/\d+$/, t.id))).task.id, t.id)
})

test('every tool that takes a task takes its address; a subtask’s too', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Everywhere')
  const agent = await agentOn(me.token, p, 'Builder')
  const t = await done<Made>(agent, 'create_task', { project_id: p, title: 'The parent' })

  const sub = await done<Made>(agent, 'create_subtask', { task_id: t.url, title: 'A part of it' })
  assert.equal((await taskOf(agent, sub.url)).task.id, sub.id)

  const changed = await done<{ id: string }>(agent, 'update_task', { task_id: t.url, title: 'Renamed by address' })
  assert.equal(changed.id, t.id)
  const r = await call('GET', `/tasks/${t.id}`, me.token)
  assert.equal(((await r.json()) as { task: { title: string } }).task.title, 'Renamed by address')

  await done(agent, 'comment', { object_type: 'task', object_id: t.url, body: 'Said by address' })
  await done(agent, 'comment', { object_type: 'task', object_id: sub.url, body: 'On the part' })
  await read(agent, 'read_activity', 'activity', { object_id: t.url })
})

test('documents and announcements are taken by their addresses', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Written')
  const agent = await agentOn(me.token, p, 'Writer')

  const doc = await done<Made>(agent, 'create_doc', { project_id: p, title: 'A spec', body: 'First words.' })
  assert.match(doc.url, /\/files\/\d+$/)
  const d = await read<{ file: { id: string; rev?: number } }>(agent, 'read_doc', 'doc', { doc_id: doc.url })
  assert.equal(d.file.id, doc.id)
  await done(agent, 'update_doc', { doc_id: doc.url, title: 'The spec', ...(d.file.rev !== undefined ? { base_rev: d.file.rev } : {}) })
  await done(agent, 'comment', { object_type: 'file', object_id: doc.url, body: 'On the document' })

  const post = await done<Made>(agent, 'create_post', { project_id: p, title: 'News', body: 'It shipped.' })
  assert.match(post.url, /\/posts\/\d+$/)
  const read_ = await read<{ post: { id: string } }>(agent, 'read_post', 'post', { post_id: post.url })
  assert.equal(read_.post.id, post.id)
  await done(agent, 'update_post', { post_id: post.url, title: 'Big news' })
  await done(agent, 'comment', { object_type: 'post', object_id: post.url, body: 'On the news' })
})

test('an address of another site, another workspace or the wrong kind is refused, naming what is taken', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Refusing')
  const agent = await agentOn(me.token, p, 'Builder')
  const t = await done<Made>(agent, 'create_task', { project_id: p, title: 'Here' })
  const post = await done<Made>(agent, 'create_post', { project_id: p, title: 'News', body: 'Words.' })
  const at = new URL(t.url)
  const [, ws] = at.pathname.split('/')

  const said = 'Name a task by its id, its handle like ACM-41, or its address in this workspace.'
  for (const wrong of [
    `https://elsewhere.example${at.pathname}`,
    t.url.replace(`/${ws}/`, '/another-workspace/'),
    post.url,
    t.url.replace(/\/tasks\/\d+$/, ''),
    t.url.replace(/\/tasks\//, '/people/'),
  ]) {
    assert.match(await refused(agent, 'read_task', { task: wrong }), new RegExp(said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), wrong)
  }
  assert.match(await refused(agent, 'read_post', { post_id: t.url }), /Name an announcement by its id or its address in this workspace/)
  assert.match(await refused(agent, 'read_doc', { doc_id: post.url }), /Name a document or file by its id or its address in this workspace/)
  /* Nothing there. */
  assert.match(await refused(agent, 'read_task', { task: t.url.replace(/\d+$/, '99999') }), /No task at .* that you can see/)
})

test('an address opens nothing the agent may not read', async () => {
  const me = await makeOwner()
  const mine = await project(me.token, 'Its own')
  const theirs = await project(me.token, 'Not its own')
  const agent = await agentOn(me.token, mine, 'Builder')
  const r = await call('POST', `/projects/${theirs}/tasks`, me.token, { title: 'Out of reach' })
  assert.equal(r.status, 201, await r.clone().text())
  const hidden = (await r.json()) as { id: string; number: number }
  /* Its address, as it would be written: the owner's read of the project gives the slug. */
  const t = await done<Made>(agent, 'create_task', { project_id: mine, title: 'In reach' })
  const slug = ((await (await call('GET', `/projects/${theirs}`, me.token)).json()) as { slug: string }).slug
  const address = t.url.replace(/\/[^/]+\/tasks\/\d+$/, `/${slug}/tasks/${hidden.number}`)
  assert.match(await refused(agent, 'read_task', { task: address }), /No task at .* that you can see/)
  assert.match(await refused(agent, 'read_task', { task: address.replace(/\d+$/, hidden.id) }), /not_found|forbidden|No task/i)
})

test('a handle written without its dash is found, however many digits its number has', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Counted')
  const agent = await agentOn(me.token, p, 'Builder')
  const { key } = (await (await call('GET', `/projects/${p}`, me.token)).json()) as { key: string }
  let last: Made | null = null
  for (let i = 0; i < 12; i++) last = await done<Made>(agent, 'create_task', { project_id: p, title: `Task ${i}` })
  assert.ok(last && last.number >= 10)
  assert.equal((await taskOf(agent, `${key}${last.number}`)).task.id, last.id)
  assert.equal((await taskOf(agent, `${key.toLowerCase()}-${last.number}`)).task.id, last.id)
})

test('the tools say they take an address', async () => {
  const me = await makeOwner()
  const p = await project(me.token, 'Described')
  const agent = await agentOn(me.token, p, 'Reader')
  const { tools } = (await mcp(agent, 'tools/list')).result as { tools: { name: string; description: string; inputSchema: unknown }[] }
  for (const name of [
    'read_task',
    'update_task',
    'create_subtask',
    'raise_internal_blocker',
    'add_external_blocker',
    'copy_task',
    'record_spend',
    'remind_me',
    'ask',
    'set_status',
    'comment',
    'read_activity',
    'read_doc',
    'update_doc',
    'tasks_from_doc',
    'read_post',
    'update_post',
    'read_file',
  ]) {
    const t = tools.find((x) => x.name === name)
    assert.ok(t, name)
    assert.match(`${t.description} ${JSON.stringify(t.inputSchema)}`, /address/, name)
  }
})
