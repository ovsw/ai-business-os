import { test } from 'node:test'
import assert from 'node:assert/strict'

/*
 * A room opens with the cards of the tasks its messages name.
 *
 * `tasksOnPage` finds the tasks a page of messages names, and `cardsWithin`
 * is what a room waits on before it is drawn: settled when every card is in
 * hand, or after its time, whichever is first. Once a card has been read it
 * is known, so the next page naming it waits for nothing.
 */

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'

/* A pretend browser whose server answers for A and C at once, and never for B. */
const asked: string[] = []
const storage = new Map<string, string>()
const fakeStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
}
for (const [k, v] of Object.entries({
  localStorage: fakeStorage,
  sessionStorage: fakeStorage,
  fetch: (url: string) => {
    asked.push(url)
    if (url.includes(B)) return new Promise(() => {})
    return Promise.resolve(
      new Response(JSON.stringify({ card: { id: url } }), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
  },
})) {
  Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true })
}

/* A card is read again after a minute: that timer must not hold the test open. */
const realSetTimeout = globalThis.setTimeout
globalThis.setTimeout = ((fn: () => void, ms?: number) => {
  const t = realSetTimeout(fn, ms)
  if ((ms ?? 0) >= 10_000) t.unref()
  return t
}) as typeof setTimeout

const ref = (id: string) => ({ type: 'taskref', attrs: { id } })

test('the tasks a page names, and the ones its messages became, once each', async () => {
  const { tasksOnPage } = await import('../src/ui/TaskCard.jsx')
  const page = [
    { body: { type: 'doc', content: [{ type: 'paragraph', content: [ref(A), ref(B)] }] } },
    { body: { type: 'doc', content: [ref(A)] }, promoted_task_id: C },
    { body: 'plain words', promoted_task_id: null },
  ]
  assert.deepEqual(tasksOnPage(page).sort(), [A, B, C].sort())
})

test('a room waits for its cards, but no longer than its time, and a card read once is known', async () => {
  const { cardsKnown, cardsWithin } = await import('../src/ui/TaskCard.jsx')
  assert.equal(cardsKnown([A, C]), false, 'nothing read yet')
  assert.equal(cardsKnown(['not-a-task']), true, 'what is not a task is never waited for')

  await cardsWithin([A, C], 5000)
  assert.equal(cardsKnown([A, C]), true, 'both answered, both in hand')

  const started = Date.now()
  await cardsWithin([A, B], 150)
  const took = Date.now() - started
  assert.ok(took >= 140 && took < 2000, `a card that never answers holds the room for its time only (${took} ms)`)
  assert.equal(cardsKnown([B]), false)

  const before = asked.length
  await cardsWithin([A, C])
  assert.equal(asked.length, before, 'cards already in hand are not asked for again')
})
