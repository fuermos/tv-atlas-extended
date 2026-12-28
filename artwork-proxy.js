'use strict'

// Main-process artwork proxy + disk cache for channel / radio logos.
//
// Security model follows upstream TV Atlas `tv-favicon`:
//  - only http(s) artwork URLs, no embedded credentials or ambiguous host text
//  - every hop (including manual redirects, at most 3) must resolve to public IPs
//  - DNS answers are pinned for the actual TCP connection
//  - 8 s overall deadline, 1 MiB body cap, 1024 px dimension cap
//  - only bounded PNG / JPEG / GIF / WebP rasters are accepted; SVG is rejected

const crypto = require('crypto')
const dns = require('dns')
const fs = require('fs')
const fsp = fs.promises
const http = require('http')
const https = require('https')
const net = require('net')
const path = require('path')

const MAX_URL_LENGTH = 2048
const MAX_BYTES = 1048576
const MAX_DIMENSION = 1024
const MAX_REDIRECTS = 3
const DEFAULT_TIMEOUT_MS = 8000
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000
const DEFAULT_MAX_CACHE_BYTES = 64 * 1024 * 1024
const DEFAULT_MAX_CACHE_ENTRIES = 500
const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 TVAtlas/1.10'

class ArtworkError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'ArtworkError'
    this.status = status || 502
  }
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

function isFakeIpAddress(address) {
  const match = /^198\.(18|19)\.(\d+)\.(\d+)$/.exec(String(address || ''))
  return Boolean(match)
}

// Synchronous URL syntax checks. Returns { url, href, host, literal, ip }.
function validateArtworkUrlSyntax(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > MAX_URL_LENGTH) {
    throw new ArtworkError('Invalid artwork url', 400)
  }
  if (/[\s\u0000-\u001f\u007f\\]/.test(rawUrl)) throw new ArtworkError('Invalid artwork url', 400)
  const authority = rawUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0]
  // Percent-escapes or backslashes in the authority can hide a different host
  // from URL parsers; reject them before WHATWG normalization runs.
  if (!authority || authority.includes('%') || authority.includes('\\')) {
    throw new ArtworkError('Invalid artwork host', 400)
  }
  let parsed
  try { parsed = new URL(rawUrl) } catch (error) { throw new ArtworkError('Invalid artwork url', 400) }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new ArtworkError('Invalid artwork protocol', 400)
  if (parsed.username || parsed.password) throw new ArtworkError('Invalid artwork url', 400)
  if (!parsed.hostname) throw new ArtworkError('Invalid artwork url', 400)
  parsed.hash = ''
  const host = parsed.hostname
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
  const ipVersion = net.isIP(bare)
  if (ipVersion) {
    return { url: parsed, href: parsed.href, host: bare, literal: true, ip: bare }
  }
  if (host.length > 253 || host.endsWith('.')) throw new ArtworkError('Invalid artwork host', 400)
  const labels = host.toLowerCase().split('.')
  if (labels.length < 2) throw new ArtworkError('Invalid artwork host', 400)
  for (const label of labels) {
    if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) {
      throw new ArtworkError('Invalid artwork host', 400)
    }
  }
  return { url: parsed, href: parsed.href, host: host.toLowerCase(), literal: false, ip: '' }
}

// Validate a raster image and return { mime, ext, width, height } or null.
function inspectArtwork(data) {
  if (!Buffer.isBuffer(data) || data.length < 12 || data.length > MAX_BYTES) return null
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return inspectPng(data)
  }
  if (data[0] === 0xff && data[1] === 0xd8) return inspectJpeg(data)
  if (data.toString('ascii', 0, 6) === 'GIF87a' || data.toString('ascii', 0, 6) === 'GIF89a') return inspectGif(data)
  if (data.length >= 16 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    return inspectWebp(data)
  }
  return null
}

function inspectPng(data) {
  let offset = 8
  let header = null
  let pixels = false
  while (offset + 12 <= data.length) {
    const length = data.readUInt32BE(offset)
    if (length > data.length) return null
    const kind = data.toString('latin1', offset + 4, offset + 8)
    const end = offset + 12 + length
    if (end > data.length) return null
    if (!header) {
      if (kind !== 'IHDR' || length !== 13 || offset !== 8) return null
      const width = data.readUInt32BE(offset + 8)
      const height = data.readUInt32BE(offset + 12)
      const depth = data[offset + 16]
      const color = data[offset + 17]
      const compression = data[offset + 18]
      const filter = data[offset + 19]
      const interlace = data[offset + 20]
      const allowedDepths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
      if (!(width > 0 && width <= MAX_DIMENSION && height > 0 && height <= MAX_DIMENSION)) return null
      if (!allowedDepths[color] || !allowedDepths[color].includes(depth)) return null
      if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) return null
      header = { width, height }
    } else if (kind === 'IDAT') {
      pixels = true
    } else if (kind === 'acTL') {
      return null // reject animated PNG
    } else if (kind === 'IEND') {
      if (length !== 0 || end !== data.length || !pixels) return null
      return { mime: 'image/png', ext: 'png', width: header.width, height: header.height }
    }
    offset = end
  }
  return null
}

function inspectJpeg(data) {
  let offset = 2
  let frame = null
  let scans = 0
  while (offset < data.length) {
    if (data[offset] !== 0xff) return null
    while (offset < data.length && data[offset] === 0xff) offset++
    if (offset >= data.length) return null
    const marker = data[offset++]
    if (marker === 0xd9) {
      if (!frame || scans === 0 || offset !== data.length) return null
      return { mime: 'image/jpeg', ext: 'jpg', width: frame.width, height: frame.height }
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > data.length) return null
    const segmentLength = data.readUInt16BE(offset)
    if (segmentLength < 2 || offset + segmentLength > data.length) return null
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (frame || segmentLength < 8) return null
      const depth = data[offset + 2]
      const height = data.readUInt16BE(offset + 3)
      const width = data.readUInt16BE(offset + 5)
      const components = data[offset + 7]
      if (depth !== 8 || ![1, 3, 4].includes(components) || segmentLength !== 8 + 3 * components) return null
      if (!(width > 0 && width <= MAX_DIMENSION && height > 0 && height <= MAX_DIMENSION)) return null
      frame = { width, height }
    } else if (marker === 0xda) {
      if (!frame || ++scans > 64) return null
      offset += segmentLength
      // Skip entropy-coded scan data up to the next real marker.
      while (offset + 1 < data.length) {
        if (data[offset] !== 0xff) { offset++; continue }
        const next = data[offset + 1]
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { offset += 2; continue }
        if (next === 0xff) { offset++; continue }
        break
      }
      continue
    }
    offset += segmentLength
  }
  return null
}

function inspectGif(data) {
  if (data.length < 14) return null
  const width = data.readUInt16LE(6)
  const height = data.readUInt16LE(8)
  if (!(width > 0 && width <= MAX_DIMENSION && height > 0 && height <= MAX_DIMENSION)) return null
  return { mime: 'image/gif', ext: 'gif', width, height }
}

function inspectWebp(data) {
  let offset = 12
  let dims = null
  let animated = false
  while (offset + 8 <= data.length) {
    const fourcc = data.toString('ascii', offset, offset + 4)
    const size = data.readUInt32LE(offset + 4)
    const start = offset + 8
    const end = start + size
    if (end > data.length) return null
    if (fourcc === 'ANIM') animated = true
    else if (!dims && fourcc === 'VP8X' && size >= 10) {
      const width = 1 + data.readUIntLE(start + 4, 3)
      const height = 1 + data.readUIntLE(start + 7, 3)
      dims = { width, height }
    } else if (!dims && fourcc === 'VP8 ' && size >= 10) {
      if (!(data[start + 3] === 0x9d && data[start + 4] === 0x01 && data[start + 5] === 0x2a)) return null
      const width = data.readUInt16LE(start + 6) & 0x3fff
      const height = data.readUInt16LE(start + 8) & 0x3fff
      dims = { width, height }
    } else if (!dims && fourcc === 'VP8L' && size >= 5) {
      if (data[start] !== 0x2f) return null
      const bits = data.readUInt32LE(start + 1)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >>> 14) & 0x3fff) + 1
      dims = { width, height }
    }
    offset = end + (size % 2)
  }
  if (!dims || animated) return null
  if (!(dims.width > 0 && dims.width <= MAX_DIMENSION && dims.height > 0 && dims.height <= MAX_DIMENSION)) return null
  return { mime: 'image/webp', ext: 'webp', width: dims.width, height: dims.height }
}

function isAllowedContentType(value) {
  const type = String(value || '').split(';')[0].trim().toLowerCase()
  return ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'application/octet-stream'].includes(type)
}

function createArtworkProxy(options = {}) {
  const cacheDir = options.cacheDir || ''
  const allowDnsFakeIp = options.allowDnsFakeIp === true
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS
  const ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : DEFAULT_TTL_MS
  const maxCacheBytes = Number(options.maxCacheBytes) > 0 ? Number(options.maxCacheBytes) : DEFAULT_MAX_CACHE_BYTES
  const maxCacheEntries = Number(options.maxCacheEntries) > 0 ? Math.floor(Number(options.maxCacheEntries)) : DEFAULT_MAX_CACHE_ENTRIES
  const userAgent = options.userAgent || DEFAULT_USER_AGENT
  const lookupImpl = typeof options.lookupImpl === 'function' ? options.lookupImpl : dns.promises.lookup.bind(dns.promises)
  const inFlight = new Map()

  async function resolveTarget(syntax) {
    let addresses
    if (syntax.literal) {
      addresses = [{ address: syntax.ip, family: net.isIP(syntax.ip) }]
    } else {
      let rows
      try {
        rows = await lookupImpl(syntax.host, { all: true, verbatim: true })
      } catch (error) {
        throw new ArtworkError('Host could not be resolved', 502)
      }
      if (!Array.isArray(rows)) rows = rows ? [rows] : []
      addresses = rows
        .map(row => ({ address: row && row.address, family: row && (row.family || net.isIP(row.address)) }))
        .filter(row => row.address && row.family)
      if (addresses.length === 0) throw new ArtworkError('Host could not be resolved', 502)
    }
    for (const row of addresses) {
      if (isPublicAddress(row.address)) continue
      if (!syntax.literal && allowDnsFakeIp && isFakeIpAddress(row.address)) continue
      throw new ArtworkError('Destination is not public', 403)
    }
    return { syntax, addresses }
  }

  function requestOnce(target, deadline) {
    return new Promise((resolve, reject) => {
      const remaining = deadline - Date.now()
      if (remaining <= 0) { reject(new ArtworkError('Artwork request timed out', 502)); return }
      const lib = target.syntax.url.protocol === 'https:' ? https : http
      let settled = false
      let timer = null
      const fail = error => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        try { req.destroy() } catch (err) { /* ignore */ }
        reject(error instanceof ArtworkError ? error : new ArtworkError('Artwork request failed', 502))
      }
      const req = lib.request(target.syntax.url, {
        method: 'GET',
        agent: false,
        headers: {
          'User-Agent': userAgent,
          'Accept': 'image/png,image/jpeg,image/webp,image/gif,image/*;q=0.8',
          'Accept-Encoding': 'identity'
        },
        lookup: (hostname, lookupOptions, callback) => {
          if (lookupOptions && lookupOptions.all) {
            callback(null, target.addresses.map(row => ({ address: row.address, family: row.family })))
          } else {
            callback(null, target.addresses[0].address, target.addresses[0].family)
          }
        }
      }, response => {
        const status = response.statusCode || 0
        if ([301, 302, 303, 307, 308].includes(status)) {
          settled = true
          if (timer) clearTimeout(timer)
          const location = response.headers.location
          response.resume()
          if (!location) { reject(new ArtworkError('Redirect without location', 502)); return }
          resolve({ redirect: String(location).slice(0, MAX_URL_LENGTH) })
          return
        }
        if (status !== 200) {
          response.resume()
          fail(new ArtworkError(`Artwork HTTP ${status}`, 502))
          return
        }
        if (!isAllowedContentType(response.headers['content-type'])) {
          response.resume()
          fail(new ArtworkError('Artwork is not an image', 502))
          return
        }
        const declared = Number(response.headers['content-length'] || 0)
        if (declared > MAX_BYTES) {
          response.resume()
          fail(new ArtworkError('Artwork exceeds the size limit', 502))
          return
        }
        const chunks = []
        let total = 0
        response.on('data', chunk => {
          total += chunk.length
          if (total > MAX_BYTES) {
            response.destroy()
            fail(new ArtworkError('Artwork exceeds the size limit', 502))
            return
          }
          chunks.push(chunk)
        })
        response.on('end', () => {
          if (settled) return
          settled = true
          if (timer) clearTimeout(timer)
          resolve({ buffer: Buffer.concat(chunks, total) })
        })
        response.on('error', () => fail(new ArtworkError('Artwork download failed', 502)))
        response.on('aborted', () => fail(new ArtworkError('Artwork download aborted', 502)))
      })
      req.on('error', error => fail(error))
      req.setTimeout(Math.max(1, remaining), () => req.destroy(new ArtworkError('Artwork request timed out', 502)))
      timer = setTimeout(() => req.destroy(new ArtworkError('Artwork request timed out', 502)), Math.max(1, remaining))
      req.end()
    })
  }

  async function downloadArtwork(rawUrl) {
    const deadline = Date.now() + timeoutMs
    let currentRaw = rawUrl
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let syntax
      try { syntax = validateArtworkUrlSyntax(currentRaw) } catch (error) {
        throw error instanceof ArtworkError ? error : new ArtworkError('Invalid artwork url', 400)
      }
      const target = await resolveTarget(syntax)
      const result = await requestOnce(target, deadline)
      if (result.buffer) return result.buffer
      if (hop === MAX_REDIRECTS) throw new ArtworkError('Too many artwork redirects', 502)
      try {
        currentRaw = new URL(result.redirect, syntax.url).href
      } catch (error) {
        throw new ArtworkError('Invalid artwork redirect', 502)
      }
    }
    throw new ArtworkError('Too many artwork redirects', 502)
  }

  function cachePathFor(href) {
    if (!cacheDir) return ''
    const digest = crypto.createHash('sha256').update(href).digest('hex')
    return path.join(cacheDir, digest + '.img')
  }

  async function readCached(file) {
    if (!file) return null
    try {
      const stat = await fsp.stat(file)
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_BYTES) return null
      const buffer = await fsp.readFile(file)
      const info = inspectArtwork(buffer)
      if (!info) return null
      return { buffer, info, mtimeMs: stat.mtimeMs }
    } catch (error) {
      return null
    }
  }

  async function writeCache(file, buffer) {
    if (!file || !cacheDir) return
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`
    try {
      await fsp.mkdir(cacheDir, { recursive: true })
      await fsp.writeFile(temp, buffer)
      await fsp.rename(temp, file)
    } catch (error) {
      try { await fsp.unlink(temp) } catch (err) { /* ignore */ }
      return
    }
    await pruneCache()
  }

  async function cacheStats() {
    if (!cacheDir) return { entries: 0, bytes: 0, maxEntries: maxCacheEntries, maxBytes: maxCacheBytes }
    let names
    try { names = await fsp.readdir(cacheDir) } catch (error) { return { entries: 0, bytes: 0, maxEntries: maxCacheEntries, maxBytes: maxCacheBytes } }
    let entries = 0
    let bytes = 0
    for (const name of names) {
      if (!/^[0-9a-f]{64}\.img$/.test(name)) continue
      try {
        const stat = await fsp.stat(path.join(cacheDir, name))
        if (!stat.isFile()) continue
        entries += 1
        bytes += stat.size
      } catch (error) { /* skip disappearing cache file */ }
    }
    return { entries, bytes, maxEntries: maxCacheEntries, maxBytes: maxCacheBytes }
  }

  async function pruneCache() {
    if (!cacheDir) return
    let names
    try { names = await fsp.readdir(cacheDir) } catch (error) { return }
    const files = []
    let totalBytes = 0
    for (const name of names) {
      if (!/^[0-9a-f]{64}\.img$/.test(name)) continue
      const full = path.join(cacheDir, name)
      try {
        const stat = await fsp.stat(full)
        if (!stat.isFile()) continue
        files.push({ full, mtimeMs: stat.mtimeMs, size: stat.size })
        totalBytes += stat.size
      } catch (error) { /* skip disappearing cache file */ }
    }
    if (files.length <= maxCacheEntries && totalBytes <= maxCacheBytes) return
    files.sort((a, b) => a.mtimeMs - b.mtimeMs)
    let entries = files.length
    for (const item of files) {
      if (entries <= maxCacheEntries && totalBytes <= maxCacheBytes) break
      try {
        await fsp.unlink(item.full)
        entries -= 1
        totalBytes -= item.size
      } catch (error) { /* another request may have replaced it */ }
    }
  }

  async function getArtwork(rawUrl) {
    const syntax = validateArtworkUrlSyntax(rawUrl)
    const file = cachePathFor(syntax.href)
    const cached = await readCached(file)
    if (cached && Date.now() - cached.mtimeMs < ttlMs) {
      return { buffer: cached.buffer, info: cached.info, source: 'cache' }
    }
    const pending = inFlight.get(syntax.href)
    if (pending) return pending
    const task = (async () => {
      try {
        const buffer = await downloadArtwork(syntax.href)
        const info = inspectArtwork(buffer)
        if (!info) throw new ArtworkError('Artwork must be a bounded PNG, JPEG, GIF or WebP', 502)
        await writeCache(file, buffer)
        return { buffer, info, source: 'network' }
      } catch (error) {
        if (cached) return { buffer: cached.buffer, info: cached.info, source: 'stale' }
        throw error instanceof ArtworkError ? error : new ArtworkError('Artwork request failed', 502)
      }
    })().finally(() => { inFlight.delete(syntax.href) })
    inFlight.set(syntax.href, task)
    return task
  }

  async function handleArtwork(req, res, url) {
    const send = (status, text) => {
      if (res.headersSent) { try { res.end() } catch (error) { /* ignore */ } return }
      res.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      })
      res.end(text)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(405, 'Method not allowed'); return }
    const raw = url.searchParams.get('url') || ''
    let result
    try {
      result = await getArtwork(raw)
    } catch (error) {
      const status = error instanceof ArtworkError ? error.status : 502
      send(status, status === 403 ? 'Forbidden' : (status === 400 ? 'Bad request' : 'Bad gateway'))
      return
    }
    res.writeHead(200, {
      'Content-Type': result.info.mime,
      'Content-Length': result.buffer.length,
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'cross-origin'
    })
    if (req.method === 'HEAD') res.end()
    else res.end(result.buffer)
  }

  return { handleArtwork, getArtwork, resolveTarget, cacheStats, pruneCache }
}

module.exports = {
  createArtworkProxy,
  ArtworkError,
  validateArtworkUrlSyntax,
  inspectArtwork,
  isPublicAddress,
  MAX_BYTES,
  MAX_DIMENSION,
  DEFAULT_MAX_CACHE_BYTES,
  DEFAULT_MAX_CACHE_ENTRIES
}