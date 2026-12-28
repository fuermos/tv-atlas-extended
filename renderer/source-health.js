'use strict'

// 1.8.0: persistent source health with staged cooldown for failed stations.
// Pure helpers only (no DOM / Node APIs) so the renderer, main process and
// tests can share exactly the same rules.

;(function () {
  'use strict'

  const MAX_ENTRIES = 500
  const MAX_FAILURES = 99
  const UUID_RE = /^[A-Za-z0-9_-]{8,64}$/
  const STAGES = Object.freeze([
    { failures: 2, ms: 30 * 60 * 1000, label: '30 分钟' },
    { failures: 3, ms: 24 * 60 * 60 * 1000, label: '24 小时' },
    { failures: 4, ms: 7 * 24 * 60 * 60 * 1000, label: '7 天' }
  ])
  const FAILURE_THRESHOLD = 2

  function isStationUuid(value) {
    return UUID_RE.test(String(value || ''))
  }

  function toTime(value) {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? Math.min(n, 1e13) : 0
  }

  function sanitizeEntry(input) {
    const source = input && typeof input === 'object' ? input : {}
    const failures = Math.max(0, Math.min(MAX_FAILURES, Math.floor(Number(source.failures) || 0)))
    const cooldownUntil = failures >= FAILURE_THRESHOLD ? toTime(source.cooldownUntil) : 0
    return {
      failures,
      cooldownUntil,
      updatedAt: toTime(source.updatedAt),
      lastOkAt: toTime(source.lastOkAt),
      lastError: String(source.lastError || '').slice(0, 160),
      regional: source.regional === true
    }
  }

  function pruneHealth(input) {
    const entries = Object.keys(input).map(key => [key, input[key]])
    if (entries.length <= MAX_ENTRIES) return input
    entries.sort((a, b) => (Number(b[1].updatedAt) || 0) - (Number(a[1].updatedAt) || 0))
    const next = {}
    for (const [key, entry] of entries.slice(0, MAX_ENTRIES)) next[key] = entry
    return next
  }

  function sanitizeHealthMap(input) {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
    const next = {}
    for (const key of Object.keys(source)) {
      if (!isStationUuid(key)) continue
      const entry = sanitizeEntry(source[key])
      if (!entry.failures && !entry.cooldownUntil && !entry.lastOkAt && !entry.lastError && !entry.regional) continue
      next[key] = entry
    }
    return pruneHealth(next)
  }

  function stageForFailures(failures) {
    let stage = null
    for (const item of STAGES) {
      if (failures >= item.failures) stage = item
    }
    return stage
  }

  function recordFailure(health, uuid, nowMs, reason, options) {
    const base = sanitizeHealthMap(health)
    if (!isStationUuid(uuid)) return { health: base, entry: null, coolingDown: false }
    const opts = options && typeof options === 'object' ? options : {}
    const now = toTime(nowMs) || Date.now()
    const previous = base[uuid] || { failures: 0, cooldownUntil: 0, updatedAt: 0, lastOkAt: 0, lastError: '', regional: false }
    const failures = Math.min(MAX_FAILURES, previous.failures + 1)
    let cooldownUntil = previous.cooldownUntil
    if (failures >= FAILURE_THRESHOLD) {
      const stage = stageForFailures(failures) || STAGES[0]
      cooldownUntil = Math.max(cooldownUntil, now + stage.ms)
    }
    const entry = {
      failures,
      cooldownUntil,
      updatedAt: now,
      lastOkAt: previous.lastOkAt || 0,
      lastError: String(reason || '').slice(0, 160),
      regional: Boolean(opts.regional || previous.regional)
    }
    base[uuid] = entry
    return { health: pruneHealth(base), entry, coolingDown: cooldownUntil > now }
  }

  function recordSuccess(health, uuid, nowMs) {
    const base = sanitizeHealthMap(health)
    if (!isStationUuid(uuid)) return base
    const now = toTime(nowMs) || Date.now()
    const previous = base[uuid]
    if (!previous) {
      base[uuid] = { failures: 0, cooldownUntil: 0, updatedAt: now, lastOkAt: now, lastError: '', regional: false }
      return pruneHealth(base)
    }
    base[uuid] = {
      failures: 0,
      cooldownUntil: 0,
      updatedAt: now,
      lastOkAt: now,
      lastError: '',
      regional: false
    }
    return pruneHealth(base)
  }

  // Mark an existing station as region-restricted (HTTP 403/451) without
  // inflating its failure count; clears automatically on the next success.
  function markRegional(health, uuid, nowMs, reason) {
    const base = sanitizeHealthMap(health)
    if (!isStationUuid(uuid)) return base
    const now = toTime(nowMs) || Date.now()
    const previous = base[uuid] || { failures: 0, cooldownUntil: 0, updatedAt: 0, lastOkAt: 0, lastError: '', regional: false }
    base[uuid] = {
      failures: previous.failures || 0,
      cooldownUntil: previous.cooldownUntil || 0,
      updatedAt: now,
      lastOkAt: previous.lastOkAt || 0,
      lastError: String(reason || previous.lastError || '地区受限').slice(0, 160),
      regional: true
    }
    return pruneHealth(base)
  }

  function countRegional(health) {
    const map = health && typeof health === 'object' ? health : {}
    let count = 0
    for (const key of Object.keys(map)) {
      if (map[key] && map[key].regional === true) count += 1
    }
    return count
  }

  function cooldownInfo(health, uuid, nowMs) {
    const map = health && typeof health === 'object' ? health : {}
    const entry = map[uuid] || null
    const now = Number(nowMs) || Date.now()
    if (!entry || !(Number(entry.cooldownUntil) > now)) {
      return { active: false, until: 0, remainingMs: 0, failures: entry ? Number(entry.failures) || 0 : 0, stageLabel: '', regional: Boolean(entry && entry.regional) }
    }
    const stage = stageForFailures(Number(entry.failures) || 0)
    return {
      active: true,
      until: Number(entry.cooldownUntil),
      remainingMs: Math.max(0, Number(entry.cooldownUntil) - now),
      failures: Number(entry.failures) || 0,
      stageLabel: stage ? stage.label : '',
      regional: Boolean(entry.regional)
    }
  }

  function isCoolingDown(health, uuid, nowMs) {
    return cooldownInfo(health, uuid, nowMs).active
  }

  function countCooling(health, uuids, nowMs) {
    const list = Array.isArray(uuids) ? uuids : null
    const entries = health && typeof health === 'object' ? health : {}
    const keys = list || Object.keys(entries)
    let count = 0
    for (const uuid of keys) {
      if (isCoolingDown(entries, uuid, nowMs)) count += 1
    }
    return count
  }

  function resetStation(health, uuid) {
    const base = sanitizeHealthMap(health)
    if (uuid && base[uuid]) delete base[uuid]
    return base
  }

  function resetAll() {
    return {}
  }

  // Step through a playlist, skipping cooling sources. If every candidate is
  // cooling down, fall back to one normal step so manual next/prev never traps
  // the user on a dead channel.
  function pickNextPlayable(list, currentIndex, delta, health, nowMs) {
    const rows = Array.isArray(list) ? list : []
    const length = rows.length
    if (!length) return -1
    const step = Number(delta) < 0 ? -1 : 1
    const current = Number.isFinite(Number(currentIndex)) ? Math.floor(Number(currentIndex)) : -1
    for (let i = 1; i <= length; i += 1) {
      const index = ((current + step * i) % length + length) % length
      const station = rows[index]
      if (!station || !isCoolingDown(health, station.uuid, nowMs)) return index
    }
    return ((current + step) % length + length) % length
  }

  function formatRemaining(ms) {
    const value = Math.max(0, Number(ms) || 0)
    if (value < 60 * 1000) return '不到 1 分钟'
    if (value < 60 * 60 * 1000) return Math.max(1, Math.ceil(value / 60000)) + ' 分钟'
    if (value < 24 * 60 * 60 * 1000) return Math.max(1, Math.round(value / 3600000)) + ' 小时'
    return Math.max(1, Math.round(value / 86400000)) + ' 天'
  }

  const api = {
    FAILURE_THRESHOLD,
    STAGES,
    MAX_ENTRIES,
    sanitizeHealthMap,
    stageForFailures,
    recordFailure,
    recordSuccess,
    markRegional,
    countRegional,
    cooldownInfo,
    isCoolingDown,
    countCooling,
    resetStation,
    resetAll,
    pickNextPlayable,
    formatRemaining
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (typeof window !== 'undefined') window.TVSourceHealth = api
})()