// TV Atlas — semantic end-of-turn detector (Smart Turn v3.2 ONNX int8).
//
// Used only as a pause-time signal by the subtitle VAD: after silence reaches
// the normal endpoint threshold, the model looks at the last 8s of the current
// utterance and estimates whether the speaker has finished a thought. The
// graph embeds the Whisper log-mel front-end, so the input is raw 16 kHz mono
// PCM (shorter clips are zero-padded at the front).
//
// Model: https://huggingface.co/soniqo/Smart-Turn-v3.2-ONNX (BSD-2-Clause),
// re-exported from pipecat-ai/smart-turn-v3 (BSD-2-Clause).
'use strict'

const fs = require('fs')
const path = require('path')

const SMART_TURN_SAMPLE_RATE = 16000
const SMART_TURN_WINDOW_SAMPLES = 128000 // 8 seconds @ 16 kHz
const SMART_TURN_THRESHOLD = 0.5

function prepareTurnAudioWindow(pcm) {
  const window = new Float32Array(SMART_TURN_WINDOW_SAMPLES)
  const input = pcm && typeof pcm.length === 'number' ? pcm : []
  const tailLength = Math.min(input.length, SMART_TURN_WINDOW_SAMPLES)
  const start = SMART_TURN_WINDOW_SAMPLES - tailLength
  for (let i = 0; i < tailLength; i += 1) {
    const value = Number(input[input.length - tailLength + i]) || 0
    // Int16 PCM is the pipeline contract; already-normalized floats also work
    // because their magnitude is far below 32 and stay unchanged in spirit.
    window[start + i] = input instanceof Int16Array || Math.abs(value) > 1.5
      ? value / 32768
      : value
  }
  return window
}

function createSmartTurnDetector(options) {
  const opts = options || {}
  const modelPath = opts.modelPath || ''
  const log = typeof opts.log === 'function' ? opts.log : () => {}
  const threshold = Number.isFinite(opts.threshold) ? opts.threshold : SMART_TURN_THRESHOLD
  const threads = Number.isFinite(opts.intraOpNumThreads) && opts.intraOpNumThreads > 0
    ? Math.floor(opts.intraOpNumThreads)
    : 2
  const loadOrt = typeof opts.loadOrt === 'function' ? opts.loadOrt : () => require('onnxruntime-node')

  let ort = null
  let session = null
  let ready = false
  let loading = null
  let loadingFlag = false
  let error = ''
  let closed = false
  let predicting = false
  let lastMs = 0

  async function doLoad() {
    if (closed) return false
    if (!modelPath) {
      error = '模型路径未配置'
      log('smart-turn unavailable: ' + error)
      return false
    }
    if (!fs.existsSync(modelPath)) {
      error = '模型文件不存在：' + path.basename(modelPath)
      log('smart-turn unavailable: ' + error)
      return false
    }
    try {
      const startedAt = Date.now()
      ort = loadOrt()
      if (!ort || !ort.InferenceSession || !ort.Tensor) throw new Error('onnxruntime-node 不可用')
      session = await ort.InferenceSession.create(modelPath, {
        intraOpNumThreads: threads,
        interOpNumThreads: 1
      })
      if (closed) {
        try { if (session && typeof session.release === 'function') await session.release() } catch (releaseError) { /* ignore */ }
        session = null
        return false
      }
      ready = true
      error = ''
      log(`smart-turn ready model=${path.basename(modelPath)} loadMs=${Date.now() - startedAt} threads=${threads}`)
      return true
    } catch (err) {
      ready = false
      session = null
      error = String((err && err.message) || err)
      log('smart-turn unavailable: ' + error)
      return false
    }
  }

  async function load() {
    if (ready || closed) return ready
    if (loading) return loading
    loadingFlag = true
    loading = doLoad().finally(() => {
      loadingFlag = false
      loading = null
    })
    return loading
  }

  function canPredict() {
    return Boolean(ready && session && !closed && !predicting)
  }

  async function predict(pcm) {
    if (!canPredict()) return null
    const window = prepareTurnAudioWindow(pcm)
    predicting = true
    const startedAt = Date.now()
    try {
      const tensor = new ort.Tensor('float32', window, [1, SMART_TURN_WINDOW_SAMPLES])
      const output = await session.run({ audio: tensor })
      const probabilityTensor = output && output.probability
      const value = probabilityTensor && probabilityTensor.data && probabilityTensor.data.length
        ? Number(probabilityTensor.data[0])
        : NaN
      if (!Number.isFinite(value)) throw new Error('模型输出无效')
      lastMs = Date.now() - startedAt
      return Math.max(0, Math.min(1, value))
    } catch (err) {
      error = String((err && err.message) || err)
      log('smart-turn predict failed: ' + error)
      return null
    } finally {
      predicting = false
    }
  }

  function status() {
    return {
      ready,
      loading: loadingFlag,
      error,
      threshold,
      lastMs,
      model: modelPath ? path.basename(modelPath) : ''
    }
  }

  function close() {
    closed = true
    ready = false
    const target = session
    session = null
    if (target && typeof target.release === 'function') {
      try { Promise.resolve(target.release()).catch(() => {}) } catch (releaseError) { /* ignore */ }
    }
  }

  return { load, predict, canPredict, status, close, modelPath }
}

module.exports = {
  SMART_TURN_SAMPLE_RATE,
  SMART_TURN_WINDOW_SAMPLES,
  SMART_TURN_THRESHOLD,
  prepareTurnAudioWindow,
  createSmartTurnDetector
}