// TV Atlas — offline translation dictionary (phrase pack + glossary).
//
// 1.2.6: before asking the LLM, try to answer from a bundled phrase pack of
// short, high-frequency broadcast/dialogue lines. This removes the network and
// model latency completely for exact hits (tens of milliseconds instead of
// ~1.4–1.7s). Fuzzy matching is intentionally conservative and only applies to
// short lines: live speech that merely looks similar can mean something else,
// so long sentences never use it.
//
// Data files (JSONL, one object per line):
//   {"s": "こんにちは", "t": "你好", "lang": "ja"}
//   {"s": "안녕하세요", "t": "你好", "lang": "ko"}
//   {"s": "thanks for watching", "t": "感谢收看", "lang": "en"}
// Glossary files use {"term": "...", "translation": "...", "lang": "ja"} and
// protect names/terms with placeholders while the LLM translates.
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const PACK_VERSION = 1
const MAX_SOURCE_CHARS = 160
const MAX_TRANSLATION_CHARS = 240
const MAX_PACK_ENTRIES = 20000
const FUZZY_MAX_CHARS = 24
const FUZZY_MIN_SIMILARITY = 0.94
const FUZZY_MAX_LENGTH_DELTA = 2
const FUZZY_MAX_CANDIDATES = 600
const PLACEHOLDER_PATTERN = /⟦\s*G(\d+)\s*⟧/gi
// ASR often duplicates a syllable in fast speech ("시청해해주셔서"). Collapsing
// runs of the same Hangul/kana character recovers the intended line without
// touching Latin words ("ll", "ee") or numbers.
const REPEATABLE_PATTERN = /([\u3040-\u30ff\uac00-\ud7af])\1+/g

const BUILTIN_PACK_PATH = path.join(__dirname, 'dictionary', 'phrases.jsonl')
const BUILTIN_GLOSSARY_PATH = path.join(__dirname, 'dictionary', 'glossary.jsonl')

function normalizeDictionarySource(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .slice(0, 400)
}

function packKey(lang, normalized) {
  return `${String(lang || 'any').toLowerCase()}|${normalized}`
}

function collapseRepeats(value) {
  return String(value || '').replace(REPEATABLE_PATTERN, '$1')
}

function editDistance(a, b, limit) {
  const left = String(a || '')
  const right = String(b || '')
  if (left === right) return 0
  if (!left.length) return right.length
  if (!right.length) return left.length
  const max = Number.isFinite(limit) ? limit : Math.max(left.length, right.length)
  if (Math.abs(left.length - right.length) > max) return max + 1
  let previous = new Array(right.length + 1)
  let current = new Array(right.length + 1)
  for (let j = 0; j <= right.length; j += 1) previous[j] = j
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i
    let rowMin = current[0]
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
      if (current[j] < rowMin) rowMin = current[j]
    }
    if (rowMin > max) return max + 1
    const swap = previous
    previous = current
    current = swap
  }
  return previous[right.length]
}

function similarity(a, b) {
  const left = String(a || '')
  const right = String(b || '')
  const maxLen = Math.max(left.length, right.length)
  if (!maxLen) return 1
  return 1 - editDistance(left, right, maxLen) / maxLen
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function parsePackJsonl(text, kind) {
  const entries = []
  let invalid = 0
  const lines = String(text || '').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    let raw = null
    try { raw = JSON.parse(trimmed) } catch (error) { invalid += 1; continue }
    if (!raw || typeof raw !== 'object') { invalid += 1; continue }
    if (kind === 'glossary') {
      const term = String(raw.term || '').trim()
      const translation = String(raw.translation || '').trim()
      if (!term || !translation) { invalid += 1; continue }
      if (term.length > MAX_SOURCE_CHARS || translation.length > MAX_TRANSLATION_CHARS) { invalid += 1; continue }
      entries.push({
        term,
        translation,
        lang: String(raw.lang || 'any').toLowerCase(),
        caseSensitive: raw.caseSensitive === true
      })
      continue
    }
    const source = String(raw.s || raw.source || '').trim()
    const translation = String(raw.t || raw.translation || '').trim()
    if (!source || !translation) { invalid += 1; continue }
    if (source.length > MAX_SOURCE_CHARS || translation.length > MAX_TRANSLATION_CHARS) { invalid += 1; continue }
    entries.push({
      source,
      translation,
      lang: String(raw.lang || 'any').toLowerCase(),
      note: String(raw.note || '').slice(0, 120)
    })
  }
  return { entries, invalid }
}

function readJsonlFile(filePath, kind) {
  const text = fs.readFileSync(filePath, 'utf8')
  return parsePackJsonl(text, kind)
}

function listUserPackFiles(dir) {
  if (!dir) return { phraseFiles: [], glossaryFiles: [] }
  let names = []
  try { names = fs.readdirSync(dir) } catch (error) { return { phraseFiles: [], glossaryFiles: [] } }
  const phraseFiles = []
  const glossaryFiles = []
  for (const name of names) {
    if (!/\.jsonl$/i.test(name)) continue
    const full = path.join(dir, name)
    if (/glossary/i.test(name)) glossaryFiles.push(full)
    else phraseFiles.push(full)
  }
  phraseFiles.sort()
  glossaryFiles.sort()
  return { phraseFiles, glossaryFiles }
}

function createTranslationDictionary(options) {
  const opts = options || {}
  const dataDir = opts.dataDir || ''
  const log = typeof opts.log === 'function' ? opts.log : () => {}
  const getConfig = typeof opts.getConfig === 'function' ? opts.getConfig : () => ({})
  const builtinPackPath = opts.builtinPackPath !== undefined ? opts.builtinPackPath : BUILTIN_PACK_PATH
  const builtinGlossaryPath = opts.builtinGlossaryPath !== undefined ? opts.builtinGlossaryPath : BUILTIN_GLOSSARY_PATH
  const userDir = opts.userDictionaryDir || (dataDir ? path.join(dataDir, 'dictionary') : '')

  const exact = new Map()
  const exactCollapsed = new Map()
  const byNorm = new Map()
  const byCollapsedNorm = new Map()
  const fuzzyRows = []
  const glossary = []
  const files = []
  const hits = { exact: 0, fuzzy: 0, glossary: 0 }
  let misses = 0
  let invalidLines = 0
  let phrases = 0
  let glossaryCount = 0
  let glossaryHash = 'none'
  let lastError = ''

  function addPhrase(entry, origin, overwrite) {
    if (!entry || !entry.source || !entry.translation) return false
    const norm = normalizeDictionarySource(entry.source)
    if (!norm) return false
    const lang = String(entry.lang || 'any').toLowerCase()
    const key = packKey(lang, norm)
    if (!overwrite && exact.has(key)) return false
    const row = { lang, norm, source: entry.source, translation: entry.translation, origin }
    exact.set(key, row)
    const collapsed = collapseRepeats(norm)
    if (collapsed && !exactCollapsed.has(packKey(lang, collapsed))) {
      exactCollapsed.set(packKey(lang, collapsed), row)
      const collapsedList = byCollapsedNorm.get(collapsed) || []
      if (!collapsedList.some(item => item.lang === lang)) collapsedList.push(row)
      byCollapsedNorm.set(collapsed, collapsedList)
    }
    const list = byNorm.get(norm) || []
    const existing = list.findIndex(item => item.lang === lang)
    if (existing >= 0) list[existing] = row
    else list.push(row)
    byNorm.set(norm, list)
    return true
  }

  function addGlossary(entry, origin) {
    if (!entry || !entry.term || !entry.translation) return false
    glossary.push({ ...entry, origin })
    return true
  }

  function loadFile(filePath, kind, overwrite, optional) {
    try {
      const parsed = readJsonlFile(filePath, kind)
      invalidLines += parsed.invalid
      let added = 0
      for (const entry of parsed.entries) {
        if (kind === 'glossary') {
          if (addGlossary(entry, filePath)) added += 1
        } else if (addPhrase(entry, filePath, overwrite)) {
          added += 1
        }
      }
      files.push({ path: filePath, kind, entries: added, invalid: parsed.invalid })
      return added
    } catch (error) {
      if (optional && error && error.code === 'ENOENT') return 0
      lastError = String((error && error.message) || error)
      log('dictionary pack load failed ' + path.basename(filePath) + ': ' + lastError)
      return 0
    }
  }

  function rebuild() {
    exact.clear()
    exactCollapsed.clear()
    byNorm.clear()
    byCollapsedNorm.clear()
    fuzzyRows.length = 0
    glossary.length = 0
    files.length = 0
    invalidLines = 0
    phrases = 0
    glossaryCount = 0
    if (builtinPackPath) loadFile(builtinPackPath, 'phrase', false)
    if (builtinGlossaryPath) loadFile(builtinGlossaryPath, 'glossary', false, true)
    const user = listUserPackFiles(userDir)
    for (const file of user.phraseFiles) loadFile(file, 'phrase', true)
    for (const file of user.glossaryFiles) loadFile(file, 'glossary', true)
    phrases = exact.size
    glossaryCount = glossary.length
    glossaryHash = computeGlossaryHash()
    for (const row of exact.values()) {
      if (row.norm.length <= FUZZY_MAX_CHARS) fuzzyRows.push(row)
    }
    if (phrases > MAX_PACK_ENTRIES) {
      log(`dictionary pack has ${phrases} entries, fuzzy matching scans only the first ${MAX_PACK_ENTRIES}`)
    }
    log(`dictionary ready phrases=${phrases} glossary=${glossaryCount} fuzzy=${fuzzyRows.length} files=${files.length} invalid=${invalidLines}`)
  }

  function enabled() {
    const cfg = getConfig() || {}
    return cfg.dictionaryEnabled !== false
  }

  function lookup(rawText, context) {
    if (!enabled()) return null
    const norm = normalizeDictionarySource(rawText)
    if (!norm) return null
    const ctx = context || {}
    const lang = String(ctx.lang || '').toLowerCase()
    const langKey = lang && lang !== 'auto' ? packKey(lang, norm) : ''
    if (langKey && exact.has(langKey)) {
      const row = exact.get(langKey)
      hits.exact += 1
      return { translation: row.translation, layer: 'exact', matched: row.source, origin: row.origin }
    }
    const candidates = byNorm.get(norm) || []
    if (candidates.length === 1) {
      const row = candidates[0]
      hits.exact += 1
      return { translation: row.translation, layer: 'exact', matched: row.source, origin: row.origin }
    }
    if (candidates.length > 1) {
      const preferred = candidates.find(item => item.lang === lang) || candidates.find(item => item.lang === 'any')
      if (preferred) {
        hits.exact += 1
        return { translation: preferred.translation, layer: 'exact', matched: preferred.source, origin: preferred.origin }
      }
      // Ambiguous across languages and no language hint: skip instead of guessing.
      misses += 1
      return null
    }

    // Repeat-collapsed match: "시청해해주셔서" -> "시청해주셔서".
    const collapsed = collapseRepeats(norm)
    if (collapsed !== norm) {
      const collapsedKey = lang && lang !== 'auto' ? packKey(lang, collapsed) : ''
      const collapsedRow = (collapsedKey && exactCollapsed.get(collapsedKey)) || null
      if (collapsedRow) {
        hits.exact += 1
        return { translation: collapsedRow.translation, layer: 'exact', matched: collapsedRow.source, origin: collapsedRow.origin, collapsed: true }
      }
      const collapsedCandidates = byCollapsedNorm.get(collapsed) || []
      if (collapsedCandidates.length === 1) {
        hits.exact += 1
        return { translation: collapsedCandidates[0].translation, layer: 'exact', matched: collapsedCandidates[0].source, origin: collapsedCandidates[0].origin, collapsed: true }
      }
    }
    if (ctx.allowFuzzy === false) {
      misses += 1
      return null
    }
    if (norm.length > FUZZY_MAX_CHARS) {
      misses += 1
      return null
    }
    let best = null
    let scanned = 0
    for (const row of fuzzyRows) {
      if (scanned >= FUZZY_MAX_CANDIDATES) break
      if (Math.abs(row.norm.length - norm.length) > FUZZY_MAX_LENGTH_DELTA) continue
      if (lang && lang !== 'auto' && row.lang !== lang && row.lang !== 'any') continue
      scanned += 1
      const score = similarity(norm, row.norm)
      if (!best || score > best.score) best = { score, row }
    }
    if (best && best.score >= FUZZY_MIN_SIMILARITY) {
      hits.fuzzy += 1
      return {
        translation: best.row.translation,
        layer: 'fuzzy',
        matched: best.row.source,
        origin: best.row.origin,
        score: Number(best.score.toFixed(3))
      }
    }
    misses += 1
    return null
  }

  // Protect glossary terms with placeholders so the LLM keeps names/terms
  // untouched, then restore them in both streamed deltas and the final text.
  function protect(rawText) {
    const original = String(rawText || '')
    if (!glossary.length || !original) return { text: original, restore: value => String(value || ''), replaced: 0 }
    let out = original
    const used = []
    const ordered = glossary.slice().sort((a, b) => b.term.length - a.term.length)
    for (const entry of ordered) {
      const flags = entry.caseSensitive ? 'g' : 'gi'
      let pattern = null
      try { pattern = new RegExp(escapeRegExp(entry.term), flags) } catch (error) { continue }
      if (!pattern.test(out)) continue
      const index = used.length + 1
      const token = `⟦G${index}⟧`
      out = out.replace(pattern, token)
      used.push({ token, translation: entry.translation })
    }
    if (!used.length) return { text: original, restore: value => String(value || ''), replaced: 0 }
    hits.glossary += 1
    const map = new Map(used.map((item, index) => [String(index + 1), item.translation]))
    const restore = value => String(value || '').replace(PLACEHOLDER_PATTERN, (match, digits) => {
      const translation = map.get(String(digits))
      return translation === undefined ? '' : translation
    })
    return { text: out, restore, replaced: used.length }
  }

  function computeGlossaryHash() {
    if (!glossary.length) return 'none'
    const canonical = glossary
      .map(entry => [entry.term, entry.translation, entry.lang, Boolean(entry.caseSensitive)])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 12)
  }

  function getGlossaryHash() {
    return glossaryHash
  }

  function stats() {
    return {
      version: PACK_VERSION,
      enabled: enabled(),
      phrases,
      glossary: glossaryCount,
      glossaryHash,
      fuzzyCandidates: fuzzyRows.length,
      hits: { ...hits },
      misses,
      invalidLines,
      files: files.map(file => ({ name: path.basename(file.path), kind: file.kind, entries: file.entries, invalid: file.invalid })),
      userDirectory: userDir,
      lastError
    }
  }

  function reload() {
    rebuild()
    return stats()
  }

  function resetStats() {
    hits.exact = 0
    hits.fuzzy = 0
    hits.glossary = 0
    misses = 0
  }

  rebuild()

  return { lookup, protect, stats, getGlossaryHash, reload, resetStats, normalizeSource: normalizeDictionarySource }
}

module.exports = {
  PACK_VERSION,
  MAX_SOURCE_CHARS,
  MAX_TRANSLATION_CHARS,
  FUZZY_MAX_CHARS,
  FUZZY_MIN_SIMILARITY,
  normalizeDictionarySource,
  editDistance,
  similarity,
  parsePackJsonl,
  createTranslationDictionary
}