'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { formatSubtitleHistory, sanitizeExportRecords, subtitleExportExtension } = require('../subtitle-export')

const LINES = [
  { startMs: 1000, endMs: 2600, language: 'ja', original: 'こんばんは', translation: '晚上好' },
  { startMs: 2600, endMs: 5200, language: 'en', original: 'Hello, "world"', translation: '你好，"世界"' },
  { discard: true, startMs: 0, endMs: 100, original: 'noise', translation: 'x' },
  { music: true, startMs: 0, endMs: 100, original: '音乐', translation: '音乐' }
]

test('sanitizeExportRecords drops discarded/music/empty rows and clamps timing', () => {
  const records = sanitizeExportRecords(LINES)
  assert.equal(records.length, 2)
  assert.equal(records[0].startMs, 1000)
  assert.equal(records[1].translation, '你好，"世界"')
  const clamped = sanitizeExportRecords([{ original: 'Hi', startMs: 500, endMs: 100 }])
  assert.equal(clamped[0].endMs, 800)
  assert.equal(sanitizeExportRecords(null).length, 0)
})

test('txt export includes timestamp and bilingual lines', () => {
  const out = formatSubtitleHistory(LINES, 'txt')
  assert.match(out, /^\[00:01\.0\] こんばんは\n晚上好/)
  assert.match(out, /\[00:02\.6\] Hello, "world"\n你好，"世界"/)
  assert.equal(formatSubtitleHistory([], 'txt'), '')
  assert.equal(subtitleExportExtension('CSV'), 'csv')
  assert.equal(subtitleExportExtension('bad'), 'txt')
})

test('csv export has BOM, header and escaped quotes', () => {
  const out = formatSubtitleHistory(LINES, 'csv')
  assert.equal(out.charCodeAt(0), 0xfeff)
  assert.ok(out.includes('time,language,original,translation'))
  assert.ok(out.includes('00:01.0,ja,こんばんは,晚上好'))
  assert.ok(out.includes('"Hello, ""world"""'))
  assert.ok(out.includes('"你好，""世界"""'))
})

test('srt export emits sequential cues and clamps overlap to next cue', () => {
  const lines = [
    { startMs: 1000, endMs: 5000, original: 'Long line', translation: '长句' },
    { startMs: 3000, endMs: 4500, original: 'Next', translation: '下一句' }
  ]
  const out = formatSubtitleHistory(lines, 'srt')
  assert.ok(out.startsWith('1\n00:00:01,000 --> 00:00:02,999\nLong line\n长句\n\n2\n'))
  assert.ok(out.includes('00:00:03,000 --> 00:00:04,500\nNext\n下一句'))
})