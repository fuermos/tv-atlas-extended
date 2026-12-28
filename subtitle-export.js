// TV Atlas — subtitle history export helpers (1.2.10).
// Pure formatting so it can be unit-tested without Electron.
'use strict'

const EXPORT_FORMATS = new Set(['txt', 'csv', 'srt', 'vtt'])

function normalizeWhitespace(value, max) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max || 2000)
}

function sanitizeExportRecord(line) {
  if (!line || typeof line !== 'object' || line.discard === true) return null
  if (line.music === true) return null
  const original = normalizeWhitespace(line.original)
  const translation = normalizeWhitespace(line.translation)
  if (!original && !translation) return null
  const startRaw = Number(line.startMs)
  const endRaw = Number(line.endMs)
  const startMs = Number.isFinite(startRaw) ? Math.max(0, Math.round(startRaw)) : 0
  const endCandidate = Number.isFinite(endRaw) ? Math.round(endRaw) : startMs + 2000
  const endMs = Math.max(startMs + 300, endCandidate)
  return {
    startMs,
    endMs,
    language: normalizeWhitespace(line.language, 16),
    original,
    translation,
    error: normalizeWhitespace(line.error, 300)
  }
}

function sanitizeExportRecords(rawLines) {
  const input = Array.isArray(rawLines) ? rawLines : []
  const records = []
  for (const item of input) {
    const record = sanitizeExportRecord(item)
    if (record) records.push(record)
    if (records.length >= 5000) break
  }
  return records
}

function pad(value, width) {
  return String(value).padStart(width, '0')
}

function formatSrtTime(ms) {
  const total = Math.max(0, Math.round(ms))
  const hours = Math.floor(total / 3600000)
  const minutes = Math.floor((total % 3600000) / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const millis = total % 1000
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)},${pad(millis, 3)}`
}

function formatShortTime(ms) {
  const total = Math.max(0, Math.round(ms))
  const minutes = Math.floor(total / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const tenths = Math.floor((total % 1000) / 100)
  return `${pad(minutes, 2)}:${pad(seconds, 2)}.${tenths}`
}

function csvCell(value) {
  const text = String(value === undefined || value === null ? '' : value)
  if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"'
  return text
}

function srtBody(record) {
  const original = record.original
  const translation = record.translation
  if (translation && original && original !== translation) return original + '\n' + translation
  return translation || original
}

function buildSrt(records) {
  const blocks = records.map((record, index) => {
    const next = records[index + 1]
    let end = record.endMs
    if (next && end > next.startMs) end = Math.max(record.startMs + 300, next.startMs - 1)
    return `${index + 1}\n${formatSrtTime(record.startMs)} --> ${formatSrtTime(end)}\n${srtBody(record)}`
  })
  return blocks.join('\n\n') + (blocks.length ? '\n' : '')
}

function buildVtt(records) {
  const blocks = records.map((record, index) => {
    const next = records[index + 1]
    let end = record.endMs
    if (next && end > next.startMs) end = Math.max(record.startMs + 300, next.startMs - 1)
    const body = srtBody(record).replace(/-->/g, '->')
    return `${index + 1}\n${formatSrtTime(record.startMs).replace(',', '.')} --> ${formatSrtTime(end).replace(',', '.')}\n${body}`
  })
  return 'WEBVTT\n\n' + blocks.join('\n\n') + (blocks.length ? '\n' : '')
}

function formatSubtitleHistory(rawLines, format) {
  const records = sanitizeExportRecords(rawLines)
  if (!records.length) return ''
  const fmt = EXPORT_FORMATS.has(String(format || '').toLowerCase()) ? String(format).toLowerCase() : 'txt'
  if (fmt === 'csv') {
    const rows = ['time,language,original,translation']
    for (const record of records) {
      rows.push([
        formatShortTime(record.startMs),
        record.language,
        record.original,
        record.translation
      ].map(csvCell).join(','))
    }
    return '\ufeff' + rows.join('\r\n') + '\r\n'
  }
  if (fmt === 'srt') return buildSrt(records)
  if (fmt === 'vtt') return buildVtt(records)
  const blocks = records.map(record => {
    const text = srtBody(record)
    const error = record.error ? `\n[翻译失败: ${record.error}]` : ''
    return `[${formatShortTime(record.startMs)}] ${text}${error}`
  })
  return blocks.join('\n\n') + '\n'
}

function subtitleExportExtension(format) {
  const fmt = EXPORT_FORMATS.has(String(format || '').toLowerCase()) ? String(format).toLowerCase() : 'txt'
  return fmt
}

module.exports = {
  formatSubtitleHistory,
  sanitizeExportRecords,
  subtitleExportExtension
}