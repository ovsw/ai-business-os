import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readAddress } from '../src/magorisAddress.js'

/*
 * What a Magoris address is (ovsw/ai-business-os#203): Slack's previews read
 * it strictly, the agent tools loosely. Only the reading, without a server.
 */
const site = 'https://app.magoris.com'
const id = '01a2277b-2be3-754e-8d29-cfddf05f48bd'

test('a task, an announcement, a file and a project, by their addresses', () => {
  assert.deepEqual(readAddress(`${site}/acme/os/tasks/15`, site), { ws: 'acme', project: 'os', kind: 'task', number: 15, id: null })
  assert.equal(readAddress(`${site}/acme/os/posts/3`, site)?.kind, 'post')
  assert.equal(readAddress(`${site}/acme/os/files/7`, site)?.kind, 'file')
  assert.equal(readAddress(`${site}/acme/os`, site)?.kind, 'project')
  assert.equal(readAddress(`${site}/acme/os/tasks`, site)?.kind, 'project')
})

test('http or https, www, a query, a fragment and a trailing slash are all the same address', () => {
  for (const raw of [
    'http://app.magoris.com/acme/os/tasks/15',
    'https://www.app.magoris.com/acme/os/tasks/15',
    `${site}/acme/os/tasks/15?view=board&beside=x`,
    `${site}/acme/os/tasks/15#comment-4`,
    `${site}/acme/os/tasks/15/`,
    `  ${site}/acme/os/tasks/15  `,
  ]) {
    assert.equal(readAddress(raw, site)?.number, 15, raw)
  }
})

test('another host, another scheme, or a page that is not one of ours is not an address', () => {
  assert.equal(readAddress('https://elsewhere.example/acme/os/tasks/15', site), null)
  assert.equal(readAddress('https://magoris.com.evil.example/acme/os/tasks/15', site), null)
  assert.equal(readAddress('ftp://app.magoris.com/acme/os/tasks/15', site), null)
  assert.equal(readAddress(`${site}/acme/os/people/15`, site), null)
  assert.equal(readAddress(`${site}/acme`, site), null)
  assert.equal(readAddress('OS-15', site), null)
  assert.equal(readAddress(`${site}/acme/os/tasks/15`, null), null)
})

test('loosely, as the agent tools read it: segments after the number are ignored, and an id may stand for the number', () => {
  assert.equal(readAddress(`${site}/acme/os/tasks/15/more`, site), null)
  assert.equal(readAddress(`${site}/acme/os/tasks/15/more`, site, { loose: true })?.number, 15)
  assert.equal(readAddress(`${site}/acme/os/tasks/${id}`, site), null)
  assert.deepEqual(readAddress(`${site}/acme/os/tasks/${id.toUpperCase()}`, site, { loose: true }), {
    ws: 'acme',
    project: 'os',
    kind: 'task',
    number: null,
    id,
  })
  assert.equal(readAddress(`${site}/acme/os/tasks/not-a-number`, site, { loose: true }), null)
})
