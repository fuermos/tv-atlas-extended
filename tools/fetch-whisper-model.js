// Download the ONNX Whisper base model files into whisper/models/.
// Usage: npm run model:fetch [-- --force]
'use strict'

const fs = require('fs')
const path = require('path')
const { Readable } = require('stream')
const { pipeline } = require('stream/promises')

const MODEL_ID = 'onnx-community/whisper-base'
const FILES = [
  'config.json',
  'generation_config.json',
  'preprocessor_config.json',
  'tokenizer_config.json',
  'tokenizer.json',
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx'
]
const ENDPOINTS = [
  process.env.HF_ENDPOINT,
  'https://hf-mirror.com',
  'https://huggingface.co'
].filter(Boolean)

const force = process.argv.includes('--force')
const root = path.resolve(__dirname, '..', 'whisper', 'models')
const targetDir = path.join(root, ...MODEL_ID.split('/'))

function humanSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB'
  if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return bytes + ' B'
}

async function downloadFile(relativePath) {
  const dest = path.join(targetDir, ...relativePath.split('/'))
  if (!force) {
    try {
      const stat = fs.statSync(dest)
      if (stat.size > 0) {
        console.log(`[skip] ${relativePath} (${humanSize(stat.size)})`)
        return
      }
    } catch (error) { /* not downloaded yet */ }
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  let lastError = null
  for (const endpoint of ENDPOINTS) {
    const base = endpoint.replace(/\/+$/, '')
    const url = `${base}/${MODEL_ID}/resolve/main/${relativePath}`
    const temp = dest + '.tmp'
    try {
      console.log(`[fetch] ${relativePath} <- ${base}`)
      const response = await fetch(url, { redirect: 'follow' })
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`)
      }
      await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(temp))
      const size = fs.statSync(temp).size
      if (size <= 0) throw new Error('empty file')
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
  console.log(`Downloading ${MODEL_ID} -> ${targetDir}`)
  for (const file of FILES) {
    await downloadFile(file)
  }
  console.log('Whisper model is ready.')
}

main().catch(error => {
  console.error('Model download failed:', error.message)
  process.exit(1)
})