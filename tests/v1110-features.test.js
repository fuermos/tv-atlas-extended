'use strict'

const test = require('node:test')
const assert = require('assert/strict')

if (typeof global.window === 'undefined') global.window = {}

const {
  DEFAULT_SUBTITLE_CONFIG,
  sanitizeSubtitleConfig
} = require('../subtitle.js')
const SubtitleStyle = require('../renderer/subtitle-style.js')

test('v1.11 subtitle style defaults and legacy config fallback', () => {
  assert.equal(DEFAULT_SUBTITLE_CONFIG.inlineFontSize, 15)
  assert.equal(DEFAULT_SUBTITLE_CONFIG.subtitleBackgroundOpacity, 0)
  assert.equal(DEFAULT_SUBTITLE_CONFIG.subtitleOutline, 0)
  assert.equal(DEFAULT_SUBTITLE_CONFIG.subtitleMaxLines, 2)
  const legacy = { model: 'hy-mt3-1.8b', overlayFontSize: 30 }
  const config = sanitizeSubtitleConfig(legacy, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(config.inlineFontSize, 15)
  assert.equal(config.subtitleBackgroundOpacity, 0)
  assert.equal(config.subtitleOutline, 0)
  assert.equal(config.subtitleMaxLines, 2)
  assert.equal(config.overlayFontSize, 30)
})

test('v1.11 sanitizeSubtitleConfig clamps and rounds subtitle style values', () => {
  const config = sanitizeSubtitleConfig({
    inlineFontSize: 99,
    subtitleBackgroundOpacity: 1.5,
    subtitleOutline: 9,
    subtitleMaxLines: 9
  }, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(config.inlineFontSize, 32)
  assert.equal(config.subtitleBackgroundOpacity, 0.9)
  assert.equal(config.subtitleOutline, 4)
  assert.equal(config.subtitleMaxLines, 3)

  const low = sanitizeSubtitleConfig({
    inlineFontSize: 1,
    subtitleBackgroundOpacity: -0.4,
    subtitleOutline: -2,
    subtitleMaxLines: 0
  }, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(low.inlineFontSize, 12)
  assert.equal(low.subtitleBackgroundOpacity, 0)
  assert.equal(low.subtitleOutline, 0)
  assert.equal(low.subtitleMaxLines, 1)

  const rounded = sanitizeSubtitleConfig({
    inlineFontSize: 17.6,
    subtitleBackgroundOpacity: 0.456,
    subtitleOutline: 1.26,
    subtitleMaxLines: 2.4
  }, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(rounded.inlineFontSize, 18)
  assert.equal(rounded.subtitleBackgroundOpacity, 0.46)
  assert.equal(rounded.subtitleOutline, 1.5)
  assert.equal(rounded.subtitleMaxLines, 2)

  const invalid = sanitizeSubtitleConfig({
    inlineFontSize: 'nope',
    subtitleBackgroundOpacity: 'nope',
    subtitleOutline: 'nope',
    subtitleMaxLines: 'nope'
  }, DEFAULT_SUBTITLE_CONFIG)
  assert.equal(invalid.inlineFontSize, 15)
  assert.equal(invalid.subtitleBackgroundOpacity, 0)
  assert.equal(invalid.subtitleOutline, 0)
  assert.equal(invalid.subtitleMaxLines, 2)
})

test('v1.11 subtitle style round-trips explicit values with fallback', () => {
  const previous = sanitizeSubtitleConfig({
    inlineFontSize: 18,
    subtitleBackgroundOpacity: 0.35,
    subtitleOutline: 1.5,
    subtitleMaxLines: 3
  }, DEFAULT_SUBTITLE_CONFIG)
  const preserved = sanitizeSubtitleConfig({ model: 'custom-model' }, previous)
  assert.equal(preserved.inlineFontSize, 18)
  assert.equal(preserved.subtitleBackgroundOpacity, 0.35)
  assert.equal(preserved.subtitleOutline, 1.5)
  assert.equal(preserved.subtitleMaxLines, 3)
  const updated = sanitizeSubtitleConfig({ subtitleOutline: 2 }, previous)
  assert.equal(updated.subtitleOutline, 2)
  assert.equal(updated.inlineFontSize, 18)
})

test('v1.11 shared renderer style helper normalizes and builds CSS variables', () => {
  assert.deepEqual(SubtitleStyle.normalize(null), {
    inlineFontSize: 15,
    subtitleBackgroundOpacity: 0,
    subtitleOutline: 0,
    subtitleMaxLines: 2
  })
  assert.deepEqual(SubtitleStyle.normalize({
    inlineFontSize: 100,
    subtitleBackgroundOpacity: 4,
    subtitleOutline: 9,
    subtitleMaxLines: 1
  }), {
    inlineFontSize: 32,
    subtitleBackgroundOpacity: 0.9,
    subtitleOutline: 4,
    subtitleMaxLines: 1
  })
  assert.deepEqual(SubtitleStyle.inlineVars({
    inlineFontSize: 20,
    subtitleBackgroundOpacity: 0.5,
    subtitleOutline: 1.5,
    subtitleMaxLines: 3
  }), {
    '--sub-font-size': '20px',
    '--sub-bg-opacity': '0.5',
    '--sub-outline': '1.5px',
    '--sub-line-clamp': '3',
    '--sub-max-height': '184px'
  })
  assert.deepEqual(SubtitleStyle.overlayVars({
    inlineFontSize: 20,
    subtitleOutline: 1,
    subtitleMaxLines: 1
  }), {
    '--overlay-outline': '1px',
    '--overlay-line-clamp': '1'
  })
})

test('v1.11 subtitle style preview model switches inline and overlay modes', () => {
  const inline = SubtitleStyle.previewModel({
    inlineFontSize: 22,
    subtitleBackgroundOpacity: 0.4,
    subtitleOutline: 2,
    subtitleMaxLines: 3
  }, { displayMode: 'inline', showOriginal: true })
  assert.equal(inline.overlay, false)
  assert.equal(inline.showOriginal, true)
  assert.equal(inline.variables['--sub-font-size'], '22px')
  assert.equal(inline.variables['--sub-bg-opacity'], '0.4')
  assert.equal(inline.variables['--sub-outline'], '2px')
  assert.equal(inline.variables['--sub-line-clamp'], '3')
  assert.equal(inline.variables['--preview-overlay-bg'], 'transparent')
  assert.match(inline.summary, /内置字幕 · 22px · 描边 2px · 最多 3 行/)

  const overlay = SubtitleStyle.previewModel({
    inlineFontSize: 22,
    subtitleBackgroundOpacity: 0.4,
    subtitleOutline: 1.5,
    subtitleMaxLines: 1
  }, {
    displayMode: 'overlay',
    overlayFontSize: 30,
    overlayOpacity: 0.8,
    showOriginal: false
  })
  assert.equal(overlay.overlay, true)
  assert.equal(overlay.showOriginal, false)
  assert.equal(overlay.variables['--sub-font-size'], '30px')
  assert.equal(overlay.variables['--sub-bg-opacity'], '0')
  assert.equal(overlay.variables['--sub-outline'], '1.5px')
  assert.equal(overlay.variables['--sub-line-clamp'], '1')
  assert.equal(overlay.variables['--preview-overlay-bg'], 'rgba(8, 10, 16, 0.62)')
  assert.match(overlay.summary, /悬浮字幕窗 · 30px · 描边 1.5px · 最多 1 行/)
})

test('v1.11 subtitle style applyVars writes CSS custom properties', () => {
  const values = {}
  const element = { style: { setProperty: (name, value) => { values[name] = value } } }
  SubtitleStyle.applyVars(element, { '--sub-font-size': '18px', '--skip-me': null })
  assert.deepEqual(values, { '--sub-font-size': '18px' })
  SubtitleStyle.applyVars(null, { '--x': '1' })
})