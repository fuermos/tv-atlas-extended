// TV Atlas — subtitle settings & TTS UI controller (1.13.0).
// Extracted from renderer/app.js: modal form fill/save, readability style
// controls, TTS voice/cache controls, subtitle history editor, ASR connection
// tests and redacted diagnostics. State stays owned by app.js and is synced on
// every public entry point through ctx getters/setters.
(function (root, factory) {
  'use strict'
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.TVSubtitleSettings = api
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict'

  const MILI_FALLBACK_VOICES = [
    { id: 'suqing', label: '苏晴 · 女声（默认）' },
    { id: 'linxi', label: '林溪 · 女声' },
    { id: 'luchuan', label: '陆川 · 男声' }
  ]

  function formatTtsCacheStats(stats) {
    const SD = typeof window !== 'undefined' && window.TVSubtitleDiagnostics
    return SD && typeof SD.formatTtsCacheStats === 'function' ? SD.formatTtsCacheStats(stats) : ''
  }

  function formatSubtitleCacheStats(stats) {
    const SD = typeof window !== 'undefined' && window.TVSubtitleDiagnostics
    return SD && typeof SD.formatSubtitleCacheStats === 'function' ? SD.formatSubtitleCacheStats(stats) : ''
  }

  function formatSubtitleSeconds(ms) {
    const U = typeof window !== 'undefined' && window.TVUtils
    return U && typeof U.formatSubtitleSeconds === 'function' ? U.formatSubtitleSeconds(ms) : String(ms || 0)
  }

  function createSubtitleSettingsController(ctx) {
    const context = ctx && typeof ctx === 'object' ? ctx : {}
    const el = context.el
    const TA = context.TA || {}
    const SD = context.SD || {}
    const US = context.US || {}
    const canUseSubtitles = typeof context.canUseSubtitles === 'function' ? context.canUseSubtitles : () => false
    const subtitleErrorText = typeof context.subtitleErrorText === 'function' ? context.subtitleErrorText : error => String((error && error.message) || error || '')
    const subtitleTtsGateOpen = typeof context.subtitleTtsGateOpen === 'function' ? context.subtitleTtsGateOpen : () => false
    const updateVolumeUI = typeof context.updateVolumeUI === 'function' ? context.updateVolumeUI : () => {}
    const updateSubtitleLatencyUI = typeof context.updateSubtitleLatencyUI === 'function' ? context.updateSubtitleLatencyUI : () => {}
    const updateSubtitleUI = typeof context.updateSubtitleUI === 'function' ? context.updateSubtitleUI : () => {}
    const syncTtsConfig = typeof context.syncTtsConfig === 'function' ? context.syncTtsConfig : () => {}

    let subtitleConfig = typeof context.getConfig === 'function' ? (context.getConfig() || {}) : {}
    let subtitleHistory = typeof context.getHistory === 'function' ? (context.getHistory() || []) : []
    let subtitleSession = typeof context.getSession === 'function' ? context.getSession() : { finals: 0 }
    let lastAsrTestResult = null
    let lastBuiltinAsrTestResult = null
    let subtitleCachePollTimer = null
    let ttsPreviewAudio = null
    let ttsVoiceOptionsCache = { lang: '', voices: [] }

    function syncFromApp() {
      if (typeof context.getConfig === 'function') {
        const config = context.getConfig()
        if (config && config !== subtitleConfig) subtitleConfig = config
      }
      if (typeof context.getHistory === 'function') {
        const history = context.getHistory()
        if (Array.isArray(history)) subtitleHistory = history
      }
      if (typeof context.getSession === 'function') {
        const session = context.getSession()
        if (session) subtitleSession = session
      }
    }

    function setSubtitleConfig(next) {
      subtitleConfig = next
      if (typeof context.setConfig === 'function') context.setConfig(next)
    }

    function setHistory(next) {
      subtitleHistory = Array.isArray(next) ? next : []
      if (typeof context.setHistory === 'function') context.setHistory(subtitleHistory)
    }

    function withState(fn) {
      return function () {
        syncFromApp()
        return fn.apply(null, arguments)
      }
    }

  function updateOverlayControlLabels() {
    if (el.subtitleOverlayFontSizeValue && el.subtitleOverlayFontSize) {
      el.subtitleOverlayFontSizeValue.textContent = String(Math.round(Number(el.subtitleOverlayFontSize.value) || 24)) + 'px'
    }
    if (el.subtitleOverlayOpacityValue && el.subtitleOverlayOpacity) {
      el.subtitleOverlayOpacityValue.textContent = String(Math.round(Number(el.subtitleOverlayOpacity.value) || 85)) + '%'
    }
    updateSubtitleStylePreview()
  }

  function subtitleStyleModule() {
    return window.TVSubtitleStyle && typeof window.TVSubtitleStyle.normalize === 'function'
      ? window.TVSubtitleStyle
      : null
  }

  function readSubtitleStyleForm() {
    const mod = subtitleStyleModule()
    const raw = {
      inlineFontSize: el.subtitleInlineFontSize ? Number(el.subtitleInlineFontSize.value) : undefined,
      subtitleBackgroundOpacity: el.subtitleBackgroundOpacity ? Number(el.subtitleBackgroundOpacity.value) / 100 : undefined,
      subtitleOutline: el.subtitleOutline ? Number(el.subtitleOutline.value) : undefined,
      subtitleMaxLines: el.subtitleMaxLines ? Number(el.subtitleMaxLines.value) : undefined
    }
    if (mod) return mod.normalize(raw)
    return {
      inlineFontSize: 15,
      subtitleBackgroundOpacity: 0,
      subtitleOutline: 0,
      subtitleMaxLines: 2
    }
  }

  function updateSubtitleStyleLabels() {
    const style = readSubtitleStyleForm()
    if (el.subtitleInlineFontSizeValue) el.subtitleInlineFontSizeValue.textContent = style.inlineFontSize + 'px'
    if (el.subtitleBackgroundOpacityValue) el.subtitleBackgroundOpacityValue.textContent = Math.round(style.subtitleBackgroundOpacity * 100) + '%'
    if (el.subtitleOutlineValue) el.subtitleOutlineValue.textContent = style.subtitleOutline + 'px'
  }

  function updateSubtitleStylePreview() {
    const preview = el.subtitleStylePreview
    if (!preview) return
    const mod = subtitleStyleModule()
    const style = readSubtitleStyleForm()
    const isOverlay = Boolean(el.subtitleDisplayMode && el.subtitleDisplayMode.value === 'overlay')
    const overlayFontSize = el.subtitleOverlayFontSize ? Number(el.subtitleOverlayFontSize.value) || 24 : 24
    const overlayOpacity = el.subtitleOverlayOpacity ? (Number(el.subtitleOverlayOpacity.value) || 85) / 100 : 0.85
    const showOriginal = !el.subtitleShowOriginal || el.subtitleShowOriginal.checked !== false
    preview.classList.toggle('overlay-mode', isOverlay)
    if (mod && typeof mod.previewModel === 'function') {
      const model = mod.previewModel(style, {
        displayMode: isOverlay ? 'overlay' : 'inline',
        overlayFontSize,
        overlayOpacity,
        showOriginal
      })
      mod.applyVars(preview, model.variables)
      if (el.subtitleStylePreviewMeta) el.subtitleStylePreviewMeta.textContent = model.summary
    }
    if (el.subtitlePreviewOriginal) el.subtitlePreviewOriginal.hidden = !showOriginal
  }

  function resetSubtitleStyleForm() {
    const mod = subtitleStyleModule()
    const defaults = mod ? mod.DEFAULTS : { inlineFontSize: 15, subtitleBackgroundOpacity: 0, subtitleOutline: 0, subtitleMaxLines: 2 }
    if (el.subtitleInlineFontSize) el.subtitleInlineFontSize.value = String(defaults.inlineFontSize)
    if (el.subtitleBackgroundOpacity) el.subtitleBackgroundOpacity.value = String(Math.round(defaults.subtitleBackgroundOpacity * 100))
    if (el.subtitleOutline) el.subtitleOutline.value = String(defaults.subtitleOutline)
    if (el.subtitleMaxLines) el.subtitleMaxLines.value = String(defaults.subtitleMaxLines)
    updateSubtitleStyleLabels()
    updateSubtitleStylePreview()
  }

  function applySubtitleStyle() {
    if (!el.subtitleOverlay) return
    const mod = subtitleStyleModule()
    if (!mod) return
    mod.applyVars(el.subtitleOverlay, mod.inlineVars(subtitleConfig))
  }

  function showSubtitleMessage(text, kind) {
    if (!el.subtitleTestResult) return
    el.subtitleTestResult.hidden = false
    el.subtitleTestResult.className = 'sub-test-result' + (kind ? ' ' + kind : '')
    el.subtitleTestResult.textContent = text
  }

  async function exportSubtitleHistory() {
    if (typeof TA.subtitleExportHistory !== 'function') return
    if (!subtitleHistory.length) {
      showSubtitleMessage('暂无可导出的字幕记录：先开启字幕播放一段，再回来导出。', 'error')
      return
    }
    const button = el.subtitleExportBtn
    const originalLabel = button ? button.textContent : ''
    if (button) {
      button.disabled = true
      button.textContent = '导出中…'
    }
    try {
      const format = el.subtitleExportFormat ? el.subtitleExportFormat.value : 'csv'
      const result = await TA.subtitleExportHistory({
        format,
        lines: subtitleHistory.map(record => ({
          startMs: record.startMs,
          endMs: record.endMs,
          language: record.language,
          original: record.original,
          translation: record.translation,
          error: record.error
        }))
      })
      if (result && result.ok) {
        showSubtitleMessage(`已导出 ${result.count || subtitleHistory.length} 条字幕：${result.path || ''}`, 'ok')
      } else if (result && result.canceled) {
        showSubtitleMessage('已取消导出', '')
      } else {
        showSubtitleMessage('导出失败：' + ((result && result.error) || '未知错误'), 'error')
      }
    } catch (error) {
      showSubtitleMessage('导出失败：' + subtitleErrorText(error), 'error')
    } finally {
      if (button) {
        button.disabled = false
        button.textContent = originalLabel
      }
    }
  }

  function updateSubtitleDisplayFields() {
    if (!el.subtitleDisplayMode) return
    const isOverlay = el.subtitleDisplayMode.value === 'overlay'
    if (el.subtitleOverlayOptions) el.subtitleOverlayOptions.hidden = !isOverlay
    updateSubtitleStylePreview()
  }

  function updateTtsFields() {
    const enabled = Boolean(el.subtitleTtsEnabled && el.subtitleTtsEnabled.checked)
    if (el.subtitleTtsFields) el.subtitleTtsFields.hidden = !enabled
    updateTtsProviderFields()
  }

  function updateTtsProviderFields() {
    const provider = el.subtitleTtsProvider ? String(el.subtitleTtsProvider.value || '').toLowerCase() : 'edge'
    const isMili = provider === 'mili'
    const local = isMili && Boolean(el.subtitleTtsMiliLocal && el.subtitleTtsMiliLocal.checked)
    if (el.subtitleTtsMiliModeRow) el.subtitleTtsMiliModeRow.hidden = !isMili
    if (el.subtitleTtsMiliLocalFields) el.subtitleTtsMiliLocalFields.hidden = !local
    if (el.subtitleTtsMiliBuiltinHint) el.subtitleTtsMiliBuiltinHint.hidden = !isMili || local
  }

  function updateTtsControlLabels() {
    if (el.subtitleTtsRate && el.subtitleTtsRateValue) {
      const rate = Math.round(Number(el.subtitleTtsRate.value) || 0)
      el.subtitleTtsRateValue.textContent = (rate > 0 ? '+' : '') + rate + '%'
    }
    if (el.subtitleTtsVolume && el.subtitleTtsVolumeValue) {
      const volume = Math.max(0, Math.min(100, Math.round(Number(el.subtitleTtsVolume.value) || 0)))
      el.subtitleTtsVolumeValue.textContent = volume + '%'
    }
  }

  async function refreshTtsVoiceOptions(targetLanguage, selectedVoice, provider) {
    if (!el.subtitleTtsVoice) return
    const lang = targetLanguage || 'zh-Hans'
    const prov = provider || (el.subtitleTtsProvider ? el.subtitleTtsProvider.value : 'edge')
    let voices = []
    if (prov === 'system') {
      try {
        if (window.TVTtsPlayer && typeof window.TVTtsPlayer.listSystemVoices === 'function') {
          voices = window.TVTtsPlayer.listSystemVoices(lang)
        }
      } catch (error) {
        voices = []
      }
    } else if (prov === 'mili') {
      try {
        if (typeof TA.ttsVoices === 'function') {
          voices = await TA.ttsVoices(lang, 'mili')
        }
      } catch (error) {
        voices = []
      }
      if (!Array.isArray(voices) || !voices.length) voices = MILI_FALLBACK_VOICES.slice()
    } else {
      try {
        if (typeof TA.ttsVoices === 'function') {
          voices = await TA.ttsVoices(lang, 'edge')
        } else if (window.TVTtsVoiceFallback && Array.isArray(window.TVTtsVoiceFallback[lang])) {
          voices = window.TVTtsVoiceFallback[lang]
        }
      } catch (error) {
        voices = []
      }
    }
    if (!Array.isArray(voices)) voices = []
    ttsVoiceOptionsCache = { lang, provider: prov, voices }
    el.subtitleTtsVoice.innerHTML = ''
    for (const voice of voices) {
      const option = document.createElement('option')
      option.value = String(voice.id || '')
      option.textContent = String(voice.label || voice.id || '')
      el.subtitleTtsVoice.appendChild(option)
    }
    if (!voices.length && prov === 'system') {
      const option = document.createElement('option')
      option.value = ''
      option.textContent = '系统暂无可用本地音色'
      el.subtitleTtsVoice.appendChild(option)
    }
    const wanted = String(selectedVoice || '')
    if (wanted && voices.some(voice => voice.id === wanted)) {
      el.subtitleTtsVoice.value = wanted
    } else if (voices.length) {
      el.subtitleTtsVoice.value = voices[0].id
    }
  }

  async function refreshTtsCacheState(silent) {
    if (!el.subtitleTtsCacheState) return
    if (typeof TA.ttsStats !== 'function') {
      el.subtitleTtsCacheState.textContent = '当前版本不支持语音缓存'
      return
    }
    if (silent !== true) {
      el.subtitleTtsCacheState.textContent = '读取中…'
      el.subtitleTtsCacheState.className = 'sub-engine-state'
    }
    try {
      const stats = await TA.ttsStats()
      el.subtitleTtsCacheState.textContent = formatTtsCacheStats(stats)
      el.subtitleTtsCacheState.className = 'sub-engine-state'
    } catch (error) {
      if (silent === true) return
      el.subtitleTtsCacheState.textContent = '语音缓存状态读取失败：' + subtitleErrorText(error)
      el.subtitleTtsCacheState.className = 'sub-engine-state error'
    }
  }

  async function clearTtsCache() {
    if (typeof TA.ttsClearCache !== 'function') return
    const button = el.subtitleTtsClearCacheBtn
    if (button) button.disabled = true
    try {
      const result = await TA.ttsClearCache()
      if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = `已清空语音缓存（${(result && result.removed) || 0} 句）`
        el.subtitleTtsTestResult.className = 'sub-engine-state ok'
      }
      await refreshTtsCacheState()
    } catch (error) {
      if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = '清空语音缓存失败：' + subtitleErrorText(error)
        el.subtitleTtsTestResult.className = 'sub-engine-state error'
      }
    } finally {
      if (button) button.disabled = false
    }
  }

  function systemTtsSampleText(targetLanguage) {
    const samples = {
      'zh-Hans': '你好，这是电视字幕语音播报试听。',
      'zh-Hant': '你好，這是電視字幕語音播報試聽。',
      en: 'Hello, this is a preview of the subtitle voice narration.',
      ja: 'こんにちは、字幕の音声読み上げのプレビューです。',
      ko: '안녕하세요, 자막 음성 읽기 미리듣기입니다.',
      es: 'Hola, esta es una vista previa de la narración de subtítulos.',
      fr: 'Bonjour, ceci est un aperçu de la lecture des sous-titres.',
      de: 'Hallo, dies ist eine Vorschau der Untertitel-Sprachausgabe.',
      ru: 'Здравствуйте, это пример озвучивания субтитров.',
      pt: 'Olá, esta é uma prévia da narração de legendas.'
    }
    return samples[targetLanguage] || samples['zh-Hans']
  }

  function testSystemTtsVoice(targetLanguage, voiceId, rate, volume) {
    return new Promise((resolve, reject) => {
      const synth = window.speechSynthesis
      const Utterance = window.SpeechSynthesisUtterance
      if (!synth || typeof synth.speak !== 'function' || typeof Utterance !== 'function') {
        reject(new Error('当前系统不支持本地语音合成'))
        return
      }
      try { synth.cancel() } catch (error) { /* ignore */ }
      const startedAt = Date.now()
      const text = systemTtsSampleText(targetLanguage)
      const utterance = new Utterance(text)
      utterance.lang = window.TVTtsPlayer && typeof window.TVTtsPlayer.systemLangTag === 'function'
        ? window.TVTtsPlayer.systemLangTag(targetLanguage)
        : 'zh-CN'
      const voices = typeof synth.getVoices === 'function' ? Array.from(synth.getVoices() || []) : []
      const wanted = String(voiceId || '')
      const voice = voices.find(item => item.voiceURI === wanted || item.name === wanted)
      if (voice) utterance.voice = voice
      utterance.rate = Math.max(0.5, Math.min(2, 1 + Number(rate || 0) / 100))
      utterance.volume = Math.max(0, Math.min(1, Number(volume === undefined ? 80 : volume) / 100))
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { synth.cancel() } catch (error) { /* ignore */ }
        reject(new Error('本地语音试听超时'))
      }, 8000)
      const done = (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) reject(error)
        else resolve({ ok: true, elapsedMs: Date.now() - startedAt, voice: voice ? voice.name : '', text })
      }
      utterance.onend = () => done(null)
      utterance.onerror = event => {
        const reason = event && event.error ? String(event.error) : '未知错误'
        if (reason === 'canceled' || reason === 'interrupted') return
        done(new Error('系统语音失败: ' + reason))
      }
      try {
        synth.speak(utterance)
      } catch (error) {
        done(error)
      }
    })
  }

  async function testTtsVoice() {
    if (!el.subtitleTtsTestBtn) return
    const provider = el.subtitleTtsProvider ? el.subtitleTtsProvider.value : 'edge'
    const targetLanguage = el.subtitleTargetLanguage ? el.subtitleTargetLanguage.value : 'zh-Hans'
    const voice = el.subtitleTtsVoice ? el.subtitleTtsVoice.value : ''
    const rate = el.subtitleTtsRate ? Number(el.subtitleTtsRate.value) || 0 : 0
    const volume = el.subtitleTtsVolume ? Number(el.subtitleTtsVolume.value) || 0 : 80
    const miliMode = provider === 'mili' && el.subtitleTtsMiliLocal && el.subtitleTtsMiliLocal.checked ? 'local' : 'builtin'
    const miliServerUrl = el.subtitleTtsMiliServerUrl ? el.subtitleTtsMiliServerUrl.value.trim() : ''
    const miliApiKey = el.subtitleTtsMiliApiKey ? el.subtitleTtsMiliApiKey.value.trim() : ''
    if (provider !== 'system' && typeof TA.ttsTest !== 'function') return
    const button = el.subtitleTtsTestBtn
    const originalLabel = button.textContent
    button.disabled = true
    if (el.subtitleTtsTestResult) {
      el.subtitleTtsTestResult.textContent = provider === 'system'
        ? '正在调用系统本地语音…'
        : (provider === 'mili'
          ? (miliMode === 'local' ? '正在请求本地 mili-tts 服务…' : '正在合成内置 mili-tts…')
          : '正在请求 Edge TTS…')
      el.subtitleTtsTestResult.className = 'sub-engine-state'
    }
    try {
      if (provider === 'system') {
        button.textContent = '播报中…'
        const result = await testSystemTtsVoice(targetLanguage, voice, rate, volume)
        if (el.subtitleTtsTestResult) {
          el.subtitleTtsTestResult.textContent = `试听成功 · 系统本地语音${result.voice ? ' · ' + result.voice : ''} · ${result.elapsedMs || 0}ms`
          el.subtitleTtsTestResult.className = 'sub-engine-state ok'
        }
        return
      }
      button.textContent = '合成中…'
      const payload = { provider, targetLanguage, voice, rate }
      if (provider === 'mili') {
        payload.miliMode = miliMode
        payload.miliServerUrl = miliServerUrl
        payload.miliApiKey = miliApiKey
      }
      const result = await TA.ttsTest(payload)
      if (result && result.ok) {
        if (el.subtitleTtsTestResult) {
          const engineLabel = provider === 'mili'
            ? (miliMode === 'local' ? '本地部署 mili-tts' : '内置 mili-tts')
            : 'Edge TTS'
          el.subtitleTtsTestResult.textContent = `试听成功 · ${engineLabel} · ${result.elapsedMs || 0}ms · ${result.cached ? '语料缓存命中' : '已新合成'}`
          el.subtitleTtsTestResult.className = 'sub-engine-state ok'
        }
        try {
          if (window.TVTtsPlayer && typeof window.TVTtsPlayer.buildAudioUrl === 'function') {
            const url = window.TVTtsPlayer.buildAudioUrl(result)
            if (url) {
              if (ttsPreviewAudio) {
                try { ttsPreviewAudio.pause() } catch (error) { /* ignore */ }
              }
              ttsPreviewAudio = new Audio(url)
              ttsPreviewAudio.volume = Math.max(0, Math.min(1, volume / 100))
              ttsPreviewAudio.play().catch(() => {})
            }
          }
        } catch (error) { /* preview playback failure does not invalidate synthesis */ }
      } else if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = '试听失败：' + ((result && result.error) || '未知错误')
        el.subtitleTtsTestResult.className = 'sub-engine-state error'
      }
    } catch (error) {
      if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = '试听失败：' + subtitleErrorText(error)
        el.subtitleTtsTestResult.className = 'sub-engine-state error'
      }
    } finally {
      button.disabled = false
      button.textContent = originalLabel
    }
  }

  function openHistoryEditor() {
    if (!el.historyModal) return
    el.historyModal.hidden = false
    renderHistoryEditor()
  }

  function closeHistoryEditor() {
    if (el.historyModal) el.historyModal.hidden = true
    if (ttsPreviewAudio) {
      try { ttsPreviewAudio.pause() } catch (error) { /* ignore */ }
    }
  }

  function renderHistoryEditor() {
    if (!el.historyEditorList) return
    const total = subtitleHistory.length
    if (el.historyEditorCount) el.historyEditorCount.textContent = total ? `${total} 条记录` : '0 条'
    el.historyEditorList.innerHTML = ''
    if (!total) {
      const empty = document.createElement('div')
      empty.className = 'sub-hint'
      empty.textContent = '暂时没有字幕记录：播放并开启字幕后，再回来校对或导出。'
      el.historyEditorList.appendChild(empty)
      return
    }
    const startIndex = Math.max(0, total - 200)
    const shown = subtitleHistory.slice(startIndex)
    const fragment = document.createDocumentFragment()
    shown.forEach((record, offset) => {
      const index = startIndex + offset
      const row = document.createElement('div')
      row.className = 'history-row'
      row.dataset.index = String(index)
      const meta = document.createElement('div')
      meta.className = 'history-meta'
      const time = document.createElement('span')
      time.textContent = `#${index + 1} · ${formatSubtitleSeconds(record.startMs)} · ${record.language || 'auto'}`
      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'sub-btn history-delete-btn'
      del.textContent = '删除'
      del.addEventListener('click', () => {
        const realIndex = subtitleHistory.findIndex(item => item.id === record.id)
        if (realIndex >= 0) subtitleHistory.splice(realIndex, 1)
        if (subtitleSession) subtitleSession.finals = subtitleHistory.length
        updateSubtitleLatencyUI()
        renderHistoryEditor()
      })
      meta.appendChild(time)
      meta.appendChild(del)
      const originalField = document.createElement('textarea')
      originalField.className = 'sub-input history-textarea'
      originalField.rows = 1
      originalField.placeholder = '原文'
      originalField.value = record.original || ''
      originalField.addEventListener('input', () => {
        const target = subtitleHistory.find(item => item.id === record.id)
        if (target) target.original = originalField.value
      })
      const translationField = document.createElement('textarea')
      translationField.className = 'sub-input history-textarea'
      translationField.rows = 1
      translationField.placeholder = '译文（导出内容以译文为准）'
      translationField.value = record.translation || ''
      translationField.addEventListener('input', () => {
        const target = subtitleHistory.find(item => item.id === record.id)
        if (target) target.translation = translationField.value
      })
      row.appendChild(meta)
      row.appendChild(originalField)
      row.appendChild(translationField)
      fragment.appendChild(row)
    })
    el.historyEditorList.appendChild(fragment)
  }

  function updateSubtitleEngineFields() {
    if (!el.subtitleExternalAsrFields || !el.subtitleEngine) return
    const nonWindows = Boolean(TA.platform && TA.platform !== 'win32')
    if (el.subtitleCrossPlatformFields) el.subtitleCrossPlatformFields.hidden = !nonWindows
    if (nonWindows) el.subtitleEngine.value = 'external'
    el.subtitleExternalAsrFields.hidden = el.subtitleEngine.value !== 'external'
    if (el.subtitleBuiltinAsrTestBtn) {
      el.subtitleBuiltinAsrTestBtn.hidden = nonWindows
      el.subtitleBuiltinAsrTestBtn.disabled = nonWindows
    }
    if (el.subtitleBuiltinAsrHint) {
      el.subtitleBuiltinAsrHint.textContent = nonWindows
        ? '复制脱敏 ASR 诊断（不含 API Key 与查询参数）；Linux/macOS 请使用外置 ASR 连接测试。'
        : 'Windows 下在独立进程检查 SenseVoice、Whisper 与 Smart Turn 的模型加载和一次短音频推理，不打断当前字幕；诊断只含脱敏信息。'
    }
  }

  function fillSubtitleModal() {
    el.subtitleBaseUrl.value = subtitleConfig.baseUrl || ''
    el.subtitleModel.value = subtitleConfig.model || ''
    el.subtitleApiKey.value = subtitleConfig.apiKey || ''
    if (el.subtitleFallbackBaseUrl) el.subtitleFallbackBaseUrl.value = subtitleConfig.fallbackBaseUrl || ''
    if (el.subtitleFallbackModel) el.subtitleFallbackModel.value = subtitleConfig.fallbackModel || ''
    if (el.subtitleFallbackApiKey) el.subtitleFallbackApiKey.value = subtitleConfig.fallbackApiKey || ''
    if (el.subtitleExternalAsrUrl) el.subtitleExternalAsrUrl.value = subtitleConfig.externalAsrUrl || ''
    if (el.subtitleExternalAsrModel) el.subtitleExternalAsrModel.value = subtitleConfig.externalAsrModel || 'Qwen3-ASR-0.6B'
    if (el.subtitleExternalAsrApiKey) el.subtitleExternalAsrApiKey.value = subtitleConfig.externalAsrApiKey || ''
    if (el.subtitleAsrTestResult) {
      el.subtitleAsrTestResult.hidden = true
      el.subtitleAsrTestResult.textContent = ''
      el.subtitleAsrTestResult.className = 'sub-test-result'
    }
    if (el.subtitleBuiltinAsrResult) {
      el.subtitleBuiltinAsrResult.hidden = true
      el.subtitleBuiltinAsrResult.textContent = ''
      el.subtitleBuiltinAsrResult.className = 'sub-test-result'
    }
    lastAsrTestResult = null
    lastBuiltinAsrTestResult = null
    if (el.subtitleAsrDiagStatus) {
      el.subtitleAsrDiagStatus.textContent = ''
      el.subtitleAsrDiagStatus.classList.remove('error')
    }
    const language = subtitleConfig.sourceLanguage || 'auto'
    const exists = Array.from(el.subtitleLanguage.options).some(option => option.value === language)
    if (!exists && language) {
      const option = document.createElement('option')
      option.value = language
      option.textContent = language
      el.subtitleLanguage.appendChild(option)
    }
    el.subtitleLanguage.value = language
    if (el.subtitleEngine) {
      const nonWindows = Boolean(TA.platform && TA.platform !== 'win32')
      if (nonWindows) {
        for (const option of el.subtitleEngine.options) {
          if (option.value !== 'external') option.disabled = true
        }
        el.subtitleEngine.value = 'external'
      } else {
        const engine = subtitleConfig.engine || 'auto'
        const hasEngine = Array.from(el.subtitleEngine.options).some(option => option.value === engine)
        el.subtitleEngine.value = hasEngine ? engine : 'auto'
      }
    }
    if (el.subtitleCrossPlatformCapture) {
      el.subtitleCrossPlatformCapture.checked = subtitleConfig.crossPlatformCapture === true
    }
    updateSubtitleEngineFields()
    if (el.subtitlePreviewMode) {
      const previewMode = subtitleConfig.previewMode || 'early'
      const hasMode = Array.from(el.subtitlePreviewMode.options).some(option => option.value === previewMode)
      el.subtitlePreviewMode.value = hasMode ? previewMode : 'early'
    }
    if (el.subtitleDictionaryEnabled) el.subtitleDictionaryEnabled.checked = subtitleConfig.dictionaryEnabled !== false
    const targetLanguage = subtitleConfig.targetLanguage || 'zh-Hans'
    if (el.subtitleTargetLanguage) {
      const hasTarget = Array.from(el.subtitleTargetLanguage.options).some(option => option.value === targetLanguage)
      el.subtitleTargetLanguage.value = hasTarget ? targetLanguage : 'zh-Hans'
    }
    if (el.subtitleTtsEnabled) {
      const gate = subtitleTtsGateOpen()
      const rawProvider = String(subtitleConfig.ttsProvider || '').trim().toLowerCase()
      const provider = rawProvider === 'system' || rawProvider === 'mili' ? rawProvider : 'edge'
      if (el.subtitleTtsProvider) el.subtitleTtsProvider.value = provider
      if (el.subtitleTtsMiliLocal) el.subtitleTtsMiliLocal.checked = subtitleConfig.ttsMiliMode === 'local'
      if (el.subtitleTtsMiliServerUrl) el.subtitleTtsMiliServerUrl.value = subtitleConfig.ttsMiliServerUrl || 'http://192.168.0.50:8765'
      if (el.subtitleTtsMiliApiKey) el.subtitleTtsMiliApiKey.value = subtitleConfig.ttsMiliApiKey || ''
      // Configuration is independent from live subtitles/translation state; the
      // runtime gate only controls whether playback is active.
      el.subtitleTtsEnabled.disabled = false
      el.subtitleTtsEnabled.checked = subtitleConfig.ttsEnabled === true
      if (el.subtitleTtsGateHint) el.subtitleTtsGateHint.hidden = gate
      updateTtsFields()
      if (el.subtitleTtsRate) {
        const rate = Number(subtitleConfig.ttsRate)
        el.subtitleTtsRate.value = String(Number.isFinite(rate) ? Math.max(-50, Math.min(50, Math.round(rate))) : 0)
      }
      if (el.subtitleTtsVolume) {
        const volume = Number(subtitleConfig.ttsVolume)
        el.subtitleTtsVolume.value = String(Number.isFinite(volume) ? Math.max(0, Math.min(100, Math.round(volume))) : 80)
      }
      updateTtsControlLabels()
      updateVolumeUI()
      void refreshTtsVoiceOptions(targetLanguage, subtitleConfig.ttsVoice || '', provider)
      void refreshTtsCacheState(true)
      if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = '—'
        el.subtitleTtsTestResult.className = 'sub-engine-state'
      }
    }
    el.subtitleShowOriginal.checked = subtitleConfig.showOriginal !== false
    if (el.subtitleDisplayMode) {
      const mode = subtitleConfig.displayMode === 'overlay' || subtitleConfig.overlayEnabled === true ? 'overlay' : 'inline'
      el.subtitleDisplayMode.value = mode
    }
    updateSubtitleDisplayFields()
    if (el.subtitleOverlayFontSize) {
      const size = Number(subtitleConfig.overlayFontSize)
      el.subtitleOverlayFontSize.value = String(Number.isFinite(size) ? Math.max(14, Math.min(40, Math.round(size))) : 24)
    }
    if (el.subtitleOverlayOpacity) {
      const opacity = Number(subtitleConfig.overlayOpacity)
      const percent = Number.isFinite(opacity) ? Math.round(Math.max(0.3, Math.min(1, opacity)) * 100) : 85
      el.subtitleOverlayOpacity.value = String(percent)
    }
    const styleConfig = subtitleConfig
    if (el.subtitleInlineFontSize) el.subtitleInlineFontSize.value = String(Math.max(12, Math.min(32, Math.round(Number(styleConfig.inlineFontSize) || 15))))
    if (el.subtitleBackgroundOpacity) {
      const bg = Number(styleConfig.subtitleBackgroundOpacity)
      el.subtitleBackgroundOpacity.value = String(Number.isFinite(bg) ? Math.round(Math.max(0, Math.min(0.9, bg)) * 100) : 0)
    }
    if (el.subtitleOutline) {
      const outline = Number(styleConfig.subtitleOutline)
      el.subtitleOutline.value = String(Number.isFinite(outline) ? Math.max(0, Math.min(4, outline)) : 0)
    }
    if (el.subtitleMaxLines) {
      const lines = Number(styleConfig.subtitleMaxLines)
      el.subtitleMaxLines.value = String(Number.isFinite(lines) ? Math.max(1, Math.min(3, Math.round(lines))) : 2)
    }
    updateSubtitleStyleLabels()
    updateOverlayControlLabels()
    updateSubtitleLatencyUI()
    if (el.subtitleCacheBackend) {
      const backend = subtitleConfig.cacheBackend || 'sqlite'
      const hasBackend = Array.from(el.subtitleCacheBackend.options).some(option => option.value === backend)
      el.subtitleCacheBackend.value = hasBackend ? backend : 'sqlite'
    }
    if (el.subtitleRedisUrl) el.subtitleRedisUrl.value = subtitleConfig.redisUrl || ''
    el.subtitleTestResult.hidden = true
    el.subtitleTestResult.textContent = ''
    el.subtitleTestResult.className = 'sub-test-result'
    refreshSubtitleCacheState()
    updateSubtitleUI()
  }

  async function refreshSubtitleCacheState(silent) {
    if (!el.subtitleCacheState || typeof TA.subtitleCacheStats !== 'function') return
    if (silent !== true) {
      el.subtitleCacheState.textContent = '读取中…'
      el.subtitleCacheState.className = 'sub-engine-state'
    }
    void refreshTtsCacheState(true)
    try {
      const stats = await TA.subtitleCacheStats()
      el.subtitleCacheState.textContent = formatSubtitleCacheStats(stats)
      el.subtitleCacheState.className = 'sub-engine-state'
    } catch (error) {
      if (silent === true) return
      el.subtitleCacheState.textContent = '缓存状态读取失败：' + subtitleErrorText(error)
      el.subtitleCacheState.className = 'sub-engine-state error'
    }
  }

  function startSubtitleCachePolling() {
    stopSubtitleCachePolling()
    subtitleCachePollTimer = setInterval(() => {
      if (el.subtitleModal && !el.subtitleModal.hidden) void refreshSubtitleCacheState(true)
    }, 2000)
  }

  function stopSubtitleCachePolling() {
    if (subtitleCachePollTimer) {
      clearInterval(subtitleCachePollTimer)
      subtitleCachePollTimer = null
    }
  }

  async function clearSubtitleCache() {
    if (typeof TA.subtitleClearCache !== 'function') return
    const button = el.subtitleCacheClearBtn
    if (button) button.disabled = true
    try {
      const result = await TA.subtitleClearCache()
      el.subtitleTestResult.hidden = false
      el.subtitleTestResult.className = 'sub-test-result ok'
      const parts = []
      if (result && result.sqliteRemoved) parts.push(`磁盘 ${result.sqliteRemoved} 条`)
      if (result && result.redisRemoved) parts.push(`Redis ${result.redisRemoved} 条`)
      el.subtitleTestResult.textContent = '已清空翻译缓存' + (parts.length ? `（${parts.join('，')}）` : '')
      await refreshSubtitleCacheState()
    } catch (error) {
      el.subtitleTestResult.hidden = false
      el.subtitleTestResult.className = 'sub-test-result error'
      el.subtitleTestResult.textContent = '清空缓存失败：' + subtitleErrorText(error)
    } finally {
      if (button) button.disabled = false
    }
  }

  function openSubtitleSettings() {
    if (!canUseSubtitles()) return
    const show = () => {
      el.subtitleModal.hidden = false
      startSubtitleCachePolling()
    }
    TA.subtitleGetConfig().then(config => {
      if (config && typeof config === 'object') setSubtitleConfig(Object.assign({}, subtitleConfig, config))
      fillSubtitleModal()
      show()
    }).catch(() => {
      fillSubtitleModal()
      show()
    })
  }

  function closeSubtitleSettings() {
    stopSubtitleCachePolling()
    el.subtitleModal.hidden = true
  }

  async function saveSubtitleSettings() {
    if (!canUseSubtitles()) return
    const patch = {
      baseUrl: el.subtitleBaseUrl.value.trim(),
      model: el.subtitleModel.value.trim(),
      apiKey: el.subtitleApiKey.value.trim(),
      fallbackBaseUrl: el.subtitleFallbackBaseUrl ? el.subtitleFallbackBaseUrl.value.trim() : '',
      fallbackModel: el.subtitleFallbackModel ? el.subtitleFallbackModel.value.trim() : '',
      fallbackApiKey: el.subtitleFallbackApiKey ? el.subtitleFallbackApiKey.value.trim() : '',
      sourceLanguage: el.subtitleLanguage.value,
      targetLanguage: el.subtitleTargetLanguage ? el.subtitleTargetLanguage.value : 'zh-Hans',
      ttsEnabled: Boolean(el.subtitleTtsEnabled && el.subtitleTtsEnabled.checked),
      ttsProvider: el.subtitleTtsProvider && el.subtitleTtsProvider.value === 'system'
        ? 'system'
        : (el.subtitleTtsProvider && el.subtitleTtsProvider.value === 'mili' ? 'mili' : 'edge'),
      ttsMiliMode: el.subtitleTtsMiliLocal && el.subtitleTtsMiliLocal.checked ? 'local' : 'builtin',
      ttsMiliServerUrl: el.subtitleTtsMiliServerUrl ? el.subtitleTtsMiliServerUrl.value.trim() : '',
      ttsMiliApiKey: el.subtitleTtsMiliApiKey ? el.subtitleTtsMiliApiKey.value.trim() : '',
      ttsVoice: el.subtitleTtsVoice ? el.subtitleTtsVoice.value : '',
      ttsRate: el.subtitleTtsRate ? Number(el.subtitleTtsRate.value) || 0 : 0,
      ttsVolume: el.subtitleTtsVolume ? Number(el.subtitleTtsVolume.value) || 0 : 80,
      engine: el.subtitleEngine ? el.subtitleEngine.value : 'auto',
      crossPlatformCapture: Boolean(el.subtitleCrossPlatformCapture && el.subtitleCrossPlatformCapture.checked),
      externalAsrUrl: el.subtitleExternalAsrUrl ? el.subtitleExternalAsrUrl.value.trim() : '',
      externalAsrModel: el.subtitleExternalAsrModel ? el.subtitleExternalAsrModel.value.trim() : '',
      externalAsrApiKey: el.subtitleExternalAsrApiKey ? el.subtitleExternalAsrApiKey.value.trim() : '',
      showOriginal: el.subtitleShowOriginal.checked,
      previewMode: el.subtitlePreviewMode ? el.subtitlePreviewMode.value : 'early',
      dictionaryEnabled: el.subtitleDictionaryEnabled ? el.subtitleDictionaryEnabled.checked : true,
      displayMode: el.subtitleDisplayMode ? el.subtitleDisplayMode.value : 'inline',
      overlayEnabled: Boolean(el.subtitleDisplayMode && el.subtitleDisplayMode.value === 'overlay'),
      overlayFontSize: el.subtitleOverlayFontSize ? (Number(el.subtitleOverlayFontSize.value) || 24) : 24,
      overlayOpacity: el.subtitleOverlayOpacity ? (Number(el.subtitleOverlayOpacity.value) || 85) / 100 : 0.85,
      inlineFontSize: el.subtitleInlineFontSize ? (Number(el.subtitleInlineFontSize.value) || 15) : 15,
      subtitleBackgroundOpacity: el.subtitleBackgroundOpacity ? (Number(el.subtitleBackgroundOpacity.value) || 0) / 100 : 0,
      subtitleOutline: el.subtitleOutline ? (Number(el.subtitleOutline.value) || 0) : 0,
      subtitleMaxLines: el.subtitleMaxLines ? (Number(el.subtitleMaxLines.value) || 2) : 2,
      cacheBackend: el.subtitleCacheBackend ? el.subtitleCacheBackend.value : 'sqlite',
      redisUrl: el.subtitleRedisUrl ? el.subtitleRedisUrl.value.trim() : ''
    }
    try {
      const saved = await TA.subtitleSetConfig(patch)
      if (saved && typeof saved === 'object') setSubtitleConfig(Object.assign({}, subtitleConfig, saved))
      syncTtsConfig()
      closeSubtitleSettings()
      updateSubtitleUI()
    } catch (error) {
      el.subtitleTestResult.hidden = false
      el.subtitleTestResult.className = 'sub-test-result error'
      el.subtitleTestResult.textContent = '保存失败：' + subtitleErrorText(error)
    }
  }

  async function testSubtitleSettings() {
    if (!canUseSubtitles()) return
    const button = el.subtitleTestBtn
    const originalLabel = button.textContent
    button.disabled = true
    button.textContent = '测试中…'
    el.subtitleTestResult.hidden = false
    el.subtitleTestResult.className = 'sub-test-result'
    el.subtitleTestResult.textContent = '正在请求翻译接口…'
    try {
      const result = await TA.subtitleTest({
        baseUrl: el.subtitleBaseUrl.value.trim(),
        model: el.subtitleModel.value.trim(),
        apiKey: el.subtitleApiKey.value.trim(),
        fallbackBaseUrl: el.subtitleFallbackBaseUrl ? el.subtitleFallbackBaseUrl.value.trim() : '',
        fallbackModel: el.subtitleFallbackModel ? el.subtitleFallbackModel.value.trim() : '',
        fallbackApiKey: el.subtitleFallbackApiKey ? el.subtitleFallbackApiKey.value.trim() : ''
      })
      if (result && result.ok) {
        el.subtitleTestResult.className = 'sub-test-result ok'
        const endpoint = result.usedFallback ? '已自动切换备用端点' : '主端点'
        el.subtitleTestResult.textContent = `连接成功 · ${endpoint}${result.model ? ' · ' + result.model : ''} · ${result.ms}ms · ${result.translation || ''}`
      } else {
        el.subtitleTestResult.className = 'sub-test-result error'
        el.subtitleTestResult.textContent = '连接失败：' + ((result && result.error) || '未知错误')
      }
    } catch (error) {
      el.subtitleTestResult.className = 'sub-test-result error'
      el.subtitleTestResult.textContent = '连接失败：' + subtitleErrorText(error)
    } finally {
      button.disabled = false
      button.textContent = originalLabel
    }
  }

  function sanitizeAsrResultForDiag(result) {
    return SD.sanitizeExternalAsrResult(result, { redactUrl: US.redactUrl, redactText: US.redactText })
  }

  async function collectAsrDiagnostics() {
    let version = ''
    let status = {}
    try { version = await TA.appVersion() } catch (error) { version = '' }
    if (typeof TA.subtitleState === 'function') {
      try { status = await TA.subtitleState() } catch (error) { status = {} }
    }
    return SD.buildAsrDiagnostics({
      version,
      platform: (TA && TA.platform) || '',
      config: subtitleConfig,
      status,
      lastExternalTest: lastAsrTestResult,
      lastBuiltinTest: lastBuiltinAsrTestResult,
      deps: { redactUrl: US.redactUrl, redactText: US.redactText }
    })
  }

  async function copyAsrDiagnostics() {
    try {
      const diagnostics = await collectAsrDiagnostics()
      await TA.clipboardWrite(JSON.stringify(diagnostics, null, 2))
      if (el.subtitleAsrDiagStatus) {
        el.subtitleAsrDiagStatus.className = 'sub-hint'
        el.subtitleAsrDiagStatus.textContent = '已复制脱敏 ASR 诊断信息（不含 API Key 与查询参数）'
      }
      return diagnostics
    } catch (error) {
      if (el.subtitleAsrDiagStatus) {
        el.subtitleAsrDiagStatus.className = 'sub-hint error'
        el.subtitleAsrDiagStatus.textContent = '复制 ASR 诊断失败：' + US.redactText(String((error && error.message) || error))
      }
      return null
    }
  }

  async function testBuiltinAsrSettings() {
    if (!canUseSubtitles()) return
    const button = el.subtitleBuiltinAsrTestBtn
    const resultNode = el.subtitleBuiltinAsrResult
    if (!button || !resultNode) return
    if (TA.platform && TA.platform !== 'win32') {
      resultNode.hidden = false
      resultNode.className = 'sub-test-result error'
      resultNode.textContent = '内置 ASR 自检仅支持 Windows 本地识别模型'
      return
    }
    const originalLabel = button.textContent
    button.disabled = true
    button.textContent = '自检中…'
    lastBuiltinAsrTestResult = null
    if (el.subtitleAsrDiagStatus) {
      el.subtitleAsrDiagStatus.textContent = ''
      el.subtitleAsrDiagStatus.classList.remove('error')
    }
    resultNode.hidden = false
    resultNode.className = 'sub-test-result'
    resultNode.textContent = '正在独立进程依次检查 SenseVoice、Whisper 与 Smart Turn…'
    try {
      if (typeof TA.subtitleTestBuiltinAsr !== 'function') {
        throw new Error('当前版本不支持内置 ASR 自检')
      }
      const result = await TA.subtitleTestBuiltinAsr({ timeoutMs: 60000 })
      lastBuiltinAsrTestResult = SD.sanitizeBuiltinAsrResult(result, { redactText: US.redactText })
      const summary = SD.formatBuiltinAsrSummary(result)
      resultNode.className = 'sub-test-result ' + (result && result.ok ? 'ok' : 'error')
      resultNode.textContent = summary || ((result && result.error) ? '自检失败：' + US.redactText(result.error) : '自检完成')
      if (el.subtitleAsrDiagStatus) {
        el.subtitleAsrDiagStatus.className = 'sub-hint'
        el.subtitleAsrDiagStatus.textContent = '已记录本次内置自检的脱敏诊断，可点「复制 ASR 诊断」。'
      }
    } catch (error) {
      lastBuiltinAsrTestResult = SD.sanitizeBuiltinAsrResult({
        ok: false,
        passed: 0,
        total: 0,
        errorKind: 'client',
        error: String((error && error.message) || error),
        models: {}
      }, { redactText: US.redactText })
      resultNode.className = 'sub-test-result error'
      resultNode.textContent = '自检失败：' + subtitleErrorText(error)
    } finally {
      button.disabled = false
      button.textContent = originalLabel
    }
  }

  async function testExternalAsrSettings() {
    if (!canUseSubtitles()) return
    const button = el.subtitleTestAsrBtn
    if (!button || !el.subtitleAsrTestResult) return
    const originalLabel = button.textContent
    button.disabled = true
    button.textContent = '测试中…'
    lastAsrTestResult = null
    if (el.subtitleAsrDiagStatus) {
      el.subtitleAsrDiagStatus.textContent = ''
      el.subtitleAsrDiagStatus.classList.remove('error')
    }
    el.subtitleAsrTestResult.hidden = false
    el.subtitleAsrTestResult.className = 'sub-test-result'
    el.subtitleAsrTestResult.textContent = '正在请求外置 ASR 接口…'
    try {
      if (typeof TA.subtitleTestAsr !== 'function') {
        throw new Error('当前版本不支持外置 ASR 连接测试')
      }
      const result = await TA.subtitleTestAsr({
        engine: 'external',
        sourceLanguage: el.subtitleLanguage ? el.subtitleLanguage.value : 'auto',
        externalAsrUrl: el.subtitleExternalAsrUrl ? el.subtitleExternalAsrUrl.value.trim() : '',
        externalAsrModel: el.subtitleExternalAsrModel ? el.subtitleExternalAsrModel.value.trim() : '',
        externalAsrApiKey: el.subtitleExternalAsrApiKey ? el.subtitleExternalAsrApiKey.value.trim() : ''
      })
      lastAsrTestResult = sanitizeAsrResultForDiag(result)
      if (result && result.ok) {
        const transcript = result.text
          ? ` · 识别返回：${US.redactText(result.text.slice(0, 80))}`
          : ' · 识别返回：空文本（接口可达，测试音未识别出文本属正常）'
        const status = result.httpStatus ? `HTTP ${result.httpStatus} · ` : ''
        const endpoint = result.endpoint ? ` · ${result.endpoint}` : ''
        el.subtitleAsrTestResult.className = 'sub-test-result ok'
        el.subtitleAsrTestResult.textContent = `连接成功 · ${status}${result.ms}ms · ${result.model || 'ASR'}${transcript}${endpoint}`
      } else {
        const http = result && result.httpStatus ? `（HTTP ${result.httpStatus}）` : ''
        const kind = result && result.errorKind ? `[${result.errorKind}] ` : ''
        const hint = result && result.hint ? ` · ${result.hint}` : ''
        el.subtitleAsrTestResult.className = 'sub-test-result error'
        el.subtitleAsrTestResult.textContent = '连接失败' + http + '：' + kind + US.redactText((result && result.error) || '未知错误') + hint
      }
      if (el.subtitleAsrDiagStatus) {
        el.subtitleAsrDiagStatus.className = 'sub-hint'
        el.subtitleAsrDiagStatus.textContent = '已记录本次测试的脱敏诊断，可点「复制 ASR 诊断」。'
      }
    } catch (error) {
      lastAsrTestResult = sanitizeAsrResultForDiag({ ok: false, error: String((error && error.message) || error), errorKind: 'client' })
      el.subtitleAsrTestResult.className = 'sub-test-result error'
      el.subtitleAsrTestResult.textContent = '连接失败：' + subtitleErrorText(error)
    } finally {
      button.disabled = false
      button.textContent = originalLabel
    }
  }

    function bindEvents() {
      const bind = (node, event, handler, options) => {
        if (node && typeof node.addEventListener === 'function') node.addEventListener(event, withState(handler), options)
      }
      bind(el.subtitleDisplayMode, 'change', updateSubtitleDisplayFields)
      bind(el.subtitleEngine, 'change', updateSubtitleEngineFields)
      bind(el.subtitleModalCloseBtn, 'click', closeSubtitleSettings)
      bind(el.subtitleCancelBtn, 'click', closeSubtitleSettings)
      bind(el.subtitleSaveBtn, 'click', saveSubtitleSettings)
      bind(el.subtitleTestBtn, 'click', testSubtitleSettings)
      bind(el.subtitleTestAsrBtn, 'click', testExternalAsrSettings)
      bind(el.subtitleBuiltinAsrTestBtn, 'click', testBuiltinAsrSettings)
      bind(el.subtitleCopyAsrDiagBtn, 'click', () => { copyAsrDiagnostics() })
      bind(el.subtitleOverlayFontSize, 'input', updateOverlayControlLabels)
      bind(el.subtitleOverlayOpacity, 'input', updateOverlayControlLabels)
      const subtitleStyleInputs = [el.subtitleInlineFontSize, el.subtitleBackgroundOpacity, el.subtitleOutline, el.subtitleMaxLines]
      for (const input of subtitleStyleInputs) {
        if (!input) continue
        const onSubtitleStyleInput = withState(() => {
          updateSubtitleStyleLabels()
          updateSubtitleStylePreview()
        })
        input.addEventListener('input', onSubtitleStyleInput)
        input.addEventListener('change', onSubtitleStyleInput)
      }
      bind(el.subtitleStyleResetBtn, 'click', resetSubtitleStyleForm)
      bind(el.subtitleShowOriginal, 'change', updateSubtitleStylePreview)
      bind(el.subtitleExportBtn, 'click', exportSubtitleHistory)
      bind(el.subtitleCacheClearBtn, 'click', clearSubtitleCache)
      bind(el.subtitleTtsEnabled, 'change', updateTtsFields)
      bind(el.subtitleTtsProvider, 'change', () => {
        const lang = el.subtitleTargetLanguage ? el.subtitleTargetLanguage.value : 'zh-Hans'
        updateTtsProviderFields()
        void refreshTtsVoiceOptions(lang, '', el.subtitleTtsProvider.value)
        if (el.subtitleTtsTestResult) {
          el.subtitleTtsTestResult.textContent = '—'
          el.subtitleTtsTestResult.className = 'sub-engine-state'
        }
      })
      bind(el.subtitleTtsMiliLocal, 'change', updateTtsProviderFields)
      if (typeof window !== 'undefined' && window.speechSynthesis && typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', withState(() => {
          if (!el.subtitleModal || el.subtitleModal.hidden) return
          if (el.subtitleTtsProvider && el.subtitleTtsProvider.value === 'system') {
            const lang = el.subtitleTargetLanguage ? el.subtitleTargetLanguage.value : 'zh-Hans'
            const selected = el.subtitleTtsVoice ? el.subtitleTtsVoice.value : ''
            void refreshTtsVoiceOptions(lang, selected, 'system')
          }
        }))
      }
      bind(el.subtitleTargetLanguage, 'change', () => {
        const provider = el.subtitleTtsProvider ? el.subtitleTtsProvider.value : 'edge'
        void refreshTtsVoiceOptions(el.subtitleTargetLanguage.value, '', provider)
        if (el.subtitleTtsTestResult) {
          el.subtitleTtsTestResult.textContent = '—'
          el.subtitleTtsTestResult.className = 'sub-engine-state'
        }
      })
      bind(el.subtitleTtsRate, 'input', updateTtsControlLabels)
      bind(el.subtitleTtsVolume, 'input', updateTtsControlLabels)
      bind(el.subtitleTtsTestBtn, 'click', testTtsVoice)
      bind(el.subtitleTtsClearCacheBtn, 'click', clearTtsCache)
      bind(el.subtitleHistoryEditBtn, 'click', openHistoryEditor)
      bind(el.historyModalCloseBtn, 'click', closeHistoryEditor)
      bind(el.historyEditorDoneBtn, 'click', closeHistoryEditor)
      bind(el.historyEditorClearBtn, 'click', () => {
        if (!subtitleHistory.length) return
        if (typeof window.confirm === 'function' && !window.confirm('确定清空本次字幕记录吗？清空后无法恢复（不影响已导出的文件）。')) return
        setHistory([])
        if (subtitleSession) subtitleSession.finals = 0
        updateSubtitleLatencyUI()
        renderHistoryEditor()
      })
      bind(el.historyModal, 'mousedown', event => {
        if (event.target === el.historyModal) closeHistoryEditor()
      })
      bind(el.subtitleModal, 'mousedown', event => {
        if (event.target === el.subtitleModal) closeSubtitleSettings()
      })
    }

    return {
      bindEvents,
      updateOverlayControlLabels: withState(updateOverlayControlLabels),
      subtitleStyleModule,
      readSubtitleStyleForm,
      updateSubtitleStyleLabels: withState(updateSubtitleStyleLabels),
      updateSubtitleStylePreview: withState(updateSubtitleStylePreview),
      resetSubtitleStyleForm: withState(resetSubtitleStyleForm),
      applySubtitleStyle: withState(applySubtitleStyle),
      showSubtitleMessage,
      exportSubtitleHistory: withState(exportSubtitleHistory),
      updateSubtitleDisplayFields: withState(updateSubtitleDisplayFields),
      updateTtsFields: withState(updateTtsFields),
      updateTtsProviderFields: withState(updateTtsProviderFields),
      updateTtsControlLabels,
      refreshTtsVoiceOptions: withState(refreshTtsVoiceOptions),
      refreshTtsCacheState: withState(refreshTtsCacheState),
      clearTtsCache: withState(clearTtsCache),
      testTtsVoice: withState(testTtsVoice),
      openHistoryEditor: withState(openHistoryEditor),
      closeHistoryEditor: withState(closeHistoryEditor),
      renderHistoryEditor,
      updateSubtitleEngineFields: withState(updateSubtitleEngineFields),
      openSubtitleSettings: withState(openSubtitleSettings),
      closeSubtitleSettings: withState(closeSubtitleSettings),
      saveSubtitleSettings: withState(saveSubtitleSettings),
      testSubtitleSettings: withState(testSubtitleSettings),
      collectAsrDiagnostics: withState(collectAsrDiagnostics),
      copyAsrDiagnostics: withState(copyAsrDiagnostics),
      testBuiltinAsrSettings: withState(testBuiltinAsrSettings),
      testExternalAsrSettings: withState(testExternalAsrSettings),
      getLastAsrTestResult: () => (lastAsrTestResult ? Object.assign({}, lastAsrTestResult) : null),
      getLastBuiltinAsrTestResult: () => (lastBuiltinAsrTestResult ? Object.assign({}, lastBuiltinAsrTestResult) : null)
    }
  }

  return { createSubtitleSettingsController, formatTtsCacheStats, formatSubtitleCacheStats, formatSubtitleSeconds }
})
