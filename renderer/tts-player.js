'use strict'

// 1.7.1: renderer-side TTS queue. Speaks only final translated subtitles,
// skips music/punctuation, collapses repeated words/phrases, deduplicates
// consecutive identical lines, keeps only the newest pending line (latest
// wins) and prefetches upcoming Edge TTS lines while the current line plays.
// Supports Edge online TTS and the OS local speechSynthesis engine.

;(function () {
  'use strict'

  const MUSIC_LABELS = new Set([
    '音乐', '音樂', '纯音乐', '純音樂', 'music', 'instrumental', 'instrumental music', '♪', '🎵', '🎶'
  ])
  const MAX_QUEUE = 1
  const ERROR_COOLDOWN_MS = 4000
  const PREFETCH_MIN_INTERVAL_MS = 450
  const MAX_PHRASE_ATOMS = 16
  const MIN_SPEAK_TIMEOUT_MS = 5000
  const MAX_SPEAK_TIMEOUT_MS = 30000
  const SYSTEM_LANG_TAGS = {
    'zh-Hans': 'zh-CN',
    'zh-Hant': 'zh-TW',
    en: 'en-US',
    ja: 'ja-JP',
    ko: 'ko-KR',
    es: 'es-ES',
    fr: 'fr-FR',
    de: 'de-DE',
    ru: 'ru-RU',
    pt: 'pt-BR'
  }

  function normalizeProvider(value) {
    const provider = String(value || '').trim().toLowerCase()
    return provider === 'system' || provider === 'mili' ? provider : 'edge'
  }

  function isCjkChar(ch) {
    return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/.test(ch)
  }

  function isSpeechSeparator(ch) {
    return /[\s\p{P}\p{S}]/u.test(ch)
  }

  function tokenizeSpeech(text) {
    const source = String(text || '')
    const atoms = []
    let pendingSep = ''
    let i = 0
    while (i < source.length) {
      const ch = source[i]
      if (isCjkChar(ch)) {
        atoms.push({ raw: ch, key: ch.toLowerCase(), cjk: true, lead: pendingSep })
        pendingSep = ''
        i += 1
        continue
      }
      if (isSpeechSeparator(ch)) {
        pendingSep += ch
        i += 1
        continue
      }
      let j = i + 1
      while (j < source.length && !isCjkChar(source[j]) && !isSpeechSeparator(source[j])) j += 1
      const raw = source.slice(i, j)
      atoms.push({ raw, key: raw.toLowerCase(), cjk: false, lead: pendingSep })
      pendingSep = ''
      i = j
    }
    return { atoms, trailingSep: pendingSep }
  }

  function blocksEqual(atoms, left, right, length) {
    for (let k = 0; k < length; k += 1) {
      if (atoms[left + k].key !== atoms[right + k].key) return false
    }
    return true
  }

  // Collapse consecutive repeated words/phrases before speaking, while keeping
  // normal reduplicated Chinese words (妈妈/谢谢/看看) intact.
  function collapseRepeatedSpeech(text) {
    const raw = String(text || '').trim()
    if (!raw) return ''
    const { atoms, trailingSep } = tokenizeSpeech(raw)
    if (!atoms.length) return raw
    const out = []
    let i = 0
    while (i < atoms.length) {
      let run = 1
      while (i + run < atoms.length && atoms[i + run].key === atoms[i].key) run += 1
      if (run >= 3) {
        // Chinese single-char runs are usually reduplicated words (谢谢/看看)
        // or interjections (哈哈); keep at most two characters. Latin repeated
        // words collapse to one.
        const keep = atoms[i].cjk ? 2 : 1
        for (let k = 0; k < Math.min(keep, run); k += 1) out.push(atoms[i + k])
        i += run
        continue
      }
      let collapsed = false
      const maxN = Math.min(MAX_PHRASE_ATOMS, Math.floor((atoms.length - i) / 2))
      for (let n = maxN; n >= 2; n -= 1) {
        let reps = 1
        while (i + (reps + 1) * n <= atoms.length && blocksEqual(atoms, i, i + reps * n, n)) reps += 1
        if (reps >= 2) {
          for (let k = 0; k < n; k += 1) out.push(atoms[i + k])
          i += reps * n
          collapsed = true
          break
        }
      }
      if (collapsed) continue
      if (!atoms[i].cjk && run >= 2) {
        out.push(atoms[i])
        i += run
        continue
      }
      out.push(atoms[i])
      i += 1
    }
    const result = out.map(atom => atom.lead + atom.raw).join('') + trailingSep
    return result.replace(/[ \t]{2,}/g, ' ').trim() || raw
  }

  function normalizeSpeechText(text) {
    return collapseRepeatedSpeech(text)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]+/gu, '')
  }

  function isSpeakableText(text) {
    const raw = String(text || '').trim()
    if (!raw) return false
    const label = raw.replace(/[。.!！?？~～\s]+/g, '').toLowerCase()
    if (MUSIC_LABELS.has(label)) return false
    const meaningful = collapseRepeatedSpeech(raw).normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu, '')
    return meaningful.length > 0
  }

  function toUint8Array(audio) {
    if (!audio) return null
    if (audio instanceof Uint8Array) return audio
    if (audio instanceof ArrayBuffer) return new Uint8Array(audio)
    if (ArrayBuffer.isView(audio)) return new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength)
    if (Array.isArray(audio)) return Uint8Array.from(audio)
    if (audio.type === 'Buffer' && Array.isArray(audio.data)) return Uint8Array.from(audio.data)
    return null
  }

  function buildAudioUrl(result) {
    const bytes = toUint8Array(result && result.audio)
    if (!bytes || !bytes.length) return ''
    const blob = new Blob([bytes], { type: (result && result.mime) || 'audio/mpeg' })
    return URL.createObjectURL(blob)
  }

  function systemLangTag(targetLanguage) {
    return SYSTEM_LANG_TAGS[targetLanguage] || 'zh-CN'
  }

  function pickSystemVoice(synth, requestedVoice, targetLanguage) {
    let voices = []
    try {
      voices = synth && typeof synth.getVoices === 'function' ? Array.from(synth.getVoices() || []) : []
    } catch (error) {
      voices = []
    }
    if (!voices.length) return null
    const wanted = String(requestedVoice || '').trim()
    if (wanted) {
      const exact = voices.find(voice => voice.voiceURI === wanted || voice.name === wanted)
      if (exact) return exact
    }
    const tag = systemLangTag(targetLanguage).toLowerCase().replace('_', '-')
    const base = tag.split('-')[0]
    return voices.find(voice => String(voice.lang || '').toLowerCase().replace('_', '-') === tag) ||
      voices.find(voice => String(voice.lang || '').toLowerCase().replace('_', '-').split('-')[0] === base) ||
      null
  }

  function listSystemVoices(targetLanguage, synthOverride) {
    const synth = synthOverride || (typeof window !== 'undefined' ? window.speechSynthesis : null)
    if (!synth || typeof synth.getVoices !== 'function') return []
    let all = []
    try { all = Array.from(synth.getVoices() || []) } catch (error) { all = [] }
    const tag = systemLangTag(targetLanguage).toLowerCase().replace('_', '-')
    const base = tag.split('-')[0]
    const matching = all.filter(voice => {
      const lang = String(voice.lang || '').toLowerCase().replace('_', '-')
      return lang === tag || lang.split('-')[0] === base
    })
    const pool = matching.length ? matching : all
    return pool.map(voice => ({
      id: voice.voiceURI || voice.name,
      label: `${voice.name} (${voice.lang || '?'})${voice.localService === false ? ' · 在线' : ''}`
    }))
  }

  function estimateSpeechTimeoutMs(text, rate) {
    const raw = String(text || '')
    let units = 0
    for (const ch of raw) units += /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(ch) ? 320 : 110
    const speed = Math.max(0.5, 1 + Number(rate || 0) / 100)
    return Math.max(MIN_SPEAK_TIMEOUT_MS, Math.min(MAX_SPEAK_TIMEOUT_MS, Math.round((units + 2500) / speed)))
  }

  function createTtsPlayer(options) {
    const opts = options || {}
    const synthesize = typeof opts.synthesize === 'function' ? opts.synthesize : null
    const onState = typeof opts.onState === 'function' ? opts.onState : () => {}
    const log = typeof opts.log === 'function' ? opts.log : () => {}
    const timeoutScale = Number(opts.speakTimeoutScale) > 0 ? Number(opts.speakTimeoutScale) : 1

    let config = {
      enabled: false,
      provider: 'edge',
      targetLanguage: 'zh-Hans',
      voice: '',
      rate: 0,
      volume: 80
    }
    let generation = 0
    let queue = []
    let speaking = false
    let current = null
    let audio = null
    let currentUrl = ''
    let systemUtterance = null
    let lastSpokenNorm = ''
    let lastErrorAt = 0
    let lastError = ''
    let prefetchInFlight = false
    let lastPrefetchAt = 0
    let speakTimer = null
    const stats = {
      requested: 0,
      spoken: 0,
      cacheHits: 0,
      deduped: 0,
      skipped: 0,
      dropped: 0,
      failed: 0,
      prefetches: 0,
      lastLatencyMs: 0
    }

    function getSpeechSynthesis() {
      if (opts.speechSynthesis) return opts.speechSynthesis
      return typeof window !== 'undefined' && window.speechSynthesis ? window.speechSynthesis : null
    }

    function getUtteranceCtor() {
      if (opts.SpeechSynthesisUtterance) return opts.SpeechSynthesisUtterance
      return typeof window !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function' ? window.SpeechSynthesisUtterance : null
    }

    function snapshot() {
      return {
        enabled: config.enabled === true,
        provider: config.provider,
        speaking,
        queueLength: queue.length,
        current: current ? { id: current.id, text: current.text } : null,
        stats: Object.assign({}, stats),
        lastError
      }
    }

    function emit() {
      try { onState(snapshot()) } catch (error) { /* ignore UI callback errors */ }
    }

    function ensureAudio() {
      if (audio) return audio
      audio = new Audio()
      audio.preload = 'auto'
      audio.addEventListener('ended', () => onAudioDone())
      audio.addEventListener('error', () => {
        if (current) {
          lastError = '音频播放失败'
          log('tts audio element error')
        }
        onAudioDone()
      })
      return audio
    }

    function releaseCurrentAudio() {
      if (audio) {
        try { audio.pause() } catch (error) { /* ignore */ }
        try { audio.removeAttribute('src'); audio.load() } catch (error) { /* ignore */ }
      }
      if (currentUrl) {
        try { URL.revokeObjectURL(currentUrl) } catch (error) { /* ignore */ }
        currentUrl = ''
      }
    }

    function cancelSystemSpeech() {
      systemUtterance = null
      const synth = getSpeechSynthesis()
      if (synth && typeof synth.cancel === 'function') {
        try { synth.cancel() } catch (error) { /* ignore */ }
      }
    }

    function clearSpeakTimer() {
      if (speakTimer) {
        clearTimeout(speakTimer)
        speakTimer = null
      }
    }

    function armSpeakTimer(item, itemGeneration) {
      clearSpeakTimer()
      const base = estimateSpeechTimeoutMs(item.text, item.rate)
      const delay = Math.max(2000, Math.min(120000, Math.round(base * timeoutScale)))
      speakTimer = setTimeout(() => {
        speakTimer = null
        if (itemGeneration !== generation || current !== item || !speaking) return
        failCurrent('语音播放超时（看门狗已跳过）')
      }, delay)
    }

    function onAudioDone() {
      if (!speaking) return
      clearSpeakTimer()
      speaking = false
      current = null
      systemUtterance = null
      releaseCurrentAudio()
      emit()
      setTimeout(() => { try { pump() } catch (error) { /* ignore */ } }, 0)
    }

    function clearQueue() {
      for (const item of queue) item.cancelled = true
      queue = []
    }

    function stop(clearDedupe) {
      generation += 1
      clearSpeakTimer()
      clearQueue()
      speaking = false
      current = null
      cancelSystemSpeech()
      releaseCurrentAudio()
      if (clearDedupe !== false) lastSpokenNorm = ''
      emit()
    }

    function setConfig(next) {
      const source = next || {}
      const previous = config
      const provider = normalizeProvider(source.provider || source.ttsProvider)
      const changedSynthesis = previous.provider !== provider ||
        previous.targetLanguage !== (source.targetLanguage || 'zh-Hans') ||
        previous.voice !== String(source.voice || '') ||
        Number(previous.rate || 0) !== Number(source.rate || 0)
      config = {
        enabled: source.ttsEnabled === true || source.enabled === true,
        provider,
        targetLanguage: source.targetLanguage || 'zh-Hans',
        voice: String(source.voice || ''),
        rate: Number.isFinite(Number(source.rate)) ? Math.round(Number(source.rate)) : 0,
        volume: Number.isFinite(Number(source.volume))
          ? Math.max(0, Math.min(100, Math.round(Number(source.volume))))
          : 80
      }
      if (audio) audio.volume = config.volume / 100
      if (!config.enabled) {
        stop(true)
        return
      }
      if (changedSynthesis) {
        stop(true)
      } else {
        emit()
      }
    }

    function minTextForSynth(text) {
      return collapseRepeatedSpeech(text)
    }

    function requestSynthesis(item) {
      if (!synthesize) {
        return Promise.resolve({ ok: false, error: 'TTS 接口不可用' })
      }
      const request = {
        text: minTextForSynth(item.text),
        targetLanguage: item.targetLanguage,
        provider: config.provider,
        voice: item.voice,
        rate: item.rate
      }
      return Promise.resolve(synthesize(request)).then((result) => {
        if (result && result.ok) {
          stats.lastLatencyMs = Number(result.elapsedMs) || 0
          if (result.cached) stats.cacheHits += 1
        }
        return result || { ok: false, error: 'TTS 无响应' }
      }).catch((error) => ({ ok: false, error: String((error && error.message) || error) }))
    }

    function dropOverflow() {
      while (queue.length >= MAX_QUEUE) {
        const dropped = queue.shift()
        dropped.cancelled = true
        stats.dropped += 1
        log(`tts queue overflow, dropped outdated "${String(dropped.text || '').slice(0, 24)}"`)
      }
    }

    function handleResult(payload) {
      if (!config.enabled) {
        stats.skipped += 1
        return false
      }
      const p = payload || {}
      if (p.discard === true || p.final === false) return false
      if (p.music === true) {
        stats.skipped += 1
        return false
      }
      if (p.translated !== true) {
        stats.skipped += 1
        return false
      }
      const rawText = String(p.translation || '').trim()
      const text = collapseRepeatedSpeech(rawText)
      if (!isSpeakableText(text)) {
        stats.skipped += 1
        return false
      }
      if (Date.now() - lastErrorAt < ERROR_COOLDOWN_MS) {
        stats.skipped += 1
        return false
      }
      const norm = normalizeSpeechText(text)
      if (!norm) {
        stats.skipped += 1
        return false
      }
      if (norm === lastSpokenNorm) {
        stats.deduped += 1
        return false
      }
      lastSpokenNorm = norm
      stats.requested += 1
      const item = {
        id: p.id || `tts-${Date.now()}-${stats.requested}`,
        text,
        targetLanguage: p.targetLanguage || config.targetLanguage,
        voice: config.voice,
        rate: config.rate,
        cancelled: false,
        generation
      }
      dropOverflow()
      // Edge/mili start synthesizing immediately (prefetch) even while another
      // line is playing; system speech is synthesized inline by pump().
      item.ready = config.provider !== 'system' ? requestSynthesis(item) : Promise.resolve({ ok: true, system: true })
      queue.push(item)
      emit()
      pump()
      return true
    }

    // Speculative warm-up from an interim translation while the current line
    // is still speaking; final results become a persistent cache hit. One
    // request in flight, throttled to avoid hammering the free Edge endpoint.
    function prefetchTranslation(payload) {
      if (!config.enabled || !synthesize || config.provider === 'system') return false
      const p = payload || {}
      if (!p.translation || p.music === true) return false
      const text = collapseRepeatedSpeech(String(p.translation).trim())
      if (!isSpeakableText(text) || text.length < 4) return false
      const norm = normalizeSpeechText(text)
      if (!norm || norm === lastSpokenNorm) return false
      if (current && normalizeSpeechText(current.text) === norm) return false
      if (queue.some(item => normalizeSpeechText(item.text) === norm)) return false
      if (prefetchInFlight) return false
      const now = Date.now()
      if (now - lastPrefetchAt < PREFETCH_MIN_INTERVAL_MS) return false
      lastPrefetchAt = now
      prefetchInFlight = true
      stats.prefetches += 1
      requestSynthesis({
        text,
        targetLanguage: p.targetLanguage || config.targetLanguage,
        voice: config.voice,
        rate: config.rate
      }).then((result) => {
        prefetchInFlight = false
        if (result && result.ok && result.cached) stats.cacheHits += 1
        emit()
      }).catch(() => { prefetchInFlight = false })
      return true
    }

    function failCurrent(message) {
      stats.failed += 1
      lastError = String(message || 'TTS 失败')
      lastErrorAt = Date.now()
      log('tts failed: ' + lastError)
      clearSpeakTimer()
      cancelSystemSpeech()
      onAudioDone()
    }

    function pumpSystem(item, itemGeneration) {
      const synth = getSpeechSynthesis()
      const Utterance = getUtteranceCtor()
      if (!synth || typeof synth.speak !== 'function' || !Utterance) {
        failCurrent('系统语音合成不可用')
        return
      }
      try {
        const utterance = new Utterance(item.text)
        utterance.lang = systemLangTag(item.targetLanguage || config.targetLanguage)
        const voice = pickSystemVoice(synth, item.voice || config.voice, item.targetLanguage || config.targetLanguage)
        if (voice) utterance.voice = voice
        utterance.rate = Math.max(0.5, Math.min(2, 1 + Number(item.rate || config.rate || 0) / 100))
        utterance.volume = Math.max(0, Math.min(1, config.volume / 100))
        systemUtterance = utterance
        utterance.onend = () => {
          if (itemGeneration !== generation || current !== item) return
          onAudioDone()
        }
        utterance.onerror = (event) => {
          if (itemGeneration !== generation || current !== item) return
          const reason = event && event.error ? String(event.error) : 'system speech error'
          if (reason === 'canceled' || reason === 'interrupted') return
          failCurrent('系统语音失败: ' + reason)
        }
        stats.spoken += 1
        armSpeakTimer(item, itemGeneration)
        emit()
        synth.speak(utterance)
      } catch (error) {
        failCurrent(String((error && error.message) || error))
      }
    }

    function pump() {
      if (speaking || !queue.length) return
      if (!config.enabled) {
        clearQueue()
        return
      }
      const item = queue.shift()
      if (item.cancelled || item.generation !== generation) {
        setTimeout(pump, 0)
        return
      }
      speaking = true
      current = item
      emit()
      const itemGeneration = generation
      if (config.provider === 'system') {
        pumpSystem(item, itemGeneration)
        return
      }
      Promise.resolve(item.ready).then((result) => {
        if (item.cancelled || itemGeneration !== generation || !config.enabled) {
          if (speaking && current === item) onAudioDone()
          return
        }
        if (!result || !result.ok) {
          failCurrent((result && result.error) || 'TTS 失败')
          return
        }
        let url = ''
        try {
          url = buildAudioUrl(result)
        } catch (error) {
          url = ''
        }
        if (!url) {
          failCurrent('TTS 音频为空')
          return
        }
        const node = ensureAudio()
        currentUrl = url
        try {
          node.volume = config.volume / 100
          node.src = url
          const played = node.play()
          if (played && typeof played.catch === 'function') {
            played.catch((error) => {
              if (item.cancelled || itemGeneration !== generation) return
              failCurrent(`音频播放失败: ${String((error && error.message) || error)}`)
            })
          }
          armSpeakTimer(item, itemGeneration)
          stats.spoken += 1
        } catch (error) {
          failCurrent(String((error && error.message) || error))
        }
      }).catch((error) => {
        if (current === item) failCurrent(String((error && error.message) || error))
      })
    }

    function replayLast() {
      return current ? current.text : ''
    }

    return {
      setConfig,
      handleResult,
      prefetchTranslation,
      stop,
      getState: snapshot,
      replayLast,
      _normalizeSpeechText: normalizeSpeechText,
      _collapseRepeatedSpeech: collapseRepeatedSpeech,
      _isSpeakableText: isSpeakableText,
      _buildAudioUrl: buildAudioUrl,
      _estimateSpeechTimeoutMs: estimateSpeechTimeoutMs
    }
  }

  window.TVTtsPlayer = {
    createTtsPlayer,
    normalizeSpeechText,
    collapseRepeatedSpeech,
    isSpeakableText,
    buildAudioUrl,
    estimateSpeechTimeoutMs,
    systemLangTag,
    pickSystemVoice,
    listSystemVoices
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = window.TVTtsPlayer
})()