// Preload for the in-app YouTube / Google sign-in window.
// Google rejects embedded browsers (Electron) with "This browser or app may
// not be secure". Present the same Chromium engine as stock desktop Chrome:
// matching User-Agent, userAgentData (brands incl. Google Chrome) and the
// minimal window.chrome surface the sign-in page probes.
'use strict'

;(function () {
  const chromeVersion = (process.versions && process.versions.chrome) || '142.0.0.0'
  const major = chromeVersion.split('.')[0]
  const platformName = process.platform === 'win32' ? 'Windows' : (process.platform === 'darwin' ? 'macOS' : 'Linux')
  const platformVersion = platformName === 'Windows' ? '10.0.0' : (platformName === 'macOS' ? '14.0.0' : '6.8.0')
  const ua = platformName === 'Windows'
    ? `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`
    : (platformName === 'macOS'
      ? `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`
      : `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`)

  const brands = [
    { brand: 'Not:A-Brand', version: '24' },
    { brand: 'Google Chrome', version: major },
    { brand: 'Chromium', version: major }
  ]
  const fullVersionList = [
    { brand: 'Not:A-Brand', version: '24.0.0.0' },
    { brand: 'Google Chrome', version: chromeVersion },
    { brand: 'Chromium', version: chromeVersion }
  ]
  const highEntropy = {
    brands,
    fullVersionList,
    mobile: false,
    platform: platformName,
    platformVersion,
    architecture: 'x86',
    bitness: '64',
    model: '',
    uaFullVersion: chromeVersion,
    wow64: false
  }
  const uaData = {
    brands,
    mobile: false,
    platform: platformName,
    getHighEntropyValues: hints => {
      const wanted = {}
      for (const key of hints || []) {
        if (key in highEntropy) wanted[key] = highEntropy[key]
        else if (key === 'formFactors') wanted.formFactors = ['Desktop']
      }
      return Promise.resolve(wanted)
    },
    toJSON: () => ({ brands, mobile: false, platform: platformName })
  }

  try { Object.defineProperty(navigator, 'userAgent', { get: () => ua, configurable: true }) } catch (error) { /* ignore */ }
  try { Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => uaData, configurable: true }) } catch (error) { /* ignore */ }
  try { Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true }) } catch (error) { /* ignore */ }

  const chrome = window.chrome || (window.chrome = {})
  if (!chrome.app) {
    chrome.app = {
      isInstalled: false,
      InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
      RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
      getDetails: () => null,
      getIsInstalled: () => false,
      installState: () => 'disabled',
      runningState: () => 'cannot_run'
    }
  }
  if (!chrome.runtime) {
    chrome.runtime = {
      OnInstalledReason: { CHROME_UPDATE: 'chrome_update', INSTALL: 'install', SHARED_MODULE_UPDATE: 'shared_module_update', UPDATE: 'update' },
      OnRestartRequiredReason: { APP_UPDATE: 'app_update', OS_UPDATE: 'os_update', PERIODIC: 'periodic' },
      PlatformArch: { ARM: 'arm', ARM64: 'arm64', MIPS: 'mips', MIPS64: 'mips64', X86_32: 'x86-32', X86_64: 'x86-64' },
      PlatformNaclArch: { ARM: 'arm', MIPS: 'mips', MIPS64: 'mips64', X86_32: 'x86-32', X86_64: 'x86-64' },
      PlatformOs: { ANDROID: 'android', CROS: 'cros', LINUX: 'linux', MAC: 'mac', OPENBSD: 'openbsd', WIN: 'win' },
      RequestUpdateCheckStatus: { NO_UPDATE: 'no_update', THROTTLED: 'throttled', UPDATE_AVAILABLE: 'update_available' },
      connect: () => ({ onMessage: { addListener: () => {} }, onDisconnect: { addListener: () => {} }, postMessage: () => {}, disconnect: () => {} }),
      sendMessage: () => {}
    }
  }
  if (!chrome.csi) chrome.csi = () => ({ startEpoch: 0, onloadT: 0, pageT: 0, tran: 15 })
  if (!chrome.loadTimes) {
    chrome.loadTimes = () => ({
      requestTime: 0,
      startLoadTime: 0,
      commitLoadTime: 0,
      finishDocumentLoadTime: 0,
      finishLoadTime: 0,
      firstPaintTime: 0,
      firstPaintAfterLoadTime: 0,
      navigationType: 'Other',
      wasFetchedViaSpdy: true,
      wasNpnNegotiated: true,
      npnNegotiatedProtocol: 'h2',
      wasAlternateProtocolAvailable: false,
      connectionInfo: 'h2'
    })
  }
})()