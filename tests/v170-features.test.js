'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const subtitle = require('../subtitle.js')
const exporter = require('../subtitle-export.js')
const ttsEngine = require('../tts-engine.js')
const { TtsCacheStore, ttsCacheKey, normalizeTtsText } = require('../tts-cache-store.js')
const streamProbe = require('../stream-probe.js')

global.window = global.window || {}
require('../renderer/library-tools.js')
require('../renderer/tts-player.js')
const LT = global.window.TVLibraryTools
const TTSPlayer = global.window.TVTtsPlayer

test('v1.7 target languages default to zh-Hans and clamp TTS settings', () => {
  const config = subtitle.sanitizeSubtitleConfig({})
  assert.equal(config.targetLanguage, 'zh-Hans')
  assert.equal(config.ttsEnabled, false)
  assert.equal(config.ttsProvider, 'edge')
  assert.equal(config.ttsRate, 0)
  assert.equal(config.ttsVolume, 80)

  const clamped = subtitle.sanitizeSubtitleConfig({ targetLanguage: 'ja', translateEnabled: true, ttsEnabled: true, ttsRate: 999, ttsVolume: -5, ttsVoice: 'ja-JP-NanamiNeural' })
  assert.equal(clamped.targetLanguage, 'ja')
  assert.equal(clamped.ttsEnabled, true)
  assert.equal(clamped.ttsRate, 50)
  assert.equal(clamped.ttsVolume, 0)
  assert.equal(clamped.ttsVoice, 'ja-JP-NanamiNeural')
  assert.equal(clamped.ttsProvider, 'edge')
  assert.equal(subtitle.sanitizeSubtitleConfig({ translateEnabled: false, ttsEnabled: true }).ttsEnabled, false)
  assert.equal(subtitle.sanitizeSubtitleConfig({ translateEnabled: true, ttsProvider: 'system' }).ttsProvider, 'system')
  assert.equal(subtitle.sanitizeSubtitleConfig({ translateEnabled: true, ttsProvider: 'unknown' }).ttsProvider, 'edge')

  const fallbackLang = subtitle.sanitizeSubtitleConfig({ targetLanguage: 'xx-unknown' })
  assert.equal(fallbackLang.targetLanguage, 'zh-Hans')
  assert.equal(subtitle.TARGET_LANGUAGE_IDS.length, 10)
  assert.ok(subtitle.TARGET_LANGUAGES.ja)
  assert.ok(subtitle.TARGET_LANGUAGES['zh-Hant'])
})

test('v1.7 translation prompt and cache key change with target language', () => {
  const zh = subtitle.sanitizeSubtitleConfig({ targetLanguage: 'zh-Hans' })
  const ja = subtitle.sanitizeSubtitleConfig({ targetLanguage: 'ja' })
  const en = subtitle.sanitizeSubtitleConfig({ targetLanguage: 'en' })

  assert.ok(subtitle.translationPromptFor('Hello', 'zh-Hans').includes('简体中文'))
  assert.ok(subtitle.translationPromptFor('Hello', 'ja').includes('日本語'))
  assert.ok(subtitle.translationPromptFor('Hello', 'en').toLowerCase().includes('english'))
  assert.ok(!subtitle.translationPromptFor('Hello', 'ja').includes('简体中文'))

  const kZh = subtitle.translationCacheKey(zh, 'Hello world', 'none')
  const kJa = subtitle.translationCacheKey(ja, 'Hello world', 'none')
  const kEn = subtitle.translationCacheKey(en, 'Hello world', 'none')
  assert.ok(kZh && kJa && kEn)
  assert.notEqual(kZh, kJa)
  assert.notEqual(kJa, kEn)
  assert.equal(kZh, subtitle.translationCacheKey(subtitle.sanitizeSubtitleConfig({}), ' Hello   world ', 'none'))

  const body = subtitle.buildTranslationBody(ja, 'Hello world', null, false)
  assert.equal(body.messages.length, 1)
  assert.ok(body.messages[0].content.includes('日本語'))
})

test('v1.7 pass-through only skips when detected language matches target', () => {
  const zh = { targetLanguage: 'zh-Hans', sourceLanguage: 'auto' }
  const en = { targetLanguage: 'en', sourceLanguage: 'auto' }
  const hant = { targetLanguage: 'zh-Hant', sourceLanguage: 'auto' }
  const ja = { targetLanguage: 'ja', sourceLanguage: 'auto' }

  assert.equal(subtitle.isTargetPassThrough('今天天气很好', 'zh', zh), true)
  assert.equal(subtitle.isTargetPassThrough('今天天气很好', 'yue', zh), true)
  assert.equal(subtitle.isTargetPassThrough('Hello there', 'en', zh), false)
  assert.equal(subtitle.isTargetPassThrough('Hello there', 'en', en), true)
  assert.equal(subtitle.isTargetPassThrough('Hello there', 'en-US', en), true)
  assert.equal(subtitle.isTargetPassThrough('你好世界', 'zh', hant), false)
  assert.equal(subtitle.isTargetPassThrough('こんにちは', 'ja', ja), true)
  assert.equal(subtitle.isTargetPassThrough('こんにちは', 'zh', ja), false)
})

test('v1.7 429/503 retry metadata and Retry-After parsing are bounded', () => {
  assert.equal(subtitle.TRANSLATION_MAX_RETRIES, 2)
  assert.equal(subtitle.TRANSLATION_RETRYABLE_STATUS.has(429), true)
  assert.equal(subtitle.TRANSLATION_RETRYABLE_STATUS.has(503), true)
  assert.equal(subtitle.TRANSLATION_RETRYABLE_STATUS.has(500), false)

  assert.equal(subtitle.retryAfterMsFromHeader('2', 0), 2000)
  assert.equal(subtitle.retryAfterMsFromHeader('0', 0), 150)
  assert.equal(subtitle.retryAfterMsFromHeader('120', 0), 8000)
  const soon = new Date(Date.now() + 3000).toUTCString()
  const ms = subtitle.retryAfterMsFromHeader(soon, 1)
  assert.ok(ms >= 150 && ms <= 8000)
  assert.equal(subtitle.retryAfterMsFromHeader('', 0), 400)
  assert.equal(subtitle.retryAfterMsFromHeader('', 2), 1600)
  assert.equal(subtitle.retryAfterMsFromHeader('not a date', 1), 800)
})

test('v1.7 WebVTT export emits WEBVTT header and dotted timestamps', () => {
  const vtt = exporter.formatSubtitleHistory([
    { id: 'a', startMs: 1000, endMs: 3200, language: 'en', original: 'Hello --> world', translation: '你好' },
    { id: 'b', startMs: 2500, endMs: 4000, language: 'en', original: 'Next', translation: '下一句', music: true }
  ], 'vtt')
  assert.ok(vtt.startsWith('WEBVTT\n\n'))
  assert.ok(vtt.includes('00:00:01.000 --> 00:00:03.200'))
  assert.ok(vtt.includes('Hello -> world'))
  assert.ok(!vtt.includes('Next'))
  assert.equal(exporter.subtitleExportExtension('vtt'), 'vtt')
})

test('v1.7 Edge TTS v2 Sec-MS-GEC token matches the verified fixed fixture', () => {
  const token = ttsEngine.generateSecMsGecV2(1766630000 * 1000)
  assert.equal(token, '848A11718026396B-A1C52C1631A70B3BFBF03C140A76FAE9CE85C325D1922204F7FC056242C00305')
  const url = ttsEngine.buildEdgeUrl(1766630000 * 1000)
  assert.ok(url.includes('Sec-MS-GEC-Version=2-143.0.3650.75'))
  assert.ok(url.includes('Sec-MS-GEC=' + token))
  assert.equal(ttsEngine.defaultVoiceFor('zh-Hans'), 'zh-CN-XiaoxiaoNeural')
  assert.equal(ttsEngine.defaultVoiceFor('ja'), 'ja-JP-NanamiNeural')
  assert.equal(ttsEngine.resolveVoice('en', ''), 'en-US-AriaNeural')
  assert.equal(ttsEngine.resolveVoice('en', 'en-US-GuyNeural'), 'en-US-GuyNeural')
  assert.equal(ttsEngine.clampRate(999), 50)
  assert.equal(ttsEngine.normalizeTargetLanguage('xx'), 'zh-Hans')
})

test('v1.7 TTS cache key normalizes text and isolates voice/language/rate', () => {
  assert.equal(normalizeTtsText('  Hello   World '), 'Hello World')
  const base = { provider: 'edge', voice: 'zh-CN-XiaoxiaoNeural', rate: 0, targetLanguage: 'zh-Hans', text: '  你好   世界 ' }
  const key = ttsCacheKey(base)
  assert.equal(key, ttsCacheKey(Object.assign({}, base, { text: '你好 世界' })))
  assert.notEqual(key, ttsCacheKey(Object.assign({}, base, { voice: 'zh-CN-YunxiNeural' })))
  assert.notEqual(key, ttsCacheKey(Object.assign({}, base, { rate: 10 })))
  assert.notEqual(key, ttsCacheKey(Object.assign({}, base, { targetLanguage: 'ja' })))
})

test('v1.7 TtsCacheStore persists audio, counts hits and evicts least recently used', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-atlas-tts-test-'))
  let clock = 1000
  try {
    const store = new TtsCacheStore({ dir, maxBytes: 12, ttlMs: 100000, now: () => clock })
    const keyA = store.keyFor({ provider: 'edge', voice: 'v', rate: 0, targetLanguage: 'zh-Hans', text: 'a' })
    const keyB = store.keyFor({ provider: 'edge', voice: 'v', rate: 0, targetLanguage: 'zh-Hans', text: 'b' })
    const keyC = store.keyFor({ provider: 'edge', voice: 'v', rate: 0, targetLanguage: 'zh-Hans', text: 'c' })
    assert.equal(await store.put(keyA, Buffer.from('aaaaaa'), { text: 'a', voice: 'v' }), true)
    clock += 10
    assert.equal(await store.put(keyB, Buffer.from('bbbbbb'), { text: 'b', voice: 'v' }), true)
    clock += 10
    const gotA = await store.get(keyA)
    assert.equal(gotA.buffer.toString(), 'aaaaaa')
    assert.equal(store.getStats().hits, 1)
    clock += 10
    assert.equal(await store.put(keyC, Buffer.from('cccccc'), { text: 'c', voice: 'v' }), true)
    const stats = store.getStats()
    assert.equal(stats.entries, 2)
    assert.equal(stats.evictions, 1)
    assert.equal(await store.get(keyB), null)
    assert.ok(await store.get(keyA))
    assert.ok(await store.get(keyC))
    store.flush()
    const reloaded = new TtsCacheStore({ dir, maxBytes: 12, ttlMs: 100000, now: () => clock })
    assert.equal(reloaded.getStats().entries, 2)
    assert.equal(await reloaded.clear(), 2)
    assert.equal(reloaded.getStats().entries, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('v1.7 TTS player skips music/untranslated, dedupes consecutive lines and caps queue', async () => {
  let calls = 0
  const pending = () => { calls += 1; return new Promise(() => {}) }
  const player = TTSPlayer.createTtsPlayer({ synthesize: pending })
  player.setConfig({ ttsEnabled: true, targetLanguage: 'zh-Hans', voice: 'v', rate: 0, volume: 80 })
  assert.equal(player.handleResult({ final: true, translated: true, translation: '第一句', targetLanguage: 'zh-Hans' }), true)
  assert.equal(calls, 1)
  assert.equal(player.handleResult({ final: true, translated: true, translation: '第一句！', targetLanguage: 'zh-Hans' }), false)
  assert.equal(player.getState().stats.deduped, 1)
  assert.equal(player.handleResult({ final: true, translated: true, music: true, translation: '音乐' }), false)
  assert.equal(player.handleResult({ final: true, translated: false, translation: '原文' }), false)
  assert.equal(player.handleResult({ final: false, translated: true, translation: '临时' }), false)
  assert.equal(player.handleResult({ final: true, translated: true, translation: '第二句', targetLanguage: 'zh-Hans' }), true)
  assert.equal(player.handleResult({ final: true, translated: true, translation: '第三句', targetLanguage: 'zh-Hans' }), true)
  assert.equal(player.handleResult({ final: true, translated: true, translation: '第四句', targetLanguage: 'zh-Hans' }), true)
  assert.equal(player.handleResult({ final: true, translated: true, translation: '第五句', targetLanguage: 'zh-Hans' }), true)
  const state = player.getState()
  // 1.7.1: latest-wins pending queue keeps at most one waiting line.
  assert.equal(state.stats.dropped, 3)
  assert.equal(state.queueLength, 1)
  player.stop(true)
  assert.equal(player.getState().speaking, false)
  assert.equal(player.getState().queueLength, 0)
  assert.equal(TTSPlayer.isSpeakableText('🎵'), false)
  assert.equal(TTSPlayer.isSpeakableText('...'), false)
  assert.equal(TTSPlayer.isSpeakableText('你好'), true)
})

test('v1.7 custom M3U parser reads attributes, skips unsafe URLs and dedupes', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="cctv1" tvg-name="CCTV1" tvg-logo="https://img.example/1.png" group-title="央视",CCTV-1',
    'https://example.com/live1.m3u8',
    '#EXTINF:-1 tvg-id="bad",Bad JS',
    'javascript:alert(1)',
    '#EXTINF:-1,Duplicate',
    'https://example.com/live1.m3u8',
    '',
    'https://example.com/live2.m3u8'
  ].join('\n')
  const stations = LT.parseM3u(m3u, { kind: 'tv' })
  assert.equal(stations.length, 3)
  assert.equal(stations[0].name, 'CCTV-1')
  assert.equal(stations[0].tvgId, 'cctv1')
  assert.equal(stations[0].favicon, 'https://img.example/1.png')
  assert.equal(stations[0].groupTitle, '央视')
  assert.equal(stations[0].custom, true)
  assert.equal(stations[0].kind, 'tv')
  assert.match(stations[0].uuid, /^m3u-[0-9a-f]{16}$/)
  assert.equal(stations[1].name, 'Duplicate')
  assert.equal(stations[2].name, 'example.com')
  assert.ok(stations.every(station => /^https:\/\//.test(station.url)))

  const radio = LT.parseM3u('#EXTM3U\n#EXTINF:-1,Radio One\nhttp://radio.example/stream', { kind: 'radio' })
  assert.equal(radio[0].kind, 'radio')
})

test('v1.7 XMLTV parser resolves timezone, current/next programme and cache rebuild', () => {
  const xml = `<tv>
    <channel id="cctv1"><display-name lang="zh">CCTV-1</display-name><icon src="https://img.example/1.png"/></channel>
    <programme start="20261225120000 +0800" stop="20261225130000 +0800" channel="cctv1">
      <title lang="zh">午间新闻</title><desc>新闻 &amp; 天气</desc>
    </programme>
    <programme start="20261225130000 +0800" stop="20261225140000 +0800" channel="cctv1">
      <title lang="zh">电视剧</title>
    </programme>
    <programme start="20260101000000 +0000" stop="20260101010000 +0000" channel="cctv1">
      <title>Old</title>
    </programme>
  </tv>`
  const nowMs = Date.UTC(2026, 11, 25, 4, 30)
  const parsed = LT.parseXmltv(xml, { nowMs })
  assert.equal(parsed.channels.length, 1)
  assert.equal(parsed.channels[0].name, 'CCTV-1')
  assert.equal(parsed.programmes.length, 2)
  assert.equal(parsed.programmes[0].title, '午间新闻')
  assert.equal(parsed.programmes[0].desc, '新闻 & 天气')
  assert.equal(parsed.programmes[0].startMs, Date.UTC(2026, 11, 25, 4, 0))
  const pair = LT.lookupCurrentNext(parsed, 'cctv1', nowMs)
  assert.equal(pair.current.title, '午间新闻')
  assert.equal(pair.next.title, '电视剧')
  const rebuilt = LT.rebuildEpgState(parsed.programmes)
  assert.equal(LT.lookupCurrentNext(rebuilt, 'cctv1', nowMs).next.title, '电视剧')
  assert.equal(LT.formatProgrammeTime(Date.UTC(2026, 11, 25, 4, 0)), LT.formatProgrammeTime(Date.UTC(2026, 11, 25, 4, 0)))
})

test('v1.7 computeWindow clamps oversized and empty lists', () => {
  const win = LT.computeWindow(1000, 6400, 64, 640, 4)
  assert.equal(win.start, 96)
  assert.equal(win.end, 114)
  assert.equal(win.offsetY, 96 * 64)
  const empty = LT.computeWindow(0, 999, 64, 640, 4)
  assert.deepEqual(empty, { start: 0, end: 0, offsetY: 0 })
  const clamped = LT.computeWindow(10, 99999, 64, 640, 4)
  assert.equal(clamped.start, 6)
  assert.equal(clamped.end, 10)
})

test('v1.7 stream probe rejects private/non-http targets and exposes safe limits', () => {
  assert.equal(streamProbe.validateProbeUrl('http://127.0.0.1:8080/live').ok, false)
  assert.equal(streamProbe.validateProbeUrl('http://192.168.0.13/live').ok, false)
  assert.equal(streamProbe.validateProbeUrl('http://10.0.0.2/live').ok, false)
  assert.equal(streamProbe.validateProbeUrl('http://169.254.169.254/latest').ok, false)
  assert.equal(streamProbe.validateProbeUrl('http://[::1]/live').ok, false)
  assert.equal(streamProbe.validateProbeUrl('ftp://example.com/live').ok, false)
  assert.equal(streamProbe.validateProbeUrl('https://user:pass@example.com/live').ok, false)
  const ok = streamProbe.validateProbeUrl('https://example.com/live.m3u8')
  assert.equal(ok.ok, true)
  assert.equal(ok.url.href, 'https://example.com/live.m3u8')
  assert.equal(streamProbe.isPrivateIPv4('172.16.1.1'), true)
  assert.equal(streamProbe.isPrivateIPv4('172.32.1.1'), false)
  assert.equal(streamProbe.isPrivateAddress('fd00::1'), true)
  assert.equal(streamProbe.MAX_REDIRECTS, 4)
})