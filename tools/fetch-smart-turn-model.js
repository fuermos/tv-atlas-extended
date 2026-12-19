// Download the Smart Turn v3.2 ONNX int8 model into smart-turn/models/.
// Upstream: pipecat-ai/smart-turn-v3 (BSD-2-Clause); audio-in re-export:
// soniqo/Smart-Turn-v3.2-ONNX (BSD-2-Clause).
// Usage: npm run model:fetch:smart-turn [-- --force]
'use strict'

const fs = require('fs')
const path = require('path')
const { Readable } = require('stream')
const { pipeline } = require('stream/promises')

const MODEL_REPO = 'soniqo/Smart-Turn-v3.2-ONNX'
const FILES = [
  { path: 'smart-turn-v3.2-int8.onnx', minSize: 10 * 1024 * 1024 },
  { path: 'config.json', minSize: 100 },
  { path: 'LICENSE', minSize: 100 }
]
const ENDPOINTS = [
  process.env.HF_ENDPOINT,
  'https://hf-mirror.com',
  'https://huggingface.co'
].filter(Boolean)

const force = process.argv.includes('--force')
const projectRoot = path.resolve(__dirname, '..')
const targetDir = path.join(projectRoot, 'smart-turn', 'models')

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
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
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
  console.log(`Downloading Smart Turn v3.2 ONNX int8 (${MODEL_REPO}) -> ${targetDir}`)
  for (const file of FILES) {
    await downloadFile(file.path, file.minSize)
  }
  console.log('Smart Turn model is ready.')
}

main().catch(error => {
  console.error('Model download failed:', error.message)
  process.exit(1)
})