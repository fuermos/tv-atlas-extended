'use strict'

// 1.7.0: persistent TTS phrase/audio cache. Stores synthesized audio files on
// disk plus a small JSON index (LRU + TTL + total byte budget). The store is
// intentionally Electron-free so unit tests can use a temp directory.

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const DEFAULT_MAX_BYTES = 100 * 1024 * 1024
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000
const INDEX_VERSION = 1

function normalizeTtsText(text) {
  return String(text || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
}

function ttsCacheKey(parts) {
  const p = parts || {}
  const material = [
    String(p.provider || 'edge'),
    String(p.voice || ''),
    String(Number.isFinite(Number(p.rate)) ? Math.round(Number(p.rate)) : 0),
    String(p.targetLanguage || 'zh-Hans'),
    normalizeTtsText(p.text)
  ].join('\u001f')
  return crypto.createHash('sha256').update(material).digest('hex')
}

class TtsCacheStore {
  constructor(options) {
    const opts = options || {}
    if (!opts.dir) throw new Error('TtsCacheStore requires a cache directory')
    this.dir = opts.dir
    this.indexFile = path.join(this.dir, 'index.json')
    this.maxBytes = Number.isFinite(Number(opts.maxBytes)) && Number(opts.maxBytes) > 0
      ? Math.round(Number(opts.maxBytes))
      : DEFAULT_MAX_BYTES
    this.ttlMs = Number.isFinite(Number(opts.ttlMs)) ? Math.max(0, Number(opts.ttlMs)) : DEFAULT_TTL_MS
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now()
    this.entries = Object.create(null)
    this.counters = { hits: 0, misses: 0, writes: 0, evictions: 0, expired: 0 }
    this._flushTimer = null
    this._load()
  }

  _load() {
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      if (!fs.existsSync(this.indexFile)) return
      const raw = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'))
      if (!raw || raw.version !== INDEX_VERSION || !raw.entries) return
      if (raw.counters && typeof raw.counters === 'object') {
        this.counters = Object.assign({ hits: 0, misses: 0, writes: 0, evictions: 0, expired: 0 }, raw.counters)
      }
      for (const [key, entry] of Object.entries(raw.entries)) {
        if (!entry || !entry.file) continue
        const filePath = path.join(this.dir, path.basename(entry.file))
        if (!fs.existsSync(filePath)) continue
        this.entries[key] = entry
      }
      this._prune(false)
    } catch (error) {
      this.entries = Object.create(null)
    }
  }

  _scheduleFlush() {
    if (this._flushTimer) return
    this._flushTimer = setTimeout(() => {
      this._flushTimer = null
      try { this.flush() } catch (error) { /* cache index write failure is non-fatal */ }
    }, 800)
    if (typeof this._flushTimer.unref === 'function') this._flushTimer.unref()
  }

  flush() {
    if (this._flushTimer) {
      clearTimeout(this._flushTimer)
      this._flushTimer = null
    }
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      const payload = JSON.stringify({
        version: INDEX_VERSION,
        updatedAt: this.now(),
        maxBytes: this.maxBytes,
        counters: this.counters,
        entries: this.entries
      })
      const tmp = this.indexFile + '.tmp'
      fs.writeFileSync(tmp, payload, 'utf8')
      fs.renameSync(tmp, this.indexFile)
    } catch (error) {
      // best effort only
    }
  }

  _prune(persist) {
    const now = this.now()
    let changed = false
    let total = 0
    const alive = []
    for (const [key, entry] of Object.entries(this.entries)) {
      const expired = this.ttlMs > 0 && entry.lastUsedAt && (now - entry.lastUsedAt) > this.ttlMs
      const missing = !entry.file || !fs.existsSync(path.join(this.dir, entry.file))
      if (expired || missing) {
        delete this.entries[key]
        if (expired) this.counters.expired += 1
        if (!missing) {
          try { fs.unlinkSync(path.join(this.dir, entry.file)) } catch (error) { /* ignore */ }
        }
        changed = true
        continue
      }
      total += Number(entry.bytes) || 0
      alive.push([key, entry])
    }
    if (total > this.maxBytes) {
      alive.sort((a, b) => (a[1].lastUsedAt || 0) - (b[1].lastUsedAt || 0))
      for (const [key, entry] of alive) {
        if (total <= this.maxBytes) break
        const bytes = Number(entry.bytes) || 0
        delete this.entries[key]
        total -= bytes
        this.counters.evictions += 1
        changed = true
        try { fs.unlinkSync(path.join(this.dir, path.basename(entry.file))) } catch (error) { /* ignore */ }
      }
    }
    if (changed && persist !== false) this._scheduleFlush()
    return changed
  }

  normalizeText(text) {
    return normalizeTtsText(text)
  }

  keyFor(parts) {
    return ttsCacheKey(parts)
  }

  getStats() {
    let bytes = 0
    const entries = Object.values(this.entries)
    for (const entry of entries) bytes += Number(entry.bytes) || 0
    const lookups = this.counters.hits + this.counters.misses
    return {
      entries: entries.length,
      bytes,
      maxBytes: this.maxBytes,
      ttlDays: this.ttlMs > 0 ? Math.round(this.ttlMs / 86400000) : 0,
      hits: this.counters.hits,
      misses: this.counters.misses,
      hitRate: lookups > 0 ? this.counters.hits / lookups : 0,
      writes: this.counters.writes,
      evictions: this.counters.evictions,
      expired: this.counters.expired
    }
  }

  async get(key) {
    const entry = this.entries[key]
    if (!entry) {
      this.counters.misses += 1
      this._scheduleFlush()
      return null
    }
    const filePath = path.join(this.dir, path.basename(entry.file))
    try {
      const buffer = await fs.promises.readFile(filePath)
      entry.hits = (entry.hits || 0) + 1
      entry.lastUsedAt = this.now()
      this.counters.hits += 1
      this._scheduleFlush()
      return { buffer, meta: Object.assign({}, entry) }
    } catch (error) {
      delete this.entries[key]
      this.counters.misses += 1
      this._scheduleFlush()
      return null
    }
  }

  async put(key, buffer, meta) {
    if (!key || !buffer || !buffer.length) return false
    const bytes = buffer.length
    if (bytes > this.maxBytes) return false
    const entry = {
      file: `${key}.mp3`,
      bytes,
      text: String((meta && meta.text) || '').slice(0, 500),
      provider: String((meta && meta.provider) || 'edge'),
      voice: String((meta && meta.voice) || ''),
      rate: Number.isFinite(Number(meta && meta.rate)) ? Math.round(Number(meta.rate)) : 0,
      targetLanguage: String((meta && meta.targetLanguage) || 'zh-Hans'),
      durationMs: Number.isFinite(Number(meta && meta.durationMs)) ? Math.round(Number(meta.durationMs)) : 0,
      hits: 0,
      createdAt: this.now(),
      lastUsedAt: this.now()
    }
    try {
      await fs.promises.mkdir(this.dir, { recursive: true })
      const target = path.join(this.dir, entry.file)
      const tmp = target + '.tmp'
      await fs.promises.writeFile(tmp, buffer)
      await fs.promises.rename(tmp, target)
    } catch (error) {
      return false
    }
    this.entries[key] = entry
    this.counters.writes += 1
    this._prune(false)
    this._scheduleFlush()
    return true
  }

  async clear() {
    const count = Object.keys(this.entries).length
    try {
      const files = await fs.promises.readdir(this.dir)
      for (const name of files) {
        if (name.endsWith('.mp3') || name.endsWith('.mp3.tmp') || name === 'index.json' || name === 'index.json.tmp') {
          try { await fs.promises.unlink(path.join(this.dir, name)) } catch (error) { /* ignore */ }
        }
      }
    } catch (error) { /* directory may not exist yet */ }
    this.entries = Object.create(null)
    this.flush()
    return count
  }
}

module.exports = {
  TtsCacheStore,
  ttsCacheKey,
  normalizeTtsText,
  DEFAULT_MAX_BYTES,
  DEFAULT_TTL_MS
}