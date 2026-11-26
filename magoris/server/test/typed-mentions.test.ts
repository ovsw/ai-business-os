import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { namesAsMentions } from '../src/naming.js'
import { closeDb, makeOwner, makeProject } from './helpers.js'

/*
 * A person types `@STB-R PM` and sends it without picking the name from the
 * list. What is stored is the mention picking would have written, and it
 * wakes the one it names — `docs/specs/task-mentions.md`.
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
const mentions = (nodes: Node[]) => nodes.filter((x) => x.type === 'mention').map((x) => [x.attrs?.id, x.attrs?.label])
const words = (nodes: Node[]) =>
  nodes
    .filter((x) => x.type === 'text')
    .map((x) => x.text)
    .join('|')
const line = (...content: Node[]) => ({ type: 'doc', content: [{ type: 'paragraph', content }] })
const said = (text: string) => line({ type: 'text', text })

test('the names in a body become mentions: whole, longest first, never in code, a link or an address', () => {
  const people = [
    { actor_id: '01a20000-0000-7000-8000-00000000000a', name: 'Ana' },
    { actor_id: '01a20000-0000-7000-8000-00000000000b', name: 'Ana Maria' },
    { actor_id: '01a20000-0000-7000-8000-00000000000c', name: 'STB-R PM' },
  ]
  const of = (body: unknown) => flat(namesAsMentions(body, people) as Node)

  const both = of(said('@ana maria and @Ana, then @01A20000-0000-7000-8000-00000000000C.'))
  assert.deepEqual(mentions(both), [
    [people[1]!.actor_id, 'Ana Maria'],
    [people[0]!.actor_id, 'Ana'],
    [people[2]!.actor_id, 'STB-R PM'],
  ])
  assert.equal(words(both), ' and |, then |.')

  const none = of(
    line(
      { type: 'text', text: 'To @Anabel, ana@Ana.example and @STB-R PMs, ' },
      { type: 'text', text: '@Ana', marks: [{ type: 'code' }] },
      { type: 'text', text: ' @Ana', marks: [{ type: 'link' }] },
    ),
  )
  assert.deepEqual(mentions(none), [])
  assert.deepEqual(mentions(of({ type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: '@Ana' }] }] })), [])

  // Nothing to make: the very body given, unchanged.
  const plain = said('no names here')
  assert.equal(namesAsMentions(plain, people), plain)
  // And the one given is never changed.
  const kept = said('@Ana')
  namesAsMentions(kept, people)
  assert.deepEqual(kept, said('@Ana'))
})

test('a person’s typed `@STB-R PM` in a comment and in a room is stored as the mention and wakes the agent', async () => {
  const boss = await makeOwner()
  const as = (token: string) => ({ 'content-type': 'application/json', authorization: `Bearer ${token}` })
  const p = await makeProject(boss.ctx, boss.workspaceId, 'Typed')
  const q = await makeProject(boss.ctx, boss.workspaceId, 'Elsewhere')
  const agent = async (name: string, project: string) =>
    (await json(
      await app.request('/api/agents', {
        method: 'POST',
        headers: as(boss.token),
        body: JSON.stringify({ name, project_ids: [project], reach: 'webhook', url: HOOK }),
      }),
    )) as { agent_id: string; token: string }
  const claude = await agent('Claude', p)
  const pm = await agent('STB-R PM', p)
  const outsider = await agent('Outsider', q)
  const woken = async (agentId: string) =>
    (
      await db<{ n: number }[]>`
        select count(*)::int as n from webhook_delivery d join webhook w on w.id = d.webhook_id
        where w.agent_id = ${agentId} and d.event = 'agent.mentioned'`
    )[0]!.n

  const task = (await json(
    await app.request(`/api/projects/${p}/tasks`, { method: 'POST', headers: as(boss.token), body: JSON.stringify({ title: 'T' }) }),
  )) as { id: string }
  const comment = async (body: unknown) => {
    const r = await app.request(`/api/tasks/${task.id}/comments`, {
      method: 'POST',
      headers: as(boss.token),
      body: JSON.stringify({ body }),
    })
    assert.ok(r.status < 300, `${r.status} ${await r.text()}`)
    const [row] = await db<{ body: string }[]>`
      select body::text as body from comment where object_id = ${task.id} order by created_at desc limit 1`
    return flat(JSON.parse(row!.body) as Node)
  }

  // Typed, with the space, in another case: the mention, and the agent woken.
  const before = await woken(pm.agent_id)
  const typed = await comment(said('Over to @stb-r pm, with thanks.'))
  assert.deepEqual(mentions(typed), [[pm.agent_id, 'STB-R PM']])
  assert.equal(words(typed), 'Over to |, with thanks.')
  assert.equal(await woken(pm.agent_id), before + 1)

  // Somebody not on the project is not offered by the list, and not made here.
  const away = await comment(said('And @Outsider?'))
  assert.deepEqual(mentions(away), [])
  assert.equal(await woken(outsider.agent_id), 0)

  // A name picked from the list stays the one picked.
  const picked = await comment(
    line({ type: 'mention', attrs: { id: claude.agent_id, label: 'Claude' } }, { type: 'text', text: ' see this' }),
  )
  assert.deepEqual(mentions(picked), [[claude.agent_id, 'Claude']])

  // In a room of three, an agent hears only its name — typed, it is heard.
  const room = (await json(
    await app.request('/api/conversations/direct', {
      method: 'POST',
      headers: as(boss.token),
      body: JSON.stringify({ actor_ids: [claude.agent_id, pm.agent_id] }),
    }),
  )) as { id: string }
  const was = await woken(pm.agent_id)
  const r = await app.request(`/api/conversations/${room.id}/messages`, {
    method: 'POST',
    headers: as(boss.token),
    body: JSON.stringify({ body: said('@STB-R PM can you take it?') }),
  })
  assert.ok(r.status < 300, `${r.status} ${await r.text()}`)
  const [m] = await db<{ body: string }[]>`
    select body::text as body from message where conversation_id = ${room.id} order by created_at desc limit 1`
  assert.deepEqual(mentions(flat(JSON.parse(m!.body) as Node)), [[pm.agent_id, 'STB-R PM']])
  assert.equal(await woken(pm.agent_id), was + 1)
})
