// TV Atlas — standalone floating subtitle overlay (1.2.10).
(function () {
  'use strict'

  const TA = window.tvAtlas
  const card = document.getElementById('card')
  const linesEl = document.getElementById('lines')
  const langEl = document.getElementById('lang')
  const closeBtn = document.getElementById('closeBtn')

  function languageBadge(code) {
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

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      if (TA && typeof TA.overlayCloseRequest === 'function') TA.overlayCloseRequest()
    })
  }

  function apply(payload) {
    const data = payload && typeof payload === 'object' ? payload : {}
    const config = data.config && typeof data.config === 'object' ? data.config : {}
    const fontSize = Number.isFinite(Number(config.fontSize)) ? Math.max(14, Math.min(48, Number(config.fontSize))) : 24
    const opacity = Number.isFinite(Number(config.opacity)) ? Math.max(0.2, Math.min(1, Number(config.opacity))) : 0.85
    const outline = Number.isFinite(Number(config.outline)) ? Math.max(0, Math.min(4, Number(config.outline))) : 0
    const maxLines = Number.isFinite(Number(config.maxLines)) ? Math.max(1, Math.min(3, Math.round(Number(config.maxLines)))) : 2
    const showOriginal = config.showOriginal !== false
    card.style.setProperty('--overlay-font-size', fontSize + 'px')
    card.style.setProperty('--overlay-opacity', String(opacity))
    card.style.setProperty('--overlay-outline', outline + 'px')
    card.style.setProperty('--overlay-line-clamp', String(maxLines))
    linesEl.textContent = ''
    const lines = Array.isArray(data.lines) ? data.lines.filter(Boolean).slice(-2) : []
    if (langEl) {
      const activeLine = lines[lines.length - 1]
      const badge = data.visible === true && activeLine && !activeLine.music ? languageBadge(activeLine.language) : ''
      langEl.textContent = badge
      langEl.classList.toggle('hidden', !badge)
    }
    if (data.visible !== true || !lines.length) {
      if (data.visible === true) {
        const empty = document.createElement('div')
        empty.className = 'empty'
        empty.textContent = '正在聆听…'
        linesEl.appendChild(empty)
      }
      card.classList.remove('hidden')
      if (data.visible !== true) card.classList.add('hidden')
      return
    }
    card.classList.remove('hidden')
    lines.forEach((line, index) => {
      const row = document.createElement('div')
      row.className = 'line' + (index < lines.length - 1 ? ' older' : '') +
        (line.music ? ' music' : '') + (line.error ? ' error' : '')
      const originalText = String(line.original || '').trim()
      const translationText = String(line.translation || '').trim()
      const duplicate = Boolean(originalText && translationText && originalText === translationText)
      if (showOriginal && originalText && !duplicate) {
        const orig = document.createElement('div')
        orig.className = 'original'
        orig.textContent = originalText
        row.appendChild(orig)
      }
      let text = translationText
      let pending = false
      if (!text) {
        if (line.pending && originalText) {
          text = '翻译中…'
          pending = true
        } else {
          text = originalText
        }
      }
      if (!text && !originalText) return
      if (text) {
        const trans = document.createElement('div')
        trans.className = 'translation' + (pending ? ' pending' : '')
        trans.textContent = text
        row.appendChild(trans)
      }
      linesEl.appendChild(row)
    })
    if (!linesEl.childNodes.length) {
      card.classList.add('hidden')
    }
  }

  if (TA && typeof TA.onOverlayUpdate === 'function') {
    TA.onOverlayUpdate(apply)
  }
  if (TA && typeof TA.subtitleOverlayGetState === 'function') {
    TA.subtitleOverlayGetState().then(state => {
      if (state && state.payload) apply(state.payload)
      else apply({ visible: false, lines: [] })
    }).catch(() => apply({ visible: false, lines: [] }))
  } else {
    apply({ visible: false, lines: [] })
  }
})()