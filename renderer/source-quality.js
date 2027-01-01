// TV Atlas — source quality scoring and ranking (1.14.0).
// Pure helpers used by the renderer before probing a channel's mirror lines
// and when showing the cached best-line badge in the channel list. Results
// never contain stream URLs, credentials, or raw probe error bodies.
(function (root, factory) {
  'use strict'
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.TVSourceQuality = api
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict'

  const MAX_QUALITY_SOURCES = 8
  const MAX_QUALITY_ENTRIES = 200
  const MAX_ERROR_LABEL = 40

  function boundedInt(value, min, max, fallback) {
    const n = Math.floor(Number(value))
    if (!Number.isFinite(n)) return fallback
    return Math.max(min, Math.min(max, n))
  }

  function latencyPenalty(ms) {
    if (ms <= 300) return 0
    if (ms <= 700) return 6
    if (ms <= 1500) return 14
    if (ms <= 3000) return 24
    if (ms <= 6000) return 34
    return 55
  }

  function gradeForScore(score) {
    if (score >= 85) return 'excellent'
    if (score >= 70) return 'good'
    if (score >= 50) return 'fair'
    return 'slow'
  }

  function gradeLabel(grade) {
    if (grade === 'excellent') return '优秀'
    if (grade === 'good') return '良好'
    if (grade === 'fair') return '一般'
    if (grade === 'slow') return '较慢'
    return '不可用'
  }

  // Convert the raw probe result into a short, URL-free classification. The
  // main process already redacts probe errors; the renderer additionally keeps
  // only a fixed category so nothing URL-shaped can reach the row badge.
  function classifyProbeFailure(result) {
    const r = result && typeof result === 'object' ? result : {}
    const status = boundedInt(r.status, 0, 999, 0)
    if (r.regionRestricted === true || status === 403 || status === 451) return '地区受限'
    if (status >= 400) return 'HTTP ' + status
    const raw = String(r.error || '')
    if (/超时|timeout/i.test(raw)) return '探测超时'
    if (/不允许|内网|本机|仅支持|无效的 URL|格式无效/.test(raw)) return '地址不可用'
    if (/无法解析|DNS/i.test(raw)) return 'DNS 失败'
    if (/连接失败|ECONN|ENOTFOUND|EHOST|socket/i.test(raw)) return '连接失败'
    if (/重定向/.test(raw)) return '重定向异常'
    return '不可用'
  }

  function scoreProbe(result) {
    const r = result && typeof result === 'object' ? result : {}
    const status = boundedInt(r.status, 0, 999, 0)
    const latencyMs = boundedInt(r.elapsedMs, 0, 60000, 0)
    const redirects = boundedInt(r.redirects, 0, 20, 0)
    const regionRestricted = r.regionRestricted === true || status === 403 || status === 451
    const ok = r.ok === true && status >= 200 && status < 300 && !regionRestricted
    if (!ok) {
      const errorLabel = classifyProbeFailure(r)
      return {
        ok: false,
        score: 0,
        grade: 'failed',
        gradeLabel: gradeLabel('failed'),
        latencyMs,
        status,
        regionRestricted,
        redirects,
        errorLabel
      }
    }
    const score = Math.max(30, 100 - latencyPenalty(latencyMs) - Math.min(15, redirects * 5))
    const grade = gradeForScore(score)
    return {
      ok: true,
      score,
      grade,
      gradeLabel: gradeLabel(grade),
      latencyMs,
      status,
      regionRestricted: false,
      redirects,
      errorLabel: ''
    }
  }

  function compareScored(a, b) {
    if (a.ok !== b.ok) return a.ok ? -1 : 1
    if (a.score !== b.score) return b.score - a.score
    if (a.latencyMs !== b.latencyMs) return a.latencyMs - b.latencyMs
    return a.index - b.index
  }

  // Score every mirror line (indexed to match sources) and record the best
  // line. Tie-breaking prefers the earlier line so existing order wins unless
  // a later line is clearly faster or more reliable.
  function rankStation(sources, rawResults, now) {
    const list = Array.isArray(sources) ? sources : []
    const count = Math.min(MAX_QUALITY_SOURCES, list.length)
    const results = []
    for (let index = 0; index < count; index += 1) {
      const raw = Array.isArray(rawResults) ? rawResults[index] : null
      results.push(Object.assign({ index }, scoreProbe(raw)))
    }
    const ranked = results.slice().sort(compareScored)
    const best = ranked.find(item => item.ok) || null
    const okCount = results.filter(item => item.ok).length
    return {
      tested: count,
      okCount,
      bestIndex: best ? best.index : -1,
      bestScore: best ? best.score : 0,
      bestGrade: best ? best.grade : 'failed',
      bestGradeLabel: best ? best.gradeLabel : gradeLabel('failed'),
      bestLatencyMs: best ? best.latencyMs : 0,
      results,
      rankedIndexes: ranked.map(item => item.index),
      updatedAt: Number.isFinite(Number(now)) ? Number(now) : Date.now()
    }
  }

  function formatQualityBadge(record, sourceCount) {
    if (!record || typeof record !== 'object') return ''
    const count = Math.max(0, Math.floor(Number(sourceCount) || record.tested || 0))
    if (Number(record.tested) !== count) return ''
    const bestIndex = Math.floor(Number(record.bestIndex))
    if (Number.isFinite(bestIndex) && bestIndex >= 0 && bestIndex < count) {
      const latency = boundedInt(record.bestLatencyMs, 0, 60000, 0)
      return '最佳线路 ' + (bestIndex + 1) + ' · ' + latency + 'ms'
    }
    return '测速：无可用线路'
  }

  function formatMenuResult(record) {
    if (!record || typeof record !== 'object') return '测速失败'
    const tested = boundedInt(record.tested, 0, MAX_QUALITY_SOURCES, 0)
    const okCount = boundedInt(record.okCount, 0, tested, 0)
    const bestIndex = Math.floor(Number(record.bestIndex))
    if (Number.isFinite(bestIndex) && bestIndex >= 0 && bestIndex < tested) {
      const latency = boundedInt(record.bestLatencyMs, 0, 60000, 0)
      return '最佳：线路 ' + (bestIndex + 1) + ' · ' + latency + 'ms（' + okCount + '/' + tested + ' 可用）'
    }
    return '测速失败：无可用线路（0/' + tested + '）'
  }

  function qualityRecordSummary(record) {
    if (!record || typeof record !== 'object') return null
    return {
      tested: boundedInt(record.tested, 0, MAX_QUALITY_SOURCES, 0),
      okCount: boundedInt(record.okCount, 0, MAX_QUALITY_SOURCES, 0),
      bestIndex: boundedInt(record.bestIndex, -1, MAX_QUALITY_SOURCES - 1, -1),
      bestScore: boundedInt(record.bestScore, 0, 100, 0),
      bestGrade: String(record.bestGrade || 'failed').slice(0, 16),
      bestLatencyMs: boundedInt(record.bestLatencyMs, 0, 60000, 0),
      results: Array.isArray(record.results)
        ? record.results.slice(0, MAX_QUALITY_SOURCES).map(item => ({
            index: boundedInt(item && item.index, 0, MAX_QUALITY_SOURCES - 1, 0),
            ok: Boolean(item && item.ok),
            score: boundedInt(item && item.score, 0, 100, 0),
            grade: String((item && item.grade) || 'failed').slice(0, 16),
            latencyMs: boundedInt(item && item.latencyMs, 0, 60000, 0),
            status: boundedInt(item && item.status, 0, 999, 0),
            regionRestricted: Boolean(item && item.regionRestricted),
            errorLabel: String((item && item.errorLabel) || '').slice(0, MAX_ERROR_LABEL)
          }))
        : [],
      updatedAt: boundedInt(record.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
    }
  }

  // Keep the session cache bounded. Mutates and returns a new plain object so
  // app state stays immutable between renders.
  function storeQualityRecord(map, uuid, record, maxEntries) {
    const key = String(uuid || '')
    const next = Object.assign({}, map && typeof map === 'object' ? map : {})
    if (!key) return next
    next[key] = qualityRecordSummary(record) || {}
    const limit = Math.max(1, boundedInt(maxEntries, 1, 1000, MAX_QUALITY_ENTRIES))
    const keys = Object.keys(next)
    if (keys.length > limit) {
      keys.sort((a, b) => Number(next[a] && next[a].updatedAt) - Number(next[b] && next[b].updatedAt))
      for (const removeKey of keys.slice(0, keys.length - limit)) delete next[removeKey]
    }
    return next
  }

  return {
    MAX_QUALITY_SOURCES,
    MAX_QUALITY_ENTRIES,
    scoreProbe,
    classifyProbeFailure,
    rankStation,
    formatQualityBadge,
    formatMenuResult,
    qualityRecordSummary,
    storeQualityRecord
  }
})
