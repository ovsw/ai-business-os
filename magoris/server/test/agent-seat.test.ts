import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { authenticate } from '../src/auth/context.js'
import { addPerson, asTableOwner, closeDb, makeOwner, makeProject } from './helpers.js'

/*
 * `agentSeat.ts`, the server's command that seats an agent on one project
 * (#153): run as the server runs it, a process of its own on the database
 * the tests use.
 */

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..')

after(async () => {
  await closeDb()
})

function seat(args: string[], key?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.AGENT_WEBHOOK_AUTHORIZATION
  if (key !== undefined) env.AGENT_WEBHOOK_AUTHORIZATION = key
  const r = spawnSync(process.execPath, ['--import', 'tsx', join(serverDir, 'src', 'agentSeat.ts'), ...args], {
    cwd: serverDir,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const line = r.stdout.trim().split('\n').pop() ?? ''
  return { status: r.status, out: line ? (JSON.parse(line) as Record<string, unknown>) : null, err: r.stderr }
}

/** A workspace with an owner and two projects, the first under a key no other test uses. */
async function place() {
  const owner = await makeOwner()
  /* A key is up to three letters and digits; the digits keep it apart from every other test's. */
  const key = `SQ${randomInt(1e9, 1e10)}`
  const project = await makeProject(owner.ctx, owner.workspaceId, `Seat ${key}`)
  const other = await makeProject(owner.ctx, owner.workspaceId, `Other ${key}`)
  await asTableOwner()`update project set key = ${key} where id = ${project}`
  return { ...owner, key, project, other }
}

test('seats an agent on the one project, woken at its webhook with its key, and hands its token once', async () => {
  const p = await place()
  const url = `https://hooks.example.com/hooks/tuff/${p.key.toLowerCase()}-pm`
  const r = seat([p.key, `${p.key} PM`, '--webhook', url], 'Bearer relay-key')
  assert.equal(r.status, 0, r.err)
  assert.equal(r.out?.project, p.key)
  assert.match(String(r.out?.token), /\S{20,}/)

  /* The token is the agent's, on that project and no other. */
  const ctx = await authenticate(`Bearer ${r.out?.token}`)
  assert.ok(ctx)
  assert.equal(ctx.actorId, r.out?.agent_id)
  assert.equal(ctx.agent, true)
  assert.deepEqual(Object.keys(ctx.rights), [p.project])

  /* Its webhook calls the relay with the key, and the connecting is in the activity as the owner's. */
  const [hook] = await asTableOwner()<{ url: string; keyed: boolean; enabled: boolean }[]>`
    select url, authorization_enc is not null as keyed, enabled from webhook
    where agent_id = ${String(r.out?.agent_id)} and deleted_at is null`
  assert.deepEqual(hook, { url, keyed: true, enabled: true })
  const [line] = await asTableOwner()<{ actor_id: string }[]>`
    select actor_id from activity_event where action = 'agent.connect' and meta->>'agent_id' = ${String(r.out?.agent_id)}`
  assert.equal(line?.actor_id, p.ctx.actorId)
})

test('a second run with the same name makes nothing and says which agent is there', async () => {
  const p = await place()
  const first = seat([p.key, 'Twice PM'])
  assert.equal(first.status, 0, first.err)
  const again = seat([`seat ${p.key.toLowerCase()}`, 'twice pm'])
  assert.equal(again.status, 0, again.err)
  assert.deepEqual(again.out, { agent_id: first.out?.agent_id, project: p.key, existing: true })
  const [n] = await asTableOwner()<{ n: number }[]>`
    select count(*)::int as n from agent g join actor a on a.id = g.actor_id
    where g.workspace_id = ${p.workspaceId} and a.name = 'Twice PM'`
  assert.equal(n?.n, 1)
})

test('without a webhook the agent comes through MCP', async () => {
  const p = await place()
  const r = seat([p.key, 'Pull PM'])
  assert.equal(r.status, 0, r.err)
  const [g] = await asTableOwner()<{ reach: string }[]>`select reach from agent where actor_id = ${String(r.out?.agent_id)}`
  assert.equal(g?.reach, 'mcp')
})

test('acts as the person --as names, and refuses one who may not connect agents', async () => {
  const p = await place()
  const member = await addPerson(p.ctx, p.workspaceId, 'member', [p.project])
  const email = `member-${member.actorId}@example.com`
  await asTableOwner()`
    insert into app_user (actor_id, email, password_hash, timezone) values (${member.actorId}, ${email}, 'x', 'UTC')`
  const r = seat([p.key, 'Not Theirs PM', '--as', email])
  assert.equal(r.status, 1)
  assert.equal(r.out, null)
  assert.match(r.err, /would not let/)
})

test('refuses what it cannot place, and a wrong command line', async () => {
  assert.equal(seat(['NO-SUCH-PROJECT-KEY', 'X PM']).status, 1)
  assert.equal(seat(['ONLY-ONE-ARGUMENT']).status, 2)
  const p = await place()
  assert.equal(seat([p.key, 'Y PM', '--webhook', 'http://hooks.example.com/x']).status, 2)
  assert.equal(seat([p.key, 'Y PM'], 'Bearer key without a webhook').status, 2)
})
