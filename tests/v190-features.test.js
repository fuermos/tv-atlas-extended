'use strict'

const test = require('node:test')
const assert = require('assert/strict')
const http = require('http')
const { redactUrl, redactText } = require('../renderer/url-safety.js')
const Guard = require('../network-guard.js')
const streamProbe = require('../stream-probe.js')

test('v1.9 URL redaction strips userinfo, query strings and credentials in text', () => {
  assert.equal(
    redactUrl('https://user:pass@example.com/live/epg.xml?username=alice&token=secret#frag'),
    'https://example.com/live/epg.xml?…'
  )
  assert.equal(redactUrl('https://example.com/playlist.m3u'), 'https://example.com/playlist.m3u')
  assert.equal(redactUrl('not a url?token=secret'), 'not a url?…')
  const message = 'EPG 加载失败：HTTP 403 https://u:p@example.com/epg.xml?token=topsecret 详情'
  const redacted = redactText(message)
  assert.ok(!redacted.includes('topsecret'))
  assert.ok(!redacted.includes('u:p@'))
  assert.ok(redacted.includes('https://example.com/epg.xml?…'))
})

test('v1.9 host limiter caps concurrency and spaces requests per host', async () => {
  const limiter = Guard.createHostLimiter({ maxConcurrent: 2, minIntervalMs: 0, maxEntries: 10 })
  let active = 0
  let maxActive = 0
  const starts = []
  const tasks = [0, 1, 2, 3].map(() => limiter.run('example.com', async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    starts.push(Date.now())
    await new Promise(resolve => setTimeout(resolve, 60))
    active -= 1
  }))
  await Promise.all(tasks)
  assert.equal(maxActive, 2)
  assert.equal(limiter.stats().hosts, 1)

  const spaced = Guard.createHostLimiter({ maxConcurrent: 2, minIntervalMs: 70, maxEntries: 10 })
  const times = []
  await Promise.all([
    spaced.run('spaced.test', async () => { times.push(Date.now()) }),
    spaced.run('spaced.test', async () => { times.push(Date.now()) })
  ])
  times.sort((a, b) => a - b)
  assert.ok(times[1] - times[0] >= 55, `expected spacing >=55ms, got ${times[1] - times[0]}ms`)

  const waited = Guard.createHostLimiter({ maxConcurrent: 1, minIntervalMs: 0, maxEntries: 10 })
  waited.noteCooldown('cool.test', 110)
  const start = Date.now()
  await waited.run('cool.test', async () => {})
  assert.ok(Date.now() - start >= 90, 'cooldown should delay the next queued request')
})

test('v1.9 pinnedRequest connects to the validated address, not re-resolved DNS', async () => {
  let captured = null
  const server = http.createServer((req, res) => {
    captured = { host: req.headers.host, url: req.url }
    res.writeHead(200, { 'content-type': 'text/plain', 'x-pinned': 'yes' })
    res.end('pinned-ok')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = server.address().port
    const response = await Guard.pinnedRequest(new URL(`http://pinned.example:${port}/path?token=abc`), {
      addresses: [{ address: '127.0.0.1', family: 4 }],
      headers: { 'X-Test': '1' }
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('x-pinned'), 'yes')
    assert.equal(await response.text(), 'pinned-ok')
    assert.equal(captured.host, `pinned.example:${port}`)
    assert.equal(captured.url, '/path?token=abc')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('v1.9 assertPublicHost returns pinned records and rejects private answers', async () => {
  const publicRecords = await streamProbe.assertPublicHost(
    new URL('https://example.com/a.m3u8'),
    async () => [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }]
  )
  assert.equal(publicRecords.length, 2)
  assert.equal(publicRecords[0].address, '93.184.216.34')
  await assert.rejects(
    () => streamProbe.assertPublicHost(new URL('https://example.com/a.m3u8'), async () => [{ address: '10.0.0.8', family: 4 }]),
    /内网/
  )
})

test('v1.9 fetchPublicText retries 429/503 with Retry-After and sanitizes errors', async () => {
  const limiter = Guard.createHostLimiter({ maxConcurrent: 2, minIntervalMs: 0, maxEntries: 10 })
  const lookup = async () => [{ address: '93.184.216.34', family: 4 }]
  let calls = 0
  const tinyText = 'url\nhttps://example.com/live.m3u\n'
  const fetch429 = async () => {
    calls += 1
    if (calls === 1) return new Response('busy', { status: 429, headers: { 'retry-after': '0.15' } })
    return new Response(tinyText, { status: 200, headers: { 'content-type': 'text/plain' } })
  }
  const ok = await streamProbe.fetchPublicText('https://example.com/list.m3u', { fetch: fetch429, lookup, limiter })
  assert.equal(ok.ok, true)
  assert.equal(ok.text, tinyText)
  assert.equal(ok.finalUrl, 'https://example.com/list.m3u')
  assert.equal(calls, 2)

  const calls429 = []
  const failingFetch = async (url) => {
    calls429.push(url)
    if (calls429.length === 1) return new Response('busy', { status: 503, headers: { 'retry-after': '0' } })
    return new Response('still busy', { status: 503, headers: { 'retry-after': '0' } })
  }
  const still = await streamProbe.fetchPublicText('https://example.com/list.m3u', { fetch: failingFetch, lookup, limiter })
  assert.equal(still.ok, false)
  assert.equal(still.error, 'HTTP 503')
  assert.equal(calls429.length, 3)

  const errorResult = await streamProbe.fetchPublicText('https://example.com/list.m3u?token=secret', {
    lookup,
    limiter,
    fetch: async () => { throw new Error('connect failed https://example.com/list.m3u?token=secret') }
  })
  assert.equal(errorResult.ok, false)
  assert.ok(!errorResult.error.includes('secret'))
  assert.ok(errorResult.error.includes('?…'))
})

test('v1.9 network-guard parses Retry-After seconds and dates', () => {
  assert.equal(Guard.parseRetryAfterMs({ 'retry-after': '2' }, 0), 2000)
  assert.equal(Guard.parseRetryAfterMs({ 'retry-after': '0' }, 0), 150)
  assert.equal(Guard.parseRetryAfterMs({}, 1), 800)
  const future = new Date(Date.now() + 1500).toUTCString()
  const parsed = Guard.parseRetryAfterMs({ 'retry-after': future }, 0)
  assert.ok(parsed >= 150 && parsed <= 2500)
})