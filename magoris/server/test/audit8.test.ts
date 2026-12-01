import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { v7 as uuidv7 } from 'uuid'
import { app } from '../src/http/routes.js'
import { closeRealtime } from '../src/realtime.js'
import { authenticate } from '../src/auth/context.js'
import { nextUrl } from '../src/http/preview.js'
import { setMarkdownPool, TooComplex } from '../src/mcp/markdownPool.js'
import { asTableOwner, closeDb, makeOwner } from './helpers.js'

/*
 * The small findings of Tuff's eighth audit that hold for Magoris (#221):
 * a file key that does not decode, a redirect that is no address, and an
 * MCP body that spends its person's minute as well as its token's.
 */

after(async () => {
  await closeRealtime()
  await closeDb()
})

test('a redirect whose Location is no address ends the preview, it does not throw', () => {
  const from = new URL('https://site.example/a')
  assert.equal(nextUrl('http://exa mple.com/', from), null)
  assert.equal(nextUrl('https://[::1', from), null)
  assert.equal(nextUrl('/b?c=1', from)?.href, 'https://site.example/b?c=1')
  assert.equal(nextUrl('https://other.example/x', from)?.href, 'https://other.example/x')
})

test('a file key that does not decode is not found, not an error', async () => {
  const r = await app.request('/api/blob/%E0%A4%A?token=x')
  assert.equal(r.status, 404)
  assert.deepEqual(await r.json(), { error: { code: 'not_found' } })
})

test('an MCP body spends its person’s minute as well as its token’s', async () => {
  await setMarkdownPool({
    read() {
      return Promise.reject(new TooComplex())
    },
    async close() {},
  })
  try {
    const o = await makeOwner()
    const made = await app.request('/api/tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${o.token}` },
      body: JSON.stringify({ name: 'mcp' }),
    })
    const tok = ((await made.json()) as { token: string }).token
    const ctx = await authenticate(`Bearer ${tok}`)
    assert.ok(ctx?.tokenId)
    const hits = async (key: string) =>
      (await asTableOwner()<{ n: number }[]>`select coalesce(sum(hits), 0)::int as n from rate_window where key = ${key}`)[0]!.n
    let n = 0
    const one = async () => {
      const r = await app.request('/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: ++n,
          method: 'tools/call',
          params: { name: 'update_message', arguments: { message_id: uuidv7(), body: 'hello **there**' } },
        }),
      })
      return (await r.json()) as { result: { content: { text: string }[]; isError?: boolean } }
    }

    const token0 = await hits(`t:${ctx.tokenId}`)
    const person0 = await hits(`a:${o.ctx.actorId}`)
    for (let i = 0; i < 3; i++) await one()
    const token = (await hits(`t:${ctx.tokenId}`)) - token0
    const person = (await hits(`a:${o.ctx.actorId}`)) - person0
    // Each body spent one of the token's minute, and as many of its person's.
    assert.equal(token, 3)
    assert.equal(person, token)

    // The person's minute spent elsewhere, the token's fresh: the body is not read.
    await asTableOwner()`
      insert into rate_window (key, window_start, hits)
      select ${`a:${o.ctx.actorId}`}, to_timestamp(floor(extract(epoch from now()) / 60) * 60) + make_interval(secs => s), 100000
      from (values (0), (60)) v(s)
      on conflict (key, window_start) do update set hits = 100000`
    const refused = await one()
    assert.equal(refused.result.isError, true)
    assert.match(refused.result.content[0]!.text, /rate_limited/)
  } finally {
    await setMarkdownPool(null)
  }
})
