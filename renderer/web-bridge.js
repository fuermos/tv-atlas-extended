/*
 * TV Atlas — web bridge.
 *
 * The Electron build exposes `window.tvAtlas` from preload.js. When the same
 * renderer is served by server/server.js in a regular browser there is no
 * preload script, so this file provides the same API on top of fetch() and
 * localStorage. In Electron, `window.tvAtlas` already exists and this file
 * does nothing.
 */
(function () {
  'use strict'
  if (window.tvAtlas) return

  const STATE_KEY = 'tv-atlas.state.v1'
  const CACHE_PREFIX = 'tv-atlas.cache.'
  const CACHE_MINUTES = 1440
  const MAX_STATE_BYTES = 1024 * 1024

  function readState() {
    try {
      const raw = localStorage.getItem(STATE_KEY)
      if (!raw || raw.length > MAX_STATE_BYTES) return {}
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch (error) {
      return {}
    }
  }

  let state = readState()
  let saveTimer = null

  function saveStateSoon() {
    if (saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      try {
        localStorage.setItem(STATE_KEY, JSON.stringify(state))
      } catch (error) { /* quota or private mode — state stays in memory */ }
    }, 120)
  }

  async function postApi(action, payload) {
    let response
    try {
      response = await fetch('api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payload: payload || {} })
      })
    } catch (error) {
      throw new Error('Channel service is unreachable')
    }
    let body = null
    try { body = await response.json() } catch (error) { body = null }
    if (!response.ok || !body || body.ok !== true) {
      throw new Error((body && body.error) || 'Channel service is unavailable')
    }
    return body.result
  }

  function readCacheEntry(name) {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + name)
      if (!raw) return null
      const entry = JSON.parse(raw)
      if (!entry || !Array.isArray(entry.data)) return null
      return entry
    } catch (error) {
      return null
    }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(String(text)).catch(() => fallbackCopy(text))
    }
    return Promise.resolve(fallbackCopy(text))
  }

  function fallbackCopy(text) {
    try {
      const area = document.createElement('textarea')
      area.value = String(text)
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      document.body.removeChild(area)
    } catch (error) { /* ignore */ }
  }

  window.tvAtlas = {
    api: (action, payload) => postApi(action, payload),
    streamUrl: url => 'stream?url=' + encodeURIComponent(String(url || '')),
    artworkUrl: url => 'artwork?url=' + encodeURIComponent(String(url || '')),
    cacheRead: name => {
      const entry = readCacheEntry(name)
      return Promise.resolve(entry ? { data: entry.data, mtimeMs: Number(entry.mtimeMs) || 0 } : null)
    },
    cacheWrite: (name, data) => {
      if (!Array.isArray(data)) return Promise.resolve(false)
      try {
        localStorage.setItem(CACHE_PREFIX + name, JSON.stringify({ data, mtimeMs: Date.now() }))
        return Promise.resolve(true)
      } catch (error) {
        return Promise.resolve(false)
      }
    },
    cacheStale: name => {
      const entry = readCacheEntry(name)
      if (!entry) return Promise.resolve(true)
      return Promise.resolve(Date.now() - (Number(entry.mtimeMs) || 0) > CACHE_MINUTES * 60 * 1000)
    },
    stateGet: () => Promise.resolve(Object.assign({
      favorites: [], recent: [], volume: 70, muted: false, lastStation: null,
      contentMode: 'tv', radioFavorites: [], radioRecent: [], lastRadioStation: null,
      appearance: { preset: '', accent: '', background: '' }
    }, state)),
    stateSet: patch => {
      if (patch && typeof patch === 'object') {
        if (Array.isArray(patch.favorites)) state.favorites = patch.favorites.slice(0, 500)
        if (Array.isArray(patch.recent)) state.recent = patch.recent.slice(0, 30)
        if (Number.isFinite(Number(patch.volume))) state.volume = Math.max(0, Math.min(100, Math.round(Number(patch.volume))))
        if ('muted' in patch) state.muted = patch.muted === true
        if ('lastStation' in patch) state.lastStation = patch.lastStation
        if (patch.contentMode === 'radio' || patch.contentMode === 'tv') state.contentMode = patch.contentMode
        if (Array.isArray(patch.radioFavorites)) state.radioFavorites = patch.radioFavorites.slice(0, 500)
        if (Array.isArray(patch.radioRecent)) state.radioRecent = patch.radioRecent.slice(0, 30)
        if ('lastRadioStation' in patch) state.lastRadioStation = patch.lastRadioStation
        if (patch.appearance && typeof patch.appearance === 'object') state.appearance = patch.appearance
        saveStateSoon()
      }
      return Promise.resolve(true)
    },
    clipboardWrite: text => { copyText(text); return Promise.resolve(true) },
    openExternal: url => {
      try {
        const parsed = new URL(String(url || ''))
        if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) return Promise.resolve(false)
        window.open(parsed.href, '_blank', 'noopener,noreferrer')
        return Promise.resolve(true)
      } catch (error) { return Promise.resolve(false) }
    },
    windowMinimize: () => Promise.resolve(false),
    windowClose: () => Promise.resolve(false),
    windowToggleMaximize: () => Promise.resolve(false),
    windowIsMaximized: () => Promise.resolve(false),
    themeGet: () => Promise.resolve(true),
    appVersion: () => Promise.resolve('1.1.0'),
    sendStatus: () => {},
    onThemeChanged: () => () => {},
    onCommand: () => () => {}
  }

  // The close-to-tray button has no meaning in a browser tab.
  if (document.body) document.body.classList.add('web')
})()