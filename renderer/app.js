// TV Atlas — Windows/web port (renderer).
// Behaviour mirrors the upstream Omarchy panel (TvAtlas.qml, MIT) with
// browser playback (hls.js over the same-origin relay, plus YouTube embeds)
// replacing the mpv picture-in-picture window.
(function () {
  'use strict'

  const M = window.TVModel
  const I = window.TVIcons
  const TA = window.tvAtlas
  const U = window.TVUtils
  const LT = window.TVLibraryTools
  const SH = window.TVSourceHealth
  const US = window.TVUrlSafety
  const {
    THEME_PRESETS, THEME_VARS, artworkSrc, stationSources, escapeHtml,
    parseHexColor, toHexColor, mixHexColor, shadeHexColor, hexToRgba, colorLuminance,
    sanitizeAppearance, subtitleLanguageBadge, formatSubtitleSeconds, formatUiBytes
  } = U

  const $ = id => document.getElementById(id)
  const ROW_HEIGHT = 64
  const WORLD_LIMIT = 5000
  const MAX_RECENT = 30
  const CHANNEL_ID = /^[A-Za-z0-9_-]{8,64}$/

  const el = {
    body: document.body,
    header: $('header'), searchInput: $('searchInput'), randomBtn: $('randomBtn'),
    sourceSwitch: $('sourceSwitch'),
    updateBtn: $('updateBtn'), helpBtn: $('helpBtn'), closeBtn: $('closeBtn'),
    themeBtn: $('themeBtn'), themeModal: $('themeModal'), themeModalCloseBtn: $('themeModalCloseBtn'),
    customSourceBtn: $('customSourceBtn'), customSourceModal: $('customSourceModal'),
    customSourceCloseBtn: $('customSourceCloseBtn'), customSourceDoneBtn: $('customSourceDoneBtn'),
    customM3uUrl: $('customM3uUrl'), customM3uUrlLoadBtn: $('customM3uUrlLoadBtn'),
    customM3uText: $('customM3uText'), customM3uImportBtn: $('customM3uImportBtn'),
    customM3uClearBtn: $('customM3uClearBtn'), customM3uStatus: $('customM3uStatus'),
    customEpgUrl: $('customEpgUrl'), customEpgLoadBtn: $('customEpgLoadBtn'), customEpgRefreshBtn: $('customEpgRefreshBtn'), customEpgStatus: $('customEpgStatus'),
    customHealthStatus: $('customHealthStatus'), customHealthResetBtn: $('customHealthResetBtn'),
    customCopyDiagBtn: $('customCopyDiagBtn'), customDiagStatus: $('customDiagStatus'),
    customProbeUrl: $('customProbeUrl'), customProbeCurrentBtn: $('customProbeCurrentBtn'),
    customProbeBtn: $('customProbeBtn'), customProbeResult: $('customProbeResult'),
    epgLine: $('epgLine'),
    themeDoneBtn: $('themeDoneBtn'), themeResetBtn: $('themeResetBtn'),
    themePresets: $('themePresets'), themeAccentInput: $('themeAccentInput'),
    themeBackgroundInput: $('themeBackgroundInput'), themeAccentValue: $('themeAccentValue'),
    themeBackgroundValue: $('themeBackgroundValue'), themeAccentReset: $('themeAccentReset'),
    themeBackgroundReset: $('themeBackgroundReset'), themeUiScale: $('themeUiScale'),
    updateModal: $('updateModal'), updateModalCloseBtn: $('updateModalCloseBtn'),
    updateCurrentVersion: $('updateCurrentVersion'), updatePlatformBadge: $('updatePlatformBadge'),
    updateStatusText: $('updateStatusText'), updateProgress: $('updateProgress'),
    updateProgressFill: $('updateProgressFill'), updateNotesField: $('updateNotesField'),
    updateNotes: $('updateNotes'), updateResult: $('updateResult'),
    updateCheckBtn: $('updateCheckBtn'), updateInstallBtn: $('updateInstallBtn'),
    updateShowFileBtn: $('updateShowFileBtn'), updateReleaseBtn: $('updateReleaseBtn'),
    updateCloseBtn: $('updateCloseBtn'),
    bodyPane: $('body'), mapPane: $('mapPane'), globeWrap: $('globeWrap'),
    globeCanvas: $('globeCanvas'), globeTooltip: $('globeTooltip'),
    tooltipName: $('tooltipName'), tooltipDetail: $('tooltipDetail'),
    zoomInBtn: $('zoomInBtn'), zoomOutBtn: $('zoomOutBtn'),
    mapHint: $('mapHint'), signalCount: $('signalCount'),
    videoPip: $('videoPip'), pipBar: $('pipBar'), pipTitle: $('pipTitle'),
    pipCcBtn: $('pipCcBtn'), pipTranslateBtn: $('pipTranslateBtn'), pipTtsBtn: $('pipTtsBtn'), pipSubSettingsBtn: $('pipSubSettingsBtn'),
    pipSignInBtn: $('pipSignInBtn'), pipOpenBtn: $('pipOpenBtn'),
    pipExpandBtn: $('pipExpandBtn'), pipCloseBtn: $('pipCloseBtn'),
    pipStage: $('pipStage'), pipMessage: $('pipMessage'),
    radioStage: $('radioStage'), radioStageGlow: $('radioStageGlow'),
    pipCountryInfo: $('pipCountryInfo'), pipCountryZh: $('pipCountryZh'), pipCountryEn: $('pipCountryEn'),
    radioArtImg: $('radioArtImg'), radioArtFallback: $('radioArtFallback'),
    radioStageName: $('radioStageName'), radioStageMeta: $('radioStageMeta'), radioStageTip: $('radioStageTip'),
    subtitleOverlay: $('subtitleOverlay'), subtitleChip: $('subtitleChip'), subtitleLang: $('subtitleLang'),
    subtitleLines: $('subtitleLines'), subtitleEngine: $('subtitleEngine'),
    subtitleCrossPlatformFields: $('subtitleCrossPlatformFields'),
    subtitleCrossPlatformCapture: $('subtitleCrossPlatformCapture'),
    subtitleExternalAsrFields: $('subtitleExternalAsrFields'),
    subtitleExternalAsrUrl: $('subtitleExternalAsrUrl'),
    subtitleExternalAsrModel: $('subtitleExternalAsrModel'),
    subtitleExternalAsrApiKey: $('subtitleExternalAsrApiKey'),
    subtitleModal: $('subtitleModal'), subtitleModalCloseBtn: $('subtitleModalCloseBtn'),
    subtitleBaseUrl: $('subtitleBaseUrl'), subtitleModel: $('subtitleModel'),
    subtitleApiKey: $('subtitleApiKey'), subtitleLanguage: $('subtitleLanguage'),
    subtitleTargetLanguage: $('subtitleTargetLanguage'),
    subtitleTtsBlock: $('subtitleTtsBlock'), subtitleTtsEnabled: $('subtitleTtsEnabled'),
    subtitleTtsGateHint: $('subtitleTtsGateHint'), subtitleTtsProvider: $('subtitleTtsProvider'),
    subtitleTtsFields: $('subtitleTtsFields'), subtitleTtsVoice: $('subtitleTtsVoice'),
    subtitleTtsRate: $('subtitleTtsRate'), subtitleTtsRateValue: $('subtitleTtsRateValue'),
    subtitleTtsVolume: $('subtitleTtsVolume'), subtitleTtsVolumeValue: $('subtitleTtsVolumeValue'),
    subtitleOriginalVolume: $('subtitleOriginalVolume'), subtitleOriginalVolumeValue: $('subtitleOriginalVolumeValue'),
    subtitleOriginalZeroBtn: $('subtitleOriginalZeroBtn'),
    subtitleTtsTestBtn: $('subtitleTtsTestBtn'), subtitleTtsTestResult: $('subtitleTtsTestResult'),
    subtitleTtsCacheState: $('subtitleTtsCacheState'), subtitleTtsClearCacheBtn: $('subtitleTtsClearCacheBtn'),
    subtitleHistoryEditBtn: $('subtitleHistoryEditBtn'),
    historyModal: $('historyModal'), historyModalCloseBtn: $('historyModalCloseBtn'),
    historyEditorList: $('historyEditorList'), historyEditorCount: $('historyEditorCount'),
    historyEditorClearBtn: $('historyEditorClearBtn'), historyEditorDoneBtn: $('historyEditorDoneBtn'),
    subtitleShowOriginal: $('subtitleShowOriginal'), subtitleEngineState: $('subtitleEngineState'),
    subtitleDisplayMode: $('subtitleDisplayMode'),
    subtitleOverlayOptions: $('subtitleOverlayOptions'),
    subtitleOverlayFontSize: $('subtitleOverlayFontSize'),
    subtitleOverlayFontSizeValue: $('subtitleOverlayFontSizeValue'),
    subtitleOverlayOpacity: $('subtitleOverlayOpacity'),
    subtitleOverlayOpacityValue: $('subtitleOverlayOpacityValue'),
    subtitleInlineFontSize: $('subtitleInlineFontSize'),
    subtitleInlineFontSizeValue: $('subtitleInlineFontSizeValue'),
    subtitleBackgroundOpacity: $('subtitleBackgroundOpacity'),
    subtitleBackgroundOpacityValue: $('subtitleBackgroundOpacityValue'),
    subtitleOutline: $('subtitleOutline'),
    subtitleOutlineValue: $('subtitleOutlineValue'),
    subtitleMaxLines: $('subtitleMaxLines'),
    subtitleStylePreview: $('subtitleStylePreview'),
    subtitleStylePreviewMeta: $('subtitleStylePreviewMeta'),
    subtitleStyleResetBtn: $('subtitleStyleResetBtn'),
    subtitlePreviewOriginal: $('subtitlePreviewOriginal'),
    subtitlePreviewTranslation: $('subtitlePreviewTranslation'),
    subtitleLatencyState: $('subtitleLatencyState'),
    subtitleExportFormat: $('subtitleExportFormat'), subtitleExportBtn: $('subtitleExportBtn'),
    subtitlePreviewMode: $('subtitlePreviewMode'),
    subtitleDictionaryEnabled: $('subtitleDictionaryEnabled'),
    subtitleCacheBackend: $('subtitleCacheBackend'), subtitleRedisUrl: $('subtitleRedisUrl'),
    subtitleCacheState: $('subtitleCacheState'), subtitleCacheClearBtn: $('subtitleCacheClearBtn'),
    subtitleTestResult: $('subtitleTestResult'), subtitleTestBtn: $('subtitleTestBtn'),
    subtitleAsrTestResult: $('subtitleAsrTestResult'), subtitleTestAsrBtn: $('subtitleTestAsrBtn'),
    subtitleCopyAsrDiagBtn: $('subtitleCopyAsrDiagBtn'), subtitleAsrDiagStatus: $('subtitleAsrDiagStatus'),
    subtitleCancelBtn: $('subtitleCancelBtn'), subtitleSaveBtn: $('subtitleSaveBtn'),
    videoPlayer: $('videoPlayer'), youtubeFrame: $('youtubeFrame'),
    sidebar: $('sidebar'), tabs: $('tabs'), tabMarker: $('tabMarker'),
    stationList: $('stationList'), listContent: $('listContent'), listRows: $('listRows'),
    listEmpty: $('listEmpty'), listLoading: $('listLoading'),
    playerPanel: $('playerPanel'), stationLogo: $('stationLogo'), stationLogoImg: $('stationLogoImg'),
    nowPlaying: $('nowPlaying'), trackLine: $('trackLine'), playerStatus: $('playerStatus'),
    playingFavBtn: $('playingFavBtn'),
    prevBtn: $('prevBtn'), playBtn: $('playBtn'), nextBtn: $('nextBtn'), stopBtn: $('stopBtn'),
    muteBtn: $('muteBtn'), volumeZeroBtn: $('volumeZeroBtn'), volumeWrap: $('volumeWrap'), volumePct: $('volumePct'),
    volumeSlider: $('volumeSlider'), volumeFill: $('volumeFill'), volumeKnob: $('volumeKnob'),
    helpPane: $('helpPane'), helpGrid: $('helpGrid')
  }

  const S = {
    contentMode: 'tv',
    appearance: { preset: '', accent: '', background: '', uiScale: 1 },
    systemDark: true,
    libraries: { tv: null, radio: null },
    customStations: [],
    sourceHealth: {},
    epgUrl: '',
    epg: { channels: [], channelNames: {}, programmes: [], byChannel: {} },
    epgLoadedAt: 0,
    epgState: 'idle',
    epgError: '',
    epgChannels: 0,
    epgLastAttemptAt: 0,
    countries: [],
    worldCountries: [],
    countryNames: {},
    worldStations: [],
    geoStations: [],
    results: [],
    favorites: [],
    recent: [],
    mode: 'world',
    activeCountryCode: '',
    activeCountryName: '',
    browsedCountryCode: '',
    countryCacheLoaded: false,
    selectedIndex: -1,
    selectedStation: null,
    keyboardSelectionVisible: false,
    helpVisible: false,
    fetching: false,
    fetchError: '',
    localError: '',
    randomPending: false,
    randomEpoch: 0,
    lastRandomUuid: '',
    worldExpansionMisses: 0,
    expandRunning: false,

    playingStation: null,
    playingStationUuid: '',
    lastStation: null,
    playerRunning: false,
    playerPaused: false,
    playerStopped: false,
    playerType: 'stream',
    pipExpanded: false,
    streamError: '',
    playerError: '',
    playerMuted: false,
    playerVolume: 70,
    playingLogoUrl: '',
    playlist: [],
    playlistIndex: -1,
    recordedStationUuid: ''
  }

  // ------------------------------------------------------------------ helpers
  function remoteMode() {
    return S.mode !== 'favorites' && S.mode !== 'recent'
  }

  function displayStations() {
    if (S.mode === 'favorites') return S.favorites
    if (S.mode === 'recent') return S.recent
    return S.results
  }

  function isFavorite(uuid) {
    return M.indexByUuid(S.favorites, uuid) >= 0
  }

  // ------------------------------------------------------------ source modes
  function isRadioMode() {
    return S.contentMode === 'radio'
  }

  function sourceLabel() {
    return isRadioMode() ? 'Radio Browser' : 'Famelack'
  }

  function activePatch(patch) {
    if (!patch || typeof patch !== 'object' || !isRadioMode()) return patch
    const mapped = Object.assign({}, patch)
    if ('favorites' in mapped) { mapped.radioFavorites = mapped.favorites; delete mapped.favorites }
    if ('recent' in mapped) { mapped.radioRecent = mapped.recent; delete mapped.recent }
    if ('lastStation' in mapped) { mapped.lastRadioStation = mapped.lastStation; delete mapped.lastStation }
    return mapped
  }

  function persistActiveState(patch) {
    if (!patch || typeof patch !== 'object') return Promise.resolve(false)
    return TA.stateSet(activePatch(patch)).catch(() => false)
  }

  let sourceHealthSaveTimer = null
  function persistSourceHealthSoon() {
    clearTimeout(sourceHealthSaveTimer)
    sourceHealthSaveTimer = setTimeout(() => {
      if (TA && typeof TA.stateSet === 'function') {
        TA.stateSet({ sourceHealth: S.sourceHealth }).catch(() => {})
      }
    }, 250)
  }

  function recordStationHealthy(station, token) {
    if (!station || !station.uuid) return
    if (token !== undefined && token !== playToken) return
    const currentToken = token === undefined ? playToken : token
    if (healthOutcomeToken === currentToken) return
    healthOutcomeToken = currentToken
    const previous = S.sourceHealth && S.sourceHealth[station.uuid]
    if (!previous) return
    S.sourceHealth = SH.recordSuccess(S.sourceHealth, station.uuid, Date.now())
    persistSourceHealthSoon()
    renderList(true)
    updateCustomSourceSummary()
  }

  function recordStationFailed(station, token, reason, flags) {
    if (!station || !station.uuid) return
    if (token !== undefined && token !== playToken) return
    const currentToken = token === undefined ? playToken : token
    if (healthOutcomeToken === currentToken) return
    healthOutcomeToken = currentToken
    S.sourceHealth = SH.recordFailure(S.sourceHealth, station.uuid, Date.now(), reason, flags || {}).health
    persistSourceHealthSoon()
    renderList(true)
    updateCustomSourceSummary()
  }

  function captureLibrary() {
    if (!S.libraries || typeof S.libraries !== 'object') S.libraries = { tv: null, radio: null }
    S.libraries[S.contentMode] = {
      worldStations: S.worldStations,
      favorites: S.favorites,
      recent: S.recent,
      lastStation: S.lastStation
    }
  }

  function injectCustomStations() {
    const kind = isRadioMode() ? 'radio' : 'tv'
    const custom = S.customStations.filter(station => station && (station.kind || 'tv') === kind)
    if (!custom.length) return
    const ids = new Set(custom.map(station => station.uuid))
    const rest = S.worldStations.filter(station => station && !ids.has(station.uuid))
    S.worldStations = custom.concat(rest)
  }

  function loadLibraryData(mode) {
    const library = (S.libraries && S.libraries[mode]) || { worldStations: [], favorites: [], recent: [], lastStation: null }
    S.worldStations = Array.isArray(library.worldStations) ? library.worldStations : []
    S.favorites = Array.isArray(library.favorites) ? library.favorites : []
    S.recent = Array.isArray(library.recent) ? library.recent : []
    S.lastStation = library.lastStation || null
    injectCustomStations()
  }

  function resetBrowseView() {
    S.results = []
    S.mode = 'world'
    S.activeCountryCode = ''
    S.activeCountryName = ''
    S.browsedCountryCode = ''
    S.countryCacheLoaded = false
    S.selectedIndex = -1
    S.selectedStation = null
    S.keyboardSelectionVisible = false
    S.fetchError = ''
    S.localError = ''
    S.fetching = false
    S.randomPending = false
    S.randomEpoch += 1
    S.lastRandomUuid = ''
    S.worldExpansionMisses = 0
    S.expandRunning = false
    S.recordedStationUuid = ''
    clearTimeout(expandTimer)
    // Invalidate any in-flight fetch from the previous source so TV results
    // can never be merged into the radio catalog (or vice versa).
    fetchSequence += 1
    activeFetch = null
    pendingFetch = null
  }

  function updateModeChrome() {
    const radio = isRadioMode()
    if (el.sourceSwitch) {
      for (const button of el.sourceSwitch.querySelectorAll('.source-btn')) {
        const selected = button.dataset.source === (radio ? 'radio' : 'tv')
        button.classList.toggle('selected', selected)
        button.setAttribute('aria-selected', selected ? 'true' : 'false')
      }
    }
    const worldTab = el.tabs ? el.tabs.querySelector('[data-mode="world"]') : null
    if (worldTab) worldTab.textContent = radio ? 'Radio' : 'World'
    if (el.searchInput) {
      el.searchInput.placeholder = radio
        ? 'Search radio stations, countries, or genres'
        : 'Search channels, countries, or categories'
    }
    document.body.classList.toggle('radio-mode', radio)
  }

  function switchContentMode(mode) {
    const next = mode === 'radio' ? 'radio' : 'tv'
    if (S.contentMode === next) return
    if (S.playerRunning) stopPlayer()
    captureLibrary()
    S.contentMode = next
    loadLibraryData(next)
    resetBrowseView()
    clearTimeout(searchDebounceTimer)
    cancelPendingFetch()
    setSearchText('')
    setActiveCountry('', '')
    updateModeChrome()
    setStationList('world', S.worldStations)
    updatePlayer()
    TA.stateSet({ contentMode: next }).catch(() => {})
    loadInitialWorld()
  }

  // ------------------------------------------------------------------- globe
  const globe = new window.TVGlobe(el.globeCanvas)

  function applyPalette() {
    const style = getComputedStyle(document.body)
    const read = name => style.getPropertyValue(name).trim()
    globe.setPalette({
      background: read('--map-bg'),
      sphere: read('--map-sphere'),
      land: read('--map-land'),
      grid: read('--map-grid'),
      outline: read('--map-outline'),
      signal: read('--map-signal'),
      accent: read('--accent'),
      text: read('--fg')
    })
  }

  let appearanceSaveTimer = null

  function applyAppearance() {
    const appearance = sanitizeAppearance(S.appearance)
    const explicitPreset = appearance.preset
    const fallbackPreset = S.systemDark ? 'midnight' : 'dawn'
    const presetId = explicitPreset || fallbackPreset
    const preset = THEME_PRESETS[presetId] || THEME_PRESETS.midnight
    const accentOverride = appearance.accent
    const backgroundOverride = appearance.background
    const light = backgroundOverride ? colorLuminance(backgroundOverride) > 0.42 : !preset.dark
    const body = document.body
    const style = body.style
    for (const name of THEME_VARS) style.removeProperty(name)
    body.dataset.theme = presetId
    body.classList.toggle('light', light)
    body.classList.toggle('dark', !light)
    body.style.setProperty('--ui-scale', String(appearance.uiScale || 1))
    const accent = accentOverride || preset.accent
    if (accentOverride) style.setProperty('--accent', accentOverride)
    if (backgroundOverride) {
      style.setProperty('--bg', backgroundOverride)
      if (light) {
        style.setProperty('--fg', '#1e2126')
        style.setProperty('--faint', 'rgba(30, 33, 38, 0.14)')
        style.setProperty('--dim', 'rgba(30, 33, 38, 0.58)')
        style.setProperty('--control-fill', 'rgba(30, 33, 38, 0.07)')
        style.setProperty('--hover-fill', 'rgba(30, 33, 38, 0.06)')
        style.setProperty('--selected-fill', 'rgba(30, 33, 38, 0.11)')
        style.setProperty('--panel-fill', 'rgba(30, 33, 38, 0.05)')
        style.setProperty('--panel-border', 'rgba(30, 33, 38, 0.16)')
        style.setProperty('--map-bg', shadeHexColor(backgroundOverride, -0.04))
        style.setProperty('--map-sphere', shadeHexColor(backgroundOverride, -0.12))
        style.setProperty('--map-land', mixHexColor(shadeHexColor(backgroundOverride, -0.32), accent, 0.18))
        style.setProperty('--map-grid', '#3f454a')
        style.setProperty('--map-outline', '#3c4247')
        style.setProperty('--map-signal', '#202428')
        style.setProperty('--map-tooltip', hexToRgba(backgroundOverride, 0.95))
      } else {
        style.setProperty('--fg', '#e6e8ec')
        style.setProperty('--faint', 'rgba(230, 232, 236, 0.12)')
        style.setProperty('--dim', 'rgba(230, 232, 236, 0.56)')
        style.setProperty('--control-fill', 'rgba(230, 232, 236, 0.08)')
        style.setProperty('--hover-fill', 'rgba(230, 232, 236, 0.06)')
        style.setProperty('--selected-fill', 'rgba(230, 232, 236, 0.11)')
        style.setProperty('--panel-fill', 'rgba(230, 232, 236, 0.04)')
        style.setProperty('--panel-border', 'rgba(230, 232, 236, 0.2)')
        style.setProperty('--map-bg', shadeHexColor(backgroundOverride, -0.55))
        style.setProperty('--map-sphere', shadeHexColor(backgroundOverride, 0.03))
        style.setProperty('--map-land', mixHexColor(shadeHexColor(backgroundOverride, 0.16), accent, 0.24))
        style.setProperty('--map-grid', '#7d8791')
        style.setProperty('--map-outline', '#9099a3')
        style.setProperty('--map-signal', '#d9dee3')
        style.setProperty('--map-tooltip', hexToRgba(shadeHexColor(backgroundOverride, -0.6), 0.94))
      }
    }
    applyPalette()
    updateTooltip()
    syncAppearanceControls()
  }

  function syncAppearanceControls() {
    if (!el.themePresets) return
    const appearance = sanitizeAppearance(S.appearance)
    const effectivePreset = appearance.preset || (S.systemDark ? 'midnight' : 'dawn')
    for (const button of el.themePresets.querySelectorAll('.theme-preset')) {
      button.classList.toggle('selected', button.dataset.preset === effectivePreset)
    }
    const computed = getComputedStyle(document.body)
    const preset = THEME_PRESETS[effectivePreset] || THEME_PRESETS.midnight
    const accent = parseHexColor(appearance.accent) ? appearance.accent
      : (parseHexColor(computed.getPropertyValue('--accent').trim()) ? computed.getPropertyValue('--accent').trim() : preset.accent)
    const background = parseHexColor(appearance.background) ? appearance.background
      : (parseHexColor(computed.getPropertyValue('--bg').trim()) ? computed.getPropertyValue('--bg').trim() : preset.background)
    if (el.themeAccentInput) el.themeAccentInput.value = accent
    if (el.themeBackgroundInput) el.themeBackgroundInput.value = background
    if (el.themeAccentValue) el.themeAccentValue.textContent = accent
    if (el.themeBackgroundValue) el.themeBackgroundValue.textContent = background
    if (el.themeAccentReset) el.themeAccentReset.hidden = !appearance.accent
    if (el.themeBackgroundReset) el.themeBackgroundReset.hidden = !appearance.background
    if (el.themeUiScale) el.themeUiScale.value = String(appearance.uiScale || 1)
  }

  function persistAppearanceSoon() {
    clearTimeout(appearanceSaveTimer)
    appearanceSaveTimer = setTimeout(() => {
      if (TA && typeof TA.stateSet === 'function') {
        TA.stateSet({ appearance: Object.assign({}, S.appearance) }).catch(() => {})
      }
    }, 150)
  }

  function updateAppearance(patch) {
    S.appearance = sanitizeAppearance(Object.assign({}, S.appearance, patch || {}))
    applyAppearance()
    persistAppearanceSoon()
  }

  function openThemeModal() {
    if (!el.themeModal) return
    el.themeModal.hidden = false
    syncAppearanceControls()
  }

  function closeThemeModal() {
    if (el.themeModal) el.themeModal.hidden = true
  }

  // -------------------------------------------------- custom M3U / EPG / probe
  function setCustomStatus(node, text, error) {
    if (!node) return
    node.textContent = text
    node.classList.toggle('error', Boolean(error))
  }

  function updateCustomSourceSummary() {
    if (el.customM3uStatus && !el.customM3uStatus.dataset.busy) {
      const count = S.customStations.length
      setCustomStatus(el.customM3uStatus, count
        ? `已保存 ${count} 个自定义频道`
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
        setCustomStatus(el.customEpgStatus, `EPG 加载失败：${safeEpgError || '网络错误'}` +
          (attempt ? ` · 尝试于 ${attempt}` : '') +
          (stamp ? ` · 上次成功 ${stamp}` : '') +
          (safeEpgUrl ? ' · ' + safeEpgUrl : ''), true)
      } else if (S.epgState === 'empty') {
        setCustomStatus(el.customEpgStatus, `EPG 已下载但当前时间窗内没有可用节目` +
          (attempt ? ` · 尝试于 ${attempt}` : '') + (safeEpgUrl ? ' · ' + safeEpgUrl : ''), true)
      } else if (S.epg && S.epg.programmes && S.epg.programmes.length) {
        const channelCount = S.epgChannels || (S.epg.channels ? S.epg.channels.length : 0)
        setCustomStatus(el.customEpgStatus, `已加载 ${channelCount ? channelCount + ' 个频道 / ' : ''}${S.epg.programmes.length} 条节目` +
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
      const regionalNote = regional > 0 ? `，${regional} 个地区受限` : ''
      setCustomStatus(el.customHealthStatus, cooling > 0
        ? `源健康度：${cooling} 个源冷却中${regionalNote}（共记录 ${total} 条）· 失败的源会按 30 分钟 → 24 小时 → 7 天阶梯冷却`
        : `源健康度：正常${total ? '（共记录 ' + total + ' 条，暂无冷却' + regionalNote + '）' : '（暂无失败记录）'}`, regional > 0)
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
    setCustomStatus(el.customM3uStatus, `已导入 ${stations.length} 个${kind === 'radio' ? '电台' : '电视频道'}` + (safeLabel ? ' · ' + safeLabel : ''), false)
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
    if (!window.confirm(`确认清除 ${S.customStations.length} 个自定义频道？\n${names}${S.customStations.length > 8 ? ' 等' : ''}\n（仅移除应用内自定义列表，不影响收藏与历史）`)) return
    await saveCustomStations([], '已清除自定义频道')
    updateCustomSourceSummary()
  }

  let epgRefreshInFlight = false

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
      setCustomStatus(el.customEpgStatus, `已加载 EPG：${parsed.channels.length} 个频道 / ${parsed.programmes.length} 条节目 · ${US.redactUrl(result.finalUrl || target)}`, false)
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
    if (current) parts.push(`当前 ${LT.formatProgrammeTime(current.startMs)}–${LT.formatProgrammeTime(current.endMs)} ${current.title}`)
    if (next) parts.push(`下一 ${LT.formatProgrammeTime(next.startMs)} ${next.title}`)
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
          `HTTP ${result.status}`,
          result.contentType || '',
          `耗时 ${result.elapsedMs}ms`,
          result.redirects ? `重定向 ${result.redirects} 次` : '',
          result.icyName ? `台名 ${result.icyName}` : ''
        ].filter(Boolean).join(' · ')
        setCustomStatus(el.customProbeResult, `可访问：${US.redactText(meta)}` + (result.finalUrl && result.finalUrl !== target ? ` · 最终地址 ${US.redactUrl(result.finalUrl)}` : ''), false)
      } else {
        const region = result && result.regionRestricted ? `可能受地区限制（Regional · HTTP ${result.status}）：` : ''
        setCustomStatus(el.customProbeResult, '不可访问：' + US.redactText(region + ((result && result.error) || '未知错误')), true)
      }
    } catch (error) {
      setCustomStatus(el.customProbeResult, '拨测失败：' + US.redactText(String((error && error.message) || error)), true)
    } finally {
      if (el.customProbeBtn) el.customProbeBtn.disabled = false
    }
  }

  function setTheme(dark) {
    S.systemDark = Boolean(dark)
    applyAppearance()
  }

  function updateZoomButtons() {
    el.zoomInBtn.disabled = !globe.canZoomIn()
    el.zoomOutBtn.disabled = !globe.canZoomOut()
  }

  function updateTooltip() {
    if (S.helpVisible) { el.globeTooltip.classList.remove('visible'); return }
    const state = globe.tooltipState()
    if (!state) { el.globeTooltip.classList.remove('visible'); return }
    const station = state.station
    const name = M.cleanText(station.name)
    el.tooltipName.textContent = state.landing
      ? 'Landed near · ' + name
      : name + (state.approximate ? ' · approximate location' : '')
    const detail = state.landing && state.approximate
    el.tooltipDetail.hidden = !detail
    el.tooltipDetail.textContent = detail ? 'approximate location' : ''
    el.globeTooltip.classList.add('visible')
    const width = el.globeTooltip.offsetWidth
    const height = el.globeTooltip.offsetHeight
    const x = Math.min(globe.width - width - 8, Math.max(8, state.x + 14))
    const y = Math.min(globe.height - height - 8, Math.max(8, state.y + 14))
    el.globeTooltip.style.left = x + 'px'
    el.globeTooltip.style.top = y + 'px'
  }

  globe.on('interaction', () => {
    S.keyboardSelectionVisible = false
    if (document.activeElement === el.searchInput) el.searchInput.blur()
    syncRowClasses()
  })
  globe.on('pointerMoved', () => {
    if (S.keyboardSelectionVisible) {
      S.keyboardSelectionVisible = false
      syncRowClasses()
    }
  })
  globe.on('stationActivated', station => activateMapStation(station))
  globe.on('countryActivated', (code, name) => browseCountry(code, name))
  globe.on('visual', () => { updateTooltip(); updateZoomButtons() })
  globe.on('zoom', () => updateZoomButtons())

  // ------------------------------------------------------------ state helpers
  function setActiveCountry(code, name) {
    S.activeCountryCode = String(code || '').toUpperCase()
    S.activeCountryName = String(name || S.activeCountryCode || '')
    if (!S.activeCountryCode) S.activeCountryName = ''
    globe.setActiveCountry(S.activeCountryCode)
    updateMapOverlay()
  }

  function highlightStationCountry(station, focusGlobe) {
    if (!station) { setActiveCountry('', ''); return }
    const code = String(station.countryCode || '').toUpperCase()
    const name = String(station.country || code)
    S.activeCountryCode = code
    S.activeCountryName = name
    if (focusGlobe === true) {
      const latitude = Number(station.latitude)
      const longitude = Number(station.longitude)
      if (station.latitude !== null && station.longitude !== null &&
          station.latitude !== undefined && station.longitude !== undefined &&
          isFinite(latitude) && isFinite(longitude)) {
        globe.focusCoordinate(latitude, longitude)
      } else if (code) {
        globe.focusCountry(code)
      }
    }
    globe.setActiveCountry(code)
    updateMapOverlay()
  }

  function restorePlayingCountry(focusGlobe) {
    if (S.playerRunning && S.playingStation) {
      highlightStationCountry(S.playingStation, focusGlobe === true)
      return
    }
    setActiveCountry('', '')
  }

  function updateMapOverlay() {
    const message = S.fetchError || S.localError
    if (message) {
      el.mapHint.textContent = message
      el.mapHint.classList.add('error')
    } else {
      el.mapHint.classList.remove('error')
      el.mapHint.textContent = S.activeCountryName
        ? S.activeCountryName + ' · click another country to browse'
        : 'Drag or flick to spin · wheel to zoom · click a signal or country'
    }
    el.signalCount.textContent = S.geoStations.length + ' signals'
  }

  function refreshGlobeStations() {
    S.geoStations = M.mergeGeoStations(S.worldStations, displayStations(), S.countries)
    globe.setStations(S.geoStations)
    globe.setSelectedStation(S.playingStation || S.selectedStation)
    updateMapOverlay()
  }

  // ---------------------------------------------------------------------- list
  function rowHtml(station, index) {
    const playing = S.playingStationUuid === station.uuid && S.playerRunning && !S.playerStopped
    const selected = S.selectedIndex === index
    const keyboard = selected && S.keyboardSelectionVisible
    const fav = isFavorite(station.uuid)
    const cooling = SH.cooldownInfo(S.sourceHealth, station.uuid, Date.now())
    const healthEntry = S.sourceHealth && S.sourceHealth[station.uuid]
    const regional = Boolean(healthEntry && healthEntry.regional)
    const sourceCount = stationSources(station).length
    const classes = ['station-row']
    if (playing) classes.push('playing')
    if (selected) classes.push('selected')
    if (keyboard) classes.push('keyboard')
    if (cooling.active) classes.push('cooling')
    if (regional) classes.push('regional')
    const details = M.stationDetails(station, 2)
    const meta = details +
      (sourceCount > 1 ? ' · ' + sourceCount + ' 线路' : '') +
      (regional ? ' · 地区受限（Regional）' : '') +
      (cooling.active ? ' · 冷却中（' + SH.formatRemaining(cooling.remainingMs) + '）' : '')
    const logoSrc = artworkSrc(station.favicon)
    const logoHtml = logoSrc
      ? `<span class="row-logo"><img class="row-logo-img" src="${escapeHtml(logoSrc)}" alt="" loading="lazy" decoding="async" draggable="false"></span>`
      : ''
    const title = regional
      ? '该源可能受地区限制（Regional）；仍可手动播放或使用其他线路'
      : (cooling.active ? '该源连续失败，已进入阶梯冷却；仍可手动播放重试' : '')
    return `<div class="${classes.join(' ')}" id="station-row-${escapeHtml(station.uuid)}" data-index="${index}" data-uuid="${escapeHtml(station.uuid)}" role="option" aria-selected="${selected}"${title ? ` title="${escapeHtml(title)}"` : ''}>` +
      `<div class="row-bar"></div>` +
      logoHtml +
      `<div class="row-main"><div class="row-name">${escapeHtml(M.cleanText(station.name))}</div>` +
      `<div class="row-meta">${escapeHtml(meta)}</div></div>` +
      `<button class="icon-btn row-fav${fav ? ' fav' : ''}" type="button" data-fav="${escapeHtml(station.uuid)}" title="${fav ? 'Remove favorite' : 'Add favorite'}">${I.svg(fav ? 'starFull' : 'star', 15)}</button>` +
      `</div>`
  }

  let listRenderWindowKey = ''

  function renderList(force) {
    const rows = displayStations()
    const totalHeight = rows.length * ROW_HEIGHT
    if (el.listContent.style.height !== totalHeight + 'px') el.listContent.style.height = totalHeight + 'px'
    const scrollTop = el.stationList.scrollTop
    const viewHeight = el.stationList.clientHeight || 400
    const win = LT.computeWindow(rows.length, scrollTop, ROW_HEIGHT, viewHeight, 6)
    const start = win.start
    const end = win.end
    const first = rows[start] ? rows[start].uuid : ''
    const last = rows[end - 1] ? rows[end - 1].uuid : ''
    const key = `${rows.length}|${start}|${end}|${first}|${last}|${Object.keys(S.sourceHealth || {}).length}|${SH.countCooling(S.sourceHealth, null, Date.now())}|${SH.countRegional(S.sourceHealth)}`
    if (force === false && key === listRenderWindowKey) { syncListActiveDescendant(); updateListOverlay(); return }
    listRenderWindowKey = key
    let html = ''
    for (let i = start; i < end; i++) html += rowHtml(rows[i], i)
    el.listRows.style.transform = `translateY(${win.offsetY}px)`
    el.listRows.innerHTML = html
    syncListActiveDescendant()
    updateListOverlay()
  }

  function syncListActiveDescendant() {
    if (!el.stationList) return
    const uuid = S.selectedStation && S.selectedStation.uuid
    const row = uuid && el.listRows.querySelector(`[data-uuid="${uuid}"]`)
    if (row && row.id) el.stationList.setAttribute('aria-activedescendant', row.id)
    else el.stationList.removeAttribute('aria-activedescendant')
  }

  let listScrollFrame = 0
  function scheduleListRender() {
    if (listScrollFrame) return
    listScrollFrame = requestAnimationFrame(() => {
      listScrollFrame = 0
      renderList(false)
    })
  }

  function syncRowClasses() {
    const children = el.listRows.children
    for (let i = 0; i < children.length; i++) {
      const row = children[i]
      const index = Number(row.dataset.index)
      const uuid = row.dataset.uuid
      const playing = S.playingStationUuid === uuid && S.playerRunning && !S.playerStopped
      const selected = S.selectedIndex === index
      row.classList.toggle('playing', playing)
      row.classList.toggle('selected', selected)
      row.classList.toggle('keyboard', selected && S.keyboardSelectionVisible)
      row.setAttribute('aria-selected', selected ? 'true' : 'false')
    }
    syncListActiveDescendant()
  }

  function emptyStateText() {
    if (S.fetchError) return S.fetchError
    if (S.localError) return S.localError
    const radio = isRadioMode()
    if (S.mode === 'favorites') return radio ? 'No favorite stations yet. Select a station and press F.' : 'No favorites yet. Select a channel and press F.'
    if (S.mode === 'recent') return radio ? 'No listening history yet.' : 'No watch history yet.'
    if (S.mode === 'search') return 'No ' + (radio ? 'stations' : 'channels') + ' match “' + el.searchInput.value.trim() + '”.'
    if (S.mode === 'country') return radio
      ? 'No working stations found in ' + (S.activeCountryName || 'this country') + '.'
      : 'No working channels found in ' + (S.activeCountryName || 'this country') + '.'
    return radio ? 'No working radio stations found.' : 'No working channels found.'
  }

  function updateListOverlay() {
    const rows = displayStations()
    const showEmpty = (!S.fetching || !remoteMode()) && rows.length === 0
    const showLoading = S.fetching && remoteMode() && rows.length === 0
    el.listEmpty.hidden = !showEmpty
    el.listEmpty.textContent = showEmpty ? emptyStateText() : ''
    el.listEmpty.classList.toggle('error', Boolean(S.fetchError || S.localError))
    el.listLoading.hidden = !showLoading
  }

  function scrollSelectionIntoView() {
    if (S.selectedIndex < 0) return
    const top = S.selectedIndex * ROW_HEIGHT
    const viewTop = el.stationList.scrollTop
    const viewHeight = el.stationList.clientHeight
    if (top < viewTop) el.stationList.scrollTop = top
    else if (top + ROW_HEIGHT > viewTop + viewHeight) el.stationList.scrollTop = top + ROW_HEIGHT - viewHeight
  }

  function updateGlobeSelected() {
    globe.setSelectedStation(S.playingStation || S.selectedStation)
  }

  function setSelection(index, fromKeyboard) {
    S.keyboardSelectionVisible = fromKeyboard === true
    const rows = displayStations()
    if (!Array.isArray(rows) || rows.length === 0) {
      S.selectedIndex = -1
      S.selectedStation = null
    } else {
      S.selectedIndex = Math.max(0, Math.min(rows.length - 1, index))
      S.selectedStation = rows[S.selectedIndex]
    }
    scrollSelectionIntoView()
    syncRowClasses()
    updateGlobeSelected()
    updateEpgLine()
  }

  function moveSelection(delta) {
    const rows = displayStations()
    if (rows.length === 0) return
    if (S.selectedIndex < 0) setSelection(delta < 0 ? rows.length - 1 : 0, true)
    else setSelection((S.selectedIndex + delta + rows.length) % rows.length, true)
  }

  function setStationList(nextMode, stations, preserveSelection) {
    const selectedUuid = preserveSelection && S.selectedStation ? S.selectedStation.uuid : ''
    const fromKeyboard = preserveSelection && S.keyboardSelectionVisible
    S.mode = nextMode
    if (nextMode !== 'favorites' && nextMode !== 'recent') S.results = Array.isArray(stations) ? stations : []
    const rows = displayStations()
    const index = M.indexByUuid(rows, selectedUuid)
    S.selectedIndex = -1
    S.selectedStation = null
    if (!preserveSelection) el.stationList.scrollTop = 0
    setSelection(index >= 0 ? index : (rows.length > 0 ? 0 : -1), fromKeyboard)
    renderList()
    refreshGlobeStations()
    updateTabs()
  }

  // ------------------------------------------------------------------- tabs UI
  function updateTabMarker() {
    const active = S.mode === 'favorites'
      ? el.tabs.querySelector('[data-mode="favorites"]')
      : (S.mode === 'recent' ? el.tabs.querySelector('[data-mode="recent"]') : el.tabs.querySelector('[data-mode="world"]'))
    if (!active) return
    el.tabMarker.style.left = active.offsetLeft + 'px'
    el.tabMarker.style.width = active.offsetWidth + 'px'
  }

  function updateTabs() {
    const group = S.mode === 'favorites' ? 'favorites' : (S.mode === 'recent' ? 'recent' : 'world')
    for (const button of el.tabs.querySelectorAll('.tab-btn')) {
      button.classList.toggle('selected', button.dataset.mode === group)
    }
    updateTabMarker()
  }

  // ------------------------------------------------------------------ fetch flow
  let searchDebounceTimer = null
  let activeFetch = null
  let pendingFetch = null
  let fetchSequence = 0

  function cancelPendingFetch() { pendingFetch = null }

  function setSearchText(value) { el.searchInput.value = value || '' }

  function relevanceCheck(action, value) {
    if (action === 'world') return S.mode === 'world'
    if (action === 'country') return S.mode === 'country' && value === S.browsedCountryCode
    if (action === 'search') return S.mode === 'search' && el.searchInput.value.trim() === value.query
    if (action === 'random') return S.mode === 'random'
    return false
  }

  function startFetch(action, value) {
    if (action === 'random') S.randomPending = true
    if (activeFetch) {
      if (activeFetch.action === action && activeFetch.value === value) { cancelPendingFetch(); return }
      if (pendingFetch && pendingFetch.action === action && pendingFetch.value === value) return
      pendingFetch = { action, value }
      S.fetching = true
      updateListOverlay()
      return
    }
    runFetch(action, value)
  }

  async function callFetchAction(action, value) {
    const radio = isRadioMode()
    if (action === 'world') return (await TA.api(radio ? 'radio-world' : 'world')).stations
    if (action === 'world-more') return (await TA.api(radio ? 'radio-more' : 'world-more')).stations
    if (action === 'search') return (await TA.api(radio ? 'radio-search' : 'search', value)).stations
    if (action === 'country') return (await TA.api(radio ? 'radio-country' : 'country', { code: value })).stations
    if (action === 'random') return (await TA.api(radio ? 'radio-random' : 'random', { exclusions: value })).stations
    throw new Error('Unknown fetch action')
  }

  async function runFetch(action, value) {
    S.fetching = true
    S.fetchError = ''
    fetchSequence += 1
    const token = fetchSequence
    const epoch = S.randomEpoch
    activeFetch = { action, value, token }
    updateListOverlay()
    updateMapOverlay()
    let stations = null
    let failure = null
    try {
      stations = await callFetchAction(action, value)
      if (!Array.isArray(stations)) { stations = null; failure = new Error('Channel data was not valid') }
    } catch (error) {
      failure = error
    }
    if (!activeFetch || activeFetch.token !== token) return
    activeFetch = null

    if (pendingFetch) {
      const next = pendingFetch
      pendingFetch = null
      S.fetching = false
      if (relevanceCheck(next.action, next.value) || next.action === 'world') {
        if (next.action === 'random') S.randomPending = true
        runFetch(next.action, next.value)
      } else {
        updateListOverlay()
      }
      if (action !== 'random') handleFetchResult(action, value, stations, failure, epoch)
      return
    }

    S.fetching = false
    handleFetchResult(action, value, stations, failure, epoch)
    updateListOverlay()
  }

  function handleFetchResult(action, value, stations, failure, epoch) {
    if (action === 'world' && stations) {
      S.worldStations = M.mergeStations(S.worldStations, stations, WORLD_LIMIT)
      const cacheName = isRadioMode() ? 'radio-world' : 'world'
      if (typeof TA.cacheWrite === 'function') TA.cacheWrite(cacheName, S.worldStations).catch(() => {})
    }
    if (action === 'random') {
      const playRandom = S.randomPending && epoch === S.randomEpoch
      S.randomPending = false
      if (S.mode !== 'random') return
      if (failure || stations === null) {
        S.fetchError = displayStations().length > 0
          ? 'Showing cached stations · ' + sourceLabel() + ' is unavailable'
          : sourceLabel() + ' is unavailable. Try again shortly.'
        updateListOverlay(); updateMapOverlay()
        return
      }
      S.fetchError = ''
      setStationList('random', stations)
      if (stations.length > 0 && playRandom) {
        S.lastRandomUuid = String(stations[0].uuid || '')
        playSelected()
      }
      return
    }

    if (!relevanceCheck(action, value)) {
      if (action === 'world') {
        if (S.mode === 'world') setStationList('world', S.worldStations, true)
        scheduleWorldExpansion(1200)
      }
      return
    }

    if (failure || stations === null) {
      S.fetchError = displayStations().length > 0
        ? 'Showing cached stations · ' + sourceLabel() + ' is unavailable'
        : sourceLabel() + ' is unavailable. Try again shortly.'
      updateListOverlay(); updateMapOverlay()
      return
    }
    S.fetchError = ''

    if (action === 'world') {
      setStationList('world', S.worldStations, true)
      if (!isRadioMode()) scheduleWorldExpansion(1200)
    } else if (action === 'country') {
      applyCountryStations(value, stations)
    } else if (action === 'search') {
      setStationList('search', stations, true)
    }
  }

  // ---------------------------------------------------------- world expansion
  let expandTimer = null

  function scheduleWorldExpansion(delay) {
    if (isRadioMode()) return
    if (!S.worldStations.length || S.worldStations.length >= WORLD_LIMIT || S.worldExpansionMisses >= 3) return
    clearTimeout(expandTimer)
    expandTimer = setTimeout(runWorldExpansion, Math.max(500, Number(delay || 1600)))
  }

  async function runWorldExpansion() {
    if (isRadioMode() || S.expandRunning || S.worldStations.length >= WORLD_LIMIT || S.worldExpansionMisses >= 3) return
    const modeAtStart = S.contentMode
    const epochAtStart = S.randomEpoch
    S.expandRunning = true
    try {
      const result = await TA.api('world-more')
      if (isRadioMode() || S.contentMode !== modeAtStart || S.randomEpoch !== epochAtStart) return
      const stations = result && result.stations
      if (!Array.isArray(stations) || stations.length === 0) {
        S.worldExpansionMisses += 1
        scheduleWorldExpansion(30000)
        return
      }
      const merged = M.mergeStations(S.worldStations, stations, WORLD_LIMIT)
      const added = merged.length - S.worldStations.length
      if (added === 0) {
        S.worldExpansionMisses += 1
        scheduleWorldExpansion(10000)
        return
      }
      S.worldExpansionMisses = 0
      S.worldStations = merged
      if (S.mode === 'world') setStationList('world', merged, true)
      else refreshGlobeStations()
      scheduleWorldExpansion(1600)
    } catch (error) {
      S.worldExpansionMisses += 1
      scheduleWorldExpansion(30000)
    } finally {
      S.expandRunning = false
    }
  }

  // ------------------------------------------------------------------ navigation
  function showWorld(refresh) {
    clearTimeout(searchDebounceTimer)
    cancelPendingFetch()
    setSearchText('')
    restorePlayingCountry(false)
    S.fetchError = ''
    S.localError = ''
    setStationList('world', S.worldStations)
    if (refresh !== false) startFetch('world')
  }

  function showFavorites() {
    clearTimeout(searchDebounceTimer)
    cancelPendingFetch()
    setSearchText('')
    S.mode = 'favorites'
    restorePlayingCountry(true)
    S.fetchError = ''
    S.localError = ''
    S.selectedIndex = -1
    S.selectedStation = null
    el.stationList.scrollTop = 0
    setSelection(S.favorites.length > 0 ? 0 : -1, false)
    renderList()
    refreshGlobeStations()
    updateTabs()
  }

  function showRecent() {
    clearTimeout(searchDebounceTimer)
    cancelPendingFetch()
    setSearchText('')
    S.mode = 'recent'
    restorePlayingCountry(true)
    S.fetchError = ''
    S.localError = ''
    S.selectedIndex = -1
    S.selectedStation = null
    el.stationList.scrollTop = 0
    setSelection(S.recent.length > 0 ? 0 : -1, false)
    renderList()
    refreshGlobeStations()
    updateTabs()
  }

  function previewSearch(text) {
    const query = String(text || '').trim()
    if (!query) { showWorld(); return false }
    restorePlayingCountry(false)
    S.fetchError = ''
    setStationList('search', M.searchStations(S.worldStations, query, 150, S.countryNames))
    return true
  }

  function search(text) {
    const query = String(text || '').trim()
    if (!previewSearch(query)) return
    startFetch('search', { query, countryCode: resolveCountryCode(query) })
  }

  function resolveCountryCode(query) {
    const resolved = S.countryNames && S.countryNames[String(query || '').trim().toLowerCase()]
    return typeof resolved === 'string' ? resolved : ''
  }

  function browseCountry(code, name) {
    const countryCode = String(code || '').toUpperCase()
    if (!/^[A-Z]{2}$/.test(countryCode)) return
    let countryName = String(name || '')
    if (!countryName) {
      for (const feature of S.countries) {
        const properties = feature && feature.properties
        if (String(properties && properties.code || '').toUpperCase() !== countryCode) continue
        countryName = String(properties.name || '')
        break
      }
    }
    if (!countryName) countryName = countryCode
    clearTimeout(searchDebounceTimer)
    cancelPendingFetch()
    if (S.mode !== 'country' || S.browsedCountryCode !== countryCode) S.countryCacheLoaded = false
    S.browsedCountryCode = countryCode
    const cachedStations = M.stationsForCountry(S.worldStations, countryCode)
    S.worldStations = M.prioritizeStations(cachedStations, S.worldStations, WORLD_LIMIT)
    setStationList('country', cachedStations)
    S.activeCountryCode = countryCode
    S.activeCountryName = countryName
    globe.setActiveCountry(countryCode)
    S.fetchError = ''
    setSearchText(countryName)
    updateMapOverlay()
    if (document.activeElement === el.searchInput) el.searchInput.blur()
    fetchCountryFlow(countryCode)
  }

  function applyCountryStations(code, stations) {
    if (S.mode !== 'country' || code !== S.browsedCountryCode) return
    const countryStations = M.mergeStations(S.results, stations, 500)
    S.worldStations = M.prioritizeStations(countryStations, S.worldStations, WORLD_LIMIT)
    setStationList('country', countryStations, true)
    const cacheName = (isRadioMode() ? 'radio-country-' : 'country-') + code
    if (typeof TA.cacheWrite === 'function') TA.cacheWrite(cacheName, countryStations).catch(() => {})
  }

  const countryRefreshing = new Set()

  async function refreshCountryInBackground(code) {
    if (countryRefreshing.has(code)) return
    countryRefreshing.add(code)
    const radioAtStart = isRadioMode()
    try {
      const result = await TA.api(radioAtStart ? 'radio-country' : 'country', { code })
      if (isRadioMode() !== radioAtStart) return
      const stations = result && result.stations
      if (!Array.isArray(stations) || stations.length === 0) return
      if (S.mode === 'country' && S.browsedCountryCode === code) {
        applyCountryStations(code, stations)
      }
    } catch (error) {
      // Keep whatever is cached; background refresh failures stay quiet.
    } finally {
      countryRefreshing.delete(code)
    }
  }

  async function fetchCountryFlow(code) {
    const radioAtStart = isRadioMode()
    const cacheName = (radioAtStart ? 'radio-country-' : 'country-') + code
    let cache = null
    try { cache = await TA.cacheRead(cacheName) } catch (error) { cache = null }
    if (isRadioMode() !== radioAtStart || S.mode !== 'country' || S.browsedCountryCode !== code) return
    const valid = cache && Array.isArray(cache.data) && cache.data.length <= 500 &&
      cache.data.every(row => row && row.countryCode === code)
    if (valid) {
      S.countryCacheLoaded = true
      applyCountryStations(code, cache.data)
      let stale = true
      try { stale = await TA.cacheStale(cacheName) } catch (error) { stale = true }
      if (isRadioMode() !== radioAtStart || S.mode !== 'country' || S.browsedCountryCode !== code) return
      if (stale) refreshCountryInBackground(code)
      return
    }
    if (M.stationsForCountry(S.worldStations, code).length > 0) {
      refreshCountryInBackground(code)
      return
    }
    startFetch('country', code)
  }

  function randomExclusions() {
    const output = []
    const seen = new Set()
    const append = uuid => {
      const value = String(uuid || '')
      if (!CHANNEL_ID.test(value) || seen.has(value)) return
      seen.add(value)
      output.push(value)
    }
    append(S.playingStationUuid)
    append(S.lastRandomUuid)
    for (const row of S.recent) {
      if (output.length >= 32) break
      append(row && row.uuid)
    }
    return output.join(',')
  }

  function tuneRandom() {
    clearTimeout(searchDebounceTimer)
    cancelPendingFetch()
    setSearchText('')
    S.mode = 'random'
    S.results = []
    S.selectedIndex = -1
    S.selectedStation = null
    el.stationList.scrollTop = 0
    renderList()
    refreshGlobeStations()
    updateTabs()
    restorePlayingCountry(false)
    S.fetchError = ''
    S.randomEpoch += 1
    S.randomPending = true
    startFetch('random', randomExclusions())
  }

  function activateMapStation(station) {
    let index = M.indexByUuid(displayStations(), station.uuid)
    if (index < 0) {
      index = M.indexByUuid(S.worldStations, station.uuid)
      if (index < 0) return
      showWorld(false)
    }
    setSelection(index, false)
    playSelected()
  }

  // --------------------------------------------------------------------- video
  const video = el.videoPlayer
  video.preload = 'auto'
  let hls = null
  let internalMediaChange = false
  let playToken = 0
  let healthOutcomeToken = 0
  let currentSourceIndex = 0
  let currentSourceCount = 0
  let currentSourceUrl = ''
  let currentSourceRegional = false
  let connectTimer = null
  let youtubeLoadTimer = null
  let youtubeLoaded = false
  let youtubeFrameUnsub = null
  let youtubeSignedIn = false
  let youtubeAuthUnsub = null
  let volumeSaveTimer = null
  let radioLogoUrl = ''
  let playerLogoUrl = ''

  function canUseYouTubeLogin() {
    return typeof TA.youtubeLogin === 'function' && typeof TA.youtubeAuthStatus === 'function'
  }

  function canOpenExternal() {
    return typeof TA.openExternal === 'function'
  }

  function updateYouTubeButtons() {
    const youtubeActive = Boolean(S.playerRunning && !S.playerStopped && S.playerType === 'youtube' && S.playingStation)
    const radioActive = Boolean(S.playerRunning && !S.playerStopped && S.playingStation && S.playingStation.kind === 'radio')
    const radioHomepage = radioActive && /^https?:\/\//i.test(S.playingStation.homepage || '') ? S.playingStation.homepage : ''
    const showLogin = youtubeActive && canUseYouTubeLogin()
    el.pipSignInBtn.hidden = !showLogin
    if (showLogin) {
      el.pipSignInBtn.textContent = youtubeSignedIn ? '已登录 YouTube' : '登录 YouTube'
      el.pipSignInBtn.title = youtubeSignedIn
        ? 'YouTube is signed in inside TV Atlas — click to switch account'
        : 'Sign in to YouTube inside TV Atlas (separate from Edge/Chrome)'
    }
    el.pipOpenBtn.hidden = !(canOpenExternal() && ((youtubeActive) || Boolean(radioHomepage)))
    if (radioHomepage) el.pipOpenBtn.title = '打开发电台主页'
  }

  async function refreshYouTubeAuthUI() {
    if (canUseYouTubeLogin()) {
      try {
        const status = await TA.youtubeAuthStatus()
        youtubeSignedIn = Boolean(status && status.signedIn)
      } catch (error) { /* keep current state */ }
    }
    updateYouTubeButtons()
  }

  function youtubeId(station) {
    if (!station) return ''
    const match = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})/.exec(String(station.url || ''))
    return match ? match[1] : ''
  }

  function clearConnectTimers() {
    clearTimeout(connectTimer)
    connectTimer = null
    clearTimeout(youtubeLoadTimer)
    youtubeLoadTimer = null
  }

  function destroyMedia(preserveSubtitles) {
    clearConnectTimers()
    if (!preserveSubtitles && (subtitleActive || subtitleStarting || subtitleError)) stopSubtitleCapture()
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
    el.youtubeFrame.onload = null
    if (youtubeFrameUnsub) {
      try { youtubeFrameUnsub() } catch (error) { /* ignore */ }
      youtubeFrameUnsub = null
    }
    el.youtubeFrame.hidden = true
    try { el.youtubeFrame.src = 'about:blank' } catch (error) { /* ignore */ }
  }

  function playlistScope() {
    if (S.mode === 'world') return 'world'
    if (S.mode === 'favorites') return 'favorites'
    if (S.mode === 'recent') return 'recent'
    return 'results'
  }

  function playSelected() {
    if (!S.selectedStation) return
    playStation(S.selectedStation, playlistScope(), displayStations())
  }

  function playStation(station, scope, stations, keepPlaylist) {
    if (!station) return
    if (!keepPlaylist) {
      const source = Array.isArray(stations) && stations.length ? stations : [station]
      let rows
      if (scope === 'world' || scope === 'results') rows = M.stationWindow(source, station.uuid, 500)
      else rows = source.slice(0, 500)
      if (!rows || rows.length === 0) rows = [station]
      S.playlist = rows
      S.playlistIndex = M.indexByUuid(S.playlist, station.uuid)
      if (S.playlistIndex < 0) {
        S.playlist = [station]
        S.playlistIndex = 0
      }
    }
    startPlayback(station)
  }

  function startPlayback(station, options) {
    if (!station) return
    const opts = options && typeof options === 'object' ? options : {}
    const sources = stationSources(station)
    const sourceIndex = Math.max(0, Math.min(sources.length ? sources.length - 1 : 0, Math.floor(Number(opts.sourceIndex) || 0)))
    const failover = opts.failover === true
    currentSourceIndex = sourceIndex
    currentSourceCount = sources.length
    if (!failover) currentSourceRegional = false
    const activeUrl = sources[sourceIndex] || String(station.url || '')
    currentSourceUrl = activeUrl
    const token = ++playToken
    clearConnectTimers()
    destroyMedia(true)
    S.playingStation = station
    S.playingStationUuid = station.uuid
    if (ttsPlayer) ttsPlayer.stop(true)
    subtitleTtsFirstSpokenAt = 0
    if (subtitleActive || subtitleStarting) {
      // Channel switch: keep the system capture/subtitle session alive and clear
      // stale lines so the dock resumes automatically on the new channel.
      clearSubtitleLines()
      subtitleActiveLineId = ''
      updateSubtitleUI()
    }
    S.playerRunning = true
    S.playerPaused = false
    S.playerStopped = false
    S.streamError = ''
    S.playerError = ''
    S.playerType = station.kind === 'radio' ? 'stream' : (youtubeId(station) ? 'youtube' : 'stream')

    const index = M.indexByUuid(displayStations(), station.uuid)
    if (index >= 0 && index !== S.selectedIndex) setSelection(index, S.keyboardSelectionVisible)
    else { syncRowClasses(); updateGlobeSelected() }

    highlightStationCountry(station, true)
    globe.setSelectedStation(station)
    S.lastStation = station
    persistActiveState({ lastStation: station })

    el.videoPip.hidden = false
    applyPipPosition()
    el.pipMessage.hidden = true
    applyVolumeToMedia()

    if (S.playerType === 'youtube') {
      const id = youtubeId(station)
      el.videoPlayer.hidden = true
      el.youtubeFrame.hidden = false
      youtubeLoaded = false
      el.youtubeFrame.title = M.cleanText(station.name) || 'YouTube live player'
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
        updatePlayer()
        reportStatus()
        recordPlayed(station)
        recordStationHealthy(station, token)
      }
      el.youtubeFrame.onload = onYouTubeReady
      if (typeof TA.onYouTubeFrameReady === 'function') {
        youtubeFrameUnsub = TA.onYouTubeFrameReady(info => {
          if (token !== playToken) return
          const frameUrl = info && typeof info.url === 'string' ? info.url : ''
          if (frameUrl.indexOf(`/embed/${id}`) !== -1) onYouTubeReady()
        })
      }
      el.youtubeFrame.src = `https://www.youtube.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1`
      youtubeLoadTimer = setTimeout(() => {
        youtubeLoadTimer = null
        if (token !== playToken || youtubeLoaded) return
        handleStreamError(token, 'Could not load this YouTube channel')
      }, 15000)
      refreshYouTubeAuthUI()
      updatePlayer()
      renderList()
      reportStatus()
      return
    }

    el.youtubeFrame.hidden = true
    el.videoPlayer.hidden = false

    // Start playback synchronously inside the user gesture so the browser
    // keeps the activation that allows unmuted autoplay once data arrives.
    attemptPlay(token)

    const url = activeUrl
    const radioStation = station.kind === 'radio' || isRadioMode()
    let pathname = ''
    try { pathname = new URL(url).pathname } catch (error) { pathname = '' }
    const isHlsSource = /\.m3u8$/i.test(pathname) || /m3u8/i.test(url)
    // Radio streams (and M3U/PLS station playlists) always go through the
    // same-origin relay so plain playlists can be resolved and mixed content
    // never blocks playback. TV streams keep their existing direct path.
    const directSource = radioStation || isHlsSource ? TA.streamUrl(url) : url
    if (isHlsSource) {
      const source = directSource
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
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = source
        try { video.load() } catch (error) { /* ignore */ }
      } else {
        handleStreamError(token)
        return
      }
    } else {
      video.src = directSource
      try { video.load() } catch (error) { /* ignore */ }
    }

    updatePlayer()
    renderList()
    reportStatus()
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

  function describeMediaError(error, radioStation) {
    const code = error && typeof error.code === 'number' ? error.code : 0
    let reason = ''
    if (code === 1) reason = '播放已中止'
    else if (code === 2) reason = '网络错误，流地址不可用或连接中断'
    else if (code === 3) reason = '音频解码失败，编码格式不受支持'
    else if (code === 4) reason = radioStation ? '电台播放列表为空，或流格式不受支持' : '频道流格式不受支持'
    if (!reason) reason = radioStation ? '无法播放该电台' : '无法播放该频道'
    return reason
  }

  function handleStreamError(token, message, meta) {
    if (token !== undefined && token !== playToken) return
    if (!S.playerRunning || S.playerStopped) return
    const info = meta && typeof meta === 'object' ? meta : {}
    if (info.regional) currentSourceRegional = true
    // Same-channel multi-line failover: try the next mirror before marking the
    // channel failed or entering cooldown.
    if (S.playingStation && S.playerType !== 'youtube' && currentSourceIndex + 1 < currentSourceCount) {
      const nextIndex = currentSourceIndex + 1
      clearConnectTimers()
      startPlayback(S.playingStation, { sourceIndex: nextIndex, failover: true })
      return
    }
    clearConnectTimers()
    let finalMessage = message || (isRadioMode() ? 'Could not play this station' : 'Could not play this channel')
    if (currentSourceCount > 1) finalMessage = `所有 ${currentSourceCount} 条线路均失败：${finalMessage}`
    if (currentSourceRegional && !/地区|Regional/i.test(finalMessage)) {
      finalMessage = '受地区限制（Regional）：' + finalMessage
    }
    S.streamError = finalMessage
    S.playerPaused = true
    recordStationFailed(S.playingStation, playToken, S.streamError, { regional: currentSourceRegional })
    updatePlayer()
    reportStatus()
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
    S.sourceHealth = SH.markRegional(S.sourceHealth, station.uuid, Date.now(), `地区受限 HTTP ${result.status}`)
    persistSourceHealthSoon()
    renderList(true)
    updateCustomSourceSummary()
    updatePlayer()
    reportStatus()
  }

  function maybeAutoPlay() {
    if (!S.playerRunning || S.playerStopped || S.playerPaused || S.streamError) return
    if (S.playerType === 'youtube') return
    if (video.paused && !video.ended) {
      const token = playToken
      video.play().catch(error => {
        if (token !== playToken) return
        if (error && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return
        handleStreamError(token, video.error
          ? describeMediaError(video.error, Boolean(S.playingStation && (S.playingStation.kind === 'radio' || isRadioMode())))
          : '无法开始播放音频流')
      })
    }
  }

  video.addEventListener('playing', () => {
    clearTimeout(connectTimer)
    connectTimer = null
    if (!S.playerRunning || S.playerStopped) return
    S.streamError = ''
    S.playerPaused = false
    if (S.playingStation) recordPlayed(S.playingStation)
    recordStationHealthy(S.playingStation, playToken)
    updatePlayer()
    syncRowClasses()
    reportStatus()
  })

  video.addEventListener('pause', () => {
    if (internalMediaChange || S.playerStopped || !S.playerRunning) return
    if (S.streamError) return
    if (video.ended) return
    S.playerPaused = true
    updatePlayer()
    reportStatus()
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

  function recordPlayed(station) {
    if (!station || !station.uuid || S.recordedStationUuid === station.uuid) return
    S.recordedStationUuid = station.uuid
    S.recent = [station, ...S.recent.filter(row => row.uuid !== station.uuid)].slice(0, MAX_RECENT)
    persistActiveState({ recent: S.recent })
    if (S.mode === 'recent') {
      const preferred = S.selectedStation ? S.selectedStation.uuid : station.uuid
      let index = M.indexByUuid(S.recent, preferred)
      if (index < 0 && S.recent.length > 0) index = 0
      setSelection(index, S.keyboardSelectionVisible)
      renderList()
    }
  }

  function pausePlayback() {
    if (!S.playerRunning || S.playerStopped || S.playerPaused) return
    if (S.playerType === 'youtube') {
      clearConnectTimers()
      S.playerPaused = true
      youtubeLoaded = false
      try { el.youtubeFrame.src = 'about:blank' } catch (error) { /* ignore */ }
      updatePlayer()
      reportStatus()
      return
    }
    internalMediaChange = true
    try { video.pause() } catch (error) { /* ignore */ }
    internalMediaChange = false
    S.playerPaused = true
    updatePlayer()
    reportStatus()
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
    updatePlayer()
    reportStatus()
    attemptPlay(token)
  }

  function stopPlayer() {
    S.randomPending = false
    S.randomEpoch += 1
    clearConnectTimers()
    playToken += 1
    if (ttsPlayer) ttsPlayer.stop(true)
    subtitleTtsFirstSpokenAt = 0
    if (!S.playerRunning) return
    destroyMedia()
    S.playerStopped = true
    S.playerPaused = false
    S.streamError = ''
    S.playerError = ''
    el.videoPip.hidden = true
    setPipExpanded(false)
    updatePlayer()
    syncRowClasses()
    reportStatus()
  }

  function resumeStopped() {
    if (!S.playingStation) {
      if (S.lastStation) playStation(S.lastStation, 'results', [S.lastStation])
      return
    }
    startPlayback(S.playingStation)
  }

  function retryCurrent() {
    if (!S.playingStation) return
    startPlayback(S.playingStation)
  }

  function toggleOrRetry() {
    if (!S.playerRunning) { playSelected(); return }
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

  // ----------------------------------------------------------------- subtitles
  let subtitleActive = false
  let subtitleStarting = false
  let subtitleStartSeq = 0
  let subtitleError = ''
  let lastAsrTestResult = null
  let subtitleStream = null
  let subtitleAudioCtx = null
  let subtitleProcessor = null
  let subtitleSource = null
  let subtitleSink = null
  let subtitleLines = []
  let subtitleActiveLineId = ''
  let subtitleLineSeq = 0
  let subtitleTranslationEnabled = false
  let subtitleTranslationSeq = 0
  let subtitleHistory = []
  let subtitleOverlayTimer = null
  let subtitleEngine = { available: false, loading: true, ready: false, error: '', active: false, engine: '', model: '', externalOnly: false }
  let subtitleConfig = { baseUrl: '', model: '', apiKey: '', sourceLanguage: 'auto', targetLanguage: 'zh-Hans', showOriginal: true, engine: 'auto', externalAsrUrl: '', externalAsrModel: 'Qwen3-ASR-0.6B', externalAsrApiKey: '', previewMode: 'early', dictionaryEnabled: true, translateEnabled: false, displayMode: 'inline', overlayEnabled: false, overlayFontSize: 24, overlayOpacity: 0.85, inlineFontSize: 15, subtitleBackgroundOpacity: 0, subtitleOutline: 0, subtitleMaxLines: 2, crossPlatformCapture: false, ttsEnabled: false, ttsProvider: 'edge', ttsVoice: '', ttsRate: 0, ttsVolume: 80 }
  let subtitleCachePollTimer = null
  let subtitleSession = createSubtitleSession()
  let subtitleTtsFirstSpokenAt = 0
  let ttsPlayer = null
  let ttsPreviewAudio = null
  let ttsStateSnapshot = null
  let ttsVoiceOptionsCache = { lang: '', voices: [] }

  function ensureTtsPlayer() {
    if (ttsPlayer || !window.TVTtsPlayer || typeof window.TVTtsPlayer.createTtsPlayer !== 'function') return ttsPlayer
    ttsPlayer = window.TVTtsPlayer.createTtsPlayer({
      synthesize: request => {
        if (typeof TA.ttsSynthesize !== 'function') return Promise.resolve({ ok: false, error: '当前版本不支持 TTS' })
        return TA.ttsSynthesize(request)
      },
      onState: state => {
        ttsStateSnapshot = state
        if (state && state.speaking && !subtitleTtsFirstSpokenAt && subtitleSession.startedAt) {
          subtitleTtsFirstSpokenAt = subtitleElapsedMs()
        }
        updateSubtitleLatencyUI()
      },
      log: message => {
        if (window.__tvAtlasDebug) console.log('[tts] ' + message)
      }
    })
    return ttsPlayer
  }

  function subtitleTtsGateOpen() {
    return Boolean(subtitleActive === true && subtitleTranslationEnabled === true && canUseSubtitles())
  }

  function syncTtsConfig() {
    const player = ensureTtsPlayer()
    if (!player) return
    player.setConfig({
      // TTS can only be active while live subtitles and translation are both on.
      ttsEnabled: subtitleConfig.ttsEnabled === true && subtitleTtsGateOpen(),
      provider: subtitleConfig.ttsProvider === 'system' ? 'system' : 'edge',
      targetLanguage: subtitleConfig.targetLanguage || 'zh-Hans',
      voice: subtitleConfig.ttsVoice || '',
      rate: subtitleConfig.ttsRate || 0,
      volume: subtitleConfig.ttsVolume === undefined ? 80 : subtitleConfig.ttsVolume
    })
  }

  function createSubtitleSession() {
    return { startedAt: 0, firstOriginalAt: 0, firstTranslationAt: 0, finals: 0 }
  }

  function subtitleElapsedMs() {
    return subtitleSession.startedAt ? Math.max(0, Math.round(performance.now() - subtitleSession.startedAt)) : 0
  }

  function markFirstSubtitleOriginal() {
    if (subtitleSession.startedAt && !subtitleSession.firstOriginalAt) {
      subtitleSession.firstOriginalAt = subtitleElapsedMs()
    }
  }

  function markFirstSubtitleTranslation() {
    if (subtitleSession.startedAt && !subtitleSession.firstTranslationAt) {
      subtitleSession.firstTranslationAt = subtitleElapsedMs()
    }
  }

  function updateSubtitleLatencyUI() {
    if (!el.subtitleLatencyState) return
    if (!subtitleSession.startedAt) {
      el.subtitleLatencyState.textContent = '尚未开始字幕'
      return
    }
    const parts = [
      '首字幕 ' + (subtitleSession.firstOriginalAt ? formatSubtitleSeconds(subtitleSession.firstOriginalAt) : '等待中'),
      '首译文 ' + (subtitleSession.firstTranslationAt ? formatSubtitleSeconds(subtitleSession.firstTranslationAt) : '等待中'),
      '已记录 ' + subtitleHistory.length + ' 句'
    ]
    if (subtitleConfig.ttsEnabled === true) {
      const stats = (ttsStateSnapshot && ttsStateSnapshot.stats) || {}
      parts.push('首语音 ' + (subtitleTtsFirstSpokenAt ? formatSubtitleSeconds(subtitleTtsFirstSpokenAt) : '等待中'))
      if (stats.spoken || stats.failed || stats.deduped) {
        parts.push(`语音 ${stats.spoken || 0} 句 · 缓存命中 ${stats.cacheHits || 0} · 去重 ${stats.deduped || 0} · 丢弃 ${stats.dropped || 0}`)
      }
    }
    el.subtitleLatencyState.textContent = parts.join(' · ')
  }

  function recordSubtitleHistory(line, endMs) {
    if (!line || line.music) return
    const original = String(line.original || '').trim()
    const translation = String(line.translation || '').trim()
    if (!original && !translation) return
    const end = Number.isFinite(Number(endMs))
      ? Math.max(0, Math.round(Number(endMs)))
      : subtitleElapsedMs()
    let record = subtitleHistory.find(item => item.id === line.id)
    if (!record) {
      record = {
        id: line.id,
        startMs: Number.isFinite(Number(line.startMs)) ? Math.max(0, Math.round(Number(line.startMs))) : end,
        endMs: end,
        language: line.language || '',
        original,
        translation,
        error: line.error || ''
      }
      subtitleHistory.push(record)
      if (subtitleHistory.length > 2000) subtitleHistory.shift()
    } else {
      record.endMs = end
      record.language = line.language || record.language
      record.original = original || record.original
      record.translation = translation || record.translation
      record.error = line.error || ''
    }
    subtitleSession.finals = subtitleHistory.length
    updateSubtitleLatencyUI()
  }

  function currentOverlayPayload() {
    return {
      visible: Boolean(subtitleActive || subtitleStarting || Boolean(subtitleError)),
      lines: subtitleLines.slice(-2).map(line => {
        const original = line.original || ''
        const translation = subtitleTranslationEnabled ? (line.translation || '') : (original || line.translation || '')
        return {
          original,
          translation,
          pending: subtitleTranslationEnabled && Boolean(line.pending),
          error: subtitleTranslationEnabled ? (line.error || '') : '',
          language: line.language || '',
          music: Boolean(line.music)
        }
      })
    }
  }

  function scheduleOverlaySync() {
    if (typeof TA.subtitleOverlaySync !== 'function') return
    if (subtitleOverlayTimer) return
    subtitleOverlayTimer = setTimeout(() => {
      subtitleOverlayTimer = null
      try { TA.subtitleOverlaySync(currentOverlayPayload()) } catch (error) { /* ignore */ }
    }, 30)
  }

  function canUseSubtitles() {
    return typeof TA.subtitleStartCapture === 'function' &&
      typeof TA.subtitleState === 'function' &&
      TA.subtitleAvailable !== false
  }

  function subtitleErrorText(error) {
    const name = error && error.name
    const nonWindows = TA.platform && TA.platform !== 'win32'
    if (name === 'NotAllowedError') {
      return nonWindows
        ? '系统音频捕获未授权或不受支持（Linux 请确认 PulseAudio/PipeWire loopback；macOS 13+ 请授予屏幕录制权限）'
        : '系统音频捕获被拒绝'
    }
    if (name === 'NotFoundError') {
      return nonWindows
        ? '没有可用的系统音频输出设备（Linux 请确认 PulseAudio/PipeWire loopback；macOS 13+ 请检查屏幕录制权限）'
        : '没有可用的系统音频输出设备'
    }
    if (name === 'NotReadableError') return '系统音频正被其他程序占用'
    return String((error && error.message) || error || '开启实时字幕失败')
  }

  function resampleForSubtitle(input, srcRate) {
    const targetRate = 16000
    if (!srcRate || Math.abs(srcRate - targetRate) < 1) return input
    const ratio = srcRate / targetRate
    const outLength = Math.max(1, Math.floor(input.length / ratio))
    const output = new Float32Array(outLength)
    for (let i = 0; i < outLength; i++) {
      const position = i * ratio
      const index = Math.floor(position)
      const fraction = position - index
      const a = input[index] || 0
      const b = input[Math.min(index + 1, input.length - 1)] || 0
      output[i] = a + (b - a) * fraction
    }
    return output
  }

  function clearSubtitleLines() {
    subtitleLines = []
    subtitleActiveLineId = ''
  }

  function activeSubtitleLine() {
    return subtitleLines.find(line => line.id === subtitleActiveLineId) || subtitleLines[subtitleLines.length - 1] || null
  }

  function ensureSubtitleLine(payload) {
    const providedId = payload && payload.id ? String(payload.id) : ''
    let id = providedId || subtitleActiveLineId
    if (!id) {
      id = 'line-' + (++subtitleLineSeq)
    }
    let line = subtitleLines.find(item => item.id === id)
    if (!line) {
      line = {
        id,
        original: '',
        translation: '',
        translated: false,
        error: '',
        pending: false,
        final: false,
        language: '',
        music: false,
        startMs: subtitleElapsedMs(),
        endMs: 0
      }
      subtitleLines.push(line)
      while (subtitleLines.length > 3) subtitleLines.shift()
    }
    if (!providedId) subtitleActiveLineId = id
    return line
  }

  function applyMusicLine(line, final) {
    line.music = true
    line.original = '音乐'
    line.translation = subtitleTranslationEnabled ? '音乐' : ''
    line.translated = subtitleTranslationEnabled
    line.error = ''
    line.pending = false
    line.final = Boolean(final)
    line.language = ''
  }

  function musicLineFor(payload) {
    const last = subtitleLines[subtitleLines.length - 1]
    if (last && last.music) {
      subtitleActiveLineId = last.id
      return last
    }
    return ensureSubtitleLine(payload)
  }

  function clearMusicStateIfNeeded(line) {
    if (!line || !line.music) return
    line.music = false
    line.translation = ''
    line.translated = false
    line.error = ''
    line.pending = true
    line.final = false
  }

  function renderSubtitleLines() {
    if (!el.subtitleLines) return
    el.subtitleLines.textContent = ''
    const translateEnabled = subtitleTranslationEnabled
    const showOriginal = subtitleConfig.showOriginal !== false || !translateEnabled
    let lines = subtitleLines
    if (!subtitleActive) {
      const hint = subtitleStarting ? '正在连接系统音频…' : (subtitleError ? '实时字幕未开启' : '')
      lines = hint ? [{ id: 'placeholder', original: '', translation: hint, translated: false, error: '', pending: false, final: false }] : []
    } else if (!lines.length) {
      lines = [{ id: 'placeholder', original: '', translation: '正在聆听…', translated: false, error: '', pending: true, final: false }]
    }
    if (el.subtitleLang) {
      const activeLine = lines.find(item => item.id === subtitleActiveLineId) || lines[lines.length - 1]
      const badge = subtitleActive && activeLine && !activeLine.music ? subtitleLanguageBadge(activeLine.language) : ''
      el.subtitleLang.textContent = badge
      el.subtitleLang.hidden = !badge
    }
    for (const line of lines) {
      const wrap = document.createElement('div')
      wrap.className = 'subtitle-line' + (line.id === subtitleActiveLineId || lines.length === 1 ? ' active' : '') + (line.music ? ' music' : '')
      wrap.dataset.final = line.final ? '1' : '0'
      if (!translateEnabled) {
        // Translation off: recognition keeps running and the recognized
        // original is the primary caption (no pending/error/translation text).
        const originalOnly = line.original || line.translation || (line.pending ? '正在聆听…' : '')
        if (originalOnly) {
          const mainEl = document.createElement('div')
          mainEl.className = 'subtitle-translation' + (line.pending && !line.original ? ' pending' : '')
          mainEl.textContent = originalOnly
          wrap.appendChild(mainEl)
        }
        el.subtitleLines.appendChild(wrap)
        continue
      }
      const duplicateTranslation = Boolean(line.translation && line.original &&
        line.translation.trim() === line.original.trim())
      if (showOriginal && line.original && !duplicateTranslation) {
        const originalEl = document.createElement('div')
        originalEl.className = 'subtitle-original'
        originalEl.textContent = line.original
        wrap.appendChild(originalEl)
      }
      let translationText = line.translation || ''
      let translationPending = false
      if (!translationText) {
        if (line.pending && line.original) {
          translationText = '翻译中…'
          translationPending = true
        } else if (line.original) {
          translationText = line.original
        } else if (line.pending) {
          translationText = '正在聆听…'
          translationPending = true
        }
      }
      if (translationText) {
        const translationEl = document.createElement('div')
        translationEl.className = 'subtitle-translation' +
          (translationPending ? ' pending' : '') +
          (line.error ? ' error' : '')
        translationEl.textContent = translationText
        wrap.appendChild(translationEl)
      }
      el.subtitleLines.appendChild(wrap)
    }
    requestAnimationFrame(fitExpandedSubtitles)
  }

  function fitExpandedSubtitles() {
    if (!el.subtitleLines) return
    el.subtitleLines.querySelectorAll('.subtitle-original, .subtitle-translation').forEach(node => {
      node.classList.remove('marquee')
      node.style.removeProperty('--marquee-shift')
      node.style.removeProperty('--marquee-duration')
      const inner = node.querySelector(':scope > .subtitle-marquee-inner')
      if (inner) node.textContent = inner.textContent || ''
    })
  }

  function updateSubtitleUI() {
    applySubtitleStyle()
    const supported = canUseSubtitles()
    scheduleOverlaySync()
    updateSubtitleLatencyUI()
    if (el.pipCcBtn) {
      el.pipCcBtn.hidden = !supported
      el.pipCcBtn.classList.toggle('selected', subtitleActive)
      el.pipCcBtn.classList.toggle('toggle-on', subtitleActive)
      el.pipCcBtn.classList.toggle('toggle-off', !subtitleActive)
      el.pipCcBtn.textContent = subtitleActive ? '字幕 开' : '字幕 关'
      el.pipCcBtn.title = subtitleActive ? '关闭实时字幕识别 (Ctrl+Shift+C)' : '开启实时字幕识别 (Ctrl+Shift+C)'
    }
    if (el.pipTranslateBtn) {
      el.pipTranslateBtn.hidden = !supported
      el.pipTranslateBtn.classList.toggle('selected', subtitleTranslationEnabled)
      el.pipTranslateBtn.classList.toggle('toggle-on', subtitleTranslationEnabled)
      el.pipTranslateBtn.classList.toggle('toggle-off', !subtitleTranslationEnabled)
      el.pipTranslateBtn.textContent = subtitleTranslationEnabled ? '翻译 开' : '翻译 关'
      el.pipTranslateBtn.title = subtitleTranslationEnabled
        ? '翻译已开启：点击关闭，仅显示识别原文'
        : '翻译已关闭：仅显示识别原文，点击开启翻译'
    }
    const ttsGate = subtitleTtsGateOpen()
    const ttsOn = ttsGate && subtitleConfig.ttsEnabled === true
    if (el.pipTtsBtn) {
      el.pipTtsBtn.hidden = !supported
      el.pipTtsBtn.disabled = !ttsGate
      el.pipTtsBtn.classList.toggle('selected', ttsOn)
      el.pipTtsBtn.classList.toggle('toggle-on', ttsOn)
      el.pipTtsBtn.classList.toggle('toggle-off', !ttsOn)
      el.pipTtsBtn.textContent = ttsOn ? '播报 开' : '播报 关'
      el.pipTtsBtn.title = !ttsGate
        ? '需先开启「字幕」和「翻译」后才能开启语音播报'
        : (ttsOn ? '语音播报已开启：点击关闭' : '开启译文语音播报（朗读翻译后的字幕）')
    }
    if (el.subtitleTtsEnabled) {
      el.subtitleTtsEnabled.disabled = !ttsGate
      if (!ttsGate) el.subtitleTtsEnabled.checked = false
      if (el.subtitleTtsGateHint) el.subtitleTtsGateHint.hidden = ttsGate
      updateTtsFields()
    }
    if (el.pipSubSettingsBtn) el.pipSubSettingsBtn.hidden = !supported
    syncTtsConfig()
    if (!supported) {
      if (el.pipStage) el.pipStage.classList.remove('captions-active')
      return
    }

    if (el.subtitleEngineState) {
      let stateText = '未启动'
      let stateClass = 'error'
      if (subtitleEngine.loading) {
        stateText = '加载中…'
        stateClass = 'loading'
      } else if (subtitleEngine.ready) {
        stateText = subtitleEngine.externalOnly
          ? '外置 ASR 就绪 · 实验性系统音频采集已开启'
          : '已随应用启动 · ' + (subtitleEngine.model || '实时识别引擎') + ' · 就绪'
        stateClass = 'ok'
      } else if (subtitleEngine.error) {
        stateText = subtitleEngine.error
        stateClass = 'error'
      }
      el.subtitleEngineState.textContent = stateText
      el.subtitleEngineState.className = 'sub-engine-state ' + stateClass
    }

    const useOverlayWindow = subtitleConfig.displayMode === 'overlay' || subtitleConfig.overlayEnabled === true
    const showOverlay = Boolean(!useOverlayWindow && S.playerRunning && !S.playerStopped && (subtitleActive || subtitleStarting || subtitleError))
    if (el.pipStage) el.pipStage.classList.toggle('captions-active', Boolean(showOverlay))
    el.subtitleOverlay.hidden = !showOverlay
    if (el.radioStageTip) el.radioStageTip.hidden = showOverlay
    if (!showOverlay) return

    let chip = ''
    let chipError = false
    if (!subtitleActive) {
      if (subtitleStarting) {
        chip = '正在开启实时字幕…'
      } else {
        chip = subtitleError
        chipError = true
      }
    } else {
      const line = activeSubtitleLine()
      if (subtitleEngine.error) {
        chip = subtitleEngine.error
        chipError = true
      } else if (subtitleEngine.loading && !subtitleEngine.ready) {
        chip = '识别引擎正在加载模型…'
      } else if (subtitleEngine.ready) {
        chip = '实时字幕 · ' + (subtitleEngine.model || 'SenseVoice') + (subtitleTranslationEnabled ? '' : ' · 原文') + (ttsOn ? ' · 语音' : '')
      }
      if (subtitleTranslationEnabled) {
        if (line && line.error) {
          chip = '翻译失败：' + line.error
          chipError = true
        }
      }
    }

    el.subtitleChip.hidden = !chip
    el.subtitleChip.textContent = chip
    el.subtitleChip.classList.toggle('error', chipError)
    renderSubtitleLines()
  }

  function applySubtitleStatus(status) {
    if (!status || typeof status !== 'object') return
    subtitleEngine = {
      available: status.available !== false,
      loading: status.loading === true,
      ready: status.ready === true,
      error: String(status.error || ''),
      active: status.active === true,
      engine: status.engine || subtitleEngine.engine || '',
      model: status.model || subtitleEngine.model || '',
      externalOnly: status.externalOnly === true,
      platform: status.platform || subtitleEngine.platform || ''
    }
    if (status.config && typeof status.config === 'object') {
      subtitleConfig = Object.assign({}, subtitleConfig, status.config)
    }
    if (status.translationEnabled !== undefined) {
      subtitleTranslationEnabled = status.translationEnabled === true
    }
    if (status.config && status.config.translateEnabled !== undefined) {
      subtitleTranslationEnabled = status.config.translateEnabled === true
    }
    syncTtsConfig()
    if (subtitleConfig.ttsEnabled === true && !subtitleTtsGateOpen()) {
      forceDisableSubtitleTts(true)
    }
    updateSubtitleUI()
  }

  async function openSubtitleCapture() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      throw new Error('当前环境不支持系统音频捕获')
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
    for (const track of stream.getVideoTracks()) {
      try { track.stop() } catch (error) { /* ignore */ }
    }
    const audioTracks = stream.getAudioTracks()
    if (!audioTracks.length) {
      for (const track of stream.getTracks()) { try { track.stop() } catch (error) { /* ignore */ } }
      throw new Error('没有拿到系统音频轨道')
    }
    subtitleStream = stream

    let ctx
    try {
      ctx = new AudioContext({ sampleRate: 16000 })
    } catch (error) {
      // Some Linux/macOS audio backends reject a forced 16 kHz context; fall
      // back to the device rate and resample in the capture callback.
      ctx = new AudioContext()
    }
    subtitleAudioCtx = ctx
    if (ctx.state === 'suspended') {
      try { await ctx.resume() } catch (error) { /* ignore */ }
    }
    const source = ctx.createMediaStreamSource(stream)
    const processor = ctx.createScriptProcessor(4096, 1, 1)
    const sink = ctx.createGain()
    sink.gain.value = 0
    const contextRate = ctx.sampleRate || 16000
    processor.onaudioprocess = event => {
      if (!subtitleActive || typeof TA.subtitleAudio !== 'function') return
      const buffer = event.inputBuffer
      const length = buffer.length
      if (!length) return
      const channelCount = buffer.numberOfChannels || 1
      let input = buffer.getChannelData(0)
      if (channelCount > 1) {
        const second = buffer.getChannelData(1)
        const mixed = new Float32Array(length)
        for (let i = 0; i < length; i++) mixed[i] = (input[i] + second[i]) * 0.5
        input = mixed
      }
      const resampled = resampleForSubtitle(input, contextRate)
      const pcm = new Int16Array(resampled.length)
      for (let i = 0; i < resampled.length; i++) {
        const sample = Math.max(-1, Math.min(1, resampled[i]))
        pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7FFF
      }
      try { TA.subtitleAudio(pcm.buffer) } catch (error) { /* ignore */ }
    }
    source.connect(processor)
    processor.connect(sink)
    sink.connect(ctx.destination)
    subtitleSource = source
    subtitleProcessor = processor
    subtitleSink = sink
  }

  function cleanupSubtitleCapture() {
    if (subtitleProcessor) {
      subtitleProcessor.onaudioprocess = null
      try { subtitleProcessor.disconnect() } catch (error) { /* ignore */ }
    }
    if (subtitleSource) { try { subtitleSource.disconnect() } catch (error) { /* ignore */ } }
    if (subtitleSink) { try { subtitleSink.disconnect() } catch (error) { /* ignore */ } }
    subtitleProcessor = null
    subtitleSource = null
    subtitleSink = null
    if (subtitleStream) {
      try { subtitleStream.getTracks().forEach(track => track.stop()) } catch (error) { /* ignore */ }
      subtitleStream = null
    }
    if (subtitleAudioCtx) {
      const ctx = subtitleAudioCtx
      subtitleAudioCtx = null
      try { ctx.close().catch(() => {}) } catch (error) { /* ignore */ }
    }
  }

  async function startSubtitleCapture() {
    if (!canUseSubtitles() || subtitleActive || subtitleStarting) return
    if (!S.playerRunning || S.playerStopped) return
    subtitleStarting = true
    const startSeq = ++subtitleStartSeq
    subtitleError = ''
    clearSubtitleLines()
    subtitleHistory = []
    subtitleSession = createSubtitleSession()
    subtitleTtsFirstSpokenAt = 0
    if (ttsPlayer) ttsPlayer.stop(true)
    updateSubtitleUI()
    try {
      const started = await TA.subtitleStartCapture()
      if (startSeq !== subtitleStartSeq) return
      if (started && started.status) applySubtitleStatus(started.status)
      if (!started || started.ok !== true) {
        throw new Error((started && started.error) || '识别引擎未就绪')
      }
      await openSubtitleCapture()
      if (startSeq !== subtitleStartSeq) {
        cleanupSubtitleCapture()
        return
      }
      subtitleActive = true
      subtitleStarting = false
      subtitleSession = createSubtitleSession()
      subtitleSession.startedAt = performance.now()
      updateSubtitleUI()
    } catch (error) {
      if (startSeq !== subtitleStartSeq) {
        cleanupSubtitleCapture()
        return
      }
      subtitleStarting = false
      cleanupSubtitleCapture()
      try { await TA.subtitleStopCapture() } catch (stopError) { /* ignore */ }
      subtitleError = subtitleErrorText(error)
      subtitleActive = false
      updateSubtitleUI()
    }
  }

  function stopSubtitleCapture() {
    const wasOn = subtitleActive || subtitleStarting || Boolean(subtitleError)
    subtitleStartSeq += 1
    subtitleActive = false
    subtitleStarting = false
    subtitleError = ''
    subtitleTtsFirstSpokenAt = 0
    forceDisableSubtitleTts(true)
    if (ttsPlayer) ttsPlayer.stop(true)
    clearSubtitleLines()
    cleanupSubtitleCapture()
    if (wasOn && canUseSubtitles()) {
      try { TA.subtitleStopCapture().catch(() => {}) } catch (error) { /* ignore */ }
    }
    updateSubtitleUI()
  }

  function toggleSubtitles() {
    if (!canUseSubtitles()) return
    if (subtitleActive || subtitleStarting) { stopSubtitleCapture(); return }
    if (!S.playerRunning || S.playerStopped) return
    startSubtitleCapture()
  }

  async function setSubtitleTranslationEnabled(enabled) {
    if (!canUseSubtitles()) return
    const next = enabled === true
    const seq = ++subtitleTranslationSeq
    subtitleTranslationEnabled = next
    subtitleConfig.translateEnabled = next
    if (!next) {
      forceDisableSubtitleTts(true)
      if (ttsPlayer) ttsPlayer.stop(true)
    }
    for (const line of subtitleLines) {
      if (!line.translation) {
        line.pending = false
        line.error = ''
      }
    }
    updateSubtitleUI()
    try {
      if (typeof TA.subtitleSetTranslationEnabled === 'function') {
        const result = await TA.subtitleSetTranslationEnabled(next)
        if (seq !== subtitleTranslationSeq) return
        if (result && result.config && typeof result.config === 'object') {
          subtitleConfig = Object.assign({}, subtitleConfig, result.config)
          subtitleTranslationEnabled = result.config.translateEnabled === true
        }
        if (result && result.status) applySubtitleStatus(result.status)
      }
    } catch (error) {
      if (seq === subtitleTranslationSeq) updateSubtitleUI()
    }
  }

  function toggleSubtitleTranslation() {
    if (!canUseSubtitles()) return
    setSubtitleTranslationEnabled(!subtitleTranslationEnabled)
  }

  function forceDisableSubtitleTts(persist) {
    if (subtitleConfig.ttsEnabled !== true) return
    subtitleConfig.ttsEnabled = false
    if (ttsPlayer) ttsPlayer.stop(true)
    if (persist !== false && typeof TA.subtitleSetConfig === 'function') {
      TA.subtitleSetConfig({ ttsEnabled: false }).then(saved => {
        if (saved && typeof saved === 'object') subtitleConfig = Object.assign({}, subtitleConfig, saved)
        updateSubtitleUI()
      }).catch(() => {})
    }
  }

  function setSubtitleTtsEnabled(enabled) {
    const next = enabled === true
    if (next && !subtitleTtsGateOpen()) {
      updateSubtitleUI()
      return false
    }
    subtitleConfig.ttsEnabled = next
    if (!next && ttsPlayer) ttsPlayer.stop(true)
    updateSubtitleUI()
    if (typeof TA.subtitleSetConfig === 'function') {
      TA.subtitleSetConfig({ ttsEnabled: next }).then(saved => {
        if (saved && typeof saved === 'object') subtitleConfig = Object.assign({}, subtitleConfig, saved)
        syncTtsConfig()
        updateSubtitleUI()
      }).catch(() => {})
    }
    return true
  }

  function toggleSubtitleTts() {
    if (!canUseSubtitles() || !subtitleTtsGateOpen()) {
      updateSubtitleUI()
      return
    }
    setSubtitleTtsEnabled(subtitleConfig.ttsEnabled !== true)
  }

  function initSubtitles() {
    if (!canUseSubtitles()) { updateSubtitleUI(); return }
    TA.onSubtitleStatus(status => applySubtitleStatus(status))
    if (typeof TA.onSubtitleConfigChanged === 'function') {
      TA.onSubtitleConfigChanged(config => {
        if (!config || typeof config !== 'object') return
        subtitleConfig = Object.assign({}, subtitleConfig, config)
        syncTtsConfig()
        if (el.subtitleDisplayMode) {
          el.subtitleDisplayMode.value = subtitleConfig.displayMode === 'overlay' || subtitleConfig.overlayEnabled === true ? 'overlay' : 'inline'
          updateSubtitleDisplayFields()
        }
        updateSubtitleUI()
      })
    }
    if (typeof TA.onSubtitleOriginal === 'function') {
      TA.onSubtitleOriginal(payload => {
        if (!subtitleActive) return
        if (payload && payload.music === true) {
          const line = musicLineFor(payload)
          applyMusicLine(line, Boolean(payload.final))
          subtitleActiveLineId = line.id
          updateSubtitleUI()
          return
        }
        const line = ensureSubtitleLine(payload)
        clearMusicStateIfNeeded(line)
        line.original = String((payload && payload.original) || '')
        line.language = String((payload && payload.language) || line.language || '')
        if (line.original) markFirstSubtitleOriginal()
        if (!line.translation) line.pending = subtitleTranslationEnabled
        if (!payload || !payload.final || subtitleLines[subtitleLines.length - 1] === line) {
          subtitleActiveLineId = line.id
        }
        updateSubtitleUI()
      })
    }
    if (typeof TA.onSubtitleTranslation === 'function') {
      TA.onSubtitleTranslation(payload => {
        if (!subtitleActive) return
        if (!subtitleTranslationEnabled) return
        if (payload && payload.music === true) {
          const line = musicLineFor(payload)
          applyMusicLine(line, Boolean(payload.final))
          subtitleActiveLineId = line.id
          updateSubtitleUI()
          return
        }
        const line = ensureSubtitleLine(payload)
        if (line.music) {
          line.music = false
          line.original = ''
          line.translation = ''
          line.translated = false
          line.error = ''
          line.final = false
        }
        const text = String((payload && payload.translation) || '')
        if (text) {
          line.translation = text
          markFirstSubtitleTranslation()
        }
        line.translated = Boolean(payload && payload.translated === true)
        line.error = String((payload && payload.error) || '')
        line.pending = line.translation ? false : (!line.original && !line.final)
        if (payload && payload.final === true) {
          line.final = true
          line.endMs = subtitleElapsedMs()
          recordSubtitleHistory(line, line.endMs)
        } else if (text && subtitleActive && subtitleTranslationEnabled && payload && payload.translated === true) {
          const player = ensureTtsPlayer()
          if (player) {
            player.prefetchTranslation({
              translation: text,
              targetLanguage: payload.targetLanguage || subtitleConfig.targetLanguage,
              music: line.music === true || payload.music === true
            })
          }
        }
        if (!line.final && subtitleLines[subtitleLines.length - 1] === line) subtitleActiveLineId = line.id
        updateSubtitleUI()
      })
    }
    if (typeof TA.onSubtitleResult === 'function') {
      TA.onSubtitleResult(payload => {
        if (!subtitleActive) return
        if (payload && payload.discard === true) {
          const id = payload.id ? String(payload.id) : ''
          if (id) {
            subtitleLines = subtitleLines.filter(line => line.id !== id)
            subtitleHistory = subtitleHistory.filter(record => record.id !== id)
            if (subtitleActiveLineId === id) {
              subtitleActiveLineId = subtitleLines.length ? subtitleLines[subtitleLines.length - 1].id : ''
            }
          }
          updateSubtitleUI()
          return
        }
        if (payload && payload.music === true) {
          const line = musicLineFor(payload)
          applyMusicLine(line, true)
          subtitleActiveLineId = line.id
          updateSubtitleUI()
          return
        }
        const line = ensureSubtitleLine(payload)
        if (line.music) {
          line.music = false
          line.original = ''
          line.translation = ''
          line.translated = false
          line.error = ''
          line.pending = false
          line.final = false
        }
        const payloadTranslation = String((payload && payload.translation) || '')
        line.original = String((payload && payload.original) || line.original || '')
        line.translation = subtitleTranslationEnabled
          ? (payloadTranslation || line.original || line.translation || '')
          : ''
        line.translated = Boolean(payload && payload.translated === true)
        line.error = String((payload && payload.error) || '')
        line.pending = false
        line.final = true
        line.endMs = subtitleElapsedMs()
        line.language = String((payload && payload.language) || line.language || '')
        if (line.translation && subtitleTranslationEnabled) markFirstSubtitleTranslation()
        recordSubtitleHistory(line, line.endMs)
        if (subtitleActive && subtitleTranslationEnabled) {
          const player = ensureTtsPlayer()
          if (player) {
            player.handleResult({
              id: payload && payload.id,
              translation: line.translation,
              translated: payload && payload.translated === true,
              targetLanguage: (payload && payload.targetLanguage) || subtitleConfig.targetLanguage,
              music: line.music === true || Boolean(payload && payload.music)
            })
          }
        }
        if (!subtitleActiveLineId || subtitleLines[subtitleLines.length - 1] === line) subtitleActiveLineId = line.id
        updateSubtitleUI()
      })
    }
    TA.subtitleState().then(status => applySubtitleStatus(status)).catch(() => { updateSubtitleUI() })
    syncTtsConfig()
    updateSubtitleUI()
  }

  function updateOverlayControlLabels() {
    if (el.subtitleOverlayFontSizeValue && el.subtitleOverlayFontSize) {
      el.subtitleOverlayFontSizeValue.textContent = String(Math.round(Number(el.subtitleOverlayFontSize.value) || 24)) + 'px'
    }
    if (el.subtitleOverlayOpacityValue && el.subtitleOverlayOpacity) {
      el.subtitleOverlayOpacityValue.textContent = String(Math.round(Number(el.subtitleOverlayOpacity.value) || 85)) + '%'
    }
    updateSubtitleStylePreview()
  }

  function subtitleStyleModule() {
    return window.TVSubtitleStyle && typeof window.TVSubtitleStyle.normalize === 'function'
      ? window.TVSubtitleStyle
      : null
  }

  function readSubtitleStyleForm() {
    const mod = subtitleStyleModule()
    const raw = {
      inlineFontSize: el.subtitleInlineFontSize ? Number(el.subtitleInlineFontSize.value) : undefined,
      subtitleBackgroundOpacity: el.subtitleBackgroundOpacity ? Number(el.subtitleBackgroundOpacity.value) / 100 : undefined,
      subtitleOutline: el.subtitleOutline ? Number(el.subtitleOutline.value) : undefined,
      subtitleMaxLines: el.subtitleMaxLines ? Number(el.subtitleMaxLines.value) : undefined
    }
    if (mod) return mod.normalize(raw)
    return {
      inlineFontSize: 15,
      subtitleBackgroundOpacity: 0,
      subtitleOutline: 0,
      subtitleMaxLines: 2
    }
  }

  function updateSubtitleStyleLabels() {
    const style = readSubtitleStyleForm()
    if (el.subtitleInlineFontSizeValue) el.subtitleInlineFontSizeValue.textContent = style.inlineFontSize + 'px'
    if (el.subtitleBackgroundOpacityValue) el.subtitleBackgroundOpacityValue.textContent = Math.round(style.subtitleBackgroundOpacity * 100) + '%'
    if (el.subtitleOutlineValue) el.subtitleOutlineValue.textContent = style.subtitleOutline + 'px'
  }

  function updateSubtitleStylePreview() {
    const preview = el.subtitleStylePreview
    if (!preview) return
    const mod = subtitleStyleModule()
    const style = readSubtitleStyleForm()
    const isOverlay = Boolean(el.subtitleDisplayMode && el.subtitleDisplayMode.value === 'overlay')
    const overlayFontSize = el.subtitleOverlayFontSize ? Number(el.subtitleOverlayFontSize.value) || 24 : 24
    const overlayOpacity = el.subtitleOverlayOpacity ? (Number(el.subtitleOverlayOpacity.value) || 85) / 100 : 0.85
    const showOriginal = !el.subtitleShowOriginal || el.subtitleShowOriginal.checked !== false
    preview.classList.toggle('overlay-mode', isOverlay)
    if (mod && typeof mod.previewModel === 'function') {
      const model = mod.previewModel(style, {
        displayMode: isOverlay ? 'overlay' : 'inline',
        overlayFontSize,
        overlayOpacity,
        showOriginal
      })
      mod.applyVars(preview, model.variables)
      if (el.subtitleStylePreviewMeta) el.subtitleStylePreviewMeta.textContent = model.summary
    }
    if (el.subtitlePreviewOriginal) el.subtitlePreviewOriginal.hidden = !showOriginal
  }

  function resetSubtitleStyleForm() {
    const mod = subtitleStyleModule()
    const defaults = mod ? mod.DEFAULTS : { inlineFontSize: 15, subtitleBackgroundOpacity: 0, subtitleOutline: 0, subtitleMaxLines: 2 }
    if (el.subtitleInlineFontSize) el.subtitleInlineFontSize.value = String(defaults.inlineFontSize)
    if (el.subtitleBackgroundOpacity) el.subtitleBackgroundOpacity.value = String(Math.round(defaults.subtitleBackgroundOpacity * 100))
    if (el.subtitleOutline) el.subtitleOutline.value = String(defaults.subtitleOutline)
    if (el.subtitleMaxLines) el.subtitleMaxLines.value = String(defaults.subtitleMaxLines)
    updateSubtitleStyleLabels()
    updateSubtitleStylePreview()
  }

  function applySubtitleStyle() {
    if (!el.subtitleOverlay) return
    const mod = subtitleStyleModule()
    if (!mod) return
    mod.applyVars(el.subtitleOverlay, mod.inlineVars(subtitleConfig))
  }

  function showSubtitleMessage(text, kind) {
    if (!el.subtitleTestResult) return
    el.subtitleTestResult.hidden = false
    el.subtitleTestResult.className = 'sub-test-result' + (kind ? ' ' + kind : '')
    el.subtitleTestResult.textContent = text
  }

  async function exportSubtitleHistory() {
    if (typeof TA.subtitleExportHistory !== 'function') return
    if (!subtitleHistory.length) {
      showSubtitleMessage('暂无可导出的字幕记录：先开启字幕播放一段，再回来导出。', 'error')
      return
    }
    const button = el.subtitleExportBtn
    const originalLabel = button ? button.textContent : ''
    if (button) {
      button.disabled = true
      button.textContent = '导出中…'
    }
    try {
      const format = el.subtitleExportFormat ? el.subtitleExportFormat.value : 'csv'
      const result = await TA.subtitleExportHistory({
        format,
        lines: subtitleHistory.map(record => ({
          startMs: record.startMs,
          endMs: record.endMs,
          language: record.language,
          original: record.original,
          translation: record.translation,
          error: record.error
        }))
      })
      if (result && result.ok) {
        showSubtitleMessage(`已导出 ${result.count || subtitleHistory.length} 条字幕：${result.path || ''}`, 'ok')
      } else if (result && result.canceled) {
        showSubtitleMessage('已取消导出', '')
      } else {
        showSubtitleMessage('导出失败：' + ((result && result.error) || '未知错误'), 'error')
      }
    } catch (error) {
      showSubtitleMessage('导出失败：' + subtitleErrorText(error), 'error')
    } finally {
      if (button) {
        button.disabled = false
        button.textContent = originalLabel
      }
    }
  }

  function updateSubtitleDisplayFields() {
    if (!el.subtitleDisplayMode) return
    const isOverlay = el.subtitleDisplayMode.value === 'overlay'
    if (el.subtitleOverlayOptions) el.subtitleOverlayOptions.hidden = !isOverlay
    updateSubtitleStylePreview()
  }

  function updateTtsFields() {
    const enabled = Boolean(el.subtitleTtsEnabled && el.subtitleTtsEnabled.checked && subtitleTtsGateOpen())
    if (el.subtitleTtsFields) el.subtitleTtsFields.hidden = !enabled
  }

  function updateTtsControlLabels() {
    if (el.subtitleTtsRate && el.subtitleTtsRateValue) {
      const rate = Math.round(Number(el.subtitleTtsRate.value) || 0)
      el.subtitleTtsRateValue.textContent = (rate > 0 ? '+' : '') + rate + '%'
    }
    if (el.subtitleTtsVolume && el.subtitleTtsVolumeValue) {
      const volume = Math.max(0, Math.min(100, Math.round(Number(el.subtitleTtsVolume.value) || 0)))
      el.subtitleTtsVolumeValue.textContent = volume + '%'
    }
  }

  async function refreshTtsVoiceOptions(targetLanguage, selectedVoice, provider) {
    if (!el.subtitleTtsVoice) return
    const lang = targetLanguage || 'zh-Hans'
    const prov = provider || (el.subtitleTtsProvider ? el.subtitleTtsProvider.value : 'edge')
    let voices = []
    if (prov === 'system') {
      try {
        if (window.TVTtsPlayer && typeof window.TVTtsPlayer.listSystemVoices === 'function') {
          voices = window.TVTtsPlayer.listSystemVoices(lang)
        }
      } catch (error) {
        voices = []
      }
    } else {
      try {
        if (typeof TA.ttsVoices === 'function') {
          voices = await TA.ttsVoices(lang)
        } else if (window.TVTtsVoiceFallback && Array.isArray(window.TVTtsVoiceFallback[lang])) {
          voices = window.TVTtsVoiceFallback[lang]
        }
      } catch (error) {
        voices = []
      }
    }
    if (!Array.isArray(voices)) voices = []
    ttsVoiceOptionsCache = { lang, provider: prov, voices }
    el.subtitleTtsVoice.innerHTML = ''
    for (const voice of voices) {
      const option = document.createElement('option')
      option.value = String(voice.id || '')
      option.textContent = String(voice.label || voice.id || '')
      el.subtitleTtsVoice.appendChild(option)
    }
    if (!voices.length && prov === 'system') {
      const option = document.createElement('option')
      option.value = ''
      option.textContent = '系统暂无可用本地音色'
      el.subtitleTtsVoice.appendChild(option)
    }
    const wanted = String(selectedVoice || '')
    if (wanted && voices.some(voice => voice.id === wanted)) {
      el.subtitleTtsVoice.value = wanted
    } else if (voices.length) {
      el.subtitleTtsVoice.value = voices[0].id
    }
  }

  function formatTtsCacheStats(stats) {
    if (!stats || typeof stats !== 'object') return '语音缓存状态不可用'
    const entries = Number(stats.entries || 0)
    const mb = Math.max(0, Number(stats.bytes || 0)) / 1024 / 1024
    const maxMb = Math.max(0, Number(stats.maxBytes || 0)) / 1024 / 1024
    const hits = Number(stats.hits || 0)
    const misses = Number(stats.misses || 0)
    const total = hits + misses
    const rate = total > 0 ? Math.round((Number(stats.hitRate || 0)) * 100) : 0
    const parts = [
      `缓存 ${entries} 句 · ${mb.toFixed(2)}${maxMb ? '/' + maxMb.toFixed(0) : ''} MB`,
      `命中 ${hits}${total ? `（${rate}%）` : ''} · 未命中 ${misses}`
    ]
    if (stats.evictions) parts.push(`淘汰 ${stats.evictions}`)
    return parts.join(' · ')
  }

  async function refreshTtsCacheState(silent) {
    if (!el.subtitleTtsCacheState) return
    if (typeof TA.ttsStats !== 'function') {
      el.subtitleTtsCacheState.textContent = '当前版本不支持语音缓存'
      return
    }
    if (silent !== true) {
      el.subtitleTtsCacheState.textContent = '读取中…'
      el.subtitleTtsCacheState.className = 'sub-engine-state'
    }
    try {
      const stats = await TA.ttsStats()
      el.subtitleTtsCacheState.textContent = formatTtsCacheStats(stats)
      el.subtitleTtsCacheState.className = 'sub-engine-state'
    } catch (error) {
      if (silent === true) return
      el.subtitleTtsCacheState.textContent = '语音缓存状态读取失败：' + subtitleErrorText(error)
      el.subtitleTtsCacheState.className = 'sub-engine-state error'
    }
  }

  async function clearTtsCache() {
    if (typeof TA.ttsClearCache !== 'function') return
    const button = el.subtitleTtsClearCacheBtn
    if (button) button.disabled = true
    try {
      const result = await TA.ttsClearCache()
      if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = `已清空语音缓存（${(result && result.removed) || 0} 句）`
        el.subtitleTtsTestResult.className = 'sub-engine-state ok'
      }
      await refreshTtsCacheState()
    } catch (error) {
      if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = '清空语音缓存失败：' + subtitleErrorText(error)
        el.subtitleTtsTestResult.className = 'sub-engine-state error'
      }
    } finally {
      if (button) button.disabled = false
    }
  }

  function systemTtsSampleText(targetLanguage) {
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

  function testSystemTtsVoice(targetLanguage, voiceId, rate, volume) {
    return new Promise((resolve, reject) => {
      const synth = window.speechSynthesis
      const Utterance = window.SpeechSynthesisUtterance
      if (!synth || typeof synth.speak !== 'function' || typeof Utterance !== 'function') {
        reject(new Error('当前系统不支持本地语音合成'))
        return
      }
      try { synth.cancel() } catch (error) { /* ignore */ }
      const startedAt = Date.now()
      const text = systemTtsSampleText(targetLanguage)
      const utterance = new Utterance(text)
      utterance.lang = window.TVTtsPlayer && typeof window.TVTtsPlayer.systemLangTag === 'function'
        ? window.TVTtsPlayer.systemLangTag(targetLanguage)
        : 'zh-CN'
      const voices = typeof synth.getVoices === 'function' ? Array.from(synth.getVoices() || []) : []
      const wanted = String(voiceId || '')
      const voice = voices.find(item => item.voiceURI === wanted || item.name === wanted)
      if (voice) utterance.voice = voice
      utterance.rate = Math.max(0.5, Math.min(2, 1 + Number(rate || 0) / 100))
      utterance.volume = Math.max(0, Math.min(1, Number(volume === undefined ? 80 : volume) / 100))
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { synth.cancel() } catch (error) { /* ignore */ }
        reject(new Error('本地语音试听超时'))
      }, 8000)
      const done = (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) reject(error)
        else resolve({ ok: true, elapsedMs: Date.now() - startedAt, voice: voice ? voice.name : '', text })
      }
      utterance.onend = () => done(null)
      utterance.onerror = event => {
        const reason = event && event.error ? String(event.error) : '未知错误'
        if (reason === 'canceled' || reason === 'interrupted') return
        done(new Error('系统语音失败: ' + reason))
      }
      try {
        synth.speak(utterance)
      } catch (error) {
        done(error)
      }
    })
  }

  async function testTtsVoice() {
    if (!el.subtitleTtsTestBtn) return
    const provider = el.subtitleTtsProvider ? el.subtitleTtsProvider.value : 'edge'
    const targetLanguage = el.subtitleTargetLanguage ? el.subtitleTargetLanguage.value : 'zh-Hans'
    const voice = el.subtitleTtsVoice ? el.subtitleTtsVoice.value : ''
    const rate = el.subtitleTtsRate ? Number(el.subtitleTtsRate.value) || 0 : 0
    const volume = el.subtitleTtsVolume ? Number(el.subtitleTtsVolume.value) || 0 : 80
    if (provider !== 'system' && typeof TA.ttsTest !== 'function') return
    const button = el.subtitleTtsTestBtn
    const originalLabel = button.textContent
    button.disabled = true
    if (el.subtitleTtsTestResult) {
      el.subtitleTtsTestResult.textContent = provider === 'system' ? '正在调用系统本地语音…' : '正在请求 Edge TTS…'
      el.subtitleTtsTestResult.className = 'sub-engine-state'
    }
    try {
      if (provider === 'system') {
        button.textContent = '播报中…'
        const result = await testSystemTtsVoice(targetLanguage, voice, rate, volume)
        if (el.subtitleTtsTestResult) {
          el.subtitleTtsTestResult.textContent = `试听成功 · 系统本地语音${result.voice ? ' · ' + result.voice : ''} · ${result.elapsedMs || 0}ms`
          el.subtitleTtsTestResult.className = 'sub-engine-state ok'
        }
        return
      }
      button.textContent = '合成中…'
      const result = await TA.ttsTest({ targetLanguage, voice, rate })
      if (result && result.ok) {
        if (el.subtitleTtsTestResult) {
          el.subtitleTtsTestResult.textContent = `试听成功 · ${result.elapsedMs || 0}ms · ${result.cached ? '语料缓存命中' : '已新合成'}`
          el.subtitleTtsTestResult.className = 'sub-engine-state ok'
        }
        try {
          if (window.TVTtsPlayer && typeof window.TVTtsPlayer.buildAudioUrl === 'function') {
            const url = window.TVTtsPlayer.buildAudioUrl(result)
            if (url) {
              if (ttsPreviewAudio) {
                try { ttsPreviewAudio.pause() } catch (error) { /* ignore */ }
              }
              ttsPreviewAudio = new Audio(url)
              ttsPreviewAudio.volume = Math.max(0, Math.min(1, volume / 100))
              ttsPreviewAudio.play().catch(() => {})
            }
          }
        } catch (error) { /* preview playback failure does not invalidate synthesis */ }
      } else if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = '试听失败：' + ((result && result.error) || '未知错误')
        el.subtitleTtsTestResult.className = 'sub-engine-state error'
      }
    } catch (error) {
      if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = '试听失败：' + subtitleErrorText(error)
        el.subtitleTtsTestResult.className = 'sub-engine-state error'
      }
    } finally {
      button.disabled = false
      button.textContent = originalLabel
    }
  }

  function openHistoryEditor() {
    if (!el.historyModal) return
    el.historyModal.hidden = false
    renderHistoryEditor()
  }

  function closeHistoryEditor() {
    if (el.historyModal) el.historyModal.hidden = true
    if (ttsPreviewAudio) {
      try { ttsPreviewAudio.pause() } catch (error) { /* ignore */ }
    }
  }

  function renderHistoryEditor() {
    if (!el.historyEditorList) return
    const total = subtitleHistory.length
    if (el.historyEditorCount) el.historyEditorCount.textContent = total ? `${total} 条记录` : '0 条'
    el.historyEditorList.innerHTML = ''
    if (!total) {
      const empty = document.createElement('div')
      empty.className = 'sub-hint'
      empty.textContent = '暂时没有字幕记录：播放并开启字幕后，再回来校对或导出。'
      el.historyEditorList.appendChild(empty)
      return
    }
    const startIndex = Math.max(0, total - 200)
    const shown = subtitleHistory.slice(startIndex)
    const fragment = document.createDocumentFragment()
    shown.forEach((record, offset) => {
      const index = startIndex + offset
      const row = document.createElement('div')
      row.className = 'history-row'
      row.dataset.index = String(index)
      const meta = document.createElement('div')
      meta.className = 'history-meta'
      const time = document.createElement('span')
      time.textContent = `#${index + 1} · ${formatSubtitleSeconds(record.startMs)} · ${record.language || 'auto'}`
      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'sub-btn history-delete-btn'
      del.textContent = '删除'
      del.addEventListener('click', () => {
        const realIndex = subtitleHistory.findIndex(item => item.id === record.id)
        if (realIndex >= 0) subtitleHistory.splice(realIndex, 1)
        if (subtitleSession) subtitleSession.finals = subtitleHistory.length
        updateSubtitleLatencyUI()
        renderHistoryEditor()
      })
      meta.appendChild(time)
      meta.appendChild(del)
      const originalField = document.createElement('textarea')
      originalField.className = 'sub-input history-textarea'
      originalField.rows = 1
      originalField.placeholder = '原文'
      originalField.value = record.original || ''
      originalField.addEventListener('input', () => {
        const target = subtitleHistory.find(item => item.id === record.id)
        if (target) target.original = originalField.value
      })
      const translationField = document.createElement('textarea')
      translationField.className = 'sub-input history-textarea'
      translationField.rows = 1
      translationField.placeholder = '译文（导出内容以译文为准）'
      translationField.value = record.translation || ''
      translationField.addEventListener('input', () => {
        const target = subtitleHistory.find(item => item.id === record.id)
        if (target) target.translation = translationField.value
      })
      row.appendChild(meta)
      row.appendChild(originalField)
      row.appendChild(translationField)
      fragment.appendChild(row)
    })
    el.historyEditorList.appendChild(fragment)
  }

  function updateSubtitleEngineFields() {
    if (!el.subtitleExternalAsrFields || !el.subtitleEngine) return
    const nonWindows = Boolean(TA.platform && TA.platform !== 'win32')
    if (el.subtitleCrossPlatformFields) el.subtitleCrossPlatformFields.hidden = !nonWindows
    if (nonWindows) el.subtitleEngine.value = 'external'
    el.subtitleExternalAsrFields.hidden = el.subtitleEngine.value !== 'external'
  }

  function fillSubtitleModal() {
    el.subtitleBaseUrl.value = subtitleConfig.baseUrl || ''
    el.subtitleModel.value = subtitleConfig.model || ''
    el.subtitleApiKey.value = subtitleConfig.apiKey || ''
    if (el.subtitleExternalAsrUrl) el.subtitleExternalAsrUrl.value = subtitleConfig.externalAsrUrl || ''
    if (el.subtitleExternalAsrModel) el.subtitleExternalAsrModel.value = subtitleConfig.externalAsrModel || 'Qwen3-ASR-0.6B'
    if (el.subtitleExternalAsrApiKey) el.subtitleExternalAsrApiKey.value = subtitleConfig.externalAsrApiKey || ''
    if (el.subtitleAsrTestResult) {
      el.subtitleAsrTestResult.hidden = true
      el.subtitleAsrTestResult.textContent = ''
      el.subtitleAsrTestResult.className = 'sub-test-result'
    }
    lastAsrTestResult = null
    if (el.subtitleAsrDiagStatus) {
      el.subtitleAsrDiagStatus.textContent = ''
      el.subtitleAsrDiagStatus.classList.remove('error')
    }
    const language = subtitleConfig.sourceLanguage || 'auto'
    const exists = Array.from(el.subtitleLanguage.options).some(option => option.value === language)
    if (!exists && language) {
      const option = document.createElement('option')
      option.value = language
      option.textContent = language
      el.subtitleLanguage.appendChild(option)
    }
    el.subtitleLanguage.value = language
    if (el.subtitleEngine) {
      const nonWindows = Boolean(TA.platform && TA.platform !== 'win32')
      if (nonWindows) {
        for (const option of el.subtitleEngine.options) {
          if (option.value !== 'external') option.disabled = true
        }
        el.subtitleEngine.value = 'external'
      } else {
        const engine = subtitleConfig.engine || 'auto'
        const hasEngine = Array.from(el.subtitleEngine.options).some(option => option.value === engine)
        el.subtitleEngine.value = hasEngine ? engine : 'auto'
      }
    }
    if (el.subtitleCrossPlatformCapture) {
      el.subtitleCrossPlatformCapture.checked = subtitleConfig.crossPlatformCapture === true
    }
    updateSubtitleEngineFields()
    if (el.subtitlePreviewMode) {
      const previewMode = subtitleConfig.previewMode || 'early'
      const hasMode = Array.from(el.subtitlePreviewMode.options).some(option => option.value === previewMode)
      el.subtitlePreviewMode.value = hasMode ? previewMode : 'early'
    }
    if (el.subtitleDictionaryEnabled) el.subtitleDictionaryEnabled.checked = subtitleConfig.dictionaryEnabled !== false
    const targetLanguage = subtitleConfig.targetLanguage || 'zh-Hans'
    if (el.subtitleTargetLanguage) {
      const hasTarget = Array.from(el.subtitleTargetLanguage.options).some(option => option.value === targetLanguage)
      el.subtitleTargetLanguage.value = hasTarget ? targetLanguage : 'zh-Hans'
    }
    if (el.subtitleTtsEnabled) {
      const gate = subtitleTtsGateOpen()
      const provider = subtitleConfig.ttsProvider === 'system' ? 'system' : 'edge'
      if (el.subtitleTtsProvider) el.subtitleTtsProvider.value = provider
      el.subtitleTtsEnabled.disabled = !gate
      el.subtitleTtsEnabled.checked = gate && subtitleConfig.ttsEnabled === true
      if (el.subtitleTtsGateHint) el.subtitleTtsGateHint.hidden = gate
      updateTtsFields()
      if (el.subtitleTtsRate) {
        const rate = Number(subtitleConfig.ttsRate)
        el.subtitleTtsRate.value = String(Number.isFinite(rate) ? Math.max(-50, Math.min(50, Math.round(rate))) : 0)
      }
      if (el.subtitleTtsVolume) {
        const volume = Number(subtitleConfig.ttsVolume)
        el.subtitleTtsVolume.value = String(Number.isFinite(volume) ? Math.max(0, Math.min(100, Math.round(volume))) : 80)
      }
      updateTtsControlLabels()
      updateVolumeUI()
      void refreshTtsVoiceOptions(targetLanguage, subtitleConfig.ttsVoice || '', provider)
      void refreshTtsCacheState(true)
      if (el.subtitleTtsTestResult) {
        el.subtitleTtsTestResult.textContent = '—'
        el.subtitleTtsTestResult.className = 'sub-engine-state'
      }
    }
    el.subtitleShowOriginal.checked = subtitleConfig.showOriginal !== false
    if (el.subtitleDisplayMode) {
      const mode = subtitleConfig.displayMode === 'overlay' || subtitleConfig.overlayEnabled === true ? 'overlay' : 'inline'
      el.subtitleDisplayMode.value = mode
    }
    updateSubtitleDisplayFields()
    if (el.subtitleOverlayFontSize) {
      const size = Number(subtitleConfig.overlayFontSize)
      el.subtitleOverlayFontSize.value = String(Number.isFinite(size) ? Math.max(14, Math.min(40, Math.round(size))) : 24)
    }
    if (el.subtitleOverlayOpacity) {
      const opacity = Number(subtitleConfig.overlayOpacity)
      const percent = Number.isFinite(opacity) ? Math.round(Math.max(0.3, Math.min(1, opacity)) * 100) : 85
      el.subtitleOverlayOpacity.value = String(percent)
    }
    const styleConfig = subtitleConfig
    if (el.subtitleInlineFontSize) el.subtitleInlineFontSize.value = String(Math.max(12, Math.min(32, Math.round(Number(styleConfig.inlineFontSize) || 15))))
    if (el.subtitleBackgroundOpacity) {
      const bg = Number(styleConfig.subtitleBackgroundOpacity)
      el.subtitleBackgroundOpacity.value = String(Number.isFinite(bg) ? Math.round(Math.max(0, Math.min(0.9, bg)) * 100) : 0)
    }
    if (el.subtitleOutline) {
      const outline = Number(styleConfig.subtitleOutline)
      el.subtitleOutline.value = String(Number.isFinite(outline) ? Math.max(0, Math.min(4, outline)) : 0)
    }
    if (el.subtitleMaxLines) {
      const lines = Number(styleConfig.subtitleMaxLines)
      el.subtitleMaxLines.value = String(Number.isFinite(lines) ? Math.max(1, Math.min(3, Math.round(lines))) : 2)
    }
    updateSubtitleStyleLabels()
    updateOverlayControlLabels()
    updateSubtitleLatencyUI()
    if (el.subtitleCacheBackend) {
      const backend = subtitleConfig.cacheBackend || 'sqlite'
      const hasBackend = Array.from(el.subtitleCacheBackend.options).some(option => option.value === backend)
      el.subtitleCacheBackend.value = hasBackend ? backend : 'sqlite'
    }
    if (el.subtitleRedisUrl) el.subtitleRedisUrl.value = subtitleConfig.redisUrl || ''
    el.subtitleTestResult.hidden = true
    el.subtitleTestResult.textContent = ''
    el.subtitleTestResult.className = 'sub-test-result'
    refreshSubtitleCacheState()
    updateSubtitleUI()
  }

  function formatSubtitleCacheStats(stats) {
    if (!stats || typeof stats !== 'object') return '缓存状态不可用'
    const names = { sqlite: 'SQLite 本地持久化', memory: '仅内存', redis: 'Redis 共享' }
    const backend = stats.backend || 'sqlite'
    const effective = stats.effective || backend
    let label = names[backend] || backend
    if (effective !== backend) label += `（当前回退：${names[effective] || effective}）`
    const hits = stats.hits || {}
    const parts = [`内存 ${stats.memoryEntries || 0} 条`]
    if (stats.sqlite) {
      const mb = Math.max(0, Number(stats.sqlite.fileBytes || 0)) / 1024 / 1024
      parts.push(`磁盘 ${stats.sqlite.entries || 0} 条 · ${mb.toFixed(2)} MB`)
      const cumulativeHits = Number(stats.sqlite.cumulativeHits || 0)
      const hitRows = Number(stats.sqlite.hitRows || 0)
      if (cumulativeHits > 0) parts.push(`磁盘累计命中 ${cumulativeHits} 次 / ${hitRows} 条`)
    }
    if (backend === 'redis') {
      if (stats.redis && stats.redis.connected) parts.push('Redis 已连接')
      else {
        const detail = stats.redis && stats.redis.error ? '：' + String(stats.redis.error).slice(0, 80) : ''
        parts.push('Redis 未连接（回退本地）' + detail)
      }
    }
    const totalHits = Number(hits.memory || 0) + Number(hits.sqlite || 0) + Number(hits.redis || 0)
    let hitText = `内存 ${hits.memory || 0} / 磁盘 ${hits.sqlite || 0}`
    if (hits.redis) hitText += ` / Redis ${hits.redis}`
    parts.push(`命中 ${totalHits}（${hitText}）· 未命中 ${stats.misses || 0}`)
    const dict = stats.dictionary
    if (dict && typeof dict === 'object') {
      if (dict.enabled === false) {
        parts.push('短语包已关闭')
      } else {
        const dictHits = dict.hits || {}
        const dictTotal = Number(dictHits.exact || 0) + Number(dictHits.fuzzy || 0)
        let dictText = `短语包 ${dict.phrases || 0} 条 · 命中 ${dictTotal}（精确 ${dictHits.exact || 0}`
        if (dictHits.fuzzy) dictText += ` / 近似 ${dictHits.fuzzy}`
        dictText += '）'
        if (dict.glossary) dictText += ` · 术语 ${dict.glossary} 条`
        parts.push(dictText)
      }
    }
    if (stats.smartTurn && typeof stats.smartTurn === 'object') {
      parts.push(stats.smartTurn.ready ? '语义断句 Smart Turn 已就绪' : '语义断句 文本规则')
    }
    return `${label} · ${parts.join(' · ')}`
  }

  async function refreshSubtitleCacheState(silent) {
    if (!el.subtitleCacheState || typeof TA.subtitleCacheStats !== 'function') return
    if (silent !== true) {
      el.subtitleCacheState.textContent = '读取中…'
      el.subtitleCacheState.className = 'sub-engine-state'
    }
    void refreshTtsCacheState(true)
    try {
      const stats = await TA.subtitleCacheStats()
      el.subtitleCacheState.textContent = formatSubtitleCacheStats(stats)
      el.subtitleCacheState.className = 'sub-engine-state'
    } catch (error) {
      if (silent === true) return
      el.subtitleCacheState.textContent = '缓存状态读取失败：' + subtitleErrorText(error)
      el.subtitleCacheState.className = 'sub-engine-state error'
    }
  }

  function startSubtitleCachePolling() {
    stopSubtitleCachePolling()
    subtitleCachePollTimer = setInterval(() => {
      if (el.subtitleModal && !el.subtitleModal.hidden) void refreshSubtitleCacheState(true)
    }, 2000)
  }

  function stopSubtitleCachePolling() {
    if (subtitleCachePollTimer) {
      clearInterval(subtitleCachePollTimer)
      subtitleCachePollTimer = null
    }
  }

  async function clearSubtitleCache() {
    if (typeof TA.subtitleClearCache !== 'function') return
    const button = el.subtitleCacheClearBtn
    if (button) button.disabled = true
    try {
      const result = await TA.subtitleClearCache()
      el.subtitleTestResult.hidden = false
      el.subtitleTestResult.className = 'sub-test-result ok'
      const parts = []
      if (result && result.sqliteRemoved) parts.push(`磁盘 ${result.sqliteRemoved} 条`)
      if (result && result.redisRemoved) parts.push(`Redis ${result.redisRemoved} 条`)
      el.subtitleTestResult.textContent = '已清空翻译缓存' + (parts.length ? `（${parts.join('，')}）` : '')
      await refreshSubtitleCacheState()
    } catch (error) {
      el.subtitleTestResult.hidden = false
      el.subtitleTestResult.className = 'sub-test-result error'
      el.subtitleTestResult.textContent = '清空缓存失败：' + subtitleErrorText(error)
    } finally {
      if (button) button.disabled = false
    }
  }

  function openSubtitleSettings() {
    if (!canUseSubtitles()) return
    const show = () => {
      el.subtitleModal.hidden = false
      startSubtitleCachePolling()
    }
    TA.subtitleGetConfig().then(config => {
      if (config && typeof config === 'object') subtitleConfig = Object.assign({}, subtitleConfig, config)
      fillSubtitleModal()
      show()
    }).catch(() => {
      fillSubtitleModal()
      show()
    })
  }

  function closeSubtitleSettings() {
    stopSubtitleCachePolling()
    el.subtitleModal.hidden = true
  }

  async function saveSubtitleSettings() {
    if (!canUseSubtitles()) return
    const patch = {
      baseUrl: el.subtitleBaseUrl.value.trim(),
      model: el.subtitleModel.value.trim(),
      apiKey: el.subtitleApiKey.value.trim(),
      sourceLanguage: el.subtitleLanguage.value,
      targetLanguage: el.subtitleTargetLanguage ? el.subtitleTargetLanguage.value : 'zh-Hans',
      ttsEnabled: subtitleTtsGateOpen() && Boolean(el.subtitleTtsEnabled && el.subtitleTtsEnabled.checked),
      ttsProvider: el.subtitleTtsProvider && el.subtitleTtsProvider.value === 'system' ? 'system' : 'edge',
      ttsVoice: el.subtitleTtsVoice ? el.subtitleTtsVoice.value : '',
      ttsRate: el.subtitleTtsRate ? Number(el.subtitleTtsRate.value) || 0 : 0,
      ttsVolume: el.subtitleTtsVolume ? Number(el.subtitleTtsVolume.value) || 0 : 80,
      engine: el.subtitleEngine ? el.subtitleEngine.value : 'auto',
      crossPlatformCapture: Boolean(el.subtitleCrossPlatformCapture && el.subtitleCrossPlatformCapture.checked),
      externalAsrUrl: el.subtitleExternalAsrUrl ? el.subtitleExternalAsrUrl.value.trim() : '',
      externalAsrModel: el.subtitleExternalAsrModel ? el.subtitleExternalAsrModel.value.trim() : '',
      externalAsrApiKey: el.subtitleExternalAsrApiKey ? el.subtitleExternalAsrApiKey.value.trim() : '',
      showOriginal: el.subtitleShowOriginal.checked,
      previewMode: el.subtitlePreviewMode ? el.subtitlePreviewMode.value : 'early',
      dictionaryEnabled: el.subtitleDictionaryEnabled ? el.subtitleDictionaryEnabled.checked : true,
      displayMode: el.subtitleDisplayMode ? el.subtitleDisplayMode.value : 'inline',
      overlayEnabled: Boolean(el.subtitleDisplayMode && el.subtitleDisplayMode.value === 'overlay'),
      overlayFontSize: el.subtitleOverlayFontSize ? (Number(el.subtitleOverlayFontSize.value) || 24) : 24,
      overlayOpacity: el.subtitleOverlayOpacity ? (Number(el.subtitleOverlayOpacity.value) || 85) / 100 : 0.85,
      inlineFontSize: el.subtitleInlineFontSize ? (Number(el.subtitleInlineFontSize.value) || 15) : 15,
      subtitleBackgroundOpacity: el.subtitleBackgroundOpacity ? (Number(el.subtitleBackgroundOpacity.value) || 0) / 100 : 0,
      subtitleOutline: el.subtitleOutline ? (Number(el.subtitleOutline.value) || 0) : 0,
      subtitleMaxLines: el.subtitleMaxLines ? (Number(el.subtitleMaxLines.value) || 2) : 2,
      cacheBackend: el.subtitleCacheBackend ? el.subtitleCacheBackend.value : 'sqlite',
      redisUrl: el.subtitleRedisUrl ? el.subtitleRedisUrl.value.trim() : ''
    }
    try {
      const saved = await TA.subtitleSetConfig(patch)
      if (saved && typeof saved === 'object') subtitleConfig = Object.assign({}, subtitleConfig, saved)
      syncTtsConfig()
      closeSubtitleSettings()
      updateSubtitleUI()
    } catch (error) {
      el.subtitleTestResult.hidden = false
      el.subtitleTestResult.className = 'sub-test-result error'
      el.subtitleTestResult.textContent = '保存失败：' + subtitleErrorText(error)
    }
  }

  async function testSubtitleSettings() {
    if (!canUseSubtitles()) return
    const button = el.subtitleTestBtn
    const originalLabel = button.textContent
    button.disabled = true
    button.textContent = '测试中…'
    el.subtitleTestResult.hidden = false
    el.subtitleTestResult.className = 'sub-test-result'
    el.subtitleTestResult.textContent = '正在请求翻译接口…'
    try {
      const result = await TA.subtitleTest({
        baseUrl: el.subtitleBaseUrl.value.trim(),
        model: el.subtitleModel.value.trim(),
        apiKey: el.subtitleApiKey.value.trim()
      })
      if (result && result.ok) {
        el.subtitleTestResult.className = 'sub-test-result ok'
        el.subtitleTestResult.textContent = `连接成功 · ${result.ms}ms · ${result.translation || ''}`
      } else {
        el.subtitleTestResult.className = 'sub-test-result error'
        el.subtitleTestResult.textContent = '连接失败：' + ((result && result.error) || '未知错误')
      }
    } catch (error) {
      el.subtitleTestResult.className = 'sub-test-result error'
      el.subtitleTestResult.textContent = '连接失败：' + subtitleErrorText(error)
    } finally {
      button.disabled = false
      button.textContent = originalLabel
    }
  }

  function sanitizeAsrResultForDiag(result) {
    if (!result || typeof result !== 'object') return null
    return {
      ok: result.ok === true,
      ms: Number(result.ms) || 0,
      endpoint: US.redactUrl(result.endpoint || ''),
      model: String(result.model || '').slice(0, 160),
      authConfigured: result.authConfigured === true,
      timeoutMs: Number(result.timeoutMs) || 0,
      httpStatus: Number(result.httpStatus) || 0,
      contentType: String(result.contentType || '').slice(0, 120),
      responseBytes: Number(result.responseBytes) || 0,
      requestBytes: Number(result.requestBytes) || 0,
      text: US.redactText(String(result.text || '')).slice(0, 200),
      language: String(result.language || '').slice(0, 32),
      emptyTranscript: result.emptyTranscript === true,
      errorKind: String(result.errorKind || '').slice(0, 40),
      hint: US.redactText(String(result.hint || '')).slice(0, 200),
      error: US.redactText(String(result.error || '')).slice(0, 300)
    }
  }

  async function collectAsrDiagnostics() {
    let version = ''
    try { version = await TA.appVersion() } catch (error) { version = '' }
    return {
      generatedAt: new Date().toISOString(),
      version,
      platform: (TA && TA.platform) || '',
      engine: subtitleConfig.engine || 'auto',
      sourceLanguage: subtitleConfig.sourceLanguage || 'auto',
      endpoint: US.redactUrl(subtitleConfig.externalAsrUrl || ''),
      model: subtitleConfig.externalAsrModel || 'Qwen3-ASR-0.6B',
      apiKeyConfigured: Boolean(subtitleConfig.externalAsrApiKey),
      crossPlatformCapture: subtitleConfig.crossPlatformCapture === true,
      timeoutMs: 12000,
      lastTest: lastAsrTestResult
    }
  }

  async function copyAsrDiagnostics() {
    try {
      const diagnostics = await collectAsrDiagnostics()
      await TA.clipboardWrite(JSON.stringify(diagnostics, null, 2))
      if (el.subtitleAsrDiagStatus) {
        el.subtitleAsrDiagStatus.className = 'sub-hint'
        el.subtitleAsrDiagStatus.textContent = '已复制脱敏 ASR 诊断信息（不含 API Key 与查询参数）'
      }
      return diagnostics
    } catch (error) {
      if (el.subtitleAsrDiagStatus) {
        el.subtitleAsrDiagStatus.className = 'sub-hint error'
        el.subtitleAsrDiagStatus.textContent = '复制 ASR 诊断失败：' + US.redactText(String((error && error.message) || error))
      }
      return null
    }
  }

  async function testExternalAsrSettings() {
    if (!canUseSubtitles()) return
    const button = el.subtitleTestAsrBtn
    if (!button || !el.subtitleAsrTestResult) return
    const originalLabel = button.textContent
    button.disabled = true
    button.textContent = '测试中…'
    lastAsrTestResult = null
    if (el.subtitleAsrDiagStatus) {
      el.subtitleAsrDiagStatus.textContent = ''
      el.subtitleAsrDiagStatus.classList.remove('error')
    }
    el.subtitleAsrTestResult.hidden = false
    el.subtitleAsrTestResult.className = 'sub-test-result'
    el.subtitleAsrTestResult.textContent = '正在请求外置 ASR 接口…'
    try {
      if (typeof TA.subtitleTestAsr !== 'function') {
        throw new Error('当前版本不支持外置 ASR 连接测试')
      }
      const result = await TA.subtitleTestAsr({
        engine: 'external',
        sourceLanguage: el.subtitleLanguage ? el.subtitleLanguage.value : 'auto',
        externalAsrUrl: el.subtitleExternalAsrUrl ? el.subtitleExternalAsrUrl.value.trim() : '',
        externalAsrModel: el.subtitleExternalAsrModel ? el.subtitleExternalAsrModel.value.trim() : '',
        externalAsrApiKey: el.subtitleExternalAsrApiKey ? el.subtitleExternalAsrApiKey.value.trim() : ''
      })
      lastAsrTestResult = sanitizeAsrResultForDiag(result)
      if (result && result.ok) {
        const transcript = result.text
          ? ` · 识别返回：${US.redactText(result.text.slice(0, 80))}`
          : ' · 识别返回：空文本（接口可达，测试音未识别出文本属正常）'
        const status = result.httpStatus ? `HTTP ${result.httpStatus} · ` : ''
        const endpoint = result.endpoint ? ` · ${result.endpoint}` : ''
        el.subtitleAsrTestResult.className = 'sub-test-result ok'
        el.subtitleAsrTestResult.textContent = `连接成功 · ${status}${result.ms}ms · ${result.model || 'ASR'}${transcript}${endpoint}`
      } else {
        const http = result && result.httpStatus ? `（HTTP ${result.httpStatus}）` : ''
        const kind = result && result.errorKind ? `[${result.errorKind}] ` : ''
        const hint = result && result.hint ? ` · ${result.hint}` : ''
        el.subtitleAsrTestResult.className = 'sub-test-result error'
        el.subtitleAsrTestResult.textContent = '连接失败' + http + '：' + kind + US.redactText((result && result.error) || '未知错误') + hint
      }
      if (el.subtitleAsrDiagStatus) {
        el.subtitleAsrDiagStatus.className = 'sub-hint'
        el.subtitleAsrDiagStatus.textContent = '已记录本次测试的脱敏诊断，可点「复制 ASR 诊断」。'
      }
    } catch (error) {
      lastAsrTestResult = sanitizeAsrResultForDiag({ ok: false, error: String((error && error.message) || error), errorKind: 'client' })
      el.subtitleAsrTestResult.className = 'sub-test-result error'
      el.subtitleAsrTestResult.textContent = '连接失败：' + subtitleErrorText(error)
    } finally {
      button.disabled = false
      button.textContent = originalLabel
    }
  }

  // ---------------------------------------------------------------------- PiP
  let pipPos = null // { left, top } relative to the map pane, null = docked bottom-right
  let pipDrag = null

  function setPipExpanded(expanded) {
    const next = Boolean(expanded)
    if (S.pipExpanded === next) return
    S.pipExpanded = next
    el.videoPip.classList.toggle('expanded', S.pipExpanded)
    requestAnimationFrame(fitExpandedSubtitles)
    if (S.pipExpanded) {
      el.pipExpandBtn.innerHTML = I.svg('collapse', 13)
      el.pipExpandBtn.title = 'Restore video'
      el.pipExpandBtn.setAttribute('aria-label', 'Restore video')
    } else {
      el.pipExpandBtn.innerHTML = I.svg('expand', 13)
      el.pipExpandBtn.title = 'Expand video'
      el.pipExpandBtn.setAttribute('aria-label', 'Expand video')
      applyPipPosition()
    }
  }

  function applyPipPosition() {
    if (S.pipExpanded || el.videoPip.hidden) return
    if (!pipPos) {
      el.videoPip.style.left = ''
      el.videoPip.style.top = ''
      el.videoPip.style.right = ''
      el.videoPip.style.bottom = ''
      return
    }
    const pane = el.mapPane.getBoundingClientRect()
    const rect = el.videoPip.getBoundingClientRect()
    const maxLeft = Math.max(0, pane.width - rect.width)
    const maxTop = Math.max(0, pane.height - rect.height)
    pipPos.left = Math.max(0, Math.min(maxLeft, pipPos.left))
    pipPos.top = Math.max(0, Math.min(maxTop, pipPos.top))
    el.videoPip.style.left = pipPos.left + 'px'
    el.videoPip.style.top = pipPos.top + 'px'
    el.videoPip.style.right = 'auto'
    el.videoPip.style.bottom = 'auto'
  }

  function startPipDrag(event) {
      if (event.button !== 0 || S.pipExpanded) return
      if (event.target.closest('button')) return
      const pane = el.mapPane.getBoundingClientRect()
      const rect = el.videoPip.getBoundingClientRect()
      pipDrag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        left: rect.left - pane.left,
        top: rect.top - pane.top,
        paneWidth: pane.width,
        paneHeight: pane.height,
        width: rect.width,
        height: rect.height
      }
      pipPos = { left: pipDrag.left, top: pipDrag.top }
      try { el.pipBar.setPointerCapture(event.pointerId) } catch (error) { /* ignore */ }
      event.preventDefault()
    }

    function bindPipDrag() {
      el.pipBar.addEventListener('pointerdown', startPipDrag)
      // The attached subtitle dock is part of the movable window: dragging it
      // moves the whole PiP (and its position survives channel switches).
      if (el.subtitleOverlay) el.subtitleOverlay.addEventListener('pointerdown', startPipDrag)
      if (el.pipCountryInfo) {
        el.pipCountryInfo.addEventListener('pointerdown', event => {
          if (event.target.closest('button')) return
          event.stopPropagation()
        })
        el.pipCountryInfo.addEventListener('click', event => {
          event.stopPropagation()
          el.pipCountryInfo.classList.toggle('expanded')
        })
      }
    el.pipBar.addEventListener('pointermove', event => {
      if (!pipDrag || pipDrag.pointerId !== event.pointerId) return
      const left = pipDrag.left + (event.clientX - pipDrag.startX)
      const top = pipDrag.top + (event.clientY - pipDrag.startY)
      pipPos = {
        left: Math.max(0, Math.min(pipDrag.paneWidth - pipDrag.width, left)),
        top: Math.max(0, Math.min(pipDrag.paneHeight - pipDrag.height, top))
      }
      applyPipPosition()
    })
    const endPipDrag = event => {
      if (!pipDrag || pipDrag.pointerId !== event.pointerId) return
      pipDrag = null
      try { el.pipBar.releasePointerCapture(event.pointerId) } catch (error) { /* ignore */ }
    }
    el.pipBar.addEventListener('pointerup', endPipDrag)
    el.pipBar.addEventListener('pointercancel', endPipDrag)
    el.pipBar.addEventListener('dblclick', event => {
      if (event.target.closest('button')) return
      setPipExpanded(!S.pipExpanded)
    })
  }

  // -------------------------------------------------------------------- volume
  function applyVolumeToMedia() {
    const volume = Math.max(0, Math.min(1, S.playerVolume / 100))
    video.volume = volume
    video.muted = S.playerMuted === true
  }

  function setPlayerVolume(value) {
    S.playerVolume = Math.max(0, Math.min(100, Math.round(Number(value) || 0)))
    // Dragging the original-audio slider up should audibly restore sound.
    if (S.playerVolume > 0 && S.playerMuted === true) S.playerMuted = false
    applyVolumeToMedia()
    updateVolumeUI()
    clearTimeout(volumeSaveTimer)
    volumeSaveTimer = setTimeout(() => {
      TA.stateSet({ volume: S.playerVolume, muted: S.playerMuted }).catch(() => {})
    }, 150)
    reportStatus()
  }

  function changePlayerVolume(delta) {
    setPlayerVolume(S.playerVolume + delta)
  }

  function toggleMute() {
    if (!S.playerRunning) return
    S.playerMuted = !S.playerMuted
    applyVolumeToMedia()
    updateVolumeUI()
    clearTimeout(volumeSaveTimer)
    volumeSaveTimer = setTimeout(() => {
      TA.stateSet({ volume: S.playerVolume, muted: S.playerMuted }).catch(() => {})
    }, 150)
    reportStatus()
  }

  // ----------------------------------------------------------------- favourites
  function findStation(uuid) {
    const searches = [displayStations(), S.worldStations, S.playlist, S.favorites, S.recent]
    for (const rows of searches) {
      const index = M.indexByUuid(rows, uuid)
      if (index >= 0) return rows[index]
    }
    if (S.playingStation && S.playingStation.uuid === uuid) return S.playingStation
    if (S.lastStation && S.lastStation.uuid === uuid) return S.lastStation
    return null
  }

  function toggleFavorite(uuid) {
    if (!uuid) return
    const index = M.indexByUuid(S.favorites, uuid)
    if (index >= 0) {
      S.favorites = S.favorites.filter(row => row.uuid !== uuid)
    } else {
      const station = findStation(uuid)
      if (!station) return
      S.favorites = [station, ...S.favorites.filter(row => row.uuid !== uuid)].slice(0, 500)
    }
    persistActiveState({ favorites: S.favorites })
    if (S.mode === 'favorites') {
      const rows = S.favorites
      let nextIndex = -1
      if (rows.length > 0) nextIndex = Math.min(Math.max(S.selectedIndex, 0), rows.length - 1)
      setSelection(nextIndex, S.keyboardSelectionVisible)
    }
    renderList()
    updatePlayer()
  }

  // --------------------------------------------------------------- UI updates
  function radioGlowColor(seed) {
    const text = String(seed || '')
    let hash = 0
    for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0
    const hues = [150, 182, 205, 258, 300, 330]
    const hue = hues[hash % hues.length]
    return `hsla(${hue}, 72%, 60%, 0.28)`
  }

  function playerStatusText() {
    if (S.playerError) return S.playerError
    if (S.streamError) return S.streamError + '. Play to retry, or Next.'
    if (!S.playerRunning) return isRadioMode() ? 'Choose a station to begin' : 'Choose a signal to begin'
    const state = S.playerStopped ? 'Stopped' : (S.playerPaused ? 'Paused' : 'Live')
    const queued = S.playlist.length > 1 ? ' · ' + S.playlist.length + (isRadioMode() ? ' stations queued' : ' channels queued') : ''
    const line = currentSourceCount > 1 && !S.playerStopped ? ' · 线路 ' + (currentSourceIndex + 1) + '/' + currentSourceCount : ''
    return state + queued + line
  }

  const REGION_DISPLAY = (() => {
    try { return new Intl.DisplayNames(['zh-Hans'], { type: 'region' }) } catch (error) { return null }
  })()

  function countryDisplayParts(station) {
    const code = String(station && station.countryCode || '').trim().toUpperCase()
    const raw = M.cleanText(station && station.country || '') || code
    let zh = ''
    if (/^[A-Z]{2}$/.test(code) && REGION_DISPLAY) {
      try {
        const value = REGION_DISPLAY.of(code)
        if (value && value !== code) zh = value
      } catch (error) { /* invalid region code */ }
    }
    if (!zh && /[\u3400-\u9fff]/.test(raw)) zh = raw
    const en = raw && raw !== zh && !/[\u3400-\u9fff]/.test(raw) ? raw : ''
    return { zh: zh || raw || code, en, title: [zh || raw, en].filter(Boolean).join(' · ') }
  }

  function updateCountryBadge(station, active) {
    if (!el.pipCountryInfo) return
    if (!active || !station) {
      el.pipCountryInfo.hidden = true
      return
    }
    const parts = countryDisplayParts(station)
    if (!parts.zh) {
      el.pipCountryInfo.hidden = true
      return
    }
    el.pipCountryInfo.hidden = false
    el.pipCountryInfo.dataset.countryCode = String(station.countryCode || '').toUpperCase()
    el.pipCountryInfo.title = parts.title + '（点击放大/还原）'
    if (el.pipCountryZh) el.pipCountryZh.textContent = parts.zh
    if (el.pipCountryEn) {
      el.pipCountryEn.textContent = parts.en
      el.pipCountryEn.hidden = !parts.en
    }
  }

  function updatePlayer() {
    const station = S.playingStation
    const name = station ? M.cleanText(station.name) : ''
    const active = S.playerRunning && !S.playerStopped
    const radioPlaying = Boolean(active && station && station.kind === 'radio')
    updateCountryBadge(station, active)
    el.nowPlaying.textContent = active
      ? (name || (radioPlaying ? 'Unknown station' : 'Unknown channel'))
      : 'Nothing playing'
    el.nowPlaying.classList.toggle('playing', S.playerRunning)

    const status = playerStatusText()
    el.playerStatus.textContent = status
    el.playerStatus.classList.toggle('error', Boolean(S.playerError || S.streamError))

    if (el.radioStage) {
      el.radioStage.hidden = !radioPlaying
      if (radioPlaying) {
        el.radioStageName.textContent = name || 'Live radio'
        const meta = M.stationDetails(station, 3)
        el.radioStageMeta.textContent = meta || [station.country, station.codec].filter(Boolean).join(' · ') || 'Live stream'
        el.radioStageTip.classList.toggle('error', Boolean(S.streamError))
        el.radioStageTip.textContent = S.streamError
          ? S.streamError + ' · 按播放键重试'
          : (canUseSubtitles()
            ? '点上方「字幕」开启实时识别与翻译 · 识别系统正在播放的声音'
            : '收音机直播中 · 实时字幕与翻译目前仅在 Windows 桌面版可用')
        el.radioStageGlow.style.background = radioGlowColor(station.uuid)
        const favicon = artworkSrc(station.favicon)
        if (favicon) {
          if (radioLogoUrl !== favicon) {
            radioLogoUrl = favicon
            el.radioArtImg.hidden = true
            el.radioArtFallback.hidden = false
            el.radioArtImg.onload = () => {
              if (radioLogoUrl !== favicon) return
              el.radioArtImg.hidden = false
              el.radioArtFallback.hidden = true
            }
            el.radioArtImg.onerror = () => {
              if (radioLogoUrl !== favicon) return
              radioLogoUrl = ''
              el.radioArtImg.hidden = true
              el.radioArtFallback.hidden = false
            }
            el.radioArtImg.src = favicon
          }
        } else {
          radioLogoUrl = ''
          el.radioArtImg.onload = null
          el.radioArtImg.onerror = null
          el.radioArtImg.hidden = true
          el.radioArtImg.removeAttribute('src')
          el.radioArtFallback.hidden = false
        }
      }
    }

    // TV and radio stations both use their directory / M3U logo through the
    // same-origin artwork proxy (disk-cached, SSRF-guarded).
    const playerFavicon = station ? artworkSrc(station.favicon) : ''
    if (playerFavicon) {
      if (playerLogoUrl !== playerFavicon) {
        playerLogoUrl = playerFavicon
        el.stationLogo.hidden = true
        el.stationLogoImg.onload = () => { if (playerLogoUrl === playerFavicon) el.stationLogo.hidden = false }
        el.stationLogoImg.onerror = () => {
          if (playerLogoUrl !== playerFavicon) return
          playerLogoUrl = ''
          el.stationLogo.hidden = true
        }
        el.stationLogoImg.src = playerFavicon
      }
    } else {
      playerLogoUrl = ''
      el.stationLogoImg.onload = null
      el.stationLogoImg.onerror = null
      if (el.stationLogoImg.getAttribute('src')) el.stationLogoImg.removeAttribute('src')
      el.stationLogo.hidden = true
    }

    // Favorite button for the playing channel
    const showFav = S.playerRunning && Boolean(S.playingStationUuid)
    el.playingFavBtn.hidden = !showFav
    if (showFav) {
      const fav = isFavorite(S.playingStationUuid)
      el.playingFavBtn.innerHTML = I.svg(fav ? 'starFull' : 'star', 15)
      el.playingFavBtn.classList.toggle('fav', fav)
      el.playingFavBtn.title = fav ? 'Remove playing channel from favorites' : 'Add playing channel to favorites'
    }

    // Transport controls
    const playingNow = S.playerRunning && !S.playerStopped && !S.playerPaused && !S.streamError
    el.prevBtn.disabled = !S.playerRunning
    el.nextBtn.disabled = !S.playerRunning
    el.stopBtn.disabled = !S.playerRunning || S.playerStopped
    el.playBtn.innerHTML = I.svg(playingNow ? 'pause' : 'play', 16)
    el.playBtn.title = S.streamError ? 'Retry channel'
      : (playingNow ? 'Pause' : 'Play')
    el.muteBtn.disabled = !S.playerRunning
    updateVolumeUI()

    // Floating video window
    const pipVisible = S.playerRunning && !S.playerStopped
    el.videoPip.hidden = !pipVisible
    if (pipVisible) {
      el.pipTitle.textContent = name || 'Unknown channel'
      if (S.streamError) {
        el.pipMessage.hidden = false
        el.pipMessage.textContent = S.streamError + ' · 按播放键重试'
      } else {
        el.pipMessage.hidden = true
      }
    }
    updateEpgLine()
    updateYouTubeButtons()
  }

  function updateVolumeUI() {
    const volume = S.playerVolume
    const percent = volume + '%'
    el.volumeFill.style.width = percent
    el.volumeKnob.style.left = percent
    el.volumePct.textContent = percent
    el.volumeSlider.setAttribute('aria-valuenow', String(volume))
    const width = el.volumeSlider.clientWidth || 1
    const knobX = Math.max(14, Math.min(width - 14, width * volume / 100))
    el.volumePct.style.left = knobX + 'px'
    const mutedLook = S.playerMuted || volume === 0
    el.muteBtn.innerHTML = I.svg(mutedLook ? 'mute' : 'volume', 16)
    el.muteBtn.title = S.playerMuted ? 'Unmute' : 'Mute (M)'
    el.volumeSlider.classList.toggle('disabled', !S.playerRunning)
    if (el.volumeZeroBtn) {
      const isZero = volume === 0
      el.volumeZeroBtn.disabled = !S.playerRunning
      el.volumeZeroBtn.classList.toggle('active', isZero)
      el.volumeZeroBtn.title = isZero ? '原声音量已为 0' : '原声音量直接调到 0'
    }
    if (el.subtitleOriginalVolume) {
      if (document.activeElement !== el.subtitleOriginalVolume) el.subtitleOriginalVolume.value = String(volume)
      if (el.subtitleOriginalVolumeValue) el.subtitleOriginalVolumeValue.textContent = percent
    }
  }

  function reportStatus() {
    TA.sendStatus({
      running: S.playerRunning,
      paused: S.playerPaused,
      stopped: S.playerStopped,
      contentMode: S.contentMode,
      stationName: S.playingStation ? M.cleanText(S.playingStation.name) : '',
      title: '',
      muted: S.playerMuted,
      hasLastStation: Boolean(S.lastStation || S.playingStation || S.selectedStation),
      error: S.streamError || S.playerError
    })
  }

  // ------------------------------------------------------------------ help page
  const CONTROL_SECTIONS = [
    {
      title: 'KEYBOARD',
      controls: [
        { input: '/', action: 'Search' },
        { input: 'TV / RADIO', action: 'Switch source (header)' },
        { input: 'UP / DOWN', action: 'Select channel' },
        { input: 'ENTER', action: 'Play selected channel' },
        { input: 'SPACE', action: 'Play or pause' },
        { input: 'R', action: 'Tune randomly' },
        { input: 'F', action: 'Favorite selected channel' },
        { input: 'M', action: 'Mute or unmute' },
        { input: '+ / -', action: 'Change volume' },
        { input: 'TAB / SHIFT+TAB', action: 'Move focus between controls' },
        { input: 'ENTER / SPACE', action: 'Activate focused control' },
        { input: 'ESC', action: 'Back, clear, or restore video' },
        { input: '?', action: 'Show or hide controls' }
      ]
    },
    {
      title: 'MOUSE AND VIDEO WINDOW',
      controls: [
        { input: 'DRAG / FLICK', action: 'Spin globe' },
        { input: 'GLOBE WHEEL', action: 'Zoom' },
        { input: 'CLICK SIGNAL', action: 'Play channel' },
        { input: 'CLICK COUNTRY', action: 'Browse channels' },
        { input: 'VIDEO TITLE', action: 'Drag video window' },
        { input: 'DOUBLE CLICK', action: 'Enlarge or restore video' },
        { input: 'EXPAND BUTTON', action: 'Enlarge or restore video' },
        { input: 'CLOSE BUTTON', action: 'Stop playback' }
      ]
    }
  ]

  function buildHelp() {
    let html = ''
    const sections = CONTROL_SECTIONS.map(section => ({
      title: section.title,
      controls: section.controls.slice()
    }))
    if (canUseSubtitles()) {
      sections[0].controls.push({ input: 'CTRL+SHIFT+C', action: 'Toggle live Chinese subtitles' })
    }
    for (const section of sections) {
      html += '<div class="help-section"><div class="help-section-title">' + escapeHtml(section.title) + '</div>'
      for (const row of section.controls) {
        html += `<div class="help-row"><div class="help-input">${escapeHtml(row.input)}</div>` +
          `<div class="help-action">${escapeHtml(row.action)}</div></div>`
      }
      html += '</div>'
    }
    el.helpGrid.innerHTML = html
  }

  function toggleControls() {
    S.helpVisible = !S.helpVisible
    el.helpPane.hidden = !S.helpVisible
    el.bodyPane.classList.toggle('hidden', S.helpVisible)
    el.helpBtn.classList.toggle('selected', S.helpVisible)
    el.helpBtn.title = S.helpVisible ? 'Hide controls (?)' : 'Show controls (?)'
    if (S.helpVisible) {
      if (document.activeElement === el.searchInput) el.searchInput.blur()
      updateTooltip()
    } else {
      globe.requestPaint()
    }
  }

  // -------------------------------------------------------------- tray commands
  function handleTrayCommand(command) {
    switch (command) {
      case 'toggle':
        if (S.playerRunning) toggleOrRetry()
        break
      case 'playpause':
        if (S.playerRunning) toggleOrRetry()
        else if (S.selectedStation) playSelected()
        else if (S.lastStation) playStation(S.lastStation, 'results', [S.lastStation])
        break
      case 'stop':
        stopPlayer()
        break
      case 'resume':
        if (S.playerStopped) resumeStopped()
        else if (S.playerRunning && S.playerPaused) resumePaused()
        else if (!S.playerRunning && S.lastStation) playStation(S.lastStation, 'results', [S.lastStation])
        break
      case 'next': stepPlaylist(1); break
      case 'previous': stepPlaylist(-1); break
      case 'random': tuneRandom(); break
      case 'volume-up': changePlayerVolume(5); break
      case 'volume-down': changePlayerVolume(-5); break
      case 'mute': toggleMute(); break
      case 'check-updates': openUpdateModal(true); break
      default: break
    }
  }

  // ----------------------------------------------------------- github updater UI
  let updateUi = {
    phase: 'idle',
    currentVersion: '',
    platform: TA.platform || '',
    arch: '',
    latestVersion: '',
    updateAvailable: false,
    targetLabel: '',
    assetName: '',
    assetSize: 0,
    notes: '',
    received: 0,
    total: 0,
    percent: 0,
    filePath: '',
    message: '',
    error: ''
  }
  let updateModalVisible = false
  let updateAutoCheckTimer = null

  function updatePlatformName() {
    const platform = updateUi.platform || TA.platform || ''
    const arch = updateUi.arch || ''
    let name = 'Desktop'
    if (platform === 'win32') name = 'Windows'
    else if (platform === 'darwin') name = 'macOS'
    else if (platform === 'linux') name = 'Linux'
    else if (platform) name = platform
    return arch ? `${name} ${arch}` : name
  }

  function updateStatusLine(st) {
    switch (st.phase) {
      case 'checking':
        return '正在检查 GitHub 最新版本…'
      case 'available': {
        const parts = [`发现新版本 v${st.latestVersion}（当前 v${st.currentVersion}）`]
        if (st.targetLabel) parts.push(st.targetLabel)
        if (st.assetSize) parts.push(formatUiBytes(st.assetSize))
        return parts.join(' · ')
      }
      case 'up-to-date':
        if (st.latestVersion && st.latestVersion !== st.currentVersion) {
          return `当前版本 v${st.currentVersion} 高于 GitHub 最新 Release v${st.latestVersion}，无需更新`
        }
        return `已是最新版本 v${st.currentVersion}`
      case 'downloading': {
        const percent = Math.max(0, Math.min(100, Math.round(Number(st.percent) || 0)))
        const size = st.total ? ` (${formatUiBytes(st.received)} / ${formatUiBytes(st.total)})` : (st.received ? ` (${formatUiBytes(st.received)})` : '')
        return `正在下载 ${st.assetName || '更新包'}… ${percent}%${size}`
      }
      case 'installing':
        return '下载完成，正在校验并准备安装…'
      case 'restarting':
        return st.message || '正在启动新版本…'
      case 'manual':
        return st.message || '更新包已下载，请按提示手动安装。'
      case 'error':
        return st.error ? `${st.message || '更新失败'}：${st.error}` : (st.message || '更新失败')
      default:
        return '尚未检查更新。点击“检查更新”从 GitHub Release 获取最新版本。'
    }
  }

  function renderUpdateUI() {
    if (!el.updateStatusText) return
    const st = updateUi || {}
    el.updateCurrentVersion.textContent = st.currentVersion ? `v${st.currentVersion}` : '—'
    el.updatePlatformBadge.textContent = updatePlatformName()
    el.updateStatusText.textContent = updateStatusLine(st)
    const busy = ['checking', 'downloading', 'installing', 'restarting'].includes(st.phase)
    const showProgress = ['downloading', 'installing', 'restarting'].includes(st.phase)
    el.updateProgress.hidden = !showProgress
    const indeterminate = st.phase === 'downloading' && !(Number(st.total) > 0)
    el.updateProgress.classList.toggle('indeterminate', indeterminate)
    const percent = st.phase === 'downloading' ? Math.max(0, Math.min(100, Number(st.percent) || 0)) : 100
    el.updateProgressFill.style.width = indeterminate ? '35%' : `${percent}%`
    const notes = String(st.notes || '').trim()
    const showNotes = notes && ['available', 'downloading', 'installing', 'restarting'].includes(st.phase)
    el.updateNotesField.hidden = !showNotes
    el.updateNotes.textContent = showNotes ? notes.slice(0, 4000) : ''
    el.updateCheckBtn.disabled = busy
    el.updateCheckBtn.textContent = st.phase === 'checking' ? '检查中…' : '检查更新'
    el.updateInstallBtn.hidden = !(st.phase === 'available' && st.updateAvailable)
    el.updateInstallBtn.disabled = busy
    el.updateShowFileBtn.hidden = !(st.filePath && ['manual', 'error'].includes(st.phase))
    let resultText = ''
    let resultClass = ''
    if (st.phase === 'error') {
      resultText = st.error ? `${st.message || '更新失败'}：${st.error}` : (st.message || '更新失败')
      resultClass = 'error'
    } else if (st.phase === 'manual') {
      resultText = st.message || '更新包已下载，请手动完成安装。'
      resultClass = 'ok'
    } else if (st.phase === 'restarting') {
      resultText = st.message || '正在启动新版本…'
      resultClass = 'ok'
    }
    el.updateResult.hidden = !resultText
    el.updateResult.textContent = resultText
    el.updateResult.className = 'sub-test-result' + (resultClass ? ' ' + resultClass : '')
    if (el.updateBtn) {
      const hasUpdate = st.phase === 'available' && st.updateAvailable
      el.updateBtn.classList.toggle('has-update', hasUpdate)
      el.updateBtn.classList.toggle('checking', st.phase === 'checking' || st.phase === 'downloading' || st.phase === 'installing')
      const title = hasUpdate ? `发现新版本 v${st.latestVersion}，点击升级` : (busy ? '正在更新…' : '检查更新（GitHub 一键升级）')
      el.updateBtn.title = title
      el.updateBtn.setAttribute('aria-label', title)
    }
  }

  function applyUpdateStatus(status) {
    if (!status || typeof status !== 'object') return
    updateUi = Object.assign({}, updateUi, status)
    renderUpdateUI()
  }

  function openUpdateModal(autoCheck) {
    if (!el.updateModal) return
    el.updateModal.hidden = false
    updateModalVisible = true
    renderUpdateUI()
    if (autoCheck) checkForUpdates(true)
  }

  function closeUpdateModal() {
    if (!el.updateModal) return
    el.updateModal.hidden = true
    updateModalVisible = false
  }

  async function checkForUpdates(showResult) {
    if (!TA || typeof TA.updateCheck !== 'function') {
      if (showResult) {
        applyUpdateStatus({ phase: 'error', message: '当前版本不支持应用内更新', error: '未找到更新接口' })
      }
      return null
    }
    try {
      const result = await TA.updateCheck()
      if (result) applyUpdateStatus(result)
      return result
    } catch (error) {
      if (showResult) {
        applyUpdateStatus({ phase: 'error', message: '检查更新失败', error: String((error && error.message) || error) })
      }
      return null
    }
  }

  async function installUpdate() {
    if (!TA || typeof TA.updateDownloadAndInstall !== 'function') {
      applyUpdateStatus({ phase: 'error', message: '当前版本不支持应用内升级', error: '未找到升级接口' })
      return null
    }
    try {
      const result = await TA.updateDownloadAndInstall()
      if (result && result.state) applyUpdateStatus(result.state)
      else if (result && result.ok === false) {
        applyUpdateStatus({ phase: 'error', message: '升级失败', error: result.error || '' })
      }
      return result
    } catch (error) {
      applyUpdateStatus({ phase: 'error', message: '升级失败', error: String((error && error.message) || error) })
      return null
    }
  }

  function openUpdateRelease() {
    if (TA && typeof TA.updateOpenRelease === 'function') TA.updateOpenRelease().catch(() => {})
  }

  function showUpdateDownloaded() {
    if (TA && typeof TA.updateShowDownloaded === 'function') TA.updateShowDownloaded().catch(() => {})
  }

  // -------------------------------------------------------------------- events
  function bindEvents() {
    // Header
    el.randomBtn.addEventListener('click', event => { tuneRandom(); event.currentTarget.blur() })
    if (el.themeBtn) el.themeBtn.addEventListener('click', event => { openThemeModal(); event.currentTarget.blur() })
    if (el.customSourceBtn) el.customSourceBtn.addEventListener('click', event => { openCustomSourceModal(); event.currentTarget.blur() })
    if (el.updateBtn) el.updateBtn.addEventListener('click', event => { openUpdateModal(true); event.currentTarget.blur() })
    el.helpBtn.addEventListener('click', event => { toggleControls(); event.currentTarget.blur() })
    el.closeBtn.addEventListener('click', event => { event.currentTarget.blur(); TA.windowClose() })

    el.searchInput.addEventListener('input', () => {
      if (!previewSearch(el.searchInput.value)) return
      clearTimeout(searchDebounceTimer)
      searchDebounceTimer = setTimeout(() => {
        if (S.mode !== 'search') return
        const query = el.searchInput.value.trim()
        if (query) startFetch('search', { query, countryCode: resolveCountryCode(query) })
      }, 300)
    })
    el.searchInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        const query = el.searchInput.value.trim()
        if (!query) return
        clearTimeout(searchDebounceTimer)
        search(query)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (el.searchInput.value) showWorld()
        else el.searchInput.blur()
      }
    })

    // Source switch: TV (Famelack) <-> Radio (Radio Browser)
    if (el.sourceSwitch) {
      el.sourceSwitch.addEventListener('click', event => {
        const button = event.target.closest('.source-btn')
        if (!button) return
        switchContentMode(button.dataset.source === 'radio' ? 'radio' : 'tv')
        button.blur()
      })
    }

    // Tabs
    el.tabs.addEventListener('click', event => {
      const button = event.target.closest('.tab-btn')
      if (!button) return
      if (button.dataset.mode === 'favorites') showFavorites()
      else if (button.dataset.mode === 'recent') showRecent()
      else showWorld()
      button.blur()
    })

    // Channel list
    el.stationList.addEventListener('scroll', scheduleListRender, { passive: true })
    el.listRows.addEventListener('click', event => {
      const favButton = event.target.closest('.row-fav')
      const row = event.target.closest('.station-row')
      if (!row) return
      const index = Number(row.dataset.index)
      const rows = displayStations()
      if (!rows[index]) return
      if (favButton) { toggleFavorite(rows[index].uuid); return }
      setSelection(index, false)
      playSelected()
    })
    el.listRows.addEventListener('mouseover', event => {
      const row = event.target.closest('.station-row')
      if (!row) return
      const index = Number(row.dataset.index)
      if (index === S.selectedIndex) return
      const rows = displayStations()
      if (!rows[index]) return
      S.keyboardSelectionVisible = false
      S.selectedIndex = index
      S.selectedStation = rows[index]
      syncRowClasses()
      updateGlobeSelected()
    })

    // Zoom controls
    el.zoomInBtn.addEventListener('click', event => { globe.zoomIn(); event.currentTarget.blur() })
    el.zoomOutBtn.addEventListener('click', event => { globe.zoomOut(); event.currentTarget.blur() })

    // Transport
    el.prevBtn.addEventListener('click', event => { stepPlaylist(-1); event.currentTarget.blur() })
    el.nextBtn.addEventListener('click', event => { stepPlaylist(1); event.currentTarget.blur() })
    el.playBtn.addEventListener('click', event => { toggleOrRetry(); event.currentTarget.blur() })
    el.stopBtn.addEventListener('click', event => { stopPlayer(); event.currentTarget.blur() })
    el.playingFavBtn.addEventListener('click', event => {
      if (S.playingStationUuid) toggleFavorite(S.playingStationUuid)
      event.currentTarget.blur()
    })
    el.muteBtn.addEventListener('click', event => { toggleMute(); event.currentTarget.blur() })

    // Floating video window controls
    el.pipSignInBtn.addEventListener('click', event => {
      event.stopPropagation()
      if (canUseYouTubeLogin()) TA.youtubeLogin().catch(() => {})
      event.currentTarget.blur()
    })
    el.pipOpenBtn.addEventListener('click', event => {
      event.stopPropagation()
      const station = S.playingStation
      const target = station && station.kind === 'radio' ? String(station.homepage || '') : (station && station.url ? String(station.url) : '')
      if (target && /^https?:\/\//i.test(target) && canOpenExternal()) TA.openExternal(target).catch(() => {})
      event.currentTarget.blur()
    })
    el.pipCcBtn.addEventListener('click', event => {
      event.stopPropagation()
      toggleSubtitles()
      event.currentTarget.blur()
    })
    if (el.pipTranslateBtn) el.pipTranslateBtn.addEventListener('click', event => {
      event.stopPropagation()
      toggleSubtitleTranslation()
      event.currentTarget.blur()
    })
    if (el.pipTtsBtn) el.pipTtsBtn.addEventListener('click', event => {
      event.stopPropagation()
      toggleSubtitleTts()
      event.currentTarget.blur()
    })
    if (el.pipSubSettingsBtn) el.pipSubSettingsBtn.addEventListener('click', event => {
      event.stopPropagation()
      openSubtitleSettings()
      event.currentTarget.blur()
    })
    el.pipExpandBtn.addEventListener('click', event => {
      setPipExpanded(!S.pipExpanded)
      event.currentTarget.blur()
    })
    el.pipCloseBtn.addEventListener('click', event => {
      stopPlayer()
      event.currentTarget.blur()
    })
    if (el.subtitleDisplayMode) el.subtitleDisplayMode.addEventListener('change', updateSubtitleDisplayFields)
    if (el.subtitleEngine) el.subtitleEngine.addEventListener('change', updateSubtitleEngineFields)
    el.subtitleModalCloseBtn.addEventListener('click', closeSubtitleSettings)
    el.subtitleCancelBtn.addEventListener('click', closeSubtitleSettings)
    el.subtitleSaveBtn.addEventListener('click', saveSubtitleSettings)
    el.subtitleTestBtn.addEventListener('click', testSubtitleSettings)
    if (el.subtitleTestAsrBtn) el.subtitleTestAsrBtn.addEventListener('click', testExternalAsrSettings)
    if (el.subtitleCopyAsrDiagBtn) el.subtitleCopyAsrDiagBtn.addEventListener('click', () => { copyAsrDiagnostics() })
    if (el.subtitleOverlayFontSize) el.subtitleOverlayFontSize.addEventListener('input', updateOverlayControlLabels)
    if (el.subtitleOverlayOpacity) el.subtitleOverlayOpacity.addEventListener('input', updateOverlayControlLabels)
    const subtitleStyleInputs = [el.subtitleInlineFontSize, el.subtitleBackgroundOpacity, el.subtitleOutline, el.subtitleMaxLines]
    for (const input of subtitleStyleInputs) {
      if (!input) continue
      const onSubtitleStyleInput = () => {
        updateSubtitleStyleLabels()
        updateSubtitleStylePreview()
      }
      input.addEventListener('input', onSubtitleStyleInput)
      input.addEventListener('change', onSubtitleStyleInput)
    }
    if (el.subtitleStyleResetBtn) el.subtitleStyleResetBtn.addEventListener('click', resetSubtitleStyleForm)
    if (el.subtitleShowOriginal) el.subtitleShowOriginal.addEventListener('change', updateSubtitleStylePreview)
    if (el.subtitleExportBtn) el.subtitleExportBtn.addEventListener('click', exportSubtitleHistory)
    if (el.subtitleCacheClearBtn) el.subtitleCacheClearBtn.addEventListener('click', clearSubtitleCache)
    if (el.subtitleTtsEnabled) el.subtitleTtsEnabled.addEventListener('change', updateTtsFields)
    if (el.subtitleTtsProvider) {
      el.subtitleTtsProvider.addEventListener('change', () => {
        const lang = el.subtitleTargetLanguage ? el.subtitleTargetLanguage.value : 'zh-Hans'
        void refreshTtsVoiceOptions(lang, '', el.subtitleTtsProvider.value)
        if (el.subtitleTtsTestResult) {
          el.subtitleTtsTestResult.textContent = '—'
          el.subtitleTtsTestResult.className = 'sub-engine-state'
        }
      })
    }
    if (window.speechSynthesis && typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        if (!el.subtitleModal || el.subtitleModal.hidden) return
        if (el.subtitleTtsProvider && el.subtitleTtsProvider.value === 'system') {
          const lang = el.subtitleTargetLanguage ? el.subtitleTargetLanguage.value : 'zh-Hans'
          const selected = el.subtitleTtsVoice ? el.subtitleTtsVoice.value : ''
          void refreshTtsVoiceOptions(lang, selected, 'system')
        }
      })
    }
    if (el.subtitleOriginalVolume) {
      el.subtitleOriginalVolume.addEventListener('input', () => {
        const value = Math.max(0, Math.min(100, Math.round(Number(el.subtitleOriginalVolume.value) || 0)))
        setPlayerVolume(value)
      })
    }
    if (el.subtitleOriginalZeroBtn) {
      el.subtitleOriginalZeroBtn.addEventListener('click', () => {
        setPlayerVolume(0)
      })
    }
    if (el.volumeZeroBtn) {
      el.volumeZeroBtn.addEventListener('click', () => {
        if (!S.playerRunning) return
        setPlayerVolume(0)
      })
    }
    if (el.subtitleTargetLanguage) {
      el.subtitleTargetLanguage.addEventListener('change', () => {
        const provider = el.subtitleTtsProvider ? el.subtitleTtsProvider.value : 'edge'
        void refreshTtsVoiceOptions(el.subtitleTargetLanguage.value, '', provider)
        if (el.subtitleTtsTestResult) {
          el.subtitleTtsTestResult.textContent = '—'
          el.subtitleTtsTestResult.className = 'sub-engine-state'
        }
      })
    }
    if (el.subtitleTtsRate) el.subtitleTtsRate.addEventListener('input', updateTtsControlLabels)
    if (el.subtitleTtsVolume) el.subtitleTtsVolume.addEventListener('input', updateTtsControlLabels)
    if (el.subtitleTtsTestBtn) el.subtitleTtsTestBtn.addEventListener('click', testTtsVoice)
    if (el.subtitleTtsClearCacheBtn) el.subtitleTtsClearCacheBtn.addEventListener('click', clearTtsCache)
    if (el.subtitleHistoryEditBtn) el.subtitleHistoryEditBtn.addEventListener('click', openHistoryEditor)
    if (el.historyModalCloseBtn) el.historyModalCloseBtn.addEventListener('click', closeHistoryEditor)
    if (el.historyEditorDoneBtn) el.historyEditorDoneBtn.addEventListener('click', closeHistoryEditor)
    if (el.historyEditorClearBtn) {
      el.historyEditorClearBtn.addEventListener('click', () => {
        if (!subtitleHistory.length) return
        if (typeof window.confirm === 'function' && !window.confirm('确定清空本次字幕记录吗？清空后无法恢复（不影响已导出的文件）。')) return
        subtitleHistory = []
        subtitleSession.finals = 0
        updateSubtitleLatencyUI()
        renderHistoryEditor()
      })
    }
    if (el.historyModal) {
      el.historyModal.addEventListener('mousedown', event => {
        if (event.target === el.historyModal) closeHistoryEditor()
      })
    }
    el.subtitleModal.addEventListener('mousedown', event => {
      if (event.target === el.subtitleModal) closeSubtitleSettings()
    })
    if (el.updateModal) {
      el.updateModalCloseBtn.addEventListener('click', closeUpdateModal)
      el.updateCloseBtn.addEventListener('click', closeUpdateModal)
      el.updateCheckBtn.addEventListener('click', () => checkForUpdates(true))
      el.updateInstallBtn.addEventListener('click', () => installUpdate())
      el.updateReleaseBtn.addEventListener('click', openUpdateRelease)
      el.updateShowFileBtn.addEventListener('click', showUpdateDownloaded)
      el.updateModal.addEventListener('mousedown', event => {
        if (event.target === el.updateModal) closeUpdateModal()
      })
    }
    if (el.themeModal) {
      if (el.themeModalCloseBtn) el.themeModalCloseBtn.addEventListener('click', closeThemeModal)
      if (el.themeDoneBtn) el.themeDoneBtn.addEventListener('click', closeThemeModal)
      if (el.themeResetBtn) el.themeResetBtn.addEventListener('click', () => updateAppearance({ preset: '', accent: '', background: '', uiScale: 1 }))
      if (el.themeUiScale) el.themeUiScale.addEventListener('change', () => {
        updateAppearance({ uiScale: Number(el.themeUiScale.value) || 1 })
      })
      if (el.themePresets) el.themePresets.addEventListener('click', event => {
        const button = event.target.closest('.theme-preset')
        if (!button) return
        updateAppearance({ preset: button.dataset.preset || '', accent: '', background: '' })
        button.blur()
      })
      if (el.themeAccentInput) el.themeAccentInput.addEventListener('input', () => {
        updateAppearance({ accent: el.themeAccentInput.value })
      })
      if (el.themeBackgroundInput) el.themeBackgroundInput.addEventListener('input', () => {
        updateAppearance({ background: el.themeBackgroundInput.value })
      })
      if (el.themeAccentReset) el.themeAccentReset.addEventListener('click', () => updateAppearance({ accent: '' }))
      if (el.themeBackgroundReset) el.themeBackgroundReset.addEventListener('click', () => updateAppearance({ background: '' }))
      el.themeModal.addEventListener('mousedown', event => {
        if (event.target === el.themeModal) closeThemeModal()
      })
    }
    if (el.customSourceModal) {
      if (el.customSourceCloseBtn) el.customSourceCloseBtn.addEventListener('click', closeCustomSourceModal)
      if (el.customSourceDoneBtn) el.customSourceDoneBtn.addEventListener('click', closeCustomSourceModal)
      el.customSourceModal.addEventListener('mousedown', event => {
        if (event.target === el.customSourceModal) closeCustomSourceModal()
      })
      if (el.customM3uImportBtn) el.customM3uImportBtn.addEventListener('click', () => {
        const text = el.customM3uText ? el.customM3uText.value : ''
        if (!text.trim()) { setCustomStatus(el.customM3uStatus, '请先粘贴 M3U 内容，或填写地址后点「从 URL 加载」', true); return }
        importCustomM3uText(text, '粘贴内容')
      })
      if (el.customM3uUrlLoadBtn) el.customM3uUrlLoadBtn.addEventListener('click', () => { loadM3uFromUrl() })
      if (el.customM3uClearBtn) el.customM3uClearBtn.addEventListener('click', () => { clearCustomStations() })
      if (el.customEpgLoadBtn) el.customEpgLoadBtn.addEventListener('click', () => {
        loadEpgFromUrl(el.customEpgUrl ? el.customEpgUrl.value : '')
      })
      if (el.customEpgRefreshBtn) el.customEpgRefreshBtn.addEventListener('click', () => { refreshSavedEpg() })
      if (el.customHealthResetBtn) el.customHealthResetBtn.addEventListener('click', () => {
        const total = Object.keys(S.sourceHealth || {}).length
        if (!total) { setCustomStatus(el.customHealthStatus, '当前没有源健康度记录', false); return }
        if (typeof window.confirm === 'function' && !window.confirm(`确认重置全部 ${total} 条源健康度记录？\n重置后冷却中的源会立即恢复可播放（不删除收藏或自定义频道）。`)) return
        S.sourceHealth = SH.resetAll()
        persistSourceHealthSoon()
        renderList(true)
        updateCustomSourceSummary()
      })
      if (el.customCopyDiagBtn) el.customCopyDiagBtn.addEventListener('click', () => { copyCustomDiagnostics() })
      if (el.customProbeCurrentBtn) el.customProbeCurrentBtn.addEventListener('click', () => {
        const current = S.playingStation || S.selectedStation
        if (!current || !current.url) { setCustomStatus(el.customProbeResult, '当前没有选中的频道', true); return }
        el.customProbeUrl.value = current.url
      })
      if (el.customProbeBtn) el.customProbeBtn.addEventListener('click', () => {
        probeCustomUrl(el.customProbeUrl ? el.customProbeUrl.value : '')
      })
    }
    bindPipDrag()

    // Hide broken channel logos once the proxy reports no usable artwork.
    if (el.stationList) {
      el.stationList.addEventListener('error', event => {
        const target = event && event.target
        if (target && target.classList && target.classList.contains('row-logo-img')) {
          if (target.parentNode) target.parentNode.hidden = true
        }
      }, true)
    }

    // Volume slider
    let volumeDragging = false
    const volumeFromEvent = event => {
      const rect = el.volumeSlider.getBoundingClientRect()
      const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
      setPlayerVolume(Math.round(ratio * 100))
    }
    el.volumeSlider.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      volumeDragging = true
      try { el.volumeSlider.setPointerCapture(event.pointerId) } catch (error) { /* ignore */ }
      el.volumeWrap.classList.add('hot')
      volumeFromEvent(event)
      event.preventDefault()
    })
    el.volumeSlider.addEventListener('pointermove', event => {
      if (volumeDragging) volumeFromEvent(event)
    })
    const endVolumeDrag = event => {
      if (!volumeDragging) return
      volumeDragging = false
      try { el.volumeSlider.releasePointerCapture(event.pointerId) } catch (error) { /* ignore */ }
      if (!el.volumeWrap.matches(':hover')) el.volumeWrap.classList.remove('hot')
    }
    el.volumeSlider.addEventListener('pointerup', endVolumeDrag)
    el.volumeSlider.addEventListener('pointercancel', endVolumeDrag)
    el.volumeWrap.addEventListener('mouseenter', () => el.volumeWrap.classList.add('hot'))
    el.volumeWrap.addEventListener('mouseleave', () => { if (!volumeDragging) el.volumeWrap.classList.remove('hot') })
    el.volumeWrap.addEventListener('wheel', event => {
      event.preventDefault()
      changePlayerVolume(event.deltaY < 0 ? 5 : -5)
      el.volumeWrap.classList.add('hot')
    }, { passive: false })
    el.volumeSlider.addEventListener('contextmenu', event => { event.preventDefault(); toggleMute() })

    // Global keyboard shortcuts
    window.addEventListener('keydown', event => {
      if (event.defaultPrevented) return
      if (el.subtitleModal && !el.subtitleModal.hidden) {
        if (event.key === 'Escape') {
          event.preventDefault()
          closeSubtitleSettings()
        }
        return
      }
      if (el.customSourceModal && !el.customSourceModal.hidden) {
        if (event.key === 'Escape') {
          event.preventDefault()
          closeCustomSourceModal()
        }
        return
      }
      if (el.themeModal && !el.themeModal.hidden) {
        if (event.key === 'Escape') {
          event.preventDefault()
          closeThemeModal()
        }
        return
      }
      if (el.updateModal && !el.updateModal.hidden) {
        if (event.key === 'Escape') {
          event.preventDefault()
          closeUpdateModal()
        }
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.key === 'c' || event.key === 'C')) {
        event.preventDefault()
        toggleSubtitles()
        return
      }
      if (event.target === el.searchInput) return
      if (event.target && (event.target.tagName === 'VIDEO' || event.target.tagName === 'IFRAME')) return
      if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'SELECT' || event.target.tagName === 'TEXTAREA')) return
      if (event.ctrlKey || event.altKey || event.metaKey) return
      const key = event.key
      if (S.helpVisible) {
        if (key === 'Escape' || key === '?' || (key === '/' && event.shiftKey)) {
          event.preventDefault()
          toggleControls()
        }
        return
      }
      if (key === 'Escape') {
        event.preventDefault()
        if (S.pipExpanded) { setPipExpanded(false); return }
        TA.windowClose()
        return
      }
      if (key === '?' || (key === '/' && event.shiftKey)) { event.preventDefault(); toggleControls(); return }
      if (key === '/') { event.preventDefault(); el.searchInput.focus(); el.searchInput.select(); return }
      if (key === 'ArrowUp') { event.preventDefault(); moveSelection(-1); return }
      if (key === 'ArrowDown') { event.preventDefault(); moveSelection(1); return }
      if (key === 'Enter') { event.preventDefault(); playSelected(); return }
      if (key === ' ') { event.preventDefault(); if (S.playerRunning) toggleOrRetry(); else playSelected(); return }
      if (key === 'r' || key === 'R') { event.preventDefault(); tuneRandom(); return }
      if (key === '+' || key === '=') { event.preventDefault(); changePlayerVolume(5); return }
      if (key === '-' || key === '_') { event.preventDefault(); changePlayerVolume(-5); return }
      if (key === 'm' || key === 'M') { event.preventDefault(); toggleMute(); return }
      if ((key === 'f' || key === 'F') && S.selectedStation) {
        event.preventDefault()
        toggleFavorite(S.selectedStation.uuid)
      }
    })

    window.addEventListener('resize', () => {
      updateTabMarker()
      updateVolumeUI()
      applyPipPosition()
      requestAnimationFrame(fitExpandedSubtitles)
    })
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { updateTabMarker(); updateVolumeUI(); applyPipPosition() }
    })
  }

  // ----------------------------------------------------------------------- init
  function setupStaticDom() {
    el.randomBtn.innerHTML = I.svg('shuffle', 14)
    if (el.themeBtn) el.themeBtn.innerHTML = I.svg('palette', 15)
    if (el.themeModalCloseBtn) el.themeModalCloseBtn.innerHTML = I.svg('close', 13)
    if (el.customSourceCloseBtn) el.customSourceCloseBtn.innerHTML = I.svg('close', 13)
    el.closeBtn.innerHTML = I.svg('close', 14)
    el.zoomInBtn.innerHTML = I.svg('plus', 14)
    el.zoomOutBtn.innerHTML = I.svg('minus', 14)
    el.prevBtn.innerHTML = I.svg('previous', 15)
    el.nextBtn.innerHTML = I.svg('next', 15)
    el.stopBtn.innerHTML = I.svg('stop', 14)
    el.prevBtn.title = 'Previous channel'
    el.nextBtn.title = 'Next channel'
    el.stopBtn.title = 'Stop'
    el.pipExpandBtn.innerHTML = I.svg('expand', 13)
    el.pipExpandBtn.title = 'Expand video'
    el.pipExpandBtn.setAttribute('aria-label', 'Expand video')
    el.pipCloseBtn.innerHTML = I.svg('close', 13)
    el.pipCloseBtn.title = 'Stop playback'
    el.pipCloseBtn.setAttribute('aria-label', 'Stop playback')
    el.pipOpenBtn.innerHTML = I.svg('external', 13)
    el.pipOpenBtn.title = 'Open in browser (uses your browser login)'
    el.pipOpenBtn.setAttribute('aria-label', 'Open in browser')
    el.pipSubSettingsBtn.innerHTML = I.svg('settings', 15)
    el.pipSubSettingsBtn.title = '实时字幕与识别设置'
    el.pipSubSettingsBtn.setAttribute('aria-label', '字幕设置')
    el.subtitleModalCloseBtn.innerHTML = I.svg('close', 13)
    if (el.updateBtn) el.updateBtn.innerHTML = I.svg('download', 15)
    if (el.updateModalCloseBtn) el.updateModalCloseBtn.innerHTML = I.svg('close', 13)
    updateSubtitleUI()
    renderUpdateUI()
  }

  async function loadMapData() {
    let detailed = null, world = null, names = {}
    try { detailed = await fetch('assets/countries.json').then(r => r.json()) } catch (error) { detailed = null }
    try { world = await fetch('assets/countries-world.json').then(r => r.json()) } catch (error) { world = null }
    try { names = await fetch('assets/country-search.json').then(r => r.json()) } catch (error) { names = {} }
    S.countryNames = names && typeof names === 'object' ? names : {}
    if (detailed && Array.isArray(detailed.features)) S.countries = detailed.features
    else S.fetchError = 'Map data could not be loaded'
    S.worldCountries = world && Array.isArray(world.features) ? world.features : []
    globe.setCountries(S.countries, S.worldCountries)
  }

  function applyInitialState(state) {
    if (!state) return
    const cleanList = rows => Array.isArray(rows) ? rows.filter(row => row && row.uuid && row.name) : []
    S.libraries = {
      tv: {
        worldStations: [],
        favorites: cleanList(state.favorites),
        recent: cleanList(state.recent),
        lastStation: state.lastStation && state.lastStation.uuid ? state.lastStation : null
      },
      radio: {
        worldStations: [],
        favorites: cleanList(state.radioFavorites),
        recent: cleanList(state.radioRecent),
        lastStation: state.lastRadioStation && state.lastRadioStation.uuid ? state.lastRadioStation : null
      }
    }
    S.contentMode = state.contentMode === 'radio' ? 'radio' : 'tv'
    S.customStations = cleanList(state.customStations).map(station => Object.assign({}, station, { custom: true }))
    S.sourceHealth = SH.sanitizeHealthMap(state.sourceHealth)
    S.epgUrl = typeof state.epgUrl === 'string' ? state.epgUrl : ''
    S.appearance = sanitizeAppearance(state.appearance)
    applyAppearance()
    loadLibraryData(S.contentMode)
    if (Number.isFinite(Number(state.volume))) S.playerVolume = Math.max(0, Math.min(100, Math.round(Number(state.volume))))
    S.playerMuted = state.muted === true
    updateModeChrome()
    applyVolumeToMedia()
  }

  async function loadInitialWorld() {
    const radio = isRadioMode()
    const modeAtStart = S.contentMode
    const cacheName = radio ? 'radio-world' : 'world'
    S.mode = 'world'
    S.results = S.worldStations
    updateTabs()
    renderList()
    refreshGlobeStations()
    let cached = null
    try { cached = await TA.cacheRead(cacheName) } catch (error) { cached = null }
    if (S.contentMode !== modeAtStart) return
    if (cached && Array.isArray(cached.data) && cached.data.length > 0) {
      S.worldStations = M.mergeStations(S.worldStations, cached.data, WORLD_LIMIT)
      setStationList('world', S.worldStations, false)
      if (!radio) scheduleWorldExpansion(800)
      let stale = true
      try { stale = await TA.cacheStale(cacheName) } catch (error) { stale = true }
      if (S.contentMode !== modeAtStart) return
      if (stale) startFetch('world')
    } else {
      startFetch('world')
      if (!radio) scheduleWorldExpansion(800)
    }
  }

  async function init() {
    setupStaticDom()
    buildHelp()
    bindEvents()
    initSubtitles()

    let dark = true
    try { dark = await TA.themeGet() } catch (error) { dark = true }
    setTheme(dark)
    TA.onThemeChanged(value => setTheme(value))
    TA.onCommand(command => handleTrayCommand(command))
    if (TA && typeof TA.onUpdateStatus === 'function') {
      TA.onUpdateStatus(status => applyUpdateStatus(status))
    }
    if (TA && typeof TA.onUpdateOpen === 'function') {
      TA.onUpdateOpen(payload => {
        openUpdateModal(true)
        return payload
      })
    }
    if (TA && typeof TA.updateGetState === 'function') {
      TA.updateGetState().then(status => applyUpdateStatus(status)).catch(() => {})
    }
    if (TA && typeof TA.updateCheck === 'function') {
      clearTimeout(updateAutoCheckTimer)
      updateAutoCheckTimer = setTimeout(() => {
        if (!updateModalVisible) checkForUpdates(false)
      }, 4000)
    }
    if (typeof TA.onYouTubeAuthChanged === 'function' && !youtubeAuthUnsub) {
      youtubeAuthUnsub = TA.onYouTubeAuthChanged(info => {
        const wasSignedIn = youtubeSignedIn
        youtubeSignedIn = Boolean(info && info.signedIn)
        updatePlayer()
        if (youtubeSignedIn && !wasSignedIn && S.playerType === 'youtube' && S.playingStation && S.playerRunning && !S.playerStopped) {
          startPlayback(S.playingStation)
        }
      })
    }
    refreshYouTubeAuthUI()

    try {
      const state = await TA.stateGet()
      applyInitialState(state)
    } catch (error) { /* defaults */ }

    refreshEpgFromCache().then(async () => {
      if (!S.epgUrl) return
      let stale = true
      try { stale = await TA.cacheStale('epg') } catch (error) { stale = true }
      const count = S.epg && Array.isArray(S.epg.programmes) ? S.epg.programmes.length : 0
      if (!count || stale) loadEpgFromUrl(S.epgUrl, { silent: true })
    })
    setInterval(() => { updateEpgLine(); maybeAutoRefreshEpg() }, 60000)

    updateTabs()
    updatePlayer()
    updateZoomButtons()
    updateMapOverlay()
    reportStatus()

    await loadMapData()
    await loadInitialWorld()

    // Development hook, only enabled with the ?debug=1 query.
    if (new URLSearchParams(location.search).has('debug')) {
      window.__tvAtlas = {
        globe,
        state: () => S,
        contentMode: () => S.contentMode,
        switchContentMode,
        loadInitialWorld,
        search,
        browseCountry,
        tuneRandom,
        showWorld,
        showFavorites,
        showRecent,
        toggleControls,
        activateMapStation,
        startPlayback,
        stopPlayer,
        setPipExpanded,
        toggleSubtitles,
        toggleSubtitleTranslation,
        setSubtitleTranslationEnabled,
        toggleSubtitleTts,
        setSubtitleTtsEnabled,
        debugSetSubtitleRuntime: async (runtime) => {
          const r = runtime || {}
          if (typeof r.translationEnabled === 'boolean') {
            subtitleTranslationEnabled = r.translationEnabled
            subtitleConfig.translateEnabled = r.translationEnabled
            try {
              const saved = await TA.subtitleSetConfig({ translateEnabled: r.translationEnabled })
              if (saved && typeof saved === 'object') subtitleConfig = Object.assign({}, subtitleConfig, saved)
            } catch (error) { /* debug helper */ }
          }
          if (typeof r.active === 'boolean') subtitleActive = r.active
          if (!subtitleTtsGateOpen()) forceDisableSubtitleTts(false)
          updateSubtitleUI()
          return { active: subtitleActive, translationEnabled: subtitleTranslationEnabled, ttsEnabled: subtitleConfig.ttsEnabled === true, gate: subtitleTtsGateOpen() }
        },
        ttsState: () => (ttsPlayer ? ttsPlayer.getState() : null),
        appearance: () => Object.assign({}, S.appearance),
        setAppearance: updateAppearance,
        openThemeModal,
        closeThemeModal,
        openCustomSourceModal,
        closeCustomSourceModal,
        importCustomM3uText,
        loadEpgFromUrl,
        probeCustomUrl,
        refreshSavedEpg,
        resetSourceHealth: () => {
          S.sourceHealth = SH.resetAll()
          persistSourceHealthSoon()
          renderList(true)
          updateCustomSourceSummary()
          return S.sourceHealth
        },
        sourceHealth: () => Object.assign({}, S.sourceHealth),
        stepPlaylist,
        customState: () => ({
          stations: S.customStations.map(station => Object.assign({}, station, {
            url: US.redactUrl(station.url),
            favicon: US.redactUrl(station.favicon),
            sources: stationSources(station).map(url => US.redactUrl(url))
          })),
          epgUrl: US.redactUrl(S.epgUrl),
          epgState: S.epgState,
          epgError: US.redactText(S.epgError || ''),
          epgChannels: S.epgChannels,
          epgCount: S.epg && Array.isArray(S.epg.programmes) ? S.epg.programmes.length : 0,
          epgLoadedAt: S.epgLoadedAt,
          epgLastAttemptAt: S.epgLastAttemptAt,
          coolingSources: SH.countCooling(S.sourceHealth, null, Date.now()),
          regionalSources: SH.countRegional(S.sourceHealth)
        }),
        diagnostics: collectDiagnostics,
        copyDiagnostics: copyCustomDiagnostics,
        asrDiagnostics: collectAsrDiagnostics,
        copyAsrDiagnostics,
        lastAsrTest: () => (lastAsrTestResult ? Object.assign({}, lastAsrTestResult) : null),
        stationSources,
        playbackSource: () => ({ index: currentSourceIndex, count: currentSourceCount, regional: currentSourceRegional }),
        setEpgProgrammes: programmes => {
          S.epg = LT.rebuildEpgState(programmes)
          S.epgLoadedAt = Date.now()
          updateEpgLine()
        },
        subtitleState: () => ({
          active: subtitleActive,
          starting: subtitleStarting,
          translationEnabled: subtitleTranslationEnabled,
          error: subtitleError,
          lines: subtitleLines.map(line => Object.assign({}, line)),
          activeLineId: subtitleActiveLineId,
          engine: subtitleEngine,
          config: subtitleConfig,
          latency: Object.assign({}, subtitleSession),
          historyCount: subtitleHistory.length,
          overlayPayload: currentOverlayPayload()
        }),
        exportSubtitleHistory,
        updateState: () => Object.assign({}, updateUi),
        applyUpdateStatus,
        openUpdateModal,
        closeUpdateModal,
        checkForUpdates,
        video
      }
    }
  }

  init().catch(error => {
    console.error('TV Atlas failed to start:', error)
  })
})()