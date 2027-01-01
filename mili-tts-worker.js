'use strict'

// Built-in mili-tts v0.3.1 runtime (official prebuilt WASM + three refined
// GGUF/FiLM voices). Runs in a worker thread so CPU-bound synthesis never blocks
// the Electron main process. Loads assets from the bundled mili-tts/assets dir.

const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const { parentPort, workerData, isMainThread } = require('worker_threads')
const { resolveMiliVoice, miliSpeedForRate } = require('./mili-tts-shared')

const MAX_TEXT_CHARS = 2000
const MAX_AUDIO_SAMPLES = 24000 * 180

function readManifest(assetsDir) {
  const manifestPath = path.join(assetsDir, 'files.json')
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''))
}

function encodeWav(samples, sampleRate) {
  const data = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i += 1) {
    const x = Math.max(-1, Math.min(1, samples[i]))
    data.writeInt16LE(Math.round(x < 0 ? x * 32768 : x * 32767), i * 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

function concatSamples(chunks, gapSamples) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0) + gapSamples * Math.max(0, chunks.length - 1)
  const out = new Float32Array(total)
  let offset = 0
  chunks.forEach((chunk, index) => {
    out.set(chunk, offset)
    offset += chunk.length
    if (index < chunks.length - 1) offset += gapSamples
  })
  return out
}

async function createEngine(assetsDir) {
  if (!assetsDir) throw new Error('mili-tts 资源目录未配置')
  const manifest = readManifest(assetsDir)
  const variant = manifest.simd
  if (!variant || !variant.wasm || !variant.glue) throw new Error('mili-tts 资源清单缺少 SIMD 运行时')
  const gluePath = path.join(assetsDir, String(variant.glue).replace(/\//g, path.sep))
  const mod = await import(pathToFileURL(gluePath).href)
  const wasmBytes = fs.readFileSync(path.join(assetsDir, String(variant.wasm.name).replace(/\//g, path.sep)))
  await mod.default({ module_or_path: wasmBytes })
  const mili = new mod.Mili()
  mili.load_yomi(fs.readFileSync(path.join(assetsDir, String(manifest.yomi.name).replace(/\//g, path.sep))))

  const copyIntoWasm = (bytes) => {
    const at = mod.reserve(bytes.length)
    new Uint8Array(mod.wasm_memory().buffer, at, bytes.length).set(bytes)
  }
  copyIntoWasm(fs.readFileSync(path.join(assetsDir, String(manifest.trunk.name).replace(/\//g, path.sep))))
  mili.load_trunk()

  const sampleRate = mili.sample_rate()
  const adapterHandles = new Map()
  const voiceFiles = new Map((manifest.voices || []).map((item) => [String(item.voice || '').toLowerCase(), item.file && item.file.name]))

  const ensureAdapter = (voice) => {
    if (adapterHandles.has(voice)) return adapterHandles.get(voice)
    const rel = voiceFiles.get(voice)
    if (!rel) throw new Error('内置 mili-tts 找不到音色：' + voice)
    const bytes = fs.readFileSync(path.join(assetsDir, String(rel).replace(/\//g, path.sep)))
    copyIntoWasm(bytes)
    const handle = mili.load_adapter()
    // Warm the adapter once so the first real request only pays synthesis time.
    try {
      const warm = mili.speak(['<bos>', 'a', '<eos>'], new Uint8Array([0, 1, 0]), handle, 0.98, 0, 0)
      warm.free()
    } catch (error) { /* ignore warm-up failures; real request will report */ }
    adapterHandles.set(voice, handle)
    return handle
  }

  const synthesize = (input) => {
    const source = input && typeof input === 'object' ? input : {}
    const text = String(source.text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').trim().slice(0, MAX_TEXT_CHARS)
    if (!text) throw new Error('TTS 文本为空')
    const voice = resolveMiliVoice(source.voice)
    const requestedSpeed = Number(source.speed)
    const speed = Number.isFinite(requestedSpeed)
      ? Math.max(0.5, Math.min(1.5, requestedSpeed))
      : miliSpeedForRate(source.rate)
    const startedAt = Date.now()
    const handle = ensureAdapter(voice)
    const sentences = JSON.parse(mili.read(text))
    if (!Array.isArray(sentences) || !sentences.length) throw new Error('mili-tts 无法解析文本')
    const chunks = []
    for (const sentence of sentences) {
      if (!sentence || !Array.isArray(sentence.symbols) || !sentence.symbols.length) continue
      const tones = Array.isArray(sentence.tones) ? Uint8Array.from(sentence.tones) : new Uint8Array(sentence.symbols.length)
      const speech = mili.speak(sentence.symbols, tones, handle, speed, 0, 0)
      try {
        const audio = speech.audio()
        if (audio && audio.length) chunks.push(audio)
      } finally {
        speech.free()
      }
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
      if (total > MAX_AUDIO_SAMPLES) throw new Error('mili-tts 生成音频超过 180 秒上限')
    }
    if (!chunks.length) throw new Error('mili-tts 未生成音频')
    const gapSamples = Math.round(sampleRate * 0.12)
    const samples = concatSamples(chunks, gapSamples)
    const wav = encodeWav(samples, sampleRate)
    return {
      audio: wav,
      mime: 'audio/wav',
      voice,
      sampleRate,
      durationMs: Math.round((samples.length / sampleRate) * 1000),
      elapsedMs: Date.now() - startedAt
    }
  }

  return { synthesize, sampleRate, voices: Array.from(voiceFiles.keys()) }
}

if (!isMainThread && parentPort) {
  const assetsDir = workerData && workerData.assetsDir
  const pending = []
  const enginePromise = createEngine(assetsDir).then((engine) => {
    parentPort.postMessage({ type: 'ready' })
    for (const item of pending.splice(0)) handleMessage(item, engine)
    return engine
  }).catch((error) => {
    parentPort.postMessage({ type: 'init-error', error: String((error && error.message) || error) })
    return null
  })

  function handleMessage(message, engine) {
    if (!message || message.type !== 'synthesize') return
    const id = message.id
    try {
      if (!engine) throw new Error('mili-tts 运行时未就绪')
      const result = engine.synthesize(message)
      const audio = result.audio
      const copy = audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength)
      parentPort.postMessage({
        id,
        ok: true,
        audio: copy,
        mime: result.mime,
        voice: result.voice,
        sampleRate: result.sampleRate,
        durationMs: result.durationMs,
        elapsedMs: result.elapsedMs
      }, [copy])
    } catch (error) {
      parentPort.postMessage({ id, ok: false, error: String((error && error.message) || error) })
    }
  }

  parentPort.on('message', (message) => {
    if (!message || message.type !== 'synthesize') return
    pending.push(message)
    enginePromise.then((engine) => {
      const index = pending.indexOf(message)
      if (index >= 0) {
        pending.splice(index, 1)
        handleMessage(message, engine)
      }
    })
  })
}

module.exports = { createEngine, encodeWav }
