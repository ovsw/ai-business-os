import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { issueAccessToken } from '../src/auth/tokens.js'
import { linksResult } from '../src/stages.js'
import { addPerson, bearerFor, closeDb, makeOwner } from './helpers.js'

/*
 * The work model's sixth part (ovsw/ai-business-os#186 of #179): the two
 * reviews. In Internal Review the project's owner approves a task or sends
 * it back; approving, they send it to Client Review — which needs its client
 * review blocker — or skip that. A tiny task its owner did can skip
 * Internal Review. The client's answer is recorded on the client review
 * blocker. Here, a project with no repository linked, where nothing has a
 * pull request to wait for; the launched setting and the merges GitHub
 * reports are in `github.test.ts`, beside the fake GitHub. Driven from
 * outside, through the HTTP app, and read back the way a screen or an agent
 * reads it.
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
  stage: string
  client_review: boolean
  outcome: string | null
  dropped_reason: string | null
  closed_at: string | null
}
type Read = {
  task: { id: string; list_id: string | null; assignee_ids: string[]; completed_at: string | null; merge_due: string | null }
  issues: Issue[]
  blockers: Blocker[]
  waits_on_client: boolean
}

const read = (token: string, id: string) => json<Read>(call('GET', `/tasks/${id}`, token))
const make = async (token: string, p: string, body: Record<string, unknown>) => {
  const r = await call('POST', `/projects/${p}/tasks`, token, body)
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { id: string }).id
}
const ok = async (r: Response | Promise<Response>) => {
  const res = await r
  assert.ok(res.status === 200 || res.status === 201, `${res.status} ${await res.clone().text()}`)
  return res
}
const refusal = async (r: Response) => {
  assert.equal(r.status, 409, await r.clone().text())
  return ((await r.json()) as { error: { message: string } }).error.message
}
const thread = async (token: string, task: string) =>
  (await json<{ events: { meta: Record<string, unknown> }[] }>(call('GET', `/activity?object=${task}`, token))).events.map((e) => e.meta)
const review = (token: string, task: string, body: Record<string, unknown>) => call('POST', `/tasks/${task}/review`, token, body)
/** A comment on a task, of a paragraph's words, or of the nodes given. */
const comment = (token: string, task: string, words: string | unknown[]) =>
  call('POST', `/tasks/${task}/comments`, token, {
    body: { type: 'doc', content: [{ type: 'paragraph', content: typeof words === 'string' ? [{ type: 'text', text: words }] : words }] },
  })
/** An issue moved as GitHub moves it — the token the worker uses, as the person who linked the repository. */
const byGithub = async (me: { ctx: { actorId: string }; workspaceId: string }, issue: string, stage: 'building' | 'built') =>
  ok(
    call('PATCH', `/issues/${issue}`, await issueAccessToken({ sub: me.ctx.actorId, workspace_id: me.workspaceId, via: 'github' }), {
      stage,
    }),
  )
const clientReview = async (token: string, task: string, more: Record<string, unknown> = {}) => {
  const r = await call('POST', `/tasks/${task}/blockers`, token, { client_review: true, from: 'Acme', reach: 'async', ...more })
  assert.equal(r.status, 201, await r.clone().text())
  return ((await r.json()) as { blocker: Blocker }).blocker
}

async function switched(token: string, name: string): Promise<{ p: string; at: Record<string, string> }> {
  const r = await call('POST', '/projects', token, { name })
  assert.equal(r.status, 201)
  const p = ((await r.json()) as { id: string }).id
  const s = await call('POST', `/projects/${p}/work-model`, token)
  assert.equal(s.status, 200)
  return { p, at: ((await s.json()) as { lists: Record<string, string> }).lists }
}

/**
 * A task in Internal Review, its owner's: tiny, moved there by hand as
 * whoever does a chore moves it; or medium with one issue, Built as GitHub
 * says it, which Magoris moves on to Internal Review itself.
 */
async function inReview(
  me: { token: string; ctx: { actorId: string }; workspaceId: string },
  p: string,
  at: Record<string, string>,
  title: string,
  size: 'tiny' | 'medium' = 'tiny',
) {
  const token = me.token
  const id = await make(token, p, { title })
  await ok(call('PATCH', `/tasks/${id}`, token, { list_id: at.planning, size }))
  if (size !== 'tiny') {
    const r = await call('POST', `/tasks/${id}/issues`, token, { title: `${title}: build`, stage: 'to_build' })
    assert.equal(r.status, 201, await r.clone().text())
    await ok(call('PATCH', `/tasks/${id}`, token, { list_id: at.planned }))
    await byGithub(me, ((await r.json()) as { issue: Issue }).issue.id, 'built')
  } else {
    await ok(call('PATCH', `/tasks/${id}`, token, { list_id: at.planned }))
    await ok(call('PATCH', `/tasks/${id}`, token, { list_id: at.work_started }))
    await ok(comment(token, id, 'Done: https://example.com/result'))
    await ok(call('PATCH', `/tasks/${id}`, token, { list_id: at.internal_review }))
  }
  assert.equal((await read(token, id)).task.list_id, at.internal_review)
  return id
}

test('in Internal Review the owner approves or sends back; sending back reopens the task in Work Started with a new issue for the fix', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Reviews')
  const member = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const memberToken = await bearerFor(member.actorId, me.workspaceId)
  const task = await inReview(me, p, at, 'Pricing page', 'medium')
  assert.deepEqual((await read(me.token, task)).task.assignee_ids, [me.ctx.actorId])

  // Out of Internal Review only by the owner's verdict: not by a move.
  for (const to of [at.done, at.client_review, at.work_started]) {
    assert.match(await refusal(await call('PATCH', `/tasks/${task}`, me.token, { list_id: to })), /approves it or sends it back/)
  }
  // Only the owner gives it.
  assert.match(await refusal(await review(memberToken, task, { verdict: 'approved', client_review: false })), /owner/)
  // Sent back, it says what needs fixing.
  assert.match(await refusal(await review(me.token, task, { verdict: 'sent_back', fix: '  ' })), /fixing/)

  await ok(review(me.token, task, { verdict: 'sent_back', fix: 'The prices overflow on a phone' }))
  const back = await read(me.token, task)
  assert.equal(back.task.list_id, at.work_started)
  const fix = back.issues.find((i) => i.title === 'The prices overflow on a phone')
  assert.ok(fix, 'a new issue for the fix')
  assert.equal(fix.stage, 'to_spec')
  assert.equal(fix.assignee_id, me.ctx.actorId)
  assert.equal(back.issues.length, 2, 'the same task, its first issue kept')
  const said = await thread(me.token, task)
  assert.ok(said.some((m) => m.sent_back === true && m.fix === 'The prices overflow on a phone' && m.moved_to === 'Work Started'))
  assert.ok(said.some((m) => m.issue_added === 'The prices overflow on a phone'))

  // No longer in Internal Review: nothing to approve.
  assert.match(await refusal(await review(me.token, task, { verdict: 'approved', client_review: false })), /Only a task in Internal Review/)

  // A tiny task sent back reopens alone: it has no issues.
  const chore = await inReview(me, p, at, 'Send the invoice')
  await ok(review(me.token, chore, { verdict: 'sent_back', fix: 'Wrong amount' }))
  const reopened = await read(me.token, chore)
  assert.equal(reopened.task.list_id, at.work_started)
  assert.deepEqual(reopened.issues, [])
})

test('approving, the owner sends the task to Client Review, which needs its client review blocker, or skips it to Done', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Approvals')

  // Skipped: a task with no pull request to wait for is Done at once.
  const skip = await inReview(me, p, at, 'Update the records')
  await ok(review(me.token, skip, { verdict: 'approved', client_review: false }))
  const done = await read(me.token, skip)
  assert.equal(done.task.list_id, at.done)
  assert.ok(done.task.completed_at, 'Done finishes it')
  assert.equal(done.task.merge_due, null)
  assert.ok((await thread(me.token, skip)).some((m) => m.approved === true && m.client_review === false && m.moved_to === 'Done'))

  // To Client Review: refused without its blocker.
  const draft = await inReview(me, p, at, 'Draft the client update', 'medium')
  assert.match(await refusal(await review(me.token, draft, { verdict: 'approved', client_review: true })), /client review blocker/)
  const asked = await clientReview(me.token, draft)
  assert.equal(asked.needed, 'Client review for Draft the client update')
  assert.equal(asked.client_review, true)
  await ok(review(me.token, draft, { verdict: 'approved', client_review: true }))
  const withClient = await read(me.token, draft)
  assert.equal(withClient.task.list_id, at.client_review)
  // Nothing to merge where no repository is linked.
  assert.equal(withClient.task.merge_due, null)

  // Leaving Client Review is the client's answer, not a move — but it can be canceled.
  assert.match(await refusal(await call('PATCH', `/tasks/${draft}`, me.token, { list_id: at.done })), /client’s answer/)
  assert.match(await refusal(await call('PATCH', `/tasks/${draft}`, me.token, { list_id: at.work_started })), /client’s answer/)
})

test('a client review blocker holds one task and no work: it names no issues, never holds a task back, and is one a task', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Client reviews')
  const id = await make(me.token, p, { title: 'Home page' })
  await ok(call('PATCH', `/tasks/${id}`, me.token, { list_id: at.planning, size: 'medium' }))
  const r = await call('POST', `/tasks/${id}/issues`, me.token, { title: 'Hero', stage: 'to_build' })
  const issue = ((await r.json()) as { issue: Issue }).issue
  await ok(call('PATCH', `/tasks/${id}`, me.token, { list_id: at.planned }))

  assert.match(
    await refusal(
      await call('POST', `/tasks/${id}/blockers`, me.token, {
        client_review: true,
        from: 'Acme',
        reach: 'async',
        issue_ids: [issue.id],
      }),
    ),
    /names no issues/,
  )
  const asked = await clientReview(me.token, id, { needed: 'Look at the home page' })
  assert.equal(asked.needed, 'Look at the home page')
  assert.match(
    await refusal(await call('POST', `/tasks/${id}/blockers`, me.token, { client_review: true, from: 'Acme', reach: 'async' })),
    /already has/,
  )
  const other = await make(me.token, p, { title: 'About page' })
  assert.match(await refusal(await call('POST', `/blockers/${asked.id}/holds`, me.token, { task_id: other })), /one task/)

  // Raised early, it does not make the task wait on the client, nor keep it from Internal Review.
  await byGithub(me, issue.id, 'building')
  assert.equal((await read(me.token, id)).task.list_id, at.work_started)
  assert.equal((await read(me.token, id)).waits_on_client, false)
  await byGithub(me, issue.id, 'built')
  assert.equal((await read(me.token, id)).task.list_id, at.internal_review)

  // Solved only with the client's answer; not dropped while the task is in Client Review.
  assert.match(await refusal(await call('PATCH', `/blockers/${asked.id}`, me.token, { stage: 'solved' })), /client’s answer/)
  assert.match(await refusal(await call('PATCH', `/blockers/${asked.id}`, me.token, { outcome: 'approved' })), /not in Client Review/)
  await ok(review(me.token, id, { verdict: 'approved', client_review: true }))
  assert.match(
    await refusal(await call('PATCH', `/blockers/${asked.id}`, me.token, { stage: 'dropped', reason: 'Not needed' })),
    /instead of dropping/,
  )
})

test('a tiny task its owner did can skip Internal Review; nobody else, and no other task, can', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Chores')
  const member = await addPerson(me.ctx, me.workspaceId, 'member', [p])
  const memberToken = await bearerFor(member.actorId, me.workspaceId)
  const chore = async (title: string) => {
    const id = await make(me.token, p, { title })
    await ok(call('PATCH', `/tasks/${id}`, me.token, { list_id: at.planning, size: 'tiny' }))
    await ok(call('PATCH', `/tasks/${id}`, me.token, { list_id: at.planned }))
    await ok(call('PATCH', `/tasks/${id}`, me.token, { list_id: at.work_started }))
    return id
  }

  // The owner's chore, straight to Done — or to Client Review, with its blocker.
  const mine = await chore('File the brand assets')
  await ok(call('PATCH', `/tasks/${mine}`, me.token, { list_id: at.done }))
  assert.ok((await read(me.token, mine)).task.completed_at)
  const ask = await chore('Draft the contract')
  assert.match(await refusal(await call('PATCH', `/tasks/${ask}`, me.token, { list_id: at.client_review })), /client review blocker/)
  await clientReview(me.token, ask)
  await ok(call('PATCH', `/tasks/${ask}`, me.token, { list_id: at.client_review }))

  // Not by somebody else, and not "finished" around it either.
  const theirs = await chore('Transcribe the call')
  assert.match(await refusal(await call('PATCH', `/tasks/${theirs}`, memberToken, { list_id: at.done })), /tiny task its owner did/)
  assert.match(await refusal(await call('PATCH', `/tasks/${theirs}`, memberToken, { completed: true })), /tiny task its owner did/)
  assert.match(await refusal(await call('PATCH', `/tasks/${theirs}`, memberToken, { list_id: at.client_review })), /owner approves/)

  // Nor a task with issues, even the owner's.
  const big = await make(me.token, p, { title: 'Checkout' })
  await ok(call('PATCH', `/tasks/${big}`, me.token, { list_id: at.planning, size: 'small' }))
  await ok(call('POST', `/tasks/${big}/issues`, me.token, { title: 'Cart', stage: 'to_build' }))
  await ok(call('PATCH', `/tasks/${big}`, me.token, { list_id: at.planned }))
  assert.match(await refusal(await call('PATCH', `/tasks/${big}`, me.token, { list_id: at.done })), /approved/)
})

test('the client’s answer on its client review: approved makes the task Done, changes wanted reopens it with a new issue', async () => {
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Answers')

  const yes = await inReview(me, p, at, 'Team page', 'medium')
  const asked = await clientReview(me.token, yes)
  await ok(review(me.token, yes, { verdict: 'approved', client_review: true }))
  // Only a client review takes an answer, and a fix goes only with changes.
  const plain = await call('POST', `/tasks/${yes}/blockers`, me.token, { needed: 'Team photos', from: 'Acme', reach: 'async' })
  const photos = ((await plain.json()) as { blocker: Blocker }).blocker
  assert.match(await refusal(await call('PATCH', `/blockers/${photos.id}`, me.token, { outcome: 'approved' })), /Only a client review/)
  assert.match(await refusal(await call('PATCH', `/blockers/${asked.id}`, me.token, { outcome: 'approved', fix: 'x' })), /fix goes with/)
  assert.equal((await call('PATCH', `/blockers/${asked.id}`, me.token, { outcome: 'approved', stage: 'solved' })).status, 400)

  const answered = await json<{ blocker: Blocker }>(ok(call('PATCH', `/blockers/${asked.id}`, me.token, { outcome: 'approved' })))
  assert.equal(answered.blocker.stage, 'solved')
  assert.equal(answered.blocker.outcome, 'approved')
  const done = await read(me.token, yes)
  assert.equal(done.task.list_id, at.done)
  assert.ok(done.task.completed_at)
  const said = await thread(me.token, yes)
  assert.ok(said.some((m) => m.blocker_solved === asked.needed && m.outcome === 'approved'))

  // Changes wanted: the same task back in Work Started, with an issue for them.
  const no = await inReview(me, p, at, 'Contact page', 'medium')
  const second = await clientReview(me.token, no)
  await ok(review(me.token, no, { verdict: 'approved', client_review: true }))
  assert.match(await refusal(await call('PATCH', `/blockers/${second.id}`, me.token, { outcome: 'changes' })), /client wants changed/)
  await ok(call('PATCH', `/blockers/${second.id}`, me.token, { outcome: 'changes', fix: 'Add the map' }))
  const reopened = await read(me.token, no)
  assert.equal(reopened.task.list_id, at.work_started)
  assert.equal(reopened.issues.find((i) => i.title === 'Add the map')?.stage, 'to_spec')
  assert.equal(reopened.blockers.find((b) => b.id === second.id)?.outcome, 'changes')
  assert.ok((await thread(me.token, no)).some((m) => m.client_answer === 'changes' && m.fix === 'Add the map'))
  // A new client review for the next round.
  await clientReview(me.token, no)

  // Canceled in Client Review: its client review is dropped with it.
  const gone = await inReview(me, p, at, 'Blog')
  const third = await clientReview(me.token, gone)
  await ok(review(me.token, gone, { verdict: 'approved', client_review: true }))
  await ok(call('PATCH', `/tasks/${gone}`, me.token, { list_id: at.canceled, reason: 'The client dropped the blog' }))
  const dropped = (await read(me.token, gone)).blockers.find((b) => b.id === third.id)
  assert.equal(dropped?.stage, 'dropped')
  assert.equal(dropped?.dropped_reason, 'task canceled')
})

test('a task with no issues goes to Internal Review only once its latest comment links the result; approved, whoever moved it there is told to send the draft', async () => {
  // #200: what is reviewed on a tiny task is its result, linked in the comment saying what was done.
  const me = await makeOwner()
  const { p, at } = await switched(me.token, 'Chores')
  const made = await call('POST', '/agents', me.token, {
    name: 'PM',
    project_ids: [p],
    reach: 'webhook',
    url: 'https://93.184.215.14/hook',
  })
  assert.equal(made.status, 201, await made.clone().text())
  const pm = (await made.json()) as { agent_id: string; token: string }
  const id = await make(me.token, p, { title: 'Send the March invoice' })
  await ok(call('PATCH', `/tasks/${id}`, me.token, { list_id: at.planning, size: 'tiny' }))
  await ok(call('PATCH', `/tasks/${id}`, me.token, { list_id: at.planned, assignee_ids: [pm.agent_id] }))
  await ok(call('PATCH', `/tasks/${id}`, pm.token, { list_id: at.work_started }))
  const toReview = () => call('PATCH', `/tasks/${id}`, pm.token, { list_id: at.internal_review })

  // No comment, then one with no link, then a link followed by a newer comment without one: refused, saying why.
  assert.match(await refusal(await toReview()), /links to the result: a web address, a Magoris doc or task, or an uploaded file/)
  await ok(comment(pm.token, id, 'Drafted the invoice.'))
  assert.match(await refusal(await toReview()), /latest comment on this task has no link/)
  await ok(
    comment(pm.token, id, [{ type: 'text', text: 'the draft', marks: [{ type: 'link', attrs: { href: 'https://example.com/invoice' } }] }]),
  )
  await ok(comment(pm.token, id, 'Waiting for your look.'))
  assert.match(await refusal(await toReview()), /no link/)
  assert.equal((await read(me.token, id)).task.list_id, at.work_started)

  // Its latest links the draft: Internal Review, the owner's.
  await ok(comment(pm.token, id, 'The draft invoice: https://example.com/invoice'))
  await ok(toReview())
  assert.deepEqual((await read(me.token, id)).task.assignee_ids, [me.ctx.actorId])

  // Approved: the agent that moved it there is told, and woken, to send the draft now.
  await ok(review(me.token, id, { verdict: 'approved', client_review: false }))
  const r = await call('GET', '/inbox?limit=100', pm.token)
  const notes = ((await r.json()) as { notifications: { object_id: string; reason: string; what: string | null }[] }).notifications
  assert.deepEqual(
    notes.filter((n) => n.object_id === id && n.what?.startsWith('Approved')).map((n) => [n.reason, n.what]),
    [['assigned', 'Approved. If it was a draft, send it now.']],
  )
  const t = (await read(me.token, id)).task
  assert.equal(t.list_id, at.done)
  assert.deepEqual(t.assignee_ids, [me.ctx.actorId])

  // A task with issues approved tells nobody that.
  const built = await inReview(me, p, at, 'Pricing page', 'medium')
  await ok(review(me.token, built, { verdict: 'approved', client_review: false }))
  const after = await json<{ notifications: { object_id: string }[] }>(call('GET', '/inbox?limit=100', pm.token))
  assert.equal(after.notifications.filter((n) => n.object_id === built).length, 0)
})

test('what links a result: a web address, a Magoris doc or task, or an uploaded file', () => {
  const para = (...content: unknown[]) => ({ type: 'doc', content: [{ type: 'paragraph', content }] })
  const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) })
  for (const linked of [
    para(text('Done: https://example.com/x')),
    para(text('the record', [{ type: 'link', attrs: { href: 'http://example.com' } }])),
    para(text('the doc', [{ type: 'link', attrs: { href: '/p/acme/docs/1' } }])),
    para({ type: 'taskref', attrs: { id: 'a' } }),
    para({ type: 'docref', attrs: { id: 'a', title: 'Brief' } }),
    { type: 'doc', content: [{ type: 'attachment', attrs: { fileId: '0190a0a0-0000-7000-8000-000000000000' } }] },
    { type: 'doc', content: [{ type: 'image', attrs: { fileId: '0190a0a0-0000-7000-8000-000000000000' } }] },
  ])
    assert.equal(linksResult(linked), true, JSON.stringify(linked))
  for (const unlinked of [
    para(text('Done, it is filed.')),
    para(text('see', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])),
    para(text('see', [{ type: 'link', attrs: { href: '//elsewhere' } }])),
    para({ type: 'mention', attrs: { id: 'a', label: 'Ovi' } }),
    null,
  ])
    assert.equal(linksResult(unlinked), false, JSON.stringify(unlinked))
})

test('a project that has not been switched has no reviews, and moves to Done as before', async () => {
  const me = await makeOwner()
  const r = await call('POST', '/projects', me.token, { name: 'Plain' })
  const p = ((await r.json()) as { id: string }).id
  const id = await make(me.token, p, { title: 'A task' })
  assert.match(await refusal(await review(me.token, id, { verdict: 'approved', client_review: false })), /works by stages/)
  assert.equal((await call('PATCH', `/tasks/${id}`, me.token, { completed: true })).status, 200)
  assert.ok((await read(me.token, id)).task.completed_at)
  assert.equal((await call('PATCH', `/projects/${p}/work-model`, me.token, { launched: true })).status, 409)
})
