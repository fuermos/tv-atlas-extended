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
// Bump when the translation system prompt / output contract changes so old
// cached translations do not silently override the new prompt's results.
const TRANSLATION_PROMPT_VERSION = 1

const REALTIME_VAD = {
  preRollFrames: 4,
  // 1.2.5 A/B: cutting continuous speech at 2.8s shortened final latency but
  // split long Japanese sentences mid-clause and lost context in translation.
  // Keep the 3.4s safety cap; early draft preview now provides the perceived
  // speedup and pause-based early finalize is kept slightly more conservative.
  maxUtteranceMs: 3400,
  silenceEndMs: 280,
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

const DEFAULT_SUBTITLE_CONFIG = {
  baseUrl: 'http://127.0.0.1:1234/v1',
  apiKey: '',
  model: 'qwen3-4b-instruct-2507',
  sourceLanguage: 'auto',
  showOriginal: true,
  engine: 'auto',
  cacheBackend: 'sqlite',
  redisUrl: '',
  previewMode: 'early',
  dictionaryEnabled: true
}

const ENGINE_LABELS = {
  sensevoice: 'SenseVoice int8 · 实时低延迟',
  whisper: 'Whisper base · 多语言'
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
  const requestedEngine = typeof source.engine === 'string' ? source.engine.trim().toLowerCase() : ''
  const engine = requestedEngine === 'auto' || requestedEngine === 'realtime' || requestedEngine === 'accurate'
    ? requestedEngine
    : (fallback.engine === 'realtime' || fallback.engine === 'accurate' ? fallback.engine : 'auto')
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

  return {
    baseUrl,
    apiKey,
    model,
    sourceLanguage,
    showOriginal,
    engine,
    cacheBackend,
    redisUrl,
    previewMode,
    dictionaryEnabled
  }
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

const TRANSLATE_SYSTEM_PROMPT = [
  '你是电视直播的实时字幕翻译器。',
  '把用户给出的原文翻译成自然、简短、口语化的简体中文。',
  '如果原文只是正在说的一句话的前半部分，只翻译当前内容，不要脑补后半句。',
  '只输出简体中文译文，不要解释，不要加引号、括号或“译文：”之类的前缀。',
  '如果原文已经是中文，就输出通顺的简体中文原文，不要改成其他语言。',
  '人名、地名、数字、节目名和专有名词保持准确，可以保留常见英文缩写。'
].join('')

function buildTranslationBody(config, text, previousPair, stream) {
  const messages = [{ role: 'system', content: TRANSLATE_SYSTEM_PROMPT }]
  if (previousPair && previousPair.source && previousPair.translation) {
    messages.push({ role: 'user', content: previousPair.source })
    messages.push({ role: 'assistant', content: previousPair.translation })
  }
  messages.push({ role: 'user', content: text })
  return {
    model: config.model,
    messages,
    temperature: 0,
    max_tokens: stream ? 140 : 180,
    stream: Boolean(stream),
    // Harmless for non-thinking models (hy-mt2, instruct models) and prevents
    // thinking-capable local models from spending the token budget on reasoning.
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
  return String(value || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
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

function shouldEarlyFinalizePartial(committedText, currentText, silenceMs) {
  if ((Number(silenceMs) || 0) < EARLY_FINALIZE_MIN_SILENCE_MS) return false
  return endsWithSentencePunctuation(committedText) || endsWithSentencePunctuation(currentText)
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


function translationCacheKey(config, text) {
  const normalized = normalizeComparableSource(text)
  if (!normalized) return ''
  const baseUrl = String((config && config.baseUrl) || '').trim().replace(/\/+$/, '')
  const model = String((config && config.model) || '').trim()
  return `v2|${TRANSLATION_TARGET_LANG}|p${TRANSLATION_PROMPT_VERSION}|${baseUrl}|${model}|${normalized}`
}

function translationCacheMeta(config, text) {
  return {
    sourceNorm: normalizeComparableSource(text),
    sourceText: String(text || '').slice(0, 500),
    model: String((config && config.model) || ''),
    baseUrl: String((config && config.baseUrl) || '').trim().replace(/\/+$/, ''),
    targetLang: TRANSLATION_TARGET_LANG,
    promptVersion: TRANSLATION_PROMPT_VERSION
  }
}

function translationHeaders(config) {
  const headers = { 'Content-Type': 'application/json' }
  if (config.apiKey) headers.Authorization = 'Bearer ' + config.apiKey
  return headers
}

async function translateWithQwen(text, config, previousPair, timeoutMs) {
  const url = chatCompletionsUrl(config.baseUrl)
  const body = buildTranslationBody(config, text, previousPair, false)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs || 15000)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: translationHeaders(config),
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

async function translateStreamWithQwen(text, config, previousPair, timeoutMs, options) {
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
    const response = await fetch(url, {
      method: 'POST',
      headers: translationHeaders(config),
      body: JSON.stringify(body),
      signal: controller.signal
    })
    if (!response.ok) {
      let detail = ''
      try { detail = (await response.text()).slice(0, 200) } catch (error) { detail = '' }
      throw new Error(`翻译接口 HTTP ${response.status}${detail ? ' ' + detail : ''}`)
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
    utterance: null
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
  const logPath = path.join(dataDir, 'subtitle.log')

  let stopping = false
  let active = false
  let sessionId = 0
  let sessionEngine = ''
  let sessionLanguage = ''
  let previousPair = null
  let lastSource = ''
  let utteranceSeq = 0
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
      reqSeq: 0
    }
  }

  const slots = {
    sensevoice: makeSlot('sensevoice'),
    whisper: makeSlot('whisper')
  }

  function log(message) {
    try {
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
        fs.writeFileSync(logPath, '')
      }
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`)
    } catch (error) { /* ignore log errors */ }
  }

  function emit(event, payload) {
    try {
      if (typeof sendToRenderer === 'function') sendToRenderer(event, payload)
    } catch (error) { /* ignore */ }
  }

  function resolveEngineName(rawConfig) {
    const config = sanitizeSubtitleConfig(rawConfig || getConfig(), DEFAULT_SUBTITLE_CONFIG)
    const pref = config.engine || 'auto'
    const language = config.sourceLanguage || 'auto'
    const sense = slots.sensevoice
    const whisper = slots.whisper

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
    const engine = sessionEngine || resolveEngineName(config)
    const slot = slots[engine] || slots.sensevoice
    const info = slotInfo(engine)
    return {
      available: process.platform === 'win32',
      loading: slot.loading,
      ready: slot.ready,
      error: slot.error,
      active,
      engine,
      model: info.label,
      worker: info.model,
      language: sessionLanguage || 'auto',
      engines: {
        sensevoice: { ready: slots.sensevoice.ready, loading: slots.sensevoice.loading, error: slots.sensevoice.error },
        whisper: { ready: slots.whisper.ready, loading: slots.whisper.loading, error: slots.whisper.error }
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
    if (slot.restartAttempts >= 3) {
      slot.error = slot.error || (slotInfo(kind).label + ' 多次启动失败')
      log(`${kind} restart limit reached`)
      emitStatus()
      return
    }
    slot.restartAttempts += 1
    slot.restartTimer = setTimeout(() => {
      slot.restartTimer = null
      if (!stopping) spawnSlot(kind)
    }, 1500)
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

  function start() {
    if (stopping) return
    if (process.platform !== 'win32') return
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
    vad = createVadState()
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
          reject(new Error(slot.error || (slotInfo(kind).label + ' 加载超时')))
        }, timeoutMs || 20000)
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
        reject(new Error('语音识别超时'))
      }, timeoutMs || 30000)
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

  function isChinesePassThrough(text, language, config) {
    const lang = String(language || '').toLowerCase()
    return isMostlyChinese(text) && (lang === 'zh' || lang === 'yue' || (!lang && config.sourceLanguage === 'zh'))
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
    const candidate = String(utt.lastHypothesis || utt.committedText || '').trim()
    if (!candidate || !isUsefulPreviewSource(candidate)) return
    if (isChinesePassThrough(candidate, utt.language, config)) return
    // Known short phrases do not need a speculative API request.
    const specDictHit = translationDictionary.lookup(candidate, { lang: utt.language })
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
    spec.promise = translateStreamPrepared(candidate, config, previousPair, 15000, { signal: controller.signal })
      .then(translation => {
        if (spec.aborted) return ''
        spec.translation = translation
        spec.done = true
        log(`translate speculative ok total=${Date.now() - startedAt}ms model=${config.model} chars=${candidate.length}`)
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

    if (isChinesePassThrough(committed, utt.language, config)) {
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
    const dictHit = translationDictionary.lookup(source, { lang: utt.language })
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

    const cacheKey = translationCacheKey(config, source)
    const lookupSeq = (utt.partialCacheSeq || 0) + 1
    utt.partialCacheSeq = lookupSeq
    let cachedEntry = null
    try {
      cachedEntry = await translationCacheStore.lookup(cacheKey, normalizeComparableSource(source), config)
    } catch (error) {
      log('translate partial cache lookup failed: ' + ((error && error.message) || error))
    }
    if (utt.partialCacheSeq !== lookupSeq || !active || utt.epoch !== sessionId ||
        utt.finalRequested || utt.finalDone || utt.musicMode) return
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

    translateStreamPrepared(source, config, previousPair, 15000, {
      signal: controller.signal,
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
      void translationCacheStore.store(cacheKey, translation, translationCacheMeta(config, source), config)
        .catch(error => log('translate partial cache store failed: ' + ((error && error.message) || error)))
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
    if (isChinesePassThrough(text, language, config)) {
      previousPair = { source: text, translation: text }
      lastSource = text
      finishUtteranceResult(utt, text, text, true, '')
      return
    }

    // Same source seen before (repeat line, looped video, or a finished
    // partial clause): reuse cached translation without another API request.
    // 1.2.6: first try the offline phrase pack/glossary, then the KV cache.
    const dictHit = translationDictionary.lookup(text, { lang: language })
    if (dictHit) {
      previousPair = { source: text, translation: dictHit.translation }
      lastSource = text
      log(`translate final dictionary hit layer=${dictHit.layer} chars=${text.length} matched="${String(dictHit.matched || '').slice(0, 40)}"`)
      finishUtteranceResult(utt, text, dictHit.translation, true, '')
      return
    }
    const finalCacheKey = translationCacheKey(config, text)
    let cachedEntry = null
    try {
      cachedEntry = await translationCacheStore.lookup(finalCacheKey, normalizeComparableSource(text), config)
    } catch (error) {
      log('translate final cache lookup failed: ' + ((error && error.message) || error))
    }
    if (!active || utt.epoch !== sessionId || utt.finalDone || utt.discarded) return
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
      const specTranslation = speculative.done ? speculative.translation : ''
      if (canReuseSpeculativeTranslation(speculative.source, text, specTranslation)) {
        void translationCacheStore.store(finalCacheKey, specTranslation, translationCacheMeta(config, text), config)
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

    translateStreamPrepared(text, config, previousPair, 15000, {
      signal: controller.signal,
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
      void translationCacheStore.store(finalCacheKey, translation, translationCacheMeta(config, text), config)
        .catch(error => log('translate final cache store failed: ' + ((error && error.message) || error)))
      previousPair = { source: text, translation }
      lastSource = text
      log(`translate final ok total=${Date.now() - startedAt}ms first=${firstAt ? firstAt - startedAt : 0}ms model=${config.model} chars=${text.length}`)
      finishUtteranceResult(utt, text, translation, true, '')
    }).catch(error => {
      if (error && error.name === 'AbortError') return
      if (!active || utt.epoch !== sessionId || utt.finalDone) return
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
    // SenseVoice punctuation at the end of a partial is a good sentence
    // boundary signal when either LocalAgreement has confirmed it or the
    // audio has already been silent for a couple of frames. Finalize early
    // instead of waiting for the full VAD silence timeout.
    if (state && state.utterance === utt && state.speaking &&
        durationMs >= REALTIME_VAD.minSpeechMs &&
        shouldEarlyFinalizePartial(utt.committedText, text, state.silenceMs)) {
      log(`sense early finalize chars=${text.length} silence=${Math.round(state.silenceMs || 0)}ms total=${Math.round(durationMs || 0)}ms`)
      finishUtterance(state, false)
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
          const result = await requestSlot(slots.whisper, 'transcribe', { pcm: item.pcm, language }, 30000)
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
          const text = cleanTranscript(result.text)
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
          let detectedLanguage = result.language || (language === 'auto' ? '' : language)
          if (language === 'auto' && !sessionLanguage && result.detectedLanguage) {
            sessionLanguage = result.language || result.detectedLanguage
          }
          utt.language = detectedLanguage || ''
          emitOriginal(utt, text, false)
          log(`whisper final chars=${text.length} lang=${detectedLanguage || 'auto'}`)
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

  function finishUtterance(state, carryOverTail) {
    if (!state.speaking) return
    const frames = state.frames
    const utt = state.utterance
    const speechMs = state.speechMs
    const totalMs = state.totalMs
    if (utt) utt.durationMs = totalMs
    const vs = currentVadSettings()
    state.speaking = false
    state.frames = []
    state.silenceMs = 0
    state.speechMs = 0
    state.totalMs = 0
    state.utterance = null
    state.preRoll = carryOverTail ? frames.slice(-TAIL_OVERLAP_FRAMES) : []
    if (speechMs < vs.minSpeechMs || frames.length < 2 || !utt) {
      if (utt) discardUtterance(utt)
      return
    }
    utt.finalRequested = true
    const pcm = concatFrames(frames)
    log(`utterance ${Math.round(totalMs)}ms speech=${Math.round(speechMs)}ms samples=${pcm.length} engine=${utt.engine}`)
    if (utt.engine === 'sensevoice') {
      abortPartialTranslation(utt)
      startSpeculativeTranslation(utt)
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
        vad.utterance = createUtterance(engine)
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
    const endBySilence = vad.silenceMs >= vs.silenceEndMs && vad.speechMs >= vs.minSpeechMs
    const endByLength = vad.totalMs >= vs.maxUtteranceMs && vad.speechMs >= vs.minSpeechMs
    if (endBySilence || endByLength) {
      const carryOverTail = endByLength && !endBySilence && vad.silenceMs < vs.silenceEndMs
      finishUtterance(vad, carryOverTail)
    } else if (vad.silenceMs >= 700 && vad.speechMs < vs.minSpeechMs) {
      // A click or short noise burst: drop it.
      if (vad.utterance) discardUtterance(vad.utterance)
      vad.speaking = false
      vad.frames = []
      vad.utterance = null
      vad.preRoll = [frame]
      vad.silenceMs = 0
      vad.speechMs = 0
      vad.totalMs = 0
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
    if (process.platform !== 'win32') throw new Error('实时字幕目前只支持 Windows')
    const config = sanitizeSubtitleConfig(getConfig(), DEFAULT_SUBTITLE_CONFIG)
    let engine = resolveEngineName(config)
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
    getStatus,
    beginCapture,
    endCapture,
    pushAudio,
    resetSession,
    testTranslation,
    getCacheStats: () => ({
      ...translationCacheStore.stats(),
      dictionary: translationDictionary.stats()
    }),
    getDictionaryStats: () => translationDictionary.stats(),
    clearTranslationCache: () => translationCacheStore.clear()
  }
}

module.exports = {
  createSubtitleEngine,
  sanitizeSubtitleConfig,
  DEFAULT_SUBTITLE_CONFIG,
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
  canReusePartialTranslation,
  extractCompleteClauseSource,
  previewTranslationSource,
  previewTranslationSourceFor,
  isUsefulEarlyDraftSource,
  canReuseSpeculativeTranslation,
  REALTIME_VAD,
  endsWithSentencePunctuation,
  shouldEarlyFinalizePartial,
  createTranslationCache,
  translationCacheKey,
  TRANSLATION_TARGET_LANG,
  TRANSLATION_PROMPT_VERSION,
  cleanTranslation
}