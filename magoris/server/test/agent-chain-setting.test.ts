import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'

/*
 * `AGENT_CHAIN_MOST`: a server of one's own says how many agents in a row may
 * hand work on. Set before the app is loaded, as a server's environment is;
 * each test file is a process of its own, so the others keep the default.
 */
process.env.AGENT_CHAIN_MOST = '6'
const { app } = await import('../src/http/routes.js')
const { closeRealtime } = await import('../src/realtime.js')
const { CHAIN_MOST } = await import('../src/notify.js')
const { closeDb, makeOwner, makeProject } = await import('./helpers.js')

const owner = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })
after(async () => {
  await owner.end()
  await closeRealtime()
  await closeDb()
})
async function send(method: string, path: string, token: string | null, body?: unknown) {
  const r = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}
const HOOK = 'https://93.184.215.14/hook'
const naming = (id: string) => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'mention', attrs: { id, label: 'x' } },
        { type: 'text', text: ' go' },
      ],
    },
  ],
})
const chains = (agent: string) =>
  owner<{ chain: number }[]>`
    select (d.payload->>'chain')::int as chain
    from webhook_delivery d join webhook w on w.id = d.webhook_id
    where w.agent_id = ${agent} order by d.created_at`.then((rows) => rows.map((r) => r.chain))

test('the hand-over limit is the server’s own: six in a row here, where three is the default', async () => {
  assert.equal(CHAIN_MOST, 6)
  const boss = await makeOwner()
  const p = await makeProject(boss.ctx, boss.workspaceId, 'Longer chain')
  const a = await send('POST', '/api/agents', boss.token, { name: 'A', project_ids: [p], reach: 'webhook', url: HOOK })
  const b = await send('POST', '/api/agents', boss.token, { name: 'B', project_ids: [p], reach: 'webhook', url: HOOK })
  const [aId, bId, aT, bT] = [a.body.agent_id, b.body.agent_id, a.body.token, b.body.token] as string[]
  const x = (await send('POST', `/api/projects/${p}/tasks`, boss.token, { title: 'X' })).body.id as string
  for (let i = 0; i < 6; i++) {
    assert.equal((await send('POST', `/api/tasks/${x}/comments`, aT!, { body: naming(bId!) })).status, 201)
    assert.equal((await send('POST', `/api/tasks/${x}/comments`, bT!, { body: naming(aId!) })).status, 201)
    await owner`update notification set read_at = now() where actor_id in (${aId!}, ${bId!}) and read_at is null`
  }
  const all = [...(await chains(aId!)), ...(await chains(bId!))]
  // Past the default: hops three, four and five were delivered.
  for (const hop of [3, 4, 5]) assert.ok(all.includes(hop), `hop ${hop} was delivered: ${JSON.stringify(all)}`)
  // And it still stops: the sixth is never sent, and the people are asked.
  assert.ok(
    all.every((c) => c < 6),
    JSON.stringify(all),
  )
  const [asked] = await owner<{ n: number }[]>`
    select count(*)::int as n from comment where workspace_id = ${boss.workspaceId} and stops_chain`
  assert.equal(asked!.n, 1)
  const [said] = await owner<{ body: string }[]>`
    select body::text as body from comment where workspace_id = ${boss.workspaceId} and stops_chain limit 1`
  assert.match(said!.body, /6 times in a row/)
})
