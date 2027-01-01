'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')

const subtitle = require('../subtitle.js')
const shared = require('../mili-tts-shared.js')
const runtime = require('../mili-tts-runtime.js')
const ttsEngine = require('../tts-engine.js')
const { TtsCacheStore } = require('../tts-cache-store.js')

global.window = global.window || {}
require('../renderer/tts-player.js')
const TTSPlayer = global.window.TVTtsPlayer

function makeWav(durationMs = 500, sampleRate = 24000) {
  const samples = Math.round(sampleRate * durationMs / 1000)
  const data = Buffer.alloc(samples * 2)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

test('v1.15 mili-tts shared voice catalog and provider normalization', () => {
  assert.deepEqual(shared.listMiliVoices().map((voice) => voice.id), ['suqing', 'linxi', 'luchuan'])
  assert.equal(shared.resolveMiliVoice('linxi'), 'linxi')
  assert.equal(shared.resolveMiliVoice('zh-CN-XiaoxiaoNeural'), 'suqing')
  assert.equal(shared.normalizeTtsProvider('mili'), 'mili')
  assert.equal(shared.normalizeTtsProvider('SYSTEM'), 'system')
  assert.equal(shared.normalizeTtsProvider('bogus'), 'edge')
  assert.equal(shared.normalizeMiliMode('local'), 'local')
  assert.equal(shared.normalizeMiliMode('bogus'), 'builtin')
  assert.equal(shared.normalizeMiliServerUrl('http://192.168.0.50:8765///'), 'http://192.168.0.50:8765')
  assert.equal(shared.normalizeMiliServerUrl('javascript:alert(1)'), '')
  assert.equal(shared.normalizeMiliServerUrl('http://user:pass@192.168.0.50:8765'), '')
  assert.equal(shared.miliSpeedForRate(10), 1.1)
  assert.equal(shared.miliSpeedForRate(999), 1.5)
})

test('v1.15 subtitle config preserves mili builtin/local switch settings', () => {
  const defaults = subtitle.sanitizeSubtitleConfig({})
  assert.equal(defaults.ttsProvider, 'edge')
  assert.equal(defaults.ttsMiliMode, 'builtin')
  assert.equal(defaults.ttsMiliServerUrl, 'http://192.168.0.50:8765')
  assert.equal(defaults.ttsMiliApiKey, '')

  const local = subtitle.sanitizeSubtitleConfig({
    translateEnabled: true,
    ttsEnabled: true,
    ttsProvider: 'mili',
    ttsMiliMode: 'local',
    ttsMiliServerUrl: 'http://192.168.0.50:8765/',
    ttsMiliApiKey: ' local-key ',
    ttsVoice: 'zh-CN-XiaoxiaoNeural'
  })
  assert.equal(local.ttsProvider, 'mili')
  assert.equal(local.ttsMiliMode, 'local')
  assert.equal(local.ttsMiliServerUrl, 'http://192.168.0.50:8765')
  assert.equal(local.ttsMiliApiKey, 'local-key')
  assert.equal(local.ttsVoice, 'suqing')

  const sanitizedVoice = subtitle.sanitizeSubtitleConfig({ ttsProvider: 'mili', ttsVoice: 'luchuan' })
  assert.equal(sanitizedVoice.ttsVoice, 'luchuan')
  // Settings can be saved before subtitles/translation are active; runtime gate is separate.
  const preconfigured = subtitle.sanitizeSubtitleConfig({
    translateEnabled: false,
    ttsEnabled: true,
    ttsProvider: 'mili',
    ttsMiliMode: 'local',
    ttsMiliServerUrl: 'http://192.168.0.50:8765',
    ttsVoice: 'linxi'
  })
  assert.equal(preconfigured.ttsEnabled, true)
  assert.equal(preconfigured.ttsProvider, 'mili')
  assert.equal(preconfigured.ttsMiliMode, 'local')
  assert.equal(preconfigured.ttsMiliServerUrl, 'http://192.168.0.50:8765')
  assert.equal(preconfigured.ttsVoice, 'linxi')
  const invalidUrl = subtitle.sanitizeSubtitleConfig({ ttsProvider: 'mili', ttsMiliServerUrl: 'ftp://192.168.0.50:8765' })
  assert.equal(invalidUrl.ttsMiliServerUrl, '')
  const bogusProvider = subtitle.sanitizeSubtitleConfig({ ttsProvider: 'bogus' })
  assert.equal(bogusProvider.ttsProvider, 'edge')
})

test('v1.15 TtsService routes mili provider through its own synthesizer and cache mime', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-atlas-mili-cache-'))
  try {
    const cache = new TtsCacheStore({ dir: cacheDir })
    const edgeCalls = []
    const miliCalls = []
    const wav = makeWav(300)
    const service = new ttsEngine.TtsService({
      cache,
      synthesizer: async (request) => { edgeCalls.push(request); return { audio: Buffer.from('mp3'), mime: 'audio/mpeg', durationMs: 200 } },
      miliSynthesizer: async (request) => { miliCalls.push(request); return { audio: wav, mime: 'audio/wav', durationMs: 300 } }
    })
    const request = {
      provider: 'mili',
      text: '你好世界',
      targetLanguage: 'zh-Hans',
      voice: 'linxi',
      rate: 10,
      miliMode: 'local',
      miliServerUrl: 'http://192.168.0.50:8765',
      miliApiKey: 'k'
    }
    const first = await service.synthesize(request)
    assert.equal(first.ok, true)
    assert.equal(first.provider, 'mili')
    assert.equal(first.mime, 'audio/wav')
    assert.equal(first.voice, 'linxi')
    assert.equal(first.cached, false)
    assert.equal(miliCalls.length, 1)
    assert.equal(miliCalls[0].miliMode, 'local')
    assert.equal(miliCalls[0].miliServerUrl, 'http://192.168.0.50:8765')
    assert.equal(miliCalls[0].miliApiKey, 'k')
    assert.equal(edgeCalls.length, 0)

    const second = await service.synthesize(Object.assign({}, request))
    assert.equal(second.ok, true)
    assert.equal(second.cached, true)
    assert.equal(second.mime, 'audio/wav')
    assert.equal(miliCalls.length, 1)

    const edge = await service.synthesize({ provider: 'edge', text: '你好世界', targetLanguage: 'zh-Hans', voice: 'zh-CN-XiaoxiaoNeural', rate: 0 })
    assert.equal(edge.ok, true)
    assert.equal(edge.provider, 'edge')
    assert.equal(edge.mime, 'audio/mpeg')
    assert.equal(edgeCalls.length, 1)
    assert.equal(miliCalls.length, 1)

    const fallbackVoice = await service.synthesize({ provider: 'mili', text: '另一句话', targetLanguage: 'zh-Hans', voice: 'bogus-voice', rate: 0 })
    assert.equal(fallbackVoice.ok, true)
    assert.equal(fallbackVoice.voice, 'suqing')
  } finally {
    try { fs.rmSync(cacheDir, { recursive: true, force: true }) } catch (error) { /* ignore */ }
  }
})

test('v1.15 local mili-tts client speaks OpenAI-compatible HTTP contract', async () => {
  let seen = null
  const wav = makeWav(500)
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      seen = { method: req.method, url: req.url, headers: req.headers, body: JSON.parse(body) }
      if (req.headers.authorization !== 'Bearer local-test-key') {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'unauthorized' } }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length })
      res.end(wav)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const result = await runtime.synthesizeMiliLocal({
      text: '你好，这是本地服务测试。',
      voice: 'luchuan',
      rate: 10,
      serverUrl: 'http://127.0.0.1:' + port + '/v1/',
      apiKey: 'local-test-key'
    })
    assert.equal(seen.method, 'POST')
    assert.equal(seen.url, '/v1/audio/speech')
    assert.equal(seen.headers.authorization, 'Bearer local-test-key')
    assert.equal(seen.body.model, 'mili-tts')
    assert.equal(seen.body.input, '你好，这是本地服务测试。')
    assert.equal(seen.body.voice, 'luchuan')
    assert.equal(seen.body.speed, 1.1)
    assert.equal(seen.body.response_format, 'wav')
    assert.equal(result.mime, 'audio/wav')
    assert.equal(result.durationMs, 500)
    assert.equal(result.audio.length, wav.length)

    const rootEndpoint = runtime.localSpeechEndpoint('http://192.168.0.50:8765')
    assert.equal(rootEndpoint, 'http://192.168.0.50:8765/v1/audio/speech')
    assert.equal(runtime.localSpeechEndpoint('http://192.168.0.50:8765/v1'), 'http://192.168.0.50:8765/v1/audio/speech')

    await assert.rejects(
      () => runtime.synthesizeMiliLocal({ text: '测试', voice: 'suqing', serverUrl: 'http://127.0.0.1:' + port, apiKey: 'wrong' }),
      /HTTP 401.*unauthorized/
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('v1.15 builtin mili-tts runtime synthesizes WAV offline via bundled assets', async () => {
  const miliRuntime = new runtime.MiliTtsRuntime({
    assetsDir: path.join(__dirname, '..', 'mili-tts', 'assets')
  })
  try {
    const result = await miliRuntime.synthesize({ text: '你好，这是内置语音测试。', voice: 'suqing', rate: 0, timeoutMs: 15000 })
    assert.equal(result.mime, 'audio/wav')
    assert.equal(result.voice, 'suqing')
    assert.ok(result.audio.length > 44)
    assert.equal(result.audio.toString('ascii', 0, 4), 'RIFF')
    assert.equal(result.audio.toString('ascii', 8, 12), 'WAVE')
    assert.ok(result.durationMs > 500)
    assert.equal(result.audio.readUInt32LE(24), 24000)

    const second = await miliRuntime.synthesize({ text: '切换音色测试。', voice: 'luchuan', rate: 0, timeoutMs: 15000 })
    assert.equal(second.voice, 'luchuan')
    assert.equal(second.audio.toString('ascii', 0, 4), 'RIFF')
  } finally {
    miliRuntime.dispose()
  }
})

test('v1.15 TTS player accepts mili provider and forwards provider on synthesis', async () => {
  const calls = []
  const player = TTSPlayer.createTtsPlayer({
    synthesize: (request) => {
      calls.push(request)
      return new Promise(() => {})
    }
  })
  player.setConfig({ ttsEnabled: true, provider: 'mili', targetLanguage: 'zh-Hans', voice: 'linxi', rate: 0, volume: 80 })
  assert.equal(player.getState().provider, 'mili')
  assert.equal(player.handleResult({ final: true, translated: true, translation: '这是字幕语音。', targetLanguage: 'zh-Hans' }), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].provider, 'mili')
  assert.equal(calls[0].voice, 'linxi')
  player.stop()
})
