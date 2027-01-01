'use strict'

// Shared metadata and sanitizers for the bundled mili-tts v0.3.1 refined voices.
// This module stays dependency-free so main-process config, the worker runtime
// and unit tests can all share the exact same validation rules.

const MILI_VOICES = Object.freeze([
  Object.freeze({ id: 'suqing', label: '苏晴 · 女声（默认）', voice: 'suqing' }),
  Object.freeze({ id: 'linxi', label: '林溪 · 女声', voice: 'linxi' }),
  Object.freeze({ id: 'luchuan', label: '陆川 · 男声', voice: 'luchuan' })
])
const MILI_VOICE_IDS = new Set(MILI_VOICES.map((voice) => voice.id))
const DEFAULT_MILI_VOICE = 'suqing'
const DEFAULT_MILI_SERVER_URL = 'http://192.168.0.50:8765'
const TTS_PROVIDERS = new Set(['edge', 'system', 'mili'])

function normalizeTtsProvider(value) {
  const v = String(value === undefined || value === null ? '' : value).trim().toLowerCase()
  return TTS_PROVIDERS.has(v) ? v : 'edge'
}

function normalizeMiliMode(value) {
  return String(value === undefined || value === null ? '' : value).trim().toLowerCase() === 'local'
    ? 'local'
    : 'builtin'
}

function normalizeMiliServerUrl(value) {
  const raw = String(value === undefined || value === null ? '' : value).trim().replace(/\/+$/, '').slice(0, 500)
  if (!raw) return ''
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (parsed.username || parsed.password) return ''
    return raw
  } catch (error) {
    return ''
  }
}

function resolveMiliVoice(requested) {
  const raw = String(requested || '').trim().toLowerCase()
  return MILI_VOICE_IDS.has(raw) ? raw : DEFAULT_MILI_VOICE
}

function listMiliVoices() {
  return MILI_VOICES.map((voice) => ({ id: voice.id, label: voice.label }))
}

function miliSpeedForRate(rate) {
  const n = Number(rate)
  const clamped = Number.isFinite(n) ? Math.max(-50, Math.min(50, Math.round(n))) : 0
  return Math.round((1 + clamped / 100) * 100) / 100
}

module.exports = {
  MILI_VOICES,
  MILI_VOICE_IDS,
  DEFAULT_MILI_VOICE,
  DEFAULT_MILI_SERVER_URL,
  normalizeTtsProvider,
  normalizeMiliMode,
  normalizeMiliServerUrl,
  resolveMiliVoice,
  listMiliVoices,
  miliSpeedForRate
}
