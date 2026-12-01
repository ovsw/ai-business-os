import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MENU_W, SWATCH } from '../src/ui/kit/labels.js'
import { LIST_TINTS } from '../src/ui/kit/marks.js'

/*
 * Three small looks (ovsw/ai-business-os#227). The browser test in
 * e2e/stage9.spec.ts measures the label menu as drawn; these hold the
 * numbers and classes the looks rest on, without a browser.
 */
const SRC = fileURLToPath(new URL('../src/', import.meta.url))
const read = (f: string) => readFileSync(`${SRC}${f}`, 'utf8')

test('the label menu is wide enough for its ten colours in one row', () => {
  assert.equal(LIST_TINTS.length, 10)
  /* Ten swatches, nine gaps of 8, and 12 inset either side. */
  const ten = LIST_TINTS.length * SWATCH + (LIST_TINTS.length - 1) * 8 + 2 * 12
  assert.ok(MENU_W >= ten, `the menu is ${MENU_W} wide and the ten need ${ten}`)
  const src = read('ui/kit/labels.tsx')
  assert.match(src, /width: MENU_W,/, 'the menu is drawn at MENU_W')
  const row = /data-testid="label-colours"[^>]*>/.exec(src)?.[0] ?? ''
  assert.ok(row, 'the colours row is there')
  assert.doesNotMatch(row, /flex-wrap/, 'the colours row never wraps')
})

test('Create, for a new label, is the menu’s primary button after the colours', () => {
  const src = read('ui/kit/labels.tsx')
  const colours = src.indexOf('data-testid="label-colours"')
  const make = src.indexOf('data-testid="label-make"')
  assert.ok(colours > 0 && make > colours, 'the button comes after the colours')
  assert.match(src.slice(colours, make), /<Button\s+tone="primary"/, 'the button is the kit’s primary')
})

test('a name in a person’s card has a line as tall as its letters', () => {
  const span = /data-testid="person-card-name"\s+className="([^"]*)"/.exec(read('ui/PersonCard.tsx'))?.[1] ?? ''
  assert.match(span, /\btext-title\b/)
  /* text-title is 24px; a 32px line keeps a descender (the p of "Grokpy") inside. */
  assert.match(span, /\bleading-8\b/, `the name's classes are "${span}"`)
})

test('“Remove from the workspace” stands on one line in a person’s ⋯ menu', () => {
  const src = read('ui/app/person.tsx')
  const width = /width=\{(\d+)\}[^]*?testId="person-menu"/.exec(src)?.[1]
  assert.ok(Number(width) >= 288, `the menu is ${width} wide; "Retirer de l’espace de travail" needs 288`)
  const button = /className="([^"]*)"[^<]*>\s*<Icon name="trash"[^]{0,200}?\{W\.removeFromWorkspace\}/.exec(src)?.[1] ?? ''
  assert.match(button, /\bwhitespace-nowrap\b/, `the button's classes are "${button}"`)
})
