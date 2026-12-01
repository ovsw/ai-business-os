/**
 * A picture is kept only if its bytes are a PNG, JPEG, GIF or WebP, whatever
 * type the upload said it was: an SVG sent as `image/png` is refused on every
 * upload that keeps a picture (a person's face, a project's icon, the
 * workspace's icon). An agent's face is in `agents.test.ts`.
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { closeDb, makeOwner, makeProject } from './helpers.js'
import { rasterOf } from '../src/http/files.js'

after(async () => {
  await closeRealtime()
  await closeDb()
})

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

const upload = async (path: string, token: string, bytes: Uint8Array<ArrayBuffer>, type: string) => {
  const form = new FormData()
  form.append('file', new Blob([bytes], { type }), 'picture.png')
  const res = await app.request(path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
  return res.status
}

test('rasterOf names a picture by its bytes alone', () => {
  assert.equal(rasterOf(PNG), 'image/png')
  assert.equal(rasterOf(JPEG), 'image/jpeg')
  assert.equal(rasterOf(SVG), null)
  assert.equal(rasterOf(new Uint8Array()), null)
})

test('an SVG sent as a PNG is refused as a face, a project icon and a workspace icon', async () => {
  const boss = await makeOwner()
  const project = await makeProject(boss.ctx, boss.workspaceId, 'Pictures')

  for (const path of ['/api/me/avatar', `/api/projects/${project}/icon`, '/api/workspace/icon']) {
    assert.equal(await upload(path, boss.token, SVG, 'image/png'), 400, `${path}: an SVG said to be a PNG`)
    assert.equal(await upload(path, boss.token, SVG, 'image/svg+xml'), 400, `${path}: an SVG`)
    assert.equal(await upload(path, boss.token, PNG, 'image/png'), 200, `${path}: a PNG`)
    // A real picture is kept whatever the form called it.
    assert.equal(await upload(path, boss.token, JPEG, 'application/octet-stream'), 200, `${path}: a JPEG said to be nothing`)
  }
})
