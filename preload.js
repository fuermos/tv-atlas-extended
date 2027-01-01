'use strict'

const { contextBridge, ipcRenderer } = require('electron')

const streamArg = process.argv.find(arg => typeof arg === 'string' && arg.startsWith('--tv-stream-base='))
const streamBase = streamArg ? streamArg.slice('--tv-stream-base='.length) : ''
const artworkArg = process.argv.find(arg => typeof arg === 'string' && arg.startsWith('--tv-artwork-base='))
const artworkBase = artworkArg ? artworkArg.slice('--tv-artwork-base='.length) : ''

contextBridge.exposeInMainWorld('tvAtlas', {
  platform: process.platform,
  api: (action, payload) => ipcRenderer.invoke('api', action, payload),
  streamUrl: url => streamBase ? streamBase + encodeURIComponent(String(url || '')) : 'stream?url=' + encodeURIComponent(String(url || '')),
  artworkUrl: url => artworkBase ? artworkBase + encodeURIComponent(String(url || '')) : '',
  cacheRead: name => ipcRenderer.invoke('cache:read', name),
  cacheWrite: (name, data) => ipcRenderer.invoke('cache:write', name, data),
  cacheStale: name => ipcRenderer.invoke('cache:stale', name),
  stateGet: () => ipcRenderer.invoke('state:get'),
  stateSet: patch => ipcRenderer.invoke('state:set', patch),
  clipboardWrite: text => ipcRenderer.invoke('clipboard:write', text),
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  windowIsMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  themeGet: () => ipcRenderer.invoke('theme:get'),
  appVersion: () => ipcRenderer.invoke('app:version'),
  updateGetState: () => ipcRenderer.invoke('update:get-state'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateDownloadAndInstall: () => ipcRenderer.invoke('update:install'),
  updateOpenRelease: () => ipcRenderer.invoke('update:open-release'),
  updateShowDownloaded: () => ipcRenderer.invoke('update:show-downloaded'),
  onUpdateStatus: callback => {
    const listener = (_event, payload) => callback(payload || {})
    ipcRenderer.on('update-status', listener)
    return () => ipcRenderer.removeListener('update-status', listener)
  },
  onUpdateOpen: callback => {
    const listener = (_event, payload) => callback(payload || {})
    ipcRenderer.on('update-open', listener)
    return () => ipcRenderer.removeListener('update-open', listener)
  },
  sendStatus: status => ipcRenderer.send('ui:status', status),
  onThemeChanged: callback => {
    const listener = (_event, dark) => callback(dark)
    ipcRenderer.on('theme-changed', listener)
    return () => ipcRenderer.removeListener('theme-changed', listener)
  },
  onCommand: callback => {
    const listener = (_event, command) => callback(command)
    ipcRenderer.on('tray-command', listener)
    return () => ipcRenderer.removeListener('tray-command', listener)
  },
  onYouTubeFrameReady: callback => {
    const listener = (_event, info) => callback(info || {})
    ipcRenderer.on('youtube-frame-ready', listener)
    return () => ipcRenderer.removeListener('youtube-frame-ready', listener)
  },
  youtubeAuthStatus: () => ipcRenderer.invoke('youtube:auth-status'),
  youtubeLogin: () => ipcRenderer.invoke('youtube:login'),
  onYouTubeAuthChanged: callback => {
    const listener = (_event, status) => callback(status || {})
    ipcRenderer.on('youtube-auth-changed', listener)
    return () => ipcRenderer.removeListener('youtube-auth-changed', listener)
  },
  openExternal: url => ipcRenderer.invoke('external:open', url),
  // Settings/controls are exposed on every platform so Linux/macOS users can
  // configure external ASR + experimental loopback capture; the main process
  // and subtitle engine enforce actual platform availability.
  subtitleAvailable: true,
  subtitleState: () => ipcRenderer.invoke('subtitle:state'),
  subtitleGetConfig: () => ipcRenderer.invoke('subtitle:get-config'),
  subtitleSetConfig: config => ipcRenderer.invoke('subtitle:set-config', config),
  subtitleSetTranslationEnabled: enabled => ipcRenderer.invoke('subtitle:set-translation-enabled', enabled !== false),
  subtitleTest: config => ipcRenderer.invoke('subtitle:test', config),
  subtitleTestAsr: config => ipcRenderer.invoke('subtitle:test-asr', config),
  subtitleTestBuiltinAsr: options => ipcRenderer.invoke('subtitle:test-builtin-asr', options || {}),
  subtitleCacheStats: () => ipcRenderer.invoke('subtitle:cache-stats'),
  subtitleClearCache: () => ipcRenderer.invoke('subtitle:cache-clear'),
  subtitleStartCapture: () => ipcRenderer.invoke('subtitle:start'),
  subtitleStopCapture: () => ipcRenderer.invoke('subtitle:stop'),
  subtitleAudio: buffer => ipcRenderer.send('subtitle:audio', buffer),
  subtitleExportHistory: payload => ipcRenderer.invoke('subtitle:export-history', payload),
  ttsVoices: (targetLanguage, provider) => ipcRenderer.invoke('tts:voices', targetLanguage, provider),
  ttsSynthesize: request => ipcRenderer.invoke('tts:synthesize', request),
  ttsTest: request => ipcRenderer.invoke('tts:test', request),
  ttsStats: () => ipcRenderer.invoke('tts:stats'),
  ttsClearCache: () => ipcRenderer.invoke('tts:clear-cache'),
  radioProbe: url => ipcRenderer.invoke('radio:probe', url),
  epgFetch: url => ipcRenderer.invoke('epg:fetch', url),
  subtitleOverlaySync: payload => ipcRenderer.send('subtitle:overlay-sync', payload),
  subtitleOverlayGetState: () => ipcRenderer.invoke('subtitle:overlay-state'),
  overlayCloseRequest: () => ipcRenderer.send('overlay:close-request'),
  onSubtitleConfigChanged: callback => {
    const listener = (_event, config) => callback(config || {})
    ipcRenderer.on('subtitle:config-changed', listener)
    return () => ipcRenderer.removeListener('subtitle:config-changed', listener)
  },
  onSubtitleOriginal: callback => {
    const listener = (_event, payload) => callback(payload || {})
    ipcRenderer.on('subtitle-original', listener)
    return () => ipcRenderer.removeListener('subtitle-original', listener)
  },
  onSubtitleTranslation: callback => {
    const listener = (_event, payload) => callback(payload || {})
    ipcRenderer.on('subtitle-translation', listener)
    return () => ipcRenderer.removeListener('subtitle-translation', listener)
  },
  onSubtitleResult: callback => {
    const listener = (_event, payload) => callback(payload || {})
    ipcRenderer.on('subtitle-result', listener)
    return () => ipcRenderer.removeListener('subtitle-result', listener)
  },
  onSubtitleStatus: callback => {
    const listener = (_event, status) => callback(status || {})
    ipcRenderer.on('subtitle-status', listener)
    return () => ipcRenderer.removeListener('subtitle-status', listener)
  },
  onOverlayUpdate: callback => {
    const listener = (_event, payload) => callback(payload || {})
    ipcRenderer.on('overlay:update', listener)
    return () => ipcRenderer.removeListener('overlay:update', listener)
  }
})