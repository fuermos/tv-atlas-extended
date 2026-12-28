'use strict'

const test = require('node:test')
const assert = require('assert/strict')
const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')

if (typeof global.window === 'undefined') global.window = {}

const {
  createSubtitleEngine,
  DEFAULT_SUBTITLE_CONFIG,
  validateExternalAsrEndpoint,
  externalAsrEndpoint
} = require('../subtitle.js')
const { createArtworkProxy, DEFAULT_MAX_CACHE_ENTRIES } = require('../artwork-proxy.js')
const StreamProbe = require('../stream-probe.js')
require('../renderer/tv-utils.js')
require('../renderer/library-tools.js')
const SourceHealth = require('../renderer/source-health.js')
const TVUtils = global.window.TVUtils
const LibraryTools = global.window.TVLibraryTools

const UUID_A = 'aaaaaaaa-1111-4111-8111-111111111111'

function makePng() {
  function chunk(type, payload) {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(payload.length, 0)
    return Buffer.concat([length, Buffer.from(type, 'ascii'), payload, Buffer.alloc(4)])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(32, 0)
  ihdr.writeUInt32BE(32, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', Buffer.from([1, 2, 3])),
    chunk('IEND', Buffer.alloc(0))
  ])
}

test('v1.10 external ASR endpoint validation and URL form normalization', () => {
  assert.equal(externalAsrEndpoint('http://192.168.0.3:8000'), 'http://192.168.0.3:8000/v1/audio/transcriptions')
  assert.equal(externalAsrEndpoint('http://192.168.0.3:8000/v1'), 'http://192.168.0.3:8000/v1/audio/transcriptions')
  assert.equal(externalAsrEndpoint('http://192.168.0.3:8000/v1/audio/transcriptions'), 'http://192.168.0.3:8000/v1/audio/transcriptions')
  assert.equal(validateExternalAsrEndpoint('').ok, false)
  assert.equal(validateExternalAsrEndpoint('ftp://example.com/v1').ok, false)
  assert.equal(validateExternalAsrEndpoint('http://user:pass@example.com/v1').ok, false)
  assert.equal(validateExternalAsrEndpoint('http://127.0.0.1:8000/v1').ok, true)
})

test('v1.10 external ASR test returns structured diagnostics without leaking secrets', async () => {
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      if (req.url !== '/v1/audio/transcriptions') {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end('{"error":"not found"}')
        return
      }
      const body = Buffer.concat(chunks).toString('latin1')
      const modelMatch = /name="model"\r\n\r\n([^\r]+)/.exec(body)
      const model = modelMatch ? modelMatch[1] : ''
      if (model === 'auth-model') {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end('{"error":"bad key https://secret.example/v1?token=leak"}')
        return
      }
      if (model === 'missing-model') {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('no route')
        return
      }
      if (model === 'badjson-model') {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        res.end('<html>not json</html>')
        return
      }
      if (model === 'empty-model') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ text: '', language: 'auto' }))
        return
      }
      if (model === 'slow-model') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ text: 'late' }))
        }, 600)
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ text: 'hello', language: 'en' }))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-asr-diag-test-'))
  const appDir = path.join(__dirname, '..')
  const engine = createSubtitleEngine({
    appDir,
    resourcesPath: appDir,
    isPackaged: false,
    dataDir,
    getConfig: () => ({ ...DEFAULT_SUBTITLE_CONFIG, engine: 'external', externalAsrUrl: `${baseUrl}/v1` }),
    sendToRenderer: () => {}
  })
  const cfg = model => ({
    engine: 'external',
    externalAsrUrl: `${baseUrl}/v1`,
    externalAsrModel: model,
    externalAsrApiKey: 'test-secret-key'
  })
  try {
    const ok = await engine.testExternalAsr(cfg('Qwen3-ASR-0.6B'))
    assert.equal(ok.ok, true)
    assert.equal(ok.httpStatus, 200)
    assert.equal(ok.responseBytes > 0, true)
    assert.equal(ok.requestBytes > 0, true)
    assert.equal(ok.emptyTranscript, false)
    assert.equal(ok.authConfigured, true)
    assert.equal(ok.endpoint, `${baseUrl}/v1/audio/transcriptions`)
    assert.ok(!JSON.stringify(ok).includes('test-secret-key'))

    const empty = await engine.testExternalAsr(cfg('empty-model'))
    assert.equal(empty.ok, true)
    assert.equal(empty.emptyTranscript, true)
    assert.equal(empty.text, '')

    const auth = await engine.testExternalAsr(cfg('auth-model'))
    assert.equal(auth.ok, false)
    assert.equal(auth.errorKind, 'auth')
    assert.equal(auth.httpStatus, 401)
    assert.ok(auth.hint.length > 0)
    assert.match(auth.error, /HTTP 401/)
    assert.ok(!auth.error.includes('leak'))
    assert.ok(auth.error.includes('?…'))

    const missing = await engine.testExternalAsr(cfg('missing-model'))
    assert.equal(missing.ok, false)
    assert.equal(missing.errorKind, 'endpoint')
    assert.equal(missing.httpStatus, 404)

    const badJson = await engine.testExternalAsr(cfg('badjson-model'))
    assert.equal(badJson.ok, false)
    assert.equal(badJson.errorKind, 'response')
    assert.equal(badJson.httpStatus, 200)

    const timedOut = await engine.testExternalAsr(cfg('slow-model'), { timeoutMs: 150 })
    assert.equal(timedOut.ok, false)
    assert.equal(timedOut.errorKind, 'timeout')
    assert.ok(timedOut.ms >= 100 && timedOut.ms < 2000, `unexpected timeout duration ${timedOut.ms}`)

    const badUrl = await engine.testExternalAsr({ engine: 'external', externalAsrUrl: 'http://user:pass@127.0.0.1:8000/v1' })
    assert.equal(badUrl.ok, false)
    assert.equal(badUrl.errorKind, 'config')
    assert.ok(!badUrl.endpoint.includes('pass'))
    assert.ok(!badUrl.endpoint.includes('user'))

    const refused = await engine.testExternalAsr({ engine: 'external', externalAsrUrl: 'http://127.0.0.1:1/v1' }, { timeoutMs: 2000 })
    assert.equal(refused.ok, false)
    assert.equal(refused.errorKind, 'network')
    assert.ok(refused.hint.length > 0)
  } finally {
    engine.stop()
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('v1.10 artwork URLs always pass through the proxy and reject unsafe input', () => {
  const prevAtlas = global.window.tvAtlas
  try {
    global.window.tvAtlas = { artworkUrl: url => 'artwork?url=' + encodeURIComponent(url) }
    const proxied = TVUtils.artworkSrc('https://img.example/logo.png?token=abc')
    assert.equal(proxied, 'artwork?url=' + encodeURIComponent('https://img.example/logo.png?token=abc'))
    assert.equal(TVUtils.artworkSrc('https://user:pass@img.example/logo.png'), '')
    assert.equal(TVUtils.artworkSrc('javascript:alert(1)'), '')
    assert.equal(TVUtils.artworkSrc('http://img.example/a b.png'), '')
    assert.equal(TVUtils.artworkSrc('http://img.example/logo.svg\\x'), '')
    global.window.tvAtlas = { artworkUrl: () => '' }
    assert.equal(TVUtils.artworkSrc('https://img.example/logo.png'), '')
    global.window.tvAtlas = {}
    assert.equal(TVUtils.artworkSrc('https://img.example/logo.png'), '')
  } finally {
    global.window.tvAtlas = prevAtlas
  }
})

test('v1.10 stationSources combines primary and mirrors safely with a cap', () => {
  const many = []
  for (let i = 0; i < 12; i += 1) many.push(`https://m${i}.example/live.m3u8`)
  const sources = TVUtils.stationSources({
    url: 'https://primary.example/live.m3u8',
    mirrors: [
      'https://primary.example/live.m3u8',
      'https://backup.example/live.m3u8',
      'https://u:p@blocked.example/live.m3u8',
      'ftp://bad.example/live',
      'javascript:alert(1)',
      ...many
    ]
  })
  assert.equal(sources[0], 'https://primary.example/live.m3u8')
  assert.equal(sources[1], 'https://backup.example/live.m3u8')
  assert.equal(sources.length, 1 + TVUtils.MAX_STATION_MIRRORS)
  assert.ok(sources.every(url => url.startsWith('https://')))
  assert.deepEqual(TVUtils.stationSources(null), [])
})

test('v1.10 M3U parser merges same-channel lines into mirrors', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="cctv1" tvg-name="CCTV1" tvg-logo="https://img.example/1.png" group-title="央视",CCTV-1',
    'https://example.com/live1.m3u8',
    '#EXTINF:-1 tvg-id="cctv1" tvg-logo="https://img.example/fallback.png",CCTV-1 HD',
    'https://example.com/live1-alt.m3u8',
    '#EXTINF:-1 tvg-id="cctv1",CCTV-1 backup',
    'https://example.com/live1-alt2.m3u8',
    '#EXTINF:-1 tvg-id="cctv1",CCTV-1 duplicate',
    'https://example.com/live1.m3u8',
    '#EXTINF:-1,Local Radio',
    'http://radio.example/stream',
    '#EXTINF:-1,Local Radio',
    'http://radio.example/stream-2',
    '#EXTINF:-1,Bad Credentials',
    'https://user:pass@example.com/secret.m3u8'
  ].join('\n')
  const stations = LibraryTools.parseM3u(m3u, { kind: 'tv' })
  const cctv = stations.find(station => station.tvgId === 'cctv1')
  assert.equal(cctv.name, 'CCTV-1')
  assert.equal(cctv.url, 'https://example.com/live1.m3u8')
  assert.deepEqual(cctv.mirrors, ['https://example.com/live1-alt.m3u8', 'https://example.com/live1-alt2.m3u8'])
  assert.equal(cctv.favicon, 'https://img.example/1.png')
  const radio = stations.find(station => station.name === 'Local Radio')
  assert.equal(radio.mirrors.length, 1)
  assert.equal(stations.some(station => station.name === 'Bad Credentials'), false)
  // Same URL under a different name stays a separate station as before.
  const dup = LibraryTools.parseM3u([
    '#EXTM3U',
    '#EXTINF:-1,One', 'https://example.com/a.m3u8',
    '#EXTINF:-1,Two', 'https://example.com/a.m3u8'
  ].join('\n'))
  assert.equal(dup.length, 2)
})

test('v1.10 source health tracks regional restriction and clears on success', () => {
  const now = 1_800_000_000_000
  let health = {}
  const first = SourceHealth.recordFailure(health, UUID_A, now, 'HTTP 403', { regional: true })
  health = first.health
  assert.equal(first.entry.regional, true)
  assert.equal(first.coolingDown, false)
  health = SourceHealth.markRegional(health, UUID_A, now + 10, '地区受限 HTTP 403')
  assert.equal(health[UUID_A].regional, true)
  assert.equal(health[UUID_A].failures, 1)
  assert.equal(SourceHealth.countRegional(health), 1)
  assert.equal(SourceHealth.cooldownInfo(health, UUID_A, now + 20).regional, true)
  health = SourceHealth.recordSuccess(health, UUID_A, now + 30)
  assert.equal(health[UUID_A].regional, false)
  assert.equal(SourceHealth.countRegional(health), 0)
  const clean = SourceHealth.sanitizeHealthMap({ [UUID_A]: { failures: 0, regional: true, updatedAt: 1 } })
  assert.equal(clean[UUID_A].regional, true)
})

test('v1.10 stream probe flags HTTP 403/451 as likely regional restriction', () => {
  assert.equal(StreamProbe.isRegionRestrictedStatus(403), true)
  assert.equal(StreamProbe.isRegionRestrictedStatus(451), true)
  assert.equal(StreamProbe.isRegionRestrictedStatus(404), false)
  assert.equal(StreamProbe.isRegionRestrictedStatus(200), false)
})

test('v1.10 artwork disk cache prunes oldest entries and stays within configured limits', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-artwork-cache-test-'))
  try {
    const png = makePng()
    const now = Date.now()
    for (let i = 0; i < 5; i += 1) {
      const hash = crypto.createHash('sha256').update(`https://img.example/logo-${i}.png`).digest('hex')
      const file = path.join(cacheDir, hash + '.img')
      fs.writeFileSync(file, png)
      const time = new Date(now - (5 - i) * 10000)
      fs.utimesSync(file, time, time)
    }
    const proxy = createArtworkProxy({ cacheDir, maxCacheEntries: 2, maxCacheBytes: 10 * 1024 * 1024 })
    assert.equal(DEFAULT_MAX_CACHE_ENTRIES, 500)
    const before = await proxy.cacheStats()
    assert.equal(before.entries, 5)
    await proxy.pruneCache()
    const after = await proxy.cacheStats()
    assert.equal(after.entries, 2)
    assert.equal(after.bytes, png.length * 2)
    assert.equal(proxy.getArtwork instanceof Function, true)
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true })
  }
})