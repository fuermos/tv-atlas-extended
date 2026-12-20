// TV Atlas — GitHub Release updater core (1.2.11)
// Pure Node helpers: semver compare, asset selection, release lookup, verified download.
// Kept free of Electron APIs so it can be unit tested with plain Node.
'use strict'

const fs = require('fs')
const fsp = fs.promises
const path = require('path')
const crypto = require('crypto')
const { Transform } = require('stream')
const { Readable } = require('stream')
const { pipeline } = require('stream/promises')

const GITHUB_OWNER = 'fuermos'
const GITHUB_REPO = 'tv-atlas-extended'
const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`
const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`
const RELEASES_ATOM_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases.atom`
const ASSET_DOWNLOAD_PREFIX = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/`
const USER_AGENT = 'TV-Atlas-Updater/1.0'

function stripTagPrefix(value) {
  return String(value || '').trim().replace(/^v/i, '')
}

function parseVersion(value) {
  const text = stripTagPrefix(value)
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (!match) return null
  return {
    text,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : []
  }
}

function comparePrerelease(a, b) {
  if (!a.length && !b.length) return 0
  if (!a.length) return 1
  if (!b.length) return -1
  const length = Math.max(a.length, b.length)
  for (let i = 0; i < length; i++) {
    if (a[i] === undefined) return -1
    if (b[i] === undefined) return 1
    const an = /^\d+$/.test(a[i]) ? Number(a[i]) : null
    const bn = /^\d+$/.test(b[i]) ? Number(b[i]) : null
    if (an !== null && bn !== null) {
      if (an !== bn) return an > bn ? 1 : -1
    } else if (an !== null) {
      return -1
    } else if (bn !== null) {
      return 1
    } else if (a[i] !== b[i]) {
      return a[i] > b[i] ? 1 : -1
    }
  }
  return 0
}

function compareVersions(a, b) {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) throw new Error(`无效的版本号：${!pa ? a : b}`)
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1
  }
  return comparePrerelease(pa.prerelease, pb.prerelease)
}

function isNewerVersion(latest, current) {
  return compareVersions(latest, current) > 0
}

function platformAssetTarget(platform, arch) {
  if (platform === 'win32' && arch === 'x64') {
    return { platformKey: 'win-x64', extension: 'exe', label: 'Windows x64 便携版' }
  }
  if (platform === 'linux' && arch === 'x64') {
    return { platformKey: 'linux-x64', extension: 'AppImage', label: 'Linux x64 AppImage' }
  }
  if (platform === 'darwin' && (arch === 'x64' || arch === 'arm64')) {
    return {
      platformKey: `mac-${arch}`,
      extension: 'zip',
      label: `macOS ${arch === 'arm64' ? 'Apple Silicon (arm64)' : 'Intel (x64)'} zip`
    }
  }
  return null
}

function expectedAssetName(version, platform, arch) {
  const target = platformAssetTarget(platform, arch)
  if (!target) return ''
  return `TV-Atlas-${stripTagPrefix(version)}-${target.platformKey}.${target.extension}`
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeReleaseAsset(asset) {
  if (!asset || typeof asset !== 'object') return null
  const url = String(asset.browser_download_url || asset.url || '').trim()
  let name = String(asset.name || '').trim()
  if (!name && url) {
    try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '') } catch (error) { name = '' }
  }
  if (!name || !url) return null
  return {
    name,
    url,
    size: Number.isFinite(Number(asset.size)) && Number(asset.size) > 0 ? Number(asset.size) : null,
    digest: typeof asset.digest === 'string' && asset.digest.trim() ? asset.digest.trim() : null
  }
}

function normalizeGithubRelease(raw, source) {
  if (!raw || typeof raw !== 'object') throw new Error('GitHub 返回了无效的 Release 数据')
  if (raw.draft === true) throw new Error('最新 Release 仍是草稿')
  if (raw.prerelease === true) throw new Error('最新 Release 是预发布版本')
  const tag = String(raw.tag_name || '').trim()
  const version = stripTagPrefix(tag)
  if (!parseVersion(version)) throw new Error(`GitHub Release 标签无效：${tag || '(空)'}`)
  const assets = Array.isArray(raw.assets)
    ? raw.assets.map(normalizeReleaseAsset).filter(Boolean)
    : []
  return {
    version,
    tag,
    htmlUrl: String(raw.html_url || `${RELEASES_PAGE_URL}/tag/${encodeURIComponent(tag)}`),
    publishedAt: String(raw.published_at || ''),
    notes: String(raw.body || '').slice(0, 8000),
    source: source || 'api',
    assets
  }
}

function parseAtomRelease(xml, platform, arch) {
  const entries = String(xml || '').match(/<entry>[\s\S]*?<\/entry>/g) || []
  for (const entry of entries) {
    const linkMatch = /<link[^>]*href="([^"]+)"/.exec(entry)
    if (!linkMatch) continue
    const href = linkMatch[1].replace(/&amp;/g, '&')
    const tagMatch = /\/releases\/tag\/([^/?#"]+)/.exec(href)
    if (!tagMatch) continue
    const tag = decodeURIComponent(tagMatch[1])
    const version = stripTagPrefix(tag)
    if (!parseVersion(version)) continue
    const target = platformAssetTarget(platform, arch)
    const assets = []
    if (target) {
      const name = expectedAssetName(version, platform, arch)
      assets.push({
        name,
        url: `${ASSET_DOWNLOAD_PREFIX}${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
        size: null,
        digest: null
      })
    }
    const titleMatch = /<title>([^<]*)<\/title>/.exec(entry)
    return {
      version,
      tag,
      htmlUrl: `${RELEASES_PAGE_URL}/tag/${encodeURIComponent(tag)}`,
      publishedAt: '',
      notes: titleMatch ? titleMatch[1].replace(/&amp;/g, '&').slice(0, 500) : '',
      source: 'atom',
      assets
    }
  }
  return null
}

function makeTimeoutSignal(timeoutMs) {
  const ms = Number(timeoutMs)
  if (Number.isFinite(ms) && ms > 0 && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms)
  }
  return undefined
}

async function fetchLatestRelease(options) {
  const opts = options || {}
  const fetchImpl = opts.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('当前运行环境不支持 fetch')
  const platform = opts.platform || process.platform
  const arch = opts.arch || process.arch
  const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : 12000
  let apiError = null
  try {
    const response = await fetchImpl(RELEASES_API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': USER_AGENT,
        'X-GitHub-Api-Version': '2022-11-28'
      },
      redirect: 'follow',
      signal: makeTimeoutSignal(timeoutMs)
    })
    if (!response || !response.ok) throw new Error(`GitHub API HTTP ${response ? response.status : '无响应'}`)
    const raw = await response.json()
    return normalizeGithubRelease(raw, 'api')
  } catch (error) {
    apiError = error
  }
  try {
    const response = await fetchImpl(RELEASES_ATOM_URL, {
      headers: { Accept: 'application/atom+xml', 'User-Agent': USER_AGENT },
      redirect: 'follow',
      signal: makeTimeoutSignal(timeoutMs)
    })
    if (!response || !response.ok) throw new Error(`GitHub Releases Atom HTTP ${response ? response.status : '无响应'}`)
    const xml = await response.text()
    const release = parseAtomRelease(xml, platform, arch)
    if (!release) throw new Error('Atom 源中没有可解析的 Release')
    return release
  } catch (atomError) {
    throw new Error(`无法获取 GitHub 最新版本：${String((apiError && apiError.message) || apiError)}；备用源：${String((atomError && atomError.message) || atomError)}`)
  }
}

function selectAsset(release, platform, arch) {
  if (!release || !Array.isArray(release.assets)) return null
  const target = platformAssetTarget(platform, arch)
  if (!target) return null
  const expected = expectedAssetName(release.version, platform, arch)
  const exact = release.assets.find(asset => asset && asset.name === expected)
  if (exact) return Object.assign({}, exact)
  const pattern = new RegExp(`^TV-Atlas-[0-9][0-9A-Za-z._-]*-${escapeRegExp(target.platformKey)}\\.${escapeRegExp(target.extension)}$`)
  const fallback = release.assets.find(asset => asset && asset.name && pattern.test(asset.name))
  return fallback ? Object.assign({}, fallback) : null
}

async function checkForUpdate(options) {
  const opts = options || {}
  const currentVersion = stripTagPrefix(opts.currentVersion)
  if (!parseVersion(currentVersion)) throw new Error(`当前版本号无效：${opts.currentVersion}`)
  const platform = opts.platform || process.platform
  const arch = opts.arch || process.arch
  const release = await fetchLatestRelease({
    platform,
    arch,
    fetchImpl: opts.fetchImpl,
    timeoutMs: opts.timeoutMs
  })
  const target = platformAssetTarget(platform, arch)
  const asset = selectAsset(release, platform, arch)
  const updateAvailable = isNewerVersion(release.version, currentVersion)
  const result = {
    ok: true,
    currentVersion,
    latestVersion: release.version,
    updateAvailable,
    releaseUrl: release.htmlUrl || `${RELEASES_PAGE_URL}/tag/${encodeURIComponent(release.tag || `v${release.version}`)}`,
    notes: release.notes || '',
    publishedAt: release.publishedAt || '',
    source: release.source || 'api',
    targetLabel: target ? target.label : '',
    asset,
    assetName: asset ? asset.name : ''
  }
  if (updateAvailable && !asset) {
    result.assetError = `未找到当前系统对应的安装包（${target ? target.label : `${platform}/${arch}`}）`
  }
  return result
}

function validateAssetUrl(url) {
  let parsed
  try { parsed = new URL(String(url || '')) } catch (error) { return false }
  if (parsed.protocol !== 'https:') return false
  if (parsed.hostname.toLowerCase() !== 'github.com') return false
  if (parsed.username || parsed.password) return false
  return parsed.pathname.startsWith(`/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/`)
}

function safeAssetFilename(name) {
  const value = String(name || '').trim()
  if (!value || value.length > 160) return ''
  if (value !== path.basename(value)) return ''
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) return ''
  if (value.includes('..')) return ''
  return value
}

async function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256')
  await pipeline(fs.createReadStream(filePath), new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk)
      callback()
    }
  }))
  return hash.digest('hex')
}

function parseExpectedSha256(value) {
  if (typeof value !== 'string') return ''
  const match = /^sha256:([0-9a-fA-F]{64})$/.exec(value.trim())
  return match ? match[1].toLowerCase() : ''
}

async function downloadAsset(options) {
  const opts = options || {}
  const asset = opts.asset
  if (!asset || typeof asset !== 'object') throw new Error('缺少更新包信息')
  if (!validateAssetUrl(asset.url)) throw new Error('更新包下载地址不可信（必须来自 GitHub Release）')
  let urlFilename = ''
  try { urlFilename = decodeURIComponent(new URL(asset.url).pathname.split('/').pop() || '') } catch (error) { urlFilename = '' }
  const filename = safeAssetFilename(urlFilename)
  if (!filename) throw new Error('更新包文件名无效')
  if (asset.name && safeAssetFilename(asset.name) !== filename) throw new Error('更新包文件名与下载地址不一致')
  const fetchImpl = opts.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('当前运行环境不支持 fetch')
  const destDir = path.resolve(String(opts.destDir || ''))
  if (!opts.destDir) throw new Error('缺少更新缓存目录')
  await fsp.mkdir(destDir, { recursive: true })
  const filePath = path.join(destDir, filename)
  const expectedSha256 = parseExpectedSha256(opts.expectedDigest || asset.digest || '')
  if (expectedSha256) {
    try {
      const stat = await fsp.stat(filePath)
      if (stat.isFile() && stat.size > 0) {
        const existingSha = await computeFileSha256(filePath)
        if (existingSha === expectedSha256) {
          if (typeof opts.onProgress === 'function') {
            opts.onProgress({ received: stat.size, total: stat.size, percent: 100 })
          }
          return { filePath, bytes: stat.size, sha256: existingSha, verified: true, reused: true }
        }
      }
    } catch (error) { /* not cached yet */ }
  }
  const tempPath = `${filePath}.part`
  try { await fsp.rm(tempPath, { force: true }) } catch (error) { /* ignore */ }
  let response
  try {
    response = await fetchImpl(asset.url, {
      headers: { 'User-Agent': USER_AGENT },
      redirect: 'follow'
    })
  } catch (error) {
    throw new Error(`下载更新失败：${error.message || error}`)
  }
  if (!response || !response.ok || !response.body) {
    throw new Error(`下载更新失败：HTTP ${response ? response.status : '无响应'}`)
  }
  const headerSize = Number(response.headers && response.headers.get ? response.headers.get('content-length') : 0)
  const expectedSize = Number(asset.size) > 0 ? Number(asset.size) : (Number.isFinite(headerSize) && headerSize > 0 ? headerSize : 0)
  const hash = crypto.createHash('sha256')
  let received = 0
  let lastReport = 0
  const report = force => {
    if (typeof opts.onProgress !== 'function') return
    const now = Date.now()
    if (!force && now - lastReport < 150) return
    lastReport = now
    const total = expectedSize > 0 ? expectedSize : 0
    const percent = total > 0 ? Math.min(100, Math.round((received / total) * 1000) / 10) : null
    try { opts.onProgress({ received, total, percent }) } catch (error) { /* ignore observer errors */ }
  }
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length
      hash.update(chunk)
      report(false)
      callback(null, chunk)
    }
  })
  try {
    await pipeline(Readable.fromWeb(response.body), meter, fs.createWriteStream(tempPath))
    const stat = await fsp.stat(tempPath)
    if (expectedSize > 0 && stat.size !== expectedSize) {
      throw new Error(`更新包大小不一致：期望 ${expectedSize}，实际 ${stat.size}`)
    }
    const sha256 = hash.digest('hex')
    if (expectedSha256 && sha256 !== expectedSha256) {
      throw new Error('更新包 SHA-256 校验失败')
    }
    report(true)
    if (typeof opts.onProgress === 'function') {
      const total = expectedSize > 0 ? expectedSize : stat.size
      try { opts.onProgress({ received: stat.size, total, percent: 100 }) } catch (error) { /* ignore */ }
    }
    try { await fsp.rm(filePath, { force: true }) } catch (error) { /* ignore */ }
    await fsp.rename(tempPath, filePath)
    return { filePath, bytes: stat.size, sha256, verified: Boolean(expectedSha256), reused: false }
  } catch (error) {
    try { await fsp.rm(tempPath, { force: true }) } catch (cleanupError) { /* ignore */ }
    throw error
  }
}

module.exports = {
  GITHUB_OWNER,
  GITHUB_REPO,
  RELEASES_PAGE_URL,
  RELEASES_API_URL,
  RELEASES_ATOM_URL,
  ASSET_DOWNLOAD_PREFIX,
  parseVersion,
  compareVersions,
  isNewerVersion,
  platformAssetTarget,
  expectedAssetName,
  normalizeGithubRelease,
  parseAtomRelease,
  fetchLatestRelease,
  selectAsset,
  checkForUpdate,
  validateAssetUrl,
  safeAssetFilename,
  parseExpectedSha256,
  computeFileSha256,
  downloadAsset
}