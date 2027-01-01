// TV Atlas — Windows / Linux / macOS desktop port (Electron main process)
// Upstream plugin: https://github.com/dincercelik/omarchy-tv-atlas (MIT)
'use strict'

const {
  app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, nativeTheme,
  clipboard, globalShortcut, screen, session, shell, desktopCapturer, dialog
} = require('electron')
const path = require('path')
const fs = require('fs')
const fsp = fs.promises
const http = require('http')
const { spawn } = require('child_process')

app.setName('TV Atlas')
if (process.platform === 'win32') app.setAppUserModelId('org.tvatlas.win')
if (process.platform === 'darwin') {
  // macOS 13+ system-audio loopback for the experimental Linux/macOS
  // subtitle capture path (same Chromium feature flags as DeLive).
  app.commandLine.appendSwitch('enable-features', 'ScreenCaptureKitAudio,ScreenCaptureKitStreamPickerSonoma')
}
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-features', 'PulseaudioLoopbackForScreenShare')
}

const { createCore, VERSION } = require(path.join(__dirname, 'server', 'core.js'))
const {
  createSubtitleEngine,
  sanitizeSubtitleConfig,
  migrateLegacySubtitleDefaults,
  DEFAULT_SUBTITLE_CONFIG
} = require(path.join(__dirname, 'subtitle.js'))
const { formatSubtitleHistory, subtitleExportExtension } = require(path.join(__dirname, 'subtitle-export.js'))
const { TtsCacheStore } = require(path.join(__dirname, 'tts-cache-store.js'))
const { TtsService, getVoices, resolveVoice, normalizeTargetLanguage, clampRate } = require(path.join(__dirname, 'tts-engine.js'))
const {
  normalizeTtsProvider,
  normalizeMiliMode,
  normalizeMiliServerUrl,
  resolveMiliVoice,
  listMiliVoices,
  DEFAULT_MILI_SERVER_URL
} = require(path.join(__dirname, 'mili-tts-shared.js'))
const { MiliTtsRuntime, synthesizeMiliLocal } = require(path.join(__dirname, 'mili-tts-runtime.js'))
const { probeStreamUrl, fetchPublicText } = require(path.join(__dirname, 'stream-probe.js'))
const sourceHealth = require(path.join(__dirname, 'renderer', 'source-health.js'))
const { redactText: redactLogText } = require(path.join(__dirname, 'renderer', 'url-safety.js'))
const updater = require(path.join(__dirname, 'updater.js'))

const MAX_RESPONSE_BYTES = 4194304
const CACHE_MINUTES = 1440

const DATA_DIR = app.getPath('userData')
const CACHE_DIR = path.join(DATA_DIR, 'cache')
const UPDATES_DIR = path.join(DATA_DIR, 'updates')
const TTS_CACHE_DIR = path.join(DATA_DIR, 'tts-cache')
const STATE_PATH = path.join(DATA_DIR, 'state.json')
for (const dir of [DATA_DIR, CACHE_DIR]) fs.mkdirSync(dir, { recursive: true })

// Shared core: Famelack catalog, channel actions, HLS relay (same as web server).
const core = createCore({
  dataDir: DATA_DIR,
  rendererDir: path.join(__dirname, 'renderer'),
  allowDnsFakeIp: true
})

// ---------------------------------------------------------------------------
// Local HLS relay: http://127.0.0.1:<random>/stream?url=...
// The renderer is loaded from file://, so hls.js cannot use relative /stream;
// this loopback-only server forwards to the same public-only core relay.
// ---------------------------------------------------------------------------
let relayServer = null
let streamBase = ''
let artworkBase = ''

function startStreamRelay() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let url
      try { url = new URL(req.url, 'http://127.0.0.1') } catch (error) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Bad request')
        return
      }
      if (url.pathname === '/stream') {
        core.handleStream(req, res, url).catch(() => {
          if (!res.headersSent) res.writeHead(502)
          try { res.end() } catch (error) { /* ignore */ }
        })
        return
      }
      if (url.pathname === '/artwork') {
        core.handleArtwork(req, res, url).catch(() => {
          if (!res.headersSent) res.writeHead(502)
          try { res.end() } catch (error) { /* ignore */ }
        })
        return
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      streamBase = `http://127.0.0.1:${port}/stream?url=`
      artworkBase = `http://127.0.0.1:${port}/artwork?url=`
      relayServer = server
      resolve()
    })
  })
}

// ---------------------------------------------------------------------------
// Saved state: favorites, recent, volume, last channel, window bounds
// ---------------------------------------------------------------------------
function defaultState() {
  return {
    favorites: [],
    recent: [],
    volume: 70,
    muted: false,
    lastStation: null,
    contentMode: 'tv',
    radioFavorites: [],
    radioRecent: [],
    lastRadioStation: null,
    epgUrl: '',
    customStations: [],
    sourceHealth: {},
    appearance: { preset: '', accent: '', background: '', uiScale: 1 },
    settings: {
      windowBounds: null,
      overlayBounds: null,
      maximized: false,
      theme: 'dark',
      subtitles: { ...DEFAULT_SUBTITLE_CONFIG }
    }
  }
}

const APPEARANCE_PRESETS = new Set(['', 'midnight', 'ocean', 'aurora', 'forest', 'ember', 'dawn', 'contrast'])

function sanitizeHexColor(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text.toLowerCase() : ''
}

function sanitizeAppearance(value) {
  const source = value && typeof value === 'object' ? value : {}
  const preset = typeof source.preset === 'string' && APPEARANCE_PRESETS.has(source.preset) ? source.preset : ''
  const scale = Number(source.uiScale)
  const uiScale = scale === 1.15 || scale === 1.3 ? scale : 1
  return {
    preset,
    accent: sanitizeHexColor(source.accent),
    background: sanitizeHexColor(source.background),
    uiScale
  }
}

function isStation(value) {
  return value && typeof value === 'object' && typeof value.uuid === 'string' &&
    /^[A-Za-z0-9_-]{8,64}$/.test(value.uuid) && typeof value.name === 'string'
}

function sanitizeStationMirrors(value, primary) {
  const list = Array.isArray(value) ? value : []
  const output = []
  const seen = new Set()
  const primaryRaw = typeof primary === 'string' ? primary.trim() : ''
  if (primaryRaw) seen.add(primaryRaw)
  for (const item of list) {
    if (typeof item !== 'string') continue
    const raw = item.trim()
    if (!raw || raw.length > 2048 || /[\s\u0000-\u001f\u007f\\]/.test(raw)) continue
    if (!/^https?:\/\//i.test(raw)) continue
    try {
      const parsed = new URL(raw)
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) continue
      if (seen.has(parsed.href) || seen.has(raw)) continue
      seen.add(parsed.href)
      seen.add(raw)
      output.push(parsed.href)
      if (output.length >= 6) break
    } catch (error) { /* skip malformed mirror */ }
  }
  return output
}

function sanitizeStation(value) {
  if (!isStation(value)) return null
  const url = String(value.url || '').slice(0, 2048)
  return {
    uuid: value.uuid.slice(0, 64),
    name: String(value.name).slice(0, 200),
    url,
    mirrors: sanitizeStationMirrors(value.mirrors, url),
    homepage: String(value.homepage || '').slice(0, 2048),
    favicon: String(value.favicon || '').slice(0, 2048),
    country: String(value.country || '').slice(0, 100),
    countryCode: String(value.countryCode || '').slice(0, 2).toUpperCase(),
    state: String(value.state || '').slice(0, 100),
    language: String(value.language || '').slice(0, 120),
    tags: String(value.tags || '').slice(0, 500),
    codec: String(value.codec || '').slice(0, 32),
    bitrate: Number.isFinite(Number(value.bitrate)) ? Number(value.bitrate) : 0,
    votes: Number.isFinite(Number(value.votes)) ? Number(value.votes) : 0,
    clicks: Number.isFinite(Number(value.clicks)) ? Number(value.clicks) : 0,
    latitude: value.latitude === null || value.latitude === undefined || !Number.isFinite(Number(value.latitude))
      ? null : Number(value.latitude),
    longitude: value.longitude === null || value.longitude === undefined || !Number.isFinite(Number(value.longitude))
      ? null : Number(value.longitude),
    kind: value.kind === 'radio' ? 'radio' : 'tv',
    tvgId: String(value.tvgId || '').slice(0, 128),
    groupTitle: String(value.groupTitle || '').slice(0, 120),
    custom: value.custom === true
  }
}

function loadState() {
  const base = defaultState()
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf8')
    if (raw.length > MAX_RESPONSE_BYTES) throw new Error('state too large')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed.favorites)) {
      base.favorites = parsed.favorites.slice(0, 500).map(sanitizeStation).filter(Boolean)
    }
    if (Array.isArray(parsed.recent)) {
      base.recent = parsed.recent.slice(0, 30).map(sanitizeStation).filter(Boolean)
    }
    if (Number.isFinite(Number(parsed.volume))) {
      base.volume = Math.max(0, Math.min(100, Math.round(Number(parsed.volume))))
    }
    base.muted = parsed.muted === true
    base.lastStation = sanitizeStation(parsed.lastStation)
    base.contentMode = parsed.contentMode === 'radio' ? 'radio' : 'tv'
    if (Array.isArray(parsed.radioFavorites)) {
      base.radioFavorites = parsed.radioFavorites.slice(0, 500).map(sanitizeStation).filter(Boolean)
    }
    if (Array.isArray(parsed.radioRecent)) {
      base.radioRecent = parsed.radioRecent.slice(0, 30).map(sanitizeStation).filter(Boolean)
    }
    base.lastRadioStation = sanitizeStation(parsed.lastRadioStation)
    base.epgUrl = typeof parsed.epgUrl === 'string' ? parsed.epgUrl.slice(0, 2048) : ''
    if (Array.isArray(parsed.customStations)) {
      base.customStations = parsed.customStations.slice(0, 500).map(sanitizeStation).filter(Boolean)
    }
    if (parsed.appearance !== undefined) base.appearance = sanitizeAppearance(parsed.appearance)
    if (parsed.sourceHealth !== undefined) base.sourceHealth = sourceHealth.sanitizeHealthMap(parsed.sourceHealth)
    if (parsed.settings && typeof parsed.settings === 'object') {
      const bounds = parsed.settings.windowBounds
      if (bounds && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(bounds[k]))) {
        base.settings.windowBounds = {
          x: Math.round(bounds.x), y: Math.round(bounds.y),
          width: Math.max(900, Math.round(bounds.width)),
          height: Math.max(600, Math.round(bounds.height))
        }
      }
      const overlayBounds = parsed.settings.overlayBounds
      if (overlayBounds && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(overlayBounds[k]))) {
        base.settings.overlayBounds = {
          x: Math.round(overlayBounds.x), y: Math.round(overlayBounds.y),
          width: Math.max(320, Math.min(2000, Math.round(overlayBounds.width))),
          height: Math.max(90, Math.min(800, Math.round(overlayBounds.height)))
        }
      }
      base.settings.maximized = parsed.settings.maximized === true
      if (['system', 'dark', 'light'].includes(parsed.settings.theme)) {
        base.settings.theme = parsed.settings.theme
      }
      base.settings.subtitles = sanitizeSubtitleConfig(
        migrateLegacySubtitleDefaults(parsed.settings.subtitles),
        base.settings.subtitles
      )
    }
  } catch (error) {
    if (error && error.code !== 'ENOENT') console.warn('Saved state could not be loaded:', error.message)
  }
  return base
}

let state = loadState()
let saveTimer = null

// Live Chinese subtitles: bundled Whisper worker starts with the app and is
// terminated on quit; translation uses an OpenAI-compatible API endpoint.
const subtitleEngine = createSubtitleEngine({
  appDir: __dirname,
  resourcesPath: process.resourcesPath,
  isPackaged: app.isPackaged,
  dataDir: DATA_DIR,
  getConfig: () => state.settings.subtitles,
  sendToRenderer: (channel, payload) => sendToRenderer(channel, payload)
})

// 1.7.0: Edge TTS speech synthesis with a persistent audio phrase cache.
// 1.15.0: mili-tts refined voices with a switch between bundled WASM runtime
// (builtin, offline) and a self-hosted /v1/audio/speech service (local).
const ttsCacheStore = new TtsCacheStore({ dir: TTS_CACHE_DIR })
const miliRuntime = new MiliTtsRuntime({
  appDir: __dirname,
  resourcesPath: process.resourcesPath,
  isPackaged: app.isPackaged,
  log: (message) => { try { console.log('[mili-tts]', message) } catch (error) { /* ignore */ } }
})
const ttsService = new TtsService({
  cache: ttsCacheStore,
  log: (message) => { try { console.log('[tts]', message) } catch (error) { /* ignore */ } },
  miliSynthesizer: async (request) => {
    const mode = normalizeMiliMode(request.miliMode)
    if (mode === 'local') {
      return synthesizeMiliLocal({
        text: request.text,
        voice: request.voice,
        rate: request.rate,
        serverUrl: request.miliServerUrl,
        apiKey: request.miliApiKey,
        timeoutMs: request.timeoutMs,
        signal: request.signal
      })
    }
    return miliRuntime.synthesize({
      text: request.text,
      voice: request.voice,
      rate: request.rate,
      timeoutMs: request.timeoutMs
    })
  }
})

function ttsSampleText(targetLanguage) {
  const samples = {
    'zh-Hans': '你好，这是电视字幕语音播报试听。',
    'zh-Hant': '你好，這是電視字幕語音播報試聽。',
    en: 'Hello, this is a preview of the subtitle voice narration.',
    ja: 'こんにちは、字幕の音声読み上げのプレビューです。',
    ko: '안녕하세요, 자막 음성 읽기 미리듣기입니다.',
    es: 'Hola, esta es una vista previa de la narración de subtítulos.',
    fr: 'Bonjour, ceci est un aperçu de la lecture des sous-titres.',
    de: 'Hallo, dies ist eine Vorschau der Untertitel-Sprachausgabe.',
    ru: 'Здравствуйте, это пример озвучивания субтитров.',
    pt: 'Olá, esta é uma prévia da narração de legendas.'
  }
  return samples[targetLanguage] || samples['zh-Hans']
}

function buildTtsRequest(input) {
  const source = input && typeof input === 'object' ? input : {}
  const targetLanguage = normalizeTargetLanguage(source.targetLanguage || state.settings.subtitles.targetLanguage)
  const provider = normalizeTtsProvider(source.provider !== undefined ? source.provider : state.settings.subtitles.ttsProvider)
  const text = String(source.text || '').trim().slice(0, 2000)
  const requestedVoice = source.voice !== undefined ? source.voice : state.settings.subtitles.ttsVoice
  const voice = provider === 'mili'
    ? resolveMiliVoice(requestedVoice)
    : resolveVoice(targetLanguage, requestedVoice)
  const miliMode = normalizeMiliMode(source.miliMode !== undefined ? source.miliMode : state.settings.subtitles.ttsMiliMode)
  const rawServerUrl = source.miliServerUrl !== undefined ? source.miliServerUrl : state.settings.subtitles.ttsMiliServerUrl
  const miliServerUrl = normalizeMiliServerUrl(rawServerUrl) || (rawServerUrl ? '' : DEFAULT_MILI_SERVER_URL)
  const miliApiKey = String(source.miliApiKey !== undefined ? source.miliApiKey : (state.settings.subtitles.ttsMiliApiKey || '')).trim().slice(0, 400)
  return {
    text,
    targetLanguage,
    provider,
    voice,
    rate: clampRate(source.rate !== undefined ? source.rate : state.settings.subtitles.ttsRate),
    miliMode,
    miliServerUrl,
    miliApiKey
  }
}

function ttsSampleTextForRequest(provider, targetLanguage) {
  if (provider === 'mili') {
    return targetLanguage === 'en' ? ttsSampleText('en') : '你好，这是电视字幕语音播报试听。'
  }
  return ttsSampleText(targetLanguage)
}

function saveStateNow() {
  try {
    const temp = STATE_PATH + '.tmp'
    fs.writeFileSync(temp, JSON.stringify(state))
    fs.renameSync(temp, STATE_PATH)
  } catch (error) {
    console.warn('State could not be saved:', error.message)
  }
}

function saveStateSoon() {
  if (saveTimer) return
  saveTimer = setTimeout(() => { saveTimer = null; saveStateNow() }, 120)
}

// ---------------------------------------------------------------------------
// Renderer disk cache helpers (world + country lists)
// ---------------------------------------------------------------------------
function cachePath(name) {
  if (name === 'world') return path.join(CACHE_DIR, 'world.json')
  if (name === 'radio-world') return path.join(CACHE_DIR, 'radio-world.json')
  if (name === 'epg') return path.join(CACHE_DIR, 'epg.json')
  const match = /^country-([A-Z]{2})$/.exec(String(name || ''))
  if (match) return path.join(CACHE_DIR, `country-${match[1]}.json`)
  const radioMatch = /^radio-country-([A-Z]{2})$/.exec(String(name || ''))
  if (radioMatch) return path.join(CACHE_DIR, `radio-country-${radioMatch[1]}.json`)
  return null
}

async function readCache(name) {
  const file = cachePath(name)
  if (!file) return null
  try {
    const stat = await fsp.stat(file)
    if (stat.size > MAX_RESPONSE_BYTES || stat.size === 0) return null
    const parsed = JSON.parse(await fsp.readFile(file, 'utf8'))
    if (!Array.isArray(parsed)) return null
    return { data: parsed, mtimeMs: stat.mtimeMs }
  } catch (error) {
    return null
  }
}

async function writeCache(name, data) {
  const file = cachePath(name)
  if (!file || !Array.isArray(data)) return false
  try {
    const temp = file + '.tmp'
    await fsp.writeFile(temp, JSON.stringify(data))
    await fsp.rename(temp, file)
    return true
  } catch (error) {
    return false
  }
}

async function isCacheStale(entry) {
  if (!entry) return true
  return Date.now() - entry.mtimeMs > CACHE_MINUTES * 60 * 1000
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
let win = null
let overlayWin = null
let lastOverlayPayload = null
let tray = null
let quitting = false
let latestStatus = null

const ICON_DIR = path.join(__dirname, 'build')

function windowBounds() {
  const saved = state.settings && state.settings.windowBounds
  if (saved) {
    const visible = screen.getAllDisplays().some(display => {
      const area = display.workArea
      return saved.x + saved.width > area.x + 40 && saved.x < area.x + area.width - 40 &&
        saved.y >= area.y - 10 && saved.y < area.y + area.height - 40
    })
    if (visible) return saved
  }
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(1320, Math.max(900, area.width - 80))
  const height = Math.min(860, Math.max(600, area.height - 80))
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width, height
  }
}

function rememberBounds() {
  if (!win || !win.isVisible() || win.isMinimized()) return
  if (win.isMaximized()) {
    state.settings.maximized = true
    return
  }
  state.settings.maximized = false
  state.settings.windowBounds = win.getBounds()
  saveStateSoon()
}

// YouTube embeds reject requests from opaque origins (file://) with
// "Error 153: Video player configuration error" because Chromium sends no
// Referer header for the iframe navigation. Give YouTube requests a normal
// https Referer whenever one is missing or is still a local file:// URL.
// example.com is the IANA reserved documentation domain — a stable, neutral
// origin that YouTube accepts without pointing at the user's machine.
//
// The same handler also presents Chromium as stock desktop Chrome to Google /
// YouTube (UA override plus Sec-CH-UA client hints) so the in-app sign-in
// window and embed use a regular browser identity rather than Electron's.
function chromeMajor() {
  return String(process.versions.chrome || '').split('.')[0] || '140'
}

function chromeUserAgent() {
  const version = process.versions.chrome || '140.0.0.0'
  if (process.platform === 'win32') {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`
  }
  if (process.platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`
  }
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`
}

function chromeClientHints() {
  const major = chromeMajor()
  const platform = process.platform === 'win32' ? '"Windows"' : (process.platform === 'darwin' ? '"macOS"' : '"Linux"')
  return {
    'sec-ch-ua': `"Not:A-Brand";v="24", "Google Chrome";v="${major}", "Chromium";v="${major}"`,
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': platform
  }
}

function isGoogleRequestHost(hostname) {
  const host = String(hostname || '').toLowerCase()
  return /(^|\.)(google\.com|googleusercontent\.com|gstatic\.com|youtube\.com|youtube-nocookie\.com)$/.test(host)
}

function configureYouTubeReferrer() {
  const ua = chromeUserAgent()
  try { session.defaultSession.setUserAgent(ua) } catch (error) { /* ignore */ }
  const filter = {
    urls: [
      '*://*.youtube.com/*',
      '*://*.youtube-nocookie.com/*',
      '*://*.google.com/*',
      '*://*.googleusercontent.com/*',
      '*://*.gstatic.com/*'
    ]
  }
  const clientHints = chromeClientHints()
  session.defaultSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
    const headers = details.requestHeaders || {}
    let hostname = ''
    try { hostname = new URL(details.url).hostname } catch (error) { hostname = '' }
    const lowerHost = hostname.toLowerCase()
    if (/youtube(?:-nocookie)?\.com$/.test(lowerHost)) {
      const refererKey = Object.keys(headers).find(key => key.toLowerCase() === 'referer')
      const current = refererKey ? String(headers[refererKey] || '') : ''
      if (!/^https?:\/\//i.test(current)) {
        if (refererKey && refererKey !== 'Referer') delete headers[refererKey]
        headers.Referer = 'https://example.com/'
      }
    }
    if (isGoogleRequestHost(lowerHost)) {
      const uaKey = Object.keys(headers).find(key => key.toLowerCase() === 'user-agent')
      if (uaKey && uaKey !== 'User-Agent') delete headers[uaKey]
      headers['User-Agent'] = ua
      for (const [name, value] of Object.entries(clientHints)) {
        const existing = Object.keys(headers).find(key => key.toLowerCase() === name)
        if (existing && existing !== name) delete headers[existing]
        headers[name] = value
      }
    }
    callback({ requestHeaders: headers })
  })
}

// Let the renderer capture system-output audio (loopback) without showing the
// screen picker or requiring a virtual audio cable. Windows is always enabled;
// Linux/macOS require the opt-in experimental capture setting because their
// loopback support depends on PulseAudio/PipeWire or macOS 13+ permissions.
function configureDisplayMedia() {
  try {
    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const experimentalAllowed = Boolean(
          state && state.settings && state.settings.subtitles &&
          state.settings.subtitles.crossPlatformCapture === true
        )
        if (process.platform !== 'win32' && !experimentalAllowed) {
          callback({})
          return
        }
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 1, height: 1 }
        })
        if (!sources || !sources.length) {
          callback({})
          return
        }
        callback({ video: sources[0], audio: 'loopback' })
      } catch (error) {
        callback({})
      }
    }, { useSystemPicker: false })
  } catch (error) {
    console.warn('Display media handler could not be registered:', error.message)
  }
}

// ---------------------------------------------------------------------------
// YouTube sign-in (Electron has its own cookie jar; Edge/Chrome cookies are
// not shared). The login window uses the default session so YouTube embeds
// can read the resulting cookies afterwards.
// ---------------------------------------------------------------------------
let loginWin = null
let loginPollTimer = null

function youtubeAuthCookieNames() {
  return ['SAPISID', '__Secure-3PSID', '__Secure-1PSID', 'LOGIN_INFO']
}

async function youtubeAuthStatus() {
  try {
    const cookies = await session.defaultSession.cookies.get({ url: 'https://www.youtube.com' })
    const names = new Set((cookies || []).map(cookie => cookie.name))
    const wanted = youtubeAuthCookieNames()
    const signedIn = wanted.some(name => names.has(name))
    return { signedIn }
  } catch (error) {
    return { signedIn: false }
  }
}

function notifyYouTubeAuth() {
  youtubeAuthStatus().then(status => sendToRenderer('youtube-auth-changed', status)).catch(() => {})
}

function openYouTubeLogin() {
  if (loginWin && !loginWin.isDestroyed()) {
    loginWin.show()
    loginWin.focus()
    return true
  }
  if (!win) return false
  const preloadPath = path.join(__dirname, 'login-preload.js')
  loginWin = new BrowserWindow({
    width: 1024,
    height: 780,
    minWidth: 760,
    minHeight: 540,
    parent: win,
    show: true,
    backgroundColor: '#ffffff',
    title: 'Sign in to YouTube',
    autoHideMenuBar: true,
    icon: path.join(ICON_DIR, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })
  const contents = loginWin.webContents
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/([a-z0-9-]+\.)?(google\.com|youtube\.com)\//i.test(url)) {
      contents.loadURL(url).catch(() => {})
    }
    return { action: 'deny' }
  })
  loginWin.on('closed', () => {
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null }
    loginWin = null
    notifyYouTubeAuth()
  })
  loginWin.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F').catch(() => {})
  loginPollTimer = setInterval(async () => {
    if (!loginWin || loginWin.isDestroyed()) return
    let currentUrl = ''
    try { currentUrl = contents.getURL() } catch (error) { currentUrl = '' }
    if (!/^https:\/\/(www\.)?youtube\.com\//i.test(currentUrl)) return
    const status = await youtubeAuthStatus()
    if (!status.signedIn) return
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null }
    sendToRenderer('youtube-auth-changed', status)
    setTimeout(() => {
      if (loginWin && !loginWin.isDestroyed()) loginWin.close()
    }, 900)
  }, 1000)
  return true
}

function createWindow() {
  const bounds = windowBounds()
  const isMac = process.platform === 'darwin'
  win = new BrowserWindow({
    ...bounds,
    minWidth: 900,
    minHeight: 600,
    show: false,
    ...(isMac
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 17 } }
      : { frame: false }),
    backgroundColor: '#0b0b10',
    title: 'TV Atlas',
    icon: path.join(ICON_DIR, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      additionalArguments: [`--tv-stream-base=${streamBase}`, `--tv-artwork-base=${artworkBase}`]
    }
  })

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), process.env.TV_ATLAS_DEBUG === '1' ? { query: { debug: '1' } } : undefined)
  win.once('ready-to-show', () => {
    if (state.settings.maximized) win.maximize()
    win.show()
  })
  win.on('show', () => { rememberBounds(); refreshTray() })
  win.on('resize', rememberBounds)
  win.on('move', rememberBounds)
  win.on('maximize', rememberBounds)
  win.on('unmaximize', rememberBounds)
  win.on('close', event => {
    rememberBounds()
    saveStateNow()
    if (!quitting) {
      event.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => { win = null })
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // The iframe's own `load` event does not fire in Electron for the
  // cross-origin YouTube player, so tell the renderer when the embed frame
  // has actually committed; this clears the "Could not load" timeout.
  win.webContents.on('did-frame-navigate', (event, url, httpResponseCode, httpStatusText, isMainFrame) => {
    if (isMainFrame) return
    if (!/^https:\/\/(www\.)?youtube(?:-nocookie)?\.com\/embed\//i.test(url)) return
    sendToRenderer('youtube-frame-ready', { url })
  })

  if (process.env.TV_ATLAS_SCREENSHOT) {
    const log = message => fs.appendFileSync(process.env.TV_ATLAS_SCREENSHOT + '.log', message + '\n')
    win.webContents.on('console-message', (event, level, message, line, sourceId) => {
      const text = message !== undefined ? message : (event && event.message) || ''
      const source = sourceId !== undefined ? sourceId : (event && event.sourceId) || ''
      log(`[console] ${redactLogText(text)} (${source}:${line !== undefined ? line : (event && event.lineNumber) || 0})`)
    })
    win.webContents.on('did-fail-load', (_event, code, description) => log(`[load-failed] ${code} ${description}`))
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const execPath = process.env.TV_ATLAS_EXEC
        if (execPath) {
          try {
            const source = fs.readFileSync(execPath, 'utf8')
            const result = await win.webContents.executeJavaScript(source, true)
            log('[exec] ' + JSON.stringify(result))
          } catch (error) {
            log('[exec] failed ' + error.message)
          }
          await new Promise(resolve => setTimeout(resolve, Number(process.env.TV_ATLAS_EXEC_WAIT || 2500)))
        }
        try {
          const image = await win.webContents.capturePage()
          fs.writeFileSync(process.env.TV_ATLAS_SCREENSHOT, image.toPNG())
          log('[screenshot] saved ' + process.env.TV_ATLAS_SCREENSHOT)
        } catch (error) {
          log('[screenshot] failed ' + error.message)
        }
        if (process.env.TV_ATLAS_QUIT_AFTER_SHOT === '1') app.quit()
      }, Number(process.env.TV_ATLAS_SCREENSHOT_DELAY || 8000))
    })
  }
}

function showWindow() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function toggleWindow() {
  if (!win) return
  if (win.isVisible() && !win.isMinimized() && win.isFocused()) win.hide()
  else showWindow()
}

function sendToRenderer(channel, payload) {
  if (win && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
}

// ---------------------------------------------------------------------------
// 1.2.10 floating subtitle overlay window (transparent, always on top)
// ---------------------------------------------------------------------------
function overlayWindowBounds() {
  const saved = state.settings && state.settings.overlayBounds
  if (saved) {
    const visible = screen.getAllDisplays().some(display => {
      const area = display.workArea
      return saved.x + saved.width > area.x + 40 && saved.x < area.x + area.width - 40 &&
        saved.y + saved.height > area.y + 40 && saved.y < area.y + area.height - 40
    })
    if (visible) return saved
  }
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(900, Math.max(420, area.width - 120))
  const height = 180
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + area.height - height - 48),
    width,
    height
  }
}

function rememberOverlayBounds() {
  if (!overlayWin || overlayWin.isDestroyed() || overlayWin.isMinimized()) return
  state.settings.overlayBounds = overlayWin.getBounds()
  saveStateSoon()
}

function overlayRenderConfig() {
  const cfg = (state.settings && state.settings.subtitles) || {}
  return {
    fontSize: Number.isFinite(Number(cfg.overlayFontSize)) ? Math.max(14, Math.min(48, Math.round(Number(cfg.overlayFontSize)))) : 24,
    opacity: Number.isFinite(Number(cfg.overlayOpacity)) ? Math.max(0.2, Math.min(1, Number(cfg.overlayOpacity))) : 0.85,
    showOriginal: cfg.showOriginal !== false,
    outline: Number.isFinite(Number(cfg.subtitleOutline)) ? Math.max(0, Math.min(4, Number(cfg.subtitleOutline))) : 0,
    maxLines: Number.isFinite(Number(cfg.subtitleMaxLines)) ? Math.max(1, Math.min(3, Math.round(Number(cfg.subtitleMaxLines)))) : 2
  }
}

function normalizeOverlayPayload(raw) {
  if (!raw || typeof raw !== 'object') return { visible: false, lines: [] }
  const lines = Array.isArray(raw.lines) ? raw.lines.slice(-3).map(line => ({
    original: String((line && line.original) || '').slice(0, 600),
    translation: String((line && line.translation) || '').slice(0, 600),
    pending: Boolean(line && line.pending),
    error: String((line && line.error) || '').slice(0, 240),
    language: String((line && line.language) || '').slice(0, 24),
    music: Boolean(line && line.music)
  })) : []
  return { visible: raw.visible === true, lines }
}

function overlayPayloadForRenderer() {
  if (!lastOverlayPayload) return null
  return Object.assign({}, lastOverlayPayload, { config: overlayRenderConfig() })
}

function ensureOverlayWindow() {
  if (overlayWin && !overlayWin.isDestroyed()) return overlayWin
  const bounds = overlayWindowBounds()
  overlayWin = new BrowserWindow({
    ...bounds,
    minWidth: 320,
    minHeight: 90,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: true,
    movable: true,
    focusable: true,
    title: 'TV Atlas Subtitles',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })
  try { overlayWin.setAlwaysOnTop(true, 'screen-saver') } catch (error) { /* ignore */ }
  try { overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }) } catch (error) { /* ignore */ }
  overlayWin.loadFile(path.join(__dirname, 'renderer', 'overlay.html'))
  overlayWin.on('move', rememberOverlayBounds)
  overlayWin.on('resize', rememberOverlayBounds)
  overlayWin.on('close', event => {
    if (!quitting) {
      event.preventDefault()
      overlayWin.hide()
    }
  })
  overlayWin.on('closed', () => { overlayWin = null })
  overlayWin.webContents.on('did-finish-load', () => {
    if (lastOverlayPayload && overlayWin && !overlayWin.isDestroyed()) {
      try { overlayWin.webContents.send('overlay:update', overlayPayloadForRenderer()) } catch (error) { /* ignore */ }
    }
    updateOverlayWindow()
  })
  return overlayWin
}

function overlayEnabledInSettings() {
  const cfg = (state.settings && state.settings.subtitles) || {}
  return cfg.displayMode === 'overlay' || (cfg.displayMode === undefined && cfg.overlayEnabled === true)
}

function destroyOverlayWindow() {
  if (!overlayWin || overlayWin.isDestroyed()) {
    overlayWin = null
    return
  }
  const win = overlayWin
  overlayWin = null
  try { win.destroy() } catch (error) { /* ignore */ }
}

function broadcastSubtitleConfig() {
  const config = state.settings && state.settings.subtitles
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win.isDestroyed()) continue
    if (overlayWin && !overlayWin.isDestroyed() && win.id === overlayWin.id) continue
    try { win.webContents.send('subtitle:config-changed', config) } catch (error) { /* ignore */ }
  }
}

function updateOverlayWindow() {
  const enabled = overlayEnabledInSettings()
  const visible = enabled && lastOverlayPayload && lastOverlayPayload.visible === true
  if (!enabled) {
    destroyOverlayWindow()
    return
  }
  if (!visible) {
    if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) overlayWin.hide()
    return
  }
  const ow = ensureOverlayWindow()
  if (ow.webContents.isLoading()) return
  if (!ow.isVisible()) {
    try { ow.showInactive() } catch (error) { try { ow.show() } catch (showError) { /* ignore */ } }
  }
}

function pushOverlayPayload(raw) {
  lastOverlayPayload = normalizeOverlayPayload(raw)
  const enabled = overlayEnabledInSettings()
  if (enabled) {
    const ow = ensureOverlayWindow()
    if (!ow.webContents.isLoading()) {
      try { ow.webContents.send('overlay:update', overlayPayloadForRenderer()) } catch (error) { /* ignore */ }
    }
  }
  updateOverlayWindow()
}

// ---------------------------------------------------------------------------
// Tray icon and menu
// ---------------------------------------------------------------------------
function trayIcon(active) {
  const file = active ? 'tray-active.png' : 'tray.png'
  const image = nativeImage.createFromPath(path.join(ICON_DIR, file))
  return image.resize({ width: 16, height: 16, quality: 'best' })
}

function statusText() {
  const status = latestStatus
  if (!status || !status.running) return 'TV Atlas'
  if (status.stopped) return 'TV Atlas — stopped'
  const name = status.stationName || status.title || 'Unknown channel'
  return `TV Atlas — ${status.paused ? 'Paused' : 'Playing'}: ${name}${status.muted ? ' (muted)' : ''}`
}

function isDarkTheme() {
  const preference = (state.settings && state.settings.theme) || 'dark'
  if (preference === 'system') return nativeTheme.shouldUseDarkColors
  return preference !== 'light'
}

function setThemePreference(preference) {
  if (!['system', 'dark', 'light'].includes(preference)) return
  state.settings.theme = preference
  saveStateSoon()
  sendToRenderer('theme-changed', isDarkTheme())
  refreshTray()
}

function buildTrayMenu() {
  const status = latestStatus || {}
  const playing = status.running === true && !status.stopped
  const paused = status.paused === true
  const stopped = status.stopped === true
  const hasChannel = Boolean(status.stationName || status.hasLastStation)
  const theme = (state.settings && state.settings.theme) || 'dark'
  return Menu.buildFromTemplate([
    { label: 'Open TV Atlas', click: () => showWindow() },
    { type: 'separator' },
    {
      label: playing && !paused ? 'Pause' : (stopped ? 'Resume' : 'Play'),
      enabled: hasChannel || playing,
      click: () => {
        if (stopped) sendToRenderer('tray-command', 'resume')
        else sendToRenderer('tray-command', playing ? 'toggle' : 'playpause')
      }
    },
    { label: 'Next channel', enabled: playing || paused, click: () => sendToRenderer('tray-command', 'next') },
    { label: 'Previous channel', enabled: playing || paused, click: () => sendToRenderer('tray-command', 'previous') },
    { label: 'Stop', enabled: Boolean(status.running), click: () => sendToRenderer('tray-command', 'stop') },
    { type: 'separator' },
    { label: 'Tune randomly', click: () => sendToRenderer('tray-command', 'random') },
    { label: 'Volume +5%', click: () => sendToRenderer('tray-command', 'volume-up') },
    { label: 'Volume −5%', click: () => sendToRenderer('tray-command', 'volume-down') },
    { label: status.muted ? 'Unmute' : 'Mute', click: () => sendToRenderer('tray-command', 'mute') },
    {
      label: 'Theme',
      submenu: [
        { label: 'Dark', type: 'radio', checked: theme === 'dark', click: () => setThemePreference('dark') },
        { label: 'Light', type: 'radio', checked: theme === 'light', click: () => setThemePreference('light') },
        { label: 'Follow system', type: 'radio', checked: theme === 'system', click: () => setThemePreference('system') }
      ]
    },
    { label: 'Sign in to YouTube…', click: () => openYouTubeLogin() },
    {
      label: 'Check for Updates…',
      click: () => {
        showWindow()
        sendToRenderer('update-open', { check: true })
      }
    },
    { type: 'separator' },
    { label: 'Quit TV Atlas', click: () => { quitting = true; app.quit() } }
  ])
}

function refreshTray() {
  if (!tray) return
  const status = latestStatus || {}
  const active = status.running === true && !status.stopped && !status.paused
  tray.setImage(trayIcon(active))
  tray.setToolTip(statusText().slice(0, 120))
}

function createTray() {
  tray = new Tray(trayIcon(false))
  tray.setToolTip('TV Atlas')
  tray.on('click', () => toggleWindow())
  tray.on('double-click', () => showWindow())
  tray.on('right-click', () => tray.popUpContextMenu(buildTrayMenu()))
}

// ---------------------------------------------------------------------------
// GitHub Release updater (1.2.11): check, download, verify, relaunch/replace
// ---------------------------------------------------------------------------
let updateState = {
  phase: 'idle',
  currentVersion: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  latestVersion: '',
  updateAvailable: false,
  releaseUrl: updater.RELEASES_PAGE_URL,
  targetLabel: '',
  assetName: '',
  assetSize: 0,
  notes: '',
  publishedAt: '',
  source: '',
  received: 0,
  total: 0,
  percent: 0,
  filePath: '',
  message: '',
  error: '',
  checkedAt: 0
}
let pendingUpdate = null
let updateCheckPromise = null
let updateInstallPromise = null

function updateSnapshot() {
  return Object.assign({}, updateState)
}

function setUpdateState(patch) {
  updateState = Object.assign({}, updateState, patch)
  const snapshot = updateSnapshot()
  sendToRenderer('update-status', snapshot)
  return snapshot
}

function formatUpdateBytes(bytes) {
  const value = Number(bytes) || 0
  if (value >= 1024 * 1024 * 1024) return (value / 1024 / 1024 / 1024).toFixed(2) + ' GB'
  if (value >= 1024 * 1024) return (value / 1024 / 1024).toFixed(1) + ' MB'
  if (value >= 1024) return (value / 1024).toFixed(1) + ' KB'
  return value + ' B'
}

function psQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'"
}

function shQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'"
}

function ensureUpdatesDir() {
  fs.mkdirSync(UPDATES_DIR, { recursive: true })
  return UPDATES_DIR
}

async function runUpdateCheck() {
  if (updateCheckPromise) return updateCheckPromise
  if (['downloading', 'installing', 'restarting'].includes(updateState.phase)) return updateSnapshot()
  setUpdateState({
    phase: 'checking',
    message: '正在检查 GitHub 最新版本…',
    error: '',
    filePath: '',
    received: 0,
    percent: 0
  })
  updateCheckPromise = (async () => {
    try {
      const result = await updater.checkForUpdate({
        currentVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch
      })
      pendingUpdate = result
      const asset = result.asset || null
      let message = `已是最新版本 v${result.currentVersion}`
      let phase = 'up-to-date'
      if (result.updateAvailable) {
        if (asset) {
          phase = 'available'
          message = `发现新版本 v${result.latestVersion}`
        } else {
          phase = 'error'
          message = `发现新版本 v${result.latestVersion}，但没有当前系统的安装包`
        }
      }
      return setUpdateState({
        phase,
        currentVersion: result.currentVersion,
        latestVersion: result.latestVersion,
        updateAvailable: result.updateAvailable,
        releaseUrl: result.releaseUrl || updater.RELEASES_PAGE_URL,
        targetLabel: result.targetLabel || '',
        assetName: result.assetName || '',
        assetSize: asset && asset.size ? asset.size : 0,
        notes: result.notes || '',
        publishedAt: result.publishedAt || '',
        source: result.source || '',
        received: 0,
        total: asset && asset.size ? asset.size : 0,
        percent: 0,
        filePath: '',
        message,
        error: result.assetError || '',
        checkedAt: Date.now()
      })
    } catch (error) {
      pendingUpdate = null
      const message = String((error && error.message) || error).slice(0, 320)
      return setUpdateState({
        phase: 'error',
        message: '检查更新失败',
        error: message,
        checkedAt: Date.now()
      })
    } finally {
      updateCheckPromise = null
    }
  })()
  return updateCheckPromise
}

function scheduleWindowsUpgrade(filePath) {
  ensureUpdatesDir()
  const logPath = path.join(UPDATES_DIR, 'upgrade.log')
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$log = ${psQuote(logPath)}
function Write-Log([string]$text) { Add-Content -LiteralPath $log -Value ("[" + (Get-Date -Format o) + "] " + $text) }
Write-Log "windows upgrade: waiting for PID ${process.pid} before launching ${filePath}"
try { Wait-Process -Id ${process.pid} -Timeout 30 } catch {}
for ($i = 0; $i -lt 60; $i++) {
  if (-not (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 250
}
Write-Log "windows upgrade: launching new portable ${filePath}"
try {
  Start-Process -FilePath ${psQuote(filePath)} -WorkingDirectory ${psQuote(path.dirname(filePath))}
  Write-Log "windows upgrade: launched"
} catch {
  Write-Log ("windows upgrade: launch failed: " + $_.Exception.Message)
}
`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const helper = spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded
  ], { detached: true, stdio: 'ignore', windowsHide: true })
  helper.unref()
}

async function scheduleLinuxUpgrade(filePath, version) {
  ensureUpdatesDir()
  try { await fsp.chmod(filePath, 0o755) } catch (error) { /* helper retries chmod */ }
  const logPath = path.join(UPDATES_DIR, 'upgrade.log')
  const appImage = process.env.APPIMAGE ? path.resolve(process.env.APPIMAGE) : ''
  let script = `#!/bin/bash
LOG=${shQuote(logPath)}
log(){ printf '[%s] %s\\n' "$(date -Iseconds)" "$*" >> "$LOG"; }
PID=${process.pid}
for i in $(seq 1 160); do
  if ! kill -0 "$PID" 2>/dev/null; then break; fi
  sleep 0.25
done
SRC=${shQuote(filePath)}
chmod +x "$SRC" 2>/dev/null || true
`
  if (appImage) {
    script += `DEST=${shQuote(appImage)}
BACKUP="\${DEST}.bak-${version}-$(date +%Y%m%d%H%M%S)"
TMP="\${DEST}.new-$$"
log "linux upgrade: replacing $DEST (backup $BACKUP)"
if cp "$SRC" "$TMP" && chmod +x "$TMP"; then
  if mv "$DEST" "$BACKUP"; then
    if mv "$TMP" "$DEST"; then
      log "linux upgrade: installed and launching $DEST"
      nohup "$DEST" >/dev/null 2>&1 &
    else
      log "linux upgrade: replace failed, restoring backup"
      mv "$BACKUP" "$DEST"
      nohup "$DEST" >/dev/null 2>&1 &
    fi
  else
    log "linux upgrade: backup rename failed, launching downloaded AppImage $SRC"
    rm -f "$TMP"
    nohup "$SRC" >/dev/null 2>&1 &
  fi
else
  log "linux upgrade: copy failed, launching downloaded AppImage $SRC"
  rm -f "$TMP"
  nohup "$SRC" >/dev/null 2>&1 &
fi
`
  } else {
    script += `log "linux upgrade: no APPIMAGE env, launching downloaded AppImage $SRC"
nohup "$SRC" >/dev/null 2>&1 &
`
  }
  const helper = spawn('/bin/bash', ['-c', script], { detached: true, stdio: 'ignore' })
  helper.unref()
  return Boolean(appImage)
}

function currentMacBundlePath() {
  try {
    const parts = path.resolve(app.getPath('exe')).split(path.sep)
    const index = parts.findIndex(part => part.endsWith('.app'))
    if (index < 0) return ''
    return parts.slice(0, index + 1).join(path.sep) || path.sep
  } catch (error) {
    return ''
  }
}

async function scheduleMacUpgrade(filePath, version) {
  ensureUpdatesDir()
  const bundlePath = currentMacBundlePath()
  const blockedPath = !bundlePath || bundlePath.includes('/AppTranslocation/') || bundlePath.startsWith('/Volumes/')
  let writable = false
  if (!blockedPath) {
    try {
      await fsp.access(path.dirname(bundlePath), fs.constants.W_OK)
      writable = true
    } catch (error) { writable = false }
  }
  if (!writable) {
    return {
      needsManual: true,
      message: `已下载 macOS 更新包：请解压 zip 后将 TV Atlas.app 替换到 Applications。文件：${filePath}`
    }
  }
  const logPath = path.join(UPDATES_DIR, 'upgrade.log')
  const script = `#!/bin/bash
LOG=${shQuote(logPath)}
log(){ printf '[%s] %s\\n' "$(date -Iseconds)" "$*" >> "$LOG"; }
PID=${process.pid}
for i in $(seq 1 160); do
  if ! kill -0 "$PID" 2>/dev/null; then break; fi
  sleep 0.25
done
ZIP=${shQuote(filePath)}
DEST=${shQuote(bundlePath)}
WORK="\${DEST}.update-$$"
BACKUP="\${DEST}.bak-${version}-$(date +%Y%m%d%H%M%S)"
log "mac upgrade: preparing $DEST from $ZIP"
mkdir -p "$WORK"
if ditto -x -k "$ZIP" "$WORK"; then
  APP=$(find "$WORK" -maxdepth 2 -name '*.app' -type d | head -1)
  if [ -n "$APP" ]; then
    if mv "$DEST" "$BACKUP"; then
      if mv "$APP" "$DEST"; then
        xattr -dr com.apple.quarantine "$DEST" >/dev/null 2>&1 || true
        log "mac upgrade: installed, opening $DEST"
        open -n "$DEST"
      else
        log "mac upgrade: replace failed, restoring backup"
        mv "$BACKUP" "$DEST"
        open -n "$DEST"
      fi
    else
      log "mac upgrade: could not move old app to backup"
    fi
  else
    log "mac upgrade: no .app bundle found in zip"
  fi
else
  log "mac upgrade: ditto extraction failed"
fi
rm -rf "$WORK"
`
  const helper = spawn('/bin/bash', ['-c', script], { detached: true, stdio: 'ignore' })
  helper.unref()
  return { needsManual: false, mode: 'replace-mac-bundle' }
}

async function prepareUpdateInstall(filePath, version) {
  await fsp.mkdir(UPDATES_DIR, { recursive: true })
  const stat = await fsp.stat(filePath)
  if (!stat.isFile() || stat.size <= 0) throw new Error('更新包文件不完整')
  if (process.platform === 'win32') {
    scheduleWindowsUpgrade(filePath)
    return { needsManual: false, mode: 'launch-portable' }
  }
  if (process.platform === 'linux') {
    const replaced = await scheduleLinuxUpgrade(filePath, version)
    return { needsManual: false, mode: replaced ? 'replace-appimage' : 'launch-appimage' }
  }
  if (process.platform === 'darwin') return scheduleMacUpgrade(filePath, version)
  return { needsManual: true, message: `当前系统不支持应用内自动安装，请手动运行：${filePath}` }
}

async function runUpdateInstall() {
  if (updateInstallPromise) return updateInstallPromise
  if (['downloading', 'installing', 'restarting'].includes(updateState.phase)) {
    return { ok: false, error: '升级正在进行中', state: updateSnapshot() }
  }
  updateInstallPromise = (async () => {
    try {
      if (!pendingUpdate || !pendingUpdate.updateAvailable || !pendingUpdate.asset) {
        await runUpdateCheck()
      }
      if (!pendingUpdate || !pendingUpdate.updateAvailable) {
        return { ok: false, error: updateState.error || '当前已是最新版本', state: updateSnapshot() }
      }
      if (!pendingUpdate.asset) {
        return { ok: false, error: updateState.error || '未找到当前系统对应的安装包', state: updateSnapshot() }
      }
      const asset = pendingUpdate.asset
      const version = pendingUpdate.latestVersion
      setUpdateState({
        phase: 'downloading',
        received: 0,
        total: Number(asset.size) || 0,
        percent: 0,
        message: `正在下载 ${asset.name}…`,
        error: '',
        filePath: ''
      })
      const downloaded = await updater.downloadAsset({
        asset,
        destDir: ensureUpdatesDir(),
        expectedDigest: asset.digest || null,
        onProgress: progress => {
          const percent = progress.percent === null || progress.percent === undefined ? null : progress.percent
          const total = progress.total || updateState.total || 0
          const message = percent === null
            ? `正在下载 ${asset.name}… ${formatUpdateBytes(progress.received)}`
            : `正在下载 ${asset.name}… ${percent}% (${formatUpdateBytes(progress.received)} / ${formatUpdateBytes(total)})`
          setUpdateState({
            received: progress.received,
            total,
            percent: percent === null ? 0 : percent,
            message
          })
        }
      })
      setUpdateState({
        phase: 'installing',
        received: downloaded.bytes,
        total: downloaded.bytes,
        percent: 100,
        filePath: downloaded.filePath,
        message: '下载完成，正在校验并准备安装…'
      })
      const installResult = await prepareUpdateInstall(downloaded.filePath, version)
      if (installResult.needsManual) {
        const message = installResult.message || '更新包已下载，请手动完成安装。'
        setUpdateState({ phase: 'manual', message, filePath: downloaded.filePath, error: '' })
        try { shell.showItemInFolder(downloaded.filePath) } catch (error) { /* ignore */ }
        return { ok: true, installed: false, needsManual: true, filePath: downloaded.filePath, message, state: updateSnapshot() }
      }
      const modeMessage = installResult.mode === 'replace-appimage'
        ? '已调度升级：应用退出后将替换当前 AppImage（旧版保留为 .bak 备份）并重新启动…'
        : (installResult.mode === 'replace-mac-bundle'
            ? '已调度升级：应用退出后将替换当前应用并重新打开…'
            : '已调度升级：应用退出后将启动新版便携程序…')
      setUpdateState({ phase: 'restarting', message: modeMessage, filePath: downloaded.filePath, percent: 100, error: '' })
      setTimeout(() => {
        quitting = true
        app.quit()
      }, 900)
      return {
        ok: true,
        installed: true,
        restarting: true,
        mode: installResult.mode,
        filePath: downloaded.filePath,
        message: modeMessage,
        state: updateSnapshot()
      }
    } catch (error) {
      const message = String((error && error.message) || error).slice(0, 400)
      setUpdateState({ phase: 'error', message: '升级失败', error: message })
      return { ok: false, error: message, state: updateSnapshot() }
    } finally {
      updateInstallPromise = null
    }
  })()
  return updateInstallPromise
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle('api', async (_event, action, payload) => core.apiAction(action, payload))

ipcMain.handle('cache:read', async (_event, name) => readCache(name))
ipcMain.handle('cache:write', async (_event, name, data) => writeCache(name, data))
ipcMain.handle('cache:stale', async (_event, name) => isCacheStale(await readCache(name)))

ipcMain.handle('state:get', () => state)

ipcMain.handle('state:set', (_event, patch) => {
  if (!patch || typeof patch !== 'object') return state
  if (Array.isArray(patch.favorites)) {
    state.favorites = patch.favorites.slice(0, 500).map(sanitizeStation).filter(Boolean)
  }
  if (Array.isArray(patch.recent)) {
    state.recent = patch.recent.slice(0, 30).map(sanitizeStation).filter(Boolean)
  }
  if (Number.isFinite(Number(patch.volume))) {
    state.volume = Math.max(0, Math.min(100, Math.round(Number(patch.volume))))
  }
  if (typeof patch.muted === 'boolean') state.muted = patch.muted
  if (patch.lastStation !== undefined) state.lastStation = sanitizeStation(patch.lastStation)
  if (patch.contentMode === 'radio' || patch.contentMode === 'tv') state.contentMode = patch.contentMode
  if (Array.isArray(patch.radioFavorites)) {
    state.radioFavorites = patch.radioFavorites.slice(0, 500).map(sanitizeStation).filter(Boolean)
  }
  if (Array.isArray(patch.radioRecent)) {
    state.radioRecent = patch.radioRecent.slice(0, 30).map(sanitizeStation).filter(Boolean)
  }
  if (patch.lastRadioStation !== undefined) state.lastRadioStation = sanitizeStation(patch.lastRadioStation)
  if (typeof patch.epgUrl === 'string') state.epgUrl = patch.epgUrl.trim().slice(0, 2048)
  if (Array.isArray(patch.customStations)) {
    state.customStations = patch.customStations.slice(0, 500).map(sanitizeStation).filter(Boolean)
  }
  if (patch.appearance !== undefined) state.appearance = sanitizeAppearance(patch.appearance)
  if (patch.sourceHealth !== undefined) state.sourceHealth = sourceHealth.sanitizeHealthMap(patch.sourceHealth)
  saveStateSoon()
  return state
})

ipcMain.handle('clipboard:write', (_event, text) => {
  const value = String(text || '').replace(/[\r\n\t]+/g, ' ').slice(0, 512)
  if (!value) return false
  clipboard.writeText(value)
  return true
})

ipcMain.handle('window:minimize', () => { if (win) win.minimize() })
ipcMain.handle('window:close', () => { if (win) win.hide() })
ipcMain.handle('window:toggle-maximize', () => {
  if (!win) return
  if (win.isMaximized()) win.unmaximize()
  else win.maximize()
})
ipcMain.handle('window:is-maximized', () => Boolean(win && win.isMaximized()))
ipcMain.handle('theme:get', () => isDarkTheme())
ipcMain.handle('app:version', () => app.getVersion())
ipcMain.handle('update:get-state', () => updateSnapshot())
ipcMain.handle('update:check', () => runUpdateCheck())
ipcMain.handle('update:install', () => runUpdateInstall())
ipcMain.handle('update:open-release', async () => {
  const candidate = String(updateState.releaseUrl || '')
  const url = /^https:\/\/github\.com\/fuermos\/tv-atlas-extended\/releases(?:\/|$)/.test(candidate)
    ? candidate
    : updater.RELEASES_PAGE_URL
  await shell.openExternal(url)
  return true
})
ipcMain.handle('update:show-downloaded', () => {
  const filePath = updateState.filePath
  if (!filePath) return false
  const resolved = path.resolve(filePath)
  const updatesRoot = path.resolve(UPDATES_DIR) + path.sep
  if (!resolved.startsWith(updatesRoot)) return false
  if (!fs.existsSync(resolved)) return false
  shell.showItemInFolder(resolved)
  return true
})
ipcMain.handle('youtube:auth-status', () => youtubeAuthStatus())
ipcMain.handle('youtube:login', () => openYouTubeLogin())

ipcMain.handle('subtitle:state', () => Object.assign({}, subtitleEngine.getStatus(), {
  config: state.settings.subtitles
}))
ipcMain.handle('subtitle:get-config', () => state.settings.subtitles)
ipcMain.handle('subtitle:set-config', (_event, patch) => {
  state.settings.subtitles = sanitizeSubtitleConfig(patch, state.settings.subtitles)
  saveStateSoon()
  if (state.settings.subtitles.translateEnabled === false && typeof subtitleEngine.abortPendingTranslations === 'function') {
    subtitleEngine.abortPendingTranslations()
  }
  subtitleEngine.resetSession()
  if (overlayEnabledInSettings()) {
    const ow = ensureOverlayWindow()
    if (lastOverlayPayload && !ow.webContents.isLoading()) {
      try { ow.webContents.send('overlay:update', overlayPayloadForRenderer()) } catch (error) { /* ignore */ }
    }
  }
  updateOverlayWindow()
  broadcastSubtitleConfig()
  return state.settings.subtitles
})
ipcMain.on('overlay:close-request', () => {
  state.settings.subtitles = sanitizeSubtitleConfig(
    Object.assign({}, state.settings.subtitles, { displayMode: 'inline', overlayEnabled: false }),
    state.settings.subtitles
  )
  saveStateSoon()
  updateOverlayWindow()
  broadcastSubtitleConfig()
})
ipcMain.handle('subtitle:set-translation-enabled', (_event, enabled) => {
  const next = sanitizeSubtitleConfig(
    Object.assign({}, state.settings.subtitles, { translateEnabled: enabled === true }),
    state.settings.subtitles
  )
  state.settings.subtitles = next
  if (next.translateEnabled === false && typeof subtitleEngine.abortPendingTranslations === 'function') {
    subtitleEngine.abortPendingTranslations()
  }
  saveStateSoon()
  return {
    ok: true,
    config: next,
    status: Object.assign({}, subtitleEngine.getStatus(), { config: next })
  }
})
ipcMain.handle('subtitle:test', (_event, config) => subtitleEngine.testTranslation(config))
ipcMain.handle('subtitle:test-asr', (_event, config) => subtitleEngine.testExternalAsr(config))
ipcMain.handle('subtitle:test-builtin-asr', (_event, options) => subtitleEngine.testBuiltinAsr(options))
ipcMain.handle('subtitle:cache-stats', () => subtitleEngine.getCacheStats())
ipcMain.handle('subtitle:cache-clear', () => subtitleEngine.clearTranslationCache())
ipcMain.handle('tts:voices', (_event, targetLanguage, provider) => {
  const requestedProvider = String(provider || '').trim().toLowerCase()
  if (requestedProvider === 'mili') return listMiliVoices()
  return getVoices(normalizeTargetLanguage(targetLanguage))
})
ipcMain.handle('tts:synthesize', async (_event, input) => {
  try {
    const request = buildTtsRequest(input)
    if (!request.text) return { ok: false, error: 'TTS 文本为空' }
    const result = await ttsService.synthesize(request)
    if (!result || !result.ok) return { ok: false, provider: request.provider, error: (result && result.error) || 'TTS 失败' }
    return {
      ok: true,
      provider: result.provider || request.provider,
      cached: result.cached === true,
      key: result.key,
      audio: result.audio,
      mime: result.mime,
      voice: result.voice,
      targetLanguage: result.targetLanguage,
      rate: result.rate,
      bytes: result.bytes,
      durationMs: result.durationMs,
      elapsedMs: result.elapsedMs
    }
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) }
  }
})
ipcMain.handle('tts:test', async (_event, input) => {
  try {
    const source = input && typeof input === 'object' ? input : {}
    const targetLanguage = normalizeTargetLanguage(source.targetLanguage || state.settings.subtitles.targetLanguage)
    const provider = normalizeTtsProvider(source.provider !== undefined ? source.provider : state.settings.subtitles.ttsProvider)
    const request = buildTtsRequest({
      text: ttsSampleTextForRequest(provider, targetLanguage),
      provider,
      targetLanguage,
      voice: source.voice !== undefined ? source.voice : state.settings.subtitles.ttsVoice,
      rate: source.rate !== undefined ? source.rate : state.settings.subtitles.ttsRate,
      miliMode: source.miliMode,
      miliServerUrl: source.miliServerUrl,
      miliApiKey: source.miliApiKey
    })
    const result = await ttsService.synthesize(request)
    if (!result || !result.ok) return { ok: false, provider, error: (result && result.error) || 'TTS 试听失败' }
    return {
      ok: true,
      provider: result.provider || provider,
      cached: result.cached === true,
      key: result.key,
      audio: result.audio,
      mime: result.mime,
      voice: result.voice,
      targetLanguage: result.targetLanguage,
      bytes: result.bytes,
      durationMs: result.durationMs,
      elapsedMs: result.elapsedMs
    }
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) }
  }
})
ipcMain.handle('tts:stats', () => ttsService.stats())
ipcMain.handle('tts:clear-cache', async () => {
  const removed = await ttsService.clearCache()
  return { ok: true, removed, stats: await ttsService.stats() }
})
ipcMain.handle('subtitle:export-history', async (_event, payload) => {
  try {
    const format = subtitleExportExtension(payload && payload.format)
    const lines = payload && Array.isArray(payload.lines) ? payload.lines : []
    const content = formatSubtitleHistory(lines, format)
    if (!content) return { ok: false, error: '暂无可导出的字幕记录' }
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    const filters = format === 'csv'
      ? [{ name: 'CSV', extensions: ['csv'] }]
      : (format === 'srt'
        ? [{ name: 'SubRip 字幕', extensions: ['srt'] }]
        : (format === 'vtt'
          ? [{ name: 'WebVTT 字幕', extensions: ['vtt'] }]
          : [{ name: '文本', extensions: ['txt'] }]))
    const options = {
      title: '导出字幕记录',
      defaultPath: path.join(app.getPath('documents'), `tv-atlas-subtitles-${stamp}.${format}`),
      filters
    }
    const result = win && !win.isDestroyed()
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    if (!result || result.canceled || !result.filePath) return { ok: false, canceled: true }
    await fsp.writeFile(result.filePath, content, 'utf8')
    return { ok: true, path: result.filePath, count: lines.length, format }
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) }
  }
})
ipcMain.on('subtitle:overlay-sync', (_event, payload) => {
  pushOverlayPayload(payload)
})
ipcMain.handle('subtitle:overlay-state', () => ({
  enabled: Boolean(state.settings.subtitles && state.settings.subtitles.overlayEnabled),
  created: Boolean(overlayWin && !overlayWin.isDestroyed()),
  visible: Boolean(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()),
  bounds: overlayWin && !overlayWin.isDestroyed() ? overlayWin.getBounds() : null,
  payload: overlayPayloadForRenderer()
}))
ipcMain.handle('subtitle:start', async () => {
  try {
    const status = await subtitleEngine.beginCapture()
    return { ok: true, status }
  } catch (error) {
    return {
      ok: false,
      error: String((error && error.message) || error),
      status: subtitleEngine.getStatus()
    }
  }
})
ipcMain.handle('subtitle:stop', () => subtitleEngine.endCapture())
ipcMain.on('subtitle:audio', (_event, buffer) => {
  subtitleEngine.pushAudio(buffer)
})
ipcMain.handle('radio:probe', (_event, url) => probeStreamUrl(url))
ipcMain.handle('epg:fetch', (_event, url) => fetchPublicText(url))
ipcMain.handle('external:open', (_event, url) => {
  const target = String(url || '')
  let parsed
  try { parsed = new URL(target) } catch (error) { return false }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) return false
  shell.openExternal(parsed.href).catch(() => {})
  return true
})

ipcMain.on('ui:status', (_event, status) => {
  if (!status || typeof status !== 'object') return
  latestStatus = {
    running: status.running === true,
    paused: status.paused === true,
    stopped: status.stopped === true,
    stationName: String(status.stationName || '').slice(0, 160),
    title: String(status.title || '').slice(0, 160),
    muted: status.muted === true,
    hasLastStation: status.hasLastStation === true,
    error: String(status.error || '').slice(0, 200)
  }
  refreshTray()
})

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => showWindow())

  app.whenReady().then(async () => {
    configureYouTubeReferrer()
    configureDisplayMedia()
    // On non-Windows this only warms the translation cache; local ASR workers
    // are spawned inside subtitleEngine.start() on Windows only.
    subtitleEngine.start()
    try {
      await startStreamRelay()
    } catch (error) {
      console.warn('Stream relay could not start:', error.message)
    }
    if (process.platform === 'darwin') {
      // Native macOS app menu: enables Cmd+Q, Cmd+C/V in the search field, etc.
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        {
          label: 'TV Atlas',
          submenu: [
            { role: 'about' },
            {
              label: 'Check for Updates…',
              click: () => {
                showWindow()
                sendToRenderer('update-open', { check: true })
              }
            },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        },
        { role: 'editMenu' },
        { role: 'windowMenu' }
      ]))
    }
    createWindow()
    createTray()
    core.ensureCatalog().catch(error => console.warn('[tv-atlas] initial catalog warm-up failed:', error.message))

    nativeTheme.on('updated', () => sendToRenderer('theme-changed', isDarkTheme()))

    const shortcuts = {
      MediaPlayPause: 'playpause',
      MediaNextTrack: 'next',
      MediaPreviousTrack: 'previous',
      MediaStop: 'stop'
    }
    for (const [accelerator, action] of Object.entries(shortcuts)) {
      try {
        globalShortcut.register(accelerator, () => {
          if (latestStatus && latestStatus.running) sendToRenderer('tray-command', action)
        })
      } catch (error) { /* another app owns this media key */ }
    }
  })

  app.on('before-quit', () => {
    quitting = true
    subtitleEngine.stop()
    miliRuntime.dispose()
    if (overlayWin && !overlayWin.isDestroyed()) {
      try { overlayWin.destroy() } catch (error) { /* ignore */ }
      overlayWin = null
    }
    rememberBounds()
    saveStateNow()
    globalShortcut.unregisterAll()
    if (relayServer) { try { relayServer.close() } catch (error) { /* ignore */ } }
  })

  // Keep running in the tray when the window is hidden.
  app.on('window-all-closed', () => { if (quitting) app.quit() })

  app.on('activate', () => showWindow())
}