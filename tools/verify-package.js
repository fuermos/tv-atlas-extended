'use strict'

// Verifies a packaged Electron app.asar: package version matches the repo,
// required main/renderer/server files are present, and no ASR model binaries
// leaked into the archive (model data belongs in platform extraResources only).

const fs = require('fs')
const path = require('path')

const rootDir = path.resolve(__dirname, '..')

function resolveAsarPath() {
  if (process.env.ASAR_PATH) return path.resolve(process.env.ASAR_PATH)
  const candidates = [
    path.resolve(rootDir, 'dist', 'win-unpacked', 'resources', 'app.asar'),
    path.resolve(rootDir, 'dist', 'linux-unpacked', 'resources', 'app.asar'),
    path.resolve(rootDir, 'dist', 'mac', 'TV Atlas.app', 'Contents', 'Resources', 'app.asar'),
    path.resolve(rootDir, 'dist', 'mac-arm64', 'TV Atlas.app', 'Contents', 'Resources', 'app.asar'),
    path.resolve(rootDir, 'dist', 'mac-x64', 'TV Atlas.app', 'Contents', 'Resources', 'app.asar')
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  const distDir = path.resolve(rootDir, 'dist')
  if (fs.existsSync(distDir)) {
    try {
      for (const name of fs.readdirSync(distDir)) {
        if (!/^mac/i.test(name)) continue
        const candidate = path.resolve(distDir, name, 'TV Atlas.app', 'Contents', 'Resources', 'app.asar')
        if (fs.existsSync(candidate)) return candidate
      }
    } catch (error) { /* fall through to default path */ }
  }
  return candidates[0]
}

const asarPath = resolveAsarPath()

const REQUIRED_ENTRIES = [
  '/main.js',
  '/preload.js',
  '/subtitle.js',
  '/artwork-proxy.js',
  '/stream-probe.js',
  '/tts-engine.js',
  '/tts-cache-store.js',
  '/mili-tts-shared.js',
  '/mili-tts-runtime.js',
  '/mili-tts-worker.js',
  '/mili-tts/assets/files.json',
  '/mili-tts/assets/package.json',
  '/mili-tts/LICENSE',
  '/mili-tts/NOTICE',
  '/server/core.js',
  '/server/radio-api.js',
  '/renderer/app.js',
  '/renderer/index.html',
  '/renderer/styles.css',
  '/renderer/tv-utils.js',
  '/renderer/library-tools.js',
  '/renderer/source-health.js',
  '/renderer/url-safety.js',
  '/renderer/web-bridge.js',
  '/renderer/subtitle-diagnostics.js',
  '/renderer/custom-source.js',
  '/renderer/view-helpers.js',
  '/renderer/source-quality.js',
  '/renderer/row-actions.js',
  '/renderer/playback-controller.js',
  '/renderer/subtitle-settings.js'
]

const FORBIDDEN_PATTERNS = [
  /(^|\/)sensevoice\/models\//i,
  /(^|\/)whisper\/models\//i,
  /(^|\/)smart-turn\/models\//i,
  /\.onnx$/i,
  /(^|\/)models\/(?:model|tokenizer|vocab)\b/i
]

function readAsarHeader(asarFile) {
  const fd = fs.openSync(asarFile, 'r')
  try {
    const sizeBuf = Buffer.alloc(8)
    if (fs.readSync(fd, sizeBuf, 0, 8, 0) !== 8) throw new Error('Invalid asar size header')
    if (sizeBuf.readUInt32LE(0) !== 4) throw new Error('Invalid asar size pickle')
    const headerSize = sizeBuf.readUInt32LE(4)
    if (headerSize < 8 || headerSize > 128 * 1024 * 1024) throw new Error('Invalid asar header size')
    const headerBuf = Buffer.alloc(headerSize)
    if (fs.readSync(fd, headerBuf, 0, headerSize, 8) !== headerSize) throw new Error('Invalid asar header')
    const jsonLength = headerBuf.readUInt32LE(4)
    if (jsonLength <= 0 || jsonLength + 8 > headerSize) throw new Error('Invalid asar JSON header')
    const header = JSON.parse(headerBuf.subarray(8, 8 + jsonLength).toString('utf8'))
    return { header, dataOffset: 8 + headerSize }
  } finally {
    fs.closeSync(fd)
  }
}

function listFiles(node, prefix, output) {
  if (!node || typeof node !== 'object') return
  const files = node.files || {}
  for (const name of Object.keys(files)) {
    const child = files[name]
    const full = prefix + '/' + name
    if (child && typeof child === 'object' && child.files) listFiles(child, full, output)
    else output.push(full)
  }
}

function main() {
  const failures = []
  if (!fs.existsSync(asarPath)) {
    process.stdout.write(JSON.stringify({ ok: false, asarPath, failures: ['app.asar not found'] }, null, 2) + '\n')
    process.exitCode = 1
    return
  }
  const { header, dataOffset } = readAsarHeader(asarPath)
  const files = []
  listFiles(header, '', files)
  const fileSet = new Set(files.map(item => item.toLowerCase()))

  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
  let packagedPkg = null
  const packagedEntry = header.files && header.files['package.json']
  if (packagedEntry && packagedEntry.offset !== undefined) {
    const offset = dataOffset + Number(packagedEntry.offset)
    const size = Number(packagedEntry.size)
    const fd = fs.openSync(asarPath, 'r')
    try {
      const buffer = Buffer.alloc(size)
      fs.readSync(fd, buffer, 0, size, offset)
      packagedPkg = JSON.parse(buffer.toString('utf8'))
    } finally {
      fs.closeSync(fd)
    }
  }
  if (!packagedPkg) failures.push('packaged package.json missing')
  else if (packagedPkg.version !== rootPkg.version) {
    failures.push(`version mismatch: packaged=${packagedPkg.version} repo=${rootPkg.version}`)
  }

  for (const required of REQUIRED_ENTRIES) {
    if (!fileSet.has(required.toLowerCase())) failures.push(`missing required file: ${required}`)
  }
  const forbidden = files.filter(file => FORBIDDEN_PATTERNS.some(pattern => pattern.test(file)))
  if (forbidden.length) failures.push(`forbidden model files inside asar: ${forbidden.slice(0, 5).join(', ')}`)

  const miliFiles = files.filter(file => /^\/mili-tts\//i.test(file))
  const hasMiliWasm = miliFiles.some(file => /^\/mili-tts\/assets\/bin\/.*\.wasm$/i.test(file))
  const hasMiliTrunk = miliFiles.some(file => /^\/mili-tts\/assets\/bin\/trunk-.*\.gguf$/i.test(file))
  const hasMiliYomi = miliFiles.some(file => /^\/mili-tts\/assets\/bin\/yomi-.*\.gguf$/i.test(file))
  const filmVoices = ['suqing', 'linxi', 'luchuan'].filter(voice => miliFiles.some(file => new RegExp(`^/mili-tts/assets/bin/${voice}-.*\\.film\\.gguf$`, 'i').test(file)))
  if (!hasMiliWasm) failures.push('missing bundled mili-tts wasm runtime')
  if (!hasMiliTrunk || !hasMiliYomi) failures.push('missing bundled mili-tts trunk/yomi models')
  if (filmVoices.length !== 3) failures.push(`missing bundled mili-tts voices: ${filmVoices.join(',') || 'none'}`)

  const unpackedDir = asarPath + '.unpacked'
  const expectedUnpacked = ['mili-tts-worker.js', 'mili-tts-shared.js', 'mili-tts/assets/files.json', 'mili-tts/assets/package.json', 'mili-tts/assets/bin']
  for (const relative of expectedUnpacked) {
    if (!fs.existsSync(path.join(unpackedDir, relative))) failures.push(`missing asar-unpacked mili-tts file: ${relative}`)
  }
  if (fs.existsSync(unpackedDir)) {
    try {
      const unpackedBin = path.join(unpackedDir, 'mili-tts', 'assets', 'bin')
      if (fs.existsSync(unpackedBin)) {
        const binNames = fs.readdirSync(unpackedBin)
        if (!binNames.some(name => /\.wasm$/i.test(name)) || !binNames.some(name => /trunk-.*\.gguf$/i.test(name)) || !binNames.some(name => /yomi-.*\.gguf$/i.test(name))) {
          failures.push('asar-unpacked mili-tts runtime assets incomplete')
        }
        for (const voice of ['suqing', 'linxi', 'luchuan']) {
          if (!binNames.some(name => new RegExp(`^${voice}-.*\\.film\\.gguf$`, 'i').test(name))) failures.push(`asar-unpacked mili-tts voice missing: ${voice}`)
        }
      }
    } catch (error) {
      failures.push('failed to inspect asar-unpacked mili-tts assets: ' + String((error && error.message) || error))
    }
  }

  const result = {
    ok: failures.length === 0,
    asarPath,
    version: packagedPkg ? packagedPkg.version : '',
    fileCount: files.length,
    sizeBytes: fs.statSync(asarPath).size,
    failures
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  process.exitCode = failures.length ? 1 : 0
}

main()