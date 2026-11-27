import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gutterFor, LANGUAGES, languageName, languageOf, loadLit } from '../src/data/code.js'

/* docs/specs/rich-text.md — a code block's language, by any of its names. */
test('a fence’s short name is the language the picker writes', () => {
  assert.equal(languageOf('ts')?.id, 'typescript')
  assert.equal(languageOf('typescript')?.id, 'typescript')
  assert.equal(languageOf(' PY ')?.id, 'python')
  assert.equal(languageOf('yml')?.id, 'yaml')
  assert.equal(languageOf('mermaid'), null)
  assert.equal(languageOf(''), null)
  assert.equal(languageOf(null), null)
})

test('the bar names a known language, says an unknown one as written, and nothing for none', () => {
  assert.equal(languageName('ts'), 'TypeScript')
  assert.equal(languageName('csharp'), 'C#')
  assert.equal(languageName('mermaid'), 'mermaid')
  assert.equal(languageName('<script>'), null)
  assert.equal(languageName(null), null)
})

test('every language the picker offers is one the highlighter knows', async () => {
  const lit = await loadLit()
  for (const l of LANGUAGES) {
    /* Asked by name, not guessed: the tree says the grammar it was read in. */
    assert.equal(lit.guessed(lit.tree('x', l.id)), l.id)
  }
  const runs = lit.lines(lit.tree('const a = 1\n// two', 'ts'))
  assert.equal(runs.length, 2)
  assert.ok(runs[0]!.some((r) => r.text === 'const' && r.classes.includes('hljs-keyword')))
  assert.ok(runs[1]!.some((r) => r.classes.includes('hljs-comment')))
})

test('the numbers’ column grows with the longest number', () => {
  assert.equal(gutterFor(1), 44)
  assert.equal(gutterFor(99), 44)
  assert.equal(gutterFor(1000), 60)
})

test('words that read as no language are still drawn', async () => {
  const lit = await loadLit()
  const t = lit.tree('hello world\nplain words', null)
  assert.equal(lit.guessed(t), null)
  assert.deepEqual(
    lit.lines(t).map((l) => l.map((r) => r.text).join('')),
    ['hello world', 'plain words'],
  )
})
