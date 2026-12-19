'use strict'

const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const {
  normalizeDictionarySource,
  editDistance,
  similarity,
  parsePackJsonl,
  createTranslationDictionary
} = require('../translation-dictionary.js')

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function writePack(dir, name, lines) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, lines.join('\n') + '\n')
  return file
}

test('normalizeDictionarySource ignores case, punctuation and whitespace', () => {
  assert.equal(normalizeDictionarySource('  Thanks   for watching!  '), 'thanksforwatching')
  assert.equal(normalizeDictionarySource('こんにちは。'), 'こんにちは')
  assert.equal(normalizeDictionarySource('안녕하세요, 여러분'), '안녕하세요여러분')
  assert.equal(normalizeDictionarySource(''), '')
})

test('editDistance and similarity behave for short strings', () => {
  assert.equal(editDistance('abc', 'abc'), 0)
  assert.equal(editDistance('abc', 'abd'), 1)
  assert.ok(similarity('thanks for watching', 'thanks for watchin') > 0.94)
  assert.ok(similarity('hello', 'thanks') < 0.5)
})

test('bundled phrase pack answers common Japanese/Korean/English lines', () => {
  const dict = createTranslationDictionary({ builtinGlossaryPath: '', userDictionaryDir: '' })
  const stats = dict.stats()
  assert.ok(stats.phrases > 100, 'bundled pack should have >100 entries, got ' + stats.phrases)
  assert.equal(stats.invalidLines, 0)

  const ja = dict.lookup('こんにちは。', { lang: 'ja' })
  assert.equal(ja && ja.translation, '你好')
  assert.equal(ja.layer, 'exact')

  const ko = dict.lookup('안녕하세요', { lang: 'ko' })
  assert.equal(ko && ko.translation, '你好')

  const en = dict.lookup('Thanks for watching!', { lang: 'en' })
  assert.equal(en && en.translation, '感谢收看')

  const news = dict.lookup('ご視聴ありがとうございました', { lang: 'ja' })
  assert.equal(news && news.translation, '感谢收看')
})

test('expanded phrase pack covers greetings, broadcast and closing lines', () => {
  const dict = createTranslationDictionary({ builtinGlossaryPath: '', userDictionaryDir: '' })
  const stats = dict.stats()
  assert.ok(stats.phrases >= 800, 'expanded pack should have >=800 entries, got ' + stats.phrases)
  assert.equal(stats.invalidLines, 0)

  assert.equal(dict.lookup('みなさんこんにちは。', { lang: 'ja' }).translation, '大家好')
  assert.equal(dict.lookup('それでは始めましょう', { lang: 'ja' }).translation, '那么开始吧')
  assert.equal(dict.lookup('수고하셨습니다', { lang: 'ko' }).translation, '辛苦了')
  assert.equal(dict.lookup('오늘은 여기까지입니다', { lang: 'ko' }).translation, '今天就到这里')
  assert.equal(dict.lookup('thanks for joining us', { lang: 'en' }).translation, '感谢收看')
  assert.equal(dict.lookup('welcome back to the show', { lang: 'en' }).translation, '欢迎回到节目')

  // One missing kana on a >17 char line still matches fuzzily within the threshold.
  const fuzzy = dict.lookup('最後までご覧いただきありがとございました', { lang: 'ja' })
  assert.ok(fuzzy)
  assert.equal(fuzzy.layer, 'fuzzy')
  assert.equal(fuzzy.translation, '感谢您看到最后')
})

test('a unique source still matches when the ASR language hint is wrong', () => {
  const dir = tempDir('tv-dict-lang-')
  writePack(dir, 'pack.jsonl', [JSON.stringify({ s: 'テスト用の言葉', t: '测试用语', lang: 'ja' })])
  const dict = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  assert.equal(dict.lookup('テスト用の言葉', { lang: 'ja' }).translation, '测试用语')
  // ASR sometimes labels Japanese as Korean; the identical source text is
  // still an exact match, so the hint must not block it.
  assert.equal(dict.lookup('テスト用の言葉', { lang: 'ko' }).translation, '测试用语')
  // No language hint and only one candidate: still unambiguous.
  assert.equal(dict.lookup('テスト用の言葉', {}).translation, '测试用语')
})

test('ambiguous source across languages is skipped without a language hint', () => {
  const dir = tempDir('tv-dict-ambig-')
  writePack(dir, 'pack.jsonl', [
    JSON.stringify({ s: 'salut', t: '你好（法语）', lang: 'fr' }),
    JSON.stringify({ s: 'salut', t: '敬礼（意大利语）', lang: 'it' })
  ])
  const dict = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  assert.equal(dict.lookup('salut', {}), null)
  assert.equal(dict.lookup('salut', { lang: 'fr' }).translation, '你好（法语）')
})

test('repeated ASR syllables collapse back to a known phrase', () => {
  const dir = tempDir('tv-dict-repeat-')
  writePack(dir, 'pack.jsonl', [JSON.stringify({ s: '시청해 주셔서 감사합니다', t: '感谢收看', lang: 'ko' })])
  const dict = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  // Real SenseVoice output from the 1.2.6 e2e run duplicated "해".
  const hit = dict.lookup('시청해 해주 셔서 감사 합니다.', { lang: 'ko' })
  assert.ok(hit, 'repeat-collapsed line should hit')
  assert.equal(hit.translation, '感谢收看')
  assert.equal(hit.layer, 'exact')
  assert.equal(hit.collapsed, true)
})

test('fuzzy matching only applies to short lines with a small edit distance', () => {
  const dir = tempDir('tv-dict-fuzzy-')
  writePack(dir, 'pack.jsonl', [
    JSON.stringify({ s: 'thanks for watching', t: '感谢收看', lang: 'en' }),
    JSON.stringify({ s: 'this is a fairly long sentence used for the fuzzy guard test', t: '长句', lang: 'en' })
  ])
  const dict = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  const near = dict.lookup('thanks for watchin', { lang: 'en' })
  assert.ok(near, 'one-character difference should fuzzy match')
  assert.equal(near.layer, 'fuzzy')
  assert.equal(near.translation, '感谢收看')

  assert.equal(dict.lookup('good morning everyone', { lang: 'en' }), null)
  // Long sentences never use fuzzy matching even with a tiny edit distance.
  assert.equal(dict.lookup('this is a fairly long sentence used for the fuzzy guart test', { lang: 'en' }), null)
})

test('user pack overrides the bundled entry for the same source', () => {
  const dir = tempDir('tv-dict-override-')
  writePack(dir, 'pack.jsonl', [JSON.stringify({ s: 'hello', t: '嗨呀', lang: 'en' })])
  const dict = createTranslationDictionary({
    builtinPackPath: path.join(__dirname, '..', 'dictionary', 'phrases.jsonl'),
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  assert.equal(dict.lookup('hello', { lang: 'en' }).translation, '嗨呀')
})

test('dictionaryEnabled=false disables every lookup', () => {
  const dir = tempDir('tv-dict-off-')
  writePack(dir, 'pack.jsonl', [JSON.stringify({ s: 'hello', t: '你好', lang: 'en' })])
  const dict = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir,
    getConfig: () => ({ dictionaryEnabled: false })
  })
  assert.equal(dict.lookup('hello', { lang: 'en' }), null)
  assert.equal(dict.stats().enabled, false)
})

test('glossary terms are protected with placeholders and restored', () => {
  const dir = tempDir('tv-dict-glossary-')
  writePack(dir, 'glossary.jsonl', [JSON.stringify({ term: 'NHK', translation: '日本广播协会', lang: 'ja' })])
  const dict = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  const prepared = dict.protect('NHKの夜のニュースです')
  assert.equal(prepared.replaced, 1)
  assert.ok(prepared.text.includes('⟦G1⟧'), 'term should be replaced by a placeholder')
  assert.ok(!prepared.text.includes('NHK'))
  assert.equal(prepared.restore(prepared.text), '日本广播协会の夜のニュースです')
  // Models sometimes lowercase/space the marker; restore still works.
  assert.equal(prepared.restore('请看 ⟦ g1 ⟧ 的报道'), '请看 日本广播协会 的报道')
  assert.equal(dict.protect('ふつうの文です').replaced, 0)
})

test('invalid JSONL lines are counted, not fatal', () => {
  const parsed = parsePackJsonl([
    JSON.stringify({ s: 'ok', t: '好', lang: 'en' }),
    'not json',
    JSON.stringify({ s: '', t: '空原文', lang: 'en' }),
    ''
  ].join('\n'), 'phrase')
  assert.equal(parsed.entries.length, 1)
  assert.equal(parsed.invalid, 2)
})

test('stats track exact/fuzzy hits and misses', () => {
  const dir = tempDir('tv-dict-stats-')
  writePack(dir, 'pack.jsonl', [JSON.stringify({ s: 'thanks for watching', t: '感谢收看', lang: 'en' })])
  const dict = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  dict.lookup('thanks for watching', { lang: 'en' })
  dict.lookup('thanks for watchin', { lang: 'en' })
  dict.lookup('completely different line', { lang: 'en' })
  const stats = dict.stats()
  assert.equal(stats.hits.exact, 1)
  assert.equal(stats.hits.fuzzy, 1)
  assert.ok(stats.misses >= 1)
  assert.equal(stats.phrases, 1)
  dict.resetStats()
  assert.equal(dict.stats().hits.exact, 0)
})

test('1.2.8 glossary hash is stable and changes with glossary content', () => {
  const dir = tempDir('tv-dict-gloss-')
  const dictEmpty = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: ''
  })
  assert.equal(dictEmpty.getGlossaryHash(), 'none')
  assert.equal(dictEmpty.stats().glossaryHash, 'none')

  writePack(dir, 'glossary.jsonl', [JSON.stringify({ term: '東京', translation: '东京', lang: 'ja' })])
  const dictA = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  const hashA = dictA.getGlossaryHash()
  assert.match(hashA, /^[0-9a-f]{12}$/)
  assert.equal(dictA.stats().glossary, 1)
  assert.equal(dictA.stats().glossaryHash, hashA)

  writePack(dir, 'glossary.jsonl', [JSON.stringify({ term: '大阪', translation: '大阪', lang: 'ja' })])
  const dictB = createTranslationDictionary({
    builtinPackPath: '',
    builtinGlossaryPath: '',
    userDictionaryDir: dir
  })
  assert.notEqual(dictB.getGlossaryHash(), hashA)
})