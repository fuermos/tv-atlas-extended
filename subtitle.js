// TV Atlas — live Chinese subtitles engine (Windows desktop).
// 1.2.0 pipeline:
//   renderer captures system audio (loopback) -> 16 kHz PCM frames ->
//   main-thread energy VAD -> SenseVoice (sherpa-onnx worker, partial/final
//   decodes + LocalAgreement stable prefix) -> OpenAI-compatible streaming
//   translation -> rolling bilingual captions.
// Whisper stays bundled as the accurate multilingual fallback engine.
'use strict'

const path = require('path')
const fs = require('fs')
const { fork } = require('child_process')
const {
  DEFAULT_MEMORY_LIMIT,
  createTranslationCache,
  createTranslationCacheManager
} = require('./translation-cache-store.js')
const { createTranslationDictionary } = require('./translation-dictionary.js')
const { createSmartTurnDetector } = require('./smart-turn.js')
const { redactText, redactUrl } = require('./renderer/url-safety.js')
const {
  normalizeTtsProvider,
  normalizeMiliMode,
  normalizeMiliServerUrl,
  resolveMiliVoice,
  DEFAULT_MILI_SERVER_URL
} = require('./mili-tts-shared')

const SAMPLE_RATE = 16000
const FRAME_MS = 32
const FRAME_SAMPLES = Math.round(SAMPLE_RATE * FRAME_MS / 1000) // 512
const MAX_QUEUE = 3
const WHISPER_MODEL_ID = 'onnx-community/whisper-base'
const SENSE_MODEL_ID = 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17'
const SENSE_LANGUAGES = new Set(['auto', 'zh', 'en', 'ja', 'ko', 'yue'])
const TAIL_OVERLAP_FRAMES = 5 // ~160 ms overlap when a long utterance is cut by length
const MUSIC_LABEL = '音乐'
const PARTIAL_SUPERSEDE_MIN_AGE_MS = 120
const EARLY_FINALIZE_MIN_SILENCE_MS = 256
const CLAUSE_PREVIEW_FALLBACK_TOKENS = 12
const CLAUSE_PREVIEW_FALLBACK_CJK = 24
const TRANSLATION_CACHE_LIMIT = DEFAULT_MEMORY_LIMIT
const TRANSLATION_TARGET_LANG = 'zh-Hans'
// 1.7.0: configurable translation target language (default Simplified Chinese).
const TARGET_LANGUAGES = Object.freeze({
  'zh-Hans': { label: '简体中文', english: 'Simplified Chinese', voice: 'zh-CN-XiaoxiaoNeural' },
  'zh-Hant': { label: '繁體中文', english: 'Traditional Chinese', voice: 'zh-TW-HsiaoChenNeural' },
  en: { label: 'English', english: 'English', voice: 'en-US-AriaNeural' },
  ja: { label: '日本語', english: 'Japanese', voice: 'ja-JP-NanamiNeural' },
  ko: { label: '한국어', english: 'Korean', voice: 'ko-KR-SunHiNeural' },
  es: { label: 'Español', english: 'Spanish', voice: 'es-ES-ElviraNeural' },
  fr: { label: 'Français', english: 'French', voice: 'fr-FR-DeniseNeural' },
  de: { label: 'Deutsch', english: 'German', voice: 'de-DE-KatjaNeural' },
  ru: { label: 'Русский', english: 'Russian', voice: 'ru-RU-SvetlanaNeural' },
  pt: { label: 'Português', english: 'Portuguese', voice: 'pt-BR-FranciscaNeural' }
})
const TARGET_LANGUAGE_IDS = Object.keys(TARGET_LANGUAGES)
// 1.2.8: very short fragments ("The.", "は。") are kept in memory only so they
// cannot flood the persistent cache with one-off ASR artefacts.
const MIN_PERSIST_CACHE_CHARS = 4
// Wait at most this long for the optional Smart Turn model before falling back
// to text hints + timers (keeps pause handling below the 600ms soft timeout).
const SMART_TURN_TIMEOUT_MS = 220
// Bump when the translation system prompt / output contract changes so old
// cached translations do not silently override the new prompt's results.
// 1.2.10: p2 = Hy-MT3 official single-turn instruction + official sampling.
const TRANSLATION_PROMPT_VERSION = 2
const MAX_EXTERNAL_ASR_RESPONSE_BYTES = 1024 * 1024
const ASR_REQUEST_TIMEOUT_MS = 30000
const ASR_READY_TIMEOUT_MS = 20000
const ASR_MAX_WORKER_RESTARTS = 3
const BUILTIN_ASR_SELFTEST_SAMPLE_RATE = 16000
const BUILTIN_ASR_SELFTEST_SAMPLES = 12800 // 0.8 s quiet tone
const BUILTIN_ASR_SELFTEST_TIMEOUT_MS = 60000

function externalAsrEndpoint(rawUrl) {
  const base = String(rawUrl || '').trim().replace(/\/+$/, '')
  if (!base) return ''
  if (/\/audio\/transcriptions$/i.test(base)) return base
  if (/\/v1$/i.test(base)) return base + '/audio/transcriptions'
  return base + '/v1/audio/transcriptions'
}

function makeAsrError(message, kind, extra) {
  const error = new Error(message)
  error.asrKind = kind || 'unknown'
  if (extra && typeof extra === 'object') Object.assign(error, extra)
  return error
}

function validateExternalAsrEndpoint(rawUrl) {
  const raw = String(rawUrl || '').trim()
  if (!raw) return { ok: false, endpoint: '', error: '外置 ASR 地址未配置', errorKind: 'config' }
  if (raw.length > 500 || /[\s\u0000-\u001f\u007f\\]/.test(raw)) {
    return { ok: false, endpoint: '', error: '外置 ASR 地址格式无效', errorKind: 'config' }
  }
  let parsed
  try { parsed = new URL(raw) } catch (error) {
    return { ok: false, endpoint: '', error: '外置 ASR 地址格式无效', errorKind: 'config' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, endpoint: '', error: '外置 ASR 仅支持 http/https 地址', errorKind: 'config' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, endpoint: '', error: '外置 ASR 地址不能包含用户名或密码，请改用 API Key 输入框', errorKind: 'config' }
  }
  return { ok: true, endpoint: externalAsrEndpoint(raw), error: '', errorKind: '' }
}

function makeBuiltinSelfTestTone(samples) {
  const count = Math.max(1, Number(samples) || BUILTIN_ASR_SELFTEST_SAMPLES)
  const pcm = new Int16Array(count)
  for (let i = 0; i < count; i++) {
    pcm[i] = Math.round(Math.sin(2 * Math.PI * 440 * i / BUILTIN_ASR_SELFTEST_SAMPLE_RATE) * 1200)
  }
  return pcm
}

function inspectModelFileList(files) {
  let present = 0
  let bytes = 0
  const missing = []
  for (const item of files || []) {
    const label = String((item && item.name) || '')
    const file = String((item && item.path) || '')
    let ok = false
    let size = 0
    try {
      const stat = fs.statSync(file)
      ok = stat.isFile() && stat.size >= Number(item.minBytes || 1)
      size = stat.size
    } catch (error) { ok = false }
    if (ok) {
      present += 1
      bytes += size
    } else {
      missing.push(label)
    }
  }
  const total = Array.isArray(files) ? files.length : 0
  return { ok: total > 0 && present === total, present, total, bytes, missing }
}

function classifyBuiltinProbeError(message) {
  const detail = String(message || '未知错误')
  if (/timeout|timed out|超时|超过.*秒|未完成/i.test(detail)) return { kind: 'timeout', hint: '可关闭其他占用 CPU / 内存的程序后重试' }
  if (/ENOENT|not found|不存在|missing/i.test(detail)) return { kind: 'model_missing', hint: '模型文件缺失或不完整，请重新安装或重新运行模型下载脚本' }
  if (/memory|out of memory|bad_alloc|allocate/i.test(detail)) return { kind: 'memory', hint: '可用内存不足，请关闭其他应用后重试' }
  if (/onnx|sherpa|backend|provider|CUDA|DML|Vulkan/i.test(detail)) return { kind: 'runtime', hint: '本地推理运行时加载失败，请查看 subtitle.log 或重新安装应用' }
  return { kind: 'worker', hint: '识别 worker 运行失败，可查看 subtitle.log 获取详细日志' }
}

function classifyAsrHttpStatus(status) {
  if (status === 401 || status === 403) return { kind: 'auth', hint: '请检查 API Key 是否正确，或服务端是否允许当前来源' }
  if (status === 404 || status === 405) return { kind: 'endpoint', hint: '请确认地址指向 /v1/audio/transcriptions 且服务为 OpenAI 兼容接口' }
  if (status === 413) return { kind: 'payload', hint: '服务端拒绝了测试音频大小，请检查上传大小限制' }
  if (status === 429) return { kind: 'rate_limit', hint: '请求过于频繁或配额不足，请稍后重试' }
  if (status >= 500) return { kind: 'server', hint: '外置 ASR 服务异常，请检查服务日志以及模型是否加载完成' }
  return { kind: 'http', hint: '接口返回了非 2xx 状态码' }
}

function networkErrorDetail(error) {
  const cause = error && error.cause && typeof error.cause === 'object' ? error.cause : null
  const code = String((cause && cause.code) || (error && error.code) || '').toUpperCase()
  if (code === 'ECONNREFUSED') return { message: '连接被拒绝，请确认服务已启动且端口可访问', hint: '检查外置 ASR 地址、端口及防火墙' }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return { message: '域名解析失败，请检查地址拼写和网络', hint: '确认主机名可被当前设备解析' }
  if (code === 'ETIMEDOUT' || code === 'ECONNRESET') return { message: '连接中断或被重置，请检查网络与服务状态', hint: '确认服务稳定运行且未被代理/防火墙拦截' }
  if (/CERT|TLS|SSL/i.test(code) || /certificate|ssl|tls/i.test(String((cause && cause.message) || ''))) {
    return { message: 'TLS 证书校验失败', hint: '请检查 HTTPS 证书或改用可信地址' }
  }
  const detail = String((cause && cause.message) || (error && error.message) || error || '未知错误')
  return { message: `网络连接失败：${detail}`, hint: '检查地址、端口、网络连通性与代理设置' }
}

const REALTIME_VAD = {
  preRollFrames: 4,
  // 1.2.5 A/B: cutting continuous speech at 2.8s shortened final latency but
  // split long Japanese sentences mid-clause and lost context in translation.
  // 1.2.8: 3.4s is now a soft cap. Only a clearly unfinished sentence (e.g.
  // ends with a continuation particle) may extend up to 5.2s; ambiguous text
  // still ends at 3.4s to protect final latency (early drafts cover the gap).
  maxUtteranceMs: 3400,
  maxUtteranceExtendMs: 5200,
  silenceEndMs: 280,
  // Pause endpointing by sentence completeness: complete sentences end at
  // 280ms; ambiguous text waits for the Smart Turn signal/600ms; explicit
  // continuation endings wait up to 900ms and naturally merge next speech.
  ambiguousSilenceEndMs: 600,
  incompleteSilenceEndMs: 900,
  minSpeechMs: 180,
  minPartialMs: 420,
  partialIntervalMs: 280
}
const ACCURATE_VAD = {
  preRollFrames: 7,
  maxUtteranceMs: 5200,
  silenceEndMs: 600,
  minSpeechMs: 260
}

const SUBTITLE_CONFIG_VERSION = 3
const LEGACY_DEFAULT_MODELS = new Set(['hy-mt2-1.8b', 'qwen3-4b-instruct-2507'])

const DEFAULT_SUBTITLE_CONFIG = {
  // 1.2.10: Hy-MT3 via a shared LAN LM Studio endpoint. Users without a GPU
  // can point this at any OpenAI-compatible server; loopback old defaults are
  // migrated below so existing installs stop calling 127.0.0.1.
  baseUrl: 'http://192.168.0.3:1234/v1',
  apiKey: '',
  model: 'hy-mt3-1.8b',
  // 1.16.0: optional backup OpenAI-compatible translation endpoint. Used in
  // order after the primary fails (network / timeout / HTTP error / empty
  // translation); an empty fallbackBaseUrl disables failover.
  fallbackBaseUrl: '',
  fallbackModel: '',
  fallbackApiKey: '',
  defaultsVersion: SUBTITLE_CONFIG_VERSION,
  sourceLanguage: 'auto',
  showOriginal: true,
  engine: 'auto',
  externalAsrUrl: '',
  externalAsrModel: 'Qwen3-ASR-0.6B',
  externalAsrApiKey: '',
  cacheBackend: 'sqlite',
  redisUrl: '',
  previewMode: 'early',
  dictionaryEnabled: true,
  translateEnabled: false,
  overlayEnabled: false,
  displayMode: 'inline',
  overlayFontSize: 24,
  overlayOpacity: 0.85,
  inlineFontSize: 15,
  subtitleBackgroundOpacity: 0,
  subtitleOutline: 0,
  subtitleMaxLines: 2,
  // Linux/macOS packages ship without local ASR models. Opt-in to the
  // experimental system-audio loopback capture path and use external ASR.
  crossPlatformCapture: false,
  targetLanguage: 'zh-Hans',
  ttsEnabled: false,
  ttsProvider: 'edge',
  ttsMiliMode: 'builtin',
  ttsMiliServerUrl: DEFAULT_MILI_SERVER_URL,
  ttsMiliApiKey: '',
  ttsVoice: '',
  ttsRate: 0,
  ttsVolume: 80
}

const ENGINE_LABELS = {
  sensevoice: 'SenseVoice int8 · 实时低延迟',
  whisper: 'Whisper base · 多语言',
  external: '外置 ASR · OpenAI 兼容'
}

function isLegacyLoopbackLmStudioUrl(value) {
  try {
    const parsed = new URL(String(value || ''))
    const host = parsed.hostname.toLowerCase()
    if (!(host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]')) return false
    if (String(parsed.port || '') !== '1234') return false
    return /^\/v1\/?$/i.test(parsed.pathname || '')
  } catch (error) {
    return false
  }
}

function migrateLegacySubtitleDefaults(input) {
  const source = input && typeof input === 'object' ? input : {}
  const versionRaw = Number(source.defaultsVersion)
  const version = Number.isFinite(versionRaw) ? versionRaw : 0
  const next = Object.assign({}, source)
  if (version < 2) {
    const model = typeof next.model === 'string' ? next.model.trim().toLowerCase() : ''
    if (LEGACY_DEFAULT_MODELS.has(model)) next.model = DEFAULT_SUBTITLE_CONFIG.model
  }
  // 1.3.1: translation now defaults off (matching subtitles). Version 3 resets
  // previously persisted 1.3.0 defaults once; after that an explicit user choice
  // is preserved because defaultsVersion is already 3.
  if (version < 3) next.translateEnabled = false
  next.defaultsVersion = SUBTITLE_CONFIG_VERSION
  return next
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
  if (isLegacyLoopbackLmStudioUrl(baseUrl)) baseUrl = DEFAULT_SUBTITLE_CONFIG.baseUrl

  const apiKey = source.apiKey !== undefined
    ? String(source.apiKey || '').trim().slice(0, 400)
    : fallback.apiKey
  const model = typeof source.model === 'string' && source.model.trim()
    ? source.model.trim().slice(0, 160)
    : fallback.model
  let fallbackBaseUrl = source.fallbackBaseUrl !== undefined
    ? String(source.fallbackBaseUrl || '').trim().slice(0, 500)
    : String(fallback.fallbackBaseUrl || '').trim().slice(0, 500)
  if (fallbackBaseUrl) {
    try {
      const parsed = new URL(fallbackBaseUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') fallbackBaseUrl = ''
    } catch (error) {
      fallbackBaseUrl = ''
    }
  }
  fallbackBaseUrl = fallbackBaseUrl.replace(/\/+$/, '')
  const fallbackModel = source.fallbackModel !== undefined
    ? String(source.fallbackModel || '').trim().slice(0, 160)
    : String(fallback.fallbackModel || '').trim().slice(0, 160)
  const fallbackApiKey = source.fallbackApiKey !== undefined
    ? String(source.fallbackApiKey || '').trim().slice(0, 400)
    : String(fallback.fallbackApiKey || '').trim().slice(0, 400)
  const versionRaw = Number(source.defaultsVersion !== undefined ? source.defaultsVersion : fallback.defaultsVersion)
  const defaultsVersion = Number.isFinite(versionRaw) && versionRaw >= 1
    ? Math.round(versionRaw)
    : SUBTITLE_CONFIG_VERSION
  const language = typeof source.sourceLanguage === 'string' ? source.sourceLanguage.trim().toLowerCase() : ''
  const sourceLanguage = language === 'auto' || /^[a-z]{2,3}$/.test(language)
    ? language
    : fallback.sourceLanguage
  const showOriginal = source.showOriginal !== undefined
    ? source.showOriginal !== false
    : fallback.showOriginal !== false
  const requestedEngine = typeof source.engine === 'string' ? source.engine.trim().toLowerCase() : ''
  const engine = requestedEngine === 'auto' || requestedEngine === 'realtime' || requestedEngine === 'accurate' || requestedEngine === 'external'
    ? requestedEngine
    : (fallback.engine === 'realtime' || fallback.engine === 'accurate' || fallback.engine === 'external' ? fallback.engine : 'auto')
  let externalAsrUrl = source.externalAsrUrl !== undefined
    ? String(source.externalAsrUrl || '').trim().slice(0, 500)
    : String(fallback.externalAsrUrl || '').trim().slice(0, 500)
  if (externalAsrUrl) {
    try {
      const parsed = new URL(externalAsrUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') externalAsrUrl = ''
    } catch (error) {
      externalAsrUrl = ''
    }
  }
  externalAsrUrl = externalAsrUrl.replace(/\/+$/, '')
  const externalAsrModel = typeof source.externalAsrModel === 'string'
    ? source.externalAsrModel.trim().slice(0, 160)
    : String(fallback.externalAsrModel || 'Qwen3-ASR-0.6B').slice(0, 160)
  const externalAsrApiKey = source.externalAsrApiKey !== undefined
    ? String(source.externalAsrApiKey || '').trim().slice(0, 400)
    : String(fallback.externalAsrApiKey || '').trim().slice(0, 400)
  const requestedCache = typeof source.cacheBackend === 'string' ? source.cacheBackend.trim().toLowerCase() : ''
  const cacheBackend = requestedCache === 'sqlite' || requestedCache === 'memory' || requestedCache === 'redis'
    ? requestedCache
    : (fallback.cacheBackend === 'memory' || fallback.cacheBackend === 'redis' ? fallback.cacheBackend : 'sqlite')
  let redisUrl = source.redisUrl !== undefined
    ? String(source.redisUrl || '').trim().slice(0, 500)
    : String(fallback.redisUrl || '').trim().slice(0, 500)
  if (redisUrl) {
    try {
      const parsed = new URL(redisUrl)
      if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') redisUrl = ''
    } catch (error) {
      redisUrl = ''
    }
  }
  const requestedPreview = typeof source.previewMode === 'string' ? source.previewMode.trim().toLowerCase() : ''
  const previewMode = requestedPreview === 'early' || requestedPreview === 'clause'
    ? requestedPreview
    : (fallback.previewMode === 'clause' ? 'clause' : 'early')
  // 1.2.6: bundled phrase pack + optional user glossary. Enabled by default;
  // legacy state.json without the field stays enabled.
  const dictionaryEnabled = source.dictionaryEnabled !== undefined
    ? source.dictionaryEnabled !== false
    : fallback.dictionaryEnabled !== false
  // 1.3.0: independent translation switch. When off, recognition keeps running
  // and only original captions are shown; no translation/cache/dictionary work.
  const translateEnabled = source.translateEnabled !== undefined
    ? source.translateEnabled === true
    : fallback.translateEnabled === true
  const requestedDisplayMode = source.displayMode !== undefined
    ? String(source.displayMode || '').trim().toLowerCase()
    : (source.overlayEnabled !== undefined
      ? (source.overlayEnabled === true ? 'overlay' : 'inline')
      : (fallback.displayMode !== undefined
        ? String(fallback.displayMode || '').trim().toLowerCase()
        : (fallback.overlayEnabled === true ? 'overlay' : 'inline')))
  const displayMode = requestedDisplayMode === 'overlay' ? 'overlay' : 'inline'
  const overlayEnabled = displayMode === 'overlay'
  const fontSizeRaw = Number(source.overlayFontSize !== undefined ? source.overlayFontSize : fallback.overlayFontSize)
  const overlayFontSize = Number.isFinite(fontSizeRaw)
    ? Math.max(14, Math.min(48, Math.round(fontSizeRaw)))
    : 24
  const opacityRaw = Number(source.overlayOpacity !== undefined ? source.overlayOpacity : fallback.overlayOpacity)
  const overlayOpacity = Number.isFinite(opacityRaw)
    ? Math.max(0.2, Math.min(1, opacityRaw))
    : 0.85
  const inlineFontSizeRaw = Number(source.inlineFontSize !== undefined ? source.inlineFontSize : fallback.inlineFontSize)
  const inlineFontSize = Number.isFinite(inlineFontSizeRaw)
    ? Math.max(12, Math.min(32, Math.round(inlineFontSizeRaw)))
    : 15
  const backgroundOpacityRaw = Number(source.subtitleBackgroundOpacity !== undefined ? source.subtitleBackgroundOpacity : fallback.subtitleBackgroundOpacity)
  const subtitleBackgroundOpacity = Number.isFinite(backgroundOpacityRaw)
    ? Math.max(0, Math.min(0.9, Math.round(backgroundOpacityRaw * 100) / 100))
    : 0
  const outlineRaw = Number(source.subtitleOutline !== undefined ? source.subtitleOutline : fallback.subtitleOutline)
  const subtitleOutline = Number.isFinite(outlineRaw)
    ? Math.max(0, Math.min(4, Math.round(outlineRaw * 2) / 2))
    : 0
  const maxLinesRaw = Number(source.subtitleMaxLines !== undefined ? source.subtitleMaxLines : fallback.subtitleMaxLines)
  const subtitleMaxLines = Number.isFinite(maxLinesRaw)
    ? Math.max(1, Math.min(3, Math.round(maxLinesRaw)))
    : 2
  const crossPlatformCapture = source.crossPlatformCapture !== undefined
    ? source.crossPlatformCapture === true
    : fallback.crossPlatformCapture === true
  const requestedTarget = typeof source.targetLanguage === 'string' ? source.targetLanguage.trim() : ''
  const fallbackTarget = fallback.targetLanguage && TARGET_LANGUAGES[fallback.targetLanguage] ? fallback.targetLanguage : 'zh-Hans'
  const targetLanguage = TARGET_LANGUAGES[requestedTarget] ? requestedTarget : fallbackTarget
  // 1.7.1→1.15.0: TTS preference is saved independently from runtime gating;
  // playback still requires subtitles + translation active (gated in renderer).
  const ttsEnabled = source.ttsEnabled !== undefined
    ? source.ttsEnabled === true
    : fallback.ttsEnabled === true
  const requestedProvider = source.ttsProvider !== undefined
    ? String(source.ttsProvider || '').trim().toLowerCase()
    : String(fallback.ttsProvider || '').trim().toLowerCase()
  const ttsProvider = normalizeTtsProvider(requestedProvider)
  const ttsMiliMode = normalizeMiliMode(source.ttsMiliMode !== undefined ? source.ttsMiliMode : fallback.ttsMiliMode)
  const ttsMiliServerUrl = source.ttsMiliServerUrl !== undefined
    ? normalizeMiliServerUrl(source.ttsMiliServerUrl)
    : (normalizeMiliServerUrl(fallback.ttsMiliServerUrl) || DEFAULT_MILI_SERVER_URL)
  const ttsMiliApiKey = source.ttsMiliApiKey !== undefined
    ? String(source.ttsMiliApiKey || '').trim().slice(0, 400)
    : String(fallback.ttsMiliApiKey || '').trim().slice(0, 400)
  const rawTtsVoice = source.ttsVoice !== undefined
    ? String(source.ttsVoice || '').trim().slice(0, 80)
    : String(fallback.ttsVoice || '').trim().slice(0, 80)
  const ttsVoice = ttsProvider === 'mili' ? resolveMiliVoice(rawTtsVoice) : rawTtsVoice
  const ttsRateRaw = Number(source.ttsRate !== undefined ? source.ttsRate : fallback.ttsRate)
  const ttsRate = Number.isFinite(ttsRateRaw) ? Math.max(-50, Math.min(50, Math.round(ttsRateRaw))) : 0
  const ttsVolumeRaw = Number(source.ttsVolume !== undefined ? source.ttsVolume : fallback.ttsVolume)
  const ttsVolume = Number.isFinite(ttsVolumeRaw) ? Math.max(0, Math.min(100, Math.round(ttsVolumeRaw))) : 80

  return {
    baseUrl,
    apiKey,
    model,
    fallbackBaseUrl,
    fallbackModel,
    fallbackApiKey,
    defaultsVersion,
    sourceLanguage,
    showOriginal,
    engine,
    externalAsrUrl,
    externalAsrModel,
    externalAsrApiKey,
    cacheBackend,
    redisUrl,
    previewMode,
    dictionaryEnabled,
    translateEnabled,
    overlayEnabled,
    displayMode,
    overlayFontSize,
    overlayOpacity,
    inlineFontSize,
    subtitleBackgroundOpacity,
    subtitleOutline,
    subtitleMaxLines,
    crossPlatformCapture,
    targetLanguage,
    ttsEnabled,
    ttsProvider,
    ttsMiliMode,
    ttsMiliServerUrl,
    ttsMiliApiKey,
    ttsVoice,
    ttsRate,
    ttsVolume
  }
}

function isLocalAsrSupported(platform) {
  return (platform || process.platform) === 'win32'
}

function getSubtitleCaptureAvailability(rawConfig, platform) {
  const target = platform || process.platform
  if (isLocalAsrSupported(target)) {
    return { available: true, externalOnly: false, experimental: false, error: '' }
  }
  const config = sanitizeSubtitleConfig(rawConfig || {}, DEFAULT_SUBTITLE_CONFIG)
  if (!config.crossPlatformCapture) {
    return {
      available: false,
      externalOnly: true,
      experimental: true,
      error: 'Linux/macOS 实验性系统音频采集未开启，请在字幕设置中勾选并配置外置 ASR'
    }
  }
  if (!String(config.externalAsrUrl || '').trim()) {
    return {
      available: false,
      externalOnly: true,
      experimental: true,
      error: 'Linux/macOS 不内置本地识别模型，请先在字幕设置中配置外置 ASR 接口'
    }
  }
  return { available: true, externalOnly: true, experimental: true, error: '' }
}

function isTranslationEnabled(config) {
  return Boolean(config && config.translateEnabled === true)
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

function normalizeSenseEvent(raw) {
  const value = String(raw || '').trim().toLowerCase()
  if (!value) return ''
  const tagged = value.match(/<\|([^|]+)\|>/)
  return (tagged ? tagged[1] : value.replace(/[<|>]/g, '')).trim().toLowerCase()
}

function isExplicitMusicTranscript(text) {
  const value = String(text || '').trim()
  if (!value) return false
  if (/^[♪♫🎵🎶\s]+$/.test(value)) return true
  const inner = value
    .replace(/^[\s\[\(（【<《♪♫🎵🎶]+/, '')
    .replace(/[\s\]\)）】>》♪♫🎵🎶]+$/, '')
    .trim()
  const compact = inner.replace(/[\s.!。！？,，~～\-–—]+/g, '').toLowerCase()
  return /^(music|bgm|instrumental|instruments|puremusic|backgroundmusic|音乐|纯音乐|纯音樂|背景音乐|背景音樂)$/.test(compact)
}

function isShortBgmHallucination(text) {
  const compact = String(text || '').replace(/[\s\p{P}\p{S}]+/gu, '')
  if (!compact) return true
  const cjk = (compact.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length
  const rest = compact.length - cjk
  return cjk <= 1 && rest <= 3
}

// SenseVoice 的 event 标签对“带背景音乐的人声”同样会返回 BGM，所以只有
// BGM + 空文本/噪声/极短碎片（如 “The.” “我.” “。”）才视为纯音乐；
// 带 BGM 的完整人声句子继续走正常识别与翻译。
function isMusicResult(result, durationMs) {
  if (durationMs > 0 && durationMs < 320) return false
  const text = cleanTranscript(result && result.text)
  if (isExplicitMusicTranscript(text)) return true
  if (normalizeSenseEvent(result && result.event) !== 'bgm') return false
  if (isNoiseTranscript(text)) return true
  return isShortBgmHallucination(text)
}

function cleanTranslation(raw) {
  let value = String(raw || '').trim()
  value = value.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '').trim()
  value = value.replace(/^(简体中文|中文|译文|翻译)\s*[:：]\s*/, '').trim()
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === '“' && last === '”') || (first === '「' && last === '」')) {
      value = value.slice(1, -1).trim()
    }
  }
  return value
}

function longestCommonPrefix(a, b) {
  const left = String(a || '')
  const right = String(b || '')
  let i = 0
  while (i < left.length && i < right.length && left[i] === right[i]) i++
  return left.slice(0, i)
}

function trimAgreementBoundary(prefix, current) {
  let value = String(prefix || '').replace(/\s+$/, '')
  if (!value) return ''
  const nextChar = String(current || '')[value.length] || ''
  // Do not commit half of an English/Latin word: wait for a word boundary.
  if (/[A-Za-z0-9]$/.test(value) && nextChar && /[A-Za-z0-9'’-]/.test(nextChar)) {
    const cut = Math.max(value.lastIndexOf(' '), value.lastIndexOf('\t'), value.lastIndexOf('\n'))
    value = cut >= 0 ? value.slice(0, cut) : ''
  }
  return value.trim()
}

function chatCompletionsUrl(baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '')
  if (/\/chat\/completions$/i.test(base)) return base
  return base + '/chat/completions'
}

// 1.2.10 Hy-MT3 official prompt: a single user instruction, no system prompt.
// A/B on LM Studio (hy-mt3-1.8b, 10 multilingual snippets) showed this plus
// the official sampling had the lowest first-token / total latency.
const TRANSLATE_PROMPTS = Object.freeze({
  'zh-Hans': {
    plain: '将以下文本翻译为简体中文，注意只需要输出翻译后的结果，不要额外解释：\n\n',
    glossary: '请将以下文本翻译为简体中文，注意只需要输出翻译后的结果，不要额外解释。译文必须原样保留源文本中的 ⟦G1⟧、⟦G2⟧ 等占位符，不得遗漏、改写或翻译占位符：\n\n'
  },
  'zh-Hant': {
    plain: '將以下文字翻譯為繁體中文，只需輸出翻譯後的結果，不要額外解釋：\n\n',
    glossary: '請將以下文字翻譯為繁體中文，只需輸出翻譯後的結果，不要額外解釋。譯文必須原樣保留來源文字中的 ⟦G1⟧、⟦G2⟧ 等佔位符，不得遺漏、改寫或翻譯佔位符：\n\n'
  },
  en: {
    plain: 'Translate the following text into English. Output only the translation, with no explanation:\n\n',
    glossary: 'Translate the following text into English. Output only the translation, with no explanation. Preserve placeholders such as ⟦G1⟧ and ⟦G2⟧ exactly as they appear; do not omit, rewrite, or translate them:\n\n'
  },
  ja: {
    plain: '次のテキストを日本語に翻訳してください。翻訳結果のみを出力し、説明は不要です：\n\n',
    glossary: '次のテキストを日本語に翻訳してください。翻訳結果のみを出力し、説明は不要です。⟦G1⟧、⟦G2⟧ などのプレースホルダーは原文のまま保持し、省略・書き換え・翻訳しないでください：\n\n'
  },
  ko: {
    plain: '다음 텍스트를 한국어로 번역하세요. 번역 결과만 출력하고 설명은 생략하세요:\n\n',
    glossary: '다음 텍스트를 한국어로 번역하세요. 번역 결과만 출력하고 설명은 생략하세요. ⟦G1⟧, ⟦G2⟧ 같은 자리표시자는 원문 그대로 유지하고 생략하거나 바꾸거나 번역하지 마세요:\n\n'
  },
  es: {
    plain: 'Traduce el siguiente texto al español. Devuelve únicamente la traducción, sin explicaciones:\n\n',
    glossary: 'Traduce el siguiente texto al español. Devuelve únicamente la traducción, sin explicaciones. Conserva los marcadores como ⟦G1⟧ y ⟦G2⟧ exactamente como aparecen; no los omitas, reescribas ni traduzcas:\n\n'
  },
  fr: {
    plain: 'Traduisez le texte suivant en français. Renvoyez uniquement la traduction, sans explication :\n\n',
    glossary: 'Traduisez le texte suivant en français. Renvoyez uniquement la traduction, sans explication. Conservez les espaces réservés tels que ⟦G1⟧ et ⟦G2⟧ exactement tels quels ; ne les omettez pas, ne les réécrivez pas et ne les traduisez pas :\n\n'
  },
  de: {
    plain: 'Übersetze den folgenden Text ins Deutsche. Gib nur die Übersetzung aus, ohne Erklärung:\n\n',
    glossary: 'Übersetze den folgenden Text ins Deutsche. Gib nur die Übersetzung aus, ohne Erklärung. Behalte Platzhalter wie ⟦G1⟧ und ⟦G2⟧ exakt bei; nicht weglassen, umschreiben oder übersetzen:\n\n'
  },
  ru: {
    plain: 'Переведи следующий текст на русский язык. Выведи только перевод, без пояснений:\n\n',
    glossary: 'Переведи следующий текст на русский язык. Выведи только перевод, без пояснений. Сохраняй заполнители вида ⟦G1⟧ и ⟦G2⟧ в исходном виде; не пропускай, не переписывай и не переводи их:\n\n'
  },
  pt: {
    plain: 'Traduza o texto a seguir para português. Retorne apenas a tradução, sem explicações:\n\n',
    glossary: 'Traduza o texto a seguir para português. Retorne apenas a tradução, sem explicações. Preserve marcadores como ⟦G1⟧ e ⟦G2⟧ exatamente como aparecem; não os omita, reescreva ou traduza:\n\n'
  }
})
const TRANSLATION_SAMPLING = Object.freeze({
  temperature: 0.7,
  top_p: 0.6,
  top_k: 20,
  repetition_penalty: 1.05
})
const GLOSSARY_PLACEHOLDER_PATTERN = /⟦G\d+⟧/

function targetLanguageOf(config) {
  const value = String((config && config.targetLanguage) || '').trim()
  return TARGET_LANGUAGES[value] ? value : TRANSLATION_TARGET_LANG
}

// 1.7.2: Whisper base often misclassifies anime/Japanese speech as zh on short
// noisy chunks; once that wrong language is locked, original captions turn
// into gibberish Chinese and pass-through skips translation. When Whisper says
// zh but the already-decoded SenseVoice result says another supported language
// with real text, trust SenseVoice for both text and language.
function shouldUseSenseLanguageFallback(whisperLanguage, senseLanguage, senseText) {
  const wl = String(whisperLanguage || '').trim().toLowerCase().split(/[-_]/)[0]
  const sl = String(senseLanguage || '').trim().toLowerCase().split(/[-_]/)[0]
  if (sl !== 'ja' && sl !== 'ko' && sl !== 'en' && sl !== 'yue') return false
  if (wl && wl !== 'zh') return false
  const text = String(senseText || '').trim()
  return text.length >= 2 && !/^[\s\p{P}\p{S}]+$/u.test(text)
}

function isTargetPassThrough(text, language, config) {
  const target = targetLanguageOf(config)
  const lang = String(language || '').toLowerCase()
  if (target === 'zh-Hans') {
    return isMostlyChinese(text) && (lang === 'zh' || lang === 'yue' || (!lang && config && config.sourceLanguage === 'zh'))
  }
  if (target === 'zh-Hant') return false
  const targetBase = target.split('-')[0].toLowerCase()
  return Boolean(lang && lang.split(/[-_]/)[0] === targetBase)
}

function dictionaryAllowedFor(config) {
  return Boolean(config && config.dictionaryEnabled !== false && targetLanguageOf(config) === 'zh-Hans')
}

function translationPromptFor(text, targetLanguage) {
  const target = TARGET_LANGUAGES[targetLanguage] ? targetLanguage : TRANSLATION_TARGET_LANG
  const prompts = TRANSLATE_PROMPTS[target] || TRANSLATE_PROMPTS[TRANSLATION_TARGET_LANG]
  return (GLOSSARY_PLACEHOLDER_PATTERN.test(text) ? prompts.glossary : prompts.plain) + text
}

function translationMaxTokens(text, stream) {
  // Official Hy-MT recommends up to 4096 tokens; live subtitle lines are short.
  // Keep a safe ceiling for long lines while avoiding runaway generations.
  const length = String(text || '').length
  return Math.max(128, Math.min(512, Math.ceil(length * 2 + (stream ? 48 : 64))))
}

function buildTranslationBody(config, text, previousPair, stream) {
  const value = String(text || '')
  return {
    model: config.model,
    // 1.2.10: pure single-turn prompt (previous context messages increased
    // latency in A/B and are kept out of the live request for now).
    messages: [{ role: 'user', content: translationPromptFor(value, targetLanguageOf(config)) }],
    ...TRANSLATION_SAMPLING,
    max_tokens: translationMaxTokens(value, stream),
    stream: Boolean(stream),
    // Harmless for non-thinking models (hy-mt3/hy-mt2, instruct models) and
    // prevents thinking-capable local models from spending the budget on reasoning.
    chat_template_kwargs: { enable_thinking: false }
  }
}

const CJK_UNIT_PATTERN = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g

function countPreviewUnits(raw) {
  const value = String(raw || '').trim()
  const cjk = (value.match(CJK_UNIT_PATTERN) || []).length
  const rest = value.replace(CJK_UNIT_PATTERN, ' ')
  const tokens = rest.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []
  let longest = 0
  for (const token of tokens) {
    if (token.length > longest) longest = token.length
  }
  const meaningful = value.replace(/[\s\p{P}\p{S}]+/gu, '').length
  return { cjk, tokens: tokens.length, longest, meaningful }
}

// Minimum source length before spending a translation request on a partial
// hypothesis: 2 English words (or a long token), or >= 4 CJK characters.
function isUsefulPreviewSource(text) {
  const value = String(text || '').trim()
  if (value.length < 2) return false
  if (/^[\x20-\x7e]+$/.test(value)) {
    const words = value.split(/\s+/).filter(Boolean)
    return words.length >= 2 || value.length >= 8
  }
  const units = countPreviewUnits(value)
  if (units.cjk > 0) return units.cjk >= 4
  return units.tokens >= 2 || units.meaningful >= 4
}

// Decide whether a newer stable prefix is worth another partial translation
// request. Avoid re-translating for one extra English word (which mostly
// produces flickering half-sentence guesses) or trailing punctuation.
function hasUsefulPartialIncrement(previousSource, nextSource) {
  const prev = String(previousSource || '').trim()
  const next = String(nextSource || '').trim()
  if (!next || next === prev) return false
  if (!prev) return isUsefulPreviewSource(next)
  const before = countPreviewUnits(prev)
  const after = countPreviewUnits(next)
  if (!next.startsWith(prev)) {
    const cjkDelta = after.cjk - before.cjk
    const tokenDelta = after.tokens - before.tokens
    const charDelta = after.meaningful - before.meaningful
    if (cjkDelta >= 3 || tokenDelta >= 2) return true
    if (before.cjk === 0 && before.tokens === 0) return charDelta >= 4
    return false
  }
  const cjkDelta = after.cjk - before.cjk
  if (cjkDelta >= 3) return true
  if (cjkDelta > 0) return false
  const tokenDelta = after.tokens - before.tokens
  if (tokenDelta >= 2) return true
  if (tokenDelta === 0 && before.cjk === 0 && before.tokens === 0 &&
      after.meaningful - before.meaningful >= 4) return true
  return false
}

function normalizeComparableSource(value) {
  // NFKC folds full-width Latin/digits and compatibility characters so ASR
  // variants (e.g. "５０" vs "50", "！" vs "!") share the same cache key.
  return String(value || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function canReusePartialTranslation(translatingSource, finalText, partialDone, partialTranslation) {
  const finalKey = normalizeComparableSource(finalText)
  if (!finalKey || !partialDone || !partialTranslation) return false
  return finalKey === normalizeComparableSource(translatingSource)
}

const CLAUSE_DELIMITER_CHARS = new Set([',', '，', '、', ';', '；', ':', '：', '.', '!', '?', '。', '！', '？', '…'])
const SENTENCE_END_PATTERN = /[.!?。！？…]+[\s"'”’)\]）】]*$/
const CLOSING_CHARS_PATTERN = /^["'”’)\]）】]/

function clauseBoundaryEnd(value, index) {
  const ch = value[index]
  if (!CLAUSE_DELIMITER_CHARS.has(ch)) return -1
  let end = index + 1
  while (end < value.length && CLAUSE_DELIMITER_CHARS.has(value[end])) end++
  let after = end
  while (after < value.length && CLOSING_CHARS_PATTERN.test(value[after])) after++
  const next = value[after] || ''
  const cjkOrWide = /[，、。；：！？…]/.test(ch)
  if (!next || cjkOrWide || /\s/.test(next)) return after
  return -1
}

// Only expose clauses that have already closed with punctuation. A trailing
// unfinished clause is kept back so the translation model does not guess the
// rest of the sentence from a half-clause.
function extractCompleteClauseSource(text) {
  const value = String(text || '').trim()
  if (!value) return ''
  let last = -1
  for (let i = 0; i < value.length; i++) {
    const end = clauseBoundaryEnd(value, i)
    if (end > 0) {
      last = end
      i = end - 1
    }
  }
  if (last <= 0) return ''
  const candidate = value.slice(0, last).trim()
  if (!candidate) return ''
  const units = countPreviewUnits(candidate)
  if (units.meaningful < 2) return ''
  return candidate
}

function isLongUnpunctuatedPreview(text) {
  const units = countPreviewUnits(text)
  return units.cjk >= CLAUSE_PREVIEW_FALLBACK_CJK || units.tokens >= CLAUSE_PREVIEW_FALLBACK_TOKENS
}

function previewTranslationSource(text) {
  const value = String(text || '').trim()
  if (!value) return ''
  const clause = extractCompleteClauseSource(value)
  // SenseVoice appends sentence punctuation to partial hypotheses, so a
  // period/question mark at the very end of the committed prefix is not a
  // reliable clause boundary. A closed clause inside longer text (e.g.
  // "Hello everyone, welcome...") is reliable; a trailing clause is handled
  // by finalization or by a comma/semicolon/colon.
  const terminalOnly = clause &&
    clause.length >= value.length &&
    /[.!?。！？…]["'”’)\]）】]*$/.test(clause)
  if (clause && !terminalOnly) return clause
  // Safety valve for long unpunctuated speech: do not leave the user without
  // any translated preview forever while waiting for punctuation.
  if (isLongUnpunctuatedPreview(value)) return value
  return ''
}

function endsWithSentencePunctuation(text) {
  const value = String(text || '').trim()
  if (!value || !SENTENCE_END_PATTERN.test(value)) return false
  const units = countPreviewUnits(value)
  return units.tokens >= 2 || units.cjk >= 4 || units.meaningful >= 8
}

// ---------------------------------------------------------------------------
// 1.2.8 sentence-completeness heuristics + adaptive endpoint decisions.
//
// SenseVoice appends sentence punctuation to partial hypotheses, so a period
// alone is not proof of a finished sentence. These lightweight rules catch the
// most common unfinished endings in Japanese/Korean (continuative particles /
// connectors) and English (function words), while explicit finite/polite
// endings count as strong completions. The optional Smart Turn ONNX model adds
// an audio-side semantic signal at pause time; these text rules remain the
// deterministic fallback when the model is unavailable.
// ---------------------------------------------------------------------------
const JA_CONTINUATION_ENDINGS = [
  'ないで', 'ながら', 'けれども', 'けれど', 'について', 'として', 'によって', 'に対して', 'において',
  'それで', 'ところで', 'なぜなら', '例えば', 'つまり', 'しかし', 'そして', 'だから', 'または', '及び',
  'けど', 'から', 'ので', 'のに', 'たり', 'ても', 'でも', 'たら', 'なら', 'くて', 'つつ',
  'て', 'で', 'が', 'し', 'ば', 'に', 'を', 'は', 'も', 'へ', 'や', 'と', 'ず'
]
const JA_FINAL_ENDINGS = [
  'いらっしゃいませ', 'おやすみなさい', 'こんにちは', 'こんばんは',
  'くださいね', 'ませんでした', 'でしょうか', 'ましょうか', 'ください', '下さい',
  'でしょう', 'ましょう', 'でした', 'ました', 'ません', 'だった',
  'です', 'ます', 'かった', 'なかった', 'なった', 'できた', 'べき', 'らしい', 'みたい',
  'だ', 'た', 'ない', 'ある', 'いる', 'する', 'した', 'なる', 'できる',
  'か', 'ね', 'よ', 'な', 'わ', 'の', 'ぞ', 'さ', 'そう', 'よう'
]
const KO_CONTINUATION_ENDINGS = [
  '하지만', '그래서', '그런데', '그리고', '있으며', '하면서', '되면서', '어서', '아서', '여서', '해서',
  '니까', '는데', '지만', '려고', '도록', '으며', '처럼', '보다', '까지', '부터', '에서', '으로', '하고',
  '이고', '또는', '거나', '든지', '및',
  '고', '서', '며', '면', '게', '은', '는', '을', '를', '의', '에', '로', '와', '과', '도', '만'
]
const KO_FINAL_ENDINGS = [
  '겠습니다', '겠어요', '잖아요', '거든요', '는데요', '있습니까', '없습니까', '습니까', '입니다', '입니까',
  '습니다', '갑니까', '합니다', '됩니까', '으세요', '네요', '군요', '구나',
  '세요', '어요', '아요', '여요', '해요', '예요', '이에요', '니다',
  '다', '라', '야', '어', '아', '요', '네', '죠'
]
const EN_INCOMPLETE_ENDINGS = new Set([
  'and', 'but', 'or', 'so', 'because', 'if', 'when', 'while', 'that', 'which', 'who', 'whom', 'whose',
  'to', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'as', 'the', 'a', 'an',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'will', 'would', 'could', 'can', 'should',
  'may', 'might', 'must', 'have', 'has', 'had', 'do', 'does', 'did', 'not', 'very', 'more', 'than',
  'into', 'about', 'after', 'before', 'between', 'over', 'under', 'my', 'your', 'his', 'her', 'their',
  'our', 'its', 'this', 'these', 'those', 'there', 'here', 'also', 'then', 'just', 'only', 'like', 'such'
])
const TERMINAL_PUNCT_STRIP_PATTERN = /[\s.!?。！？…,，、;；:：~～"'”’)\]）】»]+$/u

function stripTerminalPunctuation(text) {
  return String(text || '').trim().replace(TERMINAL_PUNCT_STRIP_PATTERN, '').trim()
}

function detectScriptLanguage(text, hint) {
  const value = String(text || '')
  const h = String(hint || '').toLowerCase()
  if (/[\uac00-\ud7af]/.test(value)) return 'ko'
  if (/[\u3040-\u30ff]/.test(value)) return 'ja'
  if (h === 'ja' || h === 'ko' || h === 'en' || h === 'zh' || h === 'yue') return h
  if (/[A-Za-z]/.test(value)) return 'en'
  if (/[\u3400-\u9fff]/.test(value)) return 'zh'
  return ''
}

function endsWithAnySuffix(text, endings) {
  for (const ending of endings) {
    if (ending && text.endsWith(ending)) return true
  }
  return false
}

function lastLatinWord(text) {
  const match = String(text || '').toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*$/)
  return match ? match[0] : ''
}

function endsWithContinuationFragment(text, languageHint) {
  const raw = stripTerminalPunctuation(text)
  if (!raw) return false
  const language = detectScriptLanguage(raw, languageHint)
  if (language === 'ja') return endsWithAnySuffix(raw, JA_CONTINUATION_ENDINGS)
  if (language === 'ko') return endsWithAnySuffix(raw, KO_CONTINUATION_ENDINGS)
  if (language === 'en') return EN_INCOMPLETE_ENDINGS.has(lastLatinWord(raw))
  return false
}

function endsWithFinalEnding(text, languageHint) {
  const raw = stripTerminalPunctuation(text)
  if (!raw) return false
  const language = detectScriptLanguage(raw, languageHint)
  if (language === 'ja') return endsWithAnySuffix(raw, JA_FINAL_ENDINGS)
  if (language === 'ko') return endsWithAnySuffix(raw, KO_FINAL_ENDINGS)
  return false
}

function evaluateSentenceCompleteness(rawText, languageHint) {
  const text = String(rawText || '').trim()
  if (!text) {
    return { tier: 'short', reason: 'empty', terminalPunctuation: false, strongEnding: false, language: '' }
  }
  const language = detectScriptLanguage(text, languageHint)
  const terminalPunctuation = SENTENCE_END_PATTERN.test(text)
  const units = countPreviewUnits(text)
  const meaningfulEnough = units.cjk >= 4 || units.tokens >= 2 || units.meaningful >= 8
  if (!meaningfulEnough) {
    return { tier: 'short', reason: 'too_short', terminalPunctuation, strongEnding: false, language }
  }
  const stripped = stripTerminalPunctuation(text)
  const finalEnding = endsWithFinalEnding(stripped, language)
  // Explicit final/polite forms (e.g. Korean "갑니까", "있습니다") win over
  // continuation suffixes they happen to contain; otherwise a continuation
  // ending overrides an ASR-supplied trailing period.
  if (!finalEnding && endsWithContinuationFragment(stripped, language)) {
    return { tier: 'incomplete', reason: 'continuation', terminalPunctuation, strongEnding: false, language }
  }
  if (terminalPunctuation) {
    // Japanese/Korean ASR punctuation is auto-generated on partials, so only
    // an explicit finite/polite ending counts as a strong completion there.
    const strongEnding = language === 'ja' || language === 'ko'
      ? finalEnding
      : Boolean(stripped)
    return {
      tier: 'complete',
      reason: strongEnding ? 'punctuation_final' : 'punctuation',
      terminalPunctuation: true,
      strongEnding,
      language
    }
  }
  if (finalEnding) {
    return { tier: 'complete', reason: 'final_ending', terminalPunctuation: false, strongEnding: true, language }
  }
  return { tier: 'unknown', reason: 'no_signal', terminalPunctuation: false, strongEnding: false, language }
}

function decideSilenceEndpoint(assessment, turnProb, silenceMs, vadSettings) {
  const vs = vadSettings || REALTIME_VAD
  const soft = Math.max(Number(vs.silenceEndMs) || 280, Number(vs.ambiguousSilenceEndMs) || 600)
  const hard = Math.max(soft, Number(vs.incompleteSilenceEndMs) || 900)
  const tier = (assessment && assessment.tier) || 'unknown'
  const prob = Number.isFinite(turnProb) ? turnProb : null
  const silence = Number(silenceMs) || 0
  if (tier === 'complete' && assessment && assessment.strongEnding) {
    return { finish: true, reason: 'silence_complete' }
  }
  if (tier === 'complete') {
    if (prob !== null && prob < 0.35 && silence < hard) return { finish: false, reason: 'hold_turn_incomplete' }
    if (prob === null && silence < soft) return { finish: false, reason: 'hold_complete_soft' }
    return { finish: true, reason: 'silence_complete' }
  }
  if (tier === 'incomplete') {
    if (prob !== null && prob >= 0.9) return { finish: true, reason: 'silence_turn_confident' }
    if (silence >= hard) return { finish: true, reason: 'silence_incomplete_extended' }
    return { finish: false, reason: 'hold_continuation' }
  }
  if (prob !== null && prob >= 0.5) return { finish: true, reason: 'silence_turn' }
  if (silence >= soft) return { finish: true, reason: 'silence_ambiguous' }
  return { finish: false, reason: 'hold_ambiguous' }
}

function shouldEarlyFinalizePartial(committedText, currentText, silenceMs, languageHint) {
  if ((Number(silenceMs) || 0) < EARLY_FINALIZE_MIN_SILENCE_MS) return false
  const committed = String(committedText || '').trim()
  const current = String(currentText || '').trim()
  if (!committed && !current) return false
  // Prefer the newest/longest hypothesis: if ASR has already extended a stale
  // punctuation-ending prefix ("The boy." -> "The boy ran"), the older prefix
  // must not trigger an early cut.
  const latest = current && committed
    ? (current.length >= committed.length ? current : committed)
    : (current || committed)
  const assessment = evaluateSentenceCompleteness(latest, languageHint)
  return assessment.tier === 'complete' && assessment.strongEnding
}

// 1.2.5 preview policy:
//   - A closed clause (comma/colon/internal sentence end) is always preferred
//     and marked as a regular preview (draft=false).
//   - In "early" mode (default), an unpunctuated LocalAgreement committed
//     prefix (already confirmed by two partial decodes) is translated as a
//     draft as soon as it has enough words/characters, so Korean/Japanese
//     continuous speech gets a caption long before the sentence ends. The
//     final result replaces the draft, and incremental gating still avoids
//     re-translating every one-character growth.
//   - In "clause" mode the 1.2.4 behavior is preserved.
// Early drafts are for unpunctuated CJK speech (Korean/Japanese, where
// SenseVoice partials rarely contain commas before the sentence ends).
// Latin/English unpunctuated fragments often make a translation model guess
// the rest of the phrase ("And presented him with." -> "把他带了过来"), so
// English keeps the closed-clause policy from 1.2.4.
function isUsefulEarlyDraftSource(text) {
  const value = String(text || '').trim()
  if (!value) return false
  return countPreviewUnits(value).cjk >= 4
}

function previewTranslationSourceFor(text, config) {
  const value = String(text || '').trim()
  if (!value) return { source: '', draft: false }
  const clause = previewTranslationSource(value)
  if (clause) return { source: clause, draft: false }
  const mode = config && config.previewMode === 'clause' ? 'clause' : 'early'
  if (mode === 'early' && isUsefulEarlyDraftSource(value)) {
    return { source: value, draft: true }
  }
  return { source: '', draft: false }
}

function canReuseSpeculativeTranslation(source, finalText, translation) {
  const left = normalizeComparableSource(source)
  const right = normalizeComparableSource(finalText)
  return Boolean(left && right && left === right && String(translation || '').trim())
}


function translationCacheKey(config, text, glossaryHash) {
  const normalized = normalizeComparableSource(text)
  if (!normalized) return ''
  const baseUrl = String((config && config.baseUrl) || '').trim().replace(/\/+$/, '')
  const model = String((config && config.model) || '').trim()
  const glossary = String(glossaryHash || 'none').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'none'
  const target = targetLanguageOf(config)
  return `v3|${target}|p${TRANSLATION_PROMPT_VERSION}|${baseUrl}|${model}|g${glossary}|${normalized}`
}

// 1.2.8 keeps read-through compatibility with 1.2.4–1.2.7 cache keys so
// existing translation-cache.sqlite rows (v2, no glossary hash) still hit
// after upgrading when no glossary is configured. Old normalization was
// NFKC-free; v3 uses NFKC, so compute the legacy form separately.
function normalizeLegacyComparableSource(value) {
  return String(value || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function translationLegacyCacheKey(config, text) {
  const normalized = normalizeLegacyComparableSource(text)
  if (!normalized) return ''
  const baseUrl = String((config && config.baseUrl) || '').trim().replace(/\/+$/, '')
  const model = String((config && config.model) || '').trim()
  const target = targetLanguageOf(config)
  return `v2|${target}|p${TRANSLATION_PROMPT_VERSION}|${baseUrl}|${model}|${normalized}`
}

function isPersistableCacheSource(text) {
  return normalizeComparableSource(text).length >= MIN_PERSIST_CACHE_CHARS
}

function translationCacheMeta(config, text) {
  return {
    sourceNorm: normalizeComparableSource(text),
    sourceText: String(text || '').slice(0, 500),
    model: String((config && config.model) || ''),
    baseUrl: String((config && config.baseUrl) || '').trim().replace(/\/+$/, ''),
    targetLang: targetLanguageOf(config),
    promptVersion: TRANSLATION_PROMPT_VERSION
  }
}

function translationHeaders(config) {
  const headers = { 'Content-Type': 'application/json' }
  if (config.apiKey) headers.Authorization = 'Bearer ' + config.apiKey
  return headers
}

const TRANSLATION_RETRYABLE_STATUS = new Set([429, 503])
const TRANSLATION_MAX_RETRIES = 2

function retryAfterMsFromHeader(value, attempt) {
  const fallback = Math.min(3000, 400 * Math.pow(2, attempt))
  const raw = String(value || '').trim()
  if (!raw) return fallback
  const seconds = Number(raw)
  if (Number.isFinite(seconds)) return Math.max(150, Math.min(8000, Math.round(seconds * 1000)))
  const at = Date.parse(raw)
  if (Number.isFinite(at)) return Math.max(150, Math.min(8000, at - Date.now()))
  return fallback
}

function waitAbortable(ms, externalSignal) {
  return new Promise((resolve, reject) => {
    if (externalSignal && externalSignal.aborted) {
      const aborted = new Error('翻译已取消')
      aborted.name = 'AbortError'
      reject(aborted)
      return
    }
    const timer = setTimeout(() => {
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      const aborted = new Error('翻译已取消')
      aborted.name = 'AbortError'
      reject(aborted)
    }
    if (externalSignal) externalSignal.addEventListener('abort', onAbort, { once: true })
  })
}

const TRANSLATION_ENDPOINT_COOLDOWN_MS = 30 * 1000
const translationEndpointHealth = new Map()
let translationLogger = () => {}

function translationEndpointKey(endpoint) {
  return `${endpoint.baseUrl}|${endpoint.model}`
}

function noteTranslationEndpointFailure(endpoint) {
  if (!endpoint) return
  translationEndpointHealth.set(translationEndpointKey(endpoint), {
    cooldownUntil: Date.now() + TRANSLATION_ENDPOINT_COOLDOWN_MS
  })
}

function noteTranslationEndpointSuccess(endpoint) {
  if (!endpoint) return
  translationEndpointHealth.delete(translationEndpointKey(endpoint))
}

function resetTranslationFailoverState() {
  translationEndpointHealth.clear()
}

function translationEndpointList(config) {
  const source = config || {}
  const primaryBaseUrl = String(source.baseUrl || '').trim().replace(/\/+$/, '')
  const primaryModel = String(source.model || '').trim()
  if (!primaryBaseUrl || !primaryModel) return []
  const endpoints = [{
    baseUrl: primaryBaseUrl,
    model: primaryModel,
    apiKey: String(source.apiKey || '').trim()
  }]
  const fallbackBaseUrl = String(source.fallbackBaseUrl || '').trim().replace(/\/+$/, '')
  if (!fallbackBaseUrl) return endpoints
  const fallbackModel = String(source.fallbackModel || '').trim() || primaryModel
  const fallbackApiKey = String(source.fallbackApiKey || '').trim()
  if (fallbackBaseUrl === primaryBaseUrl && fallbackModel === primaryModel) return endpoints
  endpoints.push({ baseUrl: fallbackBaseUrl, model: fallbackModel, apiKey: fallbackApiKey })
  return endpoints
}

function orderTranslationEndpoints(endpoints) {
  if (!Array.isArray(endpoints) || endpoints.length < 2) return endpoints || []
  const now = Date.now()
  const isCooling = endpoint => {
    const state = translationEndpointHealth.get(translationEndpointKey(endpoint))
    return Boolean(state && state.cooldownUntil > now)
  }
  const primary = endpoints[0]
  const fallback = endpoints[1]
  if (isCooling(primary) && !isCooling(fallback)) return [fallback, primary]
  return endpoints.slice()
}

function endpointConfigFor(config, endpoint) {
  return Object.assign({}, config, {
    baseUrl: endpoint.baseUrl,
    model: endpoint.model,
    apiKey: endpoint.apiKey
  })
}

async function translateWithQwenEndpoint(text, config, previousPair, timeoutMs) {
  const url = chatCompletionsUrl(config.baseUrl)
  const body = buildTranslationBody(config, text, previousPair, false)
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs || 15000)
  try {
    let attempt = 0
    while (true) {
      const response = await fetch(url, {
        method: 'POST',
        headers: translationHeaders(config),
        body: JSON.stringify(body),
        signal: controller.signal
      })
      if (response.ok) {
        const data = await response.json()
        const message = data && data.choices && data.choices[0] && data.choices[0].message
        const translation = cleanTranslation(message && typeof message.content === 'string' ? message.content : '')
        if (!translation) throw new Error('翻译接口返回了空译文')
        return translation
      }
      let detail = ''
      try { detail = (await response.text()).slice(0, 200) } catch (error) { detail = '' }
      if (TRANSLATION_RETRYABLE_STATUS.has(response.status) && attempt < TRANSLATION_MAX_RETRIES) {
        const delay = retryAfterMsFromHeader(response.headers.get('retry-after'), attempt)
        attempt += 1
        translationLogger(`translate HTTP ${response.status} retry ${attempt}/${TRANSLATION_MAX_RETRIES} in ${delay}ms`)
        await waitAbortable(delay, controller.signal)
        continue
      }
      const err = new Error(`翻译接口 HTTP ${response.status}${detail ? ' ' + detail : ''}`)
      err.status = response.status
      throw err
    }
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(timedOut ? '翻译接口超时' : '翻译已取消')
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

// 1.16.0: try primary -> optional backup endpoint. Failures put the endpoint
// into a 30s cooldown so subsequent subtitle lines go straight to the healthy
// backup instead of paying the primary timeout again. API keys are never
// shared across endpoints; logs only mention endpoint indexes.
async function translateWithQwenDetailed(text, config, previousPair, timeoutMs) {
  const configured = translationEndpointList(config)
  if (!configured.length) throw new Error('未配置翻译接口')
  const primary = configured[0]
  const ordered = orderTranslationEndpoints(configured)
  let lastError = null
  for (let index = 0; index < ordered.length; index += 1) {
    const endpoint = ordered[index]
    try {
      const translation = await translateWithQwenEndpoint(
        text,
        endpointConfigFor(config, endpoint),
        previousPair,
        timeoutMs
      )
      noteTranslationEndpointSuccess(endpoint)
      const usedFallback = endpoint.baseUrl !== primary.baseUrl || endpoint.model !== primary.model
      if (usedFallback) translationLogger('translate backup endpoint succeeded')
      return { translation, model: endpoint.model, usedFallback }
    } catch (error) {
      lastError = error
      noteTranslationEndpointFailure(endpoint)
      if (index < ordered.length - 1) {
        translationLogger(`translate endpoint ${index + 1}/${ordered.length} failed, trying next`)
        continue
      }
      throw error
    }
  }
  throw lastError || new Error('翻译接口不可用')
}

async function translateWithQwen(text, config, previousPair, timeoutMs) {
  const result = await translateWithQwenDetailed(text, config, previousPair, timeoutMs)
  return result.translation
}

async function translateStreamWithQwenEndpoint(text, config, previousPair, timeoutMs, options) {
  const opts = options || {}
  const onDelta = typeof opts.onDelta === 'function' ? opts.onDelta : () => {}
  const externalSignal = opts.signal || null
  const url = chatCompletionsUrl(config.baseUrl)
  const body = buildTranslationBody(config, text, previousPair, true)
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs || 15000)
  const handleExternalAbort = () => {
    try { controller.abort() } catch (error) { /* ignore */ }
  }
  if (externalSignal) {
    if (externalSignal.aborted) handleExternalAbort()
    else externalSignal.addEventListener('abort', handleExternalAbort, { once: true })
  }

  let accumulated = ''
  let emitted = ''

  const emitDelta = (force) => {
    const cleaned = cleanTranslation(accumulated)
    if (!cleaned) return
    if (!force && cleaned === emitted) return
    emitted = cleaned
    try { onDelta(cleaned) } catch (error) { /* ignore renderer callback errors */ }
  }

  const handleSseLine = (rawLine) => {
    const line = String(rawLine || '').trim()
    if (!line || line.startsWith(':')) return
    if (!line.startsWith('data:')) return
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') return
    try {
      const obj = JSON.parse(payload)
      const choice = obj && obj.choices && obj.choices[0]
      const delta = choice && (choice.delta || choice.message)
      const piece = delta && typeof delta.content === 'string'
        ? delta.content
        : (delta && typeof delta.text === 'string' ? delta.text : '')
      if (piece) {
        accumulated += piece
        emitDelta(false)
      }
    } catch (error) { /* ignore malformed keepalive / partial JSON */ }
  }

  try {
    let attempt = 0
    let response
    while (true) {
      response = await fetch(url, {
        method: 'POST',
        headers: translationHeaders(config),
        body: JSON.stringify(body),
        signal: controller.signal
      })
      if (response.ok) break
      let detail = ''
      try { detail = (await response.text()).slice(0, 200) } catch (error) { detail = '' }
      if (TRANSLATION_RETRYABLE_STATUS.has(response.status) && attempt < TRANSLATION_MAX_RETRIES && !externalSignal?.aborted) {
        const delay = retryAfterMsFromHeader(response.headers.get('retry-after'), attempt)
        attempt += 1
        translationLogger(`translate-stream HTTP ${response.status} retry ${attempt}/${TRANSLATION_MAX_RETRIES} in ${delay}ms`)
        await waitAbortable(delay, controller.signal)
        accumulated = ''
        emitted = ''
        continue
      }
      const err = new Error(`翻译接口 HTTP ${response.status}${detail ? ' ' + detail : ''}`)
      err.status = response.status
      throw err
    }

    const contentType = String(response.headers.get('content-type') || '').toLowerCase()
    if (contentType.includes('application/json') && !contentType.includes('event-stream')) {
      const data = await response.json()
      const message = data && data.choices && data.choices[0] && data.choices[0].message
      accumulated = message && typeof message.content === 'string' ? message.content : ''
      emitDelta(true)
    } else if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        buffer += decoder.decode(chunk.value, { stream: true })
        let index = buffer.indexOf('\n')
        while (index >= 0) {
          const line = buffer.slice(0, index)
          buffer = buffer.slice(index + 1)
          handleSseLine(line)
          index = buffer.indexOf('\n')
        }
      }
      buffer += decoder.decode()
      if (buffer) handleSseLine(buffer)
    } else {
      const raw = await response.text()
      raw.split(/\r?\n/).forEach(handleSseLine)
      if (!accumulated) {
        try {
          const data = JSON.parse(raw)
          const message = data && data.choices && data.choices[0] && data.choices[0].message
          accumulated = message && typeof message.content === 'string' ? message.content : ''
        } catch (error) { /* ignore */ }
      }
      emitDelta(true)
    }

    const result = cleanTranslation(accumulated)
    if (!result) throw new Error('翻译接口返回了空译文')
    if (result !== emitted) {
      emitted = result
      try { onDelta(result) } catch (error) { /* ignore */ }
    }
    return result
  } catch (error) {
    if (error && error.name === 'AbortError') {
      if (timedOut) throw new Error('翻译接口超时')
      const aborted = new Error('翻译已取消')
      aborted.name = 'AbortError'
      throw aborted
    }
    throw error
  } finally {
    clearTimeout(timer)
    if (externalSignal) externalSignal.removeEventListener('abort', handleExternalAbort)
  }
}

async function translateStreamWithQwen(text, config, previousPair, timeoutMs, options) {
  const opts = options || {}
  const configured = translationEndpointList(config)
  if (!configured.length) throw new Error('未配置翻译接口')
  const primary = configured[0]
  const ordered = orderTranslationEndpoints(configured)
  let lastError = null
  for (let index = 0; index < ordered.length; index += 1) {
    const endpoint = ordered[index]
    if (opts.signal && opts.signal.aborted) {
      const aborted = new Error('翻译已取消')
      aborted.name = 'AbortError'
      throw aborted
    }
    try {
      const translation = await translateStreamWithQwenEndpoint(
        text,
        endpointConfigFor(config, endpoint),
        previousPair,
        timeoutMs,
        opts
      )
      noteTranslationEndpointSuccess(endpoint)
      const usedFallback = endpoint.baseUrl !== primary.baseUrl || endpoint.model !== primary.model
      if (usedFallback) translationLogger('translate-stream backup endpoint succeeded')
      return translation
    } catch (error) {
      if (error && error.name === 'AbortError') throw error
      lastError = error
      noteTranslationEndpointFailure(endpoint)
      if (index < ordered.length - 1) {
        translationLogger(`translate-stream endpoint ${index + 1}/${ordered.length} failed, trying next`)
        continue
      }
      throw error
    }
  }
  throw lastError || new Error('翻译接口不可用')
}

// 1.2.8: coalesce concurrent translation requests for the same cache key
// (partial clause / speculative / final can race on the same sentence). The
// first caller owns the network request; later callers attach as listeners and
// receive streamed deltas. Aborting one caller only cancels the shared request
// when no listeners remain.
function createTranslationSingleflight(translateFn) {
  const inflight = new Map()
  let anonymousSeq = 0
  return function runSharedTranslation(key, source, config, previousPair, timeoutMs, options) {
    const handlers = options || {}
    const externalSignal = handlers.signal || null
    const onDelta = typeof handlers.onDelta === 'function' ? handlers.onDelta : null
    const onEvent = typeof handlers.onEvent === 'function' ? handlers.onEvent : null
    const abortError = () => {
      const error = new Error('翻译已取消')
      error.name = 'AbortError'
      return error
    }
    if (externalSignal && externalSignal.aborted) return Promise.reject(abortError())
    const mapKey = key || `__anonymous:${++anonymousSeq}`
    let entry = key ? inflight.get(key) : null
    const joined = Boolean(entry)
    if (!entry) {
      const controller = new AbortController()
      entry = { controller, listeners: new Set(), waiters: new Set(), promise: null }
      if (key) inflight.set(key, entry)
      entry.promise = Promise.resolve()
        .then(() => translateFn(source, config, previousPair, timeoutMs, {
          signal: controller.signal,
          onDelta: accumulated => {
            for (const listener of Array.from(entry.listeners)) {
              try { listener(accumulated) } catch (error) { /* ignore listener errors */ }
            }
          }
        }))
        .finally(() => {
          if (key && inflight.get(key) === entry) inflight.delete(key)
        })
      // Avoid unhandled rejection when every listener aborts before attaching.
      entry.promise.catch(() => {})
    }
    if (joined && onEvent) {
      try { onEvent({ type: 'join' }) } catch (error) { /* ignore */ }
    }
    const waiter = {}
    entry.waiters.add(waiter)
    if (onDelta) entry.listeners.add(onDelta)
    return new Promise((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        if (onDelta) entry.listeners.delete(onDelta)
        entry.waiters.delete(waiter)
        if (externalSignal) externalSignal.removeEventListener('abort', onAbort)
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        if (onEvent) {
          try { onEvent({ type: 'abort' }) } catch (error) { /* ignore */ }
        }
        if (entry.waiters.size === 0) {
          try { entry.controller.abort() } catch (error) { /* ignore */ }
        }
        reject(abortError())
      }
      const finish = (fn, value) => {
        if (settled) return
        settled = true
        cleanup()
        fn(value)
      }
      if (externalSignal) externalSignal.addEventListener('abort', onAbort, { once: true })
      entry.promise.then(
        result => finish(resolve, result),
        error => finish(reject, error)
      )
    })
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
    noiseFloor: 0.003,
    utterance: null,
    pendingEnd: null,
    extendedLogged: false
  }
}

function pickUtteranceEvaluationText(utt) {
  if (!utt) return ''
  const committed = String(utt.committedText || '').trim()
  const hypothesis = String(utt.lastHypothesis || '').trim()
  if (!hypothesis) return committed
  if (!committed) return hypothesis
  return hypothesis.length >= committed.length ? hypothesis : committed
}

function currentUtteranceAssessment(utt) {
  return evaluateSentenceCompleteness(pickUtteranceEvaluationText(utt), utt && utt.language)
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
  const logPath = path.join(dataDir, 'subtitle.log')
  const selfTestPlatform = options.platform || process.platform
  const builtinProbeOverride = typeof options.probeBuiltinWorker === 'function' ? options.probeBuiltinWorker : null
  const smartTurnProbeOverride = typeof options.probeSmartTurn === 'function' ? options.probeSmartTurn : null
  const builtinModelFilesImpl = typeof options.builtinModelFiles === 'function' ? options.builtinModelFiles : builtinModelFilesReport

  let stopping = false
  let active = false
  let sessionId = 0
  let sessionEngine = ''
  let sessionLanguage = ''
  let previousPair = null
  let lastSource = ''
  let utteranceSeq = 0
  let builtinSelfTestInFlight = false
  let vad = createVadState()
  let utterances = new Map()
  let whisperQueue = []
  let whisperProcessing = false
  const translationCacheStore = createTranslationCacheManager({
    dataDir,
    getConfig: () => sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG),
    log
  })
  const translationDictionary = createTranslationDictionary({
    dataDir,
    getConfig: () => sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG),
    log
  })
  const semanticTurn = createSmartTurnDetector({
    modelPath: isPackaged
      ? path.join(resourcesPath, 'smart-turn', 'models', 'smart-turn-v3.2-int8.onnx')
      : path.join(appDir, 'smart-turn', 'models', 'smart-turn-v3.2-int8.onnx'),
    log
  })
  const runSharedTranslation = createTranslationSingleflight(
    (source, config, prevPair, timeoutMs, handlers) => translateStreamPrepared(source, config, prevPair, timeoutMs, handlers)
  )

  async function lookupTranslationCache(cacheKey, sourceText, config, options) {
    const sourceNorm = normalizeComparableSource(sourceText)
    const entry = await translationCacheStore.lookup(cacheKey, sourceNorm, config, options)
    if (entry) return entry
    // Draft lookups are memory-only: never expand them into persistent reads.
    if (options && options.memoryOnly) return null
    // Legacy v2 rows were produced before glossary protection existed; only
    // reuse them when no glossary terms are active.
    if (translationDictionary.getGlossaryHash() !== 'none') return null
    const legacyKey = translationLegacyCacheKey(config, sourceText)
    if (!legacyKey) return null
    const legacyNorm = normalizeLegacyComparableSource(sourceText)
    const legacyEntry = await translationCacheStore.lookup(legacyKey, legacyNorm, config)
    if (!legacyEntry || !legacyEntry.translation) return null
    log(`translate cache migrated v2->v3 layer=${legacyEntry.layer} chars=${String(sourceText || '').length}`)
    void translationCacheStore.store(cacheKey, legacyEntry.translation, translationCacheMeta(config, sourceText), config)
      .catch(error => log('translate cache migrate store failed: ' + ((error && error.message) || error)))
    return legacyEntry
  }

  // Glossary terms are replaced with placeholders before the request and
  // restored in streamed deltas and the final result, so names/terms survive
  // the LLM untouched. Without glossary entries this is a pass-through.
  function translateStreamPrepared(source, config, previousPair, timeoutMs, options) {
    const handlers = options || {}
    const prepared = translationDictionary.protect(source)
    if (!prepared.replaced) {
      return translateStreamWithQwen(source, config, previousPair, timeoutMs, handlers)
    }
    log(`glossary protect terms=${prepared.replaced} chars=${source.length}`)
    return translateStreamWithQwen(prepared.text, config, previousPair, timeoutMs, {
      signal: handlers.signal,
      onDelta: typeof handlers.onDelta === 'function'
        ? accumulated => handlers.onDelta(prepared.restore(accumulated))
        : undefined
    }).then(result => prepared.restore(result))
  }

  const readyWaiters = new Set()

  function slotInfo(kind) {
    if (kind === 'external') {
      return { label: ENGINE_LABELS.external, model: 'external' }
    }
    if (kind === 'sensevoice') {
      return {
        label: ENGINE_LABELS.sensevoice,
        model: SENSE_MODEL_ID,
        workerPath: isPackaged
          ? path.join(resourcesPath, 'app.asar.unpacked', 'subtitle-sensevoice-worker.js')
          : path.join(appDir, 'subtitle-sensevoice-worker.js'),
        workerData: {
          modelDir: isPackaged
            ? path.join(resourcesPath, 'sensevoice', 'models', 'sense-voice')
            : path.join(appDir, 'sensevoice', 'models', 'sense-voice')
        }
      }
    }
    return {
      label: ENGINE_LABELS.whisper,
      model: WHISPER_MODEL_ID,
      workerPath: isPackaged
        ? path.join(resourcesPath, 'app.asar.unpacked', 'subtitle-whisper-worker.js')
        : path.join(appDir, 'subtitle-whisper-worker.js'),
      workerData: {
        modelRoot: isPackaged
          ? path.join(resourcesPath, 'whisper', 'models')
          : path.join(appDir, 'whisper', 'models'),
        modelId: WHISPER_MODEL_ID
      }
    }
  }

  function makeSlot(kind) {
    return {
      kind,
      worker: null,
      ready: false,
      loading: false,
      error: '',
      restartTimer: null,
      restartAttempts: 0,
      generation: 0,
      pending: new Map(),
      reqSeq: 0,
      watchdogRestarts: 0,
      lastWatchdogAt: 0
    }
  }

  const slots = {
    sensevoice: makeSlot('sensevoice'),
    whisper: makeSlot('whisper'),
    external: Object.assign(makeSlot('external'), { ready: true })
  }

  function log(message) {
    try {
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
        fs.writeFileSync(logPath, '')
      }
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`)
    } catch (error) { /* ignore log errors */ }
  }
  translationLogger = log

  function emit(event, payload) {
    try {
      if (typeof sendToRenderer === 'function') sendToRenderer(event, payload)
    } catch (error) { /* ignore */ }
  }

  function resolveEngineName(rawConfig) {
    const config = sanitizeSubtitleConfig(rawConfig || getConfig(), DEFAULT_SUBTITLE_CONFIG)
    if (!isLocalAsrSupported()) return 'external'
    const pref = config.engine || 'auto'
    const language = config.sourceLanguage || 'auto'
    const sense = slots.sensevoice
    const whisper = slots.whisper

    if (pref === 'external') return 'external'
    if (pref === 'accurate') {
      if (whisper.error && !whisper.loading && sense.ready) return 'sensevoice'
      return 'whisper'
    }
    if (!SENSE_LANGUAGES.has(language)) return 'whisper'
    if (pref === 'realtime') {
      if (sense.error && !sense.loading && whisper.ready) return 'whisper'
      return 'sensevoice'
    }
    // auto: prefer SenseVoice; fall back to Whisper when SenseVoice failed or language unsupported
    if (sense.error && !sense.loading && whisper.ready) return 'whisper'
    return 'sensevoice'
  }

  function getStatus() {
    const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
    const localAsr = isLocalAsrSupported()
    const capture = getSubtitleCaptureAvailability(config, process.platform)
    const engine = localAsr ? (sessionEngine || resolveEngineName(config)) : 'external'
    const slot = localAsr ? (slots[engine] || slots.sensevoice) : slots.external
    const info = slotInfo(engine)
    return {
      available: localAsr ? true : capture.available,
      loading: localAsr ? slot.loading : false,
      ready: localAsr ? slot.ready : capture.available,
      error: localAsr ? slot.error : capture.error,
      active,
      translationEnabled: isTranslationEnabled(config),
      engine,
      model: info.label,
      worker: info.model,
      language: sessionLanguage || 'auto',
      targetLanguage: targetLanguageOf(config),
      ttsEnabled: config.ttsEnabled === true,
      platform: process.platform,
      externalOnly: !localAsr,
      captureExperimental: !localAsr,
      smartTurn: semanticTurn.status(),
      engines: {
        sensevoice: {
          ready: localAsr && slots.sensevoice.ready,
          loading: localAsr && slots.sensevoice.loading,
          error: localAsr ? slots.sensevoice.error : '仅 Windows 内置本地识别模型'
        },
        whisper: {
          ready: localAsr && slots.whisper.ready,
          loading: localAsr && slots.whisper.loading,
          error: localAsr ? slots.whisper.error : '仅 Windows 内置本地识别模型'
        },
        external: { ready: true, loading: false, error: '' }
      }
    }
  }

  function emitStatus() {
    emit('subtitle-status', getStatus())
  }

  function rejectSlotPending(slot, error) {
    for (const [id, item] of slot.pending) {
      clearTimeout(item.timer)
      slot.pending.delete(id)
      item.reject(error)
    }
  }

  function resolveWaiters() {
    for (const waiter of Array.from(readyWaiters)) {
      const slot = slots[waiter.kind]
      if (slot.ready) {
        clearTimeout(waiter.timer)
        readyWaiters.delete(waiter)
        waiter.resolve(true)
      } else if (slot.error && !slot.loading) {
        clearTimeout(waiter.timer)
        readyWaiters.delete(waiter)
        waiter.reject(new Error(slot.error))
      }
    }
  }

  function scheduleRestart(kind) {
    const slot = slots[kind]
    if (stopping || slot.restartTimer) return
    if (slot.restartAttempts >= ASR_MAX_WORKER_RESTARTS) {
      slot.error = slot.error || (slotInfo(kind).label + ' 多次启动失败')
      log(`${kind} restart limit reached`)
      emitStatus()
      return
    }
    slot.restartAttempts += 1
    const delay = Math.min(8000, 1500 * slot.restartAttempts)
    slot.restartTimer = setTimeout(() => {
      slot.restartTimer = null
      if (!stopping) spawnSlot(kind)
    }, delay)
  }

  // Watchdog: a worker can accept a request and then hang forever (sherpa /
  // onnxruntime native deadlock). A request or model-load timeout must actually
  // recycle the child process instead of leaving the queue blocked forever.
  function watchdogRestartSlot(kind, reason) {
    const slot = slots[kind]
    if (stopping || !slot.worker) return
    const now = Date.now()
    if (now - slot.lastWatchdogAt > 5 * 60 * 1000) slot.watchdogRestarts = 0
    slot.lastWatchdogAt = now
    const label = slotInfo(kind).label
    if (slot.watchdogRestarts >= ASR_MAX_WORKER_RESTARTS) {
      const message = label + ' 多次无响应，已停止自动重启（请重启应用或切换识别引擎）'
      slot.error = message
      const target = slot.worker
      slot.worker = null
      slot.generation += 1
      slot.ready = false
      slot.loading = false
      try { target.terminate() } catch (error) { /* ignore */ }
      rejectSlotPending(slot, new Error(message))
      resolveWaiters()
      emitStatus()
      log(`${kind} watchdog limit reached: ${reason || ''}`)
      return
    }
    slot.watchdogRestarts += 1
    slot.restartAttempts = 0
    const message = label + (reason ? ` ${reason}` : ' 无响应，已由看门狗重启')
    slot.error = message
    const target = slot.worker
    slot.worker = null
    slot.generation += 1
    slot.ready = false
    slot.loading = false
    try { target.terminate() } catch (error) { /* ignore */ }
    rejectSlotPending(slot, new Error(message))
    resolveWaiters()
    emitStatus()
    log(`${kind} watchdog restart #${slot.watchdogRestarts}: ${reason || 'no response'}`)
    scheduleRestart(kind)
  }

  function handleSlotMessage(kind, message) {
    if (!message || typeof message !== 'object') return
    const slot = slots[kind]
    if (message.type === 'ready') {
      slot.ready = true
      slot.loading = false
      slot.error = ''
      slot.restartAttempts = 0
      log(`${kind} ready model=${message.modelId || ''} loadMs=${message.loadMs || 0}${message.languageDetection !== undefined ? ' langDetect=' + message.languageDetection : ''}${message.numThreads ? ' threads=' + message.numThreads : ''}`)
      resolveWaiters()
      emitStatus()
      return
    }
    if (message.type === 'error') {
      slot.ready = false
      slot.loading = false
      slot.error = (kind === 'sensevoice' ? 'SenseVoice 模型加载失败：' : 'Whisper 模型加载失败：') + String(message.error || '未知错误')
      log(`${kind} error ${message.error}`)
      rejectSlotPending(slot, new Error(slot.error))
      resolveWaiters()
      emitStatus()
      scheduleRestart(kind)
      return
    }
    if (message.type === 'result') {
      const item = slot.pending.get(message.id)
      if (!item) return
      slot.pending.delete(message.id)
      clearTimeout(item.timer)
      slot.watchdogRestarts = 0
      if (message.error) item.reject(new Error(message.error))
      else item.resolve(message)
    }
  }

  function handleSlotGone(kind, generation, error) {
    const slot = slots[kind]
    if (generation !== slot.generation) return
    slot.generation += 1
    slot.worker = null
    slot.ready = false
    slot.loading = false
    if (stopping) return
    if (error) slot.error = slotInfo(kind).label + ' 运行出错：' + String((error && error.message) || error)
    else if (!slot.error) slot.error = slotInfo(kind).label + ' 已退出'
    log(`${kind} gone: ${slot.error}`)
    rejectSlotPending(slot, new Error(slot.error))
    resolveWaiters()
    emitStatus()
    scheduleRestart(kind)
  }

  function spawnSlot(kind) {
    const slot = slots[kind]
    if (stopping || slot.worker) return
    const info = slotInfo(kind)
    slot.loading = true
    slot.ready = false
    slot.error = ''
    const generation = ++slot.generation
    emitStatus()
    let instance
    try {
      // One isolated child process per ASR engine: sherpa-onnx and
      // onnxruntime-node ship different onnxruntime.dll builds that cannot
      // coexist inside one Windows process.
      const child = fork(info.workerPath, [], {
        env: Object.assign({}, process.env, {
          TV_ATLAS_WORKER_DATA: JSON.stringify(info.workerData || {})
        }),
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'ignore', 'ipc']
      })
      instance = {
        postMessage: message => {
          try {
            if (child.connected) child.send(message)
          } catch (error) { /* child exited */ }
        },
        on: (event, handler) => {
          child.on(event, (...args) => handler(...args))
        },
        terminate: () => {
          try { child.kill() } catch (error) { /* ignore */ }
        }
      }
    } catch (error) {
      slot.loading = false
      slot.error = info.label + ' 启动失败：' + String((error && error.message) || error)
      log(`${kind} spawn failed ${slot.error} path=${info.workerPath}`)
      emitStatus()
      scheduleRestart(kind)
      return
    }
    slot.worker = instance
    instance.on('message', message => {
      if (generation === slot.generation) handleSlotMessage(kind, message)
    })
    instance.on('error', error => {
      handleSlotGone(kind, generation, error)
    })
    instance.on('exit', code => {
      if (generation !== slot.generation) return
      if (stopping) {
        if (slot.worker === instance) slot.worker = null
        slot.ready = false
        slot.loading = false
        return
      }
      if (slot.worker === instance) slot.worker = null
      if (slot.ready) slot.error = info.label + ` 已退出 (${code})`
      handleSlotGone(kind, generation, null)
    })
  }

  async function warmTranslationCache() {
    try {
      const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
      const warmed = await translationCacheStore.warm(config)
      if (warmed && warmed.loaded > 0) {
        log(`translation cache preloaded entries=${warmed.loaded} memory=${warmed.memoryEntries} layer=sqlite`)
      }
    } catch (error) {
      log('translation cache preload failed: ' + ((error && error.message) || error))
    }
  }

  function start() {
    if (stopping) return
    void warmTranslationCache()
    if (process.platform !== 'win32') return
    void semanticTurn.load()
    spawnSlot('sensevoice')
    spawnSlot('whisper')
  }

  function stop() {
    stopping = true
    active = false
    sessionId += 1
    abortAllTranslations()
    whisperQueue = []
    for (const waiter of readyWaiters) {
      clearTimeout(waiter.timer)
      waiter.reject(new Error('应用正在退出'))
    }
    readyWaiters.clear()
    for (const kind of Object.keys(slots)) {
      const slot = slots[kind]
      clearTimeout(slot.restartTimer)
      slot.restartTimer = null
      rejectSlotPending(slot, new Error('应用正在退出'))
      if (slot.worker) {
        const target = slot.worker
        slot.worker = null
        try { target.terminate() } catch (error) { /* ignore */ }
      }
      slot.ready = false
      slot.loading = false
      slot.generation += 1
      slot.pending.clear()
    }
    clearPendingEndpoint(vad)
    vad = createVadState()
    try { semanticTurn.close() } catch (error) { /* ignore */ }
    try { translationCacheStore.close() } catch (error) { /* ignore */ }
  }

  function waitForReady(kind, timeoutMs) {
    const slot = slots[kind]
    if (slot.ready) return Promise.resolve(true)
    if (slot.error && !slot.loading) return Promise.reject(new Error(slot.error))
    if (!slot.worker && !slot.loading) {
      return Promise.reject(new Error(slot.error || (slotInfo(kind).label + ' 未启动')))
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        kind,
        resolve,
        reject,
        timer: setTimeout(() => {
          readyWaiters.delete(waiter)
          const message = slot.error || (slotInfo(kind).label + ' 加载超时')
          if (!slot.ready && !stopping) watchdogRestartSlot(kind, '加载超时，已由看门狗重启')
          reject(new Error(message))
        }, timeoutMs || ASR_READY_TIMEOUT_MS)
      }
      readyWaiters.add(waiter)
    })
  }

  function requestSlot(slot, type, extra, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!slot.worker || !slot.ready) {
        reject(new Error(slot.error || '识别引擎尚未就绪'))
        return
      }
      const id = ++slot.reqSeq
      const timer = setTimeout(() => {
        if (!slot.pending.has(id)) return
        slot.pending.delete(id)
        const message = '语音识别超时'
        reject(new Error(message))
        if (!stopping) watchdogRestartSlot(slot.kind, '识别请求超时，已由看门狗重启')
      }, timeoutMs || ASR_REQUEST_TIMEOUT_MS)
      slot.pending.set(id, { resolve, reject, timer })
      try {
        slot.worker.postMessage(Object.assign({ type, id }, extra))
      } catch (error) {
        clearTimeout(timer)
        slot.pending.delete(id)
        reject(error)
      }
    })
  }

  function abortAllTranslations() {
    for (const utt of utterances.values()) {
      if (utt.translateController) {
        try { utt.translateController.abort() } catch (error) { /* ignore */ }
        utt.translateController = null
      }
      utt.translationInFlight = false
      cleanupSpeculativeTranslation(utt)
    }
    utterances = new Map()
    whisperQueue = []
  }

  function resetSession() {
    sessionId += 1
    sessionEngine = ''
    sessionLanguage = ''
    previousPair = null
    lastSource = ''
    abortAllTranslations()
    vad = createVadState()
    emitStatus()
  }

  function createUtterance(engine) {
    const utt = {
      id: `${sessionId}-${++utteranceSeq}`,
      epoch: sessionId,
      engine,
      startedAt: Date.now(),
      language: sessionLanguage || '',
      lastHypothesis: '',
      committedText: '',
      displayedText: '',
      translatingSource: '',
      partialTranslation: '',
      partialDone: false,
      partialDraft: false,
      partialTranslateStartedAt: 0,
      partialFailedSource: '',
      partialCacheSeq: 0,
      lastEmittedTranslation: '',
      translationInFlight: false,
      translateController: null,
      partialInFlight: false,
      finalRequested: false,
      finalTranslationStarted: false,
      finalDone: false,
      finalText: '',
      speculative: null,
      durationMs: 0,
      musicPreview: false,
      musicMode: false,
      musicHits: 0,
      discarded: false
    }
    utterances.set(utt.id, utt)
    return utt
  }

  function currentVadSettings() {
    const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
    const engine = sessionEngine || resolveEngineName(config)
    return engine === 'sensevoice' ? REALTIME_VAD : ACCURATE_VAD
  }

  function emitOriginal(utt, text, final) {
    emit('subtitle-original', {
      id: utt.id,
      original: text,
      stableOriginal: utt.committedText || '',
      language: utt.language || sessionLanguage || '',
      final: Boolean(final),
      ts: Date.now()
    })
  }

  function emitTranslation(utt, translation, extra) {
    if (utt) utt.lastEmittedTranslation = String(translation || '')
    const payload = Object.assign({
      id: utt.id,
      translation,
      targetLanguage: targetLanguageOf(getConfig()),
      translated: false,
      done: false,
      error: '',
      ts: Date.now()
    }, extra || {})
    emit('subtitle-translation', payload)
  }

  function discardUtterance(utt) {
    if (!utt || utt.discarded) return
    utt.discarded = true
    utt.finalDone = true
    cleanupSpeculativeTranslation(utt)
    if (utt.translateController) {
      try { utt.translateController.abort() } catch (error) { /* ignore */ }
      utt.translateController = null
    }
    utt.translationInFlight = false
    utterances.delete(utt.id)
    if (active && utt.epoch === sessionId) {
      emit('subtitle-result', {
        id: utt.id,
        discard: true,
        final: false,
        ts: Date.now()
      })
    }
  }

  function emitMusicPreview(utt) {
    if (!active || utt.epoch !== sessionId || utt.finalDone || utt.finalRequested) return
    if (utt.musicPreview) return
    abortPartialTranslation(utt)
    utt.musicPreview = true
    utt.musicMode = true
    log(`music preview after ${utt.musicHits || 0} partial hits`)
    emit('subtitle-original', {
      id: utt.id,
      original: MUSIC_LABEL,
      stableOriginal: MUSIC_LABEL,
      language: '',
      final: false,
      music: true,
      ts: Date.now()
    })
  }

  function finishMusicUtterance(utt) {
    if (!active || utt.epoch !== sessionId || utt.finalDone) return
    utt.finalDone = true
    utt.finalRequested = true
    cleanupSpeculativeTranslation(utt)
    if (utt.translateController) {
      try { utt.translateController.abort() } catch (abortError) { /* ignore */ }
      utt.translateController = null
    }
    utt.translationInFlight = false
    previousPair = null
    log(`music detected duration=${Math.round(utt.durationMs || 0)}ms id=${utt.id}`)
    emit('subtitle-result', {
      id: utt.id,
      original: MUSIC_LABEL,
      translation: MUSIC_LABEL,
      translated: true,
      error: '',
      language: '',
      final: true,
      music: true,
      ts: Date.now()
    })
    utterances.delete(utt.id)
  }

  function dictionaryAllowedFor(config) {
    return config && config.dictionaryEnabled !== false && targetLanguageOf(config) === 'zh-Hans'
  }

  function abortPendingTranslations() {
    for (const utt of utterances.values()) {
      if (utt.translateController) {
        try { utt.translateController.abort() } catch (error) { /* ignore */ }
        utt.translateController = null
      }
      utt.translationInFlight = false
      utt.partialInFlight = false
      cleanupSpeculativeTranslation(utt)
    }
  }

  function finishUtteranceResult(utt, original, translation, translated, error) {
    if (utt.finalDone) return
    utt.finalDone = true
    cleanupSpeculativeTranslation(utt)
    if (utt.translateController) {
      try { utt.translateController.abort() } catch (abortError) { /* ignore */ }
      utt.translateController = null
    }
    utt.translationInFlight = false
    const safeTranslation = translation || original
    emit('subtitle-result', {
      id: utt.id,
      original,
      translation: safeTranslation,
      translated: Boolean(translated),
      error: error || '',
      language: utt.language || sessionLanguage || '',
      targetLanguage: targetLanguageOf(getConfig()),
      final: true,
      ts: Date.now()
    })
    utterances.delete(utt.id)
  }

  function cleanupSpeculativeTranslation(utt) {
    if (!utt || !utt.speculative) return
    const spec = utt.speculative
    spec.aborted = true
    if (spec.controller) {
      try { spec.controller.abort() } catch (error) { /* ignore */ }
      spec.controller = null
    }
    utt.speculative = null
  }

  function abortPartialTranslation(utt) {
    if (utt.translateController) {
      try { utt.translateController.abort() } catch (error) { /* ignore */ }
      utt.translateController = null
    }
    utt.translationInFlight = false
  }

  // Start translating the latest partial hypothesis while the final SenseVoice
  // decode is still running. If the final transcript matches this hypothesis
  // (ignoring whitespace/punctuation), finalize reuses the translation without
  // waiting for a second request; otherwise it aborts and translates the final.
  function startSpeculativeTranslation(utt) {
    if (!utt || utt.finalDone || utt.discarded || utt.musicMode || utt.musicPreview) return
    const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
    if (!isTranslationEnabled(config)) return
    const candidate = String(utt.lastHypothesis || utt.committedText || '').trim()
    if (!candidate || !isUsefulPreviewSource(candidate)) return
    if (isTargetPassThrough(candidate, utt.language, config)) return
    // Known short phrases do not need a speculative API request (zh-Hans only).
    const specDictHit = dictionaryAllowedFor(config) ? translationDictionary.lookup(candidate, { lang: utt.language }) : null
    if (specDictHit) {
      utt.speculative = {
        source: candidate,
        translation: specDictHit.translation,
        done: true,
        error: '',
        controller: null,
        startedAt: Date.now(),
        aborted: false,
        layer: specDictHit.layer,
        promise: Promise.resolve(specDictHit.translation)
      }
      return
    }
    if (utt.partialDone && utt.partialTranslation &&
        canReuseSpeculativeTranslation(utt.translatingSource, candidate, utt.partialTranslation)) {
      utt.speculative = {
        source: candidate,
        translation: utt.partialTranslation,
        done: true,
        error: '',
        controller: null,
        startedAt: Date.now(),
        aborted: false,
        promise: Promise.resolve(utt.partialTranslation)
      }
      return
    }
    const controller = new AbortController()
    const startedAt = Date.now()
    const spec = {
      source: candidate,
      translation: '',
      done: false,
      error: '',
      controller,
      startedAt,
      aborted: false,
      promise: null
    }
    const glossaryHash = translationDictionary.getGlossaryHash()
    const specCacheKey = translationCacheKey(config, candidate, glossaryHash)
    // 1.3.1: cache-first even for the speculative request. Repeated lines
    // (replay, looped video, or a cached partial) must not trigger another LLM
    // call just because the endpoint fires before the final ASR decode.
    spec.promise = (async () => {
      let cachedEntry = null
      try {
        cachedEntry = await lookupTranslationCache(specCacheKey, candidate, config)
      } catch (error) {
        log('translate speculative cache lookup failed: ' + ((error && error.message) || error))
      }
      if (spec.aborted) return ''
      if (cachedEntry && cachedEntry.translation) {
        spec.translation = cachedEntry.translation
        spec.done = true
        log(`translate speculative cache hit chars=${candidate.length} layer=${cachedEntry.layer} model=${config.model}`)
        return cachedEntry.translation
      }
      return runSharedTranslation(specCacheKey, candidate, config, previousPair, 15000, {
        signal: controller.signal,
        onEvent: event => {
          if (event && event.type === 'join') log(`translate speculative shared join chars=${candidate.length}`)
        }
      })
    })()
      .then(translation => {
        if (spec.aborted) return ''
        if (!spec.done) {
          spec.translation = translation
          spec.done = true
          log(`translate speculative ok total=${Date.now() - startedAt}ms model=${config.model} chars=${candidate.length}`)
        }
        return translation
      })
      .catch(error => {
        if (error && error.name === 'AbortError') return ''
        spec.error = String((error && error.message) || error)
        spec.done = true
        log('translate speculative failed: ' + spec.error)
        return ''
      })
    utt.speculative = spec
  }

  async function maybeStartPartialTranslation(utt) {
    if (!active || utt.epoch !== sessionId || utt.finalRequested || utt.finalDone) return
    if (utt.musicMode) return
    const committed = utt.committedText
    const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
    if (!isTranslationEnabled(config)) return
    const glossaryHash = translationDictionary.getGlossaryHash()

    if (isTargetPassThrough(committed, utt.language, config)) {
      if (committed === utt.translatingSource && utt.partialDone) return
      utt.translatingSource = committed
      utt.partialTranslation = committed
      utt.partialDone = true
      if (committed !== utt.lastEmittedTranslation) {
        emitTranslation(utt, committed, { translated: true, done: false })
      }
      return
    }

    // 1.2.5: in early mode (default), also translate an unpunctuated
    // LocalAgreement committed prefix as a draft so continuous Korean/
    // Japanese speech gets captions before the sentence ends. In clause mode
    // only already-closed clauses (or the long fallback) are sent.
    const preview = previewTranslationSourceFor(committed, config)
    const source = preview.source
    const isDraft = preview.draft
    if (!source || !isUsefulPreviewSource(source)) return

    // At most one early draft per utterance: it removes the initial wait for
    // Korean/Japanese, while repeated half-prefix drafts caused wrong guesses
    // and flicker (2.8s A/B produced ~10 translation requests for 7s of
    // speech). Once a draft has started, further unpunctuated draft updates
    // wait for the final translation (a closed clause still upgrades).
    if (isDraft && utt.partialDraft && utt.translatingSource && utt.translatingSource !== source) return

    // 1.2.6: bundled phrase pack + user glossary answer short known lines
    // locally, skipping both the KV cache lookup and the API request.
    const dictHit = dictionaryAllowedFor(config) ? translationDictionary.lookup(source, { lang: utt.language }) : null
    if (dictHit) {
      if (utt.translationInFlight) abortPartialTranslation(utt)
      const alreadySame = utt.translatingSource === source && utt.partialDone &&
        utt.partialTranslation === dictHit.translation && utt.partialDraft === isDraft
      utt.translatingSource = source
      utt.partialTranslation = dictHit.translation
      utt.partialDone = true
      utt.partialDraft = isDraft
      utt.partialFailedSource = ''
      utt.partialTranslateStartedAt = Date.now()
      if (!alreadySame) {
        log(`translate partial dictionary hit mode=${isDraft ? 'draft' : 'clause'} layer=${dictHit.layer} chars=${source.length} matched="${String(dictHit.matched || '').slice(0, 40)}"`)
      }
      if (dictHit.translation !== utt.lastEmittedTranslation) {
        emitTranslation(utt, dictHit.translation, { translated: false, done: false, provisional: Boolean(isDraft) })
      }
      return
    }

    const cacheKey = translationCacheKey(config, source, glossaryHash)
    const lookupSeq = (utt.partialCacheSeq || 0) + 1
    utt.partialCacheSeq = lookupSeq
    let cachedEntry = null
    try {
      cachedEntry = await lookupTranslationCache(
        cacheKey,
        source,
        config,
        isDraft ? { memoryOnly: true } : undefined
      )
    } catch (error) {
      log('translate partial cache lookup failed: ' + ((error && error.message) || error))
    }
    if (utt.partialCacheSeq !== lookupSeq || !active || utt.epoch !== sessionId ||
        utt.finalRequested || utt.finalDone || utt.musicMode) return
    if (!isTranslationEnabled(sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG))) return
    const latestPreview = previewTranslationSourceFor(utt.committedText, config)
    if (latestPreview.source !== source) {
      if (latestPreview.source && isUsefulPreviewSource(latestPreview.source)) void maybeStartPartialTranslation(utt)
      return
    }
    const cached = cachedEntry && cachedEntry.translation ? cachedEntry.translation : ''
    if (cached) {
      if (utt.translationInFlight) abortPartialTranslation(utt)
      const alreadySame = utt.translatingSource === source && utt.partialDone &&
        utt.partialTranslation === cached && utt.partialDraft === isDraft
      utt.translatingSource = source
      utt.partialTranslation = cached
      utt.partialDone = true
      utt.partialDraft = isDraft
      utt.partialFailedSource = ''
      utt.partialTranslateStartedAt = Date.now()
      if (!alreadySame) log(`translate partial cache hit mode=${isDraft ? 'draft' : 'clause'} chars=${source.length} layer=${cachedEntry.layer} model=${config.model}`)
      if (cached !== utt.lastEmittedTranslation) {
        emitTranslation(utt, cached, { translated: false, done: false, provisional: Boolean(isDraft) })
      }
      return
    }

    if (utt.translationInFlight) {
      if (source === utt.translatingSource) return
      if (!hasUsefulPartialIncrement(utt.translatingSource, source)) return
      if (!utt.partialTranslation) return
      if (Date.now() - (utt.partialTranslateStartedAt || 0) < PARTIAL_SUPERSEDE_MIN_AGE_MS) return
      const oldSource = utt.translatingSource
      abortPartialTranslation(utt)
      log(`translate partial supersede oldChars=${oldSource.length} newChars=${source.length}`)
    } else if (source === utt.translatingSource) {
      if (utt.partialDone || utt.partialTranslation) return
      if (utt.partialFailedSource === source) return
    } else if (utt.translatingSource && utt.partialTranslation &&
               !hasUsefulPartialIncrement(utt.translatingSource, source)) {
      return
    }

    utt.translationInFlight = true
    utt.translatingSource = source
    utt.partialDone = false
    utt.partialDraft = isDraft
    utt.partialFailedSource = ''
    utt.partialTranslateStartedAt = Date.now()
    const controller = new AbortController()
    utt.translateController = controller
    const startedAt = Date.now()
    let firstAt = 0
    let lastEmitAt = 0

    runSharedTranslation(cacheKey, source, config, previousPair, 15000, {
      signal: controller.signal,
      onEvent: event => {
        if (event && event.type === 'join') log(`translate partial shared join mode=${isDraft ? 'draft' : 'clause'} chars=${source.length}`)
      },
      onDelta: accumulated => {
        if (controller.signal.aborted || !active || utt.epoch !== sessionId || utt.finalRequested || utt.finalDone) return
        if (!firstAt) firstAt = Date.now()
        utt.partialTranslation = accumulated
        const now = Date.now()
        if (now - lastEmitAt >= 60 && accumulated !== utt.lastEmittedTranslation) {
          lastEmitAt = now
          emitTranslation(utt, accumulated, { translated: false, done: false, provisional: Boolean(isDraft) })
        }
      }
    }).then(translation => {
      if (controller.signal.aborted || utt.translateController !== controller) return
      if (!active || utt.epoch !== sessionId || utt.finalRequested || utt.finalDone) return
      const persist = !isDraft && isPersistableCacheSource(source)
      void translationCacheStore.store(
        cacheKey,
        translation,
        translationCacheMeta(config, source),
        config,
        persist ? undefined : { memoryOnly: true }
      ).catch(error => log('translate partial cache store failed: ' + ((error && error.message) || error)))
      utt.partialTranslation = translation
      utt.partialDone = true
      utt.partialDraft = isDraft
      if (translation !== utt.lastEmittedTranslation) {
        emitTranslation(utt, translation, { translated: false, done: false, provisional: Boolean(isDraft) })
      }
      log(`translate partial ok mode=${isDraft ? 'draft' : 'clause'} total=${Date.now() - startedAt}ms first=${firstAt ? firstAt - startedAt : 0}ms model=${config.model} chars=${source.length}`)
    }).catch(error => {
      if (error && error.name === 'AbortError') return
      if (controller.signal.aborted || utt.translateController !== controller) return
      if (!active || utt.epoch !== sessionId || utt.finalRequested || utt.finalDone) return
      utt.partialFailedSource = source
      log(`translate partial failed mode=${isDraft ? 'draft' : 'clause'}: ` + ((error && error.message) || error))
    }).finally(() => {
      if (utt.translateController === controller) {
        utt.translateController = null
        utt.translationInFlight = false
      }
      const nextPreview = previewTranslationSourceFor(utt.committedText, config).source
      if (active && utt.epoch === sessionId && !utt.finalRequested && !utt.finalDone &&
          utt.committedText.length >= 2 && nextPreview && nextPreview !== utt.translatingSource) {
        setTimeout(() => {
          if (active && utt.epoch === sessionId && !utt.finalRequested && !utt.finalDone) {
            void maybeStartPartialTranslation(utt)
          }
        }, 0)
      }
    })
  }

  function finalizeUtteranceText(utt, text, language) {
    void finalizeUtteranceTextAsync(utt, text, language).catch(error => {
      log('translate final error: ' + ((error && error.message) || error))
    })
  }

  async function finalizeUtteranceTextAsync(utt, text, language) {
    if (!active || utt.epoch !== sessionId || utt.finalDone || utt.finalTranslationStarted) return
    utt.finalTranslationStarted = true
    utt.finalRequested = true
    utt.partialCacheSeq = (utt.partialCacheSeq || 0) + 1
    abortPartialTranslation(utt)
    const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
    if (!isTranslationEnabled(config)) {
      previousPair = null
      lastSource = text
      finishUtteranceResult(utt, text, '', false, '')
      return
    }
    if (isTargetPassThrough(text, language, config)) {
      previousPair = { source: text, translation: text }
      lastSource = text
      finishUtteranceResult(utt, text, text, true, '')
      return
    }

    // Same source seen before (repeat line, looped video, or a finished
    // partial clause): reuse cached translation without another API request.
    // 1.2.6: first try the offline phrase pack/glossary, then the KV cache.
    const dictHit = dictionaryAllowedFor(config) ? translationDictionary.lookup(text, { lang: language }) : null
    if (dictHit) {
      previousPair = { source: text, translation: dictHit.translation }
      lastSource = text
      log(`translate final dictionary hit layer=${dictHit.layer} chars=${text.length} matched="${String(dictHit.matched || '').slice(0, 40)}"`)
      finishUtteranceResult(utt, text, dictHit.translation, true, '')
      return
    }
    const finalCacheKey = translationCacheKey(config, text, translationDictionary.getGlossaryHash())
    const persistFinal = isPersistableCacheSource(text)
    const finalStoreOptions = persistFinal ? undefined : { memoryOnly: true }
    let cachedEntry = null
    try {
      cachedEntry = await lookupTranslationCache(finalCacheKey, text, config)
    } catch (error) {
      log('translate final cache lookup failed: ' + ((error && error.message) || error))
    }
    if (!active || utt.epoch !== sessionId || utt.finalDone || utt.discarded) return
    if (!isTranslationEnabled(sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG))) {
      previousPair = null
      lastSource = text
      finishUtteranceResult(utt, text, '', false, '')
      return
    }
    const cachedFinal = cachedEntry && cachedEntry.translation ? cachedEntry.translation : ''
    if (cachedFinal) {
      previousPair = { source: text, translation: cachedFinal }
      lastSource = text
      log(`translate final cache hit chars=${text.length} layer=${cachedEntry.layer} model=${config.model}`)
      finishUtteranceResult(utt, text, cachedFinal, true, '')
      return
    }

    // If a speculative translation was started when the utterance ended and
    // the final ASR text matches its source (ignoring punctuation/whitespace),
    // reuse it and avoid a second final translation request.
    const speculative = utt.speculative
    if (speculative && normalizeComparableSource(speculative.source) === normalizeComparableSource(text)) {
      if (!speculative.done && speculative.promise) {
        try { await speculative.promise } catch (error) { /* handled below */ }
      }
      if (!active || utt.epoch !== sessionId || utt.finalDone || utt.discarded) return
      if (!isTranslationEnabled(sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG))) {
        previousPair = null
        lastSource = text
        finishUtteranceResult(utt, text, '', false, '')
        return
      }
      const specTranslation = speculative.done ? speculative.translation : ''
      if (canReuseSpeculativeTranslation(speculative.source, text, specTranslation)) {
        void translationCacheStore.store(finalCacheKey, specTranslation, translationCacheMeta(config, text), config, finalStoreOptions)
          .catch(error => log('translate final cache store failed: ' + ((error && error.message) || error)))
        previousPair = { source: text, translation: specTranslation }
        lastSource = text
        log(`translate final speculative reused total=${Date.now() - speculative.startedAt}ms model=${config.model} chars=${text.length}`)
        finishUtteranceResult(utt, text, specTranslation, true, '')
        return
      }
    }
    // No speculative reuse possible (different text or failed request):
    // cancel the in-flight speculative request so it cannot compete with the
    // authoritative final translation request.
    cleanupSpeculativeTranslation(utt)

    // If the stable partial prefix already covered this exact final text
    // (ignoring punctuation/whitespace differences), reuse its finished
    // translation instead of paying for a duplicate final request.
    const reusePartial = canReusePartialTranslation(utt.translatingSource, text, utt.partialDone, utt.partialTranslation)
    if (reusePartial) {
      // The partial may have been a memory-only early draft; persist the
      // authoritative final under the final cache key so a repeated line can
      // hit SQLite next time.
      void translationCacheStore.store(finalCacheKey, utt.partialTranslation, translationCacheMeta(config, text), config, finalStoreOptions)
        .catch(error => log('translate final cache store failed: ' + ((error && error.message) || error)))
      previousPair = { source: text, translation: utt.partialTranslation }
      lastSource = text
      log(`translate final reused partial chars=${text.length}`)
      finishUtteranceResult(utt, text, utt.partialTranslation, true, '')
      return
    }

    utt.translationInFlight = true
    const controller = new AbortController()
    utt.translateController = controller
    const startedAt = Date.now()
    let firstAt = 0
    let lastEmitAt = 0

    runSharedTranslation(finalCacheKey, text, config, previousPair, 15000, {
      signal: controller.signal,
      onEvent: event => {
        if (event && event.type === 'join') log(`translate final shared join chars=${text.length}`)
      },
      onDelta: accumulated => {
        if (controller.signal.aborted || !active || utt.epoch !== sessionId || utt.finalDone) return
        if (!firstAt) firstAt = Date.now()
        utt.partialTranslation = accumulated
        const now = Date.now()
        if (now - lastEmitAt >= 50 && accumulated !== utt.lastEmittedTranslation) {
          lastEmitAt = now
          emitTranslation(utt, accumulated, { translated: false, done: false })
        }
      }
    }).then(translation => {
      if (controller.signal.aborted || utt.finalDone) return
      if (!active || utt.epoch !== sessionId) return
      void translationCacheStore.store(finalCacheKey, translation, translationCacheMeta(config, text), config, finalStoreOptions)
        .catch(error => log('translate final cache store failed: ' + ((error && error.message) || error)))
      previousPair = { source: text, translation }
      lastSource = text
      log(`translate final ok total=${Date.now() - startedAt}ms first=${firstAt ? firstAt - startedAt : 0}ms model=${config.model} chars=${text.length}`)
      finishUtteranceResult(utt, text, translation, true, '')
    }).catch(error => {
      if (error && error.name === 'AbortError') {
        if (utt.finalDone) return
        if (isTranslationEnabled(sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG))) return
        if (active && utt.epoch === sessionId) finishUtteranceResult(utt, text, '', false, '')
        return
      }
      if (!active || utt.epoch !== sessionId || utt.finalDone) return
      if (!isTranslationEnabled(sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG))) {
        finishUtteranceResult(utt, text, '', false, '')
        return
      }
      const message = String((error && error.message) || error)
      log('translate final failed: ' + message)
      const fallback = utt.partialTranslation || text
      finishUtteranceResult(utt, text, fallback, Boolean(utt.partialTranslation), message)
    }).finally(() => {
      if (utt.translateController === controller) {
        utt.translateController = null
        utt.translationInFlight = false
      }
    })
  }

  function handleSensePartial(utt, result, durationMs, state) {
    utt.partialInFlight = false
    if (!active || utt.epoch !== sessionId || utt.finalRequested || utt.finalDone) return
    if (isMusicResult(result, durationMs)) {
      if (!utt.committedText && !utt.musicPreview) {
        utt.musicHits = (utt.musicHits || 0) + 1
        if (utt.musicHits >= 2) emitMusicPreview(utt)
      }
      return
    }
    utt.musicHits = 0
    const text = cleanTranscript(result.text)
    if (isNoiseTranscript(text) || text.length < 2) return
    let language = String(result.language || utt.language || '').toLowerCase()
    if (language) utt.language = language
    if (!sessionLanguage && language && text.length >= 4) sessionLanguage = language

    const previousHypothesis = utt.lastHypothesis
    utt.lastHypothesis = text
    if (previousHypothesis) {
      let agreement = longestCommonPrefix(previousHypothesis, text)
      agreement = trimAgreementBoundary(agreement, text)
      if (agreement.length > utt.committedText.length) {
        utt.committedText = agreement
      } else if (agreement && utt.committedText &&
                 /[.!?。！？…]+$/.test(utt.committedText) &&
                 agreement === utt.committedText.replace(/[.!?。！？…]+\s*$/, '').trim()) {
        // Two identical partials can both carry the ASR's automatic trailing
        // period; once the next hypothesis extends the words, drop that stale
        // period so the committed prefix can keep growing.
        utt.committedText = agreement
      }
    }

    if (text !== utt.displayedText) {
      utt.displayedText = text
      emitOriginal(utt, text, false)
    }
    // 1.2.8: SenseVoice appends punctuation to partials, so early finalize
    // now requires a strongly complete sentence (no continuation ending;
    // finite/polite ending for ja/ko) instead of punctuation alone.
    if (state && state.utterance === utt && state.speaking &&
        durationMs >= REALTIME_VAD.minSpeechMs &&
        shouldEarlyFinalizePartial(utt.committedText, text, state.silenceMs, language)) {
      log(`sense early finalize chars=${text.length} silence=${Math.round(state.silenceMs || 0)}ms total=${Math.round(durationMs || 0)}ms lang=${language || 'auto'}`)
      finishUtterance(state, false, 'early_punct')
      return
    }
    // Chinese / Cantonese sources need no translation API call: show the
    // current partial transcript immediately as the large caption.
    if (isMostlyChinese(text) && (language === 'zh' || language === 'yue' || !language)) {
      if (utt.partialTranslation !== text) {
        utt.partialTranslation = text
        emitTranslation(utt, text, { translated: true, done: false })
      }
    }
    if (utt.committedText.length >= 2) void maybeStartPartialTranslation(utt)
  }

  function handleSenseFinal(utt, result) {
    if (!active || utt.epoch !== sessionId || utt.finalDone) return
    if (result.error) {
      log('sense final failed: ' + result.error)
      if (utt.musicPreview || utt.musicMode) {
        finishMusicUtterance(utt)
        return
      }
      if (!isNoiseTranscript(utt.committedText)) {
        const fallbackLanguage = utt.language || sessionLanguage || ''
        emitOriginal(utt, utt.committedText, true)
        finalizeUtteranceText(utt, utt.committedText, fallbackLanguage)
      } else {
        discardUtterance(utt)
      }
      return
    }
    let text = cleanTranscript(result.text)
    if (isMusicResult(result, utt.durationMs)) {
      const committedUseful = utt.committedText &&
        utt.committedText.length >= 2 &&
        !isNoiseTranscript(utt.committedText) &&
        !isShortBgmHallucination(utt.committedText)
      if (!committedUseful) {
        finishMusicUtterance(utt)
        return
      }
      text = utt.committedText
    }
    if (isNoiseTranscript(text)) text = utt.committedText
    if (isNoiseTranscript(text)) {
      if (utt.musicPreview) {
        finishMusicUtterance(utt)
        return
      }
      discardUtterance(utt)
      return
    }
    let language = String(result.language || utt.language || '').toLowerCase()
    if (language) utt.language = language
    if (!sessionLanguage && language) sessionLanguage = language
    utt.finalText = text
    if (text !== utt.displayedText) {
      utt.displayedText = text
      emitOriginal(utt, text, true)
    }
    log(`sense final decode=${result.decodeMs || 0}ms chars=${text.length} lang=${language || 'auto'}${utt.musicPreview ? ' (recovered speech)' : ''}`)
    finalizeUtteranceText(utt, text, language)
  }

  function pcmToWavBuffer(int16) {
    const samples = int16 instanceof Int16Array ? int16 : new Int16Array(int16 || 0)
    const dataSize = samples.length * 2
    const buffer = Buffer.alloc(44 + dataSize)
    buffer.write('RIFF', 0, 'ascii')
    buffer.writeUInt32LE(36 + dataSize, 4)
    buffer.write('WAVE', 8, 'ascii')
    buffer.write('fmt ', 12, 'ascii')
    buffer.writeUInt32LE(16, 16)
    buffer.writeUInt16LE(1, 20)
    buffer.writeUInt16LE(1, 22)
    buffer.writeUInt32LE(16000, 24)
    buffer.writeUInt32LE(32000, 28)
    buffer.writeUInt16LE(2, 32)
    buffer.writeUInt16LE(16, 34)
    buffer.write('data', 36, 'ascii')
    buffer.writeUInt32LE(dataSize, 40)
    for (let i = 0; i < samples.length; i++) buffer.writeInt16LE(samples[i], 44 + i * 2)
    return buffer
  }

  async function readResponseTextBounded(response, maxBytes) {
    const declared = Number(response.headers && response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > maxBytes) {
      try { if (response.body && typeof response.body.cancel === 'function') await response.body.cancel() } catch (error) { /* ignore */ }
      throw new Error('外置 ASR 响应超过 1MB 上限')
    }
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let total = 0
      let text = ''
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value) continue
          total += value.byteLength || value.length || 0
          if (total > maxBytes) {
            try { await reader.cancel() } catch (error) { /* ignore */ }
            throw new Error('外置 ASR 响应超过 1MB 上限')
          }
          text += decoder.decode(value, { stream: true })
        }
        text += decoder.decode()
        return text
      } finally {
        try { reader.releaseLock() } catch (error) { /* ignore */ }
      }
    }
    const raw = await response.text()
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) throw new Error('外置 ASR 响应超过 1MB 上限')
    return raw
  }

  async function transcribeExternalPcm(pcm, config, timeoutMs = 30000, hooks = {}) {
    const options = hooks && typeof hooks === 'object' ? hooks : {}
    const checked = validateExternalAsrEndpoint(config.externalAsrUrl)
    if (!checked.ok) throw makeAsrError(checked.error, checked.errorKind)
    const endpoint = checked.endpoint
    const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch
    const wav = pcmToWavBuffer(pcm)
    const form = new FormData()
    form.append('file', new Blob([wav], { type: 'audio/wav' }), 'audio.wav')
    const model = config.externalAsrModel || 'Qwen3-ASR-0.6B'
    form.append('model', model)
    form.append('response_format', 'json')
    if (config.sourceLanguage && config.sourceLanguage !== 'auto') form.append('language', config.sourceLanguage)
    const headers = {}
    if (config.externalAsrApiKey) headers.Authorization = `Bearer ${config.externalAsrApiKey}`
    const controller = new AbortController()
    let timedOut = false
    const timeoutValue = Number(timeoutMs) > 0 ? Number(timeoutMs) : 30000
    const meta = {
      endpoint: redactUrl(endpoint),
      model,
      httpStatus: 0,
      contentType: '',
      responseBytes: 0,
      requestBytes: wav.length,
      timeoutMs: timeoutValue
    }
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutValue)
    try {
      let response
      try {
        response = await fetchImpl(endpoint, { method: 'POST', headers, body: form, signal: controller.signal })
      } catch (error) {
        if (timedOut || (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR'))) {
          throw makeAsrError(`请求超时（${timeoutValue >= 1000 ? Math.round(timeoutValue / 1000) + ' 秒' : timeoutValue + ' 毫秒'}）`, 'timeout', {
            asrMeta: meta,
            asrHint: '检查地址是否可达、服务是否已启动，或适当延长超时'
          })
        }
        const net = networkErrorDetail(error)
        throw makeAsrError(net.message, 'network', { asrMeta: meta, asrHint: net.hint })
      }
      meta.httpStatus = Number(response.status) || 0
      meta.contentType = String((response.headers && response.headers.get && response.headers.get('content-type')) || '').slice(0, 120)
      const declared = Number(response.headers && response.headers.get && response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > MAX_EXTERNAL_ASR_RESPONSE_BYTES) {
        throw makeAsrError('外置 ASR 响应超过 1MB 上限', 'response', { asrMeta: meta, asrHint: '请确认接口返回 JSON，而不是音频或 HTML 页面' })
      }
      let raw
      try {
        raw = await readResponseTextBounded(response, MAX_EXTERNAL_ASR_RESPONSE_BYTES)
      } catch (error) {
        throw makeAsrError(String((error && error.message) || '读取响应失败'), 'response', { asrMeta: meta, asrHint: '接口响应超过 1MB 上限或读取中断' })
      }
      meta.responseBytes = Buffer.byteLength(raw, 'utf8')
      if (!response.ok) {
        const snippet = redactText(raw.replace(/\s+/g, ' ').trim()).slice(0, 160)
        const classified = classifyAsrHttpStatus(meta.httpStatus)
        throw makeAsrError(`HTTP ${meta.httpStatus}${snippet ? ': ' + snippet : ''}`, classified.kind, {
          asrMeta: meta,
          asrHint: classified.hint
        })
      }
      let data = {}
      try { data = JSON.parse(raw) } catch (error) {
        throw makeAsrError('外置 ASR 返回不是有效 JSON', 'response', { asrMeta: meta, asrHint: '确认接口为 OpenAI 兼容的 /audio/transcriptions 并返回 JSON' })
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw makeAsrError('外置 ASR 返回的 JSON 结构无效', 'response', { asrMeta: meta, asrHint: '响应应为包含 text 字段的 JSON 对象' })
      }
      const text = typeof data.text === 'string'
        ? data.text
        : (typeof data.transcription === 'string' ? data.transcription : (typeof data.result === 'string' ? data.result : ''))
      const language = String(data.language || data.lang || '').toLowerCase()
      return { text, language: language === 'auto' ? '' : language, meta }
    } catch (error) {
      if (error && error.asrKind) throw error
      if (timedOut || (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR'))) {
        throw makeAsrError(`请求超时（${timeoutValue >= 1000 ? Math.round(timeoutValue / 1000) + ' 秒' : timeoutValue + ' 毫秒'}）`, 'timeout', {
          asrMeta: meta,
          asrHint: '检查地址是否可达、服务是否已启动，或适当延长超时'
        })
      }
      throw makeAsrError(redactText(String((error && error.message) || error)), 'unknown', { asrMeta: meta })
    } finally {
      clearTimeout(timer)
    }
  }

  function pumpWhisperQueue() {
    if (whisperProcessing) return
    whisperProcessing = true
    ;(async () => {
      while (active && whisperQueue.length) {
        const item = whisperQueue.shift()
        const utt = item.utt
        if (!utt || utt.epoch !== sessionId || utt.aborted) continue
        try {
          const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
          let language = config.sourceLanguage || 'auto'
          if (language === 'auto' && sessionLanguage) language = sessionLanguage
          if (utt.engine === 'external') {
            const result = await transcribeExternalPcm(item.pcm, config)
            if (!active || utt.epoch !== sessionId) continue
            const text = cleanTranscript(result.text)
            if (isExplicitMusicTranscript(text)) {
              finishMusicUtterance(utt)
              continue
            }
            if (isNoiseTranscript(text)) {
              if (text) log('skip noise transcript: ' + text.slice(0, 80))
              discardUtterance(utt)
              continue
            }
            const detectedLanguage = result.language || (language === 'auto' ? '' : language)
            if (language === 'auto' && !sessionLanguage && detectedLanguage) sessionLanguage = detectedLanguage
            utt.language = detectedLanguage || ''
            emitOriginal(utt, text, false)
            log(`external asr final chars=${text.length} lang=${detectedLanguage || 'auto'}`)
            finalizeUtteranceText(utt, text, detectedLanguage)
            continue
          }
          let result = await requestSlot(slots.whisper, 'transcribe', { pcm: item.pcm, language }, 30000)
          if (!active || utt.epoch !== sessionId) continue
          const durationMs = item.durationMs || utt.durationMs || 0
          let senseResult = null
          if (slots.sensevoice.ready && slots.sensevoice.worker) {
            try {
              senseResult = await requestSlot(slots.sensevoice, 'decode', { pcm: item.pcm, partial: false }, 15000)
            } catch (error) {
              senseResult = null
            }
          }
          if (!active || utt.epoch !== sessionId) continue
          let text = cleanTranscript(result.text)
          const rawLanguage = result.language || (language === 'auto' ? '' : language)
          let detectedLanguage = rawLanguage
          const autoSource = (config.sourceLanguage || 'auto') === 'auto'
          const senseLanguage = senseResult && senseResult.language ? String(senseResult.language).toLowerCase() : ''
          const senseText = senseResult ? cleanTranscript(senseResult.text) : ''
          let correctedFrom = ''
          if (autoSource && shouldUseSenseLanguageFallback(rawLanguage, senseLanguage, senseText)) {
            correctedFrom = rawLanguage || 'auto'
            detectedLanguage = senseLanguage
            text = senseText
            result = Object.assign({}, result, { language: senseLanguage, corrected: true })
          }
          const music = senseResult
            ? isMusicResult(senseResult, durationMs)
            : isExplicitMusicTranscript(text)
          if (music) {
            finishMusicUtterance(utt)
            continue
          }
          if (isNoiseTranscript(text)) {
            if (text) log('skip noise transcript: ' + text.slice(0, 80))
            discardUtterance(utt)
            continue
          }
          if (autoSource && !sessionLanguage && detectedLanguage) {
            const confidence = Number(result.confidence)
            const confident = result.corrected === true || !Number.isFinite(confidence) || confidence >= 1.5
            if (confident) sessionLanguage = detectedLanguage
          }
          utt.language = detectedLanguage || ''
          emitOriginal(utt, text, false)
          log(`whisper final chars=${text.length} lang=${detectedLanguage || 'auto'}${correctedFrom ? ` correctedFrom=${correctedFrom}` : ''}${Number.isFinite(Number(result.confidence)) ? ` conf=${Number(result.confidence).toFixed(2)}` : ''}${senseLanguage ? ` sense=${senseLanguage}` : ''}`)
          finalizeUtteranceText(utt, text, detectedLanguage)
        } catch (error) {
          if (active && utt.epoch === sessionId) log('whisper transcribe failed: ' + ((error && error.message) || error))
          discardUtterance(utt)
        }
      }
    })().catch(error => log('whisper pump error: ' + ((error && error.message) || error))).finally(() => {
      whisperProcessing = false
      if (active && whisperQueue.length) pumpWhisperQueue()
    })
  }

  function finishUtterance(state, carryOverTail, reason) {
    if (!state.speaking) return
    const frames = state.frames
    const utt = state.utterance
    const speechMs = state.speechMs
    const totalMs = state.totalMs
    const endReason = reason || (carryOverTail ? 'maxlen' : 'silence')
    if (utt) {
      utt.durationMs = totalMs
      utt.endReason = endReason
    }
    const vs = currentVadSettings()
    state.speaking = false
    state.frames = []
    state.silenceMs = 0
    state.speechMs = 0
    state.totalMs = 0
    state.utterance = null
    clearPendingEndpoint(state)
    state.pendingEnd = null
    state.extendedLogged = false
    state.preRoll = carryOverTail ? frames.slice(-TAIL_OVERLAP_FRAMES) : []
    if (speechMs < vs.minSpeechMs || frames.length < 2 || !utt) {
      if (utt) discardUtterance(utt)
      return
    }
    utt.finalRequested = true
    const pcm = concatFrames(frames)
    log(`utterance ${Math.round(totalMs)}ms speech=${Math.round(speechMs)}ms samples=${pcm.length} engine=${utt.engine} reason=${endReason}`)
    if (utt.engine === 'sensevoice') {
      // Start the speculative request first so it can join an in-flight
      // partial translation for the same key before we release partial's
      // waiter; aborting the partial then no longer cancels the shared HTTP
      // stream.
      startSpeculativeTranslation(utt)
      abortPartialTranslation(utt)
      requestSlot(slots.sensevoice, 'decode', { pcm, partial: false }, 30000)
        .then(result => handleSenseFinal(utt, result))
        .catch(error => {
          if (active && utt.epoch === sessionId) {
            log('sense final request failed: ' + ((error && error.message) || error))
            if (utt.musicPreview || utt.musicMode) {
              finishMusicUtterance(utt)
            } else if (!isNoiseTranscript(utt.committedText)) {
              finalizeUtteranceText(utt, utt.committedText, utt.language || sessionLanguage || '')
            } else {
              discardUtterance(utt)
            }
          }
        })
    } else {
      whisperQueue.push({ utt, pcm, durationMs: totalMs })
      while (whisperQueue.length > MAX_QUEUE) {
        const dropped = whisperQueue.shift()
        if (dropped && dropped.utt) discardUtterance(dropped.utt)
      }
      pumpWhisperQueue()
    }
  }

  function maybeRequestPartial(state) {
    const utt = state.utterance
    if (!utt || utt.engine !== 'sensevoice' || utt.finalRequested || utt.finalDone || utt.partialInFlight || utt.musicMode) return
    const slot = slots.sensevoice
    if (!slot.ready || slot.pending.size > 0) return
    if (state.totalMs < REALTIME_VAD.minPartialMs) return
    const now = Date.now()
    if (now - (utt.lastPartialAt || 0) < REALTIME_VAD.partialIntervalMs) return
    utt.lastPartialAt = now
    utt.partialInFlight = true
    const pcm = concatFrames(state.frames)
    const durationMs = state.totalMs
    requestSlot(slot, 'decode', { pcm, partial: true }, 15000)
      .then(result => handleSensePartial(utt, result, durationMs, state))
      .catch(error => {
        if (utt.partialInFlight) utt.partialInFlight = false
        if (active && utt.epoch === sessionId) log('sense partial failed: ' + ((error && error.message) || error))
      })
  }

  function clearPendingEndpoint(state) {
    const pending = state && state.pendingEnd
    if (pending && pending.timer) {
      clearTimeout(pending.timer)
      pending.timer = null
    }
  }

  function evaluatePendingEndpoint(state) {
    if (!active || state !== vad || !state.speaking || !state.pendingEnd) return false
    const pending = state.pendingEnd
    const timedOut = !pending.smartSettled &&
      (pending.timedOut || Date.now() - pending.startedAt >= SMART_TURN_TIMEOUT_MS)
    if (!pending.smartSettled && !timedOut) return false
    if (pending.timer) {
      clearTimeout(pending.timer)
      pending.timer = null
    }
    const assessment = currentUtteranceAssessment(state.utterance)
    const turnProb = pending.smartSettled ? pending.smartProb : null
    const decision = decideSilenceEndpoint(assessment, turnProb, state.silenceMs, currentVadSettings())
    if (pending.lastDecision !== decision.reason) {
      pending.lastDecision = decision.reason
      log(`sense endpoint ${decision.finish ? 'finish' : 'hold'} reason=${decision.reason} tier=${assessment.tier} turn=${turnProb === null ? 'na' : Number(turnProb).toFixed(2)} silence=${Math.round(state.silenceMs)}ms total=${Math.round(state.totalMs)}ms`)
    }
    if (decision.finish) {
      finishUtterance(state, false, decision.reason)
      return true
    }
    return false
  }

  function startPauseEndpointCheck(state) {
    const pending = {
      startedAt: Date.now(),
      smartSettled: false,
      smartProb: null,
      timedOut: false,
      timer: null,
      lastDecision: ''
    }
    const utt = state.utterance
    const useTurnModel = Boolean(utt && utt.engine === 'sensevoice' && semanticTurn.canPredict())
    if (useTurnModel) {
      // Wake up even if no more audio frames arrive (e.g. capture stalls or a
      // test feeds the whole clip at once): evaluate with the text fallback
      // once the 220ms Smart Turn budget is spent.
      pending.timer = setTimeout(() => {
        pending.timer = null
        if (state.pendingEnd !== pending || state !== vad) return
        pending.timedOut = true
        evaluatePendingEndpoint(state)
      }, SMART_TURN_TIMEOUT_MS)
      const pcm = concatFrames(state.frames)
      semanticTurn.predict(pcm)
        .then(prob => { pending.smartProb = prob })
        .catch(() => { pending.smartProb = null })
        .finally(() => {
          pending.smartSettled = true
          if (active && state === vad && state.pendingEnd === pending) {
            evaluatePendingEndpoint(state)
          }
        })
    } else {
      pending.smartSettled = true
    }
    return pending
  }

  function feedFrame(frame) {
    const vs = currentVadSettings()
    const rms = frameRms(frame)
    const threshold = Math.max(0.007, vad.noiseFloor * 2.5)
    const startThreshold = Math.max(0.012, threshold)
    const isSpeech = rms >= threshold
    if (!vad.speaking) {
      vad.noiseFloor = Math.min(0.02, vad.noiseFloor * 0.985 + rms * 0.015)
      vad.preRoll.push(frame)
      if (vad.preRoll.length > vs.preRollFrames) vad.preRoll.shift()
      if (isSpeech && rms >= startThreshold) {
        const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
        const engine = sessionEngine || resolveEngineName(config)
        vad.speaking = true
        vad.frames = vad.preRoll.slice()
        vad.preRoll = []
        vad.frames.push(frame)
        vad.silenceMs = 0
        vad.speechMs = FRAME_MS
        vad.totalMs = vad.frames.length * FRAME_MS
        vad.pendingEnd = null
        vad.extendedLogged = false
        vad.utterance = createUtterance(engine)
      }
      return
    }
    vad.frames.push(frame)
    vad.totalMs = vad.frames.length * FRAME_MS
    if (isSpeech) {
      vad.speechMs += FRAME_MS
      vad.silenceMs = 0
      // Speech resumed during a pause check: keep the same utterance and
      // discard the pending endpoint decision (natural cross-pause merge).
      if (vad.pendingEnd) {
        clearPendingEndpoint(vad)
        vad.pendingEnd = null
      }
    } else {
      vad.silenceMs += FRAME_MS
    }

    if (vad.silenceMs >= vs.silenceEndMs && vad.speechMs >= vs.minSpeechMs) {
      // Whisper decodes only at utterance end, so there is no partial text to
      // assess; keep its original short silence endpoint.
      if (!vad.utterance || vad.utterance.engine !== 'sensevoice') {
        finishUtterance(vad, false, 'silence')
        return
      }
      if (!vad.pendingEnd) {
        const assessment = currentUtteranceAssessment(vad.utterance)
        if (assessment.tier === 'complete' && assessment.strongEnding) {
          finishUtterance(vad, false, 'silence_complete')
          return
        }
        vad.pendingEnd = startPauseEndpointCheck(vad)
        log(`sense endpoint pause tier=${assessment.tier} reason=${assessment.reason} chars=${pickUtteranceEvaluationText(vad.utterance).length} silence=${Math.round(vad.silenceMs)}ms`)
      }
      if (evaluatePendingEndpoint(vad)) return
      maybeRequestPartial(vad)
      return
    }

    const totalCap = vs.maxUtteranceMs
    if (vad.totalMs >= totalCap && vad.speechMs >= vs.minSpeechMs) {
      const extendCap = Math.max(totalCap, Number(vs.maxUtteranceExtendMs) || totalCap)
      const assessment = currentUtteranceAssessment(vad.utterance)
      const canExtend = Boolean(vs.maxUtteranceExtendMs) && vad.totalMs < extendCap && assessment.tier === 'incomplete'
      if (canExtend) {
        if (!vad.extendedLogged) {
          vad.extendedLogged = true
          log(`sense extend reason=maxlen_incomplete total=${Math.round(vad.totalMs)}ms silence=${Math.round(vad.silenceMs)}ms chars=${pickUtteranceEvaluationText(vad.utterance).length}`)
        }
        maybeRequestPartial(vad)
        return
      }
      const carryOverTail = vad.silenceMs < vs.silenceEndMs
      finishUtterance(vad, carryOverTail, vad.extendedLogged ? 'maxlen_extended' : 'maxlen')
      return
    }
    if (vad.silenceMs >= 700 && vad.speechMs < vs.minSpeechMs) {
      // A click or short noise burst: drop it.
      if (vad.utterance) discardUtterance(vad.utterance)
      vad.speaking = false
      vad.frames = []
      vad.utterance = null
      vad.preRoll = [frame]
      vad.silenceMs = 0
      vad.speechMs = 0
      vad.totalMs = 0
      clearPendingEndpoint(vad)
      vad.pendingEnd = null
      vad.extendedLogged = false
    } else {
      maybeRequestPartial(vad)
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
    const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
    const capture = getSubtitleCaptureAvailability(config, process.platform)
    if (!capture.available) throw new Error(capture.error)
    let engine = resolveEngineName(config)
    if (engine === 'external') {
      if (!String(config.externalAsrUrl || '').trim()) throw new Error('外置 ASR 地址未配置')
    } else {
      try {
        await waitForReady(engine, 20000)
      } catch (error) {
        const fallback = engine === 'sensevoice' ? 'whisper' : 'sensevoice'
        const altSlot = slots[fallback]
        if (altSlot.ready || altSlot.loading) {
          try {
            await waitForReady(fallback, 20000)
            engine = fallback
            log(`fallback engine=${fallback} after ${engine === 'whisper' ? 'sensevoice' : 'whisper'} failure`)
          } catch (altError) {
            throw error
          }
        } else {
          throw error
        }
      }
    }
    active = false
    resetSession()
    active = true
    sessionEngine = engine
    emitStatus()
    return getStatus()
  }

  function endCapture() {
    if (!active) return getStatus()
    active = false
    sessionId += 1
    abortAllTranslations()
    clearPendingEndpoint(vad)
    vad = createVadState()
    sessionLanguage = ''
    previousPair = null
    lastSource = ''
    sessionEngine = ''
    emitStatus()
    return getStatus()
  }

  async function testTranslation(rawConfig) {
    const config = sanitizeSubtitleConfig(rawConfig || getConfig(), DEFAULT_SUBTITLE_CONFIG)
    const startedAt = Date.now()
    try {
      const result = await translateWithQwenDetailed(
        'Hello everyone, welcome to the live broadcast.',
        config,
        null,
        15000
      )
      return {
        ok: true,
        ms: Date.now() - startedAt,
        translation: result.translation,
        model: result.model,
        usedFallback: result.usedFallback === true,
        endpointCount: translationEndpointList(config).length
      }
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error), ms: Date.now() - startedAt }
    }
  }

  async function testExternalAsr(rawConfig, options) {
    const opts = options && typeof options === 'object' ? options : {}
    const config = sanitizeSubtitleConfig(rawConfig || getConfig(), DEFAULT_SUBTITLE_CONFIG)
    const startedAt = Date.now()
    const requestedTimeout = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 12000
    const timeoutMs = Math.max(100, Math.min(60000, requestedTimeout))
    const model = config.externalAsrModel || 'Qwen3-ASR-0.6B'
    const checked = validateExternalAsrEndpoint(config.externalAsrUrl)
    const base = {
      endpoint: redactUrl(checked.endpoint || config.externalAsrUrl || ''),
      model,
      authConfigured: Boolean(config.externalAsrApiKey),
      timeoutMs
    }
    if (!checked.ok) {
      return Object.assign({
        ok: false,
        error: checked.error,
        errorKind: checked.errorKind || 'config',
        hint: checked.errorKind === 'config' ? '请在上方填写 http/https 开头且不含用户名密码的接口地址' : '',
        ms: 0,
        httpStatus: 0,
        contentType: '',
        responseBytes: 0,
        requestBytes: 0
      }, base)
    }
    try {
      // Send a short, quiet 440 Hz tone so the request exercises the real
      // multipart upload path without requiring a microphone or model download.
      const samples = new Int16Array(8000)
      for (let i = 0; i < samples.length; i++) {
        samples[i] = Math.round(Math.sin(2 * Math.PI * 440 * i / 16000) * 1200)
      }
      const result = await transcribeExternalPcm(samples, config, timeoutMs, { fetchImpl: opts.fetchImpl })
      const text = result.text || ''
      return Object.assign({
        ok: true,
        ms: Date.now() - startedAt,
        text,
        language: result.language || '',
        emptyTranscript: !text.trim(),
        httpStatus: result.meta.httpStatus,
        contentType: result.meta.contentType,
        responseBytes: result.meta.responseBytes,
        requestBytes: result.meta.requestBytes,
        errorKind: '',
        hint: ''
      }, base)
    } catch (error) {
      const meta = (error && error.asrMeta) || {}
      const message = redactText(String((error && error.message) || error)).slice(0, 300)
      return Object.assign({
        ok: false,
        error: message,
        errorKind: (error && error.asrKind) || 'unknown',
        hint: redactText(String((error && error.asrHint) || '')),
        ms: Date.now() - startedAt,
        httpStatus: Number(meta.httpStatus) || 0,
        contentType: meta.contentType || '',
        responseBytes: Number(meta.responseBytes) || 0,
        requestBytes: Number(meta.requestBytes) || 0
      }, base)
    }
  }

  function builtinModelFilesReport() {
    const senseDir = isPackaged
      ? path.join(resourcesPath, 'sensevoice', 'models', 'sense-voice')
      : path.join(appDir, 'sensevoice', 'models', 'sense-voice')
    const whisperRoot = isPackaged
      ? path.join(resourcesPath, 'whisper', 'models')
      : path.join(appDir, 'whisper', 'models')
    const whisperOnnx = path.join(whisperRoot, 'onnx-community', 'whisper-base', 'onnx')
    const smartModel = isPackaged
      ? path.join(resourcesPath, 'smart-turn', 'models', 'smart-turn-v3.2-int8.onnx')
      : path.join(appDir, 'smart-turn', 'models', 'smart-turn-v3.2-int8.onnx')
    return {
      sensevoice: inspectModelFileList([
        { name: 'model.int8.onnx', path: path.join(senseDir, 'model.int8.onnx'), minBytes: 100 * 1024 * 1024 },
        { name: 'tokens.txt', path: path.join(senseDir, 'tokens.txt'), minBytes: 1024 }
      ]),
      whisper: inspectModelFileList([
        { name: 'encoder_model_quantized.onnx', path: path.join(whisperOnnx, 'encoder_model_quantized.onnx'), minBytes: 1024 * 1024 },
        { name: 'decoder_model_merged_quantized.onnx', path: path.join(whisperOnnx, 'decoder_model_merged_quantized.onnx'), minBytes: 1024 * 1024 }
      ]),
      smartTurn: inspectModelFileList([
        { name: 'smart-turn-v3.2-int8.onnx', path: smartModel, minBytes: 1024 * 1024 }
      ])
    }
  }

  function runIsolatedBuiltinProbe(kind, pcm, timeoutMs) {
    return new Promise(resolve => {
      const info = slotInfo(kind)
      const startedAt = Date.now()
      let child = null
      let settled = false
      let loadMs = 0
      let readyAt = 0
      let stderr = ''
      let timer = null
      const finish = result => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (child) {
          try { if (child.connected) child.disconnect() } catch (error) { /* ignore */ }
          try { child.kill() } catch (error) { /* ignore */ }
        }
        resolve(Object.assign({ ms: Date.now() - startedAt }, result))
      }
      try {
        child = fork(info.workerPath, [], {
          env: Object.assign({}, process.env, {
            TV_ATLAS_WORKER_DATA: JSON.stringify(info.workerData || {})
          }),
          serialization: 'advanced',
          stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
          windowsHide: true
        })
      } catch (error) {
        finish({ ok: false, error: String((error && error.message) || error) })
        return
      }
      timer = setTimeout(() => {
        finish({ ok: false, loadMs, error: `worker 自检超过 ${Math.round(timeoutMs / 1000)} 秒未完成` })
      }, timeoutMs)
      if (child.stderr && typeof child.stderr.on === 'function') {
        child.stderr.on('data', chunk => {
          stderr = (stderr + String(chunk || '')).slice(-2000)
        })
      }
      child.on('message', message => {
        if (!message || typeof message !== 'object') return
        if (message.type === 'ready') {
          loadMs = Number(message.loadMs) || Math.max(0, Date.now() - startedAt)
          readyAt = Date.now()
          const payload = kind === 'sensevoice'
            ? { type: 'decode', id: 1, pcm, partial: false }
            : { type: 'transcribe', id: 1, pcm, language: 'auto' }
          try { child.send(payload) } catch (error) {
            finish({ ok: false, loadMs, error: '无法向 worker 发送自检请求：' + String((error && error.message) || error) })
          }
          return
        }
        if (message.type === 'error') {
          finish({ ok: false, loadMs, error: String(message.error || 'worker 初始化失败') })
          return
        }
        if (message.type === 'result') {
          if (message.error) {
            finish({ ok: false, loadMs, error: String(message.error) })
            return
          }
          const text = typeof message.text === 'string' ? message.text : ''
          const decodeMs = Number(message.decodeMs) || Math.max(0, Date.now() - readyAt)
          finish({
            ok: true,
            loadMs,
            decodeMs,
            totalMs: Date.now() - startedAt,
            text: text.slice(0, 200),
            textChars: text.trim().length,
            emptyTranscript: text.trim().length === 0,
            language: String(message.language || '').slice(0, 32)
          })
        }
      })
      child.on('error', error => {
        finish({ ok: false, loadMs, error: String((error && error.message) || error) })
      })
      child.on('exit', (code, signal) => {
        if (settled) return
        const detail = stderr.trim() ? '：' + stderr.trim().slice(-300) : ''
        finish({
          ok: false,
          loadMs,
          error: `worker 提前退出（code=${code}${signal ? ', signal=' + signal : ''}）${detail}`
        })
      })
    })
  }

  function normalizeBuiltinProbe(kind, probe, modelId) {
    const source = probe && typeof probe === 'object' ? probe : {}
    const ok = source.ok === true
    const error = String(source.error || '').slice(0, 300)
    const classified = ok ? { kind: '', hint: '' } : classifyBuiltinProbeError(error)
    const text = String(source.text || '').slice(0, 120)
    const normalized = {
      ok,
      skipped: source.skipped === true,
      ms: Number(source.ms) || 0,
      loadMs: Number(source.loadMs) || 0,
      decodeMs: Number(source.decodeMs) || 0,
      model: modelId,
      language: String(source.language || '').slice(0, 32),
      text,
      textChars: Number(source.textChars) || text.trim().length,
      emptyTranscript: source.emptyTranscript === true || !text.trim(),
      errorKind: String(source.errorKind || classified.kind || '').slice(0, 40),
      error: error || (source.error ? String(source.error).slice(0, 300) : ''),
      hint: String(source.hint || classified.hint || '').slice(0, 200)
    }
    if (source.probability !== undefined && source.probability !== null) {
      const probability = Number(source.probability)
      normalized.probability = Number.isFinite(probability) ? Math.max(0, Math.min(1, probability)) : null
    }
    return normalized
  }

  function formatBuiltinSummary(models, passed, total, ms) {
    const label = { sensevoice: 'SenseVoice', whisper: 'Whisper', smartTurn: 'Smart Turn' }
    const parts = ['sensevoice', 'whisper', 'smartTurn'].map(kind => {
      const model = models[kind]
      if (!model || model.skipped) return label[kind] + ' 已跳过'
      if (model.ok) {
        if (model.probability !== undefined && model.probability !== null) {
          return label[kind] + ' 通过 ' + model.ms + 'ms（' + Number(model.probability).toFixed(2) + '）'
        }
        return label[kind] + ' 通过 ' + model.ms + 'ms' + (model.decodeMs ? '/' + model.decodeMs + 'ms' : '')
      }
      return label[kind] + ' 失败' + (model.error ? '：' + model.error.slice(0, 100) : '')
    })
    const head = (passed === total && total > 0 ? '内置 ASR 自检通过' : '内置 ASR 自检部分失败') +
      (total ? `（${passed}/${total}）` : '') + (ms ? ` · ${ms}ms` : '')
    return head + ' · ' + parts.join(' · ')
  }

  async function runSmartTurnProbe(pcm, timeoutMs) {
    const startedAt = Date.now()
    const withTimeout = promise => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Smart Turn 自检超时')), timeoutMs)
      Promise.resolve(promise).then(value => {
        clearTimeout(timer)
        resolve(value)
      }, error => {
        clearTimeout(timer)
        reject(error)
      })
    })
    try {
      const loaded = semanticTurn.status().ready ? true : await withTimeout(semanticTurn.load())
      if (!loaded) {
        const error = semanticTurn.status().error || 'Smart Turn 模型未就绪'
        return { ok: false, ms: Date.now() - startedAt, error }
      }
      const probability = await withTimeout(semanticTurn.predict(pcm))
      if (probability === null || probability === undefined) {
        const error = semanticTurn.status().error || 'Smart Turn 推理失败'
        return { ok: false, ms: Date.now() - startedAt, error }
      }
      return { ok: true, ms: Date.now() - startedAt, decodeMs: Date.now() - startedAt, probability }
    } catch (error) {
      return { ok: false, ms: Date.now() - startedAt, error: String((error && error.message) || error) }
    }
  }

  async function runBuiltinSelfTest(rawOptions) {
    const opts = rawOptions && typeof rawOptions === 'object' ? rawOptions : {}
    const startedAt = Date.now()
    const timeoutMs = Math.max(5000, Math.min(120000, Number(opts.timeoutMs) || BUILTIN_ASR_SELFTEST_TIMEOUT_MS))
    const modelFiles = builtinModelFilesImpl()
    const models = {
      sensevoice: { ok: false, skipped: true, ms: 0, loadMs: 0, decodeMs: 0, model: SENSE_MODEL_ID, errorKind: '', error: '', hint: '' },
      whisper: { ok: false, skipped: true, ms: 0, loadMs: 0, decodeMs: 0, model: WHISPER_MODEL_ID, errorKind: '', error: '', hint: '' },
      smartTurn: { ok: false, skipped: true, ms: 0, loadMs: 0, decodeMs: 0, model: 'smart-turn-v3.2-int8', errorKind: '', error: '', hint: '' }
    }
    const base = {
      platform: selfTestPlatform,
      audio: {
        sampleRate: BUILTIN_ASR_SELFTEST_SAMPLE_RATE,
        seconds: BUILTIN_ASR_SELFTEST_SAMPLES / BUILTIN_ASR_SELFTEST_SAMPLE_RATE,
        samples: BUILTIN_ASR_SELFTEST_SAMPLES
      },
      modelFiles
    }
    if (selfTestPlatform !== 'win32') {
      return Object.assign({
        ok: false,
        passed: 0,
        total: 0,
        ms: 0,
        errorKind: 'unsupported',
        error: '内置 ASR 自检仅支持 Windows 本地识别模型',
        hint: 'Linux/macOS 请使用外置 ASR 连接测试',
        models,
        summary: '内置 ASR 自检仅支持 Windows 本地识别模型'
      }, base)
    }
    const wanted = Array.isArray(opts.engines) && opts.engines.length
      ? new Set(opts.engines.map(value => String(value)))
      : null
    const pcm = makeBuiltinSelfTestTone(BUILTIN_ASR_SELFTEST_SAMPLES)
    const workerKinds = [
      { kind: 'sensevoice', label: 'SenseVoice', model: SENSE_MODEL_ID },
      { kind: 'whisper', label: 'Whisper', model: WHISPER_MODEL_ID }
    ]
    let passed = 0
    let total = 0
    for (const item of workerKinds) {
      if (wanted && !wanted.has(item.kind)) continue
      total += 1
      const files = modelFiles[item.kind]
      if (!files || !files.ok) {
        const missing = files && Array.isArray(files.missing) ? files.missing.join(', ') : '未知文件'
        models[item.kind] = normalizeBuiltinProbe(item.kind, {
          ok: false,
          error: '模型文件缺失或不完整：' + missing,
          errorKind: 'model_missing',
          hint: '请重新安装应用或重新运行模型下载脚本'
        }, item.model)
      } else {
        let probe
        try {
          probe = builtinProbeOverride
            ? await builtinProbeOverride(item.kind, pcm, timeoutMs)
            : await runIsolatedBuiltinProbe(item.kind, pcm, timeoutMs)
        } catch (error) {
          probe = { ok: false, error: String((error && error.message) || error) }
        }
        models[item.kind] = normalizeBuiltinProbe(item.kind, probe, item.model)
      }
      if (models[item.kind].ok) passed += 1
      log(`builtin self-test ${item.kind} ok=${models[item.kind].ok} ms=${models[item.kind].ms} loadMs=${models[item.kind].loadMs}${models[item.kind].error ? ' error=' + models[item.kind].error : ''}`)
    }
    if (!wanted || wanted.has('smartTurn')) {
      total += 1
      const files = modelFiles.smartTurn
      if (!files || !files.ok) {
        const missing = files && Array.isArray(files.missing) ? files.missing.join(', ') : '未知文件'
        models.smartTurn = normalizeBuiltinProbe('smartTurn', {
          ok: false,
          error: '模型文件缺失或不完整：' + missing,
          errorKind: 'model_missing',
          hint: '请重新安装应用或重新运行模型下载脚本'
        }, 'smart-turn-v3.2-int8')
      } else {
        let probe
        try {
          probe = smartTurnProbeOverride
            ? await smartTurnProbeOverride(pcm, timeoutMs)
            : await runSmartTurnProbe(pcm, timeoutMs)
        } catch (error) {
          probe = { ok: false, error: String((error && error.message) || error) }
        }
        models.smartTurn = normalizeBuiltinProbe('smartTurn', probe, 'smart-turn-v3.2-int8')
      }
      if (models.smartTurn.ok) passed += 1
      log(`builtin self-test smartTurn ok=${models.smartTurn.ok} ms=${models.smartTurn.ms}${models.smartTurn.error ? ' error=' + models.smartTurn.error : ''}`)
    }
    const ms = Date.now() - startedAt
    const ok = total > 0 && passed === total
    return Object.assign({
      ok,
      passed,
      total,
      ms,
      errorKind: ok ? '' : 'partial',
      error: ok ? '' : `${total - passed} 项内置识别组件自检失败`,
      hint: ok ? '' : '请展开诊断结果查看失败项，并查看 subtitle.log 获取详细信息',
      models,
      summary: formatBuiltinSummary(models, passed, total, ms)
    }, base)
  }

  async function testBuiltinAsr(options) {
    if (builtinSelfTestInFlight) {
      return {
        ok: false,
        passed: 0,
        total: 0,
        ms: 0,
        platform: selfTestPlatform,
        errorKind: 'busy',
        error: '内置 ASR 自检正在运行，请等待当前自检完成',
        hint: '',
        models: {},
        summary: '内置 ASR 自检正在运行'
      }
    }
    builtinSelfTestInFlight = true
    try {
      return await runBuiltinSelfTest(options)
    } finally {
      builtinSelfTestInFlight = false
    }
  }

  return {
    start,
    stop,
    getStatus,
    beginCapture,
    endCapture,
    pushAudio,
    resetSession,
    abortPendingTranslations,
    testTranslation,
    testExternalAsr,
    testBuiltinAsr,
    getCacheStats: async () => ({
      ...(await translationCacheStore.stats()),
      dictionary: translationDictionary.stats(),
      smartTurn: semanticTurn.status()
    }),
    getDictionaryStats: () => translationDictionary.stats(),
    getSmartTurnStatus: () => semanticTurn.status(),
    clearTranslationCache: () => translationCacheStore.clear()
  }
}

module.exports = {
  createSubtitleEngine,
  sanitizeSubtitleConfig,
  migrateLegacySubtitleDefaults,
  isLocalAsrSupported,
  getSubtitleCaptureAvailability,
  isTranslationEnabled,
  DEFAULT_SUBTITLE_CONFIG,
  SUBTITLE_CONFIG_VERSION,
  ENGINE_LABELS,
  SENSE_MODEL_ID,
  WHISPER_MODEL_ID,
  MUSIC_LABEL,
  isMusicResult,
  isExplicitMusicTranscript,
  normalizeSenseEvent,
  buildTranslationBody,
  countPreviewUnits,
  isUsefulPreviewSource,
  hasUsefulPartialIncrement,
  normalizeComparableSource,
  isPersistableCacheSource,
  canReusePartialTranslation,
  extractCompleteClauseSource,
  previewTranslationSource,
  previewTranslationSourceFor,
  isUsefulEarlyDraftSource,
  canReuseSpeculativeTranslation,
  evaluateSentenceCompleteness,
  decideSilenceEndpoint,
  REALTIME_VAD,
  endsWithSentencePunctuation,
  shouldEarlyFinalizePartial,
  createTranslationSingleflight,
  createTranslationCache,
  translationCacheKey,
  normalizeLegacyComparableSource,
  translationLegacyCacheKey,
  MIN_PERSIST_CACHE_CHARS,
  TRANSLATION_TARGET_LANG,
  TARGET_LANGUAGES,
  TARGET_LANGUAGE_IDS,
  targetLanguageOf,
  translationPromptFor,
  isTargetPassThrough,
  shouldUseSenseLanguageFallback,
  TRANSLATION_PROMPT_VERSION,
  TRANSLATION_RETRYABLE_STATUS,
  TRANSLATION_MAX_RETRIES,
  TRANSLATION_ENDPOINT_COOLDOWN_MS,
  translationEndpointList,
  translateWithQwenDetailed,
  translateStreamWithQwen,
  resetTranslationFailoverState,
  retryAfterMsFromHeader,
  cleanTranslation,
  externalAsrEndpoint,
  validateExternalAsrEndpoint,
  makeBuiltinSelfTestTone,
  inspectModelFileList,
  classifyBuiltinProbeError,
  BUILTIN_ASR_SELFTEST_SAMPLE_RATE,
  BUILTIN_ASR_SELFTEST_SAMPLES
}