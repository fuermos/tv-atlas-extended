// Download the sherpa-onnx SenseVoice int8 model files into sensevoice/models/sense-voice/.
// Usage: npm run model:fetch:sensevoice [-- --force]
'use strict'

const fs = require('fs')
const path = require('path')
const { Readable } = require('stream')
const { pipeline } = require('stream/promises')

const MODEL_REPO = 'csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
const FILES = [
  { path: 'model.int8.onnx', minSize: 100 * 1024 * 1024 },
  { path: 'tokens.txt', minSize: 10 * 1024 },
  { path: 'LICENSE', minSize: 1 }
]
const ENDPOINTS = [
  process.env.HF_ENDPOINT,
  'https://hf-mirror.com',
  'https://huggingface.co'
].filter(Boolean)

const force = process.argv.includes('--force')
const projectRoot = path.resolve(__dirname, '..')
const targetDir = path.join(projectRoot, 'sensevoice', 'models', 'sense-voice')

function humanSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB'
  if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return bytes + ' B'
}

async function downloadFile(relativePath, minSize) {
  const dest = path.join(targetDir, ...relativePath.split('/'))
  if (!force) {
    try {
      const stat = fs.statSync(dest)
      if (stat.size >= minSize) {
        console.log(`[skip] ${relativePath} (${humanSize(stat.size)})`)
        return
      }
    } catch (error) { /* not downloaded yet */ }
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  let lastError = null
  for (const endpoint of ENDPOINTS) {
    const base = endpoint.replace(/\/+$/, '')
    const url = `${base}/${MODEL_REPO}/resolve/main/${relativePath}`
    const temp = dest + '.tmp'
    try {
      console.log(`[fetch] ${relativePath} <- ${base}`)
      const response = await fetch(url, { redirect: 'follow' })
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`)
      }
      await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(temp))
      const size = fs.statSync(temp).size
      if (size < minSize) throw new Error(`file too small (${size} bytes)`)
      fs.renameSync(temp, dest)
      console.log(`[ok] ${relativePath} (${humanSize(size)})`)
      return
    } catch (error) {
      lastError = error
      try { fs.unlinkSync(temp) } catch (cleanupError) { /* ignore */ }
      console.warn(`[warn] ${base} failed for ${relativePath}: ${error.message}`)
    }
  }
  throw lastError || new Error(`Could not download ${relativePath}`)
}

async function main() {
  console.log(`Downloading SenseVoice int8 (${MODEL_REPO}) -> ${targetDir}`)
  for (const file of FILES) {
    await downloadFile(file.path, file.minSize)
  }
  const modelLicense = path.join(projectRoot, 'licenses', 'FunASR-MODEL_LICENSE.txt')
  if (fs.existsSync(modelLicense)) {
    fs.copyFileSync(modelLicense, path.join(targetDir, 'MODEL_LICENSE.txt'))
    console.log('[ok] MODEL_LICENSE.txt (FunASR Model Open Source License Agreement v1.1)')
  }
  console.log('SenseVoice model is ready.')
}

main().catch(error => {
  console.error('Model download failed:', error.message)
  process.exit(1)
})