// TV Atlas — channel row context menu (1.14.0).
// Owns the right-click / Shift+F10 menu: copy a redacted stream URL and probe
// all mirror lines, then switch to the best available line. Extracted from
// renderer/app.js to keep the main renderer smaller and this flow testable.
(function (root, factory) {
  'use strict'
  const api = factory(root)
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.TVRowActions = api
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict'

  const COPY_LABEL = '复制频道地址（已脱敏）'
  const COPY_OK_LABEL = '已复制脱敏地址'
  const COPY_FAIL_LABEL = '复制失败，请重试'
  const SPEED_LABEL = '测速并选择最佳线路'

  function createRowActionsController(ctx) {
    const context = ctx && typeof ctx === 'object' ? ctx : {}
    const el = context.el || {}
    const SQ = context.SQ || (root && root.TVSourceQuality) || null
    const displayStations = typeof context.displayStations === 'function' ? context.displayStations : () => []
    const stationSources = typeof context.stationSources === 'function'
      ? context.stationSources
      : station => (station && station.url ? [String(station.url)] : [])
    const getQuality = typeof context.getQuality === 'function' ? context.getQuality : () => null
    const setQuality = typeof context.setQuality === 'function' ? context.setQuality : () => {}
    const writeClipboard = typeof context.writeClipboard === 'function' ? context.writeClipboard : null
    const probe = typeof context.probe === 'function' ? context.probe : null
    const playBest = typeof context.playBest === 'function' ? context.playBest : () => {}
    const copyableStationUrl = typeof context.copyableStationUrl === 'function'
      ? context.copyableStationUrl
      : station => String((station && station.url) || '')
    const redactUrl = typeof context.redactUrl === 'function' ? context.redactUrl : value => String(value || '')
    const getSelectedStation = typeof context.getSelectedStation === 'function' ? context.getSelectedStation : () => null

    let contextStation = null
    let resetTimer = null
    let hideTimer = null
    let activeTest = null
    let testSeq = 0
    let bound = false

    function sourceList(station) {
      try {
        const list = stationSources(station)
        return Array.isArray(list) ? list : []
      } catch (error) {
        return []
      }
    }

    function clearTimers() {
      clearTimeout(resetTimer)
      clearTimeout(hideTimer)
      resetTimer = null
      hideTimer = null
    }

    function resetCopyButton() {
      if (!el.rowCopyUrlBtn) return
      el.rowCopyUrlBtn.classList.remove('copied')
      el.rowCopyUrlBtn.textContent = COPY_LABEL
    }

    function setButtonText(button, text, title) {
      if (!button) return
      button.textContent = text
      if (title !== undefined) button.title = title
    }

    function progressLabel(progress) {
      return '测速中… ' + Math.max(0, progress.done) + '/' + Math.max(0, progress.total)
    }

    function prepareSpeedButton(station) {
      const button = el.rowSpeedTestBtn
      if (!button) return
      const sources = station ? sourceList(station) : []
      const available = Boolean(SQ && probe && sources.length > 1)
      button.hidden = !available
      if (!available) {
        button.disabled = false
        button.classList.remove('copied')
        setButtonText(button, SPEED_LABEL, '')
        return
      }
      if (activeTest) {
        button.disabled = true
        button.classList.remove('copied')
        if (station && activeTest.stationUuid === station.uuid) {
          setButtonText(button, progressLabel(activeTest), '正在探测各线路的可用性与延迟')
        } else {
          setButtonText(button, '正在测速其他频道…', '请等待当前测速完成')
        }
        return
      }
      button.disabled = false
      button.classList.remove('copied')
      setButtonText(button, SPEED_LABEL, '探测各线路并切换到可用且延迟最低的线路')
    }

    function hide(restoreFocus) {
      if (!el.rowContextMenu || el.rowContextMenu.hidden) return
      el.rowContextMenu.hidden = true
      clearTimers()
      resetCopyButton()
      if (el.rowSpeedTestBtn) {
        el.rowSpeedTestBtn.disabled = false
        el.rowSpeedTestBtn.classList.remove('copied')
        setButtonText(el.rowSpeedTestBtn, SPEED_LABEL, '')
      }
      contextStation = null
      if (restoreFocus && el.stationList && typeof el.stationList.focus === 'function') {
        el.stationList.focus()
      }
    }

    function showAt(station, x, y) {
      if (!el.rowContextMenu || !el.rowCopyUrlBtn || !station) return
      clearTimers()
      contextStation = station
      resetCopyButton()
      prepareSpeedButton(station)
      el.rowContextMenu.hidden = false
      const rect = el.rowContextMenu.getBoundingClientRect ? el.rowContextMenu.getBoundingClientRect() : { width: 0, height: 0 }
      const viewportWidth = typeof window !== 'undefined' && Number(window.innerWidth) ? Number(window.innerWidth) : 1280
      const viewportHeight = typeof window !== 'undefined' && Number(window.innerHeight) ? Number(window.innerHeight) : 800
      const left = Math.max(8, Math.min(Number(x) || 8, Math.max(8, viewportWidth - (Number(rect.width) || 0) - 8)))
      const top = Math.max(8, Math.min(Number(y) || 8, Math.max(8, viewportHeight - (Number(rect.height) || 0) - 8)))
      el.rowContextMenu.style.left = left + 'px'
      el.rowContextMenu.style.top = top + 'px'
      const speed = el.rowSpeedTestBtn
      const focusTarget = speed && !speed.hidden && !speed.disabled ? speed : el.rowCopyUrlBtn
      try {
        if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus({ preventScroll: true })
      } catch (error) {
        if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus()
      }
    }

    function stationFromEvent(event) {
      const target = event && event.target && event.target.closest ? event.target.closest('.station-row') : null
      if (!target) return null
      const rows = displayStations() || []
      const index = Number(target.dataset && target.dataset.index)
      return Number.isInteger(index) && rows[index] ? rows[index] : null
    }

    function openForEvent(event) {
      const station = stationFromEvent(event)
      if (!station) return
      if (event && typeof event.preventDefault === 'function') event.preventDefault()
      showAt(station, event && event.clientX, event && event.clientY)
    }

    function selectedUuid() {
      if (typeof getSelectedStation === 'function') {
        const station = getSelectedStation()
        if (station && station.uuid) return String(station.uuid)
      }
      return ''
    }

    function openForSelection() {
      let station = null
      const uuid = selectedUuid()
      if (uuid) {
        const rows = displayStations() || []
        station = rows.find(row => String(row && row.uuid) === uuid) || null
      }
      if (!station) return
      const row = el.listRows && uuid
        ? el.listRows.querySelector(`[data-uuid="${uuid.replace(/"/g, '\\"')}"]`)
        : null
      if (row && typeof row.getBoundingClientRect === 'function') {
        const rect = row.getBoundingClientRect()
        showAt(station, rect.left + 24, rect.top + Math.min(rect.height, 44))
      } else {
        showAt(station, 24, 120)
      }
    }

    async function copyContextStationUrl() {
      if (!contextStation || !el.rowCopyUrlBtn) return
      const text = copyableStationUrl(contextStation, stationSources, redactUrl)
      if (!text) {
        hide(true)
        return
      }
      try {
        if (!writeClipboard) throw new Error('clipboard unavailable')
        await writeClipboard(text)
        el.rowCopyUrlBtn.textContent = COPY_OK_LABEL
        el.rowCopyUrlBtn.classList.add('copied')
        clearTimeout(resetTimer)
        resetTimer = setTimeout(() => hide(true), 1200)
      } catch (error) {
        el.rowCopyUrlBtn.textContent = COPY_FAIL_LABEL
        el.rowCopyUrlBtn.classList.add('copied')
      }
    }

    async function testStation(station, options) {
      if (!station || !SQ || typeof probe !== 'function') return null
      const sources = sourceList(station)
      if (!sources.length) return null
      if (activeTest) return null
      const opts = options && typeof options === 'object' ? options : {}
      const token = ++testSeq
      const progress = { token, stationUuid: String(station.uuid || ''), done: 0, total: sources.length }
      activeTest = progress
      if (el.rowSpeedTestBtn && contextStation && contextStation.uuid === station.uuid) {
        el.rowSpeedTestBtn.disabled = true
        el.rowSpeedTestBtn.classList.remove('copied')
        setButtonText(el.rowSpeedTestBtn, progressLabel(progress), '正在探测各线路的可用性与延迟')
      }
      const rawResults = new Array(sources.length)
      let completed = 0
      const tasks = sources.map((url, index) => Promise.resolve()
        .then(() => probe(url))
        .catch(error => ({ ok: false, error: String((error && error.message) || error || '') }))
        .then(result => {
          rawResults[index] = result
          completed += 1
          if (token !== testSeq) return
          progress.done = completed
          if (el.rowSpeedTestBtn && contextStation && contextStation.uuid === station.uuid) {
            el.rowSpeedTestBtn.disabled = true
            setButtonText(el.rowSpeedTestBtn, progressLabel(progress), '正在探测各线路的可用性与延迟')
          }
        }))
      await Promise.all(tasks)
      if (token !== testSeq) return null
      activeTest = null
      const record = SQ.rankStation(sources, rawResults, Date.now())
      setQuality(station.uuid, record)
      const menuStillOpen = Boolean(el.rowContextMenu && !el.rowContextMenu.hidden &&
        contextStation && contextStation.uuid === station.uuid)
      if (el.rowSpeedTestBtn && menuStillOpen) {
        const button = el.rowSpeedTestBtn
        button.disabled = false
        if (record.bestIndex >= 0) {
          button.classList.add('copied')
          const latency = Math.max(0, Math.round(Number(record.bestLatencyMs) || 0))
          setButtonText(button, '已选择线路 ' + (record.bestIndex + 1) + ' · ' + latency + 'ms', SQ.formatMenuResult(record))
        } else {
          button.classList.remove('copied')
          setButtonText(button, '测速失败：无可用线路', SQ.formatMenuResult(record))
        }
        if (opts.fromMenu === true && record.bestIndex >= 0) {
          try {
            playBest(station, record.bestIndex)
          } catch (error) { /* keep the menu result visible */ }
        }
        hideTimer = setTimeout(() => hide(true), record.bestIndex >= 0 ? 1800 : 2400)
      }
      return record
    }

    async function testContextStation() {
      if (!contextStation) return null
      return testStation(contextStation, { fromMenu: true })
    }

    function handlePointerDown(event) {
      if (!el.rowContextMenu || el.rowContextMenu.hidden) return
      if (el.rowContextMenu.contains && el.rowContextMenu.contains(event.target)) return
      hide(false)
    }

    function bind() {
      if (bound) return
      bound = true
      if (el.listRows && typeof el.listRows.addEventListener === 'function') {
        el.listRows.addEventListener('contextmenu', openForEvent)
      }
      if (el.rowCopyUrlBtn && typeof el.rowCopyUrlBtn.addEventListener === 'function') {
        el.rowCopyUrlBtn.addEventListener('click', () => { void copyContextStationUrl() })
      }
      if (el.rowSpeedTestBtn && typeof el.rowSpeedTestBtn.addEventListener === 'function') {
        el.rowSpeedTestBtn.addEventListener('click', () => { void testContextStation() })
      }
      if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
        document.addEventListener('pointerdown', handlePointerDown, true)
      }
    }

    function isOpen() {
      return Boolean(el.rowContextMenu && !el.rowContextMenu.hidden)
    }

    function getTestState() {
      return activeTest ? Object.assign({}, activeTest) : null
    }

    return {
      bind,
      hide,
      showAt,
      openForEvent,
      openForSelection,
      copyContextStationUrl,
      testContextStation,
      testStation,
      isOpen,
      getTestState,
      _getQuality: getQuality
    }
  }

  return { createRowActionsController, COPY_LABEL, SPEED_LABEL }
})
