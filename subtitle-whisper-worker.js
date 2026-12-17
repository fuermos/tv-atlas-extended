// TV Atlas — local Whisper worker.
// Runs as a forked child process (or worker_threads in tests): loads the
// bundled ONNX Whisper model once when the app starts, transcribes PCM chunks
// sent from the main process, and exits when the app terminates.
'use strict'

const { parentPort, workerData } = require('worker_threads')
const path = require('path')

const workerArgs = workerData || (() => {
  try {
    return process.env.TV_ATLAS_WORKER_DATA ? JSON.parse(process.env.TV_ATLAS_WORKER_DATA) : {}
  } catch (error) {
    return {}
  }
})()

let tf = null
let transcriber = null
let encoderSession = null
let decoderSession = null
let modelConfig = null
let langToId = null
let emptyCacheTensors = null
let startTokenTensor = null
let noCacheTensor = null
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

function prepareLanguageDetection() {
  const model = transcriber.model
  modelConfig = model.config || {}
  langToId = (model.generation_config && model.generation_config.lang_to_id) || {}
  encoderSession = model.sessions && model.sessions.model
  decoderSession = model.sessions && model.sessions.decoder_model_merged
  if (!encoderSession || !decoderSession || !langToId || !Object.keys(langToId).length) return false

  const layers = Number(modelConfig.decoder_layers) || 0
  const heads = Number(modelConfig.decoder_attention_heads) || 1
  const dModel = Number(modelConfig.d_model) || 512
  const headDim = Math.max(1, Math.round(dModel / heads))
  emptyCacheTensors = []
  for (let i = 0; i < layers; i++) {
    for (const part of ['decoder.key', 'decoder.value', 'encoder.key', 'encoder.value']) {
      emptyCacheTensors.push([
        `past_key_values.${i}.${part}`,
        new tf.Tensor('float32', new Float32Array(0), [1, heads, 0, headDim])
      ])
    }
  }
  const start = Number(modelConfig.decoder_start_token_id)
  startTokenTensor = new tf.Tensor('int64', BigInt64Array.from([BigInt(start)]), [1, 1])
  noCacheTensor = new tf.Tensor('bool', Uint8Array.from([0]), [1])
  return true
}

async function detectLanguage(audio) {
  if (!encoderSession || !decoderSession) return null
  const features = await transcriber.processor(audio)
  const encoded = await encoderSession.run({ input_features: features.input_features })
  const hidden = encoded.last_hidden_state
  const inputs = {
    input_ids: startTokenTensor,
    encoder_hidden_states: hidden,
    use_cache_branch: noCacheTensor
  }
  for (const [name, tensor] of emptyCacheTensors) inputs[name] = tensor
  const decoded = await decoderSession.run(inputs)
  const logits = decoded.logits
  const dims = logits.dims
  const data = logits.data
  const vocab = dims[dims.length - 1]
  const offset = data.length - vocab
  const ranked = []
  for (const [token, id] of Object.entries(langToId)) {
    if (!Number.isInteger(id) || id < 0 || id >= vocab) continue
    const code = token.replace(/^<\|/, '').replace(/\|>$/, '')
    ranked.push({ code, logit: Number(data[offset + id]) })
  }
  ranked.sort((a, b) => b.logit - a.logit)
  if (!ranked.length) return null
  return {
    language: ranked[0].code,
    confidence: ranked.length > 1 ? ranked[0].logit - ranked[1].logit : 0,
    candidates: ranked.slice(0, 3).map(item => item.code)
  }
}

async function handleTranscribe(message) {
  const id = message.id
  try {
    if (!transcriber) throw new Error('Whisper model is not loaded')
    const int16 = message.pcm
    if (!int16 || !int16.length) {
      post({ type: 'result', id, text: '', language: message.language || 'en', empty: true })
      return
    }
    const audio = new Float32Array(int16.length)
    for (let i = 0; i < int16.length; i++) audio[i] = int16[i] / 32768

    let language = String(message.language || 'auto').toLowerCase()
    let detected = null
    if (language === 'auto') {
      detected = await detectLanguage(audio)
      language = (detected && detected.language) || 'en'
    }
    const output = await transcriber(audio, {
      language,
      task: 'transcribe',
      return_timestamps: false,
      max_new_tokens: 128
    })
    post({
      type: 'result',
      id,
      text: output && typeof output.text === 'string' ? output.text : '',
      language,
      detectedLanguage: detected ? detected.language : null,
      confidence: detected ? detected.confidence : null,
      candidates: detected ? detected.candidates : null
    })
  } catch (error) {
    post({ type: 'result', id, text: '', error: String((error && error.message) || error) })
  }
}

async function init() {
  const started = Date.now()
  const modelRoot = workerArgs && workerArgs.modelRoot
  const modelId = (workerArgs && workerArgs.modelId) || 'onnx-community/whisper-base'
  if (!modelRoot) throw new Error('Whisper model directory is missing')
  const withSep = modelRoot.endsWith(path.sep) ? modelRoot : modelRoot + path.sep

  tf = await import('@huggingface/transformers')
  tf.env.localModelPath = withSep
  tf.env.allowRemoteModels = false
  tf.env.allowLocalModels = true

  transcriber = await tf.pipeline('automatic-speech-recognition', modelId, { dtype: 'q8' })
  const canDetect = prepareLanguageDetection()
  post({
    type: 'ready',
    modelId,
    dtype: 'q8',
    languageDetection: canDetect,
    loadMs: Date.now() - started
  })
}

onParentMessage(message => {
  if (!message || typeof message !== 'object') return
  if (message.type === 'transcribe') {
    chain = chain.then(() => handleTranscribe(message)).catch(error => {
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