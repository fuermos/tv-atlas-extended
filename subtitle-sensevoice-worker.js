// TV Atlas — SenseVoice realtime ASR worker.
// Runs as a forked child process (or worker_threads in tests): loads the
// bundled sherpa-onnx SenseVoice int8 model once when the app starts, decodes
// partial/final 16 kHz mono PCM chunks from the main process, and exits when
// the app terminates. Running in a separate process keeps sherpa-onnx's
// onnxruntime.dll isolated from Whisper's onnxruntime-node copy on Windows.
'use strict'

const { parentPort, workerData } = require('worker_threads')
const path = require('path')
const os = require('os')

const workerArgs = workerData || (() => {
  try {
    return process.env.TV_ATLAS_WORKER_DATA ? JSON.parse(process.env.TV_ATLAS_WORKER_DATA) : {}
  } catch (error) {
    return {}
  }
})()

let recognizer = null
let chain = Promise.resolve()

function post(message) {
  try {
    if (parentPort) parentPort.postMessage(message)
    else if (typeof process.send === 'function') process.send(message)
  } catch (error) {
    /* parent closed */
  }
}

function onParentMessage(handler) {
  if (parentPort) parentPort.on('message', handler)
  else process.on('message', handler)
}

function closeWorker() {
  try {
    if (parentPort) parentPort.close()
    else process.exit(0)
  } catch (error) { /* ignore */ }
}

function normalizeLanguage(raw) {
  const value = String(raw || '')
  const tagged = value.match(/<\|([a-z]{2,4})\|>/i)
  if (tagged) return tagged[1].toLowerCase()
  return value.replace(/[<|>]/g, '').trim().toLowerCase()
}

async function handleDecode(message) {
  const id = message.id
  try {
    if (!recognizer) throw new Error('SenseVoice model is not loaded')
    const int16 = message.pcm
    if (!int16 || !int16.length) {
      post({ type: 'result', id, text: '', language: '', event: '', partial: Boolean(message.partial), empty: true })
      return
    }
    const samples = new Float32Array(int16.length)
    for (let i = 0; i < int16.length; i++) samples[i] = int16[i] / 32768

    const stream = recognizer.createStream()
    stream.acceptWaveform({ sampleRate: 16000, samples })
    const startedAt = Date.now()
    recognizer.decode(stream)
    const result = recognizer.getResult(stream)
    post({
      type: 'result',
      id,
      text: result && typeof result.text === 'string' ? result.text : '',
      language: normalizeLanguage(result && result.lang),
      event: result && typeof result.event === 'string' ? result.event : '',
      partial: Boolean(message.partial),
      decodeMs: Date.now() - startedAt
    })
  } catch (error) {
    post({
      type: 'result',
      id,
      text: '',
      language: '',
      event: '',
      partial: Boolean(message.partial),
      error: String((error && error.message) || error)
    })
  }
}

async function init() {
  const startedAt = Date.now()
  const modelDir = workerArgs && workerArgs.modelDir
  if (!modelDir) throw new Error('SenseVoice model directory is missing')
  const modelPath = path.join(modelDir, 'model.int8.onnx')
  const tokensPath = path.join(modelDir, 'tokens.txt')
  const sherpa = require('sherpa-onnx-node')
  const cpuCount = (os.cpus() && os.cpus().length) || 4
  const numThreads = Math.max(1, Math.min(4, cpuCount))
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      senseVoice: {
        model: modelPath,
        useInverseTextNormalization: 1
      },
      tokens: tokensPath,
      numThreads,
      provider: 'cpu',
      debug: 0
    }
  })
  post({
    type: 'ready',
    modelId: 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17',
    numThreads,
    loadMs: Date.now() - startedAt
  })
}

onParentMessage(message => {
  if (!message || typeof message !== 'object') return
  if (message.type === 'decode') {
    chain = chain.then(() => handleDecode(message)).catch(error => {
      post({ type: 'result', id: message.id, text: '', error: String((error && error.message) || error) })
    })
  }
})

if (typeof process.send === 'function' && !parentPort) {
  process.on('disconnect', () => process.exit(0))
}

init().catch(error => {
  post({ type: 'error', error: String((error && error.message) || error) })
  setTimeout(closeWorker, 80)
})