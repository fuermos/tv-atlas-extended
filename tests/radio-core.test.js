'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createCore, extractFirstPlaylistUrl, isHlsPlaylistText } = require('../server/core')

function makeTempDataDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-atlas-radio-test-'))
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'cache', 'country-names.json'), JSON.stringify({
    JP: 'Japan', US: 'United States', FR: 'France'
  }))
  return dir
}

function radioRow(overrides = {}) {
  return Object.assign({
    stationuuid: '96062a7b-7a1e-4e5b-a1d1-1234567890ab',
    name: 'Jazz FM',
    url_resolved: 'https://radio.example/jazz',
    url: 'https://radio.example/jazz-old',
    homepage: 'https://radio.example',
    favicon: 'https://radio.example/logo.png',
    country: 'Japan',
    countrycode: 'JP',
    state: 'Tokyo',
    language: 'japanese,english',
    tags: 'jazz, smooth ,lounge',
    codec: 'MP3',
    bitrate: 128,
    votes: 42,
    clickcount: 900,
    geo_lat: '35.6762',
    geo_long: '139.6503'
  }, overrides)
}

function fakeResponse(body, init = {}) {
  const headers = new Headers(Object.assign({ 'content-type': 'application/json' }, init.headers || {}))
  const response = {
    ok: init.status === undefined || init.status < 400,
    status: init.status || 200,
    headers,
    body: null,
    finalUrl: '',
    arrayBuffer: async () => {
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body))
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
    }
  }
  return response
}

function fakeRes() {
  return {
    headersSent: false,
    status: null,
    headers: {},
    body: '',
    ended: false,
    writeHead(status, headers) {
      this.status = status
      this.headers = headers || {}
      this.headersSent = true
    },
    end(data) {
      if (data !== undefined && data !== null) this.body += Buffer.isBuffer(data) ? data.toString('utf8') : String(data)
      this.ended = true
    },
    destroy() { this.destroyed = true },
    on() { return this }
  }
}

test('playlist helpers distinguish HLS and extract first radio stream', () => {
  assert.equal(isHlsPlaylistText('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128\nlow.m3u8'), true)
  assert.equal(isHlsPlaylistText('#EXTM3U\n#EXTINF:-1,Jazz\nhttps://a.example/live'), false)

  assert.equal(
    extractFirstPlaylistUrl('#EXTM3U\n#EXTINF:-1,Jazz FM\nhttps://radio.example/live\n', 'https://radio.example/list.m3u'),
    'https://radio.example/live'
  )
  assert.equal(
    extractFirstPlaylistUrl('[playlist]\nNumberOfEntries=1\nFile1=https://radio.example/live.mp3\nTitle1=Jazz', 'https://radio.example/list.pls'),
    'https://radio.example/live.mp3'
  )
  assert.equal(
    extractFirstPlaylistUrl('#EXTM3U\n#EXTINF:-1,Relative\n/live-stream\n', 'https://radio.example/lists/a.m3u'),
    'https://radio.example/live-stream'
  )
})

test('radio-world normalizes rows, falls back across mirrors and caches', async () => {
  const dataDir = makeTempDataDir()
  const calls = []
  const core = createCore({
    dataDir,
    rendererDir: path.join(__dirname, '..', 'renderer'),
    radioMirrors: ['https://mirror-a.test', 'https://mirror-b.test'],
    fetchImpl: async url => {
      calls.push(url)
      if (url.startsWith('https://mirror-a.test')) return fakeResponse('unavailable', { status: 503, headers: { 'content-type': 'text/plain' } })
      return fakeResponse(JSON.stringify([
        radioRow(),
        radioRow({ stationuuid: 'bad-id', name: 'Bad' }),
        radioRow({ stationuuid: '11111111-2222-3333-4444-555555555555', name: 'Broken', url_resolved: 'ftp://nope' }),
        radioRow({
          stationuuid: '22222222-3333-4444-5555-666666666666',
          name: 'US Oldies',
          url_resolved: 'https://radio.example/oldies',
          countrycode: 'US',
          country: 'United States',
          geo_lat: null,
          geo_long: null,
          tags: 'oldies'
        })
      ]))
    }
  })

  const first = await core.apiAction('radio-world', {})
  assert.equal(first.stations.length, 2)
  const jazz = first.stations[0]
  assert.equal(jazz.uuid, '96062a7b-7a1e-4e5b-a1d1-1234567890ab')
  assert.equal(jazz.name, 'Jazz FM')
  assert.equal(jazz.kind, 'radio')
  assert.deepEqual(jazz.mirrors, ['https://radio.example/jazz-old'])
  assert.equal(jazz.countryCode, 'JP')
  assert.equal(jazz.country, 'Japan')
  assert.equal(jazz.latitude, 35.6762)
  assert.equal(jazz.longitude, 139.6503)
  assert.equal(jazz.bitrate, 128)
  assert.equal(jazz.clicks, 900)
  assert.equal(jazz.tags, 'jazz, smooth, lounge')
  assert.equal(jazz.language, 'japanese, english')
  assert.equal(first.stations[1].latitude, null)
  assert.equal(core.getPreferredRadioMirror(), 'https://mirror-b.test')
  assert.ok(calls.some(url => url.includes('/json/stations/search') && url.includes('has_geo_info=true')))

  const callsBeforeCache = calls.length
  const second = await core.apiAction('radio-world', {})
  assert.equal(second.stations.length, 2)
  assert.equal(calls.length, callsBeforeCache, 'fresh cache should avoid network')
  assert.ok(fs.existsSync(path.join(dataDir, 'cache', 'radio', 'world.json')))
})

test('radio-country and radio-search resolve country names and merge name/tag results', async () => {
  const dataDir = makeTempDataDir()
  const urls = []
  const core = createCore({
    dataDir,
    rendererDir: path.join(__dirname, '..', 'renderer'),
    radioMirrors: ['https://mirror.test'],
    fetchImpl: async url => {
      urls.push(url)
      if (url.includes('countrycode=JP')) return fakeResponse(JSON.stringify([radioRow()]))
      if (url.includes('name=jazz')) return fakeResponse(JSON.stringify([radioRow()]))
      if (url.includes('tag=jazz')) {
        return fakeResponse(JSON.stringify([
          radioRow(),
          radioRow({
            stationuuid: '33333333-4444-5555-6666-777777777777',
            name: 'Smooth Lounge',
            url_resolved: 'https://radio.example/lounge',
            countrycode: 'US',
            country: 'United States'
          })
        ]))
      }
      return fakeResponse('[]')
    }
  })

  const byCountry = await core.apiAction('radio-country', { code: 'jp' })
  assert.equal(byCountry.code, 'JP')
  assert.equal(byCountry.stations.length, 1)
  assert.equal(byCountry.stations[0].countryCode, 'JP')

  const byCountryName = await core.apiAction('radio-search', { query: 'Japan' })
  assert.equal(byCountryName.stations.length, 1)
  assert.ok(urls.some(url => url.includes('countrycode=JP')))

  const byText = await core.apiAction('radio-search', { query: 'jazz' })
  assert.equal(byText.stations.length, 2)
  assert.deepEqual(byText.stations.map(row => row.uuid), [
    '96062a7b-7a1e-4e5b-a1d1-1234567890ab',
    '33333333-4444-5555-6666-777777777777'
  ])
  assert.ok(urls.some(url => url.includes('name=jazz')))
  assert.ok(urls.some(url => url.includes('tag=jazz')))

  const cachedCalls = urls.length
  const again = await core.apiAction('radio-search', { query: 'jazz' })
  assert.equal(again.stations.length, 2)
  assert.equal(urls.length, cachedCalls, 'search results should be cached briefly')
})

test('radio-random respects exclusions and falls back to cached world', async () => {
  const dataDir = makeTempDataDir()
  const core = createCore({
    dataDir,
    rendererDir: path.join(__dirname, '..', 'renderer'),
    radioMirrors: ['https://mirror.test'],
    fetchImpl: async url => {
      if (url.includes('order=random')) return fakeResponse('[]')
      if (url.includes('has_geo_info=true')) return fakeResponse(JSON.stringify([radioRow()]))
      return fakeResponse('[]')
    }
  })
  const result = await core.apiAction('radio-random', { exclusions: '' })
  assert.equal(result.stations.length, 1)
  assert.equal(result.stations[0].kind, 'radio')
})

test('stream relay resolves radio M3U/PLS playlists and still rewrites HLS', async () => {
  const dataDir = makeTempDataDir()
  const fetchImpl = async () => fakeResponse('', { headers: { 'content-type': 'audio/x-mpegurl' } })
  const core = createCore({
    dataDir,
    rendererDir: path.join(__dirname, '..', 'renderer'),
    radioMirrors: ['https://mirror.test'],
    fetchImpl: async (url, init) => {
      if (url === 'https://1.1.1.1/list.m3u') {
        return fakeResponse('#EXTM3U\n#EXTINF:-1,Radio\nhttps://2.2.2.2/live\n', { headers: { 'content-type': 'audio/x-mpegurl' } })
      }
      if (url === 'https://1.1.1.1/list.pls') {
        return fakeResponse('[playlist]\nNumberOfEntries=1\nFile1=https://2.2.2.2/live.pls\n', { headers: { 'content-type': 'audio/x-scpls' } })
      }
      if (url === 'https://1.1.1.1/hls.m3u8') {
        return fakeResponse('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nseg.ts\n', { headers: { 'content-type': 'application/vnd.apple.mpegurl' } })
      }
      return fetchImpl(url, init)
    }
  })

  const m3uReq = { method: 'GET', headers: {} }
  const m3uRes = fakeRes()
  await core.handleStream(m3uReq, m3uRes, new URL('http://local/stream?url=' + encodeURIComponent('https://1.1.1.1/list.m3u')))
  assert.equal(m3uRes.status, 302)
  assert.equal(m3uRes.headers.Location, '/stream?url=' + encodeURIComponent('https://2.2.2.2/live'))

  const plsRes = fakeRes()
  await core.handleStream(m3uReq, plsRes, new URL('http://local/stream?url=' + encodeURIComponent('https://1.1.1.1/list.pls')))
  assert.equal(plsRes.status, 302)
  assert.equal(plsRes.headers.Location, '/stream?url=' + encodeURIComponent('https://2.2.2.2/live.pls'))

  const hlsRes = fakeRes()
  await core.handleStream(m3uReq, hlsRes, new URL('http://local/stream?url=' + encodeURIComponent('https://1.1.1.1/hls.m3u8')))
  assert.equal(hlsRes.status, 200)
  assert.ok(hlsRes.body.includes('/stream?url=' + encodeURIComponent('https://1.1.1.1/seg.ts')))
})