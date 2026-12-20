'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const fsp = fs.promises
const os = require('os')
const path = require('path')
const crypto = require('crypto')

const updater = require('../updater.js')

function releasePayload(version, assets) {
  return {
    tag_name: `v${version}`,
    html_url: `https://github.com/fuermos/tv-atlas-extended/releases/tag/v${version}`,
    published_at: '2026-12-20T12:00:00Z',
    body: `TV Atlas ${version}`,
    draft: false,
    prerelease: false,
    assets
  }
}

function githubAsset(version, suffix, ext, extra) {
  const name = `TV-Atlas-${version}-${suffix}.${ext}`
  return Object.assign({
    name,
    size: 12345,
    browser_download_url: `https://github.com/fuermos/tv-atlas-extended/releases/download/v${version}/${name}`,
    digest: `sha256:${'a'.repeat(64)}`
  }, extra || {})
}

test('compareVersions orders numeric and prerelease versions', () => {
  assert.equal(updater.compareVersions('1.2.10', '1.2.9'), 1)
  assert.equal(updater.compareVersions('v1.2.11', '1.2.11'), 0)
  assert.equal(updater.compareVersions('1.2.11-beta.1', '1.2.11'), -1)
  assert.equal(updater.compareVersions('1.2.11-beta.2', '1.2.11-beta.1'), 1)
  assert.equal(updater.isNewerVersion('1.3.0', '1.2.11'), true)
  assert.equal(updater.isNewerVersion('1.2.11', '1.2.11'), false)
  assert.throws(() => updater.compareVersions('1.2', '1.2.10'), /无效的版本号/)
})

test('platformAssetTarget maps supported platforms and rejects others', () => {
  assert.equal(updater.expectedAssetName('1.2.11', 'win32', 'x64'), 'TV-Atlas-1.2.11-win-x64.exe')
  assert.equal(updater.expectedAssetName('1.2.11', 'linux', 'x64'), 'TV-Atlas-1.2.11-linux-x64.AppImage')
  assert.equal(updater.expectedAssetName('1.2.11', 'darwin', 'x64'), 'TV-Atlas-1.2.11-mac-x64.zip')
  assert.equal(updater.expectedAssetName('1.2.11', 'darwin', 'arm64'), 'TV-Atlas-1.2.11-mac-arm64.zip')
  assert.equal(updater.platformAssetTarget('linux', 'arm64'), null)
  assert.equal(updater.expectedAssetName('1.2.11', 'freebsd', 'x64'), '')
})

test('selectAsset picks exact platform/arch asset and ignores other files', () => {
  const release = updater.normalizeGithubRelease(releasePayload('1.2.11', [
    githubAsset('1.2.11', 'win-x64', 'exe'),
    githubAsset('1.2.11', 'linux-x64', 'AppImage'),
    githubAsset('1.2.11', 'mac-arm64', 'zip'),
    { name: 'TV-Atlas-1.2.11-win-x64.exe.blockmap', browser_download_url: 'https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/x' }
  ]), 'api')
  assert.equal(updater.selectAsset(release, 'win32', 'x64').name, 'TV-Atlas-1.2.11-win-x64.exe')
  assert.equal(updater.selectAsset(release, 'linux', 'x64').name, 'TV-Atlas-1.2.11-linux-x64.AppImage')
  assert.equal(updater.selectAsset(release, 'darwin', 'arm64').name, 'TV-Atlas-1.2.11-mac-arm64.zip')
  assert.equal(updater.selectAsset(release, 'darwin', 'x64'), null)
  assert.equal(updater.selectAsset(release, 'freebsd', 'x64'), null)
})

test('checkForUpdate reports available update with target asset from GitHub API', async () => {
  let calledUrl = ''
  const mockFetch = async url => {
    calledUrl = String(url)
    return new Response(JSON.stringify(releasePayload('1.2.11', [
      githubAsset('1.2.11', 'win-x64', 'exe'),
      githubAsset('1.2.11', 'linux-x64', 'AppImage'),
      githubAsset('1.2.11', 'mac-x64', 'zip'),
      githubAsset('1.2.11', 'mac-arm64', 'zip')
    ])), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const win = await updater.checkForUpdate({ currentVersion: '1.2.10', platform: 'win32', arch: 'x64', fetchImpl: mockFetch })
  assert.equal(calledUrl, updater.RELEASES_API_URL)
  assert.equal(win.ok, true)
  assert.equal(win.updateAvailable, true)
  assert.equal(win.latestVersion, '1.2.11')
  assert.equal(win.source, 'api')
  assert.equal(win.asset.name, 'TV-Atlas-1.2.11-win-x64.exe')
  assert.equal(win.assetName, 'TV-Atlas-1.2.11-win-x64.exe')
  const mac = await updater.checkForUpdate({ currentVersion: '1.2.10', platform: 'darwin', arch: 'arm64', fetchImpl: mockFetch })
  assert.equal(mac.asset.name, 'TV-Atlas-1.2.11-mac-arm64.zip')
  const same = await updater.checkForUpdate({ currentVersion: '1.2.11', platform: 'linux', arch: 'x64', fetchImpl: mockFetch })
  assert.equal(same.updateAvailable, false)
  assert.equal(same.asset.name, 'TV-Atlas-1.2.11-linux-x64.AppImage')
})

test('checkForUpdate reports assetError when release has no matching asset', async () => {
  const mockFetch = async () => new Response(JSON.stringify(releasePayload('1.2.11', [
    githubAsset('1.2.11', 'win-x64', 'exe')
  ])), { status: 200 })
  const linux = await updater.checkForUpdate({ currentVersion: '1.2.10', platform: 'linux', arch: 'x64', fetchImpl: mockFetch })
  assert.equal(linux.updateAvailable, true)
  assert.equal(linux.asset, null)
  assert.match(linux.assetError, /Linux x64 AppImage/)
})

test('fetchLatestRelease falls back to releases.atom when API fails', async () => {
  const atom = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <title>TV Atlas 1.2.11</title>
        <link rel="alternate" type="text/html" href="https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.11"/>
        <updated>2026-12-21T00:00:00Z</updated>
      </entry>
    </feed>`
  let calls = 0
  const mockFetch = async url => {
    calls++
    if (String(url).includes('api.github.com')) return new Response('rate limited', { status: 403 })
    return new Response(atom, { status: 200, headers: { 'content-type': 'application/atom+xml' } })
  }
  const result = await updater.checkForUpdate({ currentVersion: '1.2.10', platform: 'linux', arch: 'x64', fetchImpl: mockFetch })
  assert.equal(calls, 2)
  assert.equal(result.source, 'atom')
  assert.equal(result.latestVersion, '1.2.11')
  assert.equal(result.asset.name, 'TV-Atlas-1.2.11-linux-x64.AppImage')
  assert.equal(result.asset.url, 'https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/TV-Atlas-1.2.11-linux-x64.AppImage')
  assert.equal(result.asset.digest, null)
})

test('validateAssetUrl only trusts this repository GitHub release downloads', () => {
  assert.equal(updater.validateAssetUrl('https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/TV-Atlas-1.2.11-win-x64.exe'), true)
  assert.equal(updater.validateAssetUrl('http://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/a'), false)
  assert.equal(updater.validateAssetUrl('https://github.com/evil/tv-atlas-extended/releases/download/v1.2.11/a'), false)
  assert.equal(updater.validateAssetUrl('https://github.com.evil.com/fuermos/tv-atlas-extended/releases/download/v1/a'), false)
  assert.equal(updater.validateAssetUrl('https://user:pass@github.com/fuermos/tv-atlas-extended/releases/download/v1/a'), false)
  assert.equal(updater.validateAssetUrl('not a url'), false)
})

test('downloadAsset streams, reports progress, verifies SHA-256 and writes file', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tv-atlas-updater-test-'))
  const content = Buffer.from('fake-update-payload-'.repeat(200))
  const sha = crypto.createHash('sha256').update(content).digest('hex')
  const asset = {
    name: 'TV-Atlas-1.2.11-win-x64.exe',
    url: 'https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/TV-Atlas-1.2.11-win-x64.exe',
    size: content.length,
    digest: `sha256:${sha}`
  }
  let fetchCalls = 0
  const mockFetch = async () => {
    fetchCalls++
    const stream = new ReadableStream({
      start(controller) {
        const part = Math.ceil(content.length / 3)
        for (let i = 0; i < content.length; i += part) controller.enqueue(content.subarray(i, i + part))
        controller.close()
      }
    })
    return new Response(stream, { status: 200, headers: { 'content-length': String(content.length) } })
  }
  const progress = []
  try {
    const result = await updater.downloadAsset({ asset, destDir: dir, fetchImpl: mockFetch, onProgress: p => progress.push(p) })
    assert.equal(result.reused, false)
    assert.equal(result.verified, true)
    assert.equal(result.sha256, sha)
    assert.equal(result.bytes, content.length)
    assert.equal(await fsp.readFile(result.filePath, 'utf8'), content.toString())
    assert.ok(progress.length >= 1)
    assert.equal(progress[progress.length - 1].percent, 100)
    const reused = await updater.downloadAsset({ asset, destDir: dir, fetchImpl: mockFetch })
    assert.equal(reused.reused, true)
    assert.equal(reused.sha256, sha)
    assert.equal(fetchCalls, 1)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('downloadAsset rejects digest mismatch and removes partial file', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tv-atlas-updater-bad-'))
  const content = Buffer.from('corrupted')
  const asset = {
    name: 'TV-Atlas-1.2.11-linux-x64.AppImage',
    url: 'https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/TV-Atlas-1.2.11-linux-x64.AppImage',
    size: content.length,
    digest: `sha256:${'0'.repeat(64)}`
  }
  const mockFetch = async () => new Response(content, { status: 200 })
  try {
    await assert.rejects(
      updater.downloadAsset({ asset, destDir: dir, fetchImpl: mockFetch }),
      /SHA-256 校验失败/
    )
    const files = await fsp.readdir(dir)
    assert.deepEqual(files, [])
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('downloadAsset rejects untrusted URLs and unsafe filenames before fetching', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tv-atlas-updater-url-'))
  let called = false
  const mockFetch = async () => { called = true; return new Response('x') }
  try {
    await assert.rejects(updater.downloadAsset({
      asset: { name: 'update.exe', url: 'https://example.com/update.exe' },
      destDir: dir,
      fetchImpl: mockFetch
    }), /下载地址不可信/)
    await assert.rejects(updater.downloadAsset({
      asset: { name: '../evil.exe', url: 'https://github.com/fuermos/tv-atlas-extended/releases/download/v1/x' },
      destDir: dir,
      fetchImpl: mockFetch
    }), /文件名无效|不一致/)
    assert.equal(called, false)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})