import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { issueOfBranch, issueRefsIn, isTaskBranch } from '../src/issues.js'
import { issueAccessToken } from '../src/auth/tokens.js'
import { closeDb, makeOwner } from './helpers.js'

/*
 * The work model's third part (ovsw/ai-business-os#183 of #179): a task's
 * issues, the rules for leaving Planning, the PM agent woken for an issue
 * in To Build, and the task screen. What GitHub does to issues is in
 * `github.test.ts`, beside the fake GitHub every GitHub test shares (the
 * worker's queues are the whole database's, so they are drained in one
 * file). Driven from outside, through the HTTP app, and read back the way a
 * screen or an agent reads it.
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

type Issue = {
  id: string
  task_id: string
  title: string
  stage: string
  assignee_id: string | null
  number: number | null
  url: string | null
}
type Read = { task: { id: string; list_id: string | null; assignee_ids: string[] }; issues: Issue[] }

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
const refusal = async (r: Response) => {
  assert.equal(r.status, 409, await r.clone().text())
  return ((await r.json()) as { error: { message: string } }).error.message
}

async function switched(token: string, name: string): Promise<{ p: string; at: Record<string, string> }> {
  const r = await call('POST', '/projects', token, { name })
  assert.equal(r.status, 201)
  const p = ((await r.json()) as { id: string }).id
  const s = await call('POST', `/projects/${p}/work-model`, token)
  assert.equal(s.status, 200)
  return { p, at: ((await s.json()) as { lists: Record<string, string> }).lists }
}

/** A task accepted into Planning with this size. */
async function planning(token: string, p: string, at: Record<string, string>, title: string, size: string): Promise<string> {
  const id = await make(token, p, { title })
  assert.equal((await call('PATCH', `/tasks/${id}`, token, { list_id: at.planning, size })).status, 200)
  return id
}

test('a branch or a pull request names an issue by its number, and the task’s branch by its handle', () => {
  assert.deepEqual(
    issueRefsIn('Login form (#34)\n\nCloses #35, see acme/web#36 and https://x.test/#37 or https://x.test/?tab=#38'),
    [34, 35],
  )
  assert.equal(issueOfBranch('34-login-form'), 34)
  assert.equal(issueOfBranch('yuri/34-login-form'), 34)
  assert.equal(issueOfBranch('issue-34'), 34)
  assert.equal(issueOfBranch('red-12'), null)
  assert.equal(issueOfBranch('red-12/34-login'), 34)
  assert.equal(isTaskBranch('red-12', 'RED', 12), true)
  assert.equal(isTaskBranch('RED-12-sign-in', 'RED', 12), true)
  assert.equal(isTaskBranch('red-12/34-login', 'RED', 12), false)
  assert.equal(isTaskBranch('main', 'RED', 12), false)
  assert.equal(isTaskBranch('red-13', 'RED', 12), false)
})

test('an issue is made under a task of a switched project, To Spec unless said, and only there', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Issues')
  const task = await planning(me.token, p, at, 'Sign-in', 'medium')

  const first = await issueOn(me.token, task, { title: 'Login form' })
  assert.equal(first.stage, 'to_spec')
  assert.equal(first.number, null)
  assert.equal(first.task_id, task)
  const second = await issueOn(me.token, task, { title: 'Password reset', stage: 'to_build' })
  assert.equal(second.stage, 'to_build')

  // A person sets To Spec and To Build; Building and Built are GitHub's.
  assert.match(await refusal(await call('PATCH', `/issues/${first.id}`, me.token, { stage: 'building' })), /Building/)
  assert.match(await refusal(await call('PATCH', `/issues/${first.id}`, me.token, { stage: 'built' })), /Building/)
  const renamed = await json<{ issue: Issue }>(call('PATCH', `/issues/${first.id}`, me.token, { title: 'Login form, with errors' }))
  assert.equal(renamed.issue.title, 'Login form, with errors')

  // Not on a subtask, not on a task that has ended, not in a project that works as before.
  const sub = await make(me.token, p, { title: 'Copy', parent_id: task })
  assert.match(await refusal(await call('POST', `/tasks/${sub}/issues`, me.token, { title: 'X' })), /subtask/)
  const ended = await make(me.token, p, { title: 'Nope' })
  assert.equal((await call('PATCH', `/tasks/${ended}`, me.token, { list_id: at.rejected, reason: 'Not ours' })).status, 200)
  assert.match(await refusal(await call('POST', `/tasks/${ended}/issues`, me.token, { title: 'X' })), /ended/)
  const plain = ((await json<{ id: string }>(call('POST', '/projects', me.token, { name: 'As before' }))) as { id: string }).id
  const before = await make(me.token, plain, { title: 'Old way' })
  assert.match(await refusal(await call('POST', `/tasks/${before}/issues`, me.token, { title: 'X' })), /works by stages/)
  assert.deepEqual((await read(me.token, before)).issues, [])

  // GitHub's number is GitHub's to give.
  assert.equal((await call('POST', `/tasks/${task}/issues`, me.token, { title: 'Y', number: 5 })).status, 400)

  // Somebody else's workspace sees none of it.
  const other = await makeOwner()
  assert.equal((await call('PATCH', `/issues/${first.id}`, other.token, { title: 'Mine now' })).status, 404)
  assert.equal((await call('POST', `/tasks/${task}/issues`, other.token, { title: 'Mine now' })).status, 404)
})

test('a task leaves Planning only with no issue To Spec, and with an issue unless it is tiny', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Planning rules')

  // Large, medium or small: not without an issue.
  for (const size of ['large', 'medium', 'small']) {
    const t = await planning(me.token, p, at, `A ${size} one`, size)
    assert.match(await refusal(await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.planned })), /needs an issue/)
  }

  // With an issue still To Spec: not yet.
  const t = await planning(me.token, p, at, 'Contact form', 'medium')
  const a = await issueOn(me.token, t, { title: 'Form', stage: 'to_build' })
  const b = await issueOn(me.token, t, { title: 'Spam filter' })
  assert.match(await refusal(await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.planned })), /To Spec/)
  // Not by an agent's tool or by a drag straight to Work Started either.
  assert.match(await refusal(await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.work_started })), /To Spec/)
  // Specced: it goes.
  assert.equal((await call('PATCH', `/issues/${b.id}`, me.token, { stage: 'to_build' })).status, 200)
  assert.equal((await call('PATCH', `/tasks/${t}`, me.token, { list_id: at.planned })).status, 200)
  assert.equal((await read(me.token, t)).task.list_id, at.planned)
  assert.equal(a.stage, 'to_build')

  // Tiny: with none at all.
  const chore = await planning(me.token, p, at, 'Rename a page', 'tiny')
  assert.equal((await call('PATCH', `/tasks/${chore}`, me.token, { list_id: at.planned })).status, 200)

  // Canceling builds nothing, so an issue To Spec does not stop it.
  const stop = await planning(me.token, p, at, 'Blog', 'large')
  await issueOn(me.token, stop, { title: 'Posts' })
  assert.equal((await call('PATCH', `/tasks/${stop}`, me.token, { list_id: at.canceled, reason: 'Client changed their mind' })).status, 200)
})

test('a task with one issue is one row, and its screen lists its issues with their stages', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Rows')
  const task = await planning(me.token, p, at, 'Login breaks on Safari', 'small')
  await issueOn(me.token, task, { title: 'Login breaks on Safari', stage: 'to_build' })

  const rows = (await json<{ tasks: { id: string; title: string }[] }>(call('GET', `/projects/${p}/tasks`, me.token))).tasks
  assert.deepEqual(
    rows.map((r) => r.id),
    [task],
  )
  const screen = await read(me.token, task)
  assert.deepEqual(
    screen.issues.map((i) => [i.title, i.stage, i.number, i.url]),
    [['Login breaks on Safari', 'to_build', null, null]],
  )
})

test('the PM agent is woken when an issue in To Build is given to it, and not before', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Wake-ups')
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
  const task = await planning(me.token, p, at, 'Checkout', 'medium')

  // Given while still To Spec: nothing to build yet.
  const spec = await issueOn(me.token, task, { title: 'Cart', assignee_id: pm.agent_id })
  assert.equal(spec.assignee_id, pm.agent_id)
  assert.equal((await woken()).length, 0)
  // To Build: woken, as a person's own act.
  assert.equal((await call('PATCH', `/issues/${spec.id}`, me.token, { stage: 'to_build' })).status, 200)
  assert.deepEqual(
    (await woken()).map((d) => [d.object_id, d.chain]),
    [[task, '0']],
  )
  // Made in To Build and given at once: woken again. A title changed later: not.
  const ready = await issueOn(me.token, task, { title: 'Payment', stage: 'to_build', assignee_id: pm.agent_id })
  assert.equal((await woken()).length, 2)
  assert.equal((await call('PATCH', `/issues/${ready.id}`, me.token, { title: 'Payment by card' })).status, 200)
  assert.equal((await woken()).length, 2)

  // One assignee, and somebody on the project.
  const stranger = await makeOwner()
  const r = await call('PATCH', `/issues/${ready.id}`, me.token, { assignee_id: stranger.ctx.actorId })
  assert.match(await refusal(r), /somebody on the project/)
})

test('a task still in Triage or Planning follows its issues too: Work Started when one starts building, Internal Review when all are Built', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Built before it was accepted')
  const github = await issueAccessToken({ sub: me.ctx.actorId, workspace_id: me.workspaceId, via: 'github' })
  const byGithub = async (issue: string, stage: 'building' | 'built') =>
    assert.equal((await call('PATCH', `/issues/${issue}`, github, { stage })).status, 200)
  const where = async (id: string) => (await read(me.token, id)).task.list_id

  // A request nobody has said yes to, whose issue GitHub builds all the same (OS-29).
  const request = await make(me.token, p, { title: 'Small looks' })
  const only = await issueOn(me.token, request, { title: 'Small looks' })
  assert.equal(await where(request), at.triage)
  await byGithub(only.id, 'building')
  assert.equal(await where(request), at.work_started)
  await byGithub(only.id, 'built')
  assert.equal(await where(request), at.internal_review)

  // Closed on GitHub without a branch ever naming it: straight to Internal Review.
  const closed = await make(me.token, p, { title: 'Closed as done' })
  const done = await issueOn(me.token, closed, { title: 'Closed as done' })
  await byGithub(done.id, 'built')
  assert.equal(await where(closed), at.internal_review)

  // In Planning with one issue Built and one not: work has started, the review has not.
  const task = await planning(me.token, p, at, 'Two parts', 'small')
  const first = await issueOn(me.token, task, { title: 'First part' })
  const second = await issueOn(me.token, task, { title: 'Second part' })
  await byGithub(first.id, 'built')
  assert.equal(await where(task), at.work_started)
  await byGithub(second.id, 'built')
  assert.equal(await where(task), at.internal_review)

  // An issue nobody has started moves nothing.
  const waiting = await make(me.token, p, { title: 'Not started' })
  await issueOn(me.token, waiting, { title: 'Not started' })
  assert.equal(await where(waiting), at.triage)
})

test('a task with issues is moved into Work Started and Internal Review by Magoris, from its issues, never by hand; a task with none by whoever does it', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Derived stages')
  const move = (id: string, list: string | undefined) => call('PATCH', `/tasks/${id}`, me.token, { list_id: list })
  /* As GitHub moves an issue: the worker's token, as the person who linked the repository. */
  const github = await issueAccessToken({ sub: me.ctx.actorId, workspace_id: me.workspaceId, via: 'github' })
  const byGithub = async (issue: string, stage: 'building' | 'built') =>
    assert.equal((await call('PATCH', `/issues/${issue}`, github, { stage })).status, 200)
  const where = async (id: string) => (await read(me.token, id)).task.list_id

  const task = await planning(me.token, p, at, 'Pricing page', 'small')
  const issue = await issueOn(me.token, task, { title: 'Pricing table', stage: 'to_build' })
  assert.equal((await move(task, at.planned)).status, 200)

  // Not by hand, while its issue is still To Build: said why, and what moves it.
  for (const to of [at.work_started, at.internal_review]) {
    assert.match(await refusal(await move(task, to)), /This task has issues, so Magoris moves it from them/)
  }
  // Nor skipped to Done by its owner.
  assert.match(await refusal(await move(task, at.done)), /approved/)
  assert.equal(await where(task), at.planned)

  // Its issue starting moves it; still not on to Internal Review by hand.
  await byGithub(issue.id, 'building')
  assert.equal(await where(task), at.work_started)
  assert.match(await refusal(await move(task, at.internal_review)), /Magoris moves it from them/)

  // All its issues Built: Internal Review, by Magoris.
  await byGithub(issue.id, 'built')
  assert.equal(await where(task), at.internal_review)
  // A fix in review comes from sending it back, not as an issue added by hand.
  assert.match(await refusal(await call('POST', `/tasks/${task}/issues`, me.token, { title: 'More' })), /in review/)

  // Sent back: Magoris reopens it in Work Started with the fix, and brings it back once that is Built.
  assert.equal((await call('POST', `/tasks/${task}/review`, me.token, { verdict: 'sent_back', fix: 'Prices overflow' })).status, 200)
  assert.equal(await where(task), at.work_started)
  const fix = (await read(me.token, task)).issues.find((i) => i.title === 'Prices overflow')!
  assert.equal((await call('PATCH', `/issues/${fix.id}`, me.token, { stage: 'to_build' })).status, 200)
  await byGithub(fix.id, 'building')
  assert.equal(await where(task), at.work_started)
  await byGithub(fix.id, 'built')
  assert.equal(await where(task), at.internal_review)
  assert.equal((await call('POST', `/tasks/${task}/review`, me.token, { verdict: 'approved', client_review: false })).status, 200)
  assert.equal(await where(task), at.done)
  // Ended: canceled no more, and no new issue.
  assert.match(
    await refusal(await call('PATCH', `/tasks/${task}`, me.token, { list_id: at.canceled, reason: 'No longer wanted' })),
    /already ended/,
  )
  assert.match(await refusal(await call('POST', `/tasks/${task}/issues`, me.token, { title: 'Late' })), /ended/)

  // A tiny task with no issues is moved by whoever does it, its owner skipping Internal Review.
  const chore = await planning(me.token, p, at, 'Renew the domain', 'tiny')
  // Not straight from Planning: said as what is wrong, that it has not been started.
  assert.match(await refusal(await move(chore, at.done)), /still in Planning, so it hasn’t been started/)
  for (const to of [at.planned, at.work_started, at.internal_review]) {
    if (to === at.internal_review) {
      const said = await call('POST', `/tasks/${chore}/comments`, me.token, {
        body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Renewed: https://example.com' }] }] },
      })
      assert.equal(said.status, 201)
    }
    assert.equal((await move(chore, to)).status, 200, `to ${to}`)
  }
  const other = await planning(me.token, p, at, 'Update the footer year', 'tiny')
  for (const to of [at.planned, at.work_started, at.done]) {
    assert.equal((await move(other, to)).status, 200, `to ${to}`)
  }
  assert.equal(await where(other), at.done)

  // A tiny task with an issue not Built: not by hand into Work Started, nor skipped to Done.
  const small = await planning(me.token, p, at, 'Fix the favicon', 'tiny')
  await issueOn(me.token, small, { title: 'Favicon', stage: 'to_build' })
  assert.equal((await move(small, at.planned)).status, 200)
  assert.match(await refusal(await move(small, at.work_started)), /Magoris moves it from them/)
  assert.match(await refusal(await move(small, at.done)), /isn’t Built yet/)
  assert.equal(await where(small), at.planned)
})
