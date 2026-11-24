import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { closeDb, makeOwner, makeProject } from './helpers.js'

/*
 * An agent names somebody in Markdown, by id or by name, and the body that
 * is stored holds the mention a person's own `@` writes.
 */
const db = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })
after(async () => {
  await db.end()
  await closeRealtime()
  await closeDb()
})
const json = async (r: Response) => (await r.json()) as Record<string, unknown>
const HOOK = 'https://93.184.215.14/hook'
type Node = { type: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string }[]; content?: Node[] }
const flat = (n: Node): Node[] => [n, ...(n.content ?? []).flatMap(flat)]

test('an agent’s `@id` and `@Name` are stored as mentions, a name with a space whole', async () => {
  const boss = await makeOwner()
  const as = (token: string) => ({ 'content-type': 'application/json', authorization: `Bearer ${token}` })
  const p = await makeProject(boss.ctx, boss.workspaceId, 'Names')
  const agent = async (name: string) =>
    (await json(
      await app.request('/api/agents', {
        method: 'POST',
        headers: as(boss.token),
        body: JSON.stringify({ name, project_ids: [p], reach: 'webhook', url: HOOK }),
      }),
    )) as { agent_id: string; token: string }
  const claude = await agent('Claude')
  const pm = await agent('STB-R PM')
  const task = (await json(
    await app.request(`/api/projects/${p}/tasks`, { method: 'POST', headers: as(boss.token), body: JSON.stringify({ title: 'T' }) }),
  )) as { id: string }
  let n = 0
  const comment = async (body: string) => {
    const r = (await json(
      await app.request('/mcp', {
        method: 'POST',
        headers: { ...as(claude.token), accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: ++n,
          method: 'tools/call',
          params: { name: 'comment', arguments: { object_type: 'task', object_id: task.id, body } },
        }),
      }),
    )) as { result: { content: { text?: string }[]; isError?: boolean } }
    assert.notEqual(r.result.isError, true, r.result.content[0]?.text ?? '')
    const [row] = await db<{ body: string }[]>`
      select body::text as body from comment where object_id = ${task.id} order by created_at desc limit 1`
    return flat(JSON.parse(row!.body) as Node)
  }
  const mentions = (nodes: Node[]) => nodes.filter((x) => x.type === 'mention').map((x) => [x.attrs?.id, x.attrs?.label])
  const words = (nodes: Node[]) =>
    nodes
      .filter((x) => x.type === 'text')
      .map((x) => x.text)
      .join('|')

  // By id: the id is gone from the words, and the name is what people read.
  const byId = await comment(`@${pm.agent_id} this one is yours.`)
  assert.deepEqual(mentions(byId), [[pm.agent_id, 'STB-R PM']])
  assert.ok(!words(byId).includes(pm.agent_id), words(byId))

  // By name, with a space in it, whatever the case; the words around it stay.
  const byName = await comment('Over to @stb-r pm, with thanks.')
  assert.deepEqual(mentions(byName), [[pm.agent_id, 'STB-R PM']])
  assert.equal(words(byName), 'Over to |, with thanks.')

  // And it wakes the one named.
  const woken = await db<{ n: number }[]>`
    select count(*)::int as n from webhook_delivery d join webhook w on w.id = d.webhook_id
    where w.agent_id = ${pm.agent_id} and d.event = 'agent.mentioned'`
  assert.ok(woken[0]!.n >= 1)

  // What names nobody stays as written: a longer word, an address, code, an id nobody has.
  const none = await comment('To @STB-R PMs and mail@Claude.example, see `@STB-R PM`, and @01a20000-0000-7000-8000-000000000000 too.')
  assert.deepEqual(mentions(none), [])
})
