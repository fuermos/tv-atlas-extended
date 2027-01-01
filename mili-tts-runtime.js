'use strict'

// Two execution modes for mili-tts:
//  - builtin: spawn the bundled WASM runtime in a worker thread (offline, no
//    extra service required for every TV Atlas user)
//  - local: call a self-hosted OpenAI-compatible /v1/audio/speech service
// The renderer-facing switch only selects between these two; provider choice
// (Edge / System / mili) lives in subtitle settings alongside it.

const fs = require('fs')
const path = require('path')
const {
  normalizeMiliServerUrl,
  resolveMiliVoice,
  listMiliVoices,
  miliSpeedForRate,
  DEFAULT_MILI_VOICE
} = require('./mili-tts-shared')

const MAX_TEXT_CHARS = 2000
const MAX_LOCAL_AUDIO_BYTES = 8 * 1024 * 1024
const DEFAULT_LOCAL_TIMEOUT_MS = 20000
const DEFAULT_BUILTIN_TIMEOUT_MS = 30000

function resolveBuiltinPaths(options) {
  const opts = options || {}
  if (opts.assetsDir) {
    return {
      assetsDir: opts.assetsDir,
      workerPath: opts.workerPath || path.join(__dirname, 'mili-tts-worker.js')
    }
  }
  const packaged = opts.isPackaged === true && opts.resourcesPath
  if (packaged) {
    const unpackedRoot = path.join(opts.resourcesPath, 'app.asar.unpacked')
    return {
      assetsDir: path.join(unpackedRoot, 'mili-tts', 'assets'),
      workerPath: path.join(unpackedRoot, 'mili-tts-worker.js')
    }
  }
  return {
    assetsDir: path.join(opts.appDir || __dirname, 'mili-tts', 'assets'),
    workerPath: path.join(__dirname, 'mili-tts-worker.js')
  }
}

class MiliTtsRuntime {
  constructor(options) {
    const opts = options || {}
    const paths = resolveBuiltinPaths(opts)
    this.assetsDir = paths.assetsDir
    this.workerPath = paths.workerPath
    this.log = typeof opts.log === 'function' ? opts.log : () => {}
    this.worker = null
    this.pending = new Map()
    this.seq = 0
    this.disposed = false
  }

  ensureWorker() {
    if (this.disposed) throw new Error('mili-tts 运行时已关闭')
    if (this.worker) return this.worker
    if (!fs.existsSync(this.workerPath)) throw new Error('内置 mili-tts worker 文件缺失')
    if (!fs.existsSync(path.join(this.assetsDir, 'files.json'))) throw new Error('内置 mili-tts 资源缺失')
    const { Worker } = require('worker_threads')
    const worker = new Worker(this.workerPath, { workerData: { assetsDir: this.assetsDir } })
    worker.on('message', (message) => this.handleMessage(worker, message))
    worker.on('error', (error) => this.handleWorkerFailure(worker, error))
    worker.on('exit', (code) => {
      if (this.worker === worker) {
        this.worker = null
        this.rejectAll(new Error('内置 mili-tts 进程已退出（code ' + code + '）'))
      }
    })
    this.worker = worker
    return worker
  }

  handleMessage(worker, message) {
    if (this.worker !== worker || !message || typeof message !== 'object') return
    if (message.type === 'ready') {
      this.log('built-in mili-tts worker ready')
      return
    }
    if (message.type === 'init-error') {
      const error = new Error('内置 mili-tts 初始化失败：' + String(message.error || '未知错误'))
      this.log(error.message)
      this.restartWorker(worker, error)
      return
    }
    const id = message.id
    if (!this.pending.has(id)) return
    const entry = this.pending.get(id)
    this.pending.delete(id)
    clearTimeout(entry.timer)
    if (!message.ok) {
      entry.reject(new Error(String(message.error || '内置 mili-tts 合成失败')))
      return
    }
    const bytes = message.audio instanceof ArrayBuffer
      ? Buffer.from(message.audio)
      : Buffer.from(message.audio || [])
    if (!bytes.length) {
      entry.reject(new Error('内置 mili-tts 未返回音频'))
      return
    }
    entry.resolve({
      audio: bytes,
      mime: message.mime || 'audio/wav',
      voice: message.voice || entry.voice,
      durationMs: Number(message.durationMs) || 0,
      elapsedMs: Number(message.elapsedMs) || 0
    })
  }

  restartWorker(worker, error) {
    if (this.worker === worker) this.worker = null
    try { worker.terminate().catch(() => {}) } catch (err) { /* ignore */ }
    this.rejectAll(error)
  }

  handleWorkerFailure(worker, error) {
    const wrapped = new Error('内置 mili-tts 运行失败：' + String((error && error.message) || error))
    this.log(wrapped.message)
    this.restartWorker(worker, wrapped)
  }

  rejectAll(error) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    this.pending.clear()
  }

  synthesize(input) {
    const source = input && typeof input === 'object' ? input : {}
    const text = String(source.text || '').trim().slice(0, MAX_TEXT_CHARS)
    if (!text) return Promise.reject(new Error('TTS 文本为空'))
    const voice = resolveMiliVoice(source.voice)
    const speed = Number.isFinite(Number(source.speed))
      ? Math.max(0.5, Math.min(1.5, Number(source.speed)))
      : miliSpeedForRate(source.rate)
    const timeoutMs = Number(source.timeoutMs) > 0 ? Math.max(1000, Number(source.timeoutMs)) : DEFAULT_BUILTIN_TIMEOUT_MS
    return new Promise((resolve, reject) => {
      let worker
      try {
        worker = this.ensureWorker()
      } catch (error) {
        reject(error)
        return
      }
      const id = ++this.seq
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return
        const entry = this.pending.get(id)
        this.pending.delete(id)
        const timeoutError = new Error('内置 mili-tts 合成超时')
        try { worker.terminate().catch(() => {}) } catch (error) { /* ignore */ }
        if (this.worker === worker) this.worker = null
        entry.reject(timeoutError)
        this.rejectAll(timeoutError)
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, voice })
      try {
        worker.postMessage({ type: 'synthesize', id, text, voice, speed })
      } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(error)
      }
    })
  }

  dispose() {
    this.disposed = true
    const worker = this.worker
    this.worker = null
    this.rejectAll(new Error('mili-tts 运行时已关闭'))
    if (worker) {
      try { worker.terminate().catch(() => {}) } catch (error) { /* ignore */ }
    }
  }
}

function localSpeechEndpoint(serverUrl) {
  const base = normalizeMiliServerUrl(serverUrl)
  if (!base) throw new Error('请先填写有效的本地 mili-tts 服务地址（http:// 或 https://）')
  if (/\/v1\/audio\/speech$/i.test(base)) return base
  if (/\/v1$/i.test(base)) return base + '/audio/speech'
  return base + '/v1/audio/speech'
}

function wavDurationMs(buffer) {
  if (!buffer || buffer.length < 44) return 0
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return 0
  let offset = 12
  let byteRate = 0
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const dataStart = offset + 8
    if (id === 'fmt ' && size >= 16 && dataStart + 16 <= buffer.length) {
      byteRate = buffer.readUInt32LE(dataStart + 8)
    } else if (id === 'data' && byteRate > 0) {
      const available = Math.min(size, Math.max(0, buffer.length - dataStart))
      return Math.round((available / byteRate) * 1000)
    }
    offset = dataStart + size + (size % 2)
  }
  return 0
}

function extractErrorMessage(text) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim()
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw)
    const msg = parsed && (parsed.error && (parsed.error.message || parsed.error) || parsed.message || parsed.detail)
    if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 200)
  } catch (error) { /* not JSON */ }
  return raw.slice(0, 200)
}

async function synthesizeMiliLocal(input) {
  const source = input && typeof input === 'object' ? input : {}
  const text = String(source.text || '').trim().slice(0, MAX_TEXT_CHARS)
  if (!text) throw new Error('TTS 文本为空')
  const endpoint = localSpeechEndpoint(source.serverUrl || source.miliServerUrl)
  const voice = resolveMiliVoice(source.voice)
  const speed = Number.isFinite(Number(source.speed))
    ? Math.max(0.5, Math.min(1.5, Number(source.speed)))
    : miliSpeedForRate(source.rate)
  const apiKey = String(source.apiKey || source.miliApiKey || '').trim().slice(0, 400)
  const timeoutMs = Number(source.timeoutMs) > 0 ? Math.max(1000, Number(source.timeoutMs)) : DEFAULT_LOCAL_TIMEOUT_MS
  const startedAt = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onOuterAbort = () => controller.abort()
  if (source.signal) {
    if (source.signal.aborted) controller.abort()
    else source.signal.addEventListener('abort', onOuterAbort, { once: true })
  }
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'audio/wav, audio/mpeg, audio/*'
  }
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: 'mili-tts',
        input: text,
        voice,
        speed,
        response_format: 'wav'
      }),
      signal: controller.signal
    })
    const contentType = String(response.headers.get('content-type') || '').toLowerCase()
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      const detail = extractErrorMessage(body)
      throw new Error('本地 mili-tts 服务返回 HTTP ' + response.status + (detail ? '：' + detail : ''))
    }
    if (contentType.includes('application/json')) {
      const body = await response.text().catch(() => '')
      throw new Error('本地 mili-tts 服务返回的不是音频' + (body ? '：' + extractErrorMessage(body) : ''))
    }
    const arrayBuffer = await response.arrayBuffer()
    if (!arrayBuffer || !arrayBuffer.byteLength) throw new Error('本地 mili-tts 服务未返回音频')
    if (arrayBuffer.byteLength > MAX_LOCAL_AUDIO_BYTES) throw new Error('本地 mili-tts 音频超过 8MB 上限')
    const buffer = Buffer.from(arrayBuffer)
    const mime = contentType.includes('mpeg') || contentType.includes('mp3')
      ? 'audio/mpeg'
      : (contentType.includes('wav') || contentType.includes('wave') ? 'audio/wav' : (contentType.split(';')[0].trim() || 'audio/wav'))
    const durationMs = mime === 'audio/wav' ? wavDurationMs(buffer) : 0
    return {
      audio: buffer,
      mime,
      voice,
      durationMs,
      elapsedMs: Date.now() - startedAt
    }
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(source.signal && source.signal.aborted ? 'TTS 已取消' : '本地 mili-tts 服务请求超时')
    }
    throw error
  } finally {
    clearTimeout(timer)
    if (source.signal) source.signal.removeEventListener('abort', onOuterAbort)
  }
}

module.exports = {
  MiliTtsRuntime,
  synthesizeMiliLocal,
  localSpeechEndpoint,
  wavDurationMs,
  listMiliVoices,
  DEFAULT_MILI_VOICE
}
