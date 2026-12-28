// TV Atlas — shared subtitle style normalization and CSS variable helpers (1.11.0).
(function (root, factory) {
  'use strict'
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.TVSubtitleStyle = api
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict'

  const DEFAULTS = Object.freeze({
    inlineFontSize: 15,
    subtitleBackgroundOpacity: 0,
    subtitleOutline: 0,
    subtitleMaxLines: 2
  })

  function finiteNumber(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback
    const number = Number(value)
    return Number.isFinite(number) ? number : fallback
  }

  function normalize(input) {
    const source = input && typeof input === 'object' ? input : {}
    const inlineFontSize = Math.max(12, Math.min(32, Math.round(finiteNumber(source.inlineFontSize, DEFAULTS.inlineFontSize))))
    const subtitleBackgroundOpacity = Math.max(0, Math.min(0.9,
      Math.round(finiteNumber(source.subtitleBackgroundOpacity, DEFAULTS.subtitleBackgroundOpacity) * 100) / 100))
    const subtitleOutline = Math.max(0, Math.min(4,
      Math.round(finiteNumber(source.subtitleOutline, DEFAULTS.subtitleOutline) * 2) / 2))
    const subtitleMaxLines = Math.max(1, Math.min(3, Math.round(finiteNumber(source.subtitleMaxLines, DEFAULTS.subtitleMaxLines))))
    return { inlineFontSize, subtitleBackgroundOpacity, subtitleOutline, subtitleMaxLines }
  }

  function inlineVars(input) {
    const style = normalize(input)
    return {
      '--sub-font-size': style.inlineFontSize + 'px',
      '--sub-bg-opacity': String(style.subtitleBackgroundOpacity),
      '--sub-outline': style.subtitleOutline + 'px',
      '--sub-line-clamp': String(style.subtitleMaxLines),
      '--sub-max-height': Math.round(84 + style.inlineFontSize * (style.subtitleMaxLines * 1.38 + 0.85)) + 'px'
    }
  }

  function overlayVars(input) {
    const style = normalize(input)
    return {
      '--overlay-outline': style.subtitleOutline + 'px',
      '--overlay-line-clamp': String(style.subtitleMaxLines)
    }
  }

  function previewModel(input, options) {
    const style = normalize(input)
    const opts = options && typeof options === 'object' ? options : {}
    const overlay = opts.displayMode === 'overlay'
    const overlayFontSize = Math.max(14, Math.min(40, Math.round(finiteNumber(opts.overlayFontSize, 24))))
    const overlayOpacity = Math.max(0.2, Math.min(1, finiteNumber(opts.overlayOpacity, 0.85)))
    const showOriginal = opts.showOriginal !== false
    const variables = overlay
      ? {
          '--sub-font-size': overlayFontSize + 'px',
          '--sub-bg-opacity': '0',
          '--sub-outline': style.subtitleOutline + 'px',
          '--sub-line-clamp': String(style.subtitleMaxLines),
          '--preview-overlay-bg': 'rgba(8, 10, 16, ' + (0.78 * overlayOpacity).toFixed(2) + ')'
        }
      : {
          '--sub-font-size': style.inlineFontSize + 'px',
          '--sub-bg-opacity': String(style.subtitleBackgroundOpacity),
          '--sub-outline': style.subtitleOutline + 'px',
          '--sub-line-clamp': String(style.subtitleMaxLines),
          '--preview-overlay-bg': 'transparent'
        }
    const modeLabel = overlay ? '悬浮字幕窗' : '内置字幕'
    const size = overlay ? overlayFontSize : style.inlineFontSize
    return {
      overlay: overlay,
      showOriginal: showOriginal,
      style: style,
      variables: variables,
      summary: '实时预览 · ' + modeLabel + ' · ' + size + 'px · 描边 ' + style.subtitleOutline + 'px · 最多 ' + style.subtitleMaxLines + ' 行'
    }
  }

  function applyVars(element, variables) {
    if (!element || !element.style || !variables) return
    Object.keys(variables).forEach(name => {
      const value = variables[name]
      if (value === null || value === undefined) return
      element.style.setProperty(name, String(value))
    })
  }

  return {
    DEFAULTS: DEFAULTS,
    normalize: normalize,
    inlineVars: inlineVars,
    overlayVars: overlayVars,
    previewModel: previewModel,
    applyVars: applyVars
  }
})