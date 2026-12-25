'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')

const {
  createArtworkProxy,
  validateArtworkUrlSyntax,
  inspectArtwork,
  isPublicAddress
} = require('../artwork-proxy')
const { createSubtitleEngine, DEFAULT_SUBTITLE_CONFIG } = require('../subtitle')

function pngChunk(type, payload) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(payload.length, 0)
  return Buffer.concat([length, Buffer.from(type, 'ascii'), payload, Buffer.alloc(4)])
}

function makePng(width, height, options = {}) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr)]
  if (options.apng) parts.push(pngChunk('acTL', Buffer.alloc(8)))
  parts.push(pngChunk('IDAT', Buffer.from([1, 2, 3])), pngChunk('IEND', Buffer.alloc(0)))
  return Buffer.concat(parts)
}

function makeJpeg(width, height) {
  const sofPayload = Buffer.alloc(15)
  sofPayload[0] = 8
  sofPayload.writeUInt16BE(height, 1)
  sofPayload.writeUInt16BE(width, 3)
  sofPayload[5] = 3
  const sofHeader = Buffer.alloc(4)
  sofHeader[0] = 0xff
  sofHeader[1] = 0xc0
  sofHeader.writeUInt16BE(sofPayload.length + 2, 2)
  const sosHeader = Buffer.alloc(4)
  sosHeader[0] = 0xff
  sosHeader[1] = 0xda
  sosHeader.writeUInt16BE(12, 2)
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    sofHeader,
    sofPayload,
    sosHeader,
    Buffer.alloc(10),
    Buffer.from([0x11, 0x22]),
    Buffer.from([0xff, 0xd9])
  ])
}

function makeGif(width, height) {
  const head = Buffer.alloc(14)
  head.write('GIF89a', 0, 'ascii')
  head.writeUInt16LE(width, 6)
  head.writeUInt16LE(height, 8)
  return head
}

function makeWebp(width, height) {
  const data = Buffer.alloc(10)
  data.writeUIntLE(width - 1, 4, 3)
  data.writeUIntLE(height - 1, 7, 3)
  const chunk = Buffer.alloc(18)
  chunk.write('VP8X', 0, 'ascii')
  chunk.writeUInt32LE(10, 4)
  data.copy(chunk, 8)
  const head = Buffer.alloc(12)
  head.write('RIFF', 0, 'ascii')
  head.writeUInt32LE(4 + chunk.length, 4)
  head.write('WEBP', 8, 'ascii')
  return Buffer.concat([head, chunk])
}

test('artwork image inspection accepts bounded PNG, JPEG, GIF and WebP rasters', () => {
  const png = inspectArtwork(makePng(128, 64))
  assert.deepEqual({ mime: png.mime, width: png.width, height: png.height }, { mime: 'image/png', width: 128, height: 64 })
  const jpeg = inspectArtwork(makeJpeg(320, 180))
  assert.deepEqual({ mime: jpeg.mime, width: jpeg.width, height: jpeg.height }, { mime: 'image/jpeg', width: 320, height: 180 })
  const gif = inspectArtwork(makeGif(48, 48))
  assert.equal(gif.mime, 'image/gif')
  const webp = inspectArtwork(makeWebp(256, 128))
  assert.deepEqual({ mime: webp.mime, width: webp.width, height: webp.height }, { mime: 'image/webp', width: 256, height: 128 })
})

test('artwork image inspection rejects oversized, animated and non-raster payloads', () => {
  assert.equal(inspectArtwork(makePng(2048, 128)), null)
  assert.equal(inspectArtwork(makePng(64, 64, { apng: true })), null)
  assert.equal(inspectArtwork(makeJpeg(64, 2048)), null)
  assert.equal(inspectArtwork(makeWebp(1025, 100)), null)
  assert.equal(inspectArtwork(makeGif(8, 3000)), null)
  assert.equal(inspectArtwork(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null)
  assert.equal(inspectArtwork(Buffer.from('<!doctype html><html></html>')), null)
  assert.equal(inspectArtwork(Buffer.alloc(0)), null)
})

test('artwork URL syntax rejects credentials, ambiguous hosts and non-http schemes', () => {
  assert.equal(validateArtworkUrlSyntax('https://example.com/logo.png').host, 'example.com')
  assert.equal(validateArtworkUrlSyntax('http://[::1]/logo.png').literal, true)
  assert.throws(() => validateArtworkUrlSyntax('ftp://example.com/logo.png'))
  assert.throws(() => validateArtworkUrlSyntax('https://user:pass@example.com/logo.png'))
  assert.throws(() => validateArtworkUrlSyntax('https://example.com/a\\b.png'))
  assert.throws(() => validateArtworkUrlSyntax('https://example.com/a b.png'))
  assert.throws(() => validateArtworkUrlSyntax('http://localhost/logo.png'))
  assert.throws(() => validateArtworkUrlSyntax('http://exa%6dple.com/logo.png'))
  assert.throws(() => validateArtworkUrlSyntax('https://example.com/' + 'a'.repeat(2100)))
  assert.throws(() => validateArtworkUrlSyntax('file:///etc/passwd'))
})

test('artwork SSRF guard requires every resolved address to be public', async () => {
  assert.equal(isPublicAddress('93.184.216.34'), true)
  assert.equal(isPublicAddress('127.0.0.1'), false)
  assert.equal(isPublicAddress('10.0.0.1'), false)
  assert.equal(isPublicAddress('192.168.0.3'), false)
  assert.equal(isPublicAddress('169.254.169.254'), false)
  assert.equal(isPublicAddress('::1'), false)
  assert.equal(isPublicAddress('fd00::1'), false)
  assert.equal(isPublicAddress('::ffff:127.0.0.1'), false)

  const mixed = createArtworkProxy({
    lookupImpl: async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '192.168.0.3', family: 4 }
    ]
  })
  await assert.rejects(
    () => mixed.resolveTarget(validateArtworkUrlSyntax('https://example.com/logo.png')),
    /not public/
  )

  const privateProxy = createArtworkProxy({ lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }] })
  await assert.rejects(
    () => privateProxy.resolveTarget(validateArtworkUrlSyntax('https://example.com/logo.png')),
    /not public/
  )
  await assert.rejects(
    () => privateProxy.resolveTarget(validateArtworkUrlSyntax('http://127.0.0.1/logo.png')),
    /not public/
  )

  const publicProxy = createArtworkProxy({ lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }] })
  const target = await publicProxy.resolveTarget(validateArtworkUrlSyntax('https://example.com/logo.png'))
  assert.equal(target.addresses[0].address, '93.184.216.34')

  const fakeLookup = async () => [{ address: '198.18.0.5', family: 4 }]
  const strictProxy = createArtworkProxy({ lookupImpl: fakeLookup })
  await assert.rejects(
    () => strictProxy.resolveTarget(validateArtworkUrlSyntax('https://example.com/logo.png')),
    /not public/
  )
  const fakeProxy = createArtworkProxy({ allowDnsFakeIp: true, lookupImpl: fakeLookup })
  const fakeTarget = await fakeProxy.resolveTarget(validateArtworkUrlSyntax('https://example.com/logo.png'))
  assert.equal(fakeTarget.addresses[0].address, '198.18.0.5')
})

test('external ASR connection test posts a small WAV and reports result/errors', async () => {
  let requests = 0
  let lastModel = ''
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      requests++
      const body = Buffer.concat(chunks).toString('latin1')
      if (req.url !== '/v1/audio/transcriptions') {
        res.writeHead(404)
        res.end('not found')
        return
      }
      const modelMatch = /name="model"\r\n\r\n([^\r]+)/.exec(body)
      lastModel = modelMatch ? modelMatch[1] : ''
      if (lastModel === 'unauthorized-model') {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end('{"error":"bad key"}')
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ text: 'hello', language: 'en' }))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-asr-test-'))
  const appDir = path.join(__dirname, '..')
  const engine = createSubtitleEngine({
    appDir,
    resourcesPath: appDir,
    isPackaged: false,
    dataDir,
    getConfig: () => ({ ...DEFAULT_SUBTITLE_CONFIG, engine: 'external', externalAsrUrl: `${baseUrl}/v1`, externalAsrModel: 'Qwen3-ASR-0.6B' }),
    sendToRenderer: () => {}
  })
  try {
    const ok = await engine.testExternalAsr({
      engine: 'external',
      externalAsrUrl: `${baseUrl}/v1`,
      externalAsrModel: 'Qwen3-ASR-0.6B'
    })
    assert.equal(ok.ok, true)
    assert.equal(ok.text, 'hello')
    assert.equal(ok.language, 'en')
    assert.equal(ok.endpoint, `${baseUrl}/v1/audio/transcriptions`)
    assert.equal(ok.model, 'Qwen3-ASR-0.6B')
    assert.equal(lastModel, 'Qwen3-ASR-0.6B')
    assert.equal(requests, 1)

    const failed = await engine.testExternalAsr({
      engine: 'external',
      externalAsrUrl: `${baseUrl}/v1/audio/transcriptions`,
      externalAsrModel: 'unauthorized-model'
    })
    assert.equal(failed.ok, false)
    assert.match(failed.error, /401/)

    const missing = await engine.testExternalAsr({ engine: 'external', externalAsrUrl: '' })
    assert.equal(missing.ok, false)
    assert.match(missing.error, /未配置/)
  } finally {
    engine.stop()
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})