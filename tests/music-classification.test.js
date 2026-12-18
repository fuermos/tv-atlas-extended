'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  MUSIC_LABEL,
  isMusicResult,
  isExplicitMusicTranscript,
  normalizeSenseEvent
} = require('../subtitle')

test('normalizeSenseEvent strips SenseVoice token markers', () => {
  assert.equal(normalizeSenseEvent('<|BGM|>'), 'bgm')
  assert.equal(normalizeSenseEvent('<|Speech|>'), 'speech')
  assert.equal(normalizeSenseEvent(''), '')
})

test('pure instrumental music with BGM event and short/noise transcript is music', () => {
  assert.equal(MUSIC_LABEL, '音乐')
  assert.equal(isMusicResult({ text: 'The.', event: '<|BGM|>' }, 3400), true)
  assert.equal(isMusicResult({ text: '。', event: '<|BGM|>' }, 1200), true)
  assert.equal(isMusicResult({ text: '我.', event: '<|BGM|>' }, 900), true)
  assert.equal(isMusicResult({ text: '', event: '<|BGM|>' }, 700), true)
})

test('speech over background music keeps normal speech recognition', () => {
  assert.equal(isMusicResult({ text: '开饭时间早上9点至下午5点。', event: '<|BGM|>' }, 3400), false)
  assert.equal(isMusicResult({ text: '好的。', event: '<|BGM|>' }, 800), false)
  assert.equal(isMusicResult({ text: 'The tribal chieftain called for the boy.', event: '<|BGM|>' }, 3400), false)
})

test('explicit music transcripts map to music without an event tag', () => {
  for (const text of ['Music', '[Music]', '♪ Music ♪', '纯音乐', 'BGM', '♪']) {
    assert.equal(isExplicitMusicTranscript(text), true, text)
    assert.equal(isMusicResult({ text, event: '' }, 1000), true, text)
  }
  assert.equal(isMusicResult({ text: 'I love music.', event: '' }, 1000), false)
})

test('very short bursts and normal speech are not misclassified', () => {
  assert.equal(isMusicResult({ text: '。', event: '<|BGM|>' }, 200), false)
  assert.equal(isMusicResult({ text: 'Thank you.', event: '<|Speech|>' }, 1000), false)
  assert.equal(isMusicResult({ text: 'Hello everyone, welcome.', event: '<|Speech|>' }, 1200), false)
})