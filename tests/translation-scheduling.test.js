'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const {
  createSubtitleEngine,
  buildTranslationBody,
  countPreviewUnits,
  isUsefulPreviewSource,
  hasUsefulPartialIncrement,
  normalizeComparableSource,
  isPersistableCacheSource,
  canReusePartialTranslation,
  extractCompleteClauseSource,
  previewTranslationSource,
  previewTranslationSourceFor,
  isUsefulEarlyDraftSource,
  canReuseSpeculativeTranslation,
  evaluateSentenceCompleteness,
  decideSilenceEndpoint,
  sanitizeSubtitleConfig,
  migrateLegacySubtitleDefaults,
  isTranslationEnabled,
  SUBTITLE_CONFIG_VERSION,
  DEFAULT_SUBTITLE_CONFIG,
  REALTIME_VAD,
  endsWithSentencePunctuation,
  shouldEarlyFinalizePartial,
  createTranslationSingleflight,
  createTranslationCache,
  translationCacheKey,
  normalizeLegacyComparableSource,
  translationLegacyCacheKey,
  MIN_PERSIST_CACHE_CHARS,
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
  // 1.2.8: NFKC folds full-width digits/Latin into the same cache-normalized form.
  assert.equal(normalizeComparableSource('５０％ OFF！'), normalizeComparableSource('50% off!'))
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

test('buildTranslationBody uses Hy-MT3 single-turn prompt and official sampling', () => {
  const config = { model: 'hy-mt3-1.8b', baseUrl: 'http://192.168.0.3:1234/v1', apiKey: '' }
  const streamBody = buildTranslationBody(config, 'Hello there', null, true)
  assert.equal(streamBody.model, 'hy-mt3-1.8b')
  assert.equal(streamBody.stream, true)
  assert.equal(streamBody.max_tokens, 128)
  assert.equal(streamBody.temperature, 0.7)
  assert.equal(streamBody.top_p, 0.6)
  assert.equal(streamBody.top_k, 20)
  assert.equal(streamBody.repetition_penalty, 1.05)
  assert.deepEqual(streamBody.chat_template_kwargs, { enable_thinking: false })
  assert.equal(streamBody.messages.length, 1)
  assert.equal(streamBody.messages[0].role, 'user')
  assert.ok(streamBody.messages[0].content.startsWith('将以下文本翻译为简体中文'))
  assert.ok(streamBody.messages[0].content.endsWith('\n\nHello there'))

  // 1.2.10 A/B: previous pair is not sent as extra turns in the pure single-turn prompt.
  const finalBody = buildTranslationBody(config, 'Good evening', { source: 'Hello there', translation: '你好' }, false)
  assert.equal(finalBody.stream, false)
  assert.equal(finalBody.messages.length, 1)
  assert.ok(finalBody.messages[0].content.endsWith('\n\nGood evening'))

  const longBody = buildTranslationBody(config, 'A'.repeat(400), null, true)
  assert.equal(longBody.max_tokens, 512)

  const glossaryBody = buildTranslationBody(config, 'Apple released the ⟦G1⟧ today in ⟦G2⟧.', null, false)
  assert.match(glossaryBody.messages[0].content, /原样保留源文本中的 ⟦G1⟧、⟦G2⟧ 等占位符/)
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

test('shouldEarlyFinalizePartial only early-cuts strongly complete latest hypotheses', () => {
  assert.equal(shouldEarlyFinalizePartial('The boy.', 'The boy ran', 0), false)
  assert.equal(shouldEarlyFinalizePartial('The boy.', 'The boy ran', 256), false, 'an extended unfinished hypothesis must not cut on the stale period')
  assert.equal(shouldEarlyFinalizePartial('The boy.', '', 256), true)
  assert.equal(shouldEarlyFinalizePartial('The boy ran', 'The boy ran home.', 224), false)
  assert.equal(shouldEarlyFinalizePartial('The boy ran', 'The boy ran home.', 256), true)
  assert.equal(shouldEarlyFinalizePartial('And presented him with.', '', 256), false)
  // SenseVoice auto-periods partials; Japanese/Korean need a finite ending.
  assert.equal(shouldEarlyFinalizePartial('うちの中学は弁当制で。', '', 256, 'ja'), false)
  assert.equal(shouldEarlyFinalizePartial('今日はここまでです。', '', 256, 'ja'), true)
  assert.equal(shouldEarlyFinalizePartial('학교에 가고.', '', 256, 'ko'), false)
  assert.equal(shouldEarlyFinalizePartial('오늘은 여기까지입니다.', '', 256, 'ko'), true)
  assert.equal(shouldEarlyFinalizePartial('누가 진짜.', '', 256, 'ko'), false)
})

test('evaluateSentenceCompleteness classifies punctuation, final forms and continuation endings', () => {
  const enComplete = evaluateSentenceCompleteness('The boy ran home.')
  assert.equal(enComplete.tier, 'complete')
  assert.equal(enComplete.strongEnding, true)
  const enContinuation = evaluateSentenceCompleteness('And presented him with.')
  assert.equal(enContinuation.tier, 'incomplete')
  assert.equal(enContinuation.reason, 'continuation')
  const shortEn = evaluateSentenceCompleteness('The.')
  assert.equal(shortEn.tier, 'short')

  const jaComplete = evaluateSentenceCompleteness('今日はここまでです。', 'ja')
  assert.equal(jaComplete.tier, 'complete')
  assert.equal(jaComplete.strongEnding, true)
  const jaContinuation = evaluateSentenceCompleteness('うちの中学は弁当制で。', 'ja')
  assert.equal(jaContinuation.tier, 'incomplete')
  const jaNoPunctComplete = evaluateSentenceCompleteness('ありがとうございました', 'ja')
  assert.equal(jaNoPunctComplete.tier, 'complete')
  // Lexicalized greetings end in a particle kana but are complete sentences.
  const jaGreeting = evaluateSentenceCompleteness('みなさん、こんにちは。', 'ja')
  assert.equal(jaGreeting.tier, 'complete')
  assert.equal(jaGreeting.strongEnding, true)
  assert.equal(evaluateSentenceCompleteness('それでは', 'ja').tier, 'incomplete')
  const jaPunctAuto = evaluateSentenceCompleteness('누가 진짜.', 'ko')
  assert.equal(jaPunctAuto.tier, 'complete')
  assert.equal(jaPunctAuto.strongEnding, false, 'Korean partial with auto-period but no finite ending is weak')

  const koComplete = evaluateSentenceCompleteness('오늘은 여기까지입니다.', 'ko')
  assert.equal(koComplete.tier, 'complete')
  assert.equal(koComplete.strongEnding, true)
  const koQuestion = evaluateSentenceCompleteness('어디에 갑니까?', 'ko')
  assert.equal(koQuestion.tier, 'complete')
  assert.equal(koQuestion.strongEnding, true)
  const koContinuation = evaluateSentenceCompleteness('학교에 가고.', 'ko')
  assert.equal(koContinuation.tier, 'incomplete')
  const koPlainFinal = evaluateSentenceCompleteness('학교에 간다', 'ko')
  assert.equal(koPlainFinal.tier, 'complete')
  assert.equal(koPlainFinal.strongEnding, true)
})

test('decideSilenceEndpoint waits on continuations, uses Smart Turn on ambiguity and caps waits', () => {
  const vs = REALTIME_VAD
  const complete = evaluateSentenceCompleteness('The boy ran home.')
  const incomplete = evaluateSentenceCompleteness('And presented him with.')
  const weakComplete = evaluateSentenceCompleteness('누가 진짜.', 'ko')
  assert.deepEqual(decideSilenceEndpoint(complete, 0.1, 280, vs), { finish: true, reason: 'silence_complete' })
  assert.equal(decideSilenceEndpoint(incomplete, 0.2, 500, vs).finish, false)
  assert.equal(decideSilenceEndpoint(incomplete, 0.2, 900, vs).reason, 'silence_incomplete_extended')
  assert.equal(decideSilenceEndpoint(incomplete, 0.95, 300, vs).reason, 'silence_turn_confident')
  assert.equal(decideSilenceEndpoint(weakComplete, 0.8, 320, vs).reason, 'silence_complete')
  assert.equal(decideSilenceEndpoint(weakComplete, 0.2, 320, vs).finish, false)
  assert.equal(decideSilenceEndpoint(weakComplete, null, 320, vs).finish, false)
  assert.equal(decideSilenceEndpoint(weakComplete, null, 600, vs).reason, 'silence_complete')
  const unknown = { tier: 'unknown', strongEnding: false }
  assert.equal(decideSilenceEndpoint(unknown, 0.7, 300, vs).reason, 'silence_turn')
  assert.equal(decideSilenceEndpoint(unknown, 0.4, 300, vs).finish, false)
  assert.equal(decideSilenceEndpoint(unknown, 0.4, 600, vs).reason, 'silence_ambiguous')
  assert.equal(decideSilenceEndpoint(unknown, null, 300, vs).finish, false)
  assert.equal(decideSilenceEndpoint(unknown, null, 600, vs).finish, true)
})

test('isPersistableCacheSource filters tiny ASR fragments', () => {
  assert.equal(MIN_PERSIST_CACHE_CHARS, 4)
  assert.equal(isPersistableCacheSource('The.'), false)
  assert.equal(isPersistableCacheSource('は。'), false)
  assert.equal(isPersistableCacheSource('嗯.'), false)
  assert.equal(isPersistableCacheSource('Hello there'), true)
  assert.equal(isPersistableCacheSource('안녕하세요'), true)
  assert.equal(isPersistableCacheSource('...'), false)
})

test('createTranslationSingleflight coalesces same-key calls and aborts only when all listeners leave', async () => {
  let calls = 0
  let captured = null
  let release = null
  const run = createTranslationSingleflight((source, config, prev, timeoutMs, handlers) => {
    calls += 1
    captured = handlers
    return new Promise((resolve, reject) => {
      release = resolve
      handlers.signal.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      }, { once: true })
    })
  })
  const deltas = []
  const events = []
  const p1 = run('key-1', 'Hello there', {}, null, 1000, { onDelta: value => deltas.push('one:' + value) })
  const p2 = run('key-1', 'Hello there', {}, null, 1000, {
    onDelta: value => deltas.push('two:' + value),
    onEvent: event => events.push(event.type)
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 1)
  captured.onDelta('你好')
  release('你好呀')
  assert.equal(await p1, '你好呀')
  assert.equal(await p2, '你好呀')
  assert.ok(deltas.includes('one:你好'))
  assert.ok(deltas.includes('two:你好'))
  assert.ok(events.includes('join'))

  let secondAbortedSignal = null
  const run2 = createTranslationSingleflight((source, config, prev, timeoutMs, handlers) => {
    secondAbortedSignal = handlers.signal
    return new Promise((resolve, reject) => {
      handlers.signal.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      }, { once: true })
    })
  })
  const c1 = new AbortController()
  const c2 = new AbortController()
  const a = run2('key-2', 'Sentence', {}, null, 1000, { signal: c1.signal })
  const b = run2('key-2', 'Sentence', {}, null, 1000, { signal: c2.signal })
  await new Promise(resolve => setImmediate(resolve))
  c1.abort()
  await assert.rejects(a, error => error && error.name === 'AbortError')
  assert.equal(secondAbortedSignal.aborted, false)
  c2.abort()
  await assert.rejects(b, error => error && error.name === 'AbortError')
  assert.equal(secondAbortedSignal.aborted, true)
})

test('early preview translates unpunctuated Korean/Japanese prefixes as drafts; clause mode keeps 1.2.4 gating', () => {
  const early = { previewMode: 'early' }
  const clause = { previewMode: 'clause' }
  assert.deepEqual(previewTranslationSourceFor('', early), { source: '', draft: false })
  assert.deepEqual(previewTranslationSourceFor('うちの', early), { source: '', draft: false })
  assert.deepEqual(previewTranslationSourceFor('Hello', early), { source: '', draft: false })
  const ja = previewTranslationSourceFor('うちの中学', early)
  assert.equal(ja.draft, true)
  assert.equal(ja.source, 'うちの中学')
  assert.deepEqual(previewTranslationSourceFor('うちの中学', clause), { source: '', draft: false })
  const ko = previewTranslationSourceFor('안녕하세요 여러분', early)
  assert.equal(ko.draft, true)
  assert.equal(ko.source, '안녕하세요 여러분')
  assert.deepEqual(previewTranslationSourceFor('안녕하세요 여러분', clause), { source: '', draft: false })
  // Closed clauses stay non-draft in both modes.
  assert.deepEqual(previewTranslationSourceFor('Hello everyone, welcome to the show', early), { source: 'Hello everyone,', draft: false })
  assert.deepEqual(previewTranslationSourceFor('Hello everyone, welcome to the show', clause), { source: 'Hello everyone,', draft: false })
  // English/Latin unpunctuated prefixes stay on the 1.2.4 closed-clause
  // policy (the model tends to guess the rest of half an English phrase).
  assert.deepEqual(previewTranslationSourceFor('The boy ran.', early), { source: '', draft: false })
  assert.deepEqual(previewTranslationSourceFor('Hello there everyone', early), { source: '', draft: false })
  assert.deepEqual(previewTranslationSourceFor('The boy ran.', clause), { source: '', draft: false })
  assert.equal(isUsefulEarlyDraftSource('うちの中学'), true)
  assert.equal(isUsefulEarlyDraftSource('안녕하세요'), true)
  assert.equal(isUsefulEarlyDraftSource('The boy ran'), false)
  // Terminal Japanese/Korean punctuation may be SenseVoice's automatic
  // period; early mode still treats the confirmed prefix as a draft.
  assert.deepEqual(previewTranslationSourceFor('うちの中学は。', early), { source: 'うちの中学は。', draft: true })
})

test('speculative translation is reused only for the same normalized final text', () => {
  assert.equal(canReuseSpeculativeTranslation(
    '50円の学校販売の パン を 買う。',
    '50円の学校販売のパンを買う。',
    '买一个售价50日元的学校出售的面包。'
  ), true)
  assert.equal(canReuseSpeculativeTranslation(
    '50円の学校販売のパン',
    '50円の学校販売のパンを買う。',
    '买一个售价50日元的学校出售的面包。'
  ), false)
  assert.equal(canReuseSpeculativeTranslation('Hello there', 'Hello there!', ''), false)
  assert.equal(canReuseSpeculativeTranslation('...', '...', '随便'), false)
})

test('default translation model is hy-mt3-1.8b and LAN endpoint migrates legacy loopback', () => {
  assert.equal(DEFAULT_SUBTITLE_CONFIG.model, 'hy-mt3-1.8b')
  assert.equal(DEFAULT_SUBTITLE_CONFIG.baseUrl, 'http://192.168.0.3:1234/v1')
  assert.equal(sanitizeSubtitleConfig({}, DEFAULT_SUBTITLE_CONFIG).model, 'hy-mt3-1.8b')
  assert.equal(sanitizeSubtitleConfig({ model: '  ' }, DEFAULT_SUBTITLE_CONFIG).model, 'hy-mt3-1.8b')
  assert.equal(sanitizeSubtitleConfig({ model: 'custom-model' }, DEFAULT_SUBTITLE_CONFIG).model, 'custom-model')
  // 旧 state.json 没有 model 字段时由默认配置补齐；旧 LM Studio loopback 默认地址迁到局域网地址。
  const legacyState = { baseUrl: 'http://127.0.0.1:1234/v1', apiKey: '' }
  const migrated = sanitizeSubtitleConfig(legacyState, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(migrated.model, 'hy-mt3-1.8b')
  assert.equal(migrated.baseUrl, 'http://192.168.0.3:1234/v1')
  assert.equal(sanitizeSubtitleConfig({ baseUrl: 'http://localhost:1234/v1' }, DEFAULT_SUBTITLE_CONFIG).baseUrl, 'http://192.168.0.3:1234/v1')
  assert.equal(sanitizeSubtitleConfig({ baseUrl: 'http://127.0.0.1:12345/v1' }, DEFAULT_SUBTITLE_CONFIG).baseUrl, 'http://127.0.0.1:12345/v1')
  assert.equal(sanitizeSubtitleConfig({ baseUrl: 'http://192.168.0.50:1234/v1' }, DEFAULT_SUBTITLE_CONFIG).baseUrl, 'http://192.168.0.50:1234/v1')
})

test('legacy default models migrate to hy-mt3-1.8b once and manual choices persist', () => {
  assert.equal(SUBTITLE_CONFIG_VERSION, 3)
  assert.equal(DEFAULT_SUBTITLE_CONFIG.defaultsVersion, 3)
  assert.equal(sanitizeSubtitleConfig({}, DEFAULT_SUBTITLE_CONFIG).defaultsVersion, 3)

  for (const legacyModel of ['hy-mt2-1.8b', 'qwen3-4b-instruct-2507', ' HY-MT2-1.8B ']) {
    const migrated = migrateLegacySubtitleDefaults({
      baseUrl: 'http://127.0.0.1:1234/v1',
      model: legacyModel,
      apiKey: ''
    })
    assert.equal(migrated.model, 'hy-mt3-1.8b')
    assert.equal(migrated.defaultsVersion, 3)
    const sanitized = sanitizeSubtitleConfig(migrated, DEFAULT_SUBTITLE_CONFIG)
    assert.equal(sanitized.model, 'hy-mt3-1.8b')
    assert.equal(sanitized.baseUrl, 'http://192.168.0.3:1234/v1')
    assert.equal(sanitized.defaultsVersion, 3)
  }

  // 自定义模型不会被默认迁移覆盖。
  assert.equal(migrateLegacySubtitleDefaults({ model: 'custom-model' }).model, 'custom-model')
  // 已完成迁移（defaultsVersion >= 2）后，用户显式保存 hy-mt2 应保留，不再被强制覆盖。
  const manual = migrateLegacySubtitleDefaults({ model: 'hy-mt2-1.8b', defaultsVersion: 2 })
  assert.equal(manual.model, 'hy-mt2-1.8b')
  assert.equal(manual.translateEnabled, false)
  assert.equal(manual.defaultsVersion, 3)
  assert.equal(sanitizeSubtitleConfig({ model: 'hy-mt2-1.8b' }, DEFAULT_SUBTITLE_CONFIG).model, 'hy-mt2-1.8b')
})

test('overlay settings default off and sanitize font size and opacity', () => {
  assert.equal(DEFAULT_SUBTITLE_CONFIG.overlayEnabled, false)
  assert.equal(DEFAULT_SUBTITLE_CONFIG.overlayFontSize, 24)
  assert.equal(DEFAULT_SUBTITLE_CONFIG.overlayOpacity, 0.85)
  const defaults = sanitizeSubtitleConfig({}, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(defaults.overlayEnabled, false)
  assert.equal(defaults.overlayFontSize, 24)
  assert.equal(defaults.overlayOpacity, 0.85)
  assert.equal(sanitizeSubtitleConfig({ overlayEnabled: true, overlayFontSize: 5, overlayOpacity: 0 }, DEFAULT_SUBTITLE_CONFIG).overlayFontSize, 14)
  assert.equal(sanitizeSubtitleConfig({ overlayEnabled: true, overlayFontSize: 99 }, DEFAULT_SUBTITLE_CONFIG).overlayFontSize, 48)
  assert.equal(sanitizeSubtitleConfig({ overlayOpacity: 0 }, DEFAULT_SUBTITLE_CONFIG).overlayOpacity, 0.2)
  assert.equal(sanitizeSubtitleConfig({ overlayOpacity: 5 }, DEFAULT_SUBTITLE_CONFIG).overlayOpacity, 1)
  assert.equal(sanitizeSubtitleConfig({ overlayEnabled: true }, DEFAULT_SUBTITLE_CONFIG).overlayEnabled, true)
})

test('previewMode defaults to early for legacy config and sanitizes invalid values', () => {
  assert.equal(DEFAULT_SUBTITLE_CONFIG.previewMode, 'early')
  assert.equal(sanitizeSubtitleConfig({}, DEFAULT_SUBTITLE_CONFIG).previewMode, 'early')
  assert.equal(sanitizeSubtitleConfig({ previewMode: 'clause' }, DEFAULT_SUBTITLE_CONFIG).previewMode, 'clause')
  assert.equal(sanitizeSubtitleConfig({ previewMode: 'weird' }, DEFAULT_SUBTITLE_CONFIG).previewMode, 'early')
  const legacy = Object.assign({}, DEFAULT_SUBTITLE_CONFIG)
  delete legacy.previewMode
  assert.equal(sanitizeSubtitleConfig({ model: 'hy-mt2-1.8b' }, legacy).previewMode, 'early')
})

test('dictionaryEnabled defaults to true and can be turned off', () => {
  assert.equal(DEFAULT_SUBTITLE_CONFIG.dictionaryEnabled, true)
  assert.equal(sanitizeSubtitleConfig({}, DEFAULT_SUBTITLE_CONFIG).dictionaryEnabled, true)
  assert.equal(sanitizeSubtitleConfig({ dictionaryEnabled: false }, DEFAULT_SUBTITLE_CONFIG).dictionaryEnabled, false)
  const legacy = Object.assign({}, DEFAULT_SUBTITLE_CONFIG)
  delete legacy.dictionaryEnabled
  assert.equal(sanitizeSubtitleConfig({ model: 'hy-mt2-1.8b' }, legacy).dictionaryEnabled, true)
})

test('translateEnabled defaults to false and can be independently enabled', () => {
  assert.equal(DEFAULT_SUBTITLE_CONFIG.translateEnabled, false)
  const defaults = sanitizeSubtitleConfig({}, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(defaults.translateEnabled, false)
  assert.equal(isTranslationEnabled(defaults), false)
  const enabled = sanitizeSubtitleConfig({ translateEnabled: true }, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(enabled.translateEnabled, true)
  assert.equal(isTranslationEnabled(enabled), true)
  const originalOnly = sanitizeSubtitleConfig({ translateEnabled: false }, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(originalOnly.translateEnabled, false)
  assert.equal(isTranslationEnabled(originalOnly), false)
  assert.equal(isTranslationEnabled(null), false)
  assert.equal(isTranslationEnabled({}), false)
  // 旧配置缺少 translateEnabled 时也默认关闭翻译（1.3.1 起与字幕一致）。
  const legacy = Object.assign({}, DEFAULT_SUBTITLE_CONFIG)
  delete legacy.translateEnabled
  assert.equal(sanitizeSubtitleConfig({ model: 'hy-mt3-1.8b' }, legacy).translateEnabled, false)
  // 显式开启后保存 defaultsVersion 3；后续加载保持开启。
  const saved = migrateLegacySubtitleDefaults({ model: 'hy-mt3-1.8b', defaultsVersion: 3, translateEnabled: true })
  assert.equal(saved.translateEnabled, true)
  // 关闭翻译不重置其他字幕配置。
  const kept = sanitizeSubtitleConfig({ model: 'custom', translateEnabled: false, overlayEnabled: true }, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(kept.model, 'custom')
  assert.equal(kept.overlayEnabled, true)
  assert.equal(kept.translateEnabled, false)
})

test('realtime VAD keeps 3400ms soft cap, 5200ms extend cap and adaptive pause endpoints', () => {
  assert.equal(REALTIME_VAD.maxUtteranceMs, 3400)
  assert.equal(REALTIME_VAD.maxUtteranceExtendMs, 5200)
  assert.equal(REALTIME_VAD.silenceEndMs, 280)
  assert.equal(REALTIME_VAD.ambiguousSilenceEndMs, 600)
  assert.equal(REALTIME_VAD.incompleteSilenceEndMs, 900)
  assert.equal(REALTIME_VAD.partialIntervalMs, 280)
})

test('translation cache is LRU-bounded and keyed by endpoint/model/normalized text', () => {
  const cache = createTranslationCache(2)
  const cfg = { baseUrl: 'http://127.0.0.1:1234/v1/', model: 'hy-mt2-1.8b' }
  const key1 = translationCacheKey(cfg, 'Hello there!')
  const key2 = translationCacheKey(cfg, 'hello there')
  assert.equal(key1, key2)
  assert.ok(key1.startsWith('v3|zh-Hans|p2|http://127.0.0.1:1234/v1|hy-mt2-1.8b|gnone|'))
  assert.notEqual(key1, translationCacheKey(cfg, 'Good evening'))
  assert.notEqual(key1, translationCacheKey({ ...cfg, model: 'other' }, 'Hello there!'))
  assert.notEqual(key1, translationCacheKey(cfg, 'Hello there!', 'abc123def456'), 'glossary hash is part of the cache key')
  assert.equal(translationCacheKey(cfg, '５０％！'), translationCacheKey(cfg, '50%!'))
  // 1.2.8 legacy read-through key matches the v2 shape; 1.2.10 bumped prompt version to p2 so old p1 rows do not stale-hit.
  assert.equal(
    translationLegacyCacheKey(cfg, 'Hello there!'),
    'v2|zh-Hans|p2|http://127.0.0.1:1234/v1|hy-mt2-1.8b|hellothere'
  )
  assert.equal(normalizeLegacyComparableSource('  Hello,   WORLD! '), 'helloworld')
  assert.notEqual(normalizeLegacyComparableSource('５０％'), normalizeComparableSource('５０％'))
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
test('1.2.8 getCacheStats awaits the async store stats and includes dictionary + Smart Turn state', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-stats-test-'))
  const appDir = path.join(__dirname, '..')
  const engine = createSubtitleEngine({
    appDir,
    resourcesPath: appDir,
    isPackaged: false,
    dataDir,
    getConfig: () => ({}),
    sendToRenderer: () => {}
  })
  try {
    const stats = await engine.getCacheStats()
    assert.equal(stats.backend, 'sqlite')
    assert.equal(stats.effective, 'sqlite')
    assert.equal(typeof stats.sqlite.entries, 'number')
    assert.equal(stats.sqlite.entries, 0)
    assert.equal(stats.sqlite.cumulativeHits, 0)
    assert.equal(stats.sqlite.hitRows, 0)
    assert.equal(stats.dictionary.phrases, 825)
    assert.equal(stats.dictionary.glossaryHash, 'none')
    assert.equal(typeof stats.smartTurn.ready, 'boolean')
    assert.equal(stats.smartTurn.model, 'smart-turn-v3.2-int8.onnx')
  } finally {
    engine.stop()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})
