'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  buildTranslationBody,
  countPreviewUnits,
  isUsefulPreviewSource,
  hasUsefulPartialIncrement,
  normalizeComparableSource,
  canReusePartialTranslation,
  extractCompleteClauseSource,
  previewTranslationSource,
  endsWithSentencePunctuation,
  shouldEarlyFinalizePartial,
  createTranslationCache,
  translationCacheKey,
  cleanTranslation
} = require('../subtitle')

test('preview source gating skips short English and short CJK fragments', () => {
  assert.equal(isUsefulPreviewSource('Hello there'), true)
  assert.equal(isUsefulPreviewSource('Supercalifragilistic'), true)
  assert.equal(isUsefulPreviewSource('Hello'), false)
  assert.equal(isUsefulPreviewSource('The.'), false)
  assert.equal(isUsefulPreviewSource('うちの中学'), true)
  assert.equal(isUsefulPreviewSource('うちの'), false)
  assert.equal(isUsefulPreviewSource('你好'), false)
  assert.equal(isUsefulPreviewSource('你好世界'), true)
  assert.equal(isUsefulPreviewSource('안녕하세요'), true)
  assert.equal(isUsefulPreviewSource('안녕'), false)
})

test('partial translation increments need 2 English tokens or 3 CJK units', () => {
  assert.equal(hasUsefulPartialIncrement('And presented him', 'And presented him with'), false)
  assert.equal(hasUsefulPartialIncrement('And presented him with', 'And presented him with 50'), false)
  assert.equal(hasUsefulPartialIncrement('And presented him with', 'And presented him with 50 pieces'), true)
  assert.equal(hasUsefulPartialIncrement('And presented', 'And presented him'), false)
  assert.equal(hasUsefulPartialIncrement('The tribal', 'The tribal chieftain'), false)
  assert.equal(hasUsefulPartialIncrement('The tribal', 'The tribal chieftain called'), true)
  assert.equal(hasUsefulPartialIncrement('Hello there', 'Hello there.'), false)
  assert.equal(hasUsefulPartialIncrement('Hello there', 'Hello there!'), false)
  assert.equal(hasUsefulPartialIncrement('うちの中学', 'うちの中学は'), false)
  assert.equal(hasUsefulPartialIncrement('うちの中学', 'うちの中学は弁当'), true)
  assert.equal(hasUsefulPartialIncrement('うちの中学', 'うちの中学は弁当。'), true)
})

test('correction with enough new content can still trigger a partial translation', () => {
  assert.equal(hasUsefulPartialIncrement('Hello there', 'Good evening everyone here'), true)
  assert.equal(hasUsefulPartialIncrement('うちの中学', '私たちの新しい中学校'), true)
  assert.equal(hasUsefulPartialIncrement('Hello there', 'Hello, there'), false)
})

test('normalizeComparableSource ignores case, whitespace and punctuation for final reuse', () => {
  assert.equal(
    normalizeComparableSource('And presented him with 50 pieces of gold.'),
    normalizeComparableSource('and presented him with 50 pieces of gold')
  )
  assert.equal(
    normalizeComparableSource('うちの中学は弁当制で持っていけない場合は。'),
    normalizeComparableSource('うちの 中学は 弁当制で持っていけない場合は')
  )
  assert.notEqual(
    normalizeComparableSource('And presented him with 50 pieces'),
    normalizeComparableSource('And presented him with 50 pieces of gold')
  )
  assert.equal(normalizeComparableSource('...'), '')
})

test('canReusePartialTranslation only reuses a finished translation for the same text', () => {
  assert.equal(
    canReusePartialTranslation('And presented him with 50 pieces of gold.', 'And presented him with 50 pieces of gold', true, '并给了他50枚金币。'),
    true
  )
  assert.equal(
    canReusePartialTranslation('うちの 中学は 弁当制', 'うちの中学は弁当制。', true, '我们中学实行便当制。'),
    true
  )
  assert.equal(
    canReusePartialTranslation('And presented him with 50 pieces', 'And presented him with 50 pieces of gold.', true, '并给了他50枚金币。'),
    false
  )
  assert.equal(canReusePartialTranslation('Hello there', 'Hello there', false, '你好'), false)
  assert.equal(canReusePartialTranslation('Hello there', 'Hello there', true, ''), false)
  assert.equal(canReusePartialTranslation('', 'Hello there', true, '你好'), false)
})

test('countPreviewUnits counts CJK units, tokens and meaningful characters', () => {
  const units = countPreviewUnits('And presented him with 50 pieces')
  assert.equal(units.cjk, 0)
  assert.equal(units.tokens, 6)
  assert.equal(units.longest, 9)
  const jp = countPreviewUnits('うちの中学は弁当。')
  assert.equal(jp.cjk, 8)
})

test('buildTranslationBody disables thinking and keeps streaming budget', () => {
  const config = { model: 'hy-mt2-1.8b', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: '' }
  const streamBody = buildTranslationBody(config, 'Hello there', null, true)
  assert.equal(streamBody.model, 'hy-mt2-1.8b')
  assert.equal(streamBody.stream, true)
  assert.equal(streamBody.max_tokens, 140)
  assert.equal(streamBody.temperature, 0)
  assert.deepEqual(streamBody.chat_template_kwargs, { enable_thinking: false })
  assert.equal(streamBody.messages.length, 2)

  const finalBody = buildTranslationBody(config, 'Good evening', { source: 'Hello there', translation: '你好' }, false)
  assert.equal(finalBody.stream, false)
  assert.equal(finalBody.max_tokens, 180)
  assert.equal(finalBody.messages.length, 4)
  assert.equal(finalBody.messages[1].role, 'user')
  assert.equal(finalBody.messages[1].content, 'Hello there')
  assert.equal(finalBody.messages[2].role, 'assistant')
  assert.equal(finalBody.messages[2].content, '你好')
  assert.equal(finalBody.messages[3].content, 'Good evening')
})

test('cleanTranslation strips wrappers without trimming normal text', () => {
  assert.equal(cleanTranslation('“你好，世界。”'), '你好，世界。')
  assert.equal(cleanTranslation('译文：大家好'), '大家好')
  assert.equal(cleanTranslation('```\n晚安\n```'), '晚安')
})

test('clause extraction keeps only closed clauses', () => {
  assert.equal(extractCompleteClauseSource('The tribal chieftain called for'), '')
  assert.equal(extractCompleteClauseSource('The tribal chieftain called for the boy.'), 'The tribal chieftain called for the boy.')
  assert.equal(extractCompleteClauseSource('Hello everyone, welcome to the show'), 'Hello everyone,')
  assert.equal(extractCompleteClauseSource('Hello everyone, welcome to the show,'), 'Hello everyone, welcome to the show,')
  assert.equal(extractCompleteClauseSource('50.5 percent is fine'), '')
  assert.equal(extractCompleteClauseSource('うちの中学は、弁当制です'), 'うちの中学は、')
  assert.equal(extractCompleteClauseSource('“Hello.” Next'), '“Hello.”')
  assert.equal(extractCompleteClauseSource('...'), '')
  assert.equal(extractCompleteClauseSource('The end.'), 'The end.')
})

test('previewTranslationSource waits for a closed clause or long fallback', () => {
  assert.equal(previewTranslationSource('The tribal chieftain called for'), '')
  assert.equal(previewTranslationSource('The tribal chieftain called for the boy.'), '')
  assert.equal(previewTranslationSource('Hello everyone,'), 'Hello everyone,')
  assert.equal(previewTranslationSource('Hello everyone. Welcome there'), 'Hello everyone.')
  assert.equal(previewTranslationSource('Hello everyone, welcome to the show'), 'Hello everyone,')
  const longEnglish = Array.from({ length: 12 }, (_, i) => `word${i + 1}`).join(' ')
  assert.equal(previewTranslationSource(longEnglish), longEnglish)
  const longCjk = '一二三四五六七八九十一二三四五六七八九十一二三四'
  assert.equal(previewTranslationSource(longCjk), longCjk)
})

test('endsWithSentencePunctuation requires a meaningful sentence', () => {
  assert.equal(endsWithSentencePunctuation('The boy.'), true)
  assert.equal(endsWithSentencePunctuation('“Hello there!”'), true)
  assert.equal(endsWithSentencePunctuation('今天天气很好。'), true)
  assert.equal(endsWithSentencePunctuation('Mr.'), false)
  assert.equal(endsWithSentencePunctuation('The tribal chieftain called for'), false)
  assert.equal(endsWithSentencePunctuation('......'), false)
})

test('shouldEarlyFinalizePartial uses stable prefix or terminal punctuation during brief silence', () => {
  assert.equal(shouldEarlyFinalizePartial('The boy.', 'The boy ran', 0), false)
  assert.equal(shouldEarlyFinalizePartial('The boy.', 'The boy ran', 224), true)
  assert.equal(shouldEarlyFinalizePartial('The boy ran', 'The boy ran home.', 192), false)
  assert.equal(shouldEarlyFinalizePartial('The boy ran', 'The boy ran home.', 224), true)
})

test('translation cache is LRU-bounded and keyed by endpoint/model/normalized text', () => {
  const cache = createTranslationCache(2)
  const cfg = { baseUrl: 'http://127.0.0.1:1234/v1/', model: 'hy-mt2-1.8b' }
  const key1 = translationCacheKey(cfg, 'Hello there!')
  const key2 = translationCacheKey(cfg, 'hello there')
  assert.equal(key1, key2)
  assert.notEqual(key1, translationCacheKey(cfg, 'Good evening'))
  assert.notEqual(key1, translationCacheKey({ ...cfg, model: 'other' }, 'Hello there!'))
  cache.set(key1, '你好')
  cache.set(key2, '你好呀')
  assert.equal(cache.size, 1)
  assert.equal(cache.get(key2), '你好呀')
  const key3 = translationCacheKey(cfg, 'Good evening')
  cache.set(key3, '晚上好')
  assert.equal(cache.size, 2)
  cache.get(key2)
  const key4 = translationCacheKey(cfg, 'Good morning')
  cache.set(key4, '早上好')
  assert.equal(cache.size, 2)
  assert.equal(cache.has(key3), false)
  assert.equal(cache.has(key2), true)
  assert.equal(cache.get(key3), '')
  cache.clear()
  assert.equal(cache.size, 0)
})