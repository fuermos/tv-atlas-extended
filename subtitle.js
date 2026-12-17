// TV Atlas — live Chinese subtitles engine (Windows desktop).
// Pipeline: renderer captures system audio (loopback) -> PCM frames -> VAD ->
// bundled Whisper (ONNX, worker thread) -> OpenAI-compatible translation API -> overlay.
'use strict'

const path = require('path')
const fs = require('fs')
const { Worker } = require('worker_threads')

const SAMPLE_RATE = 16000
const FRAME_MS = 32
const FRAME_SAMPLES = Math.round(SAMPLE_RATE * FRAME_MS / 1000) // 512
const PRE_ROLL_FRAMES = 7
const MAX_UTTERANCE_MS = 5200
const SILENCE_END_MS = 600
const MIN_SPEECH_MS = 260
const MAX_QUEUE = 3
const WHISPER_MODEL_ID = 'onnx-community/whisper-base'

const DEFAULT_SUBTITLE_CONFIG = {
  baseUrl: 'http://127.0.0.1:1234/v1',
  apiKey: '',
  model: 'qwen3-4b-instruct-2507',
  sourceLanguage: 'auto',
  showOriginal: true
}

function sanitizeSubtitleConfig(input, base) {
  const fallback = base || DEFAULT_SUBTITLE_CONFIG
  const source = input && typeof input === 'object' ? input : {}
  let baseUrl = typeof source.baseUrl === 'string' && source.baseUrl.trim()
    ? source.baseUrl.trim()
    : fallback.baseUrl
  try {
    const parsed = new URL(baseUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') baseUrl = fallback.baseUrl
  } catch (error) {
    baseUrl = fallback.baseUrl
  }
  baseUrl = baseUrl.replace(/\/+$/, '').slice(0, 500)

  const apiKey = source.apiKey !== undefined
    ? String(source.apiKey || '').trim().slice(0, 400)
    : fallback.apiKey
  const model = typeof source.model === 'string' && source.model.trim()
    ? source.model.trim().slice(0, 160)
    : fallback.model
  const language = typeof source.sourceLanguage === 'string' ? source.sourceLanguage.trim().toLowerCase() : ''
  const sourceLanguage = language === 'auto' || /^[a-z]{2,3}$/.test(language)
    ? language
    : fallback.sourceLanguage
  const showOriginal = source.showOriginal !== undefined
    ? source.showOriginal !== false
    : fallback.showOriginal !== false

  return { baseUrl, apiKey, model, sourceLanguage, showOriginal }
}

function isMostlyChinese(text) {
  const value = String(text || '')
  const cjk = (value.match(/[\u3400-\u9fff]/g) || []).length
  const kana = (value.match(/[\u3040-\u30ff]/g) || []).length
  const latin = (value.match(/[A-Za-z\u00c0-\u024f\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f\uac00-\ud7af]/g) || []).length
  return cjk >= 2 && kana === 0 && cjk >= latin
}

function cleanTranscript(raw) {
  let text = String(raw || '').replace(/\s+/g, ' ').trim()
  text = text.replace(/^[\s\-–—•]+/, '').trim()
  if (text.length > 300) text = text.slice(0, 300)
  return text
}

function isNoiseTranscript(text) {
  const value = String(text || '').trim()
  if (!value) return true
  if (!/[\p{L}\p{N}]/u.test(value)) return true
  if (/^[\[\(（【♪].*[\]\)）】♪]$/.test(value)) return true
  if (/^(music|applause|laughter|silence|inaudible|blank audio|no audio|subtitles? by|amara\.org|thank you for watching|thanks for watching|please subscribe|subscribe to my channel)[.!♪\s]*$/i.test(value)) return true
  return false
}

function cleanTranslation(raw) {
  let value = String(raw || '').trim()
  value = value.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/,'').trim()
  value = value.replace(/^(简体中文|中文|译文|翻译)\s*[:：]\s*/,'').trim()
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === '“' && last === '”') || (first === '「' && last === '」')) {
      value = value.slice(1, -1).trim()
    }
  }
  return value
}

function chatCompletionsUrl(baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(base)) return base
  return base + '/chat/completions'
}

const TRANSLATE_SYSTEM_PROMPT = [
  '你是电视直播的实时字幕翻译器。',
  '把用户给出的原文翻译成自然、简短、口语化的简体中文。',
  '只输出简体中文译文，不要解释，不要加引号、括号或“译文：”之类的前缀。',
  '如果原文已经是中文，就输出通顺的简体中文原文，不要改成其他语言。',
  '人名、地名、数字、节目名和专有名词保持准确，可以保留常见英文缩写。'
].join('')

async function translateWithQwen(text, config, previousPair, timeoutMs) {
  const url = chatCompletionsUrl(config.baseUrl)
  const messages = [{ role: 'system', content: TRANSLATE_SYSTEM_PROMPT }]
  if (previousPair && previousPair.source && previousPair.translation) {
    messages.push({ role: 'user', content: previousPair.source })
    messages.push({ role: 'assistant', content: previousPair.translation })
  }
  messages.push({ role: 'user', content: text })
  const body = {
    model: config.model,
    messages,
    temperature: 0.2,
    max_tokens: 220,
    stream: false
  }
  const headers = { 'Content-Type': 'application/json' }
  if (config.apiKey) headers.Authorization = 'Bearer ' + config.apiKey

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs || 15000)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    })
    if (!response.ok) {
      let detail = ''
      try { detail = (await response.text()).slice(0, 200) } catch (error) { detail = '' }
      throw new Error(`翻译接口 HTTP ${response.status}${detail ? ' ' + detail : ''}`)
    }
    const data = await response.json()
    const message = data && data.choices && data.choices[0] && data.choices[0].message
    const translation = cleanTranslation(message && typeof message.content === 'string' ? message.content : '')
    if (!translation) throw new Error('翻译接口返回了空译文')
    return translation
  } catch (error) {
    if (error && error.name === 'AbortError') throw new Error('翻译接口超时')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function createVadState() {
  return {
    carry: new Int16Array(0),
    preRoll: [],
    frames: [],
    speaking: false,
    silenceMs: 0,
    speechMs: 0,
    totalMs: 0,
    noiseFloor: 0.003
  }
}

function frameRms(frame) {
  let sum = 0
  for (let i = 0; i < frame.length; i++) {
    const sample = frame[i] / 32768
    sum += sample * sample
  }
  return Math.sqrt(sum / Math.max(1, frame.length))
}

function concatFrames(frames) {
  let length = 0
  for (const frame of frames) length += frame.length
  const out = new Int16Array(length)
  let offset = 0
  for (const frame of frames) {
    out.set(frame, offset)
    offset += frame.length
  }
  return out
}

function createSubtitleEngine(options) {
  const {
    appDir,
    resourcesPath,
    dataDir,
    getConfig,
    sendToRenderer
  } = options
  const isPackaged = Boolean(options.isPackaged)
  const workerPath = isPackaged
    ? path.join(resourcesPath, 'app.asar.unpacked', 'subtitle-whisper-worker.js')
    : path.join(appDir, 'subtitle-whisper-worker.js')
  const modelRoot = isPackaged
    ? path.join(resourcesPath, 'whisper', 'models')
    : path.join(appDir, 'whisper', 'models')
  const logPath = path.join(dataDir, 'subtitle.log')

  let worker = null
  let ready = false
  let loading = false
  let engineError = ''
  let stopping = false
  let restartTimer = null
  let restartAttempts = 0
  let workerGeneration = 0

  let active = false
  let sessionId = 0
  let sessionLanguage = ''
  let previousPair = null
  let lastSource = ''
  let vad = createVadState()
  let queue = []
  let processing = false
  let requestSeq = 0
  const pending = new Map()
  const readyWaiters = new Set()

  function log(message) {
    try {
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
        fs.writeFileSync(logPath, '')
      }
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`)
    } catch (error) { /* ignore log errors */ }
  }

  function status() {
    return {
      available: process.platform === 'win32',
      loading,
      ready,
      error: engineError,
      active,
      model: 'Whisper base · q8',
      worker: WHISPER_MODEL_ID,
      language: sessionLanguage || 'auto'
    }
  }

  function emitStatus() {
    try {
      if (typeof sendToRenderer === 'function') sendToRenderer('subtitle-status', status())
    } catch (error) { /* ignore */ }
  }

  function resolveReadyWaiters(error) {
    for (const waiter of Array.from(readyWaiters)) {
      clearTimeout(waiter.timer)
      readyWaiters.delete(waiter)
      if (ready) waiter.resolve(true)
      else waiter.reject(error || new Error(engineError || 'Whisper 尚未就绪'))
    }
  }

  function failPending(error) {
    for (const [id, item] of pending) {
      clearTimeout(item.timer)
      pending.delete(id)
      item.reject(error)
    }
  }

  function resetVad() {
    vad = createVadState()
  }

  function resetSession() {
    sessionLanguage = ''
    previousPair = null
    lastSource = ''
    resetVad()
    queue = []
  }

  function handleWorkerMessage(message) {
    if (!message || typeof message !== 'object') return
    if (message.type === 'ready') {
      ready = true
      loading = false
      engineError = ''
      restartAttempts = 0
      log(`whisper ready model=${message.modelId} dtype=${message.dtype} loadMs=${message.loadMs} langDetect=${message.languageDetection}`)
      resolveReadyWaiters(null)
      emitStatus()
      return
    }
    if (message.type === 'error') {
      ready = false
      loading = false
      engineError = 'Whisper 模型加载失败：' + String(message.error || '未知错误')
      log('whisper error ' + message.error)
      failPending(new Error(engineError))
      resolveReadyWaiters(new Error(engineError))
      emitStatus()
      return
    }
    if (message.type === 'result') {
      const item = pending.get(message.id)
      if (!item) return
      pending.delete(message.id)
      clearTimeout(item.timer)
      if (message.error) item.reject(new Error(message.error))
      else item.resolve(message)
    }
  }

  function scheduleRestart() {
    if (stopping || restartTimer) return
    if (restartAttempts >= 3) {
      engineError = engineError || 'Whisper 多次启动失败'
      log('whisper restart limit reached')
      emitStatus()
      return
    }
    restartAttempts += 1
    restartTimer = setTimeout(() => {
      restartTimer = null
      if (!stopping) spawnWorker()
    }, 1500)
  }

  function handleWorkerGone(generation, error) {
    if (generation !== workerGeneration) return
    worker = null
    ready = false
    loading = false
    if (stopping) return
    if (error) engineError = 'Whisper 运行出错：' + String((error && error.message) || error)
    else if (!engineError) engineError = 'Whisper 进程已退出'
    log('whisper gone: ' + engineError)
    failPending(new Error(engineError))
    resolveReadyWaiters(new Error(engineError))
    emitStatus()
    scheduleRestart()
  }

  function spawnWorker() {
    if (stopping) return
    if (worker) return
    loading = true
    ready = false
    engineError = ''
    const generation = ++workerGeneration
    emitStatus()
    let instance
    try {
      instance = new Worker(workerPath, {
        workerData: { modelRoot, modelId: WHISPER_MODEL_ID }
      })
    } catch (error) {
      loading = false
      engineError = 'Whisper 启动失败：' + String((error && error.message) || error)
      log('spawn failed ' + engineError + ' path=' + workerPath)
      emitStatus()
      scheduleRestart()
      return
    }
    worker = instance
    instance.on('message', message => {
      if (generation === workerGeneration) handleWorkerMessage(message)
    })
    instance.on('error', error => {
      handleWorkerGone(generation, error)
    })
    instance.on('exit', code => {
      if (generation !== workerGeneration) return
      if (worker === instance) worker = null
      if (stopping) {
        ready = false
        loading = false
        return
      }
      if (ready) engineError = `Whisper 已退出 (${code})`
      handleWorkerGone(generation, null)
    })
  }

  function start() {
    if (worker || stopping) return
    spawnWorker()
  }

  function stop() {
    stopping = true
    active = false
    clearTimeout(restartTimer)
    restartTimer = null
    for (const waiter of readyWaiters) {
      clearTimeout(waiter.timer)
      waiter.reject(new Error('应用正在退出'))
    }
    readyWaiters.clear()
    failPending(new Error('应用正在退出'))
    queue = []
    if (worker) {
      const target = worker
      worker = null
      try { target.terminate() } catch (error) { /* ignore */ }
    }
    ready = false
    loading = false
    workerGeneration += 1
    pending.clear()
  }

  function waitForReady(timeoutMs) {
    if (ready) return Promise.resolve(true)
    if (!worker && !loading) {
      return Promise.reject(new Error(engineError || 'Whisper 未启动'))
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          readyWaiters.delete(waiter)
          reject(new Error(engineError || 'Whisper 加载超时'))
        }, timeoutMs || 20000)
      }
      readyWaiters.add(waiter)
    })
  }

  async function transcribeChunk(pcm, language) {
    if (!worker || !ready) throw new Error(engineError || 'Whisper 尚未就绪')
    return new Promise((resolve, reject) => {
      const id = ++requestSeq
      const timer = setTimeout(() => {
        if (!pending.has(id)) return
        pending.delete(id)
        reject(new Error('Whisper 识别超时'))
      }, 30000)
      pending.set(id, { resolve, reject, timer })
      try {
        worker.postMessage({ type: 'transcribe', id, pcm, language })
      } catch (error) {
        clearTimeout(timer)
        pending.delete(id)
        reject(error)
      }
    })
  }

  async function pumpQueue() {
    if (processing) return
    processing = true
    try {
      while (active && queue.length) {
        const pcm = queue.shift()
        const sid = sessionId
        const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
        let language = config.sourceLanguage || 'auto'
        if (language === 'auto' && sessionLanguage) language = sessionLanguage
        let result
        try {
          result = await transcribeChunk(pcm, language)
        } catch (error) {
          if (active && sid === sessionId) log('whisper transcribe failed: ' + ((error && error.message) || error))
          continue
        }
        if (!active || sid !== sessionId) continue
        const text = cleanTranscript(result.text)
        if (isNoiseTranscript(text)) {
          if (text) log('skip noise transcript: ' + text.slice(0, 80))
          continue
        }
        if (language === 'auto' && !sessionLanguage && result.detectedLanguage) {
          sessionLanguage = result.language || result.detectedLanguage
        }
        if (text === lastSource) continue

        const detectedLanguage = result.language || (language === 'auto' ? '' : language)
        try {
          if (typeof sendToRenderer === 'function') {
            sendToRenderer('subtitle-original', { original: text, language: detectedLanguage, ts: Date.now() })
          }
        } catch (error) { /* ignore */ }

        let translation = text
        let translated = false
        let translateError = ''
        const startedAt = Date.now()
        if (isMostlyChinese(text) && (detectedLanguage === 'zh' || config.sourceLanguage === 'zh')) {
          translated = true
          previousPair = { source: text, translation: text }
        } else {
          try {
            translation = await translateWithQwen(text, config, previousPair, 15000)
            translated = true
            previousPair = { source: text, translation }
            log(`translate ok ${Date.now() - startedAt}ms model=${config.model} len=${text.length}`)
          } catch (error) {
            translateError = String((error && error.message) || error)
            translation = text
            log('translate failed: ' + translateError)
          }
        }
        if (!active || sid !== sessionId) continue
        lastSource = text
        try {
          if (typeof sendToRenderer === 'function') {
            sendToRenderer('subtitle-result', {
              original: text,
              translation,
              translated,
              error: translateError,
              language: detectedLanguage,
              ts: Date.now()
            })
          }
        } catch (error) { /* ignore */ }
      }
    } finally {
      processing = false
    }
  }

  function enqueueUtterance(pcm) {
    if (!active || !pcm || pcm.length < FRAME_SAMPLES) return
    queue.push(pcm)
    while (queue.length > MAX_QUEUE) queue.shift()
    pumpQueue().catch(error => log('pump error: ' + ((error && error.message) || error)))
  }

  function finishUtterance(state) {
    if (!state.speaking) return
    const speechFrames = state.frames
    const speechMs = state.speechMs
    const totalMs = state.totalMs
    state.speaking = false
    state.frames = []
    state.silenceMs = 0
    state.speechMs = 0
    state.totalMs = 0
    state.preRoll = []
    if (speechMs < MIN_SPEECH_MS || speechFrames.length < 2) return
    const pcm = concatFrames(speechFrames)
    log(`utterance ${Math.round(totalMs)}ms speech=${Math.round(speechMs)}ms samples=${pcm.length}`)
    enqueueUtterance(pcm)
  }

  function feedFrame(frame) {
    const rms = frameRms(frame)
    const threshold = Math.max(0.007, vad.noiseFloor * 2.5)
    const startThreshold = Math.max(0.012, threshold)
    const isSpeech = rms >= threshold
    if (!vad.speaking) {
      vad.noiseFloor = Math.min(0.02, vad.noiseFloor * 0.985 + rms * 0.015)
      vad.preRoll.push(frame)
      if (vad.preRoll.length > PRE_ROLL_FRAMES) vad.preRoll.shift()
      if (isSpeech && rms >= startThreshold) {
        vad.speaking = true
        vad.frames = vad.preRoll.slice()
        vad.preRoll = []
        vad.frames.push(frame)
        vad.silenceMs = 0
        vad.speechMs = FRAME_MS
        vad.totalMs = vad.frames.length * FRAME_MS
      }
      return
    }
    vad.frames.push(frame)
    vad.totalMs = vad.frames.length * FRAME_MS
    if (isSpeech) {
      vad.speechMs += FRAME_MS
      vad.silenceMs = 0
    } else {
      vad.silenceMs += FRAME_MS
    }
    const endBySilence = vad.silenceMs >= SILENCE_END_MS && vad.speechMs >= MIN_SPEECH_MS
    const endByLength = vad.totalMs >= MAX_UTTERANCE_MS && vad.speechMs >= MIN_SPEECH_MS
    if (endBySilence || endByLength) {
      finishUtterance(vad)
    } else if (vad.silenceMs >= 700 && vad.speechMs < MIN_SPEECH_MS) {
      // A click or short noise burst: drop it.
      vad.speaking = false
      vad.frames = []
      vad.preRoll = [frame]
      vad.silenceMs = 0
      vad.speechMs = 0
      vad.totalMs = 0
    }
  }

  function pushAudio(payload) {
    if (!active) return
    let int16 = null
    if (payload instanceof ArrayBuffer) {
      int16 = new Int16Array(payload)
    } else if (ArrayBuffer.isView(payload)) {
      int16 = new Int16Array(payload.buffer, payload.byteOffset, Math.floor(payload.byteLength / 2))
    } else if (payload && payload.type === 'Buffer' && Array.isArray(payload.data)) {
      int16 = Int16Array.from(payload.data)
    }
    if (!int16 || !int16.length) return

    const carry = vad.carry
    const merged = new Int16Array(carry.length + int16.length)
    merged.set(carry, 0)
    merged.set(int16, carry.length)
    let offset = 0
    while (offset + FRAME_SAMPLES <= merged.length) {
      const frame = merged.slice(offset, offset + FRAME_SAMPLES)
      feedFrame(frame)
      offset += FRAME_SAMPLES
    }
    vad.carry = offset < merged.length ? merged.slice(offset) : new Int16Array(0)
  }

  async function beginCapture() {
    if (process.platform !== 'win32') throw new Error('实时字幕目前只支持 Windows')
    await waitForReady(20000)
    resetSession()
    active = true
    sessionId += 1
    emitStatus()
    return status()
  }

  function endCapture() {
    if (!active) return status()
    active = false
    sessionId += 1
    resetSession()
    emitStatus()
    return status()
  }

  async function testTranslation(rawConfig) {
    const config = sanitizeSubtitleConfig(rawConfig || getConfig(), DEFAULT_SUBTITLE_CONFIG)
    const startedAt = Date.now()
    try {
      const translation = await translateWithQwen(
        'Hello everyone, welcome to the live broadcast.',
        config,
        null,
        15000
      )
      return { ok: true, ms: Date.now() - startedAt, translation, model: config.model }
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error), ms: Date.now() - startedAt }
    }
  }

  return {
    start,
    stop,
    getStatus: status,
    beginCapture,
    endCapture,
    pushAudio,
    resetSession,
    testTranslation
  }
}

module.exports = {
  createSubtitleEngine,
  sanitizeSubtitleConfig,
  DEFAULT_SUBTITLE_CONFIG
}