'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  DEFAULT_SUBTITLE_CONFIG,
  sanitizeSubtitleConfig,
  isLocalAsrSupported,
  getSubtitleCaptureAvailability
} = require('../subtitle')

test('cross-platform capture is opt-in and survives config sanitization', () => {
  assert.equal(DEFAULT_SUBTITLE_CONFIG.crossPlatformCapture, false)
  assert.equal(sanitizeSubtitleConfig({}, DEFAULT_SUBTITLE_CONFIG).crossPlatformCapture, false)
  assert.equal(sanitizeSubtitleConfig({ crossPlatformCapture: true }, DEFAULT_SUBTITLE_CONFIG).crossPlatformCapture, true)
  assert.equal(sanitizeSubtitleConfig({ crossPlatformCapture: 'yes' }, DEFAULT_SUBTITLE_CONFIG).crossPlatformCapture, false)
  const preserved = sanitizeSubtitleConfig(
    { externalAsrModel: 'Qwen3-ASR-0.6B' },
    Object.assign({}, DEFAULT_SUBTITLE_CONFIG, { crossPlatformCapture: true })
  )
  assert.equal(preserved.crossPlatformCapture, true)
})

test('local ASR support is Windows-only', () => {
  assert.equal(isLocalAsrSupported('win32'), true)
  assert.equal(isLocalAsrSupported('linux'), false)
  assert.equal(isLocalAsrSupported('darwin'), false)
})

test('Windows keeps local + external subtitle capture available', () => {
  const result = getSubtitleCaptureAvailability({}, 'win32')
  assert.equal(result.available, true)
  assert.equal(result.externalOnly, false)
  assert.equal(result.experimental, false)
  assert.equal(result.error, '')
})

test('Linux/macOS require experimental opt-in and external ASR URL', () => {
  for (const platform of ['linux', 'darwin']) {
    const disabled = getSubtitleCaptureAvailability(
      { externalAsrUrl: 'http://192.168.0.3:8000/v1/audio/transcriptions' },
      platform
    )
    assert.equal(disabled.available, false)
    assert.equal(disabled.externalOnly, true)
    assert.match(disabled.error, /实验性/)

    const missingUrl = getSubtitleCaptureAvailability({ crossPlatformCapture: true }, platform)
    assert.equal(missingUrl.available, false)
    assert.match(missingUrl.error, /外置 ASR/)

    const ready = getSubtitleCaptureAvailability({
      crossPlatformCapture: true,
      externalAsrUrl: 'http://192.168.0.3:8000/v1/audio/transcriptions'
    }, platform)
    assert.equal(ready.available, true)
    assert.equal(ready.externalOnly, true)
    assert.equal(ready.experimental, true)
    assert.equal(ready.error, '')
  }
})