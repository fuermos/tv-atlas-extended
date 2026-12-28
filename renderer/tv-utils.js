// TV Atlas — shared renderer utilities split out of renderer/app.js.
// Loaded as a classic script before app.js; exposes window.TVUtils.
(function () {
  'use strict'

  const THEME_PRESETS = {
    midnight: { label: '午夜', dark: true, accent: '#7c7ca8', background: '#13131d' },
    ocean: { label: '海洋', dark: true, accent: '#4aa8d8', background: '#0b1420' },
    aurora: { label: '极光', dark: true, accent: '#8e7cf0', background: '#141020' },
    forest: { label: '森林', dark: true, accent: '#5cc89a', background: '#0e1713' },
    ember: { label: '琥珀', dark: true, accent: '#f08a5d', background: '#1a1210' },
    dawn: { label: '晨光', dark: false, accent: '#b0663c', background: '#f3ede2' },
    contrast: { label: '高对比', dark: true, accent: '#ffe14d', background: '#000000' }
  }

  const THEME_VARS = [
    '--bg', '--fg', '--faint', '--dim', '--accent',
    '--map-bg', '--map-sphere', '--map-land', '--map-grid', '--map-outline', '--map-signal', '--map-tooltip',
    '--control-fill', '--hover-fill', '--selected-fill', '--panel-fill', '--panel-border'
  ]

  const MAX_STATION_MIRRORS = 6

  function cleanHttpUrl(raw, maxLength) {
    const value = typeof raw === 'string' ? raw.trim() : ''
    const limit = Number(maxLength) > 0 ? Number(maxLength) : 2048
    if (!value || value.length > limit) return ''
    if (/[\s\u0000-\u001f\u007f\\]/.test(value)) return ''
    if (!/^https?:\/\//i.test(value)) return ''
    try {
      const parsed = new URL(value)
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) return ''
      return parsed.href
    } catch (error) {
      return ''
    }
  }

  // All artwork must flow through the local same-origin / loopback proxy. If
  // the host does not expose an artwork proxy (unexpected), fail closed instead
  // of bypassing the proxy with a direct remote URL.
  function artworkSrc(raw) {
    const value = cleanHttpUrl(raw)
    if (!value) return ''
    const TA = window.tvAtlas
    if (!TA || typeof TA.artworkUrl !== 'function') return ''
    const proxied = TA.artworkUrl(value)
    return typeof proxied === 'string' ? proxied : ''
  }

  // Primary stream URL followed by alternate lines (mirrors), deduplicated and
  // filtered to credential-free http(s) URLs.
  function stationSources(station) {
    if (!station || typeof station !== 'object') return []
    const raw = [station.url]
    if (Array.isArray(station.mirrors)) raw.push(...station.mirrors)
    const output = []
    const seen = new Set()
    for (const item of raw) {
      const url = cleanHttpUrl(item)
      if (!url || seen.has(url)) continue
      seen.add(url)
      output.push(url)
      if (output.length >= 1 + MAX_STATION_MIRRORS) break
    }
    return output
  }

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }

  function parseHexColor(value) {
    const match = /^#?([0-9a-f]{6})$/i.exec(String(value || '').trim())
    if (!match) return null
    const n = parseInt(match[1], 16)
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
  }

  function toHexColor(rgb) {
    const channel = value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')
    return '#' + channel(rgb.r) + channel(rgb.g) + channel(rgb.b)
  }

  function mixHexColor(a, b, ratio) {
    const A = parseHexColor(a) || { r: 0, g: 0, b: 0 }
    const B = parseHexColor(b) || { r: 0, g: 0, b: 0 }
    const t = Math.max(0, Math.min(1, ratio))
    return toHexColor({ r: A.r + (B.r - A.r) * t, g: A.g + (B.g - A.g) * t, b: A.b + (B.b - A.b) * t })
  }

  function shadeHexColor(hex, amount) {
    const color = parseHexColor(hex) || { r: 0, g: 0, b: 0 }
    const target = amount < 0 ? 0 : 255
    const t = Math.max(0, Math.min(1, Math.abs(amount)))
    return toHexColor({
      r: color.r + (target - color.r) * t,
      g: color.g + (target - color.g) * t,
      b: color.b + (target - color.b) * t
    })
  }

  function hexToRgba(hex, alpha) {
    const color = parseHexColor(hex) || { r: 0, g: 0, b: 0 }
    return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`
  }

  function colorLuminance(hex) {
    const color = parseHexColor(hex)
    if (!color) return 0
    const linear = value => {
      const v = value / 255
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
  }

  function sanitizeAppearance(input) {
    const source = input && typeof input === 'object' ? input : {}
    const scale = Number(source.uiScale)
    const uiScale = scale === 1.15 || scale === 1.3 ? scale : 1
    return {
      preset: typeof source.preset === 'string' && THEME_PRESETS[source.preset] ? source.preset : '',
      accent: parseHexColor(source.accent) ? String(source.accent).toLowerCase() : '',
      background: parseHexColor(source.background) ? String(source.background).toLowerCase() : '',
      uiScale
    }
  }

  function subtitleLanguageBadge(code) {
    const raw = String(code || '').trim().toLowerCase()
    if (!raw || raw === 'auto' || raw === 'unknown') return ''
    const base = raw.split(/[-_]/)[0]
    const labels = {
      zh: '中文', cmn: '中文', yue: '粤语', en: 'EN', ja: '日本語', ko: '한국어',
      fr: 'FR', de: 'DE', es: 'ES', ru: 'RU', pt: 'PT', it: 'IT', ar: 'AR',
      th: 'TH', vi: 'VI', id: 'ID', ms: 'MS', tr: 'TR', hi: 'HI', nl: 'NL',
      pl: 'PL', uk: 'UK', sv: 'SV', cs: 'CS', da: 'DA', fi: 'FI', el: 'EL',
      he: 'HE', hu: 'HU', ro: 'RO', no: 'NO', fa: 'FA', ur: 'UR', bn: 'BN'
    }
    return labels[base] || base.slice(0, 3).toUpperCase()
  }

  function formatSubtitleSeconds(ms) {
    return (Math.max(0, ms) / 1000).toFixed(1) + 's'
  }

  function formatUiBytes(bytes) {
    const value = Number(bytes) || 0
    if (value >= 1024 * 1024 * 1024) return (value / 1024 / 1024 / 1024).toFixed(2) + ' GB'
    if (value >= 1024 * 1024) return (value / 1024 / 1024).toFixed(1) + ' MB'
    if (value >= 1024) return (value / 1024).toFixed(1) + ' KB'
    return value + ' B'
  }

  window.TVUtils = {
    THEME_PRESETS,
    THEME_VARS,
    artworkSrc,
    stationSources,
    cleanHttpUrl,
    MAX_STATION_MIRRORS,
    escapeHtml,
    parseHexColor,
    toHexColor,
    mixHexColor,
    shadeHexColor,
    hexToRgba,
    colorLuminance,
    sanitizeAppearance,
    subtitleLanguageBadge,
    formatSubtitleSeconds,
    formatUiBytes
  }
})()