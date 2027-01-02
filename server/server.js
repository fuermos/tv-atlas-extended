'use strict'

/*
 * TV Atlas — web server (Windows port / Docker edition).
 *
 * Serves the renderer from ../renderer, exposes the channel actions on
 * POST /api and the same-origin HLS relay on GET /stream. All Famelack data
 * access, caching and relay logic lives in ./core.js so the Electron desktop
 * build shares exactly the same behaviour.
 *
 * Security defaults (1.16.0):
 *  - bind to loopback only unless HOST is explicitly set (Docker sets
 *    HOST=0.0.0.0 internally while Compose publishes 127.0.0.1 by default)
 *  - optional HTTP Basic / Bearer auth via TV_ATLAS_TOKEN (TV_ATLAS_AUTH_USER
 *    defaults to "tv-atlas")
 *  - no wildcard CORS unless TV_ATLAS_CORS_ORIGIN explicitly opts in
 *  - /api/health stays public and minimal for Docker health checks
 */

const crypto = require('crypto')
const http = require('http')
const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const { createCore, VERSION } = require('./core')

const DEFAULT_PORT = 7094
const DEFAULT_HOST = '127.0.0.1'
const ROOT = path.join(__dirname, '..')
const RENDERER_DIR = path.join(ROOT, 'renderer')
const MAX_REQUEST_BYTES = 64 * 1024

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2'
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object || {}, key)
}

function parseCorsOrigin(value) {
  if (value === undefined || value === null) return null
  const raw = String(value).trim()
  if (!raw) return null
  if (raw === '*') return '*'
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.origin
  } catch (error) {
    return null
  }
}

function resolveServerConfig(options = {}) {
  const env = options.env || process.env
  const portRaw = options.port !== undefined ? options.port : (env.PORT || DEFAULT_PORT)
  const port = Number(portRaw)
  const host = String(options.host !== undefined ? options.host : (env.HOST || DEFAULT_HOST)).trim() || DEFAULT_HOST
  const tokenRaw = hasOwn(options, 'token') ? options.token : env.TV_ATLAS_TOKEN
  const token = String(tokenRaw || '').trim()
  const userRaw = hasOwn(options, 'authUser') ? options.authUser : env.TV_ATLAS_AUTH_USER
  const authUser = String(userRaw || '').trim().slice(0, 160) || 'tv-atlas'
  const corsOrigin = hasOwn(options, 'corsOrigin')
    ? parseCorsOrigin(options.corsOrigin)
    : parseCorsOrigin(env.TV_ATLAS_CORS_ORIGIN)
  const dataDir = options.dataDir || env.DATA_DIR || path.join(ROOT, 'data')
  const rendererDir = options.rendererDir || RENDERER_DIR
  return {
    port: Number.isFinite(port) && port >= 0 && port < 65536 ? port : DEFAULT_PORT,
    host,
    token,
    authUser,
    corsOrigin,
    dataDir,
    rendererDir
  }
}

function isLoopbackHost(host) {
  const value = String(host || '').trim().toLowerCase()
  return value === '127.0.0.1' || value === '::1' || value === 'localhost'
}

function timingSafeEqualString(left, right) {
  const a = crypto.createHash('sha256').update(String(left), 'utf8').digest()
  const b = crypto.createHash('sha256').update(String(right), 'utf8').digest()
  return crypto.timingSafeEqual(a, b)
}

function parseBasicAuth(header) {
  const value = String(header || '')
  if (!/^Basic\s+/i.test(value)) return null
  try {
    const decoded = Buffer.from(value.replace(/^Basic\s+/i, '').trim(), 'base64').toString('utf8')
    const separator = decoded.indexOf(':')
    if (separator < 0) return null
    return { user: decoded.slice(0, separator), pass: decoded.slice(separator + 1) }
  } catch (error) {
    return null
  }
}

function isAuthorizedRequest(req, config) {
  if (!config || !config.token) return true
  const header = String((req && req.headers && req.headers.authorization) || '').trim()
  if (!header) return false
  if (/^Bearer\s+/i.test(header)) {
    return timingSafeEqualString(header.replace(/^Bearer\s+/i, '').trim(), config.token)
  }
  const basic = parseBasicAuth(header)
  if (!basic) return false
  return timingSafeEqualString(basic.user, config.authUser) &&
    timingSafeEqualString(basic.pass, config.token)
}

function corsAllowed(config, origin) {
  if (!config || !config.corsOrigin) return false
  if (config.corsOrigin === '*') return true
  return String(origin || '') === config.corsOrigin
}

function createTvAtlasServer(options = {}) {
  const config = resolveServerConfig(options)
  const core = createCore({
    dataDir: config.dataDir,
    rendererDir: config.rendererDir,
    corsOrigin: config.corsOrigin || null
  })

  function applyBaseHeaders(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    if (config.corsOrigin) {
      if (config.corsOrigin === '*') {
        res.setHeader('Access-Control-Allow-Origin', '*')
      } else {
        res.setHeader('Vary', 'Origin')
        if (String(req.headers.origin || '') === config.corsOrigin) {
          res.setHeader('Access-Control-Allow-Origin', config.corsOrigin)
        }
      }
    }
  }

  function sendJson(res, status, body, extraHeaders) {
    const text = JSON.stringify(body)
    const headers = Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    }, extraHeaders || {})
    res.writeHead(status, headers)
    res.end(text)
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let total = 0
      let rejected = false
      req.on('data', chunk => {
        if (rejected) return
        total += chunk.length
        if (total > MAX_REQUEST_BYTES) {
          rejected = true
          const error = new Error('Request body is too large')
          error.code = 'BODY_TOO_LARGE'
          reject(error)
          req.resume()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (!rejected) resolve(Buffer.concat(chunks).toString('utf8'))
      })
      req.on('error', error => {
        if (!rejected) reject(error)
      })
    })
  }

  async function handleApi(req, res) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Use POST' })
      return
    }
    let parsed
    try {
      parsed = JSON.parse((await readBody(req)) || '{}')
    } catch (error) {
      if (error && error.code === 'BODY_TOO_LARGE') {
        sendJson(res, 413, { ok: false, error: 'Request body is too large' })
        return
      }
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' })
      return
    }
    const action = String((parsed && parsed.action) || '')
    const payload = parsed && typeof parsed.payload === 'object' ? parsed.payload : {}
    try {
      const result = await core.apiAction(action, payload)
      sendJson(res, 200, { ok: true, result })
    } catch (error) {
      sendJson(res, 200, { ok: false, error: (error && error.message) || 'Famelack is unavailable' })
    }
  }

  async function serveStatic(req, res, pathname) {
    let relative = pathname === '/' ? '/index.html' : pathname
    try { relative = decodeURIComponent(relative) } catch (error) { /* keep raw */ }
    const target = path.resolve(config.rendererDir, '.' + relative)
    const rendererRoot = path.resolve(config.rendererDir)
    if (target !== rendererRoot && !target.startsWith(rendererRoot + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Forbidden')
      return
    }
    let stat
    try {
      stat = await fsp.stat(target)
      if (stat.isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
    } catch (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const ext = path.extname(target).toLowerCase()
    const isHtml = ext === '.html'
    const isCode = ext === '.js' || ext === '.css' || ext === '.json'
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isHtml || isCode ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY'
    })
    if (req.method === 'HEAD') { res.end(); return }
    fs.createReadStream(target).on('error', () => res.end()).pipe(res)
  }

  const server = http.createServer(async (req, res) => {
    applyBaseHeaders(req, res)
    let url
    try { url = new URL(req.url, 'http://localhost') } catch (error) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Bad request')
      return
    }
    const pathname = url.pathname

    if (req.method === 'OPTIONS' && config.corsOrigin) {
      if (!corsAllowed(config, req.headers.origin)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('CORS origin not allowed')
        return
      }
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '600'
      })
      res.end()
      return
    }

    // Public, minimal health probe for Docker / monitoring. No catalog source
    // list, env or auth details are exposed here.
    if (pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        version: VERSION,
        authRequired: Boolean(config.token)
      })
      return
    }

    if (!isAuthorizedRequest(req, config)) {
      if (pathname.startsWith('/api')) {
        sendJson(res, 401, { ok: false, error: 'Authentication required' }, {
          'WWW-Authenticate': 'Basic realm="TV Atlas", charset="UTF-8"'
        })
      } else {
        const body = 'Authentication required'
        res.writeHead(401, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store',
          'WWW-Authenticate': 'Basic realm="TV Atlas", charset="UTF-8"'
        })
        res.end(body)
      }
      return
    }

    if (pathname === '/api') {
      await handleApi(req, res)
      return
    }
    if (pathname === '/stream') {
      await core.handleStream(req, res, url)
      return
    }
    if (pathname === '/artwork') {
      await core.handleArtwork(req, res, url)
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method not allowed')
      return
    }
    await serveStatic(req, res, pathname)
  })

  return { server, core, config }
}

if (require.main === module) {
  const app = createTvAtlasServer()
  app.server.listen(app.config.port, app.config.host, () => {
    const auth = app.config.token ? 'basic/bearer auth on' : 'auth off'
    console.log(`TV Atlas ${VERSION} listening on http://${app.config.host}:${app.config.port} (${auth}; sources: ${app.core.SOURCES.join(', ')})`)
    if (!app.config.token && !isLoopbackHost(app.config.host)) {
      console.warn('[tv-atlas] warning: listening on a non-loopback address without TV_ATLAS_TOKEN')
    }
    // Warm the catalog in the background so the first visit is instant.
    app.core.ensureCatalog().catch(error => console.warn('[tv-atlas] initial catalog warm-up failed:', error.message))
  })
}

module.exports = {
  createTvAtlasServer,
  resolveServerConfig,
  isAuthorizedRequest,
  parseBasicAuth,
  parseCorsOrigin,
  isLoopbackHost,
  DEFAULT_PORT,
  DEFAULT_HOST
}
