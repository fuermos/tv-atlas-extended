'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const {
  createTvAtlasServer,
  resolveServerConfig,
  DEFAULT_HOST
} = require('../server/server.js')
const {
  sanitizeSubtitleConfig,
  DEFAULT_SUBTITLE_CONFIG,
  translationEndpointList,
  translateWithQwenDetailed,
  translateStreamWithQwen,
  resetTranslationFailoverState,
  TRANSLATION_ENDPOINT_COOLDOWN_MS
} = require('../subtitle.js')

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function startApp(options) {
  const dataDir = makeTempDir('tv-atlas-server-')
  const app = createTvAtlasServer(Object.assign({
    env: {},
    host: '127.0.0.1',
    port: 0,
    dataDir
  }, options || {}))
  return new Promise((resolve, reject) => {
    app.server.once('error', reject)
    app.server.listen(0, '127.0.0.1', () => {
      const address = app.server.address()
      resolve({
        app,
        dataDir,
        base: `http://127.0.0.1:${address.port}`,
        close: () => new Promise(done => app.server.close(() => {
          fs.rmSync(dataDir, { recursive: true, force: true })
          done()
        }))
      })
    })
  })
}

function postApi(base, action, headers) {
  return fetch(base + '/api', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}),
    body: JSON.stringify({ action, payload: {} })
  })
}

function startHttpStub(handler) {
  const requests = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const entry = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }
      requests.push(entry)
      handler(entry, res)
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve({
        requests,
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        close: () => new Promise(done => server.close(done))
      })
    })
  })
}

test('v1.16 server defaults to loopback, disables wildcard CORS and supports optional auth', async () => {
  const defaults = resolveServerConfig({ env: {} })
  assert.equal(defaults.host, DEFAULT_HOST)
  assert.equal(defaults.host, '127.0.0.1')
  assert.equal(defaults.port, 7094)
  assert.equal(defaults.token, '')
  assert.equal(defaults.corsOrigin, null)
  assert.equal(defaults.authUser, 'tv-atlas')

  const ctx = await startApp({ token: 's3cret-token', authUser: 'tv-atlas' })
  try {
    const health = await fetch(ctx.base + '/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.headers.get('access-control-allow-origin'), null)
    assert.equal(health.headers.get('x-frame-options'), 'DENY')
    const healthBody = await health.json()
    assert.equal(healthBody.ok, true)
    assert.equal(healthBody.authRequired, true)
    assert.equal('sources' in healthBody, false)

    const rootUnauth = await fetch(ctx.base + '/')
    assert.equal(rootUnauth.status, 401)
    assert.match(rootUnauth.headers.get('www-authenticate') || '', /^Basic /i)
    assert.equal(rootUnauth.headers.get('access-control-allow-origin'), null)

    const apiUnauth = await postApi(ctx.base, 'favicon')
    assert.equal(apiUnauth.status, 401)
    assert.equal((await apiUnauth.json()).ok, false)

    const apiWrong = await postApi(ctx.base, 'favicon', { Authorization: 'Bearer wrong-token' })
    assert.equal(apiWrong.status, 401)

    const apiBearer = await postApi(ctx.base, 'favicon', { Authorization: 'Bearer s3cret-token' })
    assert.equal(apiBearer.status, 200)
    assert.equal((await apiBearer.json()).ok, true)

    const basic = Buffer.from('tv-atlas:s3cret-token', 'utf8').toString('base64')
    const apiBasic = await postApi(ctx.base, 'favicon', { Authorization: `Basic ${basic}` })
    assert.equal(apiBasic.status, 200)
    assert.equal((await apiBasic.json()).ok, true)

    const wrongBasic = Buffer.from('tv-atlas:nope', 'utf8').toString('base64')
    const apiWrongBasic = await postApi(ctx.base, 'favicon', { Authorization: `Basic ${wrongBasic}` })
    assert.equal(apiWrongBasic.status, 401)

    const rootAuthed = await fetch(ctx.base + '/', { headers: { Authorization: 'Bearer s3cret-token' } })
    assert.equal(rootAuthed.status, 200)
    assert.match(rootAuthed.headers.get('content-type') || '', /^text\/html/)
    assert.equal(rootAuthed.headers.get('access-control-allow-origin'), null)

    const stream = await fetch(ctx.base + '/stream?url=' + encodeURIComponent('http://127.0.0.1/live'), {
      headers: { Authorization: 'Bearer s3cret-token' }
    })
    assert.equal(stream.status, 403)
    assert.equal(stream.headers.get('access-control-allow-origin'), null)

    const tooLarge = await fetch(ctx.base + '/api', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer s3cret-token'
      },
      body: JSON.stringify({ action: 'favicon', payload: { pad: 'x'.repeat(70 * 1024) } })
    })
    assert.equal(tooLarge.status, 413)
  } finally {
    await ctx.close()
  }
})

test('v1.16 server CORS stays opt-in and checks the configured origin', async () => {
  const ctx = await startApp({ corsOrigin: 'https://tv.example.internal' })
  try {
    const health = await fetch(ctx.base + '/api/health', {
      headers: { Origin: 'https://tv.example.internal' }
    })
    assert.equal(health.status, 200)
    assert.equal(health.headers.get('access-control-allow-origin'), 'https://tv.example.internal')
    assert.notEqual(health.headers.get('access-control-allow-origin'), '*')

    const preflight = await fetch(ctx.base + '/api', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://tv.example.internal',
        'Access-Control-Request-Method': 'POST'
      }
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://tv.example.internal')

    const evil = await fetch(ctx.base + '/api', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'POST'
      }
    })
    assert.equal(evil.status, 403)

    const api = await postApi(ctx.base, 'favicon', { Origin: 'https://evil.example' })
    assert.equal(api.status, 200)
    assert.equal(api.headers.get('access-control-allow-origin'), null)
  } finally {
    await ctx.close()
  }
})

test('v1.16 Docker deployment defaults bind loopback and copy all server dependencies', () => {
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8')
  assert.match(compose, /"127\.0\.0\.1:7094:7094"/)
  assert.match(compose, /HOST=0\.0\.0\.0/)
  assert.match(compose, /TV_ATLAS_TOKEN/)
  assert.match(compose, /no-new-privileges:true/)
  assert.match(compose, /tv-atlas-web:1\.16\.0/)

  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8')
  assert.match(dockerfile, /FROM node:22-slim/)
  assert.match(dockerfile, /COPY package\.json \.\//)
  assert.match(dockerfile, /COPY artwork-proxy\.js/)
  assert.match(dockerfile, /COPY network-guard\.js/)
})

test('v1.16 subtitle config sanitizes optional fallback translation endpoint', () => {
  assert.equal(DEFAULT_SUBTITLE_CONFIG.fallbackBaseUrl, '')
  assert.equal(DEFAULT_SUBTITLE_CONFIG.fallbackModel, '')
  assert.equal(DEFAULT_SUBTITLE_CONFIG.fallbackApiKey, '')

  const sanitized = sanitizeSubtitleConfig({
    baseUrl: 'http://primary.example/v1/',
    model: 'primary-model',
    apiKey: 'primary-key',
    fallbackBaseUrl: ' https://backup.example/v1/ ',
    fallbackModel: ' backup-model ',
    fallbackApiKey: ' backup-key '
  })
  assert.equal(sanitized.fallbackBaseUrl, 'https://backup.example/v1')
  assert.equal(sanitized.fallbackModel, 'backup-model')
  assert.equal(sanitized.fallbackApiKey, 'backup-key')

  const badProtocol = sanitizeSubtitleConfig({
    fallbackBaseUrl: 'file:///etc/passwd',
    fallbackModel: 'x',
    fallbackApiKey: 'secret'
  })
  assert.equal(badProtocol.fallbackBaseUrl, '')

  const endpoints = translationEndpointList({
    baseUrl: 'http://primary.example/v1/',
    model: 'primary-model',
    apiKey: 'primary-key',
    fallbackBaseUrl: 'https://backup.example/v1/',
    fallbackModel: '',
    fallbackApiKey: ''
  })
  assert.equal(endpoints.length, 2)
  assert.deepEqual(endpoints[0], {
    baseUrl: 'http://primary.example/v1',
    model: 'primary-model',
    apiKey: 'primary-key'
  })
  assert.deepEqual(endpoints[1], {
    baseUrl: 'https://backup.example/v1',
    model: 'primary-model',
    apiKey: ''
  }, 'fallback endpoint must not inherit the primary API key')

  const duplicate = translationEndpointList({
    baseUrl: 'http://primary.example/v1',
    model: 'same-model',
    fallbackBaseUrl: 'http://primary.example/v1/',
    fallbackModel: 'same-model'
  })
  assert.equal(duplicate.length, 1)

  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8')
  const settings = fs.readFileSync(path.join(root, 'renderer', 'subtitle-settings.js'), 'utf8')
  for (const id of ['subtitleFallbackBaseUrl', 'subtitleFallbackModel', 'subtitleFallbackApiKey']) {
    assert.match(html, new RegExp(`id="${id}"`))
    assert.match(settings, new RegExp(id))
  }
})

test('v1.16 translation fails over from primary to backup, isolates keys and honors cooldown', async () => {
  resetTranslationFailoverState()
  const primary = await startHttpStub((request, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end('{"error":"primary down"}')
  })
  const backup = await startHttpStub((request, res) => {
    const body = JSON.parse(request.body || '{}')
    assert.equal(body.model, 'backup-model')
    assert.equal(request.headers.authorization, 'Bearer backup-key')
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: '大家好，欢迎收看直播。' } }] }))
  })
  try {
    const config = {
      baseUrl: primary.baseUrl,
      model: 'primary-model',
      apiKey: 'primary-key',
      fallbackBaseUrl: backup.baseUrl,
      fallbackModel: 'backup-model',
      fallbackApiKey: 'backup-key'
    }
    const first = await translateWithQwenDetailed('Hello everyone', config, null, 3000)
    assert.equal(first.translation, '大家好，欢迎收看直播。')
    assert.equal(first.model, 'backup-model')
    assert.equal(first.usedFallback, true)
    assert.equal(primary.requests.length, 1)
    assert.equal(primary.requests[0].headers.authorization, 'Bearer primary-key')
    assert.equal(backup.requests.length, 1)
    assert.equal(backup.requests[0].headers.authorization, 'Bearer backup-key')
    assert.notEqual(backup.requests[0].headers.authorization, 'Bearer primary-key')

    const second = await translateWithQwenDetailed('Welcome back', config, null, 3000)
    assert.equal(second.translation, '大家好，欢迎收看直播。')
    assert.equal(primary.requests.length, 1, 'primary stays in cooldown after backup succeeds')
    assert.equal(backup.requests.length, 2)
    assert.ok(TRANSLATION_ENDPOINT_COOLDOWN_MS >= 1000)
  } finally {
    await primary.close()
    await backup.close()
  }
})

test('v1.16 streaming translation also fails over and returns fallback SSE text', async () => {
  resetTranslationFailoverState()
  const primary = await startHttpStub((request, res) => {
    res.writeHead(502, { 'Content-Type': 'text/plain' })
    res.end('upstream down')
  })
  const backup = await startHttpStub((request, res) => {
    const body = JSON.parse(request.body || '{}')
    assert.equal(body.stream, true)
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    res.write('data: {"choices":[{"delta":{"content":"你"}}]}\n\n')
    res.write('data: {"choices":[{"delta":{"content":"好"}}]}\n\n')
    res.write('data: [DONE]\n\n')
    res.end()
  })
  try {
    const deltas = []
    const result = await translateStreamWithQwen(
      'Hello there',
      {
        baseUrl: primary.baseUrl,
        model: 'primary-model',
        apiKey: '',
        fallbackBaseUrl: backup.baseUrl,
        fallbackModel: 'backup-model',
        fallbackApiKey: ''
      },
      null,
      3000,
      { onDelta: text => deltas.push(text) }
    )
    assert.equal(result, '你好')
    assert.ok(deltas.includes('你好'))
    assert.equal(primary.requests.length, 1)
    assert.equal(backup.requests.length, 1)
  } finally {
    await primary.close()
    await backup.close()
  }
})
