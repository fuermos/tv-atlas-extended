// TV Atlas — standalone floating subtitle overlay (1.2.10).
(function () {
  'use strict'

  const TA = window.tvAtlas
  const card = document.getElementById('card')
  const linesEl = document.getElementById('lines')

  function apply(payload) {
    const data = payload && typeof payload === 'object' ? payload : {}
    const config = data.config && typeof data.config === 'object' ? data.config : {}
    const fontSize = Number.isFinite(Number(config.fontSize)) ? Math.max(14, Math.min(48, Number(config.fontSize))) : 24
    const opacity = Number.isFinite(Number(config.opacity)) ? Math.max(0.2, Math.min(1, Number(config.opacity))) : 0.85
    const showOriginal = config.showOriginal !== false
    card.style.setProperty('--overlay-font-size', fontSize + 'px')
    card.style.setProperty('--overlay-opacity', String(opacity))
    linesEl.textContent = ''
    const lines = Array.isArray(data.lines) ? data.lines.filter(Boolean).slice(-2) : []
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