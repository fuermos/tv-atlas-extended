'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')

const {
  SMART_TURN_WINDOW_SAMPLES,
  prepareTurnAudioWindow,
  createSmartTurnDetector
} = require('../smart-turn.js')

test('prepareTurnAudioWindow zero-pads the front, keeps the tail and scales Int16 PCM', () => {
  const pcm = new Int16Array(4)
  pcm[0] = 0
  pcm[1] = 16384
  pcm[2] = -16384
  pcm[3] = 32767
  const window = prepareTurnAudioWindow(pcm)
  assert.equal(window.length, SMART_TURN_WINDOW_SAMPLES)
  assert.equal(window[0], 0)
  assert.equal(window[SMART_TURN_WINDOW_SAMPLES - 4], 0)
  assert.ok(Math.abs(window[SMART_TURN_WINDOW_SAMPLES - 3] - 0.5) < 1e-4)
  assert.ok(Math.abs(window[SMART_TURN_WINDOW_SAMPLES - 2] + 0.5) < 1e-4)
  assert.ok(window[SMART_TURN_WINDOW_SAMPLES - 1] > 0.99)

  const long = new Int16Array(SMART_TURN_WINDOW_SAMPLES + 2)
  long[0] = 32767
  long[1] = 32767
  long[long.length - 1] = 16384
  const trimmed = prepareTurnAudioWindow(long)
  assert.equal(trimmed.length, SMART_TURN_WINDOW_SAMPLES)
  assert.ok(Math.abs(trimmed[trimmed.length - 1] - 0.5) < 1e-4)
  assert.equal(trimmed[0], 0, 'older leading samples are dropped, not the recent tail')
})

test('createSmartTurnDetector degrades cleanly when the model file is missing', async () => {
  const logs = []
  const detector = createSmartTurnDetector({
    modelPath: path.join(__dirname, '..', 'smart-turn', 'models', 'does-not-exist.onnx'),
    log: line => logs.push(String(line))
  })
  assert.equal(await detector.load(), false)
  assert.equal(detector.canPredict(), false)
  assert.ok(detector.status().error.includes('模型文件不存在'))
  assert.equal(await detector.predict(new Int16Array(1024)), null)
  assert.ok(logs.some(line => line.includes('smart-turn unavailable')))
  detector.close()
})

const MODEL_PATH = path.join(__dirname, '..', 'smart-turn', 'models', 'smart-turn-v3.2-int8.onnx')
test('Smart Turn v3.2 int8 ONNX loads and returns a probability in [0, 1]', { skip: !fs.existsSync(MODEL_PATH) }, async () => {
  const detector = createSmartTurnDetector({ modelPath: MODEL_PATH })
  assert.equal(await detector.load(), true)
  assert.equal(detector.canPredict(), true)
  const status = detector.status()
  assert.equal(status.ready, true)
  assert.equal(status.model, 'smart-turn-v3.2-int8.onnx')
  const probability = await detector.predict(new Int16Array(16000))
  assert.equal(typeof probability, 'number')
  assert.ok(Number.isFinite(probability))
  assert.ok(probability >= 0 && probability <= 1, `probability out of range: ${probability}`)
  detector.close()
  assert.equal(detector.status().ready, false)
})