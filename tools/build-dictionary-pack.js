#!/usr/bin/env node
// Build or validate a TV Atlas phrase pack (1.2.6).
//
// Usage:
//   node tools/build-dictionary-pack.js --in pack.tsv --out dictionary/phrases.jsonl
//   node tools/build-dictionary-pack.js --check dictionary/phrases.jsonl
//
// Input TSV columns (tab separated, no header required):
//   source <TAB> translation <TAB> lang [<TAB> note]
// Input .jsonl is also accepted (same fields as the output format).
'use strict'

const fs = require('fs')
const path = require('path')
const {
  MAX_SOURCE_CHARS,
  MAX_TRANSLATION_CHARS,
  normalizeDictionarySource,
  parsePackJsonl
} = require('../translation-dictionary.js')

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const name = token.slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      args[name] = next
      i += 1
    } else {
      args[name] = true
    }
  }
  return args
}

function normalizeLang(value) {
  const lang = String(value || '').trim().toLowerCase()
  return /^[a-z]{2,3}$/.test(lang) ? lang : 'any'
}

function readEntries(filePath) {
  const text = fs.readFileSync(filePath, 'utf8')
  if (/\.jsonl$/i.test(filePath)) {
    const parsed = parsePackJsonl(text, 'phrase')
    return { entries: parsed.entries, invalid: parsed.invalid }
  }
  const entries = []
  let invalid = 0
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const parts = trimmed.split('\t')
    if (parts.length < 3) { invalid += 1; continue }
    const source = parts[0].trim()
    const translation = parts[1].trim()
    const lang = normalizeLang(parts[2])
    const note = (parts[3] || '').trim()
    if (!source || !translation) { invalid += 1; continue }
    if (source.length > MAX_SOURCE_CHARS || translation.length > MAX_TRANSLATION_CHARS) { invalid += 1; continue }
    entries.push({ source, translation, lang, note })
  }
  return { entries, invalid }
}

function dedupe(entries) {
  const seen = new Map()
  let duplicates = 0
  for (const entry of entries) {
    const key = `${entry.lang}|${normalizeDictionarySource(entry.source)}`
    if (seen.has(key)) {
      duplicates += 1
      continue
    }
    seen.set(key, entry)
  }
  return { entries: Array.from(seen.values()), duplicates }
}

function toJsonl(entries) {
  const lines = [
    '# TV Atlas 内置短语包（1.2.6）',
    '# 每行一个 JSON 对象：{"s": 原文, "t": 简体中文译文, "lang": 语言代码}',
    '# 由 tools/build-dictionary-pack.js 生成，请修改源 TSV 后重新生成。'
  ]
  for (const entry of entries) {
    const row = { s: entry.source, t: entry.translation, lang: entry.lang }
    if (entry.note) row.note = entry.note
    lines.push(JSON.stringify(row))
  }
  return lines.join('\n') + '\n'
}

function summarize(entries) {
  const byLang = {}
  for (const entry of entries) byLang[entry.lang] = (byLang[entry.lang] || 0) + 1
  return byLang
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.check) {
    const filePath = path.resolve(String(args.check))
    const { entries, invalid } = readEntries(filePath)
    const { entries: unique, duplicates } = dedupe(entries)
    console.log(`check ${path.basename(filePath)}: entries=${unique.length} duplicates=${duplicates} invalid=${invalid}`)
    console.log('by language: ' + JSON.stringify(summarize(unique)))
    if (invalid > 0 || duplicates > 0 || unique.length === 0) process.exitCode = 1
    return
  }
  if (!args.in || !args.out) {
    console.error('usage: node tools/build-dictionary-pack.js --in <tsv|jsonl> --out <jsonl> | --check <jsonl>')
    process.exitCode = 2
    return
  }
  const inPath = path.resolve(String(args.in))
  const outPath = path.resolve(String(args.out))
  const { entries, invalid } = readEntries(inPath)
  const { entries: unique, duplicates } = dedupe(entries)
  if (!unique.length) {
    console.error('no valid entries, nothing written')
    process.exitCode = 1
    return
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, toJsonl(unique))
  console.log(`wrote ${outPath}`)
  console.log(`entries=${unique.length} duplicates=${duplicates} invalid=${invalid}`)
  console.log('by language: ' + JSON.stringify(summarize(unique)))
}

main()