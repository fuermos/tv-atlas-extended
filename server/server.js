'use strict'

/*
 * TV Atlas — web server (Windows port / Docker edition).
 *
 * Serves the renderer from ../renderer, exposes the channel actions on
 * POST /api and the same-origin HLS relay on GET /stream. All Famelack data
 * access, caching and relay logic lives in ./core.js so the Electron desktop
 * build shares exactly the same behaviour.
 */

const http = require('http')
const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const { createCore, VERSION } = require('./core')

const PORT = Number(process.env.PORT || 7094)
const HOST = process.env.HOST || '0.0.0.0'
const ROOT = path.join(__dirname, '..')
const RENDERER_DIR = path.join(ROOT, 'renderer')
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data')
const MAX_REQUEST_BYTES = 64 * 1024

const core = createCore({ dataDir: DATA_DIR, rendererDir: RENDERER_DIR })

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

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  })
  res.end(text)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', chunk => {
      total += chunk.length
      if (total > MAX_REQUEST_BYTES) {
        reject(new Error('Request body is too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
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
  const target = path.resolve(RENDERER_DIR, '.' + relative)
  if (target !== RENDERER_DIR && !target.startsWith(RENDERER_DIR + path.sep)) {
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
  let url
  try { url = new URL(req.url, 'http://localhost') } catch (error) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Bad request')
    return
  }
  const pathname = url.pathname
  if (pathname === '/api/health') {
    sendJson(res, 200, {
      ok: true,
      version: VERSION,
      source: core.getPreferredSource(),
      sources: core.SOURCES
    })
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

server.listen(PORT, HOST, () => {
  console.log(`TV Atlas ${VERSION} listening on http://${HOST}:${PORT} (sources: ${core.SOURCES.join(', ')})`)
  // Warm the catalog in the background so the first visit is instant.
  core.ensureCatalog().catch(error => console.warn('[tv-atlas] initial catalog warm-up failed:', error.message))
})