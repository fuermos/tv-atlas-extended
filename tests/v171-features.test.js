'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

if (typeof global.window === 'undefined') global.window = {}
const TTSPlayer = require(path.join(__dirname, '..', 'renderer', 'tts-player.js'))
const subtitle = require(path.join(__dirname, '..', 'subtitle.js'))

test('v1.7.1 collapseRepeatedSpeech removes repeated words/phrases but keeps normal Chinese reduplication', () => {
  const c = TTSPlayer.collapseRepeatedSpeech
  assert.equal(c('谢谢谢谢谢谢'), '谢谢')
  assert.equal(c('欢迎来到直播间欢迎来到直播间'), '欢迎来到直播间')
  assert.equal(c('Hello hello hello world'), 'Hello world')
  assert.equal(c('This is this is this is a test'), 'This is a test')
  assert.equal(c('好的好的好的'), '好的')
  assert.equal(c('No, no, no!'), 'No!')
  assert.equal(c('Thank you, thank you very much.'), 'Thank you very much.')
  // Legitimate Chinese reduplicated words must survive.
  assert.equal(c('妈妈'), '妈妈')
  assert.equal(c('看看'), '看看')
  assert.equal(c('哈哈哈哈'), '哈哈')
  assert.equal(c('market open'), 'market open')
  assert.equal(c(''), '')
})

test('v1.7.1 TTS player collapses repeated words, dedupes equivalent lines and prefetches while speaking', async () => {
  const calls = []
  const resolvers = []
  const player = TTSPlayer.createTtsPlayer({
    synthesize: request => {
      calls.push(request.text)
      return new Promise(resolve => resolvers.push(resolve))
    }
  })
  player.setConfig({ ttsEnabled: true, provider: 'edge', targetLanguage: 'zh-Hans', voice: 'v', rate: 0, volume: 80 })
  assert.equal(player.handleResult({ final: true, translated: true, translation: '谢谢谢谢，大家好' }), true)
  assert.equal(calls[0], '谢谢，大家好')
  // Equivalent line with fewer repeats is deduped.
  assert.equal(player.handleResult({ final: true, translated: true, translation: '谢谢 大家好！' }), false)
  assert.equal(player.getState().stats.deduped, 1)
  // Prefetch is allowed while the first line is still waiting/speaking.
  assert.equal(player.prefetchTranslation({ translation: '接下来是下一句' }), true)
  assert.equal(calls[1], '接下来是下一句')
  // Latest-wins queue keeps only the newest pending line.
  assert.equal(player.handleResult({ final: true, translated: true, translation: '第二句' }), true)
  assert.equal(player.handleResult({ final: true, translated: true, translation: '第三句' }), true)
  assert.equal(player.getState().queueLength, 1)
  assert.equal(player.getState().stats.dropped, 1)
  // Resolve first + prefetched requests to clean up.
  resolvers.forEach(resolve => resolve({ ok: false, error: 'test stop' }))
  player.stop(true)
  assert.equal(player.getState().speaking, false)
  assert.equal(player.getState().queueLength, 0)
})

test('v1.7.1 TTS player supports local system speechSynthesis voices', async () => {
  let spoken = null
  let cancelCount = 0
  class FakeUtterance {
    constructor(text) { this.text = text }
  }
  const voices = [
    { voiceURI: 'en-zira', name: 'Microsoft Zira', lang: 'en-US' },
    { voiceURI: 'zh-huihui', name: 'Microsoft Huihui', lang: 'zh-CN' }
  ]
  const synth = {
    getVoices: () => voices,
    speak: utterance => { spoken = utterance },
    cancel: () => { cancelCount += 1 }
  }
  const player = TTSPlayer.createTtsPlayer({
    synthesize: () => { throw new Error('system provider should not call Edge IPC') },
    speechSynthesis: synth,
    SpeechSynthesisUtterance: FakeUtterance
  })
  player.setConfig({ ttsEnabled: true, provider: 'system', targetLanguage: 'zh-Hans', voice: '', rate: 20, volume: 55 })
  assert.equal(player.handleResult({ final: true, translated: true, translation: '你好你好你好' }), true)
  assert.ok(spoken)
  assert.equal(spoken.text, '你好')
  assert.equal(spoken.lang, 'zh-CN')
  assert.equal(spoken.voice.voiceURI, 'zh-huihui')
  assert.equal(spoken.rate, 1.2)
  assert.equal(spoken.volume, 0.55)
  assert.equal(player.getState().stats.spoken, 1)
  spoken.onend()
  player.stop(true)
  assert.ok(cancelCount >= 1)
  assert.deepEqual(TTSPlayer.listSystemVoices('zh-Hans', synth), [{ id: 'zh-huihui', label: 'Microsoft Huihui (zh-CN)' }])
})

test('v1.7.1 TTS provider sanitization and translation gate', () => {
  assert.equal(subtitle.sanitizeSubtitleConfig({ translateEnabled: true, ttsEnabled: true, ttsProvider: 'system' }).ttsProvider, 'system')
  assert.equal(subtitle.sanitizeSubtitleConfig({ translateEnabled: true, ttsEnabled: true, ttsProvider: 'edge' }).ttsProvider, 'edge')
  assert.equal(subtitle.sanitizeSubtitleConfig({ translateEnabled: true, ttsProvider: 'bogus' }).ttsProvider, 'edge')
  // TTS preference is independent from translation state; runtime gating happens in the renderer.
  assert.equal(subtitle.sanitizeSubtitleConfig({ translateEnabled: false, ttsEnabled: true }).ttsEnabled, true)
})

test('v1.7.2 Whisper zh misdetection falls back to SenseVoice ja/ko/en/yue text and language', () => {
  const pick = subtitle.shouldUseSenseLanguageFallback
  // The exact failure mode: Japanese speech misdetected as zh by Whisper base.
  assert.equal(pick('zh', 'ja', '小田原の第五、私たちは知っている'), true)
  assert.equal(pick('zh', 'ko', '우리 같이 가요'), true)
  assert.equal(pick('zh', 'en', 'This is a test'), true)
  assert.equal(pick('zh', 'yue', '我哋一齊去'), true)
  assert.equal(pick('', 'ja', 'こんにちは'), true)
  // Never override a non-zh Whisper detection (e.g. es/ca channels).
  assert.equal(pick('es', 'ja', 'Hola a todos'), false)
  assert.equal(pick('ca', 'zh', 'Bon dia'), false)
  // Do not override when SenseVoice agrees on Chinese or has no usable text.
  assert.equal(pick('zh', 'zh', '今天天气很好'), false)
  assert.equal(pick('zh', 'ja', ''), false)
  assert.equal(pick('zh', 'ja', '？！'), false)
  // Corrected Japanese is not target pass-through for zh-Hans, so translation runs.
  const cfg = { targetLanguage: 'zh-Hans', sourceLanguage: 'auto' }
  assert.equal(subtitle.isTargetPassThrough('こんにちは', 'zh', cfg), false)
  assert.equal(subtitle.isTargetPassThrough('こんにちは', 'ja', cfg), false)
})