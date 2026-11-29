import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alsoSaid, verb, verbAlone } from '../src/data/said.js'

/*
 * A task tells its own story (ovsw/ai-business-os#200): a branch or pull
 * request that names an issue an external blocker holds is refused, and the
 * task's thread says so — which issue, and the blocker that holds it —
 * where only the worker's log said it before.
 */
const event = (meta: Record<string, unknown>) => ({
  id: 'e',
  at: '2026-11-29T10:00:00Z',
  actor_id: 'a',
  actor_name: 'Ovi',
  action: 'task.update',
  origin: 'github',
  object_type: 'task',
  object_id: 't',
  object_title: 'Shop',
  object_number: 12,
  meta,
})

test('a start a blocker refused says which issue, and what holds it', () => {
  const e = event({ issue: 'Payments', held_by: 'Stripe account', issue_id: 'i', blocker_id: 'b' })
  assert.equal(verb(e), 'couldn’t start an issue of')
  assert.equal(verbAlone(e), 'couldn’t start an issue')
  assert.equal(alsoSaid(e), '“Payments” · held by “Stripe account”')
})

test('an issue changed is still said as before', () => {
  const e = event({ issue: 'Payments', issue_stage: 'building' })
  assert.equal(verb(e), 'changed an issue of')
  assert.doesNotMatch(alsoSaid(e) ?? '', /held/)
})
