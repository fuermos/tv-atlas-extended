'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')

const SQ = require('../renderer/source-quality.js')
const RA = require('../renderer/row-actions.js')
const US = require('../renderer/url-safety.js')
const playbackModule = require('../renderer/playback-controller.js')
const radioApi = require('../server/radio-api.js')
const asrCheck = require('../tools/asr-connection-check.js')

function fakeButton(id) {
  return {
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    title: '',
    dataset: {},
    classList: {
      _set: new Set(),
      add(name) { this._set.add(name) },
      remove(name) { this._set.delete(name) },
      contains(name) { return this._set.has(name) }
    },
    addEventListener(type, callback) { (this._listeners = this._listeners || {})[type] = callback },
    focus() {},
    closest() { return null }
  }
}

function createRowActionsHarness(options) {
  const opts = options || {}
  const menu = fakeButton('menu')
  menu.hidden = true
  menu.children = []
  menu.style = {}
  menu.getBoundingClientRect = () => ({ width: 200, height: 80 })
  menu.contains = target => target === menu || menu.children.includes(target) || target === speedBtn || target === copyBtn
  const speedBtn = fakeButton('speed')
  const copyBtn = fakeButton('copy')
  speedBtn.hidden = true
  menu.children.push(speedBtn, copyBtn)
  const station = opts.station || {
    uuid: 'station-1',
    name: 'Test',
    url: 'https://primary.example/live.m3u8',
    mirrors: ['https://mirror-a.example/live.m3u8', 'https://mirror-b.example/live.m3u8']
  }
  const el = {
    rowContextMenu: menu,
    rowSpeedTestBtn: speedBtn,
    rowCopyUrlBtn: copyBtn,
    stationList: { focus() {} },
    listRows: { querySelector() { return null }, addEventListener() {} }
  }
  const quality = {}
  const played = []
  const copied = []
  const controller = RA.createRowActionsController({
    el,
    SQ,
    displayStations: () => [station],
    stationSources: s => [s.url].concat(s.mirrors || []),
    copyableStationUrl: (s, stationSources, redact) => redact(stationSources(s)[0]),
    redactUrl: US.redactUrl,
    writeClipboard: async text => { copied.push(text) },
    probe: opts.probe || (async url => ({ ok: true, status: 200, elapsedMs: /primary/.test(url) ? 900 : (/mirror-a/.test(url) ? 120 : 2500), redirects: 0 })),
    getQuality: uuid => quality[uuid] || null,
    setQuality: (uuid, record) => { quality[uuid] = record },
    playBest: (s, index) => { played.push({ uuid: s.uuid, index }) },
    getSelectedStation: () => station
  })
  return { controller, station, el, quality, played, copied, speedBtn, copyBtn, menu }
}

test('v1.14 source quality scores latency, redirects and failures deterministically', () => {
  const excellent = SQ.scoreProbe({ ok: true, status: 200, elapsedMs: 200, redirects: 0 })
  assert.equal(excellent.grade, 'excellent')
  assert.equal(excellent.score, 100)
  const redirected = SQ.scoreProbe({ ok: true, status: 200, elapsedMs: 500, redirects: 2 })
  assert.equal(redirected.grade, 'good')
  assert.equal(redirected.score, 84)
  assert.equal(SQ.scoreProbe({ ok: true, status: 200, elapsedMs: 7000 }).grade, 'slow')
  assert.equal(SQ.scoreProbe({ ok: true, status: 200, elapsedMs: 99999 }).score, 45)

  const regional = SQ.scoreProbe({ ok: false, status: 403, elapsedMs: 120, regionRestricted: true, error: 'https://secret.example/?token=1' })
  assert.equal(regional.ok, false)
  assert.equal(regional.errorLabel, '地区受限')
  assert.equal(JSON.stringify(regional).includes('secret'), false)
  assert.equal(SQ.scoreProbe({ ok: false, status: 404, elapsedMs: 50 }).errorLabel, 'HTTP 404')
  assert.equal(SQ.scoreProbe({ ok: false, error: '探测超时' }).errorLabel, '探测超时')
  assert.equal(SQ.scoreProbe({ ok: false, error: '不允许探测本机或内网地址' }).errorLabel, '地址不可用')
  assert.equal(SQ.scoreProbe({ ok: false, error: '连接失败: ECONNREFUSED' }).errorLabel, '连接失败')
})

test('v1.14 rankStation picks the fastest healthy line and never stores URLs', () => {
  const sources = ['https://a.example/live', 'https://b.example/live', 'https://c.example/live']
  const record = SQ.rankStation(sources, [
    { ok: false, status: 503, elapsedMs: 300 },
    { ok: true, status: 200, elapsedMs: 520, redirects: 1 },
    { ok: true, status: 200, elapsedMs: 140, redirects: 0 }
  ], 12345)
  assert.equal(record.tested, 3)
  assert.equal(record.okCount, 2)
  assert.equal(record.bestIndex, 2)
  assert.equal(record.bestLatencyMs, 140)
  assert.equal(record.bestScore, 100)
  assert.equal(record.bestGrade, 'excellent')
  assert.equal(record.updatedAt, 12345)
  assert.equal(JSON.stringify(record).includes('example.com'), false)
  assert.equal(SQ.formatQualityBadge(record, 3), '最佳线路 3 · 140ms')
  assert.equal(SQ.formatQualityBadge(record, 2), '')
  assert.equal(SQ.formatMenuResult(record), '最佳：线路 3 · 140ms（2/3 可用）')

  const allFailed = SQ.rankStation(sources, [
    { ok: false, status: 403, elapsedMs: 100, regionRestricted: true },
    { ok: false, status: 500, elapsedMs: 200 },
    { ok: false, error: '探测超时' }
  ], 7)
  assert.equal(allFailed.bestIndex, -1)
  assert.equal(SQ.formatQualityBadge(allFailed, 3), '测速：无可用线路')
  assert.equal(SQ.formatMenuResult(allFailed), '测速失败：无可用线路（0/3）')

  const tie = SQ.rankStation(sources.slice(0, 2), [
    { ok: true, status: 200, elapsedMs: 250, redirects: 0 },
    { ok: true, status: 200, elapsedMs: 250, redirects: 0 }
  ], 8)
  assert.equal(tie.bestIndex, 0)

  const bounded = SQ.rankStation(new Array(20).fill('https://x.example'), new Array(20).fill({ ok: true, status: 200, elapsedMs: 1 }), 1)
  assert.equal(bounded.tested, SQ.MAX_QUALITY_SOURCES)
})

test('v1.14 storeQualityRecord keeps a bounded, URL-free session cache', () => {
  let map = {}
  for (let i = 0; i < 5; i += 1) {
    map = SQ.storeQualityRecord(map, 'uuid-' + i, {
      tested: 2,
      okCount: 1,
      bestIndex: 1,
      bestScore: 90,
      bestGrade: 'excellent',
      bestLatencyMs: 100 + i,
      updatedAt: 100 + i,
      results: [{ index: 0, ok: false, error: 'https://secret.example/?token=leak', errorLabel: 'HTTP 500' }]
    }, 3)
  }
  assert.deepEqual(Object.keys(map).sort(), ['uuid-2', 'uuid-3', 'uuid-4'])
  assert.equal(JSON.stringify(map).includes('secret.example'), false)
  assert.equal(SQ.qualityRecordSummary(null), null)
})

test('v1.14 row actions menu probes mirrors and switches to the best line', async () => {
  const h = createRowActionsHarness()
  h.controller.showAt(h.station, 100, 100)
  assert.equal(h.menu.hidden, false)
  assert.equal(h.speedBtn.hidden, false)
  assert.equal(h.speedBtn.disabled, false)
  assert.match(h.copyBtn.textContent, /脱敏/)

  const record = await h.controller.testContextStation()
  assert.equal(record.bestIndex, 1)
  assert.deepEqual(h.played, [{ uuid: 'station-1', index: 1 }])
  assert.match(h.speedBtn.textContent, /已选择线路 2 · 120ms/)
  assert.equal(h.speedBtn.disabled, false)
  assert.equal(h.quality['station-1'].bestIndex, 1)
  assert.equal(h.menu.hidden, false)
  h.controller.hide(false)
  assert.equal(h.menu.hidden, true)
})

test('v1.14 single-source menu hides speed test and copy uses redaction', async () => {
  const station = { uuid: 'solo-1', url: 'https://user:pass@cdn.example/live.mp4?token=secret' }
  const h = createRowActionsHarness({
    station,
    probe: async () => ({ ok: true, status: 200, elapsedMs: 50 })
  })
  h.controller.showAt(station, 20, 20)
  assert.equal(h.speedBtn.hidden, true)
  await h.controller.copyContextStationUrl()
  assert.deepEqual(h.copied, ['https://cdn.example/live.mp4?…'])
  assert.equal(h.copyBtn.textContent, '已复制脱敏地址')
  assert.equal(h.copied[0].includes('secret'), false)
  h.controller.hide(false)
})

test('v1.14 row actions keeps the current line when every probe fails', async () => {
  const h = createRowActionsHarness({
    probe: async () => ({ ok: false, status: 503, elapsedMs: 400, error: 'Service Unavailable' })
  })
  h.controller.showAt(h.station, 10, 10)
  const record = await h.controller.testContextStation()
  assert.equal(record.bestIndex, -1)
  assert.equal(h.played.length, 0)
  assert.equal(h.speedBtn.textContent, '测速失败：无可用线路')
  assert.equal(h.quality['station-1'].okCount, 0)
  h.controller.hide(false)
})

test('v1.14 playback failover respects the speed-tested source order', () => {
  assert.deepEqual(playbackModule.normalizeSourceOrder(null, 3, 0), [0, 1, 2])
  assert.deepEqual(playbackModule.normalizeSourceOrder(null, 3, 2), [2, 0, 1])
  assert.deepEqual(playbackModule.normalizeSourceOrder([2, 0, 1], 3, 2), [2, 0, 1])
  assert.deepEqual(playbackModule.normalizeSourceOrder([9, 2, 2, -1], 3, 0), [2, 0, 1])

  const base = {
    canFailover: true, usesProxy: true, proxyRetried: false, radio: false, isHls: false,
    publicUrl: true, canProxy: true, sourceIndex: 2, sourceCount: 3, sourceOrder: [2, 0, 1]
  }
  assert.deepEqual(playbackModule.decidePlaybackFailure(base), { action: 'failover', nextIndex: 0 })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { sourceIndex: 0 })), { action: 'failover', nextIndex: 1 })
  assert.deepEqual(playbackModule.decidePlaybackFailure(Object.assign({}, base, { sourceIndex: 1 })), { action: 'final' })
})

test('v1.14 playback controller iterates every line from a speed-tested start index', () => {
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
    M: { indexByUuid: rows => (rows && rows.length ? 0 : -1) },
    stationSources: station => [station.url].concat(station.mirrors || []),
    isRadioMode: () => false,
    displayStations: () => [S.playingStation],
    describeMediaError: () => '模拟媒体错误',
    isLikelyPublicStreamUrl: () => true,
    renderList: noop, syncRowClasses: noop, setSelection: noop, updateGlobeSelected: noop,
    highlightStationCountry: noop, persistActiveState: noop, applyPipPosition: noop,
    applyVolumeToMedia: noop, updatePlayer: noop, reportStatus: noop, persistSourceHealthSoon: noop,
    updateCustomSourceSummary: noop, refreshYouTubeAuthUI: noop, stopSubtitleCapture: noop,
    setPipExpanded: noop, selectGlobeStation: noop, playSelected: noop, playStation: noop,
    onPlaybackStart: noop, onStopPlayback: noop, shouldStopSubtitleCapture: () => false, maxRecent: 30
  })
  const station = {
    uuid: 'radio-order-1',
    kind: 'radio',
    name: 'Radio',
    url: 'https://c.example/live.mp3',
    mirrors: ['https://a.example/live.mp3', 'https://b.example/live.mp3']
  }
  controller.startPlayback(station, { sourceIndex: 2, sourceOrder: [2, 0, 1] })
  assert.equal(controller.getSourceState().index, 2)
  video.error = { code: 2 }
  video.emit('error')
  assert.equal(controller.getSourceState().index, 0)
  assert.notEqual(video.src, '')
  video.emit('error')
  assert.equal(controller.getSourceState().index, 1)
  video.emit('error')
  assert.equal(S.playerPaused, true)
  const failovers = controller.getTrace().filter(entry => entry.type === 'failover').map(entry => [entry.from, entry.to])
  assert.deepEqual(failovers, [[2, 0], [0, 1]])
  assert.match(S.streamError, /所有 3 条线路均失败/)
})

test('v1.14 Radio Browser query contract uses literal booleans and avoids tags cap endpoint', () => {
  const world = new URL('https://example.test' + radioApi.WORLD_PATH)
  assert.equal(world.pathname, '/json/stations/search')
  assert.equal(world.searchParams.get('has_geo_info'), 'true')
  assert.equal(world.searchParams.get('hidebroken'), 'true')
  assert.equal(world.searchParams.get('reverse'), 'true')
  assert.equal(world.searchParams.get('order'), 'clickcount')
  assert.equal(world.searchParams.get('limit'), '500')

  const random = new URL('https://example.test' + radioApi.RANDOM_PATH)
  assert.equal(random.searchParams.get('hidebroken'), 'true')
  assert.equal(random.searchParams.get('order'), 'random')

  const country = radioApi.countryStationsPath('cn')
  assert.match(country, /countrycode=CN/)
  assert.match(country, /hidebroken=true/)
  assert.match(country, /reverse=true/)
  assert.throws(() => radioApi.countryStationsPath('CHN'), /two letters/)

  const paths = radioApi.searchPaths(' jazz & soul ')
  for (const key of ['name', 'tag']) {
    const parsed = new URL('https://example.test' + paths[key])
    assert.equal(parsed.pathname, '/json/stations/search')
    assert.equal(parsed.searchParams.get(key), 'jazz & soul')
    assert.equal(parsed.searchParams.get('hidebroken'), 'true')
    assert.equal(parsed.searchParams.get('reverse'), 'true')
    assert.equal(/\/json\/tags$/.test(parsed.pathname), false)
  }
  assert.equal(new URL('https://example.test' + paths.tag).searchParams.get('limit'), '80')
  assert.throws(() => radioApi.searchPaths('   '), /empty/)
  assert.throws(() => radioApi.searchPaths('x'.repeat(129)), /too long/)
})

test('v1.14 external ASR CLI check exercises real HTTP and never prints the key', async () => {
  const server = http.createServer((req, res) => {
    if (req.url !== '/v1/audio/transcriptions') {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end('{"error":"not found"}')
      return
    }
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1')
      const modelMatch = /name="model"\r\n\r\n([^\r]+)/.exec(body)
      const model = modelMatch ? modelMatch[1] : ''
      if (model === 'auth-model') {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end('{"error":"bad key https://secret.example/v1?token=leak"}')
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ text: 'hello', language: 'en' }))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  try {
    const ok = await asrCheck.runCheck({ url: baseUrl, model: 'Qwen3-ASR-0.6B', apiKey: 'cli-secret-key', timeoutMs: 3000 })
    assert.equal(ok.ok, true)
    assert.equal(ok.httpStatus, 200)
    assert.equal(ok.authConfigured, true)
    assert.equal(ok.transcriptPreview, 'hello')
    assert.equal(ok.endpoint, baseUrl + '/audio/transcriptions')
    assert.equal(JSON.stringify(ok).includes('cli-secret-key'), false)

    const closed = await asrCheck.runCheck({ url: baseUrl, model: 'auth-model', apiKey: 'cli-secret-key', timeoutMs: 3000 })
    assert.equal(closed.ok, false)
    assert.equal(closed.errorKind, 'auth')
    assert.equal(closed.httpStatus, 401)
    assert.equal(JSON.stringify(closed).includes('cli-secret-key'), false)
    assert.equal(JSON.stringify(closed).includes('leak'), false)

    const missing = await asrCheck.runCheck({ url: '' })
    assert.equal(missing.ok, false)
    assert.equal(missing.errorKind, 'config')
    const human = asrCheck.formatHuman(ok)
    assert.match(human, /连接测试：通过/)
    assert.equal(human.includes('cli-secret-key'), false)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
