'use strict'

// Verifies a packaged Electron app.asar: package version matches the repo,
// required main/renderer/server files are present, and no ASR model binaries
// leaked into the archive (model data belongs in platform extraResources only).

const fs = require('fs')
const path = require('path')

const rootDir = path.resolve(__dirname, '..')
const asarPath = process.env.ASAR_PATH
  ? path.resolve(process.env.ASAR_PATH)
  : path.resolve(rootDir, 'dist', 'win-unpacked', 'resources', 'app.asar')

const REQUIRED_ENTRIES = [
  '/main.js',
  '/preload.js',
  '/subtitle.js',
  '/artwork-proxy.js',
  '/stream-probe.js',
  '/server/core.js',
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
  '/renderer/view-helpers.js'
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