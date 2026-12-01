import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeDb, withActor, uuidv7, makeOwner, addPerson, makeProject, bearerFor } from './helpers.js'
import { app } from '../src/http/routes.js'
import { notify } from '../src/notify.js'
import { closeRealtime } from '../src/realtime.js'

/*
 * A note put back to unread — `docs/specs/inbox.md`, "Unread again",
 * The caller's own only, and kept through the panel's opening.
 */

after(async () => {
  await closeRealtime()
  await closeDb()
})

async function call(path: string, token: string, body?: unknown) {
  const r = await app.request(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}

type Box = {
  notifications: { id: string; object_id: string; read_at: string | null; kept_unread: boolean }[]
  unread: Record<string, string>
}

async function assigned(ownerCtx: Parameters<typeof notify>[1], ws: string, project: string, to: string, title: string) {
  const id = uuidv7()
  await withActor(ownerCtx.actorId, async (tx) => {
    await tx`
      insert into task (id, workspace_id, project_id, author_id, title, sort_key)
      values (${id}, ${ws}, ${project}, ${ownerCtx.actorId}, ${title}, 'a0')`
    await notify(tx, ownerCtx, { objectType: 'task', objectId: id, assignees: [to] })
  })
  return id
}

test('put back, a note stays unread through the panel opening, until it is read by its id or with all', async () => {
  const { ctx, workspaceId } = await makeOwner()
  const p = await makeProject(ctx, workspaceId, 'Acme')
  const sam = await addPerson(ctx, workspaceId, 'member', [p])
  const token = await bearerFor(sam.actorId, workspaceId)
  const kept = await assigned(ctx, workspaceId, p, sam.actorId, 'Keep this one')
  const other = await assigned(ctx, workspaceId, p, sam.actorId, 'And this')

  // The panel opens: everything is read.
  const opened = await call('/api/inbox/read', token, {})
  assert.equal(opened.status, 200)
  assert.equal((opened.body.unread as Record<string, string>).assigned, '0')
  let box = (await call('/api/inbox', token)).body as unknown as Box
  const note = box.notifications.find((n) => n.object_id === kept)!
  assert.ok(note.read_at)
  assert.equal(note.kept_unread, false)

  // Put back: the bell counts it, and the answer says so.
  const back = await call('/api/inbox/unread', token, { id: note.id })
  assert.equal(back.status, 200)
  assert.equal((back.body.unread as Record<string, string>).assigned, '1')
  box = (await call('/api/inbox', token)).body as unknown as Box
  assert.equal(box.notifications.find((n) => n.id === note.id)?.read_at, null)
  assert.equal(box.notifications.find((n) => n.id === note.id)?.kept_unread, true)
  assert.equal(box.unread.assigned, '1')

  // The panel opening again passes over it.
  assert.equal(((await call('/api/inbox/read', token, {})).body.unread as Record<string, string>).assigned, '1')
  box = (await call('/api/inbox', token)).body as unknown as Box
  assert.equal(box.notifications.find((n) => n.id === note.id)?.read_at, null)
  assert.ok(box.notifications.find((n) => n.object_id === other)?.read_at)

  // Opened itself, it is read and no longer kept.
  assert.equal(((await call('/api/inbox/read', token, { id: note.id })).body.unread as Record<string, string>).assigned, '0')
  box = (await call('/api/inbox', token)).body as unknown as Box
  assert.ok(box.notifications.find((n) => n.id === note.id)?.read_at)
  assert.equal(box.notifications.find((n) => n.id === note.id)?.kept_unread, false)

  // Mark all as read takes the kept ones too.
  assert.equal((await call('/api/inbox/unread', token, { id: note.id })).status, 200)
  assert.equal(((await call('/api/inbox/read', token, {})).body.unread as Record<string, string>).assigned, '1')
  assert.equal(((await call('/api/inbox/read', token, { all: true })).body.unread as Record<string, string>).assigned, '0')
})

test('only your own note can be put back; anybody else’s, or none, is 404', async () => {
  const { ctx, workspaceId, token: ownerToken } = await makeOwner()
  const p = await makeProject(ctx, workspaceId, 'Acme')
  const sam = await addPerson(ctx, workspaceId, 'member', [p])
  const ada = await addPerson(ctx, workspaceId, 'member', [p])
  const samToken = await bearerFor(sam.actorId, workspaceId)
  const adaToken = await bearerFor(ada.actorId, workspaceId)
  const t = await assigned(ctx, workspaceId, p, sam.actorId, 'Sam’s')
  await call('/api/inbox/read', samToken, {})
  const [samNote] = await withActor(
    sam.actorId,
    (tx) => tx<{ id: string }[]>`select id from notification where actor_id = ${sam.actorId} and object_id = ${t}`,
  )

  // Ada and the owner cannot touch Sam's note, and are told nothing of it.
  assert.equal((await call('/api/inbox/unread', adaToken, { id: samNote!.id })).status, 404)
  assert.equal((await call('/api/inbox/unread', ownerToken, { id: samNote!.id })).status, 404)
  assert.equal((await call('/api/inbox/unread', samToken, { id: uuidv7() })).status, 404)
  assert.equal((await call('/api/inbox/unread', samToken, { id: 'not-an-id' })).status, 400)
  assert.equal((await call('/api/inbox/unread', samToken, {})).status, 400)
  const [still] = await withActor(
    sam.actorId,
    (tx) => tx<{ read_at: Date | null; kept_unread: boolean }[]>`select read_at, kept_unread from notification where id = ${samNote!.id}`,
  )
  assert.ok(still!.read_at, 'still read')
  assert.equal(still!.kept_unread, false)

  // A note about a task in the bin is not one the inbox lists, so it is not put back.
  await withActor(ctx.actorId, (tx) => tx`update task set deleted_at = now() where id = ${t}`)
  assert.equal((await call('/api/inbox/unread', samToken, { id: samNote!.id })).status, 404)
})
