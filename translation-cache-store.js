// TV Atlas — translation cache: in-memory LRU + persistent SQLite KV + optional Redis.
// Electron 45 bundles Node 24 + SQLite 3.54 so `node:sqlite` needs no native rebuild.
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const DEFAULT_MEMORY_LIMIT = 512
const DEFAULT_SQLITE_MAX_ENTRIES = 50000
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000
const DEFAULT_MAX_BYTES = 50 * 1024 * 1024
const MAINTENANCE_EVERY_WRITES = 64
const REDIS_PREFIX = 'tvatlas:tr:v1:'
const REDIS_TIMEOUT_MS = 180
const REDIS_RETRY_MS = 30000
const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS translation_cache (
  key TEXT PRIMARY KEY,
  source_norm TEXT NOT NULL,
  source_text TEXT NOT NULL,
  translation TEXT NOT NULL,
  model TEXT NOT NULL,
  base_url TEXT NOT NULL,
  target_lang TEXT NOT NULL,
  prompt_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_hit_at INTEGER NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_translation_cache_last_hit
  ON translation_cache(last_hit_at);
`

function createTranslationCache(maxEntries) {
  const limit = Number.isFinite(maxEntries) && maxEntries > 0
    ? Math.floor(maxEntries)
    : DEFAULT_MEMORY_LIMIT
  const store = new Map()
  return {
    get(key) {
      if (!key || !store.has(key)) return ''
      const value = store.get(key)
      store.delete(key)
      store.set(key, value)
      return value
    },
    set(key, value) {
      const text = String(value || '').trim()
      if (!key || !text) return
      if (store.has(key)) store.delete(key)
      store.set(key, text)
      while (store.size > limit) {
        const oldest = store.keys().next().value
        store.delete(oldest)
      }
    },
    has(key) {
      return Boolean(key) && store.has(key)
    },
    clear() {
      store.clear()
    },
    get size() {
      return store.size
    }
  }
}

function resolveDatabaseSync(injected) {
  if (injected) return injected
  try {
    const sqlite = require('node:sqlite')
    return sqlite && sqlite.DatabaseSync ? sqlite.DatabaseSync : null
  } catch (error) {
    return null
  }
}

function safeFileSize(filePath) {
  try {
    return fs.statSync(filePath).size
  } catch (error) {
    return 0
  }
}

function sqliteFileBytes(dbPath) {
  return safeFileSize(dbPath) + safeFileSize(dbPath + '-wal') + safeFileSize(dbPath + '-shm')
}

function createSqliteStore(options) {
  const opts = options || {}
  const dbPath = opts.dbPath
  const DatabaseSync = resolveDatabaseSync(opts.DatabaseSync)
  if (!dbPath || !DatabaseSync) return null
  const maxEntries = Number.isFinite(opts.maxEntries) && opts.maxEntries > 0
    ? Math.floor(opts.maxEntries)
    : DEFAULT_SQLITE_MAX_ENTRIES
  const ttlMs = Number.isFinite(opts.ttlMs) && opts.ttlMs >= 0 ? opts.ttlMs : DEFAULT_TTL_MS
  const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : DEFAULT_MAX_BYTES
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const log = typeof opts.log === 'function' ? opts.log : () => {}

  let db = null
  let stmts = null
  let writes = 0

  function moveAsideDbFiles() {
    const stamp = Date.now()
    for (const suffix of ['', '-wal', '-shm']) {
      const source = dbPath + suffix
      try {
        if (fs.existsSync(source)) fs.renameSync(source, `${source}.corrupt-${stamp}`)
      } catch (error) { /* preserve best effort */ }
    }
  }

  function open() {
    try {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    } catch (error) { /* open will surface the real error */ }
    // If the main file is not a SQLite database, move it (and its sidecars) aside before
    // opening so SQLite cannot silently discard the WAL/SHM evidence for us.
    try {
      if (fs.existsSync(dbPath)) {
        const stat = fs.statSync(dbPath)
        const header = Buffer.alloc(16)
        let bytes = 0
        if (stat.size > 0) {
          const fd = fs.openSync(dbPath, 'r')
          try { bytes = fs.readSync(fd, header, 0, 16, 0) } finally { fs.closeSync(fd) }
        }
        const validHeader = stat.size === 0 || (bytes === 16 && header.toString('utf8') === 'SQLite format 3\u0000')
        if (!validHeader) {
          log('translation cache sqlite init failed: invalid database header')
          moveAsideDbFiles()
        }
      }
    } catch (error) { /* let the real open attempt report failures */ }
    try {
      db = new DatabaseSync(dbPath)
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA synchronous = NORMAL')
      db.exec('PRAGMA busy_timeout = 3000')
      db.exec(SQLITE_SCHEMA)
      stmts = {
        get: db.prepare('SELECT translation, source_norm FROM translation_cache WHERE key = ?'),
        touch: db.prepare('UPDATE translation_cache SET last_hit_at = ?, hit_count = hit_count + 1 WHERE key = ?'),
        set: db.prepare(`
          INSERT INTO translation_cache
            (key, source_norm, source_text, translation, model, base_url, target_lang, prompt_version, created_at, last_hit_at, hit_count)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
          ON CONFLICT(key) DO UPDATE SET
            source_norm = excluded.source_norm,
            source_text = excluded.source_text,
            translation = excluded.translation,
            model = excluded.model,
            base_url = excluded.base_url,
            target_lang = excluded.target_lang,
            prompt_version = excluded.prompt_version,
            last_hit_at = excluded.last_hit_at
        `),
        count: db.prepare('SELECT COUNT(*) AS n FROM translation_cache'),
        hitStats: db.prepare(`
          SELECT COALESCE(SUM(hit_count), 0) AS hits,
                 COALESCE(SUM(CASE WHEN hit_count > 0 THEN 1 ELSE 0 END), 0) AS hit_rows
          FROM translation_cache
        `),
        clear: db.prepare('DELETE FROM translation_cache'),
        recent: db.prepare(`
          SELECT key, translation FROM translation_cache
          ORDER BY last_hit_at DESC, created_at DESC
          LIMIT ?
        `),
        deleteExpired: db.prepare('DELETE FROM translation_cache WHERE last_hit_at < ?'),
        trimEntries: db.prepare(`
          DELETE FROM translation_cache
          WHERE key NOT IN (
            SELECT key FROM translation_cache
            ORDER BY last_hit_at DESC, created_at DESC
            LIMIT ?
          )
        `),
        trimOldest: db.prepare(`
          DELETE FROM translation_cache
          WHERE key IN (
            SELECT key FROM translation_cache
            ORDER BY last_hit_at ASC, created_at ASC
            LIMIT ?
          )
        `)
      }
      return true
    } catch (error) {
      try { if (db) db.close() } catch (closeError) { /* ignore */ }
      db = null
      stmts = null
      // Preserve a corrupt file (and its WAL sidecars) for diagnosis instead of deleting user data.
      moveAsideDbFiles()
      log(`translation cache sqlite init failed: ${(error && error.message) || error}`)
      return false
    }
  }

  if (!open()) {
    // One retry after moving aside a corrupt database.
    if (!open()) return null
  }

  function countEntries() {
    try {
      const row = stmts.count.get()
      return Number(row && row.n) || 0
    } catch (error) {
      return 0
    }
  }

  function maintenance() {
    try {
      if (ttlMs > 0) stmts.deleteExpired.run(now() - ttlMs)
      stmts.trimEntries.run(maxEntries)
      if (sqliteFileBytes(dbPath) > maxBytes) {
        const total = countEntries()
        let guard = 0
        while (total > 0 && sqliteFileBytes(dbPath) > maxBytes && guard < 50) {
          stmts.trimOldest.run(Math.max(100, Math.ceil(countEntries() * 0.1)))
          try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch (error) { /* ignore */ }
          guard += 1
        }
      }
    } catch (error) {
      log(`translation cache sqlite maintenance failed: ${(error && error.message) || error}`)
    }
  }

  return {
    kind: 'sqlite',
    get(key, sourceNorm) {
      if (!key) return ''
      try {
        const row = stmts.get.get(key)
        if (!row) return ''
        if (sourceNorm && row.source_norm && String(row.source_norm) !== String(sourceNorm)) return ''
        const value = String(row.translation || '')
        if (!value) return ''
        try { stmts.touch.run(now(), key) } catch (error) { /* touch is best effort */ }
        return value
      } catch (error) {
        log(`translation cache sqlite get failed: ${(error && error.message) || error}`)
        return ''
      }
    },
    set(key, value, meta) {
      if (!key || !value) return false
      try {
        const info = meta || {}
        const ts = now()
        stmts.set.run(
          String(key),
          String(info.sourceNorm || ''),
          String(info.sourceText || ''),
          String(value),
          String(info.model || ''),
          String(info.baseUrl || ''),
          String(info.targetLang || ''),
          Number.isFinite(Number(info.promptVersion)) ? Number(info.promptVersion) : 1,
          ts,
          ts
        )
        writes += 1
        if (writes % MAINTENANCE_EVERY_WRITES === 0) maintenance()
        return true
      } catch (error) {
        log(`translation cache sqlite set failed: ${(error && error.message) || error}`)
        return false
      }
    },
    clear() {
      try {
        const removed = countEntries()
        stmts.clear.run()
        try { db.exec('VACUUM') } catch (error) { /* ignore */ }
        try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch (error) { /* ignore */ }
        return removed
      } catch (error) {
        log(`translation cache sqlite clear failed: ${(error && error.message) || error}`)
        return 0
      }
    },
    recent(limit) {
      try {
        const n = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : DEFAULT_MEMORY_LIMIT
        const rows = stmts.recent.all(n)
        if (!Array.isArray(rows)) return []
        return rows
          .map(row => ({ key: String(row.key || ''), translation: String(row.translation || '').trim() }))
          .filter(row => row.key && row.translation)
      } catch (error) {
        log(`translation cache sqlite recent failed: ${(error && error.message) || error}`)
        return []
      }
    },
    stats() {
      const entries = countEntries()
      let cumulativeHits = 0
      let hitRows = 0
      try {
        const row = stmts.hitStats.get()
        cumulativeHits = Number(row && row.hits) || 0
        hitRows = Number(row && row.hit_rows) || 0
      } catch (error) { /* stats must never fail the UI */ }
      return { entries, fileBytes: sqliteFileBytes(dbPath), cumulativeHits, hitRows, maxEntries, ttlMs, maxBytes }
    },
    maintenance,
    close() {
      try { if (db) db.close() } catch (error) { /* ignore */ }
      db = null
      stmts = null
    }
  }
}

function withTimeout(promise, ms, fallback) {
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms)
    if (timer && typeof timer.unref === 'function') timer.unref()
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  }).catch(error => {
    if (typeof fallback === 'function') return fallback(error)
    throw error
  })
}

function createRedisStore(options) {
  const opts = options || {}
  const url = String(opts.url || '').trim()
  if (!url) return null
  const prefix = opts.prefix || REDIS_PREFIX
  const ttlSeconds = Number.isFinite(opts.ttlSeconds) && opts.ttlSeconds > 0
    ? Math.floor(opts.ttlSeconds)
    : Math.floor(DEFAULT_TTL_MS / 1000)
  const log = typeof opts.log === 'function' ? opts.log : () => {}
  const injectedCtor = opts.RedisCtor || null

  let client = null
  let unavailableUntil = 0
  let lastError = ''
  let closed = false

  function getCtor() {
    if (injectedCtor) return injectedCtor
    try {
      const mod = require('ioredis')
      return mod && (mod.default || mod)
    } catch (error) {
      lastError = 'ioredis 未安装'
      return null
    }
  }

  function redisKey(key) {
    const digest = crypto.createHash('sha256').update(String(key)).digest('hex')
    return prefix + digest
  }

  function disposeClient() {
    if (!client) return
    const old = client
    client = null
    try {
      if (typeof old.disconnect === 'function') old.disconnect()
      else if (typeof old.quit === 'function') old.quit().catch(() => {})
    } catch (error) { /* ignore */ }
  }

  function ensureClient() {
    if (closed) throw new Error('redis store closed')
    if (client) return client
    const Ctor = getCtor()
    if (!Ctor) throw new Error(lastError || 'ioredis unavailable')
    client = new Ctor(url, {
      lazyConnect: true,
      enableOfflineQueue: true,
      maxRetriesPerRequest: 0,
      connectTimeout: 800,
      commandTimeout: 300,
      retryStrategy: () => null
    })
    if (client && typeof client.on === 'function') {
      client.on('error', error => {
        lastError = (error && error.message) || String(error)
      })
      client.on('ready', () => {
        lastError = ''
        unavailableUntil = 0
      })
    }
    return client
  }

  async function readyClient() {
    const c = ensureClient()
    const status = c.status || 'ready'
    if (status === 'end') {
      disposeClient()
      return readyClient()
    }
    if (status === 'wait' && typeof c.connect === 'function') {
      await c.connect()
    }
    return c
  }

  function markFailure(error) {
    lastError = (error && error.message) || String(error)
    unavailableUntil = Date.now() + REDIS_RETRY_MS
    disposeClient()
  }

  return {
    kind: 'redis',
    async get(key) {
      if (!key || closed) return ''
      if (Date.now() < unavailableUntil) return ''
      try {
        const c = await readyClient()
        const raw = await withTimeout(c.get(redisKey(key)), REDIS_TIMEOUT_MS)
        return raw ? String(raw) : ''
      } catch (error) {
        markFailure(error)
        return ''
      }
    },
    async set(key, value) {
      if (!key || !value || closed) return false
      if (Date.now() < unavailableUntil) return false
      try {
        const c = await readyClient()
        const target = redisKey(key)
        const result = ttlSeconds > 0
          ? await withTimeout(c.set(target, String(value), 'EX', ttlSeconds), REDIS_TIMEOUT_MS)
          : await withTimeout(c.set(target, String(value)), REDIS_TIMEOUT_MS)
        return result === 'OK' || result === true
      } catch (error) {
        markFailure(error)
        return false
      }
    },
    async clear() {
      if (closed) return 0
      try {
        const c = await readyClient()
        let cursor = '0'
        let removed = 0
        let guard = 0
        do {
          const result = await withTimeout(c.scan(cursor, 'MATCH', prefix + '*', 'COUNT', 200), 600)
          const next = Array.isArray(result) ? String(result[0]) : '0'
          const keys = Array.isArray(result) && Array.isArray(result[1]) ? result[1] : []
          if (keys.length && typeof c.del === 'function') {
            const n = await withTimeout(c.del(...keys), 600)
            removed += Number(n) || keys.length
          }
          cursor = next
          guard += 1
        } while (cursor !== '0' && guard < 1000)
        return removed
      } catch (error) {
        markFailure(error)
        return 0
      }
    },
    stats() {
      return {
        configured: true,
        connected: Boolean(client && client.status === 'ready' && Date.now() >= unavailableUntil),
        error: lastError,
        prefix,
        ttlSeconds
      }
    },
    close() {
      closed = true
      disposeClient()
    }
  }
}

function createTranslationCacheManager(options) {
  const opts = options || {}
  const dataDir = opts.dataDir || ''
  const getConfig = typeof opts.getConfig === 'function' ? opts.getConfig : () => ({})
  const log = typeof opts.log === 'function' ? opts.log : () => {}
  const memoryLimit = opts.memoryLimit || DEFAULT_MEMORY_LIMIT
  const ttlMs = Number.isFinite(opts.ttlMs) && opts.ttlMs >= 0 ? opts.ttlMs : DEFAULT_TTL_MS
  const maxBytes = opts.maxBytes || DEFAULT_MAX_BYTES
  const sqliteMaxEntries = opts.maxEntries || DEFAULT_SQLITE_MAX_ENTRIES
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const dbPath = opts.dbPath || (dataDir ? path.join(dataDir, 'translation-cache.sqlite') : '')
  const memory = createTranslationCache(memoryLimit)
  const hits = { memory: 0, sqlite: 0, redis: 0 }
  let misses = 0
  let writes = 0
  let closed = false
  let sqlite = null
  let sqliteUnavailable = false
  let sqliteErrorLogged = false
  let redisHolder = null

  function readConfig() {
    const cfg = getConfig()
    return cfg && typeof cfg === 'object' ? cfg : {}
  }

  function backendOf(cfg) {
    const value = String((cfg && cfg.cacheBackend) || 'sqlite').toLowerCase()
    return value === 'memory' || value === 'redis' || value === 'sqlite' ? value : 'sqlite'
  }

  function ensureSqlite() {
    if (closed || sqliteUnavailable || !dbPath) return null
    if (sqlite) return sqlite
    sqlite = createSqliteStore({
      dbPath,
      DatabaseSync: opts.DatabaseSync,
      maxEntries: sqliteMaxEntries,
      ttlMs,
      maxBytes,
      now,
      log
    })
    if (!sqlite) {
      sqliteUnavailable = true
      if (!sqliteErrorLogged) {
        sqliteErrorLogged = true
        log('translation cache sqlite unavailable; fallback to memory')
      }
    } else {
      sqlite.maintenance()
    }
    return sqlite
  }

  function disposeRedis() {
    if (!redisHolder) return
    try { redisHolder.store.close() } catch (error) { /* ignore */ }
    redisHolder = null
  }

  function ensureRedis(cfg) {
    if (closed || backendOf(cfg) !== 'redis') return null
    const url = String((cfg && cfg.redisUrl) || '').trim()
    if (!url) return null
    if (redisHolder && redisHolder.url === url) return redisHolder.store
    disposeRedis()
    const store = createRedisStore({
      url,
      prefix: opts.redisPrefix || REDIS_PREFIX,
      ttlSeconds: Math.floor(ttlMs / 1000),
      log,
      RedisCtor: opts.RedisCtor
    })
    if (!store) return null
    redisHolder = { url, store }
    return store
  }

  function syncConfig(cfg) {
    if (backendOf(cfg) !== 'redis') disposeRedis()
    else ensureRedis(cfg)
  }

  return {
    async lookup(key, sourceNorm, cfgIn, optsIn) {
      if (!key || closed) return null
      const cfg = cfgIn || readConfig()
      const opts = optsIn && typeof optsIn === 'object' ? optsIn : {}
      const memoryOnly = opts.memoryOnly === true
      syncConfig(cfg)
      const cached = memory.get(key)
      if (cached) {
        hits.memory += 1
        return { translation: cached, layer: 'memory' }
      }
      if (memoryOnly) {
        misses += 1
        return null
      }
      const backend = backendOf(cfg)
      if (backend === 'redis') {
        const rs = ensureRedis(cfg)
        if (rs) {
          const value = await rs.get(key)
          if (value) {
            hits.redis += 1
            memory.set(key, value)
            return { translation: value, layer: 'redis' }
          }
        }
        // Redis configured but down/empty: still fall through to local SQLite.
      }
      if (backend !== 'memory') {
        const ss = ensureSqlite()
        if (ss) {
          const value = ss.get(key, sourceNorm)
          if (value) {
            hits.sqlite += 1
            memory.set(key, value)
            return { translation: value, layer: 'sqlite' }
          }
        }
      }
      misses += 1
      return null
    },
    async store(key, translation, meta, cfgIn, optsIn) {
      if (!key || closed) return false
      const value = String(translation || '').trim()
      if (!value) return false
      const cfg = cfgIn || readConfig()
      const opts = optsIn && typeof optsIn === 'object' ? optsIn : {}
      syncConfig(cfg)
      memory.set(key, value)
      if (opts.memoryOnly === true) return true
      const backend = backendOf(cfg)
      if (backend === 'memory') return true
      // Memory always stored the value; SQLite/Redis failures still count as a partial success.
      let stored = true
      const ss = ensureSqlite()
      if (ss) {
        if (!ss.set(key, value, meta)) stored = false
        else writes += 1
      }
      if (backend === 'redis') {
        const rs = ensureRedis(cfg)
        if (rs) {
          const ok = await rs.set(key, value)
          if (ok) {
            stored = true
            writes += 1
          }
        }
      }
      return stored
    },
    async warm(cfgIn, limit) {
      if (closed) return { loaded: 0, memoryEntries: memory.size }
      const cfg = cfgIn || readConfig()
      const backend = backendOf(cfg)
      if (backend === 'memory') return { loaded: 0, memoryEntries: memory.size }
      const ss = ensureSqlite()
      if (!ss) return { loaded: 0, memoryEntries: memory.size }
      const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : memoryLimit
      const rows = ss.recent(Math.min(max, memoryLimit))
      let loaded = 0
      for (const row of rows) {
        if (memory.has(row.key)) continue
        memory.set(row.key, row.translation)
        loaded += 1
      }
      return { loaded, memoryEntries: memory.size }
    },
    async clear(cfgIn) {
      const cfg = cfgIn || readConfig()
      syncConfig(cfg)
      memory.clear()
      let sqliteRemoved = 0
      const ss = ensureSqlite()
      if (ss) sqliteRemoved = ss.clear()
      let redisRemoved = 0
      if (redisHolder) redisRemoved = await redisHolder.store.clear()
      hits.memory = 0
      hits.sqlite = 0
      hits.redis = 0
      misses = 0
      writes = 0
      return { sqliteRemoved, redisRemoved }
    },
    async stats(cfgIn) {
      const cfg = cfgIn || readConfig()
      syncConfig(cfg)
      const requested = backendOf(cfg)
      const ss = requested === 'memory' ? null : ensureSqlite()
      const ssStats = ss ? ss.stats() : null
      const redisStats = redisHolder ? redisHolder.store.stats() : {
        configured: Boolean(String(cfg.redisUrl || '').trim()),
        connected: false,
        error: '',
        prefix: opts.redisPrefix || REDIS_PREFIX,
        ttlSeconds: Math.floor(ttlMs / 1000)
      }
      let effective = requested
      if (requested === 'sqlite' && !ss) effective = 'memory'
      return {
        backend: requested,
        effective,
        memoryEntries: memory.size,
        sqlite: ssStats,
        redis: redisStats,
        hits: { ...hits },
        misses,
        writes,
        memoryLimit,
        ttlMs,
        maxEntries: sqliteMaxEntries,
        maxBytes
      }
    },
    getMemoryCache() {
      return memory
    },
    close() {
      closed = true
      disposeRedis()
      if (sqlite) {
        try { sqlite.close() } catch (error) { /* ignore */ }
        sqlite = null
      }
    }
  }
}

module.exports = {
  DEFAULT_MEMORY_LIMIT,
  DEFAULT_SQLITE_MAX_ENTRIES,
  DEFAULT_TTL_MS,
  DEFAULT_MAX_BYTES,
  REDIS_PREFIX,
  REDIS_TIMEOUT_MS,
  REDIS_RETRY_MS,
  createTranslationCache,
  createSqliteStore,
  createRedisStore,
  createTranslationCacheManager
}