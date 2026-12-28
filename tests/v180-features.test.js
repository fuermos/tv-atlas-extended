'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

if (typeof global.window === 'undefined') global.window = {}
const SourceHealth = require(path.join(__dirname, '..', 'renderer', 'source-health.js'))
const Probe = require(path.join(__dirname, '..', 'stream-probe.js'))
require(path.join(__dirname, '..', 'renderer', 'library-tools.js'))
require(path.join(__dirname, '..', 'renderer', 'tv-utils.js'))
const LibraryTools = global.window.TVLibraryTools
const TVUtils = global.window.TVUtils
const TTSPlayer = require(path.join(__dirname, '..', 'renderer', 'tts-player.js'))

const UUID_A = 'aaaaaaaa-1111-4111-8111-111111111111'
const UUID_B = 'bbbbbbbb-2222-4222-8222-222222222222'
const UUID_C = 'cccccccc-3333-4333-8333-333333333333'

test('v1.8.0 source health applies staged cooldown and recovers on success', () => {
  const t0 = 1_800_000_000_000
  let health = {}
  // First failure below threshold: recorded but not cooling down yet.
  let result = SourceHealth.recordFailure(health, UUID_A, t0, 'HTTP 502')
  health = result.health
  assert.equal(result.coolingDown, false)
  assert.equal(SourceHealth.isCoolingDown(health, UUID_A, t0), false)

  // Second consecutive failure: 30 minutes.
  result = SourceHealth.recordFailure(health, UUID_A, t0 + 1000, 'timeout')
  health = result.health
  assert.equal(result.entry.failures, 2)
  assert.equal(result.entry.cooldownUntil, t0 + 1000 + 30 * 60 * 1000)
  let info = SourceHealth.cooldownInfo(health, UUID_A, t0 + 1000)
  assert.equal(info.active, true)
  assert.equal(info.stageLabel, '30 分钟')

  // Third: 24 hours; fourth: 7 days.
  result = SourceHealth.recordFailure(health, UUID_A, t0 + 31 * 60 * 1000, 'HTTP 502')
  health = result.health
  assert.equal(result.entry.failures, 3)
  assert.ok(result.entry.cooldownUntil >= t0 + 31 * 60 * 1000 + 24 * 60 * 60 * 1000 - 1)
  assert.equal(SourceHealth.cooldownInfo(health, UUID_A, t0 + 31 * 60 * 1000).stageLabel, '24 小时')

  result = SourceHealth.recordFailure(health, UUID_A, t0 + 32 * 60 * 1000, 'HTTP 502')
  health = result.health
  assert.equal(result.entry.failures, 4)
  assert.ok(result.entry.cooldownUntil >= t0 + 32 * 60 * 1000 + 7 * 24 * 60 * 60 * 1000 - 1)

  // Success clears failures and cooldown while keeping lastOkAt.
  health = SourceHealth.recordSuccess(health, UUID_A, t0 + 33 * 60 * 1000)
  assert.equal(SourceHealth.isCoolingDown(health, UUID_A, t0 + 33 * 60 * 1000), false)
  assert.equal(health[UUID_A].failures, 0)
  assert.equal(health[UUID_A].lastOkAt, t0 + 33 * 60 * 1000)
})

test('v1.8.0 source health sanitizes input and caps entries', () => {
  const dirty = {
    'bad key!': { failures: 4, cooldownUntil: 9999999999999 },
    [UUID_A]: { failures: -5, cooldownUntil: 9999999999999, lastError: 'x'.repeat(500) },
    [UUID_B]: { failures: 99, cooldownUntil: 1234567890123, updatedAt: 1000, lastOkAt: 500, lastError: 'oops' }
  }
  const clean = SourceHealth.sanitizeHealthMap(dirty)
  assert.equal(clean['bad key!'], undefined)
  assert.equal(clean[UUID_A].failures, 0)
  assert.equal(clean[UUID_A].cooldownUntil, 0)
  assert.equal(clean[UUID_A].lastError.length, 160)
  assert.equal(clean[UUID_B].failures, 99)
  // 500 cap keeps the most recently updated entries.
  const huge = {}
  for (let i = 0; i < 620; i += 1) {
    const uuid = `uuid-${String(i).padStart(8, '0')}`
    huge[uuid] = { failures: 2, cooldownUntil: 2000, updatedAt: i + 1 }
  }
  const limited = SourceHealth.sanitizeHealthMap(huge)
  assert.equal(Object.keys(limited).length, SourceHealth.MAX_ENTRIES)
  assert.ok(!limited['uuid-00000000'])
  assert.ok(limited['uuid-00000619'])
})

test('v1.8.0 pickNextPlayable skips cooling sources and falls back when all cool', () => {
  const now = 1_800_000_000_000
  let health = {}
  health = SourceHealth.recordFailure(health, UUID_B, now, 'a').health
  health = SourceHealth.recordFailure(health, UUID_B, now + 1, 'b').health
  const list = [{ uuid: UUID_A }, { uuid: UUID_B }, { uuid: UUID_C }]
  // Starting from A, next skips B and lands on C.
  assert.equal(SourceHealth.pickNextPlayable(list, 0, 1, health, now + 2), 2)
  // Previous from C skips B and lands on A.
  assert.equal(SourceHealth.pickNextPlayable(list, 2, -1, health, now + 2), 0)
  // Once cooldown expires B is playable again.
  assert.equal(SourceHealth.pickNextPlayable(list, 0, 1, health, now + 31 * 60 * 1000), 1)
  // All cooling: fall back to the immediate neighbour.
  let all = health
  for (const uuid of [UUID_A, UUID_C]) {
    all = SourceHealth.recordFailure(all, uuid, now, 'a').health
    all = SourceHealth.recordFailure(all, uuid, now, 'b').health
  }
  assert.equal(SourceHealth.countCooling(all, [UUID_A, UUID_B, UUID_C], now + 2), 3)
  assert.equal(SourceHealth.pickNextPlayable(list, 0, 1, all, now + 2), 1)
  assert.equal(SourceHealth.formatRemaining(30 * 60 * 1000), '30 分钟')
  assert.equal(SourceHealth.formatRemaining(7 * 24 * 60 * 60 * 1000), '7 天')
})

test('v1.8.0 URL validation rejects internal hosts, mapped IPv6 and odd URLs', () => {
  assert.equal(Probe.validateProbeUrl('http://192.168.0.1/a.m3u8').ok, false)
  assert.equal(Probe.validateProbeUrl('http://192.0.2.10/epg.xml').ok, false)
  assert.equal(Probe.validateProbeUrl('http://198.19.1.1/x').ok, false)
  assert.equal(Probe.validateProbeUrl('http://[::ffff:127.0.0.1]/x').ok, false)
  assert.equal(Probe.validateProbeUrl('http://[64:ff9b::7f00:1]/x').ok, false)
  assert.equal(Probe.validateProbeUrl('http://printer.local/x').ok, false)
  assert.equal(Probe.validateProbeUrl('http://router.home.arpa/x').ok, false)
  assert.equal(Probe.validateProbeUrl('http://user:pass@example.com/x').ok, false)
  assert.equal(Probe.validateProbeUrl('http://example.com/a b').ok, false)
  assert.equal(Probe.validateProbeUrl('ftp://example.com/x').ok, false)
  const ok = Probe.validateProbeUrl('https://example.com/epg.xml')
  assert.equal(ok.ok, true)
})

test('v1.8.0 fetchPublicText streams with a hard byte cap before buffering whole body', async () => {
  let cancelled = false
  let pulls = 0
  const body = new ReadableStream({
    pull(controller) {
      pulls += 1
      controller.enqueue(new Uint8Array(800).fill(65))
      if (pulls > 50) controller.close()
    },
    cancel() { cancelled = true }
  })
  const fakeFetch = async () => new Response(body, { status: 200, headers: { 'content-type': 'text/plain' } })
  const lookup = async () => [{ address: '93.184.216.34', family: 4 }]
  const result = await Probe.fetchPublicText('https://example.com/list.m3u', { maxBytes: 2048, fetch: fakeFetch, lookup })
  assert.equal(result.ok, false)
  assert.match(result.error, /上限/)
  assert.equal(cancelled, true)
  assert.ok(pulls < 10, `stream should stop near the limit, pulled ${pulls} chunks`)

  // Declared Content-Length above limit is rejected without reading.
  const fakeBig = async () => new Response('abc', { status: 200, headers: { 'content-length': '999999' } })
  const declared = await Probe.fetchPublicText('https://example.com/big.xml', { maxBytes: 2048, fetch: fakeBig, lookup })
  assert.equal(declared.ok, false)
  assert.match(declared.error, /上限/)

  // Redirect to a private target must be rejected before fetching it.
  let fetchedPrivate = false
  const redirectFetch = async url => {
    if (url.includes('private.example')) { fetchedPrivate = true; return new Response('x') }
    return new Response(null, { status: 302, headers: { location: 'http://10.0.0.5/epg.xml' } })
  }
  const redirect = await Probe.fetchPublicText('https://example.com/redir', { maxBytes: 2048, fetch: redirectFetch, lookup })
  assert.equal(redirect.ok, false)
  assert.equal(fetchedPrivate, false)
})

test('v1.8.0 XMLTV parser rejects DTD/ENTITY and guards numeric entities', () => {
  const xmlTime = date => date.toISOString().replace(/[-:]/g, '').slice(0, 15).replace('T', '') + ' +0000'
  const start = xmlTime(new Date(Date.now() - 30 * 60 * 1000))
  const stop = xmlTime(new Date(Date.now() + 30 * 60 * 1000))
  const xml = `<?xml version="1.0"?>
  <!DOCTYPE tv SYSTEM "file:///etc/passwd">
  <tv><channel id="c1"><display-name>One</display-name></channel>
  <programme start="${start}" stop="${stop}" channel="c1"><title>Bad</title></programme></tv>`
  const parsed = LibraryTools.parseXmltv(xml)
  assert.equal(parsed.rejected, true)
  assert.equal(parsed.programmes.length, 0)

  const entityXml = `<tv><channel id="c1"><display-name>&xxe;</display-name></channel></tv><!ENTITY x "y">`
  assert.equal(LibraryTools.parseXmltv(entityXml).rejected, true)

  // Out-of-range / surrogate numeric code points must not throw or corrupt output.
  assert.equal(LibraryTools.decodeXml('A &#x110000; B &#55296; C &#65;'), 'A B C A')
  const good = `<tv><channel id="c1"><display-name>One &amp; Two</display-name></channel>
  <programme start="${start}" stop="${stop}" channel="c1"><title>Show &#x4e2d;</title></programme></tv>`
  const ok = LibraryTools.parseXmltv(good)
  assert.equal(ok.rejected, undefined)
  assert.equal(ok.programmes.length, 1)
  assert.equal(ok.programmes[0].title, 'Show 中')
})

test('v1.8.0 appearance uiScale sanitizer and TTS timeout estimate', () => {
  assert.equal(TVUtils.sanitizeAppearance({ uiScale: '1.3' }).uiScale, 1.3)
  assert.equal(TVUtils.sanitizeAppearance({ uiScale: 2 }).uiScale, 1)
  assert.equal(TVUtils.sanitizeAppearance({ uiScale: 1.15 }).uiScale, 1.15)
  const t = TTSPlayer.estimateSpeechTimeoutMs
  assert.ok(t('', 0) >= 5000)
  assert.ok(t('中'.repeat(40), 0) <= 30000)
  assert.ok(t('中'.repeat(10), 0) > 5000)
  assert.ok(t('hello world', 0) >= 5000)
  assert.ok(t('hello world', 50) <= t('hello world', 0))
})

test('v1.8.0 TTS system speech watchdog releases a stuck utterance', async () => {
  class FakeUtterance {
    constructor(text) { this.text = text }
  }
  const synth = {
    getVoices: () => [{ voiceURI: 'zh', name: '系统中文', lang: 'zh-CN' }],
    speak: () => { /* never ends */ },
    cancel: () => {}
  }
  const player = TTSPlayer.createTtsPlayer({
    synthesize: () => { throw new Error('system provider should not call Edge IPC') },
    speechSynthesis: synth,
    SpeechSynthesisUtterance: FakeUtterance,
    speakTimeoutScale: 0.01
  })
  player.setConfig({ ttsEnabled: true, provider: 'system', targetLanguage: 'zh-Hans', voice: '', rate: 0, volume: 80 })
  assert.equal(player.handleResult({ final: true, translated: true, translation: '这是一句用于测试语音看门狗的字幕' }), true)
  assert.equal(player.getState().speaking, true)
  await new Promise(resolve => setTimeout(resolve, 2200))
  const state = player.getState()
  assert.equal(state.speaking, false)
  assert.equal(state.stats.failed, 1)
  assert.match(state.lastError, /超时/)
  player.stop(true)
})