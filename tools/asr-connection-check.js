#!/usr/bin/env node
'use strict'

// Standalone external ASR connection check for real LAN / remote acceptance.
// Uses the same engine path as the subtitle modal "测试连接" button, but runs
// without Electron. Pass the API key via environment variables so it never
// appears in shell history or output.
//
// Example:
//   $env:TV_ASR_API_KEY = "..." ; node tools/asr-connection-check.js --url http://192.168.0.14:8000/v1

const fs = require('fs')
const os = require('os')
const path = require('path')
const { createSubtitleEngine, DEFAULT_SUBTITLE_CONFIG } = require('../subtitle.js')

function parseArgs(argv) {
  const args = Array.isArray(argv) ? argv : []
  const out = {
    url: process.env.TV_ASR_URL || '',
    model: process.env.TV_ASR_MODEL || 'Qwen3-ASR-0.6B',
    apiKeyEnv: 'TV_ASR_API_KEY',
    timeoutMs: 12000,
    sourceLanguage: 'auto',
    json: false
  }
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] || '')
    const next = () => {
      i += 1
      return i < args.length ? String(args[i]) : ''
    }
    if (arg === '--url') out.url = next()
    else if (arg === '--model') out.model = next()
    else if (arg === '--api-key-env') out.apiKeyEnv = next()
    else if (arg === '--timeout-ms') out.timeoutMs = Number(next())
    else if (arg === '--source-language') out.sourceLanguage = next()
    else if (arg === '--json') out.json = true
    else if (arg === '--help' || arg === '-h') out.help = true
  }
  return out
}

function pickResult(result) {
  const r = result && typeof result === 'object' ? result : {}
  const pick = {
    ok: r.ok === true,
    endpoint: String(r.endpoint || ''),
    model: String(r.model || ''),
    authConfigured: r.authConfigured === true,
    timeoutMs: Number(r.timeoutMs) || 0,
    ms: Number(r.ms) || 0,
    httpStatus: Number(r.httpStatus) || 0,
    contentType: String(r.contentType || ''),
    requestBytes: Number(r.requestBytes) || 0,
    responseBytes: Number(r.responseBytes) || 0,
    emptyTranscript: r.emptyTranscript === true,
    language: String(r.language || ''),
    transcriptPreview: String(r.text || '').slice(0, 80),
    errorKind: String(r.errorKind || ''),
    error: String(r.error || ''),
    hint: String(r.hint || '')
  }
  return pick
}

async function runCheck(options) {
  const opts = options && typeof options === 'object' ? options : {}
  const url = String(opts.url || '').trim()
  if (!url) {
    return pickResult({
      ok: false,
      errorKind: 'config',
      error: '缺少外置 ASR 地址（用 --url 或环境变量 TV_ASR_URL 提供）',
      hint: '示例：node tools/asr-connection-check.js --url http://192.168.0.14:8000/v1'
    })
  }
  const timeoutRaw = Number(opts.timeoutMs)
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? Math.max(100, Math.min(60000, timeoutRaw)) : 12000
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-atlas-asr-check-'))
  const appDir = path.resolve(__dirname, '..')
  const engine = createSubtitleEngine({
    appDir,
    resourcesPath: appDir,
    isPackaged: false,
    dataDir,
    platform: process.platform,
    getConfig: () => Object.assign({}, DEFAULT_SUBTITLE_CONFIG, { engine: 'external' }),
    sendToRenderer: () => {}
  })
  try {
    const result = await engine.testExternalAsr({
      engine: 'external',
      externalAsrUrl: url,
      externalAsrModel: opts.model || 'Qwen3-ASR-0.6B',
      externalAsrApiKey: opts.apiKey || '',
      sourceLanguage: opts.sourceLanguage || 'auto'
    }, { timeoutMs })
    return pickResult(result)
  } finally {
    try { engine.stop() } catch (error) { /* ignore */ }
    try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch (error) { /* ignore */ }
  }
}

function formatHuman(result) {
  const r = result || {}
  const lines = []
  lines.push(r.ok ? '外置 ASR 连接测试：通过' : '外置 ASR 连接测试：失败')
  lines.push('接口：' + (r.endpoint || '（未配置）'))
  lines.push('模型：' + (r.model || '（未指定）'))
  lines.push('鉴权：' + (r.authConfigured ? '已配置 API Key' : '未配置 API Key'))
  lines.push('耗时：' + (Number(r.ms) || 0) + 'ms · 超时设置：' + (Number(r.timeoutMs) || 0) + 'ms')
  if (r.httpStatus) lines.push('HTTP ' + r.httpStatus + (r.contentType ? ' · ' + r.contentType : '') + ' · 上行 ' + (r.requestBytes || 0) + ' B · 响应 ' + (r.responseBytes || 0) + ' B')
  if (r.ok) {
    lines.push(r.emptyTranscript ? '转写：连接成功，但测试音返回空文本（模型可能只识别真实语音）' : '转写：已返回文本' + (r.transcriptPreview ? '（' + r.transcriptPreview + '）' : ''))
  } else {
    if (r.errorKind) lines.push('错误类型：' + r.errorKind)
    if (r.error) lines.push('错误：' + r.error)
    if (r.hint) lines.push('建议：' + r.hint)
  }
  return lines.join('\n')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    process.stdout.write('用法：node tools/asr-connection-check.js --url <http://host:port/v1> [--model Qwen3-ASR-0.6B] [--api-key-env TV_ASR_API_KEY] [--timeout-ms 12000] [--json]\n')
    return
  }
  let apiKey = ''
  if (args.apiKeyEnv) {
    const envName = String(args.apiKeyEnv || '').trim()
    if (envName && /^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) apiKey = process.env[envName] || ''
  }
  const result = await runCheck({
    url: args.url,
    model: args.model,
    timeoutMs: args.timeoutMs,
    sourceLanguage: args.sourceLanguage,
    apiKey
  })
  if (args.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  else process.stdout.write(formatHuman(result) + '\n')
  process.exitCode = result.ok ? 0 : 1
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write('外置 ASR 检查异常：' + String((error && error.message) || error) + '\n')
    process.exitCode = 1
  })
}

module.exports = { parseArgs, runCheck, formatHuman }
