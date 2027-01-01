// TV Atlas — playback controller (1.13.0).
// Extracted from renderer/app.js: owns the html5 video element, hls.js
// instance, same-channel mirror failover, one-shot same-origin /stream proxy
// retry for failed direct public streams, YouTube embed playback, source health
// outcome recording and transport actions. No DOM lookups outside ctx.el.
(function (root, factory) {
  'use strict'
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.TVPlaybackController = api
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict'

  const MAX_TRACE = 80

  // Build a complete failover order: caller-preferred indexes first, then any
  // missing indexes in their original order. This lets the speed-test flow start
  // on the best line while still falling back to every other line exactly once.
  function normalizeSourceOrder(order, count, preferredIndex) {
    const total = Math.max(0, Math.floor(Number(count) || 0))
    if (!total) return []
    const result = []
    const seen = new Set()
    const append = value => {
      const index = Math.floor(Number(value))
      if (!Number.isInteger(index) || index < 0 || index >= total || seen.has(index)) return
      seen.add(index)
      result.push(index)
    }
    if (Array.isArray(order)) {
      for (const value of order) append(value)
    }
    append(preferredIndex)
    for (let index = 0; index < total; index += 1) append(index)
    return result
  }

  // Pure decision helper used by handleStreamError. Keeps the retry order
  // explicit and unit-testable:
  //   1. direct non-HLS public TV source fails  -> same source through /stream once
  //   2. any source fails                       -> next mirror line (respecting sourceOrder)
  //   3. last source fails                      -> final stream error
  function decidePlaybackFailure(input) {
    const s = input && typeof input === 'object' ? input : {}
    if (!s.canFailover) return { action: 'final' }
    if (!s.usesProxy && !s.proxyRetried && !s.radio && !s.isHls && s.publicUrl && s.canProxy) {
      return { action: 'proxy-retry' }
    }
    const index = Math.max(0, Math.floor(Number(s.sourceIndex) || 0))
    const count = Math.max(0, Math.floor(Number(s.sourceCount) || 0))
    if (Array.isArray(s.sourceOrder) && s.sourceOrder.length) {
      const order = normalizeSourceOrder(s.sourceOrder, count, index)
      const position = order.indexOf(index)
      if (position >= 0 && position + 1 < order.length) {
        return { action: 'failover', nextIndex: order[position + 1] }
      }
      return { action: 'final' }
    }
    if (index + 1 < count) return { action: 'failover', nextIndex: index + 1 }
    return { action: 'final' }
  }

  function youtubeId(station) {
    if (!station) return ''
    const match = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})/.exec(String(station.url || ''))
    return match ? match[1] : ''
  }

  function createPlaybackController(ctx) {
    const context = ctx && typeof ctx === 'object' ? ctx : {}
    const el = context.el
    const S = context.S
    const TA = context.TA || {}
    const SH = context.SH || {}
    const M = context.M || {}
    const stationSources = typeof context.stationSources === 'function'
      ? context.stationSources
      : station => (station && station.url ? [String(station.url)] : [])
    const isRadioMode = typeof context.isRadioMode === 'function' ? context.isRadioMode : () => false
    const describeMediaError = typeof context.describeMediaError === 'function'
      ? context.describeMediaError
      : () => '无法播放该频道'
    const isLikelyPublicStreamUrl = typeof context.isLikelyPublicStreamUrl === 'function'
      ? context.isLikelyPublicStreamUrl
      : () => false
    const call = (name, ...args) => (typeof context[name] === 'function' ? context[name](...args) : undefined)

    const video = el.videoPlayer
    video.preload = 'auto'
    let hls = null
    let internalMediaChange = false
    let playToken = 0
    let healthOutcomeToken = 0
    let currentSourceIndex = 0
    let currentSourceCount = 0
    let currentSourceOrder = []
    let currentSourceUrl = ''
    let currentSourceRegional = false
    let currentSourceUsesProxy = false
    let currentSourceProxyRetried = false
    let currentSourceIsHls = false
    let currentSourceIsRadio = false
    let connectTimer = null
    let youtubeLoadTimer = null
    let youtubeLoaded = false
    let youtubeFrameUnsub = null
    const trace = []

    function recordTrace(type, data) {
      const entry = Object.assign({ at: Date.now(), type }, data && typeof data === 'object' ? data : {})
      trace.push(entry)
      if (trace.length > MAX_TRACE) trace.splice(0, trace.length - MAX_TRACE)
    }

    function clearConnectTimers() {
      clearTimeout(connectTimer)
      connectTimer = null
      clearTimeout(youtubeLoadTimer)
      youtubeLoadTimer = null
    }

    function destroyMedia(preserveSubtitles) {
      clearConnectTimers()
      if (!preserveSubtitles && typeof context.shouldStopSubtitleCapture === 'function' && context.shouldStopSubtitleCapture()) {
        call('stopSubtitleCapture')
      }
      if (hls) {
        try { hls.destroy() } catch (error) { /* ignore */ }
        hls = null
      }
      internalMediaChange = true
      try { video.pause() } catch (error) { /* ignore */ }
      try { video.removeAttribute('src'); video.load() } catch (error) { /* ignore */ }
      internalMediaChange = false
      video.hidden = true
      if (el.radioStage) el.radioStage.hidden = true
      youtubeLoaded = false
      if (el.youtubeFrame) {
        el.youtubeFrame.onload = null
        if (youtubeFrameUnsub) {
          try { youtubeFrameUnsub() } catch (error) { /* ignore */ }
          youtubeFrameUnsub = null
        }
        el.youtubeFrame.hidden = true
        try { el.youtubeFrame.src = 'about:blank' } catch (error) { /* ignore */ }
      }
    }

    function recordStationHealthy(station, token) {
      if (!station || !station.uuid) return
      if (token !== undefined && token !== playToken) return
      const currentToken = token === undefined ? playToken : token
      if (healthOutcomeToken === currentToken) return
      healthOutcomeToken = currentToken
      const previous = S.sourceHealth && S.sourceHealth[station.uuid]
      if (!previous) return
      if (typeof SH.recordSuccess !== 'function') return
      S.sourceHealth = SH.recordSuccess(S.sourceHealth, station.uuid, Date.now())
      call('persistSourceHealthSoon')
      call('renderList', true)
      call('updateCustomSourceSummary')
    }

    function recordStationFailed(station, token, reason, flags) {
      if (!station || !station.uuid) return
      if (token !== undefined && token !== playToken) return
      const currentToken = token === undefined ? playToken : token
      if (healthOutcomeToken === currentToken) return
      healthOutcomeToken = currentToken
      if (typeof SH.recordFailure !== 'function') return
      S.sourceHealth = SH.recordFailure(S.sourceHealth, station.uuid, Date.now(), reason, flags || {}).health
      call('persistSourceHealthSoon')
      call('renderList', true)
      call('updateCustomSourceSummary')
    }

    function recordPlayed(station) {
      if (!station || !station.uuid || S.recordedStationUuid === station.uuid) return
      const maxRecent = Number(context.maxRecent) > 0 ? Number(context.maxRecent) : 30
      S.recordedStationUuid = station.uuid
      S.recent = [station, ...S.recent.filter(row => row.uuid !== station.uuid)].slice(0, maxRecent)
      call('persistActiveState', { recent: S.recent })
      if (S.mode === 'recent') {
        const preferred = S.selectedStation ? S.selectedStation.uuid : station.uuid
        let index = M.indexByUuid ? M.indexByUuid(S.recent, preferred) : -1
        if (index < 0 && S.recent.length > 0) index = 0
        call('setSelection', index, S.keyboardSelectionVisible)
        call('renderList')
      }
    }

    function startPlayback(station, options) {
      if (!station) return
      const opts = options && typeof options === 'object' ? options : {}
      const sources = stationSources(station)
      const sourceIndex = Math.max(0, Math.min(sources.length ? sources.length - 1 : 0, Math.floor(Number(opts.sourceIndex) || 0)))
      const failover = opts.failover === true
      const wantsProxy = opts.viaProxy === true
      const requestedOrder = Array.isArray(opts.sourceOrder)
        ? opts.sourceOrder
        : (failover && currentSourceOrder.length ? currentSourceOrder : null)
      currentSourceOrder = normalizeSourceOrder(requestedOrder, sources.length, sourceIndex)
      currentSourceIndex = sourceIndex
      currentSourceCount = sources.length
      if (!failover) currentSourceRegional = false
      currentSourceProxyRetried = wantsProxy
      currentSourceUsesProxy = false
      currentSourceIsHls = false
      currentSourceIsRadio = false
      const activeUrl = sources[sourceIndex] || String(station.url || '')
      currentSourceUrl = activeUrl
      const token = ++playToken
      clearConnectTimers()
      destroyMedia(true)
      S.playingStation = station
      S.playingStationUuid = station.uuid
      call('onPlaybackStart', station)
      S.playerRunning = true
      S.playerPaused = false
      S.playerStopped = false
      S.streamError = ''
      S.playerError = ''
      const ytId = youtubeId(station)
      S.playerType = station.kind === 'radio' ? 'stream' : (ytId ? 'youtube' : 'stream')

      const rows = call('displayStations') || []
      const index = M.indexByUuid ? M.indexByUuid(rows, station.uuid) : -1
      if (index >= 0 && index !== S.selectedIndex) call('setSelection', index, S.keyboardSelectionVisible)
      else { call('syncRowClasses'); call('updateGlobeSelected') }

      call('highlightStationCountry', station, true)
      call('selectGlobeStation', station)
      S.lastStation = station
      call('persistActiveState', { lastStation: station })

      el.videoPip.hidden = false
      call('applyPipPosition')
      if (el.pipMessage) el.pipMessage.hidden = true
      call('applyVolumeToMedia')

      if (S.playerType === 'youtube') {
        recordTrace('start', { sourceIndex, count: currentSourceCount, proxy: false, failover, media: 'youtube' })
        el.videoPlayer.hidden = true
        el.youtubeFrame.hidden = false
        youtubeLoaded = false
        el.youtubeFrame.title = M.cleanText ? M.cleanText(station.name) : String(station.name || 'YouTube live player')
        const onYouTubeReady = () => {
          if (token !== playToken || youtubeLoaded) return
          youtubeLoaded = true
          clearTimeout(youtubeLoadTimer)
          youtubeLoadTimer = null
          // The embed can commit after the fallback timeout on slow VPN routes;
          // clear that premature error once the player document is really there.
          if (S.streamError === 'Could not load this YouTube channel') {
            S.streamError = ''
            S.playerError = ''
            S.playerPaused = false
          }
          recordTrace('playing', { media: 'youtube' })
          call('updatePlayer')
          call('reportStatus')
          recordPlayed(station)
          recordStationHealthy(station, token)
        }
        el.youtubeFrame.onload = onYouTubeReady
        if (typeof TA.onYouTubeFrameReady === 'function') {
          youtubeFrameUnsub = TA.onYouTubeFrameReady(info => {
            if (token !== playToken) return
            const frameUrl = info && typeof info.url === 'string' ? info.url : ''
            if (frameUrl.indexOf(`/embed/${ytId}`) !== -1) onYouTubeReady()
          })
        }
        el.youtubeFrame.src = `https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`
        youtubeLoadTimer = setTimeout(() => {
          youtubeLoadTimer = null
          if (token !== playToken || youtubeLoaded) return
          handleStreamError(token, 'Could not load this YouTube channel')
        }, 15000)
        call('refreshYouTubeAuthUI')
        call('updatePlayer')
        call('renderList')
        call('reportStatus')
        return
      }

      el.youtubeFrame.hidden = true
      el.videoPlayer.hidden = false

      const url = activeUrl
      const radioStation = station.kind === 'radio' || isRadioMode()
      let pathname = ''
      try { pathname = new URL(url).pathname } catch (error) { pathname = '' }
      const isHlsSource = /\.m3u8$/i.test(pathname) || /m3u8/i.test(url)
      // Radio streams and HLS manifests go through the same-origin relay.
      // Direct TV streams stay direct first, then get one proxy retry in
      // handleStreamError when the direct attempt fails.
      const viaProxy = radioStation || isHlsSource || wantsProxy
      currentSourceIsRadio = radioStation
      currentSourceIsHls = isHlsSource
      currentSourceUsesProxy = viaProxy
      recordTrace('start', { sourceIndex, count: currentSourceCount, proxy: viaProxy, failover })
      const source = viaProxy && typeof TA.streamUrl === 'function' ? TA.streamUrl(url) : url

      // Start playback synchronously inside the user gesture so the browser
      // keeps the activation that allows unmuted autoplay once data arrives.
      attemptPlay(token)

      if (isHlsSource) {
        const HlsCtor = window.Hls
        if (HlsCtor && HlsCtor.isSupported && HlsCtor.isSupported()) {
          hls = new HlsCtor({
            enableWorker: true,
            lowLatencyMode: true,
            backBufferLength: 30,
            manifestLoadingTimeOut: 15000,
            levelLoadingTimeOut: 15000,
            fragLoadingTimeOut: 20000,
            manifestLoadingMaxRetry: 2,
            levelLoadingMaxRetry: 3,
            fragLoadingMaxRetry: 3
          })
          hls.on(HlsCtor.Events.ERROR, (event, data) => {
            if (!data || !data.fatal) return
            const status = Number(data.response && data.response.code) || 0
            const regional = status === 403 || status === 451
            const detail = data.details ? 'HLS 流加载失败：' + data.details : ''
            const prefix = regional ? `HTTP ${status}，可能受地区限制（Regional）· ` : ''
            handleStreamError(token, prefix + detail, { regional, httpStatus: status })
          })
          hls.loadSource(source)
          hls.attachMedia(video)
        } else if (typeof video.canPlayType === 'function' && video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = source
          try { video.load() } catch (error) { /* ignore */ }
        } else {
          handleStreamError(token)
          return
        }
      } else {
        video.src = source
        try { video.load() } catch (error) { /* ignore */ }
      }

      call('updatePlayer')
      call('renderList')
      call('reportStatus')
    }

    function attemptPlay(token) {
      clearTimeout(connectTimer)
      let promise = null
      try { promise = video.play() } catch (error) { handleStreamError(token); return }
      if (promise && typeof promise.catch === 'function') {
        promise.catch(error => {
          if (token !== playToken) return
          if (error && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return
          handleStreamError(token, video.error
            ? describeMediaError(video.error, Boolean(S.playingStation && (S.playingStation.kind === 'radio' || isRadioMode())))
            : '无法开始播放音频流')
        })
      }
      connectTimer = setTimeout(() => {
        connectTimer = null
        if (token !== playToken || S.playerStopped || S.playerPaused || S.streamError) return
        if (S.playerType === 'youtube') return
        if (video.readyState < 2) handleStreamError(token, '连接超时：流地址无响应或加载过慢')
      }, 25000)
    }

    function handleStreamError(token, message, meta) {
      if (token !== undefined && token !== playToken) return
      if (!S.playerRunning || S.playerStopped) return
      const info = meta && typeof meta === 'object' ? meta : {}
      if (info.regional) currentSourceRegional = true
      const decision = decidePlaybackFailure({
        canFailover: Boolean(S.playingStation && S.playerType !== 'youtube'),
        usesProxy: currentSourceUsesProxy,
        proxyRetried: currentSourceProxyRetried,
        radio: currentSourceIsRadio,
        isHls: currentSourceIsHls,
        publicUrl: isLikelyPublicStreamUrl(currentSourceUrl),
        canProxy: typeof TA.streamUrl === 'function',
        sourceIndex: currentSourceIndex,
        sourceCount: currentSourceCount,
        sourceOrder: currentSourceOrder
      })
      recordTrace('error', {
        sourceIndex: currentSourceIndex,
        count: currentSourceCount,
        proxy: currentSourceUsesProxy,
        regional: Boolean(info.regional),
        status: Number(info.httpStatus) || 0,
        action: decision.action
      })
      // Same-channel multi-line failover: try the next mirror before marking the
      // channel failed or entering cooldown. A failed direct non-HLS public
      // stream first gets a single same-origin relay retry for the same source.
      if (decision.action === 'proxy-retry') {
        recordTrace('proxy-retry', { sourceIndex: currentSourceIndex, count: currentSourceCount })
        clearConnectTimers()
        startPlayback(S.playingStation, {
          sourceIndex: currentSourceIndex,
          failover: true,
          viaProxy: true,
          sourceOrder: currentSourceOrder
        })
        return
      }
      if (decision.action === 'failover') {
        recordTrace('failover', { from: currentSourceIndex, to: decision.nextIndex, count: currentSourceCount })
        clearConnectTimers()
        startPlayback(S.playingStation, {
          sourceIndex: decision.nextIndex,
          failover: true,
          sourceOrder: currentSourceOrder
        })
        return
      }
      recordTrace('final-error', { sourceIndex: currentSourceIndex, count: currentSourceCount, regional: currentSourceRegional })
      clearConnectTimers()
      let finalMessage = message || (isRadioMode() ? 'Could not play this station' : 'Could not play this channel')
      if (currentSourceCount > 1) finalMessage = `所有 ${currentSourceCount} 条线路均失败：${finalMessage}`
      if (currentSourceRegional && !/地区|Regional/i.test(finalMessage)) {
        finalMessage = '受地区限制（Regional）：' + finalMessage
      }
      S.streamError = finalMessage
      S.playerPaused = true
      recordStationFailed(S.playingStation, playToken, S.streamError, { regional: currentSourceRegional })
      call('updatePlayer')
      call('reportStatus')
      if (currentSourceUrl && !currentSourceRegional && typeof TA.radioProbe === 'function') {
        diagnoseStationRegion(S.playingStation, playToken, currentSourceUrl)
      }
    }

    async function diagnoseStationRegion(station, token, url) {
      if (!station || !url || typeof TA.radioProbe !== 'function') return
      let result = null
      try { result = await TA.radioProbe(url) } catch (error) { result = null }
      if (!result || token !== playToken) return
      if (!S.playingStation || S.playingStation.uuid !== station.uuid) return
      if (!result.regionRestricted) return
      if (!S.streamError) return
      if (!/地区|Regional/i.test(S.streamError)) {
        currentSourceRegional = true
        S.streamError = `受地区限制（Regional · HTTP ${result.status}）：${S.streamError}`
      }
      if (typeof SH.markRegional === 'function') {
        S.sourceHealth = SH.markRegional(S.sourceHealth, station.uuid, Date.now(), `地区受限 HTTP ${result.status}`)
      }
      call('persistSourceHealthSoon')
      call('renderList', true)
      call('updateCustomSourceSummary')
      call('updatePlayer')
      call('reportStatus')
    }

    function maybeAutoPlay() {
      if (!S.playerRunning || S.playerStopped || S.playerPaused || S.streamError) return
      if (S.playerType === 'youtube') return
      if (video.paused && !video.ended) {
        const token = playToken
        const played = video.play()
        if (played && typeof played.catch === 'function') {
          played.catch(error => {
            if (token !== playToken) return
            if (error && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return
            handleStreamError(token, video.error
              ? describeMediaError(video.error, Boolean(S.playingStation && (S.playingStation.kind === 'radio' || isRadioMode())))
              : '无法开始播放音频流')
          })
        }
      }
    }

    video.addEventListener('playing', () => {
      clearTimeout(connectTimer)
      connectTimer = null
      if (!S.playerRunning || S.playerStopped) return
      S.streamError = ''
      S.playerPaused = false
      recordTrace('playing', { sourceIndex: currentSourceIndex, proxy: currentSourceUsesProxy })
      if (S.playingStation) recordPlayed(S.playingStation)
      recordStationHealthy(S.playingStation, playToken)
      call('updatePlayer')
      call('syncRowClasses')
      call('reportStatus')
    })

    video.addEventListener('pause', () => {
      if (internalMediaChange || S.playerStopped || !S.playerRunning) return
      if (S.streamError) return
      if (video.ended) return
      S.playerPaused = true
      call('updatePlayer')
      call('reportStatus')
    })

    video.addEventListener('error', () => {
      if (internalMediaChange || S.playerStopped || !S.playerRunning) return
      if (!video.currentSrc && !video.getAttribute('src')) return
      const radioStation = Boolean(S.playingStation && (S.playingStation.kind === 'radio' || isRadioMode()))
      handleStreamError(undefined, describeMediaError(video.error, radioStation))
    })

    video.addEventListener('ended', () => {
      if (internalMediaChange || S.playerStopped || !S.playerRunning) return
      handleStreamError()
    })

    video.addEventListener('loadedmetadata', () => maybeAutoPlay())
    video.addEventListener('canplay', () => maybeAutoPlay())

    function pausePlayback() {
      if (!S.playerRunning || S.playerStopped || S.playerPaused) return
      if (S.playerType === 'youtube') {
        clearConnectTimers()
        S.playerPaused = true
        youtubeLoaded = false
        try { el.youtubeFrame.src = 'about:blank' } catch (error) { /* ignore */ }
        call('updatePlayer')
        call('reportStatus')
        return
      }
      internalMediaChange = true
      try { video.pause() } catch (error) { /* ignore */ }
      internalMediaChange = false
      S.playerPaused = true
      call('updatePlayer')
      call('reportStatus')
    }

    function resumePaused() {
      if (!S.playerRunning || S.playerStopped) return
      if (S.playerType === 'youtube') {
        startPlayback(S.playingStation)
        return
      }
      if (!video.currentSrc && !video.getAttribute('src')) { startPlayback(S.playingStation); return }
      const token = ++playToken
      S.playerPaused = false
      call('updatePlayer')
      call('reportStatus')
      attemptPlay(token)
    }

    function stopPlayer() {
      S.randomPending = false
      S.randomEpoch += 1
      clearConnectTimers()
      playToken += 1
      call('onStopPlayback')
      if (!S.playerRunning) return
      destroyMedia()
      S.playerStopped = true
      S.playerPaused = false
      S.streamError = ''
      S.playerError = ''
      el.videoPip.hidden = true
      call('setPipExpanded', false)
      call('updatePlayer')
      call('syncRowClasses')
      call('reportStatus')
    }

    function resumeStopped() {
      if (!S.playingStation) {
        if (S.lastStation) call('playStation', S.lastStation, 'results', [S.lastStation])
        return
      }
      startPlayback(S.playingStation)
    }

    function retryCurrent() {
      if (!S.playingStation) return
      startPlayback(S.playingStation)
    }

    function toggleOrRetry() {
      if (!S.playerRunning) { call('playSelected'); return }
      if (S.streamError) { retryCurrent(); return }
      if (S.playerStopped) { resumeStopped(); return }
      if (S.playerPaused) { resumePaused(); return }
      pausePlayback()
    }

    function stepPlaylist(delta) {
      if (!S.playerRunning || S.playlist.length === 0) return
      const nextIndex = SH.pickNextPlayable(S.playlist, S.playlistIndex, delta, S.sourceHealth, Date.now())
      if (nextIndex < 0) return
      S.playlistIndex = nextIndex
      startPlayback(S.playlist[S.playlistIndex])
    }

    function getSourceState() {
      return {
        index: currentSourceIndex,
        count: currentSourceCount,
        regional: currentSourceRegional,
        proxied: currentSourceUsesProxy,
        proxyRetried: currentSourceProxyRetried,
        isHls: currentSourceIsHls,
        isRadio: currentSourceIsRadio
      }
    }

    function getTrace() {
      return trace.map(entry => Object.assign({}, entry))
    }

    function clearTrace() {
      trace.length = 0
    }

    return {
      startPlayback,
      destroyMedia,
      pausePlayback,
      resumePaused,
      stopPlayer,
      resumeStopped,
      retryCurrent,
      toggleOrRetry,
      stepPlaylist,
      getSourceState,
      getTrace,
      clearTrace,
      youtubeId
    }
  }

  return { createPlaybackController, decidePlaybackFailure, normalizeSourceOrder, youtubeId }
})
