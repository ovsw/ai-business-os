import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asDoc, lineParts, plain, trimmed, type Named } from '../src/data/doc.js'

const sam: Named = { label: '@Sam', node: { type: 'mention', attrs: { id: 's', label: 'Sam' } } }
const samantha: Named = { label: '@Samantha', node: { type: 'mention', attrs: { id: 'sa', label: 'Samantha' } } }
const inline = (doc: unknown) => (doc as { content: { content: unknown[] }[] }).content[0]!.content

/* docs/specs/task-mentions.md — a name is matched whole, longest first. */
test('@Sam is not the start of @Samantha', () => {
  assert.deepEqual(inline(asDoc('@Samantha and @Sam', [], [sam, samantha])), [samantha.node, { type: 'text', text: ' and ' }, sam.node])
  assert.deepEqual(inline(asDoc('ask @Samantha', [], [sam])), [{ type: 'text', text: 'ask @Samantha' }])
})

/* docs/specs/comments.md — an edit is given what the line can hold. */
test('an edit is given the words, and keeps what the line cannot hold beside it', () => {
  const body = asDoc('thanks @Sam for this', [], [sam])
  assert.equal(plain(body), 'thanks @Sam for this')
  const list = {
    type: 'bulletList',
    content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }],
  }
  const heading = { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] }
  const picture = { type: 'attachment', attrs: { fileId: 'f' } }
  const marked = { type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'comment' }] }] }
  const { words, extras } = lineParts({ type: 'doc', content: [heading, ...body.content, list, picture, marked] })
  assert.deepEqual(words, [...body.content, list])
  assert.deepEqual(extras, [heading, picture, marked])
})

test('the empty lines round what was written are not sent', () => {
  const blank = { type: 'paragraph' }
  const said = { type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }
  assert.deepEqual(trimmed([blank, said, blank, said, blank, blank]), [said, blank, said])
  assert.deepEqual(trimmed([blank]), [])
})
