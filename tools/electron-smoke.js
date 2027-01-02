'use strict'

// Lightweight Electron smoke probe for CI: boots the real app (source mode)
// with an isolated profile, connects over CDP, and checks that the renderer
// initialised without exceptions and that key 1.8.0 / 1.9.0 surfaces are wired up.

const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

const appDir = path.resolve(__dirname, '..')
const electronPath = require('electron')
const port = 9500 + Math.floor(Math.random() * 300)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-atlas-smoke-'))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function run() {
  const exeOverride = process.env.SMOKE_EXE || ''
  const flags = [
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking'
  ]
  if (process.platform === 'linux' && process.env.CI) flags.push('--no-sandbox')
  const args = exeOverride ? flags : [appDir, ...flags]
  const child = spawn(exeOverride || electronPath, args, {
    env: Object.assign({}, process.env, { TV_ATLAS_DEBUG: '1', ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }),
    stdio: 'ignore',
    windowsHide: true
  })
  let ws = null
  let ttsLocalServer = null
  const exceptions = []
  try {
    let target = null
    const bootDeadline = Date.now() + 45000
    while (Date.now() < bootDeadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`)
        const list = await res.json()
        target = list.find(item => item.type === 'page' && /index\.html/.test(item.url || ''))
        if (target) break
      } catch (error) { /* still booting */ }
      await sleep(250)
    }
    if (!target) throw new Error('Electron page target not found')
    ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.onopen = resolve
      ws.onerror = () => reject(new Error('CDP websocket failed'))
    })
    let seq = 0
    const pending = new Map()
    let fetchPausedHandler = null
    ws.onmessage = event => {
      let message
      try { message = JSON.parse(event.data) } catch (error) { return }
      if (message.id && pending.has(message.id)) {
        const item = pending.get(message.id)
        pending.delete(message.id)
        if (message.error) item.reject(new Error(message.error.message || 'CDP error'))
        else item.resolve(message.result)
      } else if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails || {}
        const text = (details.exception && details.exception.description) || details.text || 'exception'
        exceptions.push(text)
      } else if (message.method === 'Fetch.requestPaused' && fetchPausedHandler) {
        fetchPausedHandler(message.params).catch(error => {
          exceptions.push('Fetch handler: ' + String((error && error.message) || error))
        })
      }
    }
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) {
        const details = result.exceptionDetails
        throw new Error((details.exception && details.exception.description) || details.text || 'evaluate failed')
      }
      return result.result ? result.result.value : undefined
    }
    await send('Runtime.enable')
    const readyDeadline = Date.now() + 20000
    let ready = false
    while (Date.now() < readyDeadline) {
      try {
        ready = await evaluate(`Boolean(window.__tvAtlas) && window.__tvAtlas.state().countries.length > 0 && window.__tvAtlas.state().worldCountries.length > 0`)
        if (ready) break
      } catch (error) { /* renderer still booting */ }
      await sleep(300)
    }
    if (!ready) throw new Error('Renderer did not reach ready state')
    const snapshot = await evaluate(`(() => {
      const state = window.__tvAtlas.state()
      return {
        title: document.title,
        countries: state.countries.length,
        worldCountries: state.worldCountries.length,
        sourceHealthModule: typeof window.TVSourceHealth,
        healthApi: typeof (window.TVSourceHealth && window.TVSourceHealth.recordFailure),
        uiScale: state.appearance.uiScale,
        uiScaleOption: Boolean(document.getElementById('themeUiScale')),
        epgRefreshBtn: Boolean(document.getElementById('customEpgRefreshBtn')),
        healthResetBtn: Boolean(document.getElementById('customHealthResetBtn')),
        copyDiagBtn: Boolean(document.getElementById('customCopyDiagBtn')),
        asrDiagBtn: Boolean(document.getElementById('subtitleCopyAsrDiagBtn')),
        asrDiagApi: typeof (window.__tvAtlas && window.__tvAtlas.asrDiagnostics),
        stationSourcesApi: typeof (window.TVUtils && window.TVUtils.stationSources),
        regionalHealthApi: typeof (window.TVSourceHealth && window.TVSourceHealth.markRegional),
        subtitleStyleModule: typeof window.TVSubtitleStyle,
        subtitleStyleApi: typeof (window.TVSubtitleStyle && window.TVSubtitleStyle.previewModel),
        subtitleStylePreview: Boolean(document.getElementById('subtitleStylePreview')),
        subtitleStyleControls: ['subtitleInlineFontSize', 'subtitleBackgroundOpacity', 'subtitleOutline', 'subtitleMaxLines', 'subtitleStyleResetBtn'].every(id => Boolean(document.getElementById(id))),
        subtitleDiagnosticsModule: typeof window.TVSubtitleDiagnostics,
        subtitleDiagnosticsApi: typeof (window.TVSubtitleDiagnostics && window.TVSubtitleDiagnostics.buildAsrDiagnostics),
        customSourceModule: typeof window.TVCustomSource,
        customSourceApi: typeof (window.TVCustomSource && window.TVCustomSource.createCustomSourceController),
        viewHelpersModule: typeof window.TVViewHelpers,
        viewHelpersApi: typeof (window.TVViewHelpers && window.TVViewHelpers.buildHelpHtml),
        builtinAsrBtn: Boolean(document.getElementById('subtitleBuiltinAsrTestBtn')),
        miliTtsControls: ['subtitleTtsProvider', 'subtitleTtsMiliModeRow', 'subtitleTtsMiliLocal', 'subtitleTtsMiliBuiltinHint', 'subtitleTtsMiliLocalFields', 'subtitleTtsMiliServerUrl', 'subtitleTtsMiliApiKey'].every(id => Boolean(document.getElementById(id))),
        miliTtsOption: Boolean(document.querySelector('#subtitleTtsProvider option[value="mili"]')),
        translationFallbackControls: ['subtitleFallbackBaseUrl', 'subtitleFallbackModel', 'subtitleFallbackApiKey'].every(id => Boolean(document.getElementById(id))),
        customSourceBtn: Boolean(document.getElementById('customSourceBtn')),
        urlSafetyModule: typeof window.TVUrlSafety,
        urlSafetyApi: typeof (window.TVUrlSafety && window.TVUrlSafety.redactUrl),
        publicUrlApi: typeof (window.TVUrlSafety && window.TVUrlSafety.isLikelyPublicStreamUrl),
        playbackControllerModule: typeof window.TVPlaybackController,
        playbackControllerApi: typeof (window.TVPlaybackController && window.TVPlaybackController.createPlaybackController),
        subtitleSettingsModule: typeof window.TVSubtitleSettings,
        subtitleSettingsApi: typeof (window.TVSubtitleSettings && window.TVSubtitleSettings.createSubtitleSettingsController),
        playbackTraceApi: typeof (window.__tvAtlas && window.__tvAtlas.playbackTrace),
        sourceQualityModule: typeof window.TVSourceQuality,
        sourceQualityApi: typeof (window.TVSourceQuality && window.TVSourceQuality.rankStation),
        sourceQualityScore: window.TVSourceQuality ? window.TVSourceQuality.scoreProbe({ ok: true, status: 200, elapsedMs: 100 }).score : -1,
        sourceQualityDebugApi: typeof (window.__tvAtlas && window.__tvAtlas.sourceQuality),
        rowActionsModule: typeof window.TVRowActions,
        rowActionsApi: typeof (window.TVRowActions && window.TVRowActions.createRowActionsController),
        rowContextMenu: Boolean(document.getElementById('rowContextMenu')),
        rowCopyUrlBtn: Boolean(document.getElementById('rowCopyUrlBtn')),
        rowSpeedTestBtn: Boolean(document.getElementById('rowSpeedTestBtn')),
        searchLabel: document.getElementById('searchInput') && document.getElementById('searchInput').getAttribute('aria-label'),
        listTabindex: document.getElementById('stationList') && document.getElementById('stationList').getAttribute('tabindex')
      }
    })()`)
    const failures = []
    if (exceptions.length) failures.push('renderer exceptions: ' + exceptions.join(' | '))
    if (!(snapshot.countries >= 150)) failures.push('detailed map layer missing')
    if (!(snapshot.worldCountries >= 150)) failures.push('world map layer missing')
    if (snapshot.sourceHealthModule !== 'object' || snapshot.healthApi !== 'function') failures.push('source health module missing')
    if (snapshot.uiScale !== 1) failures.push('unexpected uiScale default')
    if (!snapshot.uiScaleOption) failures.push('uiScale option missing')
    if (!snapshot.epgRefreshBtn) failures.push('EPG refresh button missing')
    if (!snapshot.healthResetBtn) failures.push('health reset button missing')
    if (!snapshot.copyDiagBtn) failures.push('redacted diagnostics button missing')
    if (!snapshot.asrDiagBtn) failures.push('ASR diagnostics button missing')
    if (snapshot.asrDiagApi !== 'function') failures.push('ASR diagnostics debug API missing')
    if (snapshot.stationSourcesApi !== 'function') failures.push('stationSources helper missing')
    if (snapshot.regionalHealthApi !== 'function') failures.push('regional source health API missing')
    if (snapshot.subtitleStyleModule !== 'object' || snapshot.subtitleStyleApi !== 'function') failures.push('subtitle style module missing')
    if (!snapshot.subtitleStylePreview) failures.push('subtitle style preview missing')
    if (!snapshot.subtitleStyleControls) failures.push('subtitle style controls missing')
    if (snapshot.subtitleDiagnosticsModule !== 'object' || snapshot.subtitleDiagnosticsApi !== 'function') failures.push('subtitle diagnostics module missing')
    if (snapshot.customSourceModule !== 'object' || snapshot.customSourceApi !== 'function') failures.push('custom source module missing')
    if (snapshot.viewHelpersModule !== 'object' || snapshot.viewHelpersApi !== 'function') failures.push('view helpers module missing')
    if (!snapshot.builtinAsrBtn) failures.push('built-in ASR self-test button missing')
    if (!snapshot.miliTtsControls) failures.push('mili-tts builtin/local switch controls missing')
    if (!snapshot.miliTtsOption) failures.push('mili-tts provider option missing')
    if (!snapshot.translationFallbackControls) failures.push('translation fallback controls missing')
    if (!snapshot.customSourceBtn) failures.push('custom source button missing')
    if (snapshot.urlSafetyModule !== 'object' || snapshot.urlSafetyApi !== 'function') failures.push('URL safety module missing')
    if (snapshot.publicUrlApi !== 'function') failures.push('public URL hint API missing')
    if (snapshot.playbackControllerModule !== 'object' || snapshot.playbackControllerApi !== 'function') failures.push('playback controller module missing')
    if (snapshot.subtitleSettingsModule !== 'object' || snapshot.subtitleSettingsApi !== 'function') failures.push('subtitle settings module missing')
    if (snapshot.playbackTraceApi !== 'function') failures.push('playback trace debug API missing')
    if (snapshot.sourceQualityModule !== 'object' || snapshot.sourceQualityApi !== 'function') failures.push('source quality module missing')
    if (snapshot.sourceQualityScore !== 100) failures.push('source quality scoring returned unexpected value')
    if (snapshot.sourceQualityDebugApi !== 'function') failures.push('source quality debug API missing')
    if (snapshot.rowActionsModule !== 'object' || snapshot.rowActionsApi !== 'function') failures.push('row actions module missing')
    if (!snapshot.rowContextMenu || !snapshot.rowCopyUrlBtn || !snapshot.rowSpeedTestBtn) failures.push('channel context menu missing')
    if (!snapshot.searchLabel) failures.push('search aria-label missing')
    if (snapshot.listTabindex !== '0') failures.push('station list not focusable')

    // ---- mili-tts E2E: offline builtin runtime + self-hosted local service ----
    const builtinTts = await evaluate(`(async () => {
      const r = await window.tvAtlas.ttsTest({ provider: 'mili', targetLanguage: 'zh-Hans', voice: 'linxi', rate: 0, miliMode: 'builtin' })
      return { ok: r && r.ok, provider: r && r.provider, mime: r && r.mime, voice: r && r.voice, bytes: r && r.bytes, durationMs: r && r.durationMs, error: r && r.error }
    })()`)
    if (!builtinTts || !builtinTts.ok) failures.push('builtin mili-tts test failed: ' + String((builtinTts && builtinTts.error) || 'unknown'))
    else {
      if (builtinTts.provider !== 'mili') failures.push('builtin mili-tts provider mismatch')
      if (builtinTts.mime !== 'audio/wav') failures.push('builtin mili-tts mime mismatch')
      if (builtinTts.voice !== 'linxi') failures.push('builtin mili-tts voice mismatch')
      if (!(builtinTts.bytes > 44) || !(builtinTts.durationMs > 100)) failures.push('builtin mili-tts returned empty audio')
    }
    let localTtsSeen = null
    const localWav = Buffer.alloc(44 + 24000 * 2 * 0.25)
    localWav.write('RIFF', 0)
    localWav.writeUInt32LE(36 + localWav.length - 44, 4)
    localWav.write('WAVE', 8)
    localWav.write('fmt ', 12)
    localWav.writeUInt32LE(16, 16)
    localWav.writeUInt16LE(1, 20)
    localWav.writeUInt16LE(1, 22)
    localWav.writeUInt32LE(24000, 24)
    localWav.writeUInt32LE(48000, 28)
    localWav.writeUInt16LE(2, 32)
    localWav.writeUInt16LE(16, 34)
    localWav.write('data', 36)
    localWav.writeUInt32LE(localWav.length - 44, 40)
    ttsLocalServer = http.createServer((req, res) => {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        try { localTtsSeen = { url: req.url, auth: req.headers.authorization, body: JSON.parse(body) } } catch (error) { localTtsSeen = { url: req.url, auth: req.headers.authorization, body: null } }
        if (req.url !== '/v1/audio/speech' || req.headers.authorization !== 'Bearer smoke-key') {
          res.writeHead(401, { 'Content-Type': 'application/json' })
          res.end('{"error":{"message":"unauthorized"}}')
          return
        }
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': localWav.length })
        res.end(localWav)
      })
    })
    await new Promise((resolve, reject) => {
      ttsLocalServer.once('error', reject)
      ttsLocalServer.listen(0, '127.0.0.1', resolve)
    })
    const localTtsPort = ttsLocalServer.address().port
    const localTts = await evaluate(`(async () => {
      const r = await window.tvAtlas.ttsTest({ provider: 'mili', targetLanguage: 'zh-Hans', voice: 'luchuan', rate: 10, miliMode: 'local', miliServerUrl: 'http://127.0.0.1:${localTtsPort}/v1', miliApiKey: 'smoke-key' })
      return { ok: r && r.ok, provider: r && r.provider, mime: r && r.mime, voice: r && r.voice, bytes: r && r.bytes, durationMs: r && r.durationMs, error: r && r.error }
    })()`)
    if (!localTts || !localTts.ok) failures.push('local deployment mili-tts test failed: ' + String((localTts && localTts.error) || 'unknown'))
    else {
      if (localTts.provider !== 'mili' || localTts.mime !== 'audio/wav' || localTts.voice !== 'luchuan') failures.push('local deployment mili-tts response mismatch')
      if (!(localTts.durationMs >= 240 && localTts.durationMs <= 260)) failures.push('local deployment mili-tts duration parse unexpected')
    }
    if (!localTtsSeen || localTtsSeen.url !== '/v1/audio/speech' || localTtsSeen.auth !== 'Bearer smoke-key' || !localTtsSeen.body || localTtsSeen.body.model !== 'mili-tts' || localTtsSeen.body.voice !== 'luchuan' || localTtsSeen.body.speed !== 1.1) {
      failures.push('local deployment mili-tts request contract mismatch')
    }
    const ttsE2e = { builtinOk: Boolean(builtinTts && builtinTts.ok), localOk: Boolean(localTts && localTts.ok) }
    const ttsSwitchUi = await evaluate(`(async () => {
      const provider = document.getElementById('subtitleTtsProvider')
      const modeRow = document.getElementById('subtitleTtsMiliModeRow')
      const localToggle = document.getElementById('subtitleTtsMiliLocal')
      const builtinHint = document.getElementById('subtitleTtsMiliBuiltinHint')
      const localFields = document.getElementById('subtitleTtsMiliLocalFields')
      const ttsEnabled = document.getElementById('subtitleTtsEnabled')
      const ttsFields = document.getElementById('subtitleTtsFields')
      const voiceSelect = document.getElementById('subtitleTtsVoice')
      const ttsInitiallyDisabled = ttsEnabled.disabled
      ttsEnabled.checked = true
      ttsEnabled.dispatchEvent(new Event('change', { bubbles: true }))
      const ttsFieldsVisible = !ttsFields.hidden
      provider.value = 'mili'
      provider.dispatchEvent(new Event('change', { bubbles: true }))
      localToggle.checked = false
      localToggle.dispatchEvent(new Event('change', { bubbles: true }))
      const builtinState = { modeRowVisible: !modeRow.hidden, builtinHintVisible: !builtinHint.hidden, localFieldsVisible: !localFields.hidden }
      localToggle.checked = true
      localToggle.dispatchEvent(new Event('change', { bubbles: true }))
      const localState = { builtinHintVisible: !builtinHint.hidden, localFieldsVisible: !localFields.hidden }
      await new Promise(resolve => setTimeout(resolve, 150))
      const voices = Array.from(voiceSelect.options).map(option => option.value)
      return { builtinState, localState, voices, ttsInitiallyDisabled, ttsFieldsVisible }
    })()`)
    if (!ttsSwitchUi || ttsSwitchUi.ttsInitiallyDisabled || !ttsSwitchUi.ttsFieldsVisible) {
      failures.push('subtitle TTS settings are still gated by live subtitle state')
    }
    if (!ttsSwitchUi || !ttsSwitchUi.builtinState.modeRowVisible || !ttsSwitchUi.builtinState.builtinHintVisible || ttsSwitchUi.builtinState.localFieldsVisible || ttsSwitchUi.localState.builtinHintVisible || !ttsSwitchUi.localState.localFieldsVisible) {
      failures.push('mili-tts builtin/local switch UI visibility mismatch')
    }
    if (!ttsSwitchUi || ttsSwitchUi.voices.join(',') !== 'suqing,linxi,luchuan') {
      failures.push('mili-tts voice list mismatch')
    }

    // ---- Local mock stream E2E (CDP Fetch interception, no external network) ----
    const mockRequests = []
    const fulfillMock = (requestId, responseCode, body, contentType) => {
      const headers = [
        { name: 'Access-Control-Allow-Origin', value: '*' },
        { name: 'Access-Control-Allow-Methods', value: 'GET,HEAD,OPTIONS' },
        { name: 'Access-Control-Allow-Headers', value: '*' },
        { name: 'Cache-Control', value: 'no-store' }
      ]
      if (contentType) headers.push({ name: 'Content-Type', value: contentType })
      const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body || ''), 'utf8')
      return send('Fetch.fulfillRequest', { requestId, responseCode, responseHeaders: headers, body: payload.toString('base64') })
    }
    const masterPlaylist = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=1280000,RESOLUTION=1280x720',
      'https://mock-hls-2.example.com/stream.m3u8'
    ].join('\n')
    const mediaPlaylist = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:10',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXTINF:10.0,',
      'https://mock-hls-2.example.com/seg0.ts',
      '#EXT-X-ENDLIST'
    ].join('\n')
    fetchPausedHandler = async params => {
      const request = params.request || {}
      const url = String(request.url || '')
      const method = String(request.method || 'GET').toUpperCase()
      const viaRelay = /^http:\/\/127\.0\.0\.1:\d+\//.test(url)
      const host = url.includes('mock-hls-1.example.com') ? 'mock-hls-1'
        : url.includes('mock-hls-2.example.com') ? 'mock-hls-2'
          : url.includes('mock-direct.example.com') ? 'mock-direct' : 'other'
      mockRequests.push({ host, viaRelay, method })
      if (method === 'OPTIONS') return fulfillMock(params.requestId, 204, '', '')
      if (host === 'mock-hls-1') return fulfillMock(params.requestId, 403, 'Forbidden', 'text/plain')
      if (host === 'mock-hls-2') {
        if (/\/live\.m3u8/i.test(url)) return fulfillMock(params.requestId, 200, masterPlaylist, 'application/vnd.apple.mpegurl')
        if (/\/stream\.m3u8/i.test(url)) return fulfillMock(params.requestId, 200, mediaPlaylist, 'application/vnd.apple.mpegurl')
        if (/\/seg0\.ts/i.test(url)) return fulfillMock(params.requestId, 200, Buffer.alloc(188 * 7), 'video/mp2t')
        return fulfillMock(params.requestId, 404, 'Not found', 'text/plain')
      }
      if (host === 'mock-direct') {
        return fulfillMock(params.requestId, viaRelay ? 502 : 503, viaRelay ? 'Bad gateway' : 'Service Unavailable', 'text/plain')
      }
      return send('Fetch.continueRequest', { requestId: params.requestId })
    }
    await send('Fetch.enable', {
      patterns: [
        { urlPattern: '*mock-hls-1.example.com*', requestStage: 'Request' },
        { urlPattern: '*mock-hls-2.example.com*', requestStage: 'Request' },
        { urlPattern: '*mock-direct.example.com*', requestStage: 'Request' }
      ]
    })
    const waitFor = async (expression, timeoutMs) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        try { if (await evaluate(expression)) return true } catch (error) { /* retry */ }
        await sleep(150)
      }
      return false
    }
    const mockM3u = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="smoke-hls" tvg-name="Smoke HLS",Smoke HLS',
      'https://mock-hls-1.example.com/live.m3u8',
      '#EXTINF:-1 tvg-id="smoke-hls" tvg-name="Smoke HLS",Smoke HLS',
      'https://mock-hls-2.example.com/live.m3u8',
      '#EXTINF:-1 tvg-id="smoke-direct" tvg-name="Smoke Direct",Smoke Direct',
      'https://mock-direct.example.com/live.mp4'
    ].join('\n')
    const e2e = { imported: false, hlsFailoverOk: false, directProxyRetryOk: false, contextMenuOk: false, mockRequests }
    try {
      e2e.imported = await evaluate(`window.__tvAtlas.importCustomM3uText(${JSON.stringify(mockM3u)}, 'smoke-mock')`)
      if (!e2e.imported) failures.push('mock M3U import failed')
      const startedHls = e2e.imported && await evaluate(`(() => {
        const st = window.__tvAtlas.state().customStations.find(s => s.tvgId === 'smoke-hls')
        if (!st) return false
        window.__tvAtlas.clearPlaybackTrace()
        window.__tvAtlas.startPlayback(st)
        return true
      })()`)
      e2e.hlsFailoverOk = Boolean(startedHls) && await waitFor(`(() => {
        const trace = window.__tvAtlas.playbackTrace() || []
        const src = window.__tvAtlas.playbackSource()
        return trace.some(e => e.type === 'failover' && e.from === 0 && e.to === 1) &&
          trace.some(e => e.type === 'error' && e.sourceIndex === 0 && e.regional === true) &&
          trace.some(e => e.type === 'start' && e.sourceIndex === 1 && e.failover === true) &&
          src.index === 1 && src.count === 2 && src.proxied === true
      })()`, 20000)
      if (!e2e.hlsFailoverOk) {
        const debug = await evaluate(`({ trace: window.__tvAtlas.playbackTrace(), source: window.__tvAtlas.playbackSource(), error: window.__tvAtlas.state().streamError })`)
        failures.push('mock HLS mirror failover E2E failed: ' + JSON.stringify(debug))
      } else {
        await sleep(500)
        if (!mockRequests.some(item => item.host === 'mock-hls-2')) failures.push('mock HLS failover never requested second mirror')
      }
      await evaluate(`window.__tvAtlas.stopPlayer()`)
      await sleep(150)

      const directRequestOffset = mockRequests.length
      const startedDirect = e2e.imported && await evaluate(`(() => {
        const st = window.__tvAtlas.state().customStations.find(s => s.tvgId === 'smoke-direct')
        if (!st) return false
        window.__tvAtlas.clearPlaybackTrace()
        window.__tvAtlas.startPlayback(st)
        return true
      })()`)
      e2e.directProxyRetryOk = Boolean(startedDirect) && await waitFor(`(() => {
        const trace = window.__tvAtlas.playbackTrace() || []
        const src = window.__tvAtlas.playbackSource()
        return trace.some(e => e.type === 'start' && e.sourceIndex === 0 && e.proxy === false) &&
          trace.some(e => e.type === 'error' && e.sourceIndex === 0 && e.action === 'proxy-retry') &&
          trace.some(e => e.type === 'proxy-retry' && e.sourceIndex === 0) &&
          trace.some(e => e.type === 'start' && e.sourceIndex === 0 && e.proxy === true) &&
          src.proxied === true && src.proxyRetried === true
      })()`, 12000)
      const directRequests = mockRequests.slice(directRequestOffset)
      if (!e2e.directProxyRetryOk) {
        const debug = await evaluate(`({ trace: window.__tvAtlas.playbackTrace(), source: window.__tvAtlas.playbackSource(), error: window.__tvAtlas.state().streamError })`)
        failures.push('mock direct -> /stream proxy retry E2E failed: ' + JSON.stringify(debug))
      } else if (!directRequests.some(item => item.host === 'mock-direct' && item.viaRelay === false) ||
                 !directRequests.some(item => item.host === 'mock-direct' && item.viaRelay === true)) {
        failures.push('mock direct proxy retry did not issue both direct and relay requests: ' + JSON.stringify(directRequests))
      }
      await evaluate(`window.__tvAtlas.stopPlayer()`)
      await sleep(150)

      e2e.contextMenuOk = await evaluate(`(() => {
        const row = document.querySelector('#listRows .station-row')
        const menu = document.getElementById('rowContextMenu')
        const button = document.getElementById('rowCopyUrlBtn')
        const speed = document.getElementById('rowSpeedTestBtn')
        if (!row || !menu || !button || !speed) return false
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 90 }))
        const opened = !menu.hidden && button.textContent.indexOf('脱敏') >= 0
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return opened && menu.hidden
      })()`)
      if (!e2e.contextMenuOk) failures.push('channel context menu E2E failed')
    } catch (error) {
      failures.push('mock E2E error: ' + String((error && error.message) || error))
    }
    if (exceptions.length && !failures.some(item => item.indexOf('renderer exceptions') === 0)) {
      failures.push('renderer exceptions: ' + exceptions.join(' | '))
    }
    const output = { ok: failures.length === 0, failures, snapshot, ttsE2e, ttsSwitchUi, e2e, exceptions }
    process.stdout.write(JSON.stringify(output, null, 2) + '\n')
    process.exitCode = failures.length ? 1 : 0
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, failures: [String(error && error.message || error)], exceptions }, null, 2) + '\n')
    process.exitCode = 1
  } finally {
    if (ttsLocalServer) { try { ttsLocalServer.close() } catch (error) { /* ignore */ } }
    if (ws) { try { ws.close() } catch (error) { /* ignore */ } }
    try { child.kill() } catch (error) { /* ignore */ }
    await sleep(300)
    try { fs.rmSync(profile, { recursive: true, force: true }) } catch (error) { /* ignore */ }
  }
}

run()