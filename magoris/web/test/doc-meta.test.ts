import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cardMeta, rowMeta } from '../src/ui/docMeta.js'

/*
 * A written document's row in Files says who wrote it and when it changed,
 * not "Document"; an upload keeps what it is and its size, then who put it
 * there. A pinned card says the author, then when.
 */

test("a document's row says who wrote it and when it changed", () => {
  assert.equal(rowMeta({ kind: 'document', author_name: 'Yuri' }, 'Document', 'Updated 2m ago'), 'Yuri · Updated 2m ago')
})

test('a document with no change time falls back to what it is', () => {
  assert.equal(rowMeta({ kind: 'document', author_name: 'Yuri' }, 'Document', null), 'Yuri · Document')
  assert.equal(rowMeta({ kind: 'document', author_name: '' }, 'Document', null), 'Document')
})

test('an upload keeps what it is and its size, then who put it there', () => {
  assert.equal(rowMeta({ kind: 'file', author_name: 'Yuri' }, 'PDF · 2 MB', 'Updated 2m ago'), 'PDF · 2 MB · Yuri')
  assert.equal(rowMeta({ kind: 'folder', author_name: 'Yuri' }, 'Folder', 'Updated 2m ago'), 'Folder')
})

test('a pinned card says its author before when', () => {
  assert.equal(cardMeta({ kind: 'document', author_name: 'Yuri' }, 'Document', 'Updated 2m ago'), 'Yuri · Updated 2m ago')
  assert.equal(cardMeta({ kind: 'folder', author_name: 'Yuri' }, 'Folder', 'Updated 2m ago'), 'Updated 2m ago')
  assert.equal(cardMeta({ kind: 'file', author_name: 'Yuri' }, 'Image', null), 'Yuri · Image')
})
