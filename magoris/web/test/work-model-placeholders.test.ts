import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/*
 * A field's placeholder holds an example, "e.g. …", and never says what the
 * field is for: that is the tip beside its label. Checked in the work
 * model's screens (ovsw/ai-business-os#179), where four fields once said
 * "Title of an issue" or "Why it's rejected" in the field itself.
 */
const SRC = fileURLToPath(new URL('../src/', import.meta.url))
const read = (f: string) => readFileSync(`${SRC}${f}`, 'utf8')

/** Each screen, and the words file its `W` is. */
const SCREENS = [
  ['ui/workModel.tsx', 'words/workModel.ts'],
  ['ui/blockers.tsx', 'words/blockers.ts'],
  ['ui/internalBlockers.tsx', 'words/internalBlockers.ts'],
] as const

test('every placeholder on the work model’s screens is an example, starting “e.g.”', () => {
  let seen = 0
  for (const [screen, words] of SCREENS) {
    const said = read(words)
    /* Set on the field, or handed to the one that draws it (a reason's `example`). */
    for (const [, key] of read(screen).matchAll(/(?:placeholder|example)=\{W\.(\w+)\}/g)) {
      seen++
      const english = new RegExp(`\\b${key}: \\[\\s*'([^']*)'`).exec(said)?.[1]
      assert.ok(english !== undefined, `${screen}: W.${key} is not in ${words}`)
      assert.match(english, /^e\.g\. /, `${screen}: the placeholder W.${key} says “${english}”`)
    }
    /* No placeholder that is not a word: a string written in place. */
    assert.doesNotMatch(read(screen), /placeholder="/, `${screen} has a placeholder written in place`)
  }
  assert.ok(seen >= 9, `only ${seen} placeholders found: the check is reading the wrong thing`)
})

/*
 * No field of the work model's screens is taken for a login (#200): Proton
 * Pass offered "Log in as…" on the title of a task in the split form and on
 * the title of an issue. Every text field and every form there carries
 * `notALogin`, whose marks include the one each password manager reads.
 */
test('every field and form on the work model’s screens says it is not a login', () => {
  const kit = read('ui/kit/fields.tsx')
  for (const mark of ['data-1p-ignore', 'data-lpignore', 'data-bwignore', 'data-protonpass-ignore']) {
    assert.match(kit, new RegExp(`'${mark}': 'true'`), `notALogin has no ${mark}`)
  }
  let seen = 0
  for (const [screen] of SCREENS) {
    for (const [, tag, rest] of read(screen).matchAll(/<(input|textarea|form)\b([^>]*)/g)) {
      if (/type="(checkbox|radio|file|hidden)"/.test(rest ?? '')) continue
      seen++
      assert.match(rest ?? '', /\{\.\.\.notALogin\}/, `${screen}: a <${tag}> without notALogin`)
    }
  }
  assert.ok(seen >= 10, `only ${seen} fields found: the check is reading the wrong thing`)
})
