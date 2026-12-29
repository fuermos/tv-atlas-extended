'use strict'

const test = require('node:test')
const assert = require('assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

if (typeof global.window === 'undefined') global.window = {}

const {
  createSubtitleEngine,
  makeBuiltinSelfTestTone,
  classifyBuiltinProbeError,
  BUILTIN_ASR_SELFTEST_SAMPLES
} = require('../subtitle.js')
const SubtitleDiagnostics = require('../renderer/subtitle-diagnostics.js')
const ViewHelpers = require('../renderer/view-helpers.js')
const CustomSource = require('../renderer/custom-source.js')

function fakeModelFiles() {
  const ok = (present, total, bytes) => ({ ok: true, present, total, bytes, missing: [] })
  return {
    sensevoice: ok(2, 2, 239549735),
    whisper: ok(2, 2, 76894629),
    smartTurn: ok(1, 1, 11123370)
  }
}

function createEngine(overrides) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-builtin-selftest-'))
  const appDir = path.join(__dirname, '..')
  const engine = createSubtitleEngine(Object.assign({
    appDir,
    resourcesPath: appDir,
    isPackaged: false,
    dataDir,
    getConfig: () => ({ engine: 'auto' })
  }, overrides || {}))
  return { engine, dataDir }
}

test('v1.12 built-in ASR self-test tone is bounded 16 kHz PCM', () => {
  const pcm = makeBuiltinSelfTestTone()
  assert.equal(pcm.length, BUILTIN_ASR_SELFTEST_SAMPLES)
  assert.equal(pcm instanceof Int16Array, true)
  assert.ok(pcm.some(sample => sample !== 0))
  assert.ok(pcm.every(sample => Math.abs(sample) <= 1200))
})

test('v1.12 built-in self-test reports unsupported on non-Windows without loading workers', async () => {
  const { engine, dataDir } = createEngine({ platform: 'linux' })
  try {
    const result = await engine.testBuiltinAsr()
    assert.equal(result.ok, false)
    assert.equal(result.errorKind, 'unsupported')
    assert.equal(result.passed, 0)
    assert.equal(result.total, 0)
    assert.equal(result.models.sensevoice.skipped, true)
    assert.equal(typeof result.modelFiles.sensevoice.ok, 'boolean')
  } finally {
    engine.stop()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('v1.12 built-in self-test checks SenseVoice, Whisper and Smart Turn via injected isolated probes', async () => {
  const calls = []
  const { engine, dataDir } = createEngine({
    platform: 'win32',
    builtinModelFiles: fakeModelFiles,
    probeBuiltinWorker: async (kind, pcm) => {
      calls.push(kind)
      assert.equal(pcm.length, BUILTIN_ASR_SELFTEST_SAMPLES)
      return { ok: true, loadMs: 80, decodeMs: 25, ms: 110, text: ' test ', language: 'en' }
    },
    probeSmartTurn: async () => ({ ok: true, ms: 42, probability: 0.73 })
  })
  try {
    const result = await engine.testBuiltinAsr()
    assert.deepEqual(calls, ['sensevoice', 'whisper'])
    assert.equal(result.ok, true)
    assert.equal(result.passed, 3)
    assert.equal(result.total, 3)
    assert.equal(result.models.sensevoice.ok, true)
    assert.equal(result.models.whisper.ok, true)
    assert.equal(result.models.smartTurn.probability, 0.73)
    assert.equal(result.modelFiles.sensevoice.ok, true)
    assert.equal(result.modelFiles.whisper.ok, true)
    assert.equal(result.modelFiles.smartTurn.ok, true)
    assert.match(result.summary, /内置 ASR 自检通过/)
    assert.equal(JSON.stringify(result).includes(path.join(__dirname, '..')), false)
  } finally {
    engine.stop()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('v1.12 built-in self-test classifies partial failures and timeout errors', async () => {
  const { engine, dataDir } = createEngine({
    platform: 'win32',
    builtinModelFiles: fakeModelFiles,
    probeBuiltinWorker: async kind => {
      if (kind === 'whisper') return { ok: false, ms: 300, error: 'worker 自检超过 60 秒未完成' }
      return { ok: true, ms: 90, decodeMs: 20, text: '', language: 'auto' }
    },
    probeSmartTurn: async () => ({ ok: false, ms: 10, error: 'Smart Turn 模型未就绪' })
  })
  try {
    const result = await engine.testBuiltinAsr()
    assert.equal(result.ok, false)
    assert.equal(result.passed, 1)
    assert.equal(result.total, 3)
    assert.equal(result.models.whisper.errorKind, 'timeout')
    assert.equal(result.models.smartTurn.ok, false)
    assert.match(result.summary, /部分失败（1\/3）/)
    assert.equal(classifyBuiltinProbeError('模型文件不存在：x.onnx').kind, 'model_missing')
  } finally {
    engine.stop()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})

test('v1.12 subtitle diagnostics sanitize paths/secrets and include built-in self-test', () => {
  const diagnostics = SubtitleDiagnostics.buildAsrDiagnostics({
    version: '1.12.0',
    platform: 'win32',
    config: {
      engine: 'auto',
      externalAsrUrl: 'http://user:pass@example.com/v1?token=secret',
      externalAsrModel: 'Qwen3-ASR-0.6B',
      externalAsrApiKey: 'top-secret'
    },
    status: {
      available: true,
      ready: true,
      engine: 'sensevoice',
      model: 'SenseVoice int8',
      smartTurn: { ready: true, loading: false, error: '', threshold: 0.5, lastMs: 12, model: 'smart-turn-v3.2-int8.onnx' },
      engines: { sensevoice: { ready: true } }
    },
    lastBuiltinTest: {
      ok: false,
      passed: 2,
      total: 3,
      ms: 900,
      platform: 'win32',
      error: '失败路径 C:\\Users\\secret\\model.onnx',
      audio: { sampleRate: 16000, seconds: 0.8, samples: 12800 },
      modelFiles: { sensevoice: { ok: true, present: 2, total: 2, bytes: 100, missing: [] } },
      models: {
        sensevoice: { ok: true, ms: 500, loadMs: 400, decodeMs: 100, text: 'hello', language: 'en' },
        whisper: { ok: false, ms: 400, error: 'C:\\secret\\whisper.onnx load failed https://x.test/?key=abc' },
        smartTurn: { ok: true, ms: 20, probability: 0.8 }
      }
    },
    deps: {
      redactUrl: value => 'redacted-url',
      redactText: value => String(value).replace(/C:\\[^\s]+/g, '[path]').replace(/https?:\/\/\S+/g, '[url]')
    }
  })
  assert.equal(diagnostics.version, '1.12.0')
  assert.equal(diagnostics.apiKeyConfigured, true)
  assert.equal(JSON.stringify(diagnostics).includes('top-secret'), false)
  assert.equal(JSON.stringify(diagnostics).includes('secret'), false)
  assert.equal(diagnostics.endpoint, 'redacted-url')
  assert.equal(diagnostics.builtinAsrSelfTest.passed, 2)
  assert.equal(diagnostics.builtinAsrSelfTest.models.whisper.ok, false)
  assert.equal(diagnostics.status.smartTurn.ready, true)
  const summary = SubtitleDiagnostics.formatBuiltinAsrSummary(diagnostics.builtinAsrSelfTest)
  assert.match(summary, /SenseVoice 通过/)
  assert.match(summary, /Whisper 失败/)
  assert.match(SubtitleDiagnostics.formatBuiltinAsrSummary({ ok: true, passed: 3, total: 3, ms: 100, models: { smartTurn: { ok: true, ms: 10, probability: 0.5 } } }), /Smart Turn 通过/)
  assert.match(SubtitleDiagnostics.formatSubtitleCacheStats({ backend: 'sqlite', memoryEntries: 2, sqlite: { entries: 3, fileBytes: 1048576 }, hits: { memory: 1, sqlite: 2 }, misses: 1 }), /SQLite/)
  assert.match(SubtitleDiagnostics.formatTtsCacheStats({ entries: 2, bytes: 2048, maxBytes: 4096, hits: 1, misses: 1, hitRate: 0.5 }), /命中 1/)
})

test('v1.12 extracted view helpers preserve player/country/error behavior', () => {
  assert.equal(ViewHelpers.radioGlowColor('abc').startsWith('hsla('), true)
  assert.equal(ViewHelpers.playerStatusText({ playerRunning: false, isRadio: true }), 'Choose a station to begin')
  assert.equal(ViewHelpers.playerStatusText({ playerRunning: true, playerStopped: false, playerPaused: false, playlistLength: 3, sourceCount: 2, sourceIndex: 1, isRadio: false }), 'Live · 3 channels queued · 线路 2/2')
  assert.equal(ViewHelpers.describeMediaError({ code: 2 }, false), '网络错误，流地址不可用或连接中断')
  assert.equal(ViewHelpers.describeMediaError({ code: 4 }, true), '电台播放列表为空，或流格式不受支持')
  const parts = ViewHelpers.countryDisplayParts({ countryCode: 'US', country: 'United States' }, value => value)
  assert.equal(parts.en, 'United States')
  assert.ok(parts.zh)
  const html = ViewHelpers.buildHelpHtml(true, value => String(value))
  assert.match(html, /CTRL\+SHIFT\+C/)
  assert.match(html, /MOUSE AND VIDEO WINDOW/)
})

test('v1.12 extracted custom-source controller loads and rejects EPG safely', async () => {
  const el = {
    customM3uStatus: { textContent: '', dataset: {}, classList: { toggle() {} } },
    customEpgStatus: { textContent: '', dataset: {}, classList: { toggle() {} } },
    customHealthStatus: null,
    customEpgUrl: { value: '' },
    epgLine: { hidden: true, textContent: '', title: '' },
    stationList: { scrollTop: 0 }
  }
  const S = {
    customStations: [],
    worldStations: [],
    sourceHealth: {},
    epg: null,
    epgUrl: '',
    epgState: 'idle',
    epgError: '',
    epgLoadedAt: 0,
    epgLastAttemptAt: 0,
    mode: 'world',
    results: []
  }
  let fetched = null
  const now = Date.now()
  const stamp = ms => {
    const d = new Date(ms)
    const pad = value => String(value).padStart(2, '0')
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
      pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + ' +0000'
  }
  const xmltv = '<tv><channel id="c1"><display-name>C1</display-name></channel>' +
    '<programme start="' + stamp(now - 30 * 60000) + '" stop="' + stamp(now + 30 * 60000) + '" channel="c1"><title>Show</title></programme></tv>'
  const TA = {
    appVersion: async () => '1.12.0',
    platform: 'win32',
    epgFetch: async url => {
      fetched = url
      return { ok: true, finalUrl: url, text: xmltv }
    },
    cacheWrite: async () => {},
    stateSet: async () => {}
  }
  const { createCustomSourceController } = CustomSource
  require('../renderer/library-tools.js')
  const LibraryTools = global.window.TVLibraryTools
  const UrlSafety = require('../renderer/url-safety.js')
  const controller = createCustomSourceController({
    el, S, TA, LT: LibraryTools, SH: { countCooling: () => 0, countRegional: () => 0 },
    US: UrlSafety, isRadioMode: () => false, stationSources: station => [station.url]
  })
  assert.equal(await controller.loadEpgFromUrl('file:///etc/passwd'), false)
  assert.match(el.customEpgStatus.textContent, /http/)
  assert.equal(await controller.loadEpgFromUrl('http://epg.example/guide.xml'), true)
  assert.equal(fetched, 'http://epg.example/guide.xml')
  assert.equal(S.epgState, 'ok')
  assert.equal(S.epg.programmes.length, 1)
  assert.equal(el.customEpgStatus.textContent.includes('1 个频道'), true)
})