'use strict'

// 1.9.0: shared network guards for user-supplied M3U / EPG / stream / relay URLs.
//  - per-host concurrency + spacing limiter with cooldown support
//  - Retry-After parsing for 429 / 503 backoff
//  - pinned-address HTTP(S) request (the validated DNS result is used for the
//    actual TCP connection, closing the DNS-rebinding / TOCTOU gap)

const http = require('http')
const https = require('https')
const net = require('net')
const { Readable } = require('stream')

const DEFAULT_MAX_CONCURRENT = 2
const DEFAULT_MIN_INTERVAL_MS = 250
const DEFAULT_MAX_ENTRIES = 200
const MAX_COOLDOWN_MS = 30000
const MAX_RETRY_DELAY_MS = 8000
const MIN_RETRY_DELAY_MS = 150

function clampInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.floor(number)))
}

function normalizeHostKey(host) {
  return String(host === undefined || host === null ? '' : host).trim().toLowerCase()
}

function readHeader(headers, name) {
  if (!headers) return ''
  if (typeof headers.get === 'function') return String(headers.get(name) || '')
  const wanted = String(name).toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) {
      const value = headers[key]
      return Array.isArray(value) ? String(value[0] || '') : String(value || '')
    }
  }
  return ''
}

function parseRetryAfterMs(headers, attempt) {
  const raw = readHeader(headers, 'retry-after').trim()
  let delay
  let hasHeaderDelay = false
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    delay = Number(raw) * 1000
    hasHeaderDelay = true
  } else if (raw) {
    const at = Date.parse(raw)
    if (Number.isFinite(at)) {
      delay = at - Date.now()
      hasHeaderDelay = true
    }
  }
  if (!hasHeaderDelay || !Number.isFinite(delay)) {
    const step = Math.max(0, Math.floor(Number(attempt) || 0))
    delay = 400 * Math.pow(2, step)
  }
  return Math.max(MIN_RETRY_DELAY_MS, Math.min(MAX_RETRY_DELAY_MS, Math.round(delay)))
}

function createHostLimiter(options) {
  const opts = options || {}
  const maxConcurrent = clampInt(opts.maxConcurrent, DEFAULT_MAX_CONCURRENT, 1, 64)
  const minIntervalMs = clampInt(opts.minIntervalMs, DEFAULT_MIN_INTERVAL_MS, 0, 60000)
  const maxEntries = clampInt(opts.maxEntries, DEFAULT_MAX_ENTRIES, 1, 5000)
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const setTimer = typeof opts.setTimeout === 'function' ? opts.setTimeout : setTimeout
  const clearTimer = typeof opts.clearTimeout === 'function' ? opts.clearTimeout : clearTimeout
  const hosts = new Map()

  function prune() {
    if (hosts.size <= maxEntries) return
    const idle = []
    for (const state of hosts.values()) {
      if (state.active === 0 && state.queue.length === 0 && !state.timer) idle.push(state)
    }
    idle.sort((a, b) => a.lastUsed - b.lastUsed)
    for (const state of idle) {
      if (hosts.size <= maxEntries) break
      hosts.delete(state.key)
    }
  }

  function stateFor(host) {
    const key = normalizeHostKey(host) || '(unknown)'
    let state = hosts.get(key)
    if (!state) {
      state = { key, active: 0, lastStart: -Infinity, cooldownUntil: 0, queue: [], timer: null, lastUsed: now() }
      hosts.set(key, state)
      prune()
    }
    return state
  }

  function schedulePump(state, delay) {
    if (state.timer) return
    state.timer = setTimer(() => {
      state.timer = null
      pump(state)
    }, Math.max(1, Math.ceil(delay)))
  }

  function pump(state) {
    if (state.timer) {
      clearTimer(state.timer)
      state.timer = null
    }
    if (!state.queue.length) return
    const current = now()
    if (current < state.cooldownUntil) {
      schedulePump(state, state.cooldownUntil - current)
      return
    }
    while (state.queue.length && state.active < maxConcurrent) {
      const startedAt = now()
      const spacingWait = state.lastStart + minIntervalMs - startedAt
      if (spacingWait > 0) {
        schedulePump(state, spacingWait)
        return
      }
      const waiter = state.queue.shift()
      state.active += 1
      state.lastStart = startedAt
      state.lastUsed = startedAt
      waiter.resolve()
    }
  }

  function acquire(host) {
    const state = stateFor(host)
    return new Promise(resolve => {
      state.queue.push({ resolve })
      pump(state)
    })
  }

  function release(host) {
    const state = hosts.get(normalizeHostKey(host) || '(unknown)')
    if (!state) return
    state.active = Math.max(0, state.active - 1)
    state.lastUsed = now()
    pump(state)
  }

  async function run(host, task) {
    await acquire(host)
    try {
      return await task()
    } finally {
      release(host)
    }
  }

  function noteCooldown(host, ms) {
    const duration = Math.max(0, Math.min(MAX_COOLDOWN_MS, Number(ms) || 0))
    if (!duration) return
    const state = stateFor(host)
    state.cooldownUntil = Math.max(state.cooldownUntil, now() + duration)
    pump(state)
  }

  function stats() {
    let active = 0
    let queued = 0
    let cooling = 0
    const current = now()
    for (const state of hosts.values()) {
      active += state.active
      queued += state.queue.length
      if (state.cooldownUntil > current) cooling += 1
    }
    return { hosts: hosts.size, active, queued, cooling }
  }

  function reset() {
    for (const state of hosts.values()) {
      if (state.timer) clearTimer(state.timer)
    }
    hosts.clear()
  }

  return { acquire, release, run, noteCooldown, stats, reset }
}

function normalizeAddresses(addresses) {
  const list = Array.isArray(addresses) ? addresses : []
  const out = []
  const seen = new Set()
  for (const entry of list) {
    const raw = typeof entry === 'string' ? entry : (entry && entry.address)
    const address = String(raw || '').split('%')[0].trim()
    const family = net.isIP(address)
    if (!family) continue
    const key = `${family}:${address}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ address, family })
  }
  return out
}

function axiosLikeHeaders(rawHeaders) {
  const headers = new Headers()
  for (const [key, value] of Object.entries(rawHeaders || {})) {
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, String(item))
    } else {
      headers.set(key, String(value))
    }
  }
  return headers
}

// Perform one HTTP(S) request over a pre-validated, pinned address list.
// Redirects are intentionally not followed here: callers validate each hop.
function pinnedRequest(urlInput, options) {
  const opts = options || {}
  const target = urlInput instanceof URL ? urlInput : new URL(String(urlInput))
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return Promise.reject(new Error('Unsupported protocol'))
  }
  const addresses = normalizeAddresses(opts.addresses)
  if (!addresses.length) return Promise.reject(new Error('No pinned address available'))
  const method = String(opts.method || 'GET').toUpperCase()
  const headers = Object.assign({ 'Accept-Encoding': 'identity' }, opts.headers || {})
  const lib = target.protocol === 'https:' ? https : http

  return new Promise((resolve, reject) => {
    let settled = false
    const req = lib.request(target, {
      method,
      agent: false,
      headers,
      signal: opts.signal,
      lookup: (hostname, lookupOptions, callback) => {
        let callbackFn = callback
        let lookupOpts = lookupOptions
        if (typeof lookupOptions === 'function') {
          callbackFn = lookupOptions
          lookupOpts = {}
        }
        const family = Number(lookupOpts && lookupOpts.family)
        let candidates = addresses
        if (family === 4 || family === 6) {
          const filtered = addresses.filter(row => row.family === family)
          if (filtered.length) candidates = filtered
        }
        if (!candidates.length) {
          const error = new Error('No matching pinned address')
          error.code = 'ENOTFOUND'
          callbackFn(error)
          return
        }
        if (lookupOpts && lookupOpts.all) {
          callbackFn(null, candidates.map(row => ({ address: row.address, family: row.family })))
        } else {
          callbackFn(null, candidates[0].address, candidates[0].family)
        }
      }
    }, res => {
      if (settled) return
      settled = true
      const status = Number(res.statusCode) || 502
      const headersObj = axiosLikeHeaders(res.headers)
      const noBody = method === 'HEAD' || status === 204 || status === 205 || status === 304
      let body = null
      if (noBody) {
        res.resume()
      } else {
        try { body = Readable.toWeb(res) } catch (error) { body = null }
      }
      let response
      try {
        response = new Response(body, {
          status,
          statusText: String(res.statusMessage || ''),
          headers: headersObj
        })
      } catch (error) {
        try { res.destroy() } catch (err) { /* ignore */ }
        reject(error)
        return
      }
      try { response.finalUrl = target.href } catch (error) { /* ignore */ }
      resolve(response)
    })
    req.on('error', error => {
      if (settled) return
      settled = true
      reject(error)
    })
    // Callers only issue body-less GET/HEAD requests here; end() flushes headers.
    req.end()
  })
}

module.exports = {
  createHostLimiter,
  pinnedRequest,
  parseRetryAfterMs,
  DEFAULT_MAX_CONCURRENT,
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_MAX_ENTRIES
}