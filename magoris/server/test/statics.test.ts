import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { oddPath, serveFiles } from '../src/http/statics.js'

test('an address that spells a dot, slash, backslash, percent or nul in percent-encoding is odd', () => {
  for (const url of [
    'http://h/%2e%2e/secret',
    'http://h/assets/%2E%2E%2Fsecret',
    'http://h/a%2fb',
    'http://h/a%5cb',
    'http://h/a%255c',
    'http://h/a%00.js',
    'http://h/a/../b',
    'http://h/./a',
    'http://h/a/..',
    'http://h/a\\b',
    '/%2e/hello.txt',
    '/%2e/hello.txt?next=http://example.com/',
    '/a://b/%2e%2e/secret',
  ]) {
    assert.equal(oddPath(url), true, url)
  }
  for (const url of [
    'http://h/',
    'http://h/assets/index-3f9a.js',
    'http://h/studio/website/tasks/41',
    'http://h/a.b/c..d/...',
    'http://h/f/acme?next=%2Fhome',
    'http://h/x#%2e%2e',
    'http://h/caf%C3%A9',
    '/hello.txt?next=http://example.com/%2e%2e/',
    '/hello.txt',
    'http://h',
  ]) {
    assert.equal(oddPath(url), false, url)
  }
})

/* Through the real adapter and a raw request line: `fetch` would tidy the
   dots out of the address before it left. */
function get(
  base: string,
  path: string,
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  const { hostname, port } = new URL(base)
  return new Promise((done, fail) => {
    const req = request({ hostname, port, path, method: 'GET' }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        body += chunk
      })
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    req.on('error', fail)
    req.end()
  })
}

test('the built files: an odd address is not found, and every file found carries the guard rails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'statics-'))
  writeFileSync(join(dir, 'hello.txt'), 'hello')
  mkdirSync(join(dir, 'api'))
  writeFileSync(join(dir, 'api', 'inside.txt'), 'inside')
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'assets', 'app.js'), 'ok')

  const app = new Hono()
  /* The app's own: the guard rails by path, never on the API. */
  app.use('*', async (c, next) => {
    await next()
    if (!/^\/(api|auth|ws)(\/|$)/.test(c.req.path)) c.header('x-guard', 'page')
  })
  serveFiles(app, relative(process.cwd(), dir), () => ({ 'x-guard': 'file' }))
  app.notFound((c) => c.text('app', 404))

  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((done) => server.once('listening', done))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const hello = await get(base, '/hello.txt')
    assert.equal(hello.status, 200)
    assert.equal(hello.body, 'hello')
    assert.equal(hello.headers['x-guard'], 'page')

    /* A file under an address the path middleware leaves alone still
       carries the rails, from the file itself. */
    const inside = await get(base, '/api/inside.txt')
    assert.equal(inside.status, 200)
    assert.equal(inside.body, 'inside')
    assert.equal(inside.headers['x-guard'], 'file')

    /* An encoded slash, backslash or percent sign reaches the app as it
       was sent. A dot segment, encoded or not, the adapter has already
       resolved by then, so the guard reads the address as sent for those. */
    for (const path of [
      '/assets%2fapp.js',
      '/assets/%252e%252e/hello.txt',
      '/assets/..%5chello.txt',
      '/assets/%2e%2e%2fhello.txt',
      '/%2e/hello.txt',
      '/assets/%2E%2E/hello.txt',
      '/./hello.txt',
    ]) {
      const odd = await get(base, path)
      assert.equal(odd.status, 404, path)
      assert.equal(odd.body, 'Not found', path)
    }
    const oddApi = await get(base, '/api/%252e%252e/hello.txt')
    assert.equal(oddApi.status, 404)
    assert.deepEqual(JSON.parse(oddApi.body), { error: { code: 'not_found' } })

    /* An address no file answers is still the app's. */
    const missing = await get(base, '/studio/website')
    assert.equal(missing.status, 404)
    assert.equal(missing.body, 'app')
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
