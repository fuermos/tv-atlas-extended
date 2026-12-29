// TV Atlas — subtitle / TTS diagnostics helpers (1.12.0).
// Pure, testable helpers shared by the renderer and Node tests.
(function (root, factory) {
  'use strict'
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.TVSubtitleDiagnostics = api
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict'

  function text(value, max) {
    return String(value === null || value === undefined ? '' : value).slice(0, max || 300)
  }

  function number(value) {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
  }

  function bool(value) {
    return value === true
  }

  function defaultRedact(value) {
    return text(value, 300)
  }

  function sanitizeExternalAsrResult(result, deps) {
    if (!result || typeof result !== 'object') return null
    const d = deps || {}
    const redactText = typeof d.redactText === 'function' ? d.redactText : defaultRedact
    const redactUrl = typeof d.redactUrl === 'function' ? d.redactUrl : defaultRedact
    return {
      ok: bool(result.ok),
      ms: number(result.ms),
      endpoint: text(redactUrl(result.endpoint || ''), 240),
      model: text(result.model, 160),
      authConfigured: bool(result.authConfigured),
      timeoutMs: number(result.timeoutMs),
      httpStatus: number(result.httpStatus),
      contentType: text(result.contentType, 120),
      responseBytes: number(result.responseBytes),
      requestBytes: number(result.requestBytes),
      text: text(redactText(result.text || ''), 200),
      language: text(result.language, 32),
      emptyTranscript: bool(result.emptyTranscript),
      errorKind: text(result.errorKind, 40),
      hint: text(redactText(result.hint || ''), 200),
      error: text(redactText(result.error || ''), 300)
    }
  }

  function sanitizeModelFiles(files) {
    if (!files || typeof files !== 'object') return null
    const missing = Array.isArray(files.missing)
      ? files.missing.map(name => text(name, 80).replace(/[\\/]/g, '')).filter(Boolean).slice(0, 12)
      : []
    return {
      ok: bool(files.ok),
      present: number(files.present),
      total: number(files.total),
      bytes: number(files.bytes),
      missing
    }
  }

  function sanitizeBuiltinModelResult(model, deps) {
    if (!model || typeof model !== 'object') return null
    const d = deps || {}
    const redactText = typeof d.redactText === 'function' ? d.redactText : defaultRedact
    const result = {
      ok: bool(model.ok),
      skipped: bool(model.skipped),
      ms: number(model.ms),
      loadMs: number(model.loadMs),
      decodeMs: number(model.decodeMs),
      model: text(model.model, 160),
      language: text(model.language, 32),
      text: text(redactText(model.text || ''), 120),
      textChars: number(model.textChars),
      emptyTranscript: bool(model.emptyTranscript),
      errorKind: text(model.errorKind, 40),
      error: text(redactText(model.error || ''), 300),
      hint: text(redactText(model.hint || ''), 200)
    }
    if (model.probability !== undefined && model.probability !== null) {
      const prob = Number(model.probability)
      result.probability = Number.isFinite(prob) ? Math.max(0, Math.min(1, prob)) : null
    }
    return result
  }

  function sanitizeBuiltinAsrResult(result, deps) {
    if (!result || typeof result !== 'object') return null
    const d = deps || {}
    const redactText = typeof d.redactText === 'function' ? d.redactText : defaultRedact
    const models = result.models && typeof result.models === 'object' ? result.models : {}
    const audio = result.audio && typeof result.audio === 'object' ? result.audio : {}
    return {
      ok: bool(result.ok),
      passed: number(result.passed),
      total: number(result.total),
      ms: number(result.ms),
      platform: text(result.platform, 32),
      errorKind: text(result.errorKind, 40),
      error: text(redactText(result.error || ''), 300),
      hint: text(redactText(result.hint || ''), 200),
      summary: text(redactText(result.summary || ''), 240),
      audio: {
        sampleRate: number(audio.sampleRate),
        seconds: number(audio.seconds),
        samples: number(audio.samples)
      },
      modelFiles: {
        sensevoice: sanitizeModelFiles(result.modelFiles && result.modelFiles.sensevoice),
        whisper: sanitizeModelFiles(result.modelFiles && result.modelFiles.whisper),
        smartTurn: sanitizeModelFiles(result.modelFiles && result.modelFiles.smartTurn)
      },
      models: {
        sensevoice: sanitizeBuiltinModelResult(models.sensevoice, d),
        whisper: sanitizeBuiltinModelResult(models.whisper, d),
        smartTurn: sanitizeBuiltinModelResult(models.smartTurn, d)
      }
    }
  }

  function formatModelStatus(label, model) {
    if (!model) return label + ' 未测试'
    if (model.skipped) return label + ' 已跳过'
    if (model.ok) {
      const total = number(model.ms)
      const decode = number(model.decodeMs)
      if (model.probability !== null && model.probability !== undefined) {
        return label + ' 通过 ' + total + 'ms（' + Number(model.probability).toFixed(2) + '）'
      }
      return label + ' 通过 ' + total + 'ms' + (decode > 0 ? '/' + decode + 'ms' : '')
    }
    return label + ' 失败' + (model.error ? '：' + text(model.error, 100) : '')
  }

  function formatBuiltinAsrSummary(result) {
    if (!result || typeof result !== 'object') return ''
    if (result.error && !result.models) return '内置 ASR 自检未完成：' + text(result.error, 180)
    const models = result.models || {}
    const parts = [
      formatModelStatus('SenseVoice', models.sensevoice),
      formatModelStatus('Whisper', models.whisper),
      formatModelStatus('Smart Turn', models.smartTurn)
    ]
    const passed = number(result.passed)
    const total = number(result.total)
    const head = (result.ok ? '内置 ASR 自检通过' : '内置 ASR 自检部分失败') +
      (total ? '（' + passed + '/' + total + '）' : '') +
      (result.ms ? ' · ' + number(result.ms) + 'ms' : '')
    return head + ' · ' + parts.join(' · ')
  }

  function buildAsrDiagnostics(input) {
    const data = input && typeof input === 'object' ? input : {}
    const config = data.config && typeof data.config === 'object' ? data.config : {}
    const status = data.status && typeof data.status === 'object' ? data.status : {}
    const d = data.deps || {}
    const redactText = typeof d.redactText === 'function' ? d.redactText : defaultRedact
    const redactUrl = typeof d.redactUrl === 'function' ? d.redactUrl : defaultRedact
    const smart = status.smartTurn && typeof status.smartTurn === 'object' ? {
      ready: bool(status.smartTurn.ready),
      loading: bool(status.smartTurn.loading),
      error: text(redactText(status.smartTurn.error || ''), 200),
      threshold: number(status.smartTurn.threshold),
      lastMs: number(status.smartTurn.lastMs),
      model: text(status.smartTurn.model, 100)
    } : null
    return {
      generatedAt: data.generatedAt || new Date().toISOString(),
      version: text(data.version, 40),
      platform: text(data.platform || status.platform || '', 32),
      engine: text(config.engine || 'auto', 32),
      sourceLanguage: text(config.sourceLanguage || 'auto', 32),
      endpoint: text(redactUrl(config.externalAsrUrl || ''), 240),
      model: text(config.externalAsrModel || 'Qwen3-ASR-0.6B', 160),
      apiKeyConfigured: Boolean(config.externalAsrApiKey),
      crossPlatformCapture: config.crossPlatformCapture === true,
      timeoutMs: 12000,
      status: {
        available: bool(status.available),
        ready: bool(status.ready),
        loading: bool(status.loading),
        error: text(redactText(status.error || ''), 240),
        engine: text(status.engine, 32),
        model: text(status.model, 160),
        worker: text(status.worker, 160),
        externalOnly: bool(status.externalOnly),
        captureExperimental: bool(status.captureExperimental),
        smartTurn: smart,
        engines: status.engines && typeof status.engines === 'object' ? status.engines : null
      },
      lastTest: sanitizeExternalAsrResult(data.lastExternalTest, d),
      builtinAsrSelfTest: sanitizeBuiltinAsrResult(data.lastBuiltinTest, d)
    }
  }

  function formatSubtitleCacheStats(stats) {
    if (!stats || typeof stats !== 'object') return '缓存状态不可用'
    const names = { sqlite: 'SQLite 本地持久化', memory: '仅内存', redis: 'Redis 共享' }
    const backend = stats.backend || 'sqlite'
    const effective = stats.effective || backend
    let label = names[backend] || backend
    if (effective !== backend) label += '（当前回退：' + (names[effective] || effective) + '）'
    const hits = stats.hits || {}
    const parts = ['内存 ' + (stats.memoryEntries || 0) + ' 条']
    if (stats.sqlite) {
      const mb = Math.max(0, Number(stats.sqlite.fileBytes || 0)) / 1024 / 1024
      parts.push('磁盘 ' + (stats.sqlite.entries || 0) + ' 条 · ' + mb.toFixed(2) + ' MB')
      const cumulativeHits = Number(stats.sqlite.cumulativeHits || 0)
      const hitRows = Number(stats.sqlite.hitRows || 0)
      if (cumulativeHits > 0) parts.push('磁盘累计命中 ' + cumulativeHits + ' 次 / ' + hitRows + ' 条')
    }
    if (backend === 'redis') {
      if (stats.redis && stats.redis.connected) parts.push('Redis 已连接')
      else {
        const detail = stats.redis && stats.redis.error ? '：' + String(stats.redis.error).slice(0, 80) : ''
        parts.push('Redis 未连接（回退本地）' + detail)
      }
    }
    const totalHits = Number(hits.memory || 0) + Number(hits.sqlite || 0) + Number(hits.redis || 0)
    let hitText = '内存 ' + (hits.memory || 0) + ' / 磁盘 ' + (hits.sqlite || 0)
    if (hits.redis) hitText += ' / Redis ' + hits.redis
    parts.push('命中 ' + totalHits + '（' + hitText + '）· 未命中 ' + (stats.misses || 0))
    const dict = stats.dictionary
    if (dict && typeof dict === 'object') {
      if (dict.enabled === false) {
        parts.push('短语包已关闭')
      } else {
        const dictHits = dict.hits || {}
        const dictTotal = Number(dictHits.exact || 0) + Number(dictHits.fuzzy || 0)
        let dictText = '短语包 ' + (dict.phrases || 0) + ' 条 · 命中 ' + dictTotal + '（精确 ' + (dictHits.exact || 0) + ''
        if (dictHits.fuzzy) dictText += ' / 近似 ' + dictHits.fuzzy
        dictText += '）'
        if (dict.glossary) dictText += ' · 术语 ' + dict.glossary + ' 条'
        parts.push(dictText)
      }
    }
    if (stats.smartTurn && typeof stats.smartTurn === 'object') {
      parts.push(stats.smartTurn.ready ? '语义断句 Smart Turn 已就绪' : '语义断句 文本规则')
    }
    return label + ' · ' + parts.join(' · ')
  }

  function formatTtsCacheStats(stats) {
    if (!stats || typeof stats !== 'object') return '语音缓存状态不可用'
    const entries = Number(stats.entries || 0)
    const mb = Math.max(0, Number(stats.bytes || 0)) / 1024 / 1024
    const maxMb = Math.max(0, Number(stats.maxBytes || 0)) / 1024 / 1024
    const hits = Number(stats.hits || 0)
    const misses = Number(stats.misses || 0)
    const total = hits + misses
    const rate = total > 0 ? Math.round((Number(stats.hitRate || 0)) * 100) : 0
    const parts = [
      '缓存 ' + entries + ' 句 · ' + mb.toFixed(2) + (maxMb ? '/' + maxMb.toFixed(0) : '') + ' MB',
      '命中 ' + hits + (total ? '（' + rate + '%）' : '') + ' · 未命中 ' + misses
    ]
    if (stats.evictions) parts.push('淘汰 ' + stats.evictions)
    return parts.join(' · ')
  }

  return {
    sanitizeExternalAsrResult,
    sanitizeBuiltinAsrResult,
    formatBuiltinAsrSummary,
    buildAsrDiagnostics,
    formatSubtitleCacheStats,
    formatTtsCacheStats
  }
})
