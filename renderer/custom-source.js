// TV Atlas — custom M3U / XMLTV EPG / stream probe controller (1.12.0).
// Extracted from renderer/app.js to keep the main renderer entry smaller and
// make the custom-source workflow independently testable.
(function (root, factory) {
  'use strict'
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.TVCustomSource = api
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict'

  function createCustomSourceController(ctx) {
    const context = ctx && typeof ctx === 'object' ? ctx : {}
    const { el, S, TA, LT, SH, US, isRadioMode, stationSources } = context
    const updateTabs = typeof context.updateTabs === 'function' ? context.updateTabs : () => {}
    const renderList = typeof context.renderList === 'function' ? context.renderList : () => {}
    const refreshGlobeStations = typeof context.refreshGlobeStations === 'function' ? context.refreshGlobeStations : () => {}
    const updateListOverlay = typeof context.updateListOverlay === 'function' ? context.updateListOverlay : () => {}
    let epgRefreshInFlight = false

    function setCustomStatus(node, text, error) {
      if (!node) return
      node.textContent = text
      node.classList.toggle('error', Boolean(error))
    }

    function updateCustomSourceSummary() {
      if (el.customM3uStatus && !el.customM3uStatus.dataset.busy) {
        const count = S.customStations.length
        setCustomStatus(el.customM3uStatus, count
          ? '已保存 ' + count + ' 个自定义频道'
          : '尚未导入自定义 M3U', false)
      }
      if (el.customEpgStatus && !el.customEpgStatus.dataset.busy) {
        const stamp = S.epgLoadedAt ? new Date(S.epgLoadedAt).toLocaleString() : ''
        const attempt = S.epgLastAttemptAt ? new Date(S.epgLastAttemptAt).toLocaleString() : ''
        const safeEpgUrl = US.redactUrl(S.epgUrl)
        const safeEpgError = US.redactText(S.epgError || '')
        if (S.epgState === 'loading') {
          setCustomStatus(el.customEpgStatus, '正在刷新 XMLTV EPG 节目单…' + (safeEpgUrl ? ' · ' + safeEpgUrl : ''), false)
        } else if (S.epgState === 'error') {
          setCustomStatus(el.customEpgStatus, 'EPG 加载失败：' + (safeEpgError || '网络错误') +
            (attempt ? ' · 尝试于 ' + attempt : '') +
            (stamp ? ' · 上次成功 ' + stamp : '') +
            (safeEpgUrl ? ' · ' + safeEpgUrl : ''), true)
        } else if (S.epgState === 'empty') {
          setCustomStatus(el.customEpgStatus, 'EPG 已下载但当前时间窗内没有可用节目' +
            (attempt ? ' · 尝试于 ' + attempt : '') + (safeEpgUrl ? ' · ' + safeEpgUrl : ''), true)
        } else if (S.epg && S.epg.programmes && S.epg.programmes.length) {
          const channelCount = S.epgChannels || (S.epg.channels ? S.epg.channels.length : 0)
          setCustomStatus(el.customEpgStatus, '已加载 ' + (channelCount ? channelCount + ' 个频道 / ' : '') + S.epg.programmes.length + ' 条节目' +
            (stamp ? ' · 更新于 ' + stamp : '') + (safeEpgUrl ? ' · ' + safeEpgUrl : ''), false)
        } else if (S.epgUrl) {
          setCustomStatus(el.customEpgStatus, '已保存 EPG 地址，尚未加载节目' + (stamp ? ' · ' + stamp : '') + ' · ' + safeEpgUrl, false)
        } else {
          setCustomStatus(el.customEpgStatus, '尚未加载 EPG', false)
        }
      }
      if (el.customHealthStatus) {
        const now = Date.now()
        const total = Object.keys(S.sourceHealth || {}).length
        const cooling = SH.countCooling(S.sourceHealth, null, now)
        const regional = SH.countRegional(S.sourceHealth)
        const regionalNote = regional > 0 ? '，' + regional + ' 个地区受限' : ''
        setCustomStatus(el.customHealthStatus, cooling > 0
          ? '源健康度：' + cooling + ' 个源冷却中' + regionalNote + '（共记录 ' + total + ' 条）· 失败的源会按 30 分钟 → 24 小时 → 7 天阶梯冷却'
          : '源健康度：正常' + (total ? '（共记录 ' + total + ' 条，暂无冷却' + regionalNote + '）' : '（暂无失败记录）'), regional > 0)
      }
    }

    async function collectDiagnostics() {
      let version = ''
      try { version = await TA.appVersion() } catch (error) { version = '' }
      const health = S.sourceHealth || {}
      return {
        generatedAt: new Date().toISOString(),
        version,
        platform: (TA && TA.platform) || '',
        epg: {
          state: S.epgState || 'idle',
          url: US.redactUrl(S.epgUrl || ''),
          error: US.redactText(S.epgError || ''),
          channels: S.epgChannels || 0,
          programmes: S.epg && Array.isArray(S.epg.programmes) ? S.epg.programmes.length : 0,
          loadedAt: S.epgLoadedAt || 0,
          lastAttemptAt: S.epgLastAttemptAt || 0
        },
        customStations: {
          count: S.customStations.length,
          sample: S.customStations.slice(0, 5).map(station => ({
            name: station.name || '',
            kind: station.kind || 'tv',
            url: US.redactUrl(station.url || ''),
            favicon: US.redactUrl(station.favicon || ''),
            mirrorCount: Math.max(0, stationSources(station).length - 1)
          }))
        },
        sourceHealth: {
          total: Object.keys(health).length,
          cooling: SH.countCooling(health, null, Date.now()),
          regional: SH.countRegional(health)
        }
      }
    }

    async function copyCustomDiagnostics() {
      try {
        const diagnostics = await collectDiagnostics()
        await TA.clipboardWrite(JSON.stringify(diagnostics, null, 2))
        setCustomStatus(el.customDiagStatus, '已复制脱敏诊断信息（URL 凭据与查询参数已隐藏）', false)
        return diagnostics
      } catch (error) {
        setCustomStatus(el.customDiagStatus, '复制诊断信息失败：' + US.redactText(String((error && error.message) || error)), true)
        return null
      }
    }

    function openCustomSourceModal() {
      if (!el.customSourceModal) return
      el.customSourceModal.hidden = false
      if (el.customM3uUrl) el.customM3uUrl.value = ''
      if (el.customEpgUrl) el.customEpgUrl.value = S.epgUrl || ''
      const current = S.playingStation || S.selectedStation
      if (el.customProbeUrl) el.customProbeUrl.value = current && current.url ? current.url : ''
      updateCustomSourceSummary()
    }

    function closeCustomSourceModal() {
      if (el.customSourceModal) el.customSourceModal.hidden = true
    }

    function mergeCustomIntoWorld(stations) {
      const customIds = new Set(stations.map(station => station.uuid))
      const base = S.worldStations.filter(station => station && !customIds.has(station.uuid) && station.custom !== true && !String(station.uuid).startsWith('m3u-'))
      S.worldStations = stations.concat(base)
      if (S.mode !== 'favorites' && S.mode !== 'recent') {
        S.mode = 'world'
        S.results = S.worldStations
        el.stationList.scrollTop = 0
        updateTabs()
        renderList()
        refreshGlobeStations()
        updateListOverlay()
        updateEpgLine()
      }
    }

    async function saveCustomStations(nextList, statusText) {
      S.customStations = Array.isArray(nextList) ? nextList.slice(0, LT.MAX_STATIONS) : []
      mergeCustomIntoWorld(S.customStations.filter(station => (station.kind || 'tv') === (isRadioMode() ? 'radio' : 'tv')))
      if (statusText) setCustomStatus(el.customM3uStatus, statusText, false)
      updateCustomSourceSummary()
      try { await TA.stateSet({ customStations: S.customStations }) } catch (error) { /* ignore */ }
    }

    async function importCustomM3uText(text, sourceLabel) {
      const stations = LT.parseM3u(text, { kind: isRadioMode() ? 'radio' : 'tv' })
      if (!stations.length) {
        setCustomStatus(el.customM3uStatus, '未解析到有效频道：请确认是标准 M3U（#EXTINF + http/https 地址）', true)
        return false
      }
      const kind = isRadioMode() ? 'radio' : 'tv'
      const others = S.customStations.filter(station => (station.kind || 'tv') !== kind)
      const nextList = stations.concat(others).slice(0, LT.MAX_STATIONS)
      await saveCustomStations(nextList)
      const safeLabel = sourceLabel ? US.redactText(String(sourceLabel)) : ''
      setCustomStatus(el.customM3uStatus, '已导入 ' + stations.length + ' 个' + (kind === 'radio' ? '电台' : '电视频道') + (safeLabel ? ' · ' + safeLabel : ''), false)
      return true
    }

    async function loadM3uFromUrl() {
      const url = el.customM3uUrl ? el.customM3uUrl.value.trim() : ''
      if (!/^https?:\/\//i.test(url)) {
        setCustomStatus(el.customM3uStatus, '请输入 http/https 开头的 M3U 地址', true)
        return
      }
      el.customM3uStatus.dataset.busy = '1'
      setCustomStatus(el.customM3uStatus, '正在拉取 M3U…', false)
      try {
        const result = await TA.epgFetch(url)
        if (!result || !result.ok) {
          setCustomStatus(el.customM3uStatus, '拉取失败：' + US.redactText((result && result.error) || '网络错误'), true)
          return
        }
        if (el.customM3uText) el.customM3uText.value = result.text
        await importCustomM3uText(result.text, US.redactUrl(result.finalUrl || url))
      } catch (error) {
        setCustomStatus(el.customM3uStatus, '拉取失败：' + US.redactText(String((error && error.message) || error)), true)
      } finally {
        delete el.customM3uStatus.dataset.busy
        updateCustomSourceSummary()
      }
    }

    async function clearCustomStations() {
      if (!S.customStations.length) {
        setCustomStatus(el.customM3uStatus, '当前没有已保存的自定义频道', false)
        return
      }
      const names = S.customStations.slice(0, 8).map(station => station.name).join('、')
      if (typeof window !== 'undefined' && typeof window.confirm === 'function' &&
          !window.confirm('确认清除 ' + S.customStations.length + ' 个自定义频道？\n' + names + (S.customStations.length > 8 ? ' 等' : '') + '\n（仅移除应用内自定义列表，不影响收藏与历史）')) return
      await saveCustomStations([], '已清除自定义频道')
      updateCustomSourceSummary()
    }

    async function refreshEpgFromCache() {
      try {
        const cached = await TA.cacheRead('epg')
        if (cached && Array.isArray(cached.data) && cached.data.length) {
          S.epg = LT.rebuildEpgState(cached.data)
          S.epgLoadedAt = Number(cached.mtimeMs) || Date.now()
          S.epgState = 'ok'
          S.epgError = ''
        }
      } catch (error) { /* ignore */ }
      updateEpgLine()
      updateCustomSourceSummary()
    }

    async function loadEpgFromUrl(url, options) {
      const opts = options || {}
      const target = String(url || '').trim()
      if (!/^https?:\/\//i.test(target)) {
        if (!opts.silent) setCustomStatus(el.customEpgStatus, '请输入 http/https 开头的 XMLTV 地址', true)
        return false
      }
      if (epgRefreshInFlight) {
        if (!opts.silent) setCustomStatus(el.customEpgStatus, 'EPG 正在刷新中，请稍候…', false)
        return false
      }
      epgRefreshInFlight = true
      S.epgState = 'loading'
      S.epgError = ''
      S.epgLastAttemptAt = Date.now()
      if (el.customEpgStatus) el.customEpgStatus.dataset.busy = '1'
      if (!opts.silent) setCustomStatus(el.customEpgStatus, '正在拉取 XMLTV 节目单…', false)
      else updateCustomSourceSummary()
      try {
        const result = await TA.epgFetch(target)
        if (!result || !result.ok) {
          const reason = US.redactText((result && result.error) || '网络错误')
          S.epgState = 'error'
          S.epgError = String(reason)
          if (!opts.silent) setCustomStatus(el.customEpgStatus, 'EPG 加载失败：' + reason, true)
          return false
        }
        const parsed = LT.parseXmltv(result.text)
        if (parsed.rejected) {
          S.epgState = 'error'
          S.epgError = 'XMLTV 包含不安全的 DOCTYPE / ENTITY 声明，已拒绝解析'
          if (!opts.silent) setCustomStatus(el.customEpgStatus, 'EPG 加载失败：' + S.epgError, true)
          return false
        }
        if (!parsed.programmes.length) {
          S.epgState = 'empty'
          S.epgError = '当前时间窗内没有可用节目单'
          if (!opts.silent) setCustomStatus(el.customEpgStatus, 'EPG 已下载，但当前时间窗内没有可用节目单', true)
          return false
        }
        S.epg = parsed
        S.epgLoadedAt = Date.now()
        S.epgUrl = target
        S.epgState = 'ok'
        S.epgError = ''
        S.epgChannels = parsed.channels.length
        try { await TA.cacheWrite('epg', parsed.programmes) } catch (error) { /* ignore */ }
        try { await TA.stateSet({ epgUrl: target }) } catch (error) { /* ignore */ }
        setCustomStatus(el.customEpgStatus, '已加载 EPG：' + parsed.channels.length + ' 个频道 / ' + parsed.programmes.length + ' 条节目 · ' + US.redactUrl(result.finalUrl || target), false)
        updateEpgLine()
        return true
      } catch (error) {
        const reason = US.redactText(String((error && error.message) || error))
        S.epgState = 'error'
        S.epgError = reason
        if (!opts.silent) setCustomStatus(el.customEpgStatus, 'EPG 加载失败：' + reason, true)
        return false
      } finally {
        epgRefreshInFlight = false
        if (el.customEpgStatus) delete el.customEpgStatus.dataset.busy
        updateCustomSourceSummary()
      }
    }

    function maybeAutoRefreshEpg() {
      if (!S.epgUrl || epgRefreshInFlight || S.epgState === 'loading') return
      const age = Date.now() - (Number(S.epgLoadedAt) || 0)
      if (age >= 60 * 60 * 1000) loadEpgFromUrl(S.epgUrl, { silent: true })
    }

    async function refreshSavedEpg() {
      const target = String((el.customEpgUrl && el.customEpgUrl.value.trim()) || S.epgUrl || '').trim()
      if (!/^https?:\/\//i.test(target)) {
        setCustomStatus(el.customEpgStatus, '请先填写并加载一个 XMLTV EPG 地址', true)
        return
      }
      const ok = await loadEpgFromUrl(target, { silent: false })
      if (ok && el.customEpgUrl) el.customEpgUrl.value = target
    }

    function resolveStationEpgId(station) {
      if (!station) return ''
      if (station.tvgId) return station.tvgId
      const names = (S.epg && S.epg.channelNames) || {}
      const wanted = String(station.name || '').trim().toLowerCase()
      if (!wanted) return ''
      if (station.uuid && names[station.uuid]) return station.uuid
      for (const id of Object.keys(names)) {
        if (String(names[id] || '').trim().toLowerCase() === wanted) return id
      }
      return ''
    }

    function updateEpgLine() {
      if (!el.epgLine) return
      const station = S.playingStation || S.selectedStation
      const epg = S.epg
      if (!station || !epg || !epg.programmes || !epg.programmes.length) {
        el.epgLine.hidden = true
        el.epgLine.textContent = ''
        return
      }
      const channelId = resolveStationEpgId(station)
      if (!channelId) {
        el.epgLine.hidden = true
        el.epgLine.textContent = ''
        return
      }
      const { current, next } = LT.lookupCurrentNext(epg, channelId, Date.now())
      if (!current && !next) {
        el.epgLine.hidden = true
        el.epgLine.textContent = ''
        return
      }
      const parts = []
      if (current) parts.push('当前 ' + LT.formatProgrammeTime(current.startMs) + '–' + LT.formatProgrammeTime(current.endMs) + ' ' + current.title)
      if (next) parts.push('下一 ' + LT.formatProgrammeTime(next.startMs) + ' ' + next.title)
      el.epgLine.hidden = false
      el.epgLine.textContent = 'EPG · ' + parts.join(' · ')
      el.epgLine.title = [current && current.desc, next && next.desc].filter(Boolean).join('\n')
    }

    async function probeCustomUrl(url) {
      const target = String(url || '').trim()
      if (!/^https?:\/\//i.test(target)) {
        setCustomStatus(el.customProbeResult, '请输入 http/https 开头的流地址', true)
        return
      }
      if (el.customProbeBtn) el.customProbeBtn.disabled = true
      setCustomStatus(el.customProbeResult, '正在拨测（最多 8 秒）…', false)
      try {
        const result = await TA.radioProbe(target)
        if (result && result.ok) {
          const meta = [
            'HTTP ' + result.status,
            result.contentType || '',
            '耗时 ' + result.elapsedMs + 'ms',
            result.redirects ? '重定向 ' + result.redirects + ' 次' : '',
            result.icyName ? '台名 ' + result.icyName : ''
          ].filter(Boolean).join(' · ')
          setCustomStatus(el.customProbeResult, '可访问：' + US.redactText(meta) + (result.finalUrl && result.finalUrl !== target ? ' · 最终地址 ' + US.redactUrl(result.finalUrl) : ''), false)
        } else {
          const region = result && result.regionRestricted ? '可能受地区限制（Regional · HTTP ' + result.status + '）：' : ''
          setCustomStatus(el.customProbeResult, '不可访问：' + US.redactText(region + ((result && result.error) || '未知错误')), true)
        }
      } catch (error) {
        setCustomStatus(el.customProbeResult, '拨测失败：' + US.redactText(String((error && error.message) || error)), true)
      } finally {
        if (el.customProbeBtn) el.customProbeBtn.disabled = false
      }
    }

    return {
      setCustomStatus,
      updateCustomSourceSummary,
      collectDiagnostics,
      copyCustomDiagnostics,
      openCustomSourceModal,
      closeCustomSourceModal,
      importCustomM3uText,
      loadM3uFromUrl,
      clearCustomStations,
      refreshEpgFromCache,
      loadEpgFromUrl,
      maybeAutoRefreshEpg,
      refreshSavedEpg,
      resolveStationEpgId,
      updateEpgLine,
      probeCustomUrl
    }
  }

  return { createCustomSourceController }
})