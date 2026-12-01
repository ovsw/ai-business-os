import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addressOf, fromCloudflare, proxyHops } from '../src/http/limits.js'

/*
 * Who is asking, behind however many proxies the deployment has (#218).
 *
 * Rate limits are keyed on the address `addressOf` reads. Read one entry too
 * far from the end and the client wrote it: a fresh made-up address on every
 * request is a fresh allowance on every request.
 */

test('PROXY_HOPS is two when unset, and only a whole number from 1 to 10 counts', () => {
  /* Asked with an empty value, not `undefined`: that would read the test
     process's own PROXY_HOPS, and a machine that sets it would fail here. */
  assert.equal(proxyHops(''), 2)
  assert.equal(proxyHops('1'), 1)
  assert.equal(proxyHops('3'), 3)
  assert.equal(proxyHops('0'), 2)
  assert.equal(proxyHops('11'), 2)
  assert.equal(proxyHops('1.5'), 2)
  assert.equal(proxyHops('one'), 2)
})

test('two hops, the default: the entry before the last, as Railway writes it', () => {
  assert.equal(addressOf('203.0.113.9, 10.0.0.1', undefined, 2), '203.0.113.9')
  assert.equal(addressOf('made-up, 203.0.113.9, 10.0.0.1', undefined, 2), '203.0.113.9')
})

test('one hop, a proxy that appends: the last entry, whatever the client sent before it', () => {
  // The client sent `X-Forwarded-For: 198.51.100.1`; nginx appended who connected.
  assert.equal(addressOf('198.51.100.1, 203.0.113.9', undefined, 1), '203.0.113.9')
  assert.equal(addressOf('198.51.100.2, 203.0.113.9', undefined, 1), '203.0.113.9')
})

test('three hops: two appending proxies behind a load balancer', () => {
  assert.equal(addressOf('made-up, 203.0.113.9, 10.0.0.1, 10.0.0.2', undefined, 3), '203.0.113.9')
})

test('fewer entries than hops: the only one there is, or local with none', () => {
  assert.equal(addressOf('203.0.113.9', undefined, 2), '203.0.113.9')
  assert.equal(addressOf('203.0.113.9', undefined, 3), '203.0.113.9')
  assert.equal(addressOf(undefined, undefined, 1), 'local')
})

test('the hops count is read from PROXY_HOPS when not passed', () => {
  const before = process.env.PROXY_HOPS
  try {
    process.env.PROXY_HOPS = '1'
    assert.equal(addressOf('198.51.100.1, 203.0.113.9'), '203.0.113.9')
    delete process.env.PROXY_HOPS
    assert.equal(addressOf('198.51.100.1, 203.0.113.9'), '198.51.100.1')
  } finally {
    if (before === undefined) delete process.env.PROXY_HOPS
    else process.env.PROXY_HOPS = before
  }
})

test("Cloudflare's IPv6 block is 2a06:98c0::/29, not everything beginning 2a06:98", () => {
  assert.equal(fromCloudflare('2a06:98c0::1'), true)
  assert.equal(fromCloudflare('2a06:98c7:ffff::1'), true)
  assert.equal(fromCloudflare('2a06:98c8::1'), false)
  assert.equal(fromCloudflare('2a06:9800::1'), false)
  // So a CF-Connecting-IP is believed only from Cloudflare itself.
  assert.equal(addressOf('2a06:9801::1', '198.51.100.7', 1), '2a06:9801::1')
  assert.equal(addressOf('2a06:98c1::1', '198.51.100.7', 1), '198.51.100.7')
})
