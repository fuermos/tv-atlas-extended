'use strict'

/*
 * TV Atlas — shared core (Famelack dataset client, channel actions and HLS relay).
 *
 * Used by both the web/Docker server (server/server.js) and the Electron
 * desktop main process (main.js). All state lives inside one createCore()
 * instance so the two hosts never share mutable module globals.
 */

const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const dns = require('dns').promises
const net = require('net')
const { Readable } = require('stream')
const { createArtworkProxy } = require('../artwork-proxy')
const { createHostLimiter, pinnedRequest, parseRetryAfterMs } = require('../network-guard.js')
const radioApi = require('./radio-api.js')

let VERSION = '1.3.0'
try {
  const pkg = require('../package.json')
  if (pkg && typeof pkg.version === 'string' && pkg.version) VERSION = pkg.version
} catch (error) { /* keep fallback when core is used standalone */ }
const USER_AGENT = `TVAtlas/${VERSION} (Omarchy shell plugin web port)`
const RADIO_UA = `TVAtlas/${VERSION} (https://github.com/fuermos/tv-atlas-extended)`
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

const MAX_CATALOG_BYTES = 33554432
const MAX_FILE_BYTES = 4194304
const MAX_RADIO_BYTES = 16 * 1024 * 1024
const MAX_STREAM_PLAYLIST_BYTES = 8 * 1024 * 1024
const CATALOG_CACHE_MINUTES = 1440
const RADIO_CACHE_MINUTES = 1440

// Community Radio Browser directory mirrors. A working mirror is remembered
// for the process lifetime; the rest are retried on failure.
const DEFAULT_RADIO_MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
  'https://nl1.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
  'https://all.api.radio-browser.info'
]
const ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/
const CATEGORIES = new Set([
  'animation', 'auto', 'business', 'classic', 'comedy', 'cooking', 'culture', 'documentary',
  'education', 'entertainment', 'family', 'general', 'interactive', 'kids', 'legislative',
  'lifestyle', 'movies', 'music', 'news', 'outdoor', 'public', 'relax', 'religious', 'science',
  'series', 'shop', 'show', 'sports', 'top-news', 'travel', 'weather'
])
const YOUTUBE_WATCH = 'https://www.youtube.com/watch?v='
const YOUTUBE_EMBED_PATTERN = /^https:\/\/www\.youtube(-nocookie)?\.com\/(embed\/|watch\?v=)([A-Za-z0-9_-]{11})/

// Mirrors are tried in order; a working mirror is remembered for the process
// lifetime. In the LAN Docker network data.famelack.com is unreachable (DNS
// poisoned) and raw.githubusercontent.com / cdn.jsdelivr.net are reset, while
// jsDelivr's fastly/gcore edges and gh-proxy work. Other networks (desktop)
// may reach raw.githubusercontent.com directly, so it stays in the list.
const DEFAULT_SOURCES = [
  'https://fastly.jsdelivr.net/gh/famelack/famelack-data@main/tv',
  'https://gcore.jsdelivr.net/gh/famelack/famelack-data@main/tv',
  'https://raw.githubusercontent.com/famelack/famelack-data/main/tv',
  'https://gh-proxy.com/https://raw.githubusercontent.com/famelack/famelack-data/main/tv',
  'https://data.famelack.com/tv'
]

// ---------------------------------------------------------------------------
// Small helpers (pure)
// ---------------------------------------------------------------------------
function cleanText(value, limit) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\r\n\t]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .slice(0, limit === undefined ? value.length : limit)
}

function compactText(value, limit) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\r\n\t ]/g, '').slice(0, limit === undefined ? value.length : limit)
}

function cleanHttpUrl(value, limit) {
  if (typeof value !== 'string') return ''
  const raw = value.trim().slice(0, limit === undefined ? 2048 : limit)
  if (!raw || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return ''
  if (!/^https?:\/\//i.test(raw)) return ''
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (parsed.username || parsed.password) return ''
    if (!parsed.hostname) return ''
    return parsed.href
  } catch (error) {
    return ''
  }
}

function shuffle(rows) {
  const copy = rows.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

// Case folding matching the upstream jq helper: lower-case and fold the
// Turkish dotted/dotless i to a plain "i" (İ lower-cases to i + U+0307 in JS).
function fold(value) {
  return String(value === undefined || value === null ? '' : value)
    .toLowerCase()
    .replace(/\u0307/g, '')
    .replace(/[\u0130\u0131]/g, 'i')
}

async function writeFileAtomic(file, text) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fsp.writeFile(temp, text)
  await fsp.rename(temp, file)
}

function isPublicAddress(address) {
  const ip = String(address || '').split('%')[0]
  const version = net.isIP(ip)
  if (version === 4) {
    const parts = ip.split('.').map(Number)
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false
    const [a, b] = parts
    if (a === 0 || a === 10 || a === 127) return false
    if (a === 100 && b >= 64 && b <= 127) return false
    if (a === 169 && b === 254) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
    if (a === 192 && b === 0 && parts[2] === 0) return false
    if (a === 192 && b === 0 && parts[2] === 2) return false
    if (a === 198 && (b === 18 || b === 19)) return false
    if (a === 198 && b === 51 && parts[2] === 100) return false
    if (a === 203 && b === 0 && parts[2] === 113) return false
    if (a >= 224) return false
    return true
  }
  if (version === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::' || lower === '::1') return false
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return false
    if (lower.startsWith('fc') || lower.startsWith('fd')) return false
    if (lower.startsWith('ff')) return false
    if (lower.startsWith('64:ff9b:') || lower.startsWith('2001:db8')) return false
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
    if (mapped) return isPublicAddress(mapped[1])
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower)
    if (mappedHex) {
      const high = parseInt(mappedHex[1], 16)
      const low = parseInt(mappedHex[2], 16)
      const v4 = `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
      return isPublicAddress(v4)
    }
    return true
  }
  return false
}

function proxyUrlFor(absoluteUrl) {
  return `/stream?url=${encodeURIComponent(absoluteUrl)}`
}

function rewritePlaylist(text, baseUrl) {
  const lines = text.split(/\r?\n/)
  const output = []
  for (const line of lines) {
    if (line === '') { output.push(line); continue }
    if (line.startsWith('#')) {
      output.push(line.replace(/URI="([^"]+)"/g, (match, raw) => {
        try {
          const resolved = new URL(raw, baseUrl).href
          if (resolved.startsWith('http:') || resolved.startsWith('https:')) {
            return `URI="${proxyUrlFor(resolved)}"`
          }
        } catch (error) { /* keep original */ }
        return match
      }))
      continue
    }
    try {
      const resolved = new URL(line.trim(), baseUrl).href
      if (resolved.startsWith('http:') || resolved.startsWith('https:')) output.push(proxyUrlFor(resolved))
      else output.push(line)
    } catch (error) {
      output.push(line)
    }
  }
  return output.join('\n')
}

function isHlsPlaylistText(text) {
  return /#EXT-X-(?:STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE|PLAYLIST-TYPE|I-FRAME-STREAM-INF|ENDLIST)/i.test(String(text || ''))
}

// Extract the first playable stream from a plain radio M3U/PLS playlist.
// HLS playlists are handled separately (segments must be rewritten).
function extractFirstPlaylistUrl(text, baseUrl) {
  const source = String(text || '').replace(/^\uFEFF/, '')
  const candidates = []
  const plsLines = source.split(/\r?\n/)
  for (const line of plsLines) {
    const match = /^\s*File\d+\s*=\s*(.+?)\s*$/i.exec(line)
    if (match) candidates.push(match[1].replace(/[;\s]+$/, ''))
  }
  for (const line of plsLines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (/^File\d+\s*=/i.test(trimmed)) continue
    candidates.push(trimmed)
  }
  for (const candidate of candidates) {
    if (!/^https?:\/\//i.test(candidate) && baseUrl) {
      try {
        const resolved = new URL(candidate, baseUrl)
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') return resolved.href
      } catch (error) { /* try next */ }
      continue
    }
    try {
      const parsed = new URL(candidate)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href
    } catch (error) { /* try next */ }
  }
  return ''
}

function sendText(res, status, text, contentType, corsOrigin) {
  const type = contentType || 'text/plain; charset=utf-8'
  const headers = {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  }
  if (corsOrigin) headers['Access-Control-Allow-Origin'] = corsOrigin
  if (/mpegurl|text\/plain/i.test(type)) {
    headers['Content-Security-Policy'] = "default-src 'none'; sandbox"
  }
  res.writeHead(status, headers)
  res.end(text)
}

async function readStreamTextBounded(response, maxBytes) {
  const declared = Number(response.headers && response.headers.get('content-length'))
  const limit = Math.max(1024, Number(maxBytes) || 8 * 1024 * 1024)
  if (Number.isFinite(declared) && declared > limit) {
    try { if (response.body && typeof response.body.cancel === 'function') await response.body.cancel() } catch (error) { /* ignore */ }
    throw new Error('playlist too large')
  }
  const body = response.body
  if (!body || typeof body.getReader !== 'function') {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > limit) throw new Error('playlist too large')
    return buffer
  }
  const reader = body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      const chunk = Buffer.from(value)
      total += chunk.length
      if (total > limit) {
        try { await reader.cancel() } catch (error) { /* ignore */ }
        throw new Error('playlist too large')
      }
      chunks.push(chunk)
    }
  } finally {
    try { reader.releaseLock() } catch (error) { /* ignore */ }
  }
  return Buffer.concat(chunks, total)
}

// ---------------------------------------------------------------------------
// Core factory
// ---------------------------------------------------------------------------
function createCore(options = {}) {
  const DATA_DIR = options.dataDir || path.join(__dirname, '..', 'data')
  const CACHE_DIR = path.join(DATA_DIR, 'cache')
  const COUNTRY_DIR = path.join(CACHE_DIR, 'countries')
  const CATEGORY_DIR = path.join(CACHE_DIR, 'categories')
  const RADIO_DIR = path.join(CACHE_DIR, 'radio')
  const RADIO_COUNTRY_DIR = path.join(RADIO_DIR, 'countries')
  const RENDERER_DIR = options.rendererDir || path.join(__dirname, '..', 'renderer')
  const hasCustomFetchImpl = typeof options.fetchImpl === 'function'
  const fetchImpl = options.fetchImpl || ((url, init) => fetch(url, init))
  // Production relay requests use the pinned HTTP client; tests may inject
  // fetchImpl / streamFetchImpl to avoid real sockets.
  const streamFetchImpl = typeof options.streamFetchImpl === 'function'
    ? options.streamFetchImpl
    : (hasCustomFetchImpl ? fetchImpl : null)
  const streamHostLimiter = createHostLimiter({
    maxConcurrent: Number(options.streamMaxConcurrent) || 6,
    minIntervalMs: 0,
    maxEntries: 300
  })
  const writeEnabled = options.cacheWrites !== false
  // Desktop only: VPN TUN/proxy clients (Clash, Surge, sing-box) answer DNS with
  // synthetic 198.18.0.0/15 "fake-IP" addresses. Allow those only when they came
  // from resolving a hostname, never for an IP literal typed into the URL.
  const allowDnsFakeIp = options.allowDnsFakeIp === true
  // Desktop's file:// renderer needs CORS on its loopback relay; the web
  // server passes null by default and opts in only via TV_ATLAS_CORS_ORIGIN.
  const corsOrigin = Object.prototype.hasOwnProperty.call(options, 'corsOrigin')
    ? options.corsOrigin
    : '*'

  const SOURCES = (options.sources && options.sources.length
    ? options.sources
    : (process.env.FAMELACK_DATA_ROOT
      ? String(process.env.FAMELACK_DATA_ROOT).split(',').map(s => s.trim()).filter(Boolean)
      : DEFAULT_SOURCES)).map(s => s.replace(/\/+$/, ''))
  let preferredSource = null
  const RADIO_MIRRORS = (options.radioMirrors && options.radioMirrors.length
    ? options.radioMirrors
    : (process.env.RADIO_BROWSER_MIRRORS
      ? String(process.env.RADIO_BROWSER_MIRRORS).split(',').map(s => s.trim()).filter(Boolean)
      : DEFAULT_RADIO_MIRRORS)).map(s => s.replace(/\/+$/, ''))
  let preferredRadioMirror = null

  for (const dir of [DATA_DIR, CACHE_DIR, COUNTRY_DIR, CATEGORY_DIR, RADIO_DIR, RADIO_COUNTRY_DIR]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  const artworkProxy = createArtworkProxy({
    cacheDir: path.join(CACHE_DIR, 'artwork'),
    allowDnsFakeIp,
    corsOrigin,
    userAgent: USER_AGENT
  })

  function freshSync(mtimeMs) {
    return Number.isFinite(mtimeMs) && Date.now() - mtimeMs < CATALOG_CACHE_MINUTES * 60 * 1000
  }

  function freshRadioSync(mtimeMs) {
    return Number.isFinite(mtimeMs) && Date.now() - mtimeMs < RADIO_CACHE_MINUTES * 60 * 1000
  }

  // -------------------------------------------------------------------------
  // Famelack download
  // -------------------------------------------------------------------------
  function sourceOrder() {
    const rest = SOURCES.filter(base => base !== preferredSource)
    return preferredSource ? [preferredSource, ...rest] : rest.slice()
  }

  async function fetchText(url, fetchOptions = {}) {
    const timeoutMs = fetchOptions.timeoutMs || 60000
    const maxBytes = fetchOptions.maxBytes || MAX_FILE_BYTES
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'application/json, */*'
        },
        signal: controller.signal,
        redirect: 'follow'
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const declared = Number(response.headers.get('content-length') || 0)
      if (declared > maxBytes) throw new Error('response too large')
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length === 0 || buffer.length > maxBytes) throw new Error('bad size')
      return buffer.toString('utf8')
    } finally {
      clearTimeout(timer)
    }
  }

  async function downloadJson(relativePath, maxBytes) {
    let lastError = null
    for (const base of sourceOrder()) {
      const url = `${base}/${relativePath}`
      try {
        const text = await fetchText(url, { maxBytes, timeoutMs: 60000 })
        const data = JSON.parse(text)
        if (data === null || typeof data !== 'object') throw new Error('invalid data')
        preferredSource = base
        return data
      } catch (error) {
        lastError = error
      }
    }
    throw new Error(`Famelack is unavailable${lastError ? ` (${lastError.message})` : ''}`)
  }

  // -------------------------------------------------------------------------
  // Country names and normalization (mirrors tv-fetch's jq filters)
  // -------------------------------------------------------------------------
  const namesFile = path.join(CACHE_DIR, 'country-names.json')
  let countryNamesCache = null

  async function readCountryNames() {
    if (countryNamesCache) return countryNamesCache
    try {
      const stat = await fsp.stat(namesFile)
      if (stat.size > 0 && stat.size <= MAX_FILE_BYTES) {
        const parsed = JSON.parse(await fsp.readFile(namesFile, 'utf8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          countryNamesCache = parsed
          if (freshSync(stat.mtimeMs)) return parsed
        }
      }
    } catch (error) { /* missing or unreadable — refresh below */ }

    try {
      const raw = await downloadJson('countries_metadata.json', MAX_FILE_BYTES)
      const names = {}
      if (raw && typeof raw === 'object') {
        for (const [key, value] of Object.entries(raw)) {
          if (!/^[A-Z]{2}$/.test(key)) continue
          const label = value && typeof value === 'object' && typeof value.country === 'string'
            ? value.country : String(value && value.country !== undefined ? value.country : '')
          names[key] = label.slice(0, 100)
        }
      }
      if (writeEnabled) await writeFileAtomic(namesFile, JSON.stringify(names))
      countryNamesCache = names
      return names
    } catch (error) {
      return countryNamesCache || {}
    }
  }

  function normalizeRows(raw, tag, normalizeOptions = {}) {
    const names = normalizeOptions.names || {}
    const onlyCountry = normalizeOptions.countryCode || ''
    const limit = Number(normalizeOptions.limit || 0)
    if (!Array.isArray(raw)) return []
    const seen = new Set()
    const output = []
    for (const row of raw) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue
      const code = cleanText(row.country, 2).toUpperCase()
      const uuid = compactText(row.nanoid, 64)
      let name = cleanText(row.name === undefined || row.name === null ? 'Unknown channel' : row.name, 160)
      if (name === '') name = 'Unknown channel'

      let url = ''
      const mirrors = []
      const sources = row.sources && typeof row.sources === 'object' ? row.sources : {}
      if (Array.isArray(sources.streams)) {
        for (const item of sources.streams) {
          const candidate = cleanHttpUrl(item, 2048)
          if (!candidate || candidate === url || mirrors.includes(candidate)) continue
          if (!url) url = candidate
          else if (mirrors.length < 6) mirrors.push(candidate)
          if (url && mirrors.length >= 6) break
        }
      }
      if (!url && Array.isArray(sources.youtube)) {
        for (const item of sources.youtube) {
          const candidate = compactText(item, 2048)
          const match = YOUTUBE_EMBED_PATTERN.exec(candidate)
          if (match) { url = YOUTUBE_WATCH + match[3]; break }
        }
      }

      const countryName = code && names[code] !== undefined ? cleanText(names[code], 100) : ''
      let language = ''
      if (Array.isArray(row.languages)) {
        language = row.languages.map(item => cleanText(item, 16)).join(', ').slice(0, 120)
      }
      const tags = [tag, row.isGeoBlocked === true ? 'geo-blocked' : '']
        .filter(part => part !== '').join(', ')
      const codec = url.startsWith(YOUTUBE_WATCH) ? 'YouTube' : 'Live'

      if (!ID_REGEX.test(uuid)) continue
      if (!/^https?:\/\//i.test(url)) continue
      if (!/^[A-Z]{2}$/.test(code)) continue
      if (onlyCountry && code !== onlyCountry) continue
      if (seen.has(uuid)) continue
      seen.add(uuid)

      output.push({
        uuid,
        name,
        url,
        mirrors,
        homepage: '',
        favicon: '',
        country: countryName,
        countryCode: code,
        state: '',
        language,
        tags,
        codec,
        bitrate: 0,
        votes: 0,
        clicks: 0,
        latitude: null,
        longitude: null
      })
      if (limit > 0 && output.length >= limit) break
    }
    return output
  }

  // -------------------------------------------------------------------------
  // Catalog cache
  // -------------------------------------------------------------------------
  const catalogFile = path.join(CACHE_DIR, 'catalog.json')
  let catalogMemory = null // { mtimeMs, rows }
  let catalogRefreshing = null

  function validArrayFile(file, maxBytes) {
    try {
      const stat = fs.statSync(file)
      if (!stat.isFile() || stat.size === 0 || stat.size > maxBytes) return null
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!Array.isArray(parsed) || parsed.length === 0) return null
      return { rows: parsed, mtimeMs: stat.mtimeMs }
    } catch (error) {
      return null
    }
  }

  async function refreshCatalog() {
    await readCountryNames()
    const raw = await downloadJson('categories/all.json', MAX_CATALOG_BYTES)
    const rows = normalizeRows(raw, '', { names: countryNamesCache || {} })
    if (rows.length === 0) throw new Error('Famelack returned invalid channel data')
    if (writeEnabled) await writeFileAtomic(catalogFile, JSON.stringify(rows))
    catalogMemory = { mtimeMs: Date.now(), rows }
    return rows
  }

  function refreshCatalogInBackground() {
    if (catalogRefreshing) return
    catalogRefreshing = refreshCatalog()
      .catch(error => { console.warn('[tv-atlas] background catalog refresh failed:', error.message) })
      .finally(() => { catalogRefreshing = null })
  }

  async function ensureCatalog() {
    let stat = null
    try { stat = await fsp.stat(catalogFile) } catch (error) { stat = null }
    if (stat && catalogMemory && catalogMemory.mtimeMs === stat.mtimeMs) {
      if (!freshSync(stat.mtimeMs)) refreshCatalogInBackground()
      return catalogMemory.rows
    }
    if (stat) {
      const loaded = validArrayFile(catalogFile, MAX_CATALOG_BYTES)
      if (loaded) {
        catalogMemory = { mtimeMs: loaded.mtimeMs, rows: loaded.rows }
        if (!freshSync(loaded.mtimeMs)) refreshCatalogInBackground()
        return loaded.rows
      }
    }
    if (!catalogRefreshing) {
      catalogRefreshing = refreshCatalog().finally(() => { catalogRefreshing = null })
    }
    return catalogRefreshing
  }

  // -------------------------------------------------------------------------
  // Channel actions (same surface as tv-fetch)
  // -------------------------------------------------------------------------
  const countrySearchFile = path.join(RENDERER_DIR, 'assets', 'country-search.json')
  let countrySearchMap = null

  function loadCountrySearchMap() {
    if (countrySearchMap) return countrySearchMap
    const map = new Map()
    try {
      const parsed = JSON.parse(fs.readFileSync(countrySearchFile, 'utf8'))
      if (parsed && typeof parsed === 'object') {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string' && /^[A-Z]{2}$/.test(value)) {
            const folded = fold(key.trim())
            if (folded && !map.has(folded)) map.set(folded, value)
          }
        }
      }
    } catch (error) { /* empty map */ }
    countrySearchMap = map
    return map
  }

  function resolveCountryCode(query) {
    const folded = fold(String(query || '').trim())
    if (!folded) return ''
    return loadCountrySearchMap().get(folded) || ''
  }

  function categoryFor(query) {
    let slug = String(query || '').toLowerCase().replace(/\s/g, '-')
    if (slug === 'topnews') slug = 'top-news'
    return CATEGORIES.has(slug) ? slug : ''
  }

  async function categoryChannels(category) {
    if (!CATEGORIES.has(category)) return []
    const target = path.join(CATEGORY_DIR, `${category}.json`)
    const cached = validArrayFile(target, MAX_CATALOG_BYTES)
    if (cached && freshSync(cached.mtimeMs)) return cached.rows
    try {
      const raw = await downloadJson(`categories/${category}.json`, MAX_CATALOG_BYTES)
      const rows = normalizeRows(raw, category, { names: countryNamesCache || {} })
      if (rows.length > 0) {
        if (writeEnabled) await writeFileAtomic(target, JSON.stringify(rows))
        return rows
      }
    } catch (error) { /* fall through to cache */ }
    return cached ? cached.rows : []
  }

  async function worldChannels() {
    const rows = await ensureCatalog()
    const groups = new Map()
    for (const row of rows) {
      if (!groups.has(row.countryCode)) groups.set(row.countryCode, [])
      groups.get(row.countryCode).push(row)
    }
    const keys = Array.from(groups.keys()).sort()
    const output = []
    const longest = Math.max(0, ...Array.from(groups.values()).map(list => list.length))
    for (let index = 0; index < longest && output.length < 500; index++) {
      for (const key of keys) {
        const list = groups.get(key)
        if (index < list.length) {
          output.push(list[index])
          if (output.length >= 500) break
        }
      }
    }
    return output
  }

  async function countryChannels(code) {
    const upper = code.toUpperCase()
    const target = path.join(COUNTRY_DIR, `${upper}.json`)
    const cached = validArrayFile(target, MAX_FILE_BYTES)
    if (cached && freshSync(cached.mtimeMs)) return cached.rows
    try {
      const raw = await downloadJson(`countries/${upper.toLowerCase()}.json`, MAX_FILE_BYTES)
      const rows = normalizeRows(raw, '', {
        names: countryNamesCache || await readCountryNames(),
        countryCode: upper,
        limit: 500
      })
      if (rows.length > 0) {
        if (writeEnabled) await writeFileAtomic(target, JSON.stringify(rows))
        return rows
      }
    } catch (error) { /* fall back to the cached catalog */ }
    const catalog = await ensureCatalog()
    return catalog.filter(row => row.countryCode === upper).slice(0, 500)
  }

  async function searchChannels(query) {
    const trimmed = String(query || '').trim()
    if (trimmed === '') throw new Error('Search text is empty')
    if (trimmed.length > 128) throw new Error('Search text is too long')

    const countryCode = resolveCountryCode(trimmed)
    const category = categoryFor(trimmed)
    const genre = category ? await categoryChannels(category) : []
    const catalog = await ensureCatalog()
    const needle = fold(trimmed)

    const byName = catalog.filter(row => fold(row.name).includes(needle)).slice(0, 120)
    const byCountry = countryCode
      ? catalog.filter(row => row.countryCode === countryCode).slice(0, 120)
      : []
    const byLanguage = catalog.filter(row => String(row.language || '').split(', ')
      .some(token => token && fold(token) === needle)).slice(0, 60)

    const combined = [...byName, ...byCountry, ...genre.slice(0, 120), ...byLanguage]
    const seen = new Set()
    const output = []
    for (const row of combined) {
      if (!row || seen.has(row.uuid)) continue
      seen.add(row.uuid)
      output.push(row)
      if (output.length >= 240) break
    }
    return output
  }

  // -------------------------------------------------------------------------
  // Radio Browser catalog (internet radio; community directory)
  // -------------------------------------------------------------------------
  const radioSearchCache = new Map()
  const RADIO_SEARCH_TTL_MS = 10 * 60 * 1000

  function radioMirrorOrder() {
    const rest = RADIO_MIRRORS.filter(base => base !== preferredRadioMirror)
    return preferredRadioMirror ? [preferredRadioMirror, ...rest] : rest.slice()
  }

  async function radioFetch(pathAndQuery) {
    let lastError = null
    for (const base of radioMirrorOrder()) {
      // Directory mirrors occasionally reset TLS connections mid-handshake.
      // Retry each mirror up to 3 times before moving to the next one.
      for (let attempt = 0; attempt < 3; attempt++) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 12000)
        try {
          const response = await fetchImpl(`${base}${pathAndQuery}`, {
            method: 'GET',
            headers: {
              'User-Agent': RADIO_UA,
              'Accept': 'application/json'
            },
            signal: controller.signal,
            redirect: 'follow'
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const declared = Number(response.headers.get('content-length') || 0)
          if (declared > MAX_RADIO_BYTES) throw new Error('response too large')
          const buffer = Buffer.from(await response.arrayBuffer())
          if (buffer.length === 0 || buffer.length > MAX_RADIO_BYTES) throw new Error('bad size')
          const parsed = JSON.parse(buffer.toString('utf8'))
          if (!Array.isArray(parsed)) throw new Error('invalid data')
          preferredRadioMirror = base
          return parsed
        } catch (error) {
          lastError = error
          if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1)))
        } finally {
          clearTimeout(timer)
        }
      }
    }
    throw new Error(`Radio Browser is unavailable${lastError ? ` (${lastError.message})` : ''}`)
  }

  function normalizeRadioRows(raw, names = {}) {
    if (!Array.isArray(raw)) return []
    const seen = new Set()
    const output = []
    for (const row of raw) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue
      const uuid = compactText(row.stationuuid, 64)
      if (!ID_REGEX.test(uuid) || seen.has(uuid)) continue
      let name = cleanText(row.name === undefined || row.name === null ? '' : String(row.name), 160)
      if (!name) name = 'Unknown station'
      // Upstream radio-fetch: an empty resolved address falls back to the
      // station's original stream URL; a non-http resolved value is invalid.
      const resolvedRaw = typeof row.url_resolved === 'string' ? row.url_resolved.trim() : ''
      let rawUrl = resolvedRaw ? cleanHttpUrl(resolvedRaw, 2048) : cleanHttpUrl(row.url, 2048)
      if (!rawUrl) continue
      const mirrors = []
      const originalUrl = cleanHttpUrl(row.url, 2048)
      if (originalUrl && originalUrl !== rawUrl) mirrors.push(originalUrl)
      const homepage = cleanHttpUrl(row.homepage, 2048)
      const favicon = cleanHttpUrl(row.favicon, 2048)
      const code = cleanText(row.countrycode || '', 2).toUpperCase()
      const countryCode = /^[A-Z]{2}$/.test(code) ? code : ''
      const countryName = (countryCode && names[countryCode] !== undefined)
        ? cleanText(names[countryCode], 100)
        : cleanText(row.country || '', 100)
      const latitudeRaw = Number(row.geo_lat)
      const longitudeRaw = Number(row.geo_long)
      let latitude = null
      let longitude = null
      if (Number.isFinite(latitudeRaw) && Number.isFinite(longitudeRaw) &&
          latitudeRaw >= -90 && latitudeRaw <= 90 && longitudeRaw >= -180 && longitudeRaw <= 180 &&
          !(Math.abs(latitudeRaw) < 0.0001 && Math.abs(longitudeRaw) < 0.0001)) {
        latitude = Math.round(latitudeRaw * 1e6) / 1e6
        longitude = Math.round(longitudeRaw * 1e6) / 1e6
      }
      const tags = cleanText(row.tags || '', 400).split(',')
        .map(part => part.trim()).filter(Boolean).slice(0, 12).join(', ')
      const language = cleanText(row.language || '', 120).replace(/\s*,\s*/g, ', ')
      const codec = cleanText(row.codec || 'Radio', 32) || 'Radio'
      const bitrateRaw = Number(row.bitrate)
      const votesRaw = Number(row.votes)
      const clicksRaw = Number(row.clickcount)
      seen.add(uuid)
      output.push({
        uuid,
        name,
        url: rawUrl,
        mirrors,
        homepage,
        favicon,
        country: countryName,
        countryCode,
        state: cleanText(row.state || '', 100),
        language,
        tags,
        codec,
        bitrate: Number.isFinite(bitrateRaw) && bitrateRaw > 0 ? Math.round(bitrateRaw) : 0,
        votes: Number.isFinite(votesRaw) && votesRaw > 0 ? Math.round(votesRaw) : 0,
        clicks: Number.isFinite(clicksRaw) && clicksRaw > 0 ? Math.round(clicksRaw) : 0,
        latitude,
        longitude,
        kind: 'radio'
      })
    }
    return output
  }

  async function cachedRadioFetch(file, apiPath, names, limit) {
    const cached = validArrayFile(file, MAX_RADIO_BYTES)
    if (cached && freshRadioSync(cached.mtimeMs)) return cached.rows
    try {
      const raw = await radioFetch(apiPath)
      const rows = normalizeRadioRows(raw, names).slice(0, limit)
      if (rows.length > 0) {
        if (writeEnabled) await writeFileAtomic(file, JSON.stringify(rows))
        return rows
      }
    } catch (error) {
      if (cached) return cached.rows
      throw error
    }
    return cached ? cached.rows : []
  }

  async function radioWorldStations() {
    const names = countryNamesCache || await readCountryNames()
    return cachedRadioFetch(
      path.join(RADIO_DIR, 'world.json'),
      radioApi.WORLD_PATH,
      names,
      500
    )
  }

  async function radioCountryStations(code) {
    const upper = String(code || '').toUpperCase()
    if (!/^[A-Z]{2}$/.test(upper)) throw new Error('Country code must contain two letters')
    const names = countryNamesCache || await readCountryNames()
    const rows = await cachedRadioFetch(
      path.join(RADIO_COUNTRY_DIR, `${upper}.json`),
      radioApi.countryStationsPath(upper),
      names,
      500
    )
    return rows.filter(row => row.countryCode === upper)
  }

  function localRadioSearch(rows, query, limit = 120) {
    const needle = fold(query)
    if (!needle) return []
    return rows.filter(row => {
      const haystack = fold([
        row.name, row.country, row.countryCode, row.state, row.language, row.tags
      ].join(' '))
      return haystack.includes(needle)
    }).slice(0, limit)
  }

  async function searchRadioStations(query) {
    const trimmed = String(query || '').trim()
    if (trimmed === '') throw new Error('Search text is empty')
    if (trimmed.length > 128) throw new Error('Search text is too long')
    const countryCode = resolveCountryCode(trimmed)
    if (countryCode) return (await radioCountryStations(countryCode)).slice(0, 240)

    const key = fold(trimmed)
    const cached = radioSearchCache.get(key)
    if (cached && cached.expires > Date.now()) return cached.rows

    const names = countryNamesCache || await readCountryNames()
    const paths = radioApi.searchPaths(trimmed)
    const [nameRaw, tagRaw] = await Promise.all([
      radioFetch(paths.name).catch(() => null),
      radioFetch(paths.tag).catch(() => null)
    ])
    let rows = []
    if (nameRaw || tagRaw) {
      const merged = [...normalizeRadioRows(nameRaw || [], names), ...normalizeRadioRows(tagRaw || [], names)]
      const seen = new Set()
      for (const row of merged) {
        if (seen.has(row.uuid)) continue
        seen.add(row.uuid)
        rows.push(row)
        if (rows.length >= 240) break
      }
    } else {
      // Radio Browser unreachable: fall back to the cached world catalog.
      const world = await radioWorldStations().catch(() => [])
      rows = localRadioSearch(world, trimmed, 120)
      if (rows.length === 0) throw new Error('Radio Browser is unavailable')
    }
    if (rows.length > 0) {
      if (radioSearchCache.size >= 40) {
        const oldest = radioSearchCache.keys().next().value
        radioSearchCache.delete(oldest)
      }
      radioSearchCache.set(key, { expires: Date.now() + RADIO_SEARCH_TTL_MS, rows })
    }
    return rows
  }

  async function radioRandomStations(excluded) {
    let rows = []
    try {
      const raw = await radioFetch(radioApi.RANDOM_PATH)
      const names = countryNamesCache || await readCountryNames()
      rows = normalizeRadioRows(raw, names)
    } catch (error) {
      rows = []
    }
    let available = rows.filter(row => !excluded.has(row.uuid))
    if (available.length === 0) {
      const world = await radioWorldStations().catch(() => [])
      available = world.filter(row => !excluded.has(row.uuid))
      if (available.length === 0) available = world
    }
    return shuffle(available).slice(0, 60)
  }

  function parseIdList(value, label) {
    const text = String(value || '')
    if (text === '') return []
    if (!/^[A-Za-z0-9_-]{8,64}(,[A-Za-z0-9_-]{8,64})*$/.test(text)) throw new Error(`Invalid ${label}`)
    if (text.length > 4096) throw new Error(`Too many ${label}`)
    return text.split(',')
  }

  async function apiAction(action, payload) {
    const input = payload && typeof payload === 'object' ? payload : {}
    switch (action) {
      case 'world': {
        const stations = await worldChannels()
        if (stations.length === 0) throw new Error('Famelack returned no channels')
        return { stations }
      }
      case 'world-more': {
        const catalog = await ensureCatalog()
        return { stations: shuffle(catalog).slice(0, 500) }
      }
      case 'country': {
        const code = String(input.code || '')
        if (!/^[A-Za-z]{2}$/.test(code)) throw new Error('Country code must contain two letters')
        const upper = code.toUpperCase()
        return { code: upper, stations: await countryChannels(upper) }
      }
      case 'search':
        return { stations: await searchChannels(input.query) }
      case 'random': {
        const excluded = new Set(parseIdList(input.exclusions, 'excluded channel ids'))
        const catalog = await ensureCatalog()
        const available = catalog.filter(row => !excluded.has(row.uuid))
        return { stations: shuffle(available.length > 0 ? available : catalog).slice(0, 60) }
      }
      case 'resolve': {
        const ids = parseIdList(input.uuids, 'channel ids')
        const wanted = new Set(ids)
        const catalog = await ensureCatalog()
        return { stations: catalog.filter(row => wanted.has(row.uuid)) }
      }
      case 'radio-world': {
        const stations = await radioWorldStations()
        if (stations.length === 0) throw new Error('Radio Browser returned no stations')
        return { stations }
      }
      case 'radio-more': {
        const stations = await radioWorldStations()
        return { stations: shuffle(stations).slice(0, 120) }
      }
      case 'radio-country': {
        const code = String(input.code || '')
        if (!/^[A-Za-z]{2}$/.test(code)) throw new Error('Country code must contain two letters')
        const upper = code.toUpperCase()
        return { code: upper, stations: await radioCountryStations(upper) }
      }
      case 'radio-search':
        return { stations: await searchRadioStations(input.query) }
      case 'radio-random': {
        const excluded = new Set(parseIdList(input.exclusions, 'excluded channel ids'))
        return { stations: await radioRandomStations(excluded) }
      }
      case 'favicon':
        return { dataUrl: '' }
      default:
        throw new Error(`Unknown action: ${action}`)
    }
  }

  // -------------------------------------------------------------------------
  // HLS relay (/stream?url=...) — public destinations only
  // -------------------------------------------------------------------------
  function isFakeIpAddress(address) {
    const ip = String(address || '').split('%')[0]
    if (net.isIP(ip) !== 4) return false
    const [a, b] = ip.split('.').map(Number)
    return a === 198 && (b === 18 || b === 19)
  }

  async function resolvePublicHost(hostname) {
    if (!hostname) throw new Error('Missing host')
    const isLiteral = net.isIP(hostname) !== 0
    let rows
    try {
      rows = await dns.lookup(hostname, { all: true, verbatim: true })
    } catch (error) {
      throw new Error('Host could not be resolved')
    }
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('Host could not be resolved')
    const addresses = []
    for (const row of rows) {
      const address = String((row && row.address) || '').split('%')[0]
      if (!address) throw new Error('Host could not be resolved')
      const family = net.isIP(address)
      if (!family) throw new Error('Host could not be resolved')
      if (!isPublicAddress(address)) {
        if (!isLiteral && allowDnsFakeIp && isFakeIpAddress(address)) {
          addresses.push({ address, family })
          continue
        }
        throw new Error('Destination is not public')
      }
      addresses.push({ address, family })
    }
    return addresses
  }

  async function parseStreamTarget(rawUrl) {
    if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 2048 ||
        /[\s\u0000-\u001f\u007f\\]/.test(rawUrl)) {
      throw new Error('Invalid stream url')
    }
    let parsed
    try { parsed = new URL(rawUrl) } catch (error) { throw new Error('Invalid stream url') }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Invalid stream protocol')
    if (parsed.username || parsed.password) throw new Error('Invalid stream url')
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
        host.endsWith('.internal') || host.endsWith('.home.arpa')) {
      throw new Error('Destination is not public')
    }
    const addresses = await resolvePublicHost(host)
    return { url: parsed, host, addresses }
  }

  async function fetchPublic(urlString, headers, redirectsLeft) {
    const target = await parseStreamTarget(urlString)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20000)
    let response
    try {
      response = await streamHostLimiter.run(target.url.host, async () => {
        if (streamFetchImpl) {
          return streamFetchImpl(target.url.href, {
            method: 'GET',
            headers,
            redirect: 'manual',
            signal: controller.signal
          })
        }
        return pinnedRequest(target.url, {
          addresses: target.addresses,
          method: 'GET',
          headers,
          signal: controller.signal
        })
      })
    } finally {
      clearTimeout(timer)
    }
    const status = Number(response.status) || 0
    if (status === 429 || status === 503) {
      streamHostLimiter.noteCooldown(target.url.host, parseRetryAfterMs(response.headers, 0))
    }
    if ([301, 302, 303, 307, 308].includes(status)) {
      const location = response.headers.get('location')
      if (!location || redirectsLeft <= 0) throw new Error('Too many redirects')
      const nextUrl = new URL(location, target.url).href
      try { await response.body?.cancel() } catch (error) { /* ignore */ }
      return fetchPublic(nextUrl, headers, redirectsLeft - 1)
    }
    response.finalUrl = target.url.href
    return response
  }

  async function handleStream(req, res, url) {
    const sendStreamText = (status, text, contentType) => sendText(res, status, text, contentType, corsOrigin)
    const corsHeaders = corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {}
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendStreamText(405, 'Method not allowed')
      return
    }
    const raw = url.searchParams.get('url') || ''
    let upstream
    try {
      const headers = {
        'User-Agent': BROWSER_UA,
        'Accept': '*/*'
      }
      if (req.headers.range) headers['Range'] = req.headers.range
      upstream = await fetchPublic(raw, headers, 5)
    } catch (error) {
      const message = error && error.message === 'Destination is not public'
        ? 'Forbidden' : 'Bad gateway'
      sendStreamText(message === 'Forbidden' ? 403 : 502, message)
      return
    }

    const contentType = String(upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    let rawPath = ''
    let finalPath = ''
    try { rawPath = new URL(raw).pathname } catch (error) { rawPath = '' }
    try { finalPath = new URL(upstream.finalUrl || raw).pathname } catch (error) { finalPath = '' }
    const looksPlaylist = /mpegurl|m3u8|scpls|pls\+xml|x-pls|playlist/i.test(contentType) ||
      /\.(?:m3u8?|pls)$/i.test(rawPath) || /\.(?:m3u8?|pls)$/i.test(finalPath)
    try {
      if (looksPlaylist) {
        const buffer = await readStreamTextBounded(upstream, MAX_STREAM_PLAYLIST_BYTES)
        const text = buffer.toString('utf8')
        if (isHlsPlaylistText(text)) {
          if (!text.includes('#EXTM3U')) throw new Error('invalid playlist')
          const rewritten = rewritePlaylist(text, upstream.finalUrl)
          sendStreamText(200, rewritten, 'application/vnd.apple.mpegurl; charset=utf-8')
          return
        }
        const firstUrl = extractFirstPlaylistUrl(text, upstream.finalUrl)
        if (firstUrl) {
          res.writeHead(302, {
            'Location': `/stream?url=${encodeURIComponent(firstUrl)}`,
            'Cache-Control': 'no-store',
            ...corsHeaders,
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer'
          })
          res.end()
          return
        }
        if (/^(?:audio|video)\//i.test(contentType)) {
          res.writeHead(200, {
            'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
            'Content-Length': buffer.length,
            'Cache-Control': 'no-store',
            ...corsHeaders,
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer'
          })
          if (req.method !== 'HEAD') res.end(buffer)
          else res.end()
          return
        }
        sendStreamText(502, 'Empty playlist')
        return
      }

      const outHeaders = {
        'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
        'Cache-Control': 'no-store',
        ...corsHeaders,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      }
      for (const name of ['content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) {
        const value = upstream.headers.get(name)
        if (value) outHeaders[name] = value
      }
      res.writeHead(upstream.status, outHeaders)
      if (req.method === 'HEAD' || !upstream.body) { res.end(); return }
      const nodeStream = Readable.fromWeb(upstream.body)
      const abort = () => { try { nodeStream.destroy() } catch (error) { /* ignore */ } }
      res.on('close', abort)
      nodeStream.on('error', () => { try { res.destroy() } catch (error) { /* ignore */ } })
      nodeStream.pipe(res)
    } catch (error) {
      if (!res.headersSent) sendStreamText(502, 'Bad gateway')
      else try { res.destroy() } catch (e) { /* ignore */ }
    }
  }

  return {
    VERSION,
    SOURCES,
    apiAction,
    handleStream,
    handleArtwork: (req, res, url) => artworkProxy.handleArtwork(req, res, url),
    ensureCatalog,
    warmRadioWorld: () => radioWorldStations().catch(() => []),
    getPreferredSource: () => preferredSource,
    getPreferredRadioMirror: () => preferredRadioMirror
  }
}

module.exports = {
  createCore,
  VERSION,
  DEFAULT_SOURCES,
  DEFAULT_RADIO_MIRRORS,
  isHlsPlaylistText,
  extractFirstPlaylistUrl
}