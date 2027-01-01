'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const US = require('../renderer/url-safety.js')
const VH = require('../renderer/view-helpers.js')
const playbackModule = require('../renderer/playback-controller.js')
const subtitleSettingsModule = require('../renderer/subtitle-settings.js')

function createFakeHlsClass() {
  const instances = []
  class FakeHls {
    static isSupported() { return true }
    static get Events() { return { ERROR: 'hlsError' } }
    constructor(config) {
      this.config = config
      this.handlers = {}
      this.sources = []
      this.destroyed = false
      instances.push(this)
    }
    on(event, callback) { (this.handlers[event] = this.handlers[event] || []).push(callback) }
    loadSource(url) { this.sources.push(url) }
    attachMedia(video) { this.media = video }
    destroy() { this.destroyed = true }
    emitError(data) { for (const callback of this.handlers.hlsError || []) callback({}, data) }
  }
  return { FakeHls, instances }
}

function createFakeVideo() {
  const listeners = {}
  const video = {
    hidden: false,
    preload: '',
    paused: false,
    ended: false,
    readyState: 0,
    currentSrc: '',
    error: null,
    _src: '',
    addEventListener(type, callback) { (listeners[type] = listeners[type] || []).push(callback) },
    emit(type) { for (const callback of (listeners[type] || []).slice()) callback({ type }) },
    pause() { this.paused = true },
    load() {},
    play() { this.paused = false; return Promise.resolve() },
    removeAttribute(name) { if (name === 'src') { this._src = ''; this.currentSrc = '' } },
    getAttribute(name) { return name === 'src' ? (this._src || null) : null }
  }
  Object.defineProperty(video, 'src', {
    get() { return this._src },
    set(value) { this._src = String(value || ''); this.currentSrc = this._src }
  })
  return video
}

function createPlaybackHarness() {
  const { FakeHls, instances } = createFakeHlsClass()
  global.window = { Hls: FakeHls }
  const video = createFakeVideo()
  const el = {
    videoPlayer: video,
    youtubeFrame: { hidden: true, src: '', title: '', onload: null },
    videoPip: { hidden: true },
    pipMessage: { hidden: true }
  }
  const S = {
    recent: [], mode: 'world', selectedIndex: -1, sourceHealth: {}, playlist: [], playlistIndex: 0,
    keyboardSelectionVisible: false, randomEpoch: 0, randomPending: false, pipExpanded: false
  }
  const noop = () => {}
  const controller = playbackModule.createPlaybackController({
    el, S,
    TA: { streamUrl: url => 'http://127.0.0.1:9999/stream?url=' + encodeURIComponent(url) },
    SH: {
      recordSuccess: health => Object.assign({}, health),
      recordFailure: (health, uuid, at, reason, flags) => ({ health: { [uuid]: { reason, flags } } }),
      markRegional: health => Object.assign({}, health),
      pickNextPlayable: () => -1
    },
    M: { indexByUuid: (rows, uuid) => (rows || []).findIndex(row => row.uuid === uuid) },
    stationSources: station => [station.url].concat(Array.isArray(station.mirrors) ? station.mirrors : []),
    isRadioMode: () => false,
    displayStations: () => (S.playingStation ? [S.playingStation] : []),
    describeMediaError: () => '模拟媒体错误',
    isLikelyPublicStreamUrl: US.isLikelyPublicStreamUrl,
    renderList: noop, syncRowClasses: noop, setSelection: index => { S.selectedIndex = index },
    updateGlobeSelected: noop, highlightStationCountry: noop, persistActiveState: noop,
    applyPipPosition: noop, applyVolumeToMedia: noop, updatePlayer: noop, reportStatus: noop,
    persistSourceHealthSoon: noop, updateCustomSourceSummary: noop, refreshYouTubeAuthUI: noop,
    stopSubtitleCapture: noop, setPipExpanded: noop, selectGlobeStation: noop, playSelected: noop,
    playStation: noop, onPlaybackStart: noop, onStopPlayback: noop, shouldStopSubtitleCapture: () => false,
    maxRecent: 30
  })
  return { controller, video, S, instances }
}

function relayUrl(url) {
  return 'http://127.0.0.1:9999/stream?url=' + encodeURIComponent(url)
}

test('v1.13 public-stream hint accepts public hosts and rejects local/private literals', () => {
  assert.equal(US.isLikelyPublicStreamUrl('https://live.example.com/stream.m3u8?token=1'), true)
  assert.equal(US.isLikelyPublicStreamUrl('http://1.1.1.1/live.mp4'), true)
  assert.equal(US.isLikelyPublicStreamUrl('https://[2606:4700:4700::1111]/live.mp4'), true)
  for (const value of [
    'http://localhost:8080/live',
    'http://127.0.0.1/live.mp4',
    'http://10.0.0.8/live.mp4',
    'http://172.16.4.2/live.mp4',
    'http://192.168.1.50/live.mp4',
    'http://169.254.169.254/latest',
    'http://[::1]/live.mp4',
    'http://[fd00::1]/live.mp4',
    'http://[fe80::1]/live.mp4',
    'http://[::ffff:192.168.1.1]/live.mp4',
    'http://intranet/live.mp4',
    'http://router.local/live.mp4',
    'http://nas.home.arpa/live.mp4',
    'http://user:pass@example.com/live.mp4',
    'ftp://example.com/live.mp4',
    'not a url'
  ]) {
    assert.equal(US.isLikelyPublicStreamUrl(value), false, value)
  }
})

test('v1.13 copyable station URL always returns a redacted first source', () => {
  const station = {
    name: 'Secret Channel',
    url: 'https://user:pass@cdn.example.com/live/user/12345?token=secret#frag',
    mirrors: ['https://mirror.example.com/live']
  }
  const text = VH.copyableStationUrl(station, s => [s.url].concat(s.mirrors || []), US.redactUrl)
  assert.equal(text, 'https://cdn.example.com/live/user/12345?…')
  assert.equal(text.includes('secret'), false)
  assert.equal(text.includes('pass'), false)
  assert.equal(VH.copyableStationUrl(null, () => [], US.redactUrl), '')
  assert.equal(VH.buildHelpHtml(true, value => value).includes('RIGHT-CLICK CHANNEL'), true)
})

test('v1.13 decidePlaybackFailure orders proxy retry before mirror failover', () => {
  const base = { canFailover: true, usesProxy: false, proxyRetried: false, radio: false, isHls: false, publicUrl: true, canProxy: true, sourceIndex: 0, sourceCount: 1 }
  assert.deepEqual(playbackModule.decidePlaybackFailure(base), { action: 'proxy-retry' })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { sourceCount: 2 })), { action: 'proxy-retry' })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { proxyRetried: true, sourceCount: 2 })), { action: 'failover', nextIndex: 1 })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { proxyRetried: true })), { action: 'final' })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { publicUrl: false, sourceCount: 2 })), { action: 'failover', nextIndex: 1 })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { publicUrl: false })), { action: 'final' })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { usesProxy: true, sourceCount: 2 })), { action: 'failover', nextIndex: 1 })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { isHls: true })), { action: 'final' })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { radio: true })), { action: 'final' })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { canFailover: false, sourceCount: 3 })), { action: 'final' })
})

test('v1.13 direct public stream retries same source through relay once and never loops', () => {
  const { controller, video, S } = createPlaybackHarness()
  const station = { uuid: 'direct-1', name: 'Direct', kind: 'tv', url: 'https://cdn.example.com/live.mp4?token=secret' }
  controller.startPlayback(station)
  assert.equal(video.src, station.url)
  assert.deepEqual(controller.getSourceState(), { index: 0, count: 1, regional: false, proxied: false, proxyRetried: false, isHls: false, isRadio: false })

  video.error = { code: 4 }
  video.emit('error')
  assert.equal(video.src, relayUrl(station.url))
  assert.deepEqual(controller.getSourceState(), { index: 0, count: 1, regional: false, proxied: true, proxyRetried: true, isHls: false, isRadio: false })
  assert.equal(S.streamError, '')

  video.error = { code: 2 }
  video.emit('error')
  assert.equal(video.src, relayUrl(station.url))
  const trace = controller.getTrace()
  assert.equal(trace.filter(entry => entry.type === 'proxy-retry').length, 1)
  assert.equal(trace.filter(entry => entry.type === 'final-error').length, 1)
  assert.match(S.streamError, /模拟媒体错误/)
  assert.equal(S.playerPaused, true)
  assert.equal(JSON.stringify(trace).includes('secret'), false)
  controller.stopPlayer()
})

test('v1.13 private direct stream fails without relay retry', () => {
  const { controller, video, S } = createPlaybackHarness()
  const station = { uuid: 'private-1', name: 'Private', kind: 'tv', url: 'http://192.168.1.50/live.mp4' }
  controller.startPlayback(station)
  assert.equal(video.src, station.url)
  video.error = { code: 2 }
  video.emit('error')
  assert.equal(video.src, station.url)
  assert.equal(controller.getSourceState().proxied, false)
  const trace = controller.getTrace()
  assert.equal(trace.filter(entry => entry.type === 'proxy-retry').length, 0)
  assert.equal(trace.filter(entry => entry.type === 'final-error').length, 1)
  assert.match(S.streamError, /模拟媒体错误/)
  controller.stopPlayer()
})

test('v1.13 multi-source direct channel retries proxy then fails over to next mirror', () => {
  const { controller, video, S } = createPlaybackHarness()
  const station = {
    uuid: 'direct-2', name: 'Two Lines', kind: 'tv',
    url: 'https://one.example.com/live.mp4',
    mirrors: ['https://two.example.com/live.mp4']
  }
  controller.startPlayback(station)
  assert.equal(video.src, station.url)
  video.error = { code: 2 }
  video.emit('error')
  assert.equal(video.src, relayUrl(station.url))
  assert.equal(controller.getSourceState().index, 0)
  assert.equal(controller.getSourceState().proxied, true)

  video.error = { code: 2 }
  video.emit('error')
  assert.equal(controller.getSourceState().index, 1)
  assert.equal(controller.getSourceState().proxied, false)
  assert.equal(controller.getSourceState().proxyRetried, false)
  assert.equal(video.src, station.mirrors[0])

  video.error = { code: 2 }
  video.emit('error')
  assert.equal(video.src, relayUrl(station.mirrors[0]))
  assert.equal(controller.getSourceState().index, 1)
  assert.equal(controller.getSourceState().proxied, true)

  video.error = { code: 2 }
  video.emit('error')
  const trace = controller.getTrace()
  assert.equal(trace.filter(entry => entry.type === 'proxy-retry').length, 2)
  assert.equal(trace.filter(entry => entry.type === 'failover').length, 1)
  assert.equal(trace.filter(entry => entry.type === 'final-error').length, 1)
  assert.match(S.streamError, /所有 2 条线路均失败/)
  controller.stopPlayer()
})

test('v1.13 HLS mirror failover keeps regional flag and uses the relay for both manifests', () => {
  const { controller, instances } = createPlaybackHarness()
  const station = {
    uuid: 'hls-1', name: 'HLS', kind: 'tv',
    url: 'https://mock-hls-1.example.com/live.m3u8',
    mirrors: ['https://mock-hls-2.example.com/live.m3u8']
  }
  controller.startPlayback(station)
  assert.equal(instances.length, 1)
  assert.equal(instances[0].sources[0], relayUrl(station.url))
  assert.equal(instances[0].config.manifestLoadingMaxRetry, 2)
  assert.equal(controller.getSourceState().proxied, true)

  instances[0].emitError({ fatal: true, details: 'manifestLoadError', response: { code: 403 } })
  assert.equal(instances[0].destroyed, true)
  assert.equal(instances.length, 2)
  assert.equal(instances[1].sources[0], relayUrl(station.mirrors[0]))
  const state = controller.getSourceState()
  assert.equal(state.index, 1)
  assert.equal(state.count, 2)
  assert.equal(state.regional, true)
  assert.equal(state.proxied, true)
  assert.equal(state.proxyRetried, false)
  const trace = controller.getTrace()
  assert.ok(trace.some(entry => entry.type === 'failover' && entry.from === 0 && entry.to === 1))
  assert.equal(trace.filter(entry => entry.type === 'proxy-retry').length, 0)
  controller.stopPlayer()
})

test('v1.13 subtitle settings controller loads with getters and guards empty DOM', () => {
  assert.equal(typeof subtitleSettingsModule.createSubtitleSettingsController, 'function')
  const controller = subtitleSettingsModule.createSubtitleSettingsController({
    el: {},
    TA: {},
    SD: {},
    US,
    getConfig: () => ({}),
    getHistory: () => [],
    getSession: () => ({ finals: 0 })
  })
  assert.equal(typeof controller.openSubtitleSettings, 'function')
  assert.equal(typeof controller.applySubtitleStyle, 'function')
  assert.equal(typeof controller.collectAsrDiagnostics, 'function')
  assert.equal(typeof controller.bindEvents, 'function')
  assert.doesNotThrow(() => controller.bindEvents())
  assert.equal(controller.getLastAsrTestResult(), null)
  assert.equal(controller.getLastBuiltinAsrTestResult(), null)
})

test('v1.13 app.js is split into playback and subtitle-settings controllers with load order wired', () => {
  const appSource = fs.readFileSync(path.join(root, 'renderer', 'app.js'), 'utf8')
  const appLines = appSource.split(/\r?\n/).length
  assert.ok(appLines < 3600, 'app.js should be reduced below 3600 lines, got ' + appLines)
  assert.ok(appSource.includes('TVPlaybackController.createPlaybackController'))
  assert.ok(appSource.includes('TVSubtitleSettings.createSubtitleSettingsController'))
  assert.equal(appSource.includes('function updateOverlayControlLabels'), false)
  assert.equal(appSource.includes('function startPlayback('), false)
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8')
  const order = ['playback-controller.js', 'subtitle-settings.js', 'app.js'].map(name => html.indexOf(name))
  assert.ok(order.every(index => index >= 0) && order[0] < order[1] && order[1] < order[2])
  assert.ok(html.includes('id="rowContextMenu"') && html.includes('id="rowCopyUrlBtn"'))
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.ok(pkg.version !== '1.13.0' && /^\d+\.\d+\.\d+$/.test(pkg.version), 'version should be bumped after 1.13.0')
  assert.ok(pkg.scripts['lint:syntax'].includes('renderer/playback-controller.js'))
  assert.ok(pkg.scripts['lint:syntax'].includes('renderer/subtitle-settings.js'))
  const verifySource = fs.readFileSync(path.join(root, 'tools', 'verify-package.js'), 'utf8')
  assert.ok(verifySource.includes('/renderer/playback-controller.js'))
  assert.ok(verifySource.includes('/renderer/subtitle-settings.js'))
  assert.ok(verifySource.includes('/renderer/source-quality.js'))
  assert.ok(verifySource.includes('/renderer/row-actions.js'))
  assert.ok(verifySource.includes('/server/radio-api.js'))
  const buildFiles = pkg.build.files || []
  assert.ok(buildFiles.includes('server/radio-api.js'))
  assert.ok(pkg.scripts['lint:syntax'].includes('renderer/source-quality.js'))
  assert.ok(pkg.scripts['lint:syntax'].includes('renderer/row-actions.js'))
})
