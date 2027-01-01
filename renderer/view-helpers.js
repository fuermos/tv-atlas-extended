// TV Atlas — small pure view helpers extracted from renderer/app.js (1.12.0).
(function (root, factory) {
  'use strict'
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.TVViewHelpers = api
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict'

  function radioGlowColor(seed) {
    const text = String(seed || '')
    let hash = 0
    for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0
    const hues = [150, 182, 205, 258, 300, 330]
    const hue = hues[hash % hues.length]
    return 'hsla(' + hue + ', 72%, 60%, 0.28)'
  }

  function playerStatusText(input) {
    const s = input && typeof input === 'object' ? input : {}
    const radio = s.isRadio === true
    if (s.playerError) return s.playerError
    if (s.streamError) return s.streamError + '. Play to retry, or Next.'
    if (!s.playerRunning) return radio ? 'Choose a station to begin' : 'Choose a signal to begin'
    const state = s.playerStopped ? 'Stopped' : (s.playerPaused ? 'Paused' : 'Live')
    const playlistLength = Array.isArray(s.playlist) ? s.playlist.length : Number(s.playlistLength) || 0
    const queued = playlistLength > 1
      ? ' · ' + playlistLength + (radio ? ' stations queued' : ' channels queued')
      : ''
    const sourceCount = Number(s.sourceCount) || 0
    const sourceIndex = Number(s.sourceIndex) || 0
    const line = sourceCount > 1 && !s.playerStopped ? ' · 线路 ' + (sourceIndex + 1) + '/' + sourceCount : ''
    return state + queued + line
  }

  let regionDisplay = null
  let regionDisplayTried = false
  function getRegionDisplay() {
    if (regionDisplayTried) return regionDisplay
    regionDisplayTried = true
    try {
      regionDisplay = typeof Intl !== 'undefined' && Intl.DisplayNames
        ? new Intl.DisplayNames(['zh-Hans'], { type: 'region' })
        : null
    } catch (error) {
      regionDisplay = null
    }
    return regionDisplay
  }

  function countryDisplayParts(station, cleanText) {
    const clean = typeof cleanText === 'function' ? cleanText : value => String(value || '').trim()
    const code = String((station && station.countryCode) || '').trim().toUpperCase()
    const raw = clean(station && station.country || '') || code
    let zh = ''
    if (/^[A-Z]{2}$/.test(code)) {
      const display = getRegionDisplay()
      if (display) {
        try {
          const value = display.of(code)
          if (value && value !== code) zh = value
        } catch (error) { /* invalid region code */ }
      }
    }
    if (!zh && /[\u3400-\u9fff]/.test(raw)) zh = raw
    const en = raw && raw !== zh && !/[\u3400-\u9fff]/.test(raw) ? raw : ''
    return { zh: zh || raw || code, en, title: [zh || raw, en].filter(Boolean).join(' · ') }
  }

  function describeMediaError(error, radioStation) {
    const code = error && typeof error.code === 'number' ? error.code : 0
    let reason = ''
    if (code === 1) reason = '播放已中止'
    else if (code === 2) reason = '网络错误，流地址不可用或连接中断'
    else if (code === 3) reason = '音频解码失败，编码格式不受支持'
    else if (code === 4) reason = radioStation ? '电台播放列表为空，或流格式不受支持' : '频道流格式不受支持'
    if (!reason) reason = radioStation ? '无法播放该电台' : '无法播放该频道'
    return reason
  }

  const CONTROL_SECTIONS = [
    {
      title: 'KEYBOARD',
      controls: [
        { input: '/', action: 'Search' },
        { input: 'TV / RADIO', action: 'Switch source (header)' },
        { input: 'UP / DOWN', action: 'Select channel' },
        { input: 'ENTER', action: 'Play selected channel' },
        { input: 'SPACE', action: 'Play or pause' },
        { input: 'R', action: 'Tune randomly' },
        { input: 'F', action: 'Favorite selected channel' },
        { input: 'M', action: 'Mute or unmute' },
        { input: '+ / -', action: 'Change volume' },
        { input: 'TAB / SHIFT+TAB', action: 'Move focus between controls' },
        { input: 'ENTER / SPACE', action: 'Activate focused control' },
        { input: 'ESC', action: 'Back, clear, or restore video' },
        { input: '?', action: 'Show or hide controls' }
      ]
    },
    {
      title: 'MOUSE AND VIDEO WINDOW',
      controls: [
        { input: 'DRAG / FLICK', action: 'Spin globe' },
        { input: 'GLOBE WHEEL', action: 'Zoom' },
        { input: 'CLICK SIGNAL', action: 'Play channel' },
        { input: 'CLICK COUNTRY', action: 'Browse channels' },
        { input: 'RIGHT-CLICK CHANNEL', action: 'Copy URL or test best line' },
        { input: 'VIDEO TITLE', action: 'Drag video window' },
        { input: 'DOUBLE CLICK', action: 'Enlarge or restore video' },
        { input: 'EXPAND BUTTON', action: 'Enlarge or restore video' },
        { input: 'CLOSE BUTTON', action: 'Stop playback' }
      ]
    }
  ]

  function copyableStationUrl(station, stationSourcesFn, redactUrlFn) {
    if (!station || typeof station !== 'object') return ''
    let sources = []
    if (typeof stationSourcesFn === 'function') {
      try { sources = stationSourcesFn(station) || [] } catch (error) { sources = [] }
    }
    const raw = Array.isArray(sources) && sources.length ? sources[0] : (station.url || '')
    if (!raw) return ''
    if (typeof redactUrlFn === 'function') return redactUrlFn(raw)
    return String(raw)
  }

  function buildHelpHtml(includeSubtitles, escape) {
    const htmlEscape = typeof escape === 'function' ? escape : value => String(value == null ? '' : value)
    const sections = CONTROL_SECTIONS.map(section => ({
      title: section.title,
      controls: section.controls.slice()
    }))
    if (includeSubtitles) {
      sections[0].controls.push({ input: 'CTRL+SHIFT+C', action: 'Toggle live Chinese subtitles' })
    }
    let html = ''
    for (const section of sections) {
      html += '<div class="help-section"><div class="help-section-title">' + htmlEscape(section.title) + '</div>'
      for (const row of section.controls) {
        html += '<div class="help-row"><div class="help-input">' + htmlEscape(row.input) + '</div>' +
          '<div class="help-action">' + htmlEscape(row.action) + '</div></div>'
      }
      html += '</div>'
    }
    return html
  }

  return {
    radioGlowColor,
    playerStatusText,
    countryDisplayParts,
    describeMediaError,
    copyableStationUrl,
    buildHelpHtml,
    CONTROL_SECTIONS
  }
})