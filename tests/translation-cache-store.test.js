'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const {
  createSqliteStore,
  createTranslationCacheManager
} = require('../translation-cache-store')
const {
  translationCacheKey,
  TRANSLATION_TARGET_LANG,
  TRANSLATION_PROMPT_VERSION
} = require('../subtitle')

function makeTmpDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `tv-atlas-cache-${name}-`))
}

function removeDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { /* ignore */ }
}

function sampleMeta(extra) {
  return {
    sourceNorm: 'hello world',
    sourceText: 'Hello, world!',
    model: 'hy-mt2-1.8b',
    baseUrl: 'http://127.0.0.1:1234/v1',
    targetLang: TRANSLATION_TARGET_LANG,
    promptVersion: TRANSLATION_PROMPT_VERSION,
    ...(extra || {})
  }
}

function cacheKeyFor(baseUrl, model, text, glossaryHash) {
  return translationCacheKey({ baseUrl, model }, text, glossaryHash)
}

test('1.2.8 cache key is v3 and varies by endpoint, model, glossary hash, prompt version and normalized text', () => {
  assert.equal(TRANSLATION_TARGET_LANG, 'zh-Hans')
  assert.equal(TRANSLATION_PROMPT_VERSION, 2)
  const base = cacheKeyFor('http://127.0.0.1:1234/v1/', 'hy-mt2-1.8b', '  Hello   world!  ')
  assert.ok(base.startsWith('v3|zh-Hans|p2|http://127.0.0.1:1234/v1|hy-mt2-1.8b|gnone|'))
  const same = cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt2-1.8b', 'Hello world!')
  assert.equal(base, same)
  const otherModel = cacheKeyFor('http://127.0.0.1:1234/v1', 'qwen4-35b-a3b', 'Hello world!')
  assert.notEqual(base, otherModel)
  const otherUrl = cacheKeyFor('http://10.0.0.5:8003/v1', 'hy-mt2-1.8b', 'Hello world!')
  assert.notEqual(base, otherUrl)
  const otherText = cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt2-1.8b', 'Hello there!')
  assert.notEqual(base, otherText)
  const glossaryA = cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt2-1.8b', 'Hello world!', 'abc123')
  const glossaryB = cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt2-1.8b', 'Hello world!', 'def456')
  assert.ok(glossaryA.includes('|gabc123|'))
  assert.notEqual(base, glossaryA)
  assert.notEqual(glossaryA, glossaryB)
  assert.equal(
    cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt2-1.8b', '５０％！'),
    cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt2-1.8b', '50%!')
  )
})

test('1.2.4 sqlite store persists entries across reopen and guards source_norm collisions', () => {
  const dir = makeTmpDir('persist')
  const dbPath = path.join(dir, 'translation-cache.sqlite')
  const first = createSqliteStore({ dbPath })
  assert.ok(first, 'sqlite store should open with node:sqlite')
  const key = 'v2|zh-Hans|p1|http://127.0.0.1:1234/v1|hy-mt2-1.8b|hello'
  assert.equal(first.set(key, '你好', sampleMeta()), true)
  assert.equal(first.get(key, 'hello world'), '你好')
  assert.equal(first.get(key, 'different source'), '', 'source_norm mismatch must not hit')
  assert.equal(first.stats().entries, 1)
  assert.equal(first.stats().cumulativeHits, 1)
  assert.equal(first.stats().hitRows, 1)
  first.close()

  const second = createSqliteStore({ dbPath })
  assert.ok(second, 'sqlite store should reopen')
  assert.equal(second.get(key, 'hello world'), '你好')
  assert.equal(second.get(key, 'other'), '')
  second.close()
  removeDir(dir)
})

test('1.2.4 manager reuses persisted sqlite cache after a process-like restart', async () => {
  const dir = makeTmpDir('restart')
  const cfg = () => ({ cacheBackend: 'sqlite', redisUrl: '' })
  const key = cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt2-1.8b', 'Good evening from Tokyo.')
  const meta = sampleMeta({
    sourceNorm: 'good evening from tokyo.',
    sourceText: 'Good evening from Tokyo.'
  })

  const a = createTranslationCacheManager({ dataDir: dir, getConfig: cfg })
  assert.equal(await a.lookup(key, meta.sourceNorm), null)
  assert.equal(await a.store(key, '晚上好，来自东京。', meta), true)
  a.close()

  const b = createTranslationCacheManager({ dataDir: dir, getConfig: cfg })
  const hit = await b.lookup(key, meta.sourceNorm)
  assert.deepEqual(hit, { translation: '晚上好，来自东京。', layer: 'sqlite' })
  const memHit = await b.lookup(key, meta.sourceNorm)
  assert.deepEqual(memHit, { translation: '晚上好，来自东京。', layer: 'memory' })
  const stats = await b.stats()
  assert.equal(stats.backend, 'sqlite')
  assert.equal(stats.effective, 'sqlite')
  assert.equal(stats.hits.sqlite, 1)
  assert.equal(stats.hits.memory, 1)
  assert.equal(stats.sqlite.entries, 1)
  assert.equal(stats.sqlite.cumulativeHits, 1)
  assert.equal(stats.sqlite.hitRows, 1)
  assert.ok(stats.sqlite.fileBytes > 0)
  assert.ok(stats.memoryEntries >= 1)
  b.close()
  removeDir(dir)
})

test('1.3.1 manager warm preloads recent sqlite rows into memory before the first lookup', async () => {
  const dir = makeTmpDir('warm')
  const cfg = () => ({ cacheBackend: 'sqlite', redisUrl: '' })
  const keyA = cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt3-1.8b', 'Warm cache line A.')
  const keyB = cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt3-1.8b', 'Warm cache line B.')
  const metaA = sampleMeta({ sourceNorm: 'warm cache line a.', sourceText: 'Warm cache line A.' })
  const metaB = sampleMeta({ sourceNorm: 'warm cache line b.', sourceText: 'Warm cache line B.' })

  const a = createTranslationCacheManager({ dataDir: dir, getConfig: cfg })
  assert.equal(await a.store(keyA, '温缓存 A', metaA), true)
  assert.equal(await a.store(keyB, '温缓存 B', metaB), true)
  a.close()

  const b = createTranslationCacheManager({ dataDir: dir, getConfig: cfg })
  const warmed = await b.warm(cfg(), 512)
  assert.equal(warmed.loaded, 2)
  assert.equal(warmed.memoryEntries, 2)
  const statsBefore = await b.stats()
  assert.equal(statsBefore.memoryEntries, 2)
  assert.equal(statsBefore.hits.sqlite, 0)
  assert.equal(statsBefore.hits.memory, 0)
  assert.deepEqual(await b.lookup(keyA, metaA.sourceNorm), { translation: '温缓存 A', layer: 'memory' })
  assert.deepEqual(await b.lookup(keyB, metaB.sourceNorm), { translation: '温缓存 B', layer: 'memory' })
  const statsAfter = await b.stats()
  assert.equal(statsAfter.hits.memory, 2)
  assert.equal(statsAfter.hits.sqlite, 0)
  b.close()

  const c = createTranslationCacheManager({
    dataDir: dir,
    getConfig: () => ({ cacheBackend: 'memory', redisUrl: '' })
  })
  assert.equal((await c.warm({ cacheBackend: 'memory' }, 512)).loaded, 0)
  c.close()
  removeDir(dir)
})

test('1.2.8 memoryOnly store/lookup keeps drafts and fragments out of persistent sqlite', async () => {
  const dir = makeTmpDir('memory-only')
  const cfg = () => ({ cacheBackend: 'sqlite', redisUrl: '' })
  const key = cacheKeyFor('http://127.0.0.1:1234/v1', 'hy-mt2-1.8b', 'draft fragment')
  const meta = sampleMeta({ sourceNorm: 'draftfragment', sourceText: 'draft fragment' })
  const a = createTranslationCacheManager({ dataDir: dir, getConfig: cfg })
  assert.equal(await a.store(key, '草稿译文', meta, undefined, { memoryOnly: true }), true)
  const statsA = await a.stats()
  assert.equal(statsA.sqlite.entries, 0)
  assert.equal((await a.lookup(key, meta.sourceNorm, undefined, { memoryOnly: true })).layer, 'memory')
  a.close()

  const b = createTranslationCacheManager({ dataDir: dir, getConfig: cfg })
  assert.equal(await b.lookup(key, meta.sourceNorm, undefined, { memoryOnly: true }), null)

  // A persisted entry is readable normally, but memoryOnly lookups must not touch sqlite.
  await b.store(key, '最终译文', meta)
  assert.equal((await b.stats()).sqlite.entries, 1)
  b.close()
  const c = createTranslationCacheManager({ dataDir: dir, getConfig: cfg })
  assert.equal(await c.lookup(key, meta.sourceNorm, undefined, { memoryOnly: true }), null)
  assert.deepEqual(await c.lookup(key, meta.sourceNorm), { translation: '最终译文', layer: 'sqlite' })
  c.close()
  removeDir(dir)
})

test('1.2.4 memory backend does not persist across manager instances', async () => {
  const dir = makeTmpDir('memory')
  const key = 'v2|zh-Hans|p1|u|m|memory-only'
  const a = createTranslationCacheManager({
    dataDir: dir,
    getConfig: () => ({ cacheBackend: 'memory', redisUrl: '' })
  })
  assert.equal(await a.store(key, '仅内存', sampleMeta()), true)
  assert.deepEqual(await a.lookup(key), { translation: '仅内存', layer: 'memory' })
  assert.equal((await a.stats()).sqlite, null)
  a.close()
  const b = createTranslationCacheManager({
    dataDir: dir,
    getConfig: () => ({ cacheBackend: 'memory', redisUrl: '' })
  })
  assert.equal(await b.lookup(key), null)
  b.close()
  removeDir(dir)
})

test('1.2.4 sqlite unavailable falls back to memory and reports effective backend', async () => {
  const logs = []
  const manager = createTranslationCacheManager({
    dataDir: '',
    getConfig: () => ({ cacheBackend: 'sqlite', redisUrl: '' }),
    log: line => logs.push(String(line))
  })
  const key = 'v2|zh-Hans|p1|u|m|fallback'
  assert.equal(await manager.store(key, '回退译文', sampleMeta()), true)
  assert.deepEqual(await manager.lookup(key), { translation: '回退译文', layer: 'memory' })
  const stats = await manager.stats()
  assert.equal(stats.backend, 'sqlite')
  assert.equal(stats.effective, 'memory')
  assert.equal(stats.sqlite, null)
  manager.close()
})

test('1.2.4 sqlite maintenance applies TTL, maxEntries LRU and maxBytes bounds', () => {
  const dir = makeTmpDir('bounds')
  const dbPath = path.join(dir, 'cache.sqlite')
  let now = 1000000
  const store = createSqliteStore({
    dbPath,
    now: () => now,
    ttlMs: 1000,
    maxEntries: 2,
    maxBytes: 50 * 1024 * 1024
  })
  assert.ok(store)
  store.set('k1', '一', sampleMeta())
  now += 10
  store.set('k2', '二', sampleMeta())
  now += 10
  store.set('k3', '三', sampleMeta())
  now += 10
  // Touch k1 so LRU keeps k1 and k3, evicting k2.
  assert.equal(store.get('k1', 'hello world'), '一')
  store.maintenance()
  assert.equal(store.stats().entries, 2)
  assert.equal(store.get('k1', 'hello world'), '一')
  assert.equal(store.get('k2', 'hello world'), '')
  assert.equal(store.get('k3', 'hello world'), '三')

  // Advance beyond TTL; all entries expire.
  now += 5000
  store.maintenance()
  assert.equal(store.stats().entries, 0)

  // Tiny maxBytes forces trimming to fit the byte budget.
  store.set('k4', '四', sampleMeta())
  store.maintenance()
  assert.ok(store.stats().entries >= 0)
  store.close()

  const tiny = createSqliteStore({
    dbPath: path.join(dir, 'tiny.sqlite'),
    ttlMs: 0,
    maxEntries: 100,
    maxBytes: 1
  })
  assert.ok(tiny)
  tiny.set('k1', '一', sampleMeta())
  tiny.set('k2', '二', sampleMeta())
  tiny.maintenance()
  assert.equal(tiny.stats().entries, 0)
  tiny.close()
  removeDir(dir)
})

test('1.2.4 corrupt sqlite file and WAL sidecars are moved aside, not deleted', () => {
  const dir = makeTmpDir('corrupt')
  const dbPath = path.join(dir, 'translation-cache.sqlite')
  fs.writeFileSync(dbPath, 'this is definitely not a sqlite database file')
  fs.writeFileSync(dbPath + '-wal', 'bogus wal sidecar')
  fs.writeFileSync(dbPath + '-shm', 'bogus shm sidecar')
  const logs = []
  const store = createSqliteStore({ dbPath, log: line => logs.push(String(line)) })
  assert.ok(store, 'store should recover with a fresh database after moving corrupt files')
  assert.equal(store.set('k', '恢复', sampleMeta()), true)
  assert.equal(store.get('k', 'hello world'), '恢复')
  store.close()
  const files = fs.readdirSync(dir)
  assert.ok(files.some(name => name.startsWith('translation-cache.sqlite.corrupt-')))
  assert.ok(files.some(name => name.startsWith('translation-cache.sqlite-wal.corrupt-')))
  assert.ok(files.some(name => name.startsWith('translation-cache.sqlite-shm.corrupt-')))
  assert.ok(logs.some(line => line.includes('sqlite init failed')))
  removeDir(dir)
})

test('1.2.4 clear empties memory, sqlite and resets stats', async () => {
  const dir = makeTmpDir('clear')
  const manager = createTranslationCacheManager({
    dataDir: dir,
    getConfig: () => ({ cacheBackend: 'sqlite', redisUrl: '' })
  })
  const meta = sampleMeta()
  await manager.store('key-a', '甲', meta)
  await manager.store('key-b', '乙', meta)
  await manager.lookup('key-a', meta.sourceNorm)
  const before = await manager.stats()
  assert.equal(before.sqlite.entries, 2)
  assert.equal(before.hits.memory, 1)
  const cleared = await manager.clear()
  assert.equal(cleared.sqliteRemoved, 2)
  assert.equal(cleared.redisRemoved, 0)
  const after = await manager.stats()
  assert.equal(after.memoryEntries, 0)
  assert.equal(after.sqlite.entries, 0)
  assert.equal(after.hits.memory, 0)
  assert.equal(after.hits.sqlite, 0)
  assert.equal(after.hits.redis, 0)
  assert.equal(after.misses, 0)
  assert.equal(await manager.lookup('key-a', meta.sourceNorm), null)
  manager.close()
  removeDir(dir)
})

function createFakeRedisClass(sharedStore, options) {
  const opts = options || {}
  return class FakeRedis {
    constructor(url) {
      this.url = url
      this.status = 'wait'
      this.handlers = {}
      this.disconnected = false
      this.connectCalls = 0
      this.setCalls = []
    }
    on(event, handler) {
      this.handlers[event] = handler
      return this
    }
    emit(event, arg) {
      if (typeof this.handlers[event] === 'function') this.handlers[event](arg)
    }
    async connect() {
      this.connectCalls += 1
      if (opts.failConnect) {
        this.status = 'end'
        const error = new Error('fake redis unreachable')
        this.emit('error', error)
        throw error
      }
      this.status = 'ready'
      this.emit('ready')
    }
    async get(key) {
      if (this.status !== 'ready') throw new Error('not ready')
      return sharedStore.has(key) ? sharedStore.get(key) : null
    }
    async set(key, value, mode, ex) {
      if (this.status !== 'ready') throw new Error('not ready')
      this.setCalls.push({ key, value, mode, ex })
      sharedStore.set(key, value)
      return 'OK'
    }
    async scan(cursor, matchToken, pattern, countToken) {
      if (this.status !== 'ready') throw new Error('not ready')
      const prefix = String(pattern || '').replace(/\*$/, '')
      const keys = Array.from(sharedStore.keys()).filter(key => key.startsWith(prefix))
      return ['0', keys]
    }
    async del(...keys) {
      if (this.status !== 'ready') throw new Error('not ready')
      let removed = 0
      for (const key of keys) {
        if (sharedStore.delete(key)) removed += 1
      }
      return removed
    }
    disconnect() {
      this.disconnected = true
      this.status = 'end'
    }
  }
}

test('1.2.4 redis backend hits shared redis first and clears redis plus local sqlite', async () => {
  const dir = makeTmpDir('redis')
  const shared = new Map()
  const FakeRedis = createFakeRedisClass(shared)
  const cfg = () => ({ cacheBackend: 'redis', redisUrl: 'redis://fake:6379/0' })
  const meta = sampleMeta()
  const key = 'v2|zh-Hans|p1|u|m|redis-shared'

  const a = createTranslationCacheManager({
    dataDir: dir,
    getConfig: cfg,
    RedisCtor: FakeRedis
  })
  assert.equal(await a.lookup(key, meta.sourceNorm), null)
  assert.equal(await a.store(key, '共享译文', meta), true)
  const statsA = await a.stats()
  assert.equal(statsA.backend, 'redis')
  assert.equal(statsA.effective, 'redis')
  assert.equal(statsA.redis.connected, true)
  assert.equal(statsA.sqlite.entries, 1, 'local sqlite is still written as fallback')
  assert.equal(shared.size, 1)
  assert.ok(Array.from(shared.keys())[0].startsWith('tvatlas:tr:v1:'))
  a.close()

  // New process gets empty memory/local knowledge but hits shared Redis.
  const b = createTranslationCacheManager({
    dataDir: dir,
    getConfig: cfg,
    RedisCtor: FakeRedis
  })
  const hit = await b.lookup(key, meta.sourceNorm)
  assert.deepEqual(hit, { translation: '共享译文', layer: 'redis' })
  const statsB = await b.stats()
  assert.equal(statsB.hits.redis, 1)

  // Clear removes both local sqlite and Redis keys; subsequent lookup misses.
  const cleared = await b.clear()
  assert.equal(cleared.sqliteRemoved, 1)
  assert.equal(cleared.redisRemoved, 1)
  assert.equal(shared.size, 0)
  assert.equal(await b.lookup(key, meta.sourceNorm), null)
  b.close()
  removeDir(dir)
})

test('1.2.4 redis failure falls back to local sqlite without throwing', async () => {
  const dir = makeTmpDir('redis-down')
  const shared = new Map()
  const FailingRedis = createFakeRedisClass(shared, { failConnect: true })
  const cfg = () => ({ cacheBackend: 'redis', redisUrl: 'redis://down:6379/0' })
  const meta = sampleMeta()
  const key = 'v2|zh-Hans|p1|u|m|redis-down'
  const logs = []

  const a = createTranslationCacheManager({
    dataDir: dir,
    getConfig: cfg,
    RedisCtor: FailingRedis,
    log: line => logs.push(String(line))
  })
  assert.equal(await a.lookup(key, meta.sourceNorm), null)
  assert.equal(await a.store(key, '本地回退', meta), true)
  const statsA = await a.stats()
  assert.equal(statsA.backend, 'redis')
  assert.equal(statsA.sqlite.entries, 1)
  assert.equal(statsA.redis.connected, false)
  assert.match(statsA.redis.error, /fake redis unreachable/)
  a.close()

  const b = createTranslationCacheManager({
    dataDir: dir,
    getConfig: cfg,
    RedisCtor: FailingRedis
  })
  const hit = await b.lookup(key, meta.sourceNorm)
  assert.deepEqual(hit, { translation: '本地回退', layer: 'sqlite' })
  b.close()
  removeDir(dir)
})

test('1.2.4 ioredis dependency is loadable by the current Node runtime', () => {
  const mod = require('ioredis')
  const Ctor = mod && (mod.default || mod)
  assert.equal(typeof Ctor, 'function')
})