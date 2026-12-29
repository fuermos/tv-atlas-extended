'use strict'

// Lightweight Electron smoke probe for CI: boots the real app (source mode)
// with an isolated profile, connects over CDP, and checks that the renderer
// initialised without exceptions and that key 1.8.0 / 1.9.0 surfaces are wired up.

const fs = require('fs')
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
        customSourceBtn: Boolean(document.getElementById('customSourceBtn')),
        urlSafetyModule: typeof window.TVUrlSafety,
        urlSafetyApi: typeof (window.TVUrlSafety && window.TVUrlSafety.redactUrl),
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
    if (!snapshot.customSourceBtn) failures.push('custom source button missing')
    if (snapshot.urlSafetyModule !== 'object' || snapshot.urlSafetyApi !== 'function') failures.push('URL safety module missing')
    if (!snapshot.searchLabel) failures.push('search aria-label missing')
    if (snapshot.listTabindex !== '0') failures.push('station list not focusable')
    const output = { ok: failures.length === 0, failures, snapshot, exceptions }
    process.stdout.write(JSON.stringify(output, null, 2) + '\n')
    process.exitCode = failures.length ? 1 : 0
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, failures: [String(error && error.message || error)], exceptions }, null, 2) + '\n')
    process.exitCode = 1
  } finally {
    if (ws) { try { ws.close() } catch (error) { /* ignore */ } }
    try { child.kill() } catch (error) { /* ignore */ }
    await sleep(300)
    try { fs.rmSync(profile, { recursive: true, force: true }) } catch (error) { /* ignore */ }
  }
}

run()