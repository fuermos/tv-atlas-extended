'use strict'

// 1.7.0: safe stream URL probe for radio/IPTV diagnostics. Performs only a
// header-level GET (body is cancelled as soon as headers arrive), rejects
// loopback/private/link-local targets and re-validates every redirect.
// 1.9.0: DNS answers are pinned for the actual connection, requests are
// throttled per host, 429/503 responses back off/retry, and error text is
// passed through URL redaction before it is returned to the UI/logs.

const dns = require('dns').promises
const net = require('net')
const { createHostLimiter, pinnedRequest, parseRetryAfterMs } = require('./network-guard.js')
const { redactText } = require('./renderer/url-safety.js')

const DEFAULT_TIMEOUT_MS = 8000
const MAX_REDIRECTS = 4
const MAX_RETRYABLE_RESPONSES = 2

const sharedHostLimiter = createHostLimiter({ maxConcurrent: 2, minIntervalMs: 250, maxEntries: 200 })

function parseIPv4(host) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null
  const parts = host.split('.').map(Number)
  if (parts.some((part) => part < 0 || part > 255)) return null
  return parts
}

function isPrivateIPv4(host) {
  const parts = parseIPv4(host)
  if (!parts) return false
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a === 198 && b === 51 && parts[2] === 100) return true
  if (a === 203 && b === 0 && parts[2] === 113) return true
  if (a >= 224) return true
  return false
}

function isPrivateAddress(address) {
  const raw = String(address || '').split('%')[0].trim().toLowerCase()
  if (!raw) return true
  if (net.isIPv4(raw)) return isPrivateIPv4(raw)
  if (net.isIPv6(raw)) {
    if (raw === '::' || raw === '::1') return true
    if (raw.startsWith('64:ff9b:') || raw.startsWith('2001:db8') || raw.startsWith('ff')) return true
    if (raw.startsWith('fe8') || raw.startsWith('fe9') || raw.startsWith('fea') || raw.startsWith('feb')) return true
    if (raw.startsWith('fc') || raw.startsWith('fd')) return true
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(raw)
    if (mapped) return isPrivateIPv4(mapped[1])
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(raw)
    if (mappedHex) {
      const high = parseInt(mappedHex[1], 16)
      const low = parseInt(mappedHex[2], 16)
      return isPrivateIPv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`)
    }
    return false
  }
  return false
}

function validateProbeUrl(rawUrl) {
  const raw = String(rawUrl || '').trim()
  if (!raw || raw.length > 2048 || /[\s\u0000-\u001f\u007f\\]/.test(raw)) {
    return { ok: false, error: '无效的 URL' }
  }
  let parsed
  try {
    parsed = new URL(raw)
  } catch (error) {
    return { ok: false, error: '无效的 URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '仅支持 http/https 流地址' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL 不能包含用户名或密码' }
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!hostname) return { ok: false, error: 'URL 缺少主机名' }
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') ||
      hostname.endsWith('.internal') || hostname.endsWith('.home.arpa')) {
    return { ok: false, error: '不允许探测本机或内网地址' }
  }
  if (net.isIP(hostname) && isPrivateAddress(hostname)) {
    return { ok: false, error: '不允许探测本机或内网地址' }
  }
  return { ok: true, url: parsed }
}

async function assertPublicHost(url, lookupFn) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw new Error('不允许探测本机或内网地址')
    return [{ address: hostname, family: net.isIP(hostname) }]
  }
  const lookup = typeof lookupFn === 'function' ? lookupFn : (host) => dns.lookup(host, { all: true, verbatim: true })
  let records
  try {
    records = await lookup(hostname)
  } catch (error) {
    throw new Error(`无法解析主机名: ${(error && error.code) || (error && error.message) || error}`)
  }
  const list = Array.isArray(records) ? records : [records]
  if (!list.length) throw new Error('无法解析主机名')
  const addresses = []
  for (const record of list) {
    const address = String((record && (record.address || record)) || '').split('%')[0]
    if (isPrivateAddress(address)) throw new Error('不允许探测内网地址')
    const family = net.isIP(address)
    if (!family) throw new Error('无法解析主机名')
    addresses.push({ address, family: Number(record && record.family) || family })
  }
  return addresses
}

function abortError() {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(abortError())
      return
    }
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, Math.max(0, ms))
    const onAbort = () => {
      clearTimeout(timer)
      cleanup()
      reject(abortError())
    }
    const cleanup = () => {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort)
      }
    }
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

async function cancelBody(response) {
  try {
    if (response && response.body && typeof response.body.cancel === 'function') {
      await response.body.cancel()
    }
  } catch (error) { /* ignore */ }
}

async function requestWithRetries(checked, addresses, options) {
  const fetchFn = options.fetchFn
  const limiter = options.limiter
  const init = options.init
  let retryCount = 0
  while (true) {
    const response = await limiter.run(checked.url.host, async () => {
      if (fetchFn) return fetchFn(checked.url.href, init)
      return pinnedRequest(checked.url, {
        addresses,
        method: init.method,
        headers: init.headers,
        signal: init.signal
      })
    })
    const status = Number(response.status) || 0
    if ((status === 429 || status === 503) && retryCount < MAX_RETRYABLE_RESPONSES) {
      const delay = parseRetryAfterMs(response.headers, retryCount)
      limiter.noteCooldown(checked.url.host, delay)
      await cancelBody(response)
      await sleepAbortable(delay, init.signal)
      retryCount += 1
      continue
    }
    return response
  }
}

function isRegionRestrictedStatus(status) {
  const value = Number(status)
  return value === 403 || value === 451
}

async function probeStreamUrl(rawUrl, options) {
  const opts = options || {}
  const timeoutMs = Math.max(1000, Math.min(20000, Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS))
  const lookupFn = typeof opts.lookup === 'function' ? opts.lookup : null
  const fetchFn = typeof opts.fetch === 'function' ? opts.fetch : null
  const limiter = opts.limiter || sharedHostLimiter
  const startedAt = Date.now()
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
  try {
    let currentRaw = String(rawUrl || '').trim()
    let redirects = 0
    while (true) {
      const checked = validateProbeUrl(currentRaw)
      if (!checked.ok) {
        return { ok: false, error: checked.error, status: 0, elapsedMs: Date.now() - startedAt }
      }
      const addresses = await assertPublicHost(checked.url, lookupFn)
      let response
      try {
        response = await requestWithRetries(checked, addresses, {
          fetchFn,
          limiter,
          init: {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': 'TV-Atlas/1.9 StreamProbe',
              Accept: '*/*',
              Range: 'bytes=0-1023',
              'Icy-MetaData': '1'
            }
          }
        })
      } catch (error) {
        if (timedOut || (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR'))) {
          return { ok: false, error: '探测超时', status: 0, elapsedMs: Date.now() - startedAt }
        }
        return { ok: false, error: redactText(`连接失败: ${String((error && error.message) || error)}`), status: 0, elapsedMs: Date.now() - startedAt }
      }
      const status = Number(response.status) || 0
      if (status >= 300 && status < 400) {
        const location = response.headers.get('location')
        await cancelBody(response)
        if (!location) {
          return { ok: false, status, error: `HTTP ${status} 缺少重定向地址`, elapsedMs: Date.now() - startedAt }
        }
        if (redirects >= MAX_REDIRECTS) {
          return { ok: false, status, error: `重定向超过 ${MAX_REDIRECTS} 次`, elapsedMs: Date.now() - startedAt }
        }
        redirects += 1
        try {
          currentRaw = new URL(location, checked.url).href
        } catch (error) {
          return { ok: false, status, error: '重定向地址无效', elapsedMs: Date.now() - startedAt }
        }
        continue
      }
      const contentType = String(response.headers.get('content-type') || '')
      const headers = {
        icyName: String(response.headers.get('icy-name') || ''),
        icyDescription: String(response.headers.get('icy-description') || ''),
        icyGenre: String(response.headers.get('icy-genre') || ''),
        icyBitrate: String(response.headers.get('icy-br') || ''),
        acceptRanges: String(response.headers.get('accept-ranges') || ''),
        server: String(response.headers.get('server') || '')
      }
      await cancelBody(response)
      const regionRestricted = isRegionRestrictedStatus(status)
      return {
        ok: status >= 200 && status < 300,
        status,
        statusText: String(response.statusText || ''),
        contentType: redactText(contentType),
        finalUrl: checked.url.href,
        redirects,
        elapsedMs: Date.now() - startedAt,
        headers,
        regionRestricted,
        regionHint: regionRestricted ? `HTTP ${status}：可能受地区限制（Regional）` : '',
        error: status >= 200 && status < 300 ? '' : `HTTP ${status}`
      }
    }
  } catch (error) {
    if (timedOut || (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR'))) {
      return { ok: false, error: '探测超时', status: 0, elapsedMs: Date.now() - startedAt }
    }
    return { ok: false, error: redactText(String((error && error.message) || error)), status: 0, elapsedMs: Date.now() - startedAt }
  } finally {
    clearTimeout(timer)
  }
}

async function readResponseTextBounded(response, maxBytes) {
  const declared = Number(response.headers && response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await cancelBody(response)
    throw new Error(`内容超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`)
  }
  const body = response.body
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    const decoder = new TextDecoder('utf-8')
    let total = 0
    let text = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        const chunkBytes = typeof value.byteLength === 'number' ? value.byteLength : value.length
        total += chunkBytes
        if (total > maxBytes) {
          try { await reader.cancel() } catch (error) { /* ignore */ }
          throw new Error(`内容超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`)
        }
        text += decoder.decode(value, { stream: true })
      }
      text += decoder.decode()
      return { text, bytes: Buffer.byteLength(text, 'utf8') }
    } finally {
      try { reader.releaseLock() } catch (error) { /* ignore */ }
    }
  }
  if (typeof response.arrayBuffer === 'function') {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > maxBytes) throw new Error(`内容超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`)
    const text = buffer.toString('utf8')
    return { text, bytes: buffer.length }
  }
  const text = await response.text()
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > maxBytes) throw new Error(`内容超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`)
  return { text, bytes }
}

async function fetchPublicText(rawUrl, options) {
  const opts = options || {}
  const timeoutMs = Math.max(2000, Math.min(30000, Number(opts.timeoutMs) || 15000))
  const maxBytes = Math.max(1024, Math.min(16 * 1024 * 1024, Number(opts.maxBytes) || 8 * 1024 * 1024))
  const lookupFn = typeof opts.lookup === 'function' ? opts.lookup : null
  const fetchFn = typeof opts.fetch === 'function' ? opts.fetch : null
  const limiter = opts.limiter || sharedHostLimiter
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
  try {
    let currentRaw = String(rawUrl || '').trim()
    let redirects = 0
    while (true) {
      const checked = validateProbeUrl(currentRaw)
      if (!checked.ok) return { ok: false, error: checked.error }
      const addresses = await assertPublicHost(checked.url, lookupFn)
      const response = await requestWithRetries(checked, addresses, {
        fetchFn,
        limiter,
        init: {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'TV-Atlas/1.9 EPG',
            Accept: 'application/xml,text/xml,application/xmltv+xml,text/plain,*/*'
          }
        }
      })
      const status = Number(response.status) || 0
      if (status >= 300 && status < 400) {
        const location = response.headers.get('location')
        await cancelBody(response)
        if (!location) return { ok: false, error: `HTTP ${status} 缺少重定向地址` }
        if (redirects >= MAX_REDIRECTS) return { ok: false, error: `重定向超过 ${MAX_REDIRECTS} 次` }
        redirects += 1
        currentRaw = new URL(location, checked.url).href
        continue
      }
      if (status < 200 || status >= 300) {
        await cancelBody(response)
        return { ok: false, error: `HTTP ${status}` }
      }
      const { text, bytes } = await readResponseTextBounded(response, maxBytes)
      return { ok: true, text, finalUrl: checked.url.href, bytes }
    }
  } catch (error) {
    if (timedOut || (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR'))) {
      return { ok: false, error: '拉取超时' }
    }
    return { ok: false, error: redactText(String((error && error.message) || error)) }
  } finally {
    clearTimeout(timer)
  }
}

module.exports = {
  probeStreamUrl,
  fetchPublicText,
  readResponseTextBounded,
  validateProbeUrl,
  isPrivateAddress,
  isPrivateIPv4,
  isRegionRestrictedStatus,
  assertPublicHost,
  MAX_REDIRECTS,
  MAX_RETRYABLE_RESPONSES
}