'use strict'

const test = require('node:test')
const assert = require('assert/strict')

const Guard = require('../network-guard.js')
const StreamProbe = require('../stream-probe.js')
const Artwork = require('../artwork-proxy.js')

function makePng() {
  const crc = Buffer.alloc(4)
  const chunk = (type, payload) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(payload.length, 0)
    return Buffer.concat([length, Buffer.from(type, 'ascii'), payload, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(16, 0)
  ihdr.writeUInt32BE(16, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', Buffer.from([1, 2, 3])),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function makeLimiter() {
  return Guard.createHostLimiter({ maxConcurrent: 4, minIntervalMs: 0, maxEntries: 20 })
}

function redirect(location, status = 302) {
  return new Response(null, { status, headers: { location } })
}

test('v1.12 IPv6 guard blocks mapped/compatible/6to4/NAT64/Teredo/documentation ranges', () => {
  const privateOrSpecial = [
    '127.0.0.1', '10.0.0.1', '169.254.169.254', '100.64.0.1', '192.0.2.1', '198.18.0.1', '203.0.113.5', '224.0.0.1',
    '::', '::1', '::7f00:1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:0:127.0.0.1', '::ffff:0:7f00:1',
    '64:ff9b::127.0.0.1', '64:ff9b::8.8.8.8', '2002:7f00:1::', '2002:5db8:d822::',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:db8::1', '3fff::1', 'fe80::1', 'fec0::1', 'fc00::1', 'fd00::1', 'ff02::1'
  ]
  const publicAddresses = [
    '93.184.216.34', '::ffff:93.184.216.34', '::ffff:0:93.184.216.34',
    '2606:2800:220:1:248:1893:25c8:1946', '2001:4860:4860::8888', '2a00:1450:4001:81b::200e'
  ]
  for (const address of privateOrSpecial) {
    assert.equal(Guard.isPublicIp(address), false, `${address} must not be public`)
    assert.equal(Artwork.isPublicAddress(address), false, `${address} artwork must not be public`)
    assert.equal(StreamProbe.isPrivateAddress(address), true, `${address} probe must be private`)
  }
  for (const address of publicAddresses) {
    assert.equal(Guard.isPublicIp(address), true, `${address} must be public`)
    assert.equal(Artwork.isPublicAddress(address), true, `${address} artwork must be public`)
    assert.equal(StreamProbe.isPrivateAddress(address), false, `${address} probe must be public`)
  }
  assert.equal(Guard.isPublicIp('127.0.0.1%lo'), false)
  assert.equal(Guard.isPublicIp('not-an-ip'), false)
})

test('v1.12 URL validation rejects trailing-dot local names and IPv6 private literals', () => {
  for (const raw of [
    'http://localhost./live',
    'http://localhost.:8080/live',
    'http://nas.local./live',
    'http://api.internal./live',
    'http://x.home.arpa./live',
    'http://[::ffff:127.0.0.1]/live',
    'http://[2002:7f00:1::]/live',
    'http://[64:ff9b::127.0.0.1]/live',
    'http://[2001:db8::1]/live',
    'file:///etc/passwd',
    'http://user:pass@example.com/live'
  ]) {
    assert.equal(StreamProbe.validateProbeUrl(raw).ok, false, raw)
  }
  assert.equal(StreamProbe.validateProbeUrl('https://example.com/live.m3u8').ok, true)
})

test('v1.12 assertPublicHost rejects mixed/private DNS answers including IPv6 tricks', async () => {
  const url = new URL('https://mixed.test/live')
  for (const address of ['127.0.0.1', '::ffff:7f00:1', '2002:7f00:1::', '64:ff9b::127.0.0.1', '2001:db8::1']) {
    await assert.rejects(
      () => StreamProbe.assertPublicHost(url, async () => [{ address: '93.184.216.34', family: 4 }, { address, family: 6 }]),
      /内网/
    )
  }
  await assert.rejects(
    () => StreamProbe.assertPublicHost(url, async () => [{ address: 'not-an-ip', family: 4 }]),
    /无法解析/
  )
  await assert.rejects(
    () => StreamProbe.assertPublicHost(url, async () => []),
    /无法解析/
  )
})

test('v1.12 stream probe blocks redirects to private, local-file, credential and IPv6 targets before fetching them', async () => {
  const publicLookup = async host => [{ address: host === 'cdn.test' ? '93.184.216.35' : '93.184.216.34', family: 4 }]
  for (const target of [
    'http://127.0.0.1/admin',
    'http://localhost.:8080/admin',
    'file:///etc/passwd',
    'http://[::ffff:127.0.0.1]/admin',
    'http://[2002:7f00:1::]/admin',
    'http://user:pass@cdn.test/live'
  ]) {
    let calls = 0
    const result = await StreamProbe.probeStreamUrl('https://public.test/live', {
      lookup: publicLookup,
      limiter: makeLimiter(),
      fetch: async () => {
        calls += 1
        return redirect(target)
      }
    })
    assert.equal(result.ok, false, target)
    assert.equal(calls, 1, `${target} must be rejected before a second request`)
  }
})

test('v1.12 stream probe re-validates DNS on every redirect hop and caps redirects', async () => {
  const hosts = []
  let lookupCount = 0
  let fetchCount = 0
  const rebinding = await StreamProbe.probeStreamUrl('https://rebind.test/live', {
    limiter: makeLimiter(),
    lookup: async host => {
      hosts.push(host)
      lookupCount += 1
      return lookupCount === 1 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '10.0.0.8', family: 4 }]
    },
    fetch: async () => {
      fetchCount += 1
      return redirect('https://rebind.test/next')
    }
  })
  assert.equal(rebinding.ok, false)
  assert.match(rebinding.error, /内网/)
  assert.equal(fetchCount, 1)
  assert.equal(lookupCount, 2)
  assert.deepEqual(hosts, ['rebind.test', 'rebind.test'])

  let redirectCount = 0
  const looped = await StreamProbe.probeStreamUrl('https://public.test/live', {
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    limiter: makeLimiter(),
    fetch: async () => {
      redirectCount += 1
      return redirect(`https://public.test/hop-${redirectCount}`)
    }
  })
  assert.equal(looped.ok, false)
  assert.match(looped.error, /重定向超过 4 次/)
  assert.equal(redirectCount, 5)
})

test('v1.12 stream probe allows validated public redirects and reports final headers', async () => {
  const lookups = []
  const result = await StreamProbe.probeStreamUrl('https://public.test/live', {
    lookup: async host => {
      lookups.push(host)
      return [{ address: host === 'cdn.test' ? '93.184.216.35' : '93.184.216.34', family: 4 }]
    },
    limiter: makeLimiter(),
    fetch: async (url, init) => {
      assert.equal(init.redirect, 'manual')
      if (url.startsWith('https://public.test/')) return redirect('https://cdn.test/final.m3u8')
      return new Response('stream', {
        status: 200,
        headers: { 'content-type': 'audio/mpeg', 'icy-name': 'Public Radio', 'icy-br': '128' }
      })
    }
  })
  assert.equal(result.ok, true)
  assert.equal(result.status, 200)
  assert.equal(result.finalUrl, 'https://cdn.test/final.m3u8')
  assert.equal(result.redirects, 1)
  assert.equal(result.headers.icyName, 'Public Radio')
  assert.deepEqual(lookups, ['public.test', 'cdn.test'])
})

test('v1.12 fetchPublicText blocks local/private redirects, re-checks DNS and allows public text', async () => {
  for (const target of ['http://127.0.0.1/list.m3u', 'file:///etc/passwd', 'http://localhost./x', 'http://[::1]/x']) {
    let calls = 0
    const result = await StreamProbe.fetchPublicText('https://public.test/list.m3u', {
      limiter: makeLimiter(),
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetch: async () => {
        calls += 1
        return redirect(target)
      }
    })
    assert.equal(result.ok, false, target)
    assert.equal(calls, 1)
  }

  let lookupCount = 0
  let fetchCount = 0
  const rebound = await StreamProbe.fetchPublicText('https://rebind.test/list.m3u', {
    limiter: makeLimiter(),
    lookup: async () => {
      lookupCount += 1
      return [{ address: lookupCount === 1 ? '93.184.216.34' : '192.168.0.1', family: 4 }]
    },
    fetch: async () => {
      fetchCount += 1
      return redirect('https://rebind.test/other.m3u')
    }
  })
  assert.equal(rebound.ok, false)
  assert.equal(fetchCount, 1)
  assert.equal(lookupCount, 2)

  const ok = await StreamProbe.fetchPublicText('https://public.test/redirect.m3u', {
    limiter: makeLimiter(),
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetch: async url => url.includes('/redirect')
      ? redirect('https://cdn.test/final.xml')
      : new Response('#EXTM3U\n#EXTINF:-1,One\nhttps://cdn.test/one.m3u8', { status: 200 })
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.finalUrl, 'https://cdn.test/final.xml')
  assert.match(ok.text, /#EXTM3U/)
})

test('v1.12 artwork proxy rejects unsafe redirects and DNS rebinding on later hops', async () => {
  const png = makePng()
  const publicLookup = async host => [{ address: host === 'cdn.test' ? '93.184.216.35' : '93.184.216.34', family: 4 }]

  for (const target of [
    'http://127.0.0.1/secret.png',
    'https://10.0.0.5/secret.png',
    'file:///etc/passwd',
    'https://user:pass@cdn.test/logo.png',
    '//127.0.0.1/logo.png',
    'https://[::ffff:127.0.0.1]/logo.png',
    'https://[2002:7f00:1::]/logo.png'
  ]) {
    let calls = 0
    const proxy = Artwork.createArtworkProxy({
      lookupImpl: publicLookup,
      requestImpl: async () => {
        calls += 1
        return { redirect: target }
      }
    })
    await assert.rejects(() => proxy.getArtwork('https://cdn.test/logo.png'), error => {
      assert.equal(error instanceof Artwork.ArtworkError, true)
      assert.ok(error.status === 400 || error.status === 403, `${target} status ${error.status}`)
      return true
    })
    assert.equal(calls, 1, `${target} must be rejected before a second request`)
  }

  let lookupCount = 0
  let requestCount = 0
  const rebinding = Artwork.createArtworkProxy({
    lookupImpl: async () => {
      lookupCount += 1
      return [{ address: lookupCount === 1 ? '93.184.216.34' : '192.168.0.9', family: 4 }]
    },
    requestImpl: async () => {
      requestCount += 1
      return { redirect: 'https://cdn.test/next.png' }
    }
  })
  await assert.rejects(() => rebinding.getArtwork('https://cdn.test/logo.png'), /not public/)
  assert.equal(requestCount, 1)
  assert.equal(lookupCount, 2)

  let redirects = 0
  const looped = Artwork.createArtworkProxy({
    lookupImpl: publicLookup,
    requestImpl: async () => {
      redirects += 1
      return { redirect: `https://cdn.test/hop-${redirects}.png` }
    }
  })
  await assert.rejects(() => looped.getArtwork('https://cdn.test/logo.png'), /Too many/)
  assert.equal(redirects, 4)

  const hosts = []
  let final = false
  const goodProxy = Artwork.createArtworkProxy({
    lookupImpl: async host => {
      hosts.push(host)
      return [{ address: '93.184.216.34', family: 4 }]
    },
    requestImpl: async target => {
      if (target.syntax.host === 'cdn.test') return { redirect: 'https://cdn2.test/final.png' }
      final = true
      assert.equal(target.syntax.host, 'cdn2.test')
      return { buffer: png }
    }
  })
  const result = await goodProxy.getArtwork('https://cdn.test/logo.png')
  assert.equal(result.info.mime, 'image/png')
  assert.equal(result.source, 'network')
  assert.equal(final, true)
  assert.deepEqual(hosts, ['cdn.test', 'cdn2.test'])
})
