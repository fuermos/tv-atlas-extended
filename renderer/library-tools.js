'use strict'

// 1.7.0: pure helpers for custom M3U playlists, XMLTV EPG and virtualized list
// windows. No DOM/Node APIs so the same file works in the renderer and tests.

;(function () {
  'use strict'

  const MAX_STATIONS = 500
  const MAX_MIRRORS = 6
  const MAX_PROGRAMMES = 5000
  const MAX_M3U_CHARS = 4 * 1024 * 1024
  const MAX_XMLTV_CHARS = 12 * 1024 * 1024
  const DEFAULT_EPG_PAST_MS = 3 * 60 * 60 * 1000
  const DEFAULT_EPG_FUTURE_MS = 48 * 60 * 60 * 1000

  function fnv1a(text, seed) {
    let hash = seed >>> 0
    const value = String(text || '')
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return hash >>> 0
  }

  function shortHash(text) {
    const a = fnv1a(text, 0x811c9dc5).toString(16).padStart(8, '0')
    const b = fnv1a(text, 0x9e3779b9).toString(16).padStart(8, '0')
    return (a + b).slice(0, 16)
  }

  function cleanLine(value) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  }

  function safeHttpUrl(raw) {
    const value = String(raw || '').trim()
    if (!value || value.length > 2048) return ''
    if (/[\s\u0000-\u001f\u007f\\]/.test(value)) return ''
    if (!/^https?:\/\//i.test(value)) return ''
    try {
      const parsed = new URL(value)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
      if (parsed.username || parsed.password) return ''
      if (!parsed.hostname) return ''
      return parsed.href
    } catch (error) {
      return ''
    }
  }

  function parseM3uAttrs(line) {
    const attrs = {}
    const pattern = /([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"/g
    let match
    while ((match = pattern.exec(line))) {
      attrs[match[1].toLowerCase()] = match[2]
    }
    const unquoted = /([A-Za-z0-9_-]+)\s*=\s*([^\s",]+)/g
    while ((match = unquoted.exec(line))) {
      const key = match[1].toLowerCase()
      if (!(key in attrs)) attrs[key] = match[2]
    }
    return attrs
  }

  function parseM3u(text, options) {
    const opts = options || {}
    const kind = opts.kind === 'radio' ? 'radio' : 'tv'
    const source = String(text || '')
    const lines = (source.length > MAX_M3U_CHARS ? source.slice(0, MAX_M3U_CHARS) : source).split(/\r?\n/)
    const stations = []
    const byChannelKey = new Map()
    const seen = new Set()
    let pending = null
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line) continue
      if (line.startsWith('#EXTINF')) {
        const comma = line.indexOf(',')
        const meta = comma >= 0 ? line.slice(0, comma) : line
        const title = comma >= 0 ? cleanLine(line.slice(comma + 1)) : ''
        const attrs = parseM3uAttrs(meta)
        pending = {
          name: title || cleanLine(attrs['tvg-name'] || '') || '',
          tvgId: cleanLine(attrs['tvg-id'] || ''),
          tvgName: cleanLine(attrs['tvg-name'] || ''),
          logo: safeHttpUrl(attrs['tvg-logo'] || attrs.logo || ''),
          group: cleanLine(attrs['group-title'] || '')
        }
        continue
      }
      if (line.startsWith('#')) continue
      const url = safeHttpUrl(line)
      if (!url) {
        pending = null
        continue
      }
      let name = pending ? pending.name : ''
      if (!name) {
        try { name = new URL(url).hostname } catch (error) { name = 'Custom channel' }
      }
      name = cleanLine(name).slice(0, 120) || 'Custom channel'
      const dedupeKey = name + '|' + url
      const meta = pending || {}
      pending = null
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      const tvgId = meta.tvgId || ''
      const channelKey = tvgId ? 'id:' + tvgId.toLowerCase() : 'name:' + name.toLowerCase()
      const existing = byChannelKey.get(channelKey)
      if (existing) {
        if (url !== existing.url && !existing.mirrors.includes(url) && existing.mirrors.length < MAX_MIRRORS) {
          existing.mirrors.push(url)
        }
        if (!existing.favicon && meta.logo) existing.favicon = meta.logo
        if (!existing.tvgId && tvgId) existing.tvgId = tvgId
        if (!existing.groupTitle && meta.group) {
          existing.groupTitle = meta.group
          existing.tags = meta.group
        }
        continue
      }
      const station = {
        uuid: `m3u-${shortHash(dedupeKey)}`,
        name,
        url,
        mirrors: [],
        homepage: '',
        favicon: meta.logo || '',
        country: '自定义源',
        countryCode: '',
        state: '',
        language: '',
        tags: meta.group || '自定义 M3U',
        codec: '',
        bitrate: 0,
        votes: 0,
        clicks: 0,
        latitude: null,
        longitude: null,
        kind,
        tvgId,
        groupTitle: meta.group || '',
        custom: true
      }
      byChannelKey.set(channelKey, station)
      stations.push(station)
      if (stations.length >= MAX_STATIONS) break
    }
    return stations
  }

  function safeCodePoint(value) {
    const code = Number(value)
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return ''
    if (code >= 0xd800 && code <= 0xdfff) return ''
    try { return String.fromCodePoint(code) } catch (error) { return '' }
  }

  function decodeXml(text) {
    return String(text || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => safeCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_m, dec) => safeCodePoint(Number(dec)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function isUnsafeXmltv(source) {
    const raw = String(source || '')
    if (raw.length > MAX_XMLTV_CHARS) return true
    return /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw)
  }

  function parseXmltvTime(value) {
    const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\s*([+-])(\d{2})(\d{2}))?/.exec(String(value || '').trim())
    if (!match) return NaN
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const hour = Number(match[4])
    const minute = Number(match[5])
    const second = Number(match[6] || 0)
    let ms = Date.UTC(year, month - 1, day, hour, minute, second)
    if (match[7]) {
      const offsetMinutes = Number(match[8]) * 60 + Number(match[9])
      ms -= (match[7] === '+' ? 1 : -1) * offsetMinutes * 60000
    } else {
      ms = new Date(year, month - 1, day, hour, minute, second).getTime()
    }
    return Number.isFinite(ms) ? ms : NaN
  }

  function parseXmltv(xml, options) {
    const opts = options || {}
    const now = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now()
    const windowStart = Number.isFinite(Number(opts.windowStartMs)) ? Number(opts.windowStartMs) : now - DEFAULT_EPG_PAST_MS
    const windowEnd = Number.isFinite(Number(opts.windowEndMs)) ? Number(opts.windowEndMs) : now + DEFAULT_EPG_FUTURE_MS
    const source = String(xml || '')
    if (isUnsafeXmltv(source)) {
      return { channels: [], channelNames: {}, programmes: [], byChannel: {}, rejected: true }
    }
    const channels = []
    const channelNames = {}
    const channelPattern = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi
    let match
    while ((match = channelPattern.exec(source))) {
      const attrs = parseM3uAttrs(match[1])
      const id = cleanLine(attrs.id || '')
      if (!id) continue
      const nameMatch = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/i.exec(match[2])
      const iconMatch = /<icon\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(match[2])
      const name = nameMatch ? cleanLine(decodeXml(nameMatch[1])) : id
      channelNames[id] = name
      channels.push({ id, name, icon: safeHttpUrl(iconMatch ? iconMatch[1] : '') })
      if (channels.length >= 2000) break
    }
    const raw = []
    const programmePattern = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi
    while ((match = programmePattern.exec(source))) {
      const attrs = parseM3uAttrs(match[1])
      const channelId = cleanLine(attrs.channel || '')
      const startMs = parseXmltvTime(attrs.start || '')
      const endMs = parseXmltvTime(attrs.stop || '')
      if (!channelId || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue
      if (endMs < windowStart || startMs > windowEnd) continue
      const body = match[2]
      const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body)
      const descMatch = /<desc\b[^>]*>([\s\S]*?)<\/desc>/i.exec(body)
      const title = titleMatch ? cleanLine(decodeXml(titleMatch[1])) : ''
      if (!title) continue
      raw.push({
        channelId,
        startMs,
        endMs,
        title: title.slice(0, 200),
        desc: (descMatch ? cleanLine(decodeXml(descMatch[1])) : '').slice(0, 500)
      })
      if (raw.length >= MAX_PROGRAMMES * 2) break
    }
    raw.sort((a, b) => a.startMs - b.startMs)
    const programmes = raw.slice(0, MAX_PROGRAMMES)
    const byChannel = {}
    for (const item of programmes) {
      if (!byChannel[item.channelId]) byChannel[item.channelId] = []
      byChannel[item.channelId].push(item)
    }
    return { channels, channelNames, programmes, byChannel }
  }

  function lookupCurrentNext(parsedEpg, channelId, nowMs) {
    if (!parsedEpg || !channelId) return { current: null, next: null }
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now()
    const list = parsedEpg.byChannel && parsedEpg.byChannel[channelId]
      ? parsedEpg.byChannel[channelId]
      : (Array.isArray(parsedEpg) ? parsedEpg.filter((item) => item && item.channelId === channelId) : [])
    if (!list || !list.length) return { current: null, next: null }
    const sorted = list.slice().sort((a, b) => a.startMs - b.startMs)
    let current = null
    let next = null
    for (const item of sorted) {
      if (item.startMs <= now && now < item.endMs) {
        current = item
        continue
      }
      if (item.startMs > now) {
        next = item
        break
      }
    }
    if (!current) {
      const firstUpcoming = sorted.find((item) => item.endMs > now) || null
      next = firstUpcoming && firstUpcoming.startMs > now ? firstUpcoming : null
    }
    return { current, next }
  }

  function rebuildEpgState(programmes) {
    const list = Array.isArray(programmes) ? programmes.slice().sort((a, b) => a.startMs - b.startMs) : []
    const byChannel = {}
    for (const item of list) {
      if (!item || !item.channelId) continue
      if (!byChannel[item.channelId]) byChannel[item.channelId] = []
      byChannel[item.channelId].push(item)
    }
    return { channels: [], channelNames: {}, programmes: list, byChannel }
  }

  function formatProgrammeTime(ms) {
    const date = new Date(Number(ms) || 0)
    const pad = (value) => String(value).padStart(2, '0')
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  }

  function computeWindow(total, scrollTop, rowHeight, viewportHeight, overscan) {
    const count = Math.max(0, Math.floor(Number(total) || 0))
    const height = Math.max(1, Number(rowHeight) || 1)
    const view = Math.max(0, Number(viewportHeight) || 0)
    const pad = Math.max(0, Math.floor(Number(overscan) || 0))
    const top = Math.max(0, Math.min(count * height, Number(scrollTop) || 0))
    const start = Math.max(0, Math.floor(top / height) - pad)
    const end = Math.min(count, Math.ceil((top + view) / height) + pad)
    return { start, end, offsetY: start * height }
  }

  window.TVLibraryTools = {
    parseM3u,
    parseM3uAttrs,
    parseXmltv,
    parseXmltvTime,
    lookupCurrentNext,
    rebuildEpgState,
    formatProgrammeTime,
    computeWindow,
    shortHash,
    safeHttpUrl,
    cleanLine,
    decodeXml,
    isUnsafeXmltv,
    MAX_STATIONS,
    MAX_MIRRORS,
    MAX_PROGRAMMES,
    MAX_M3U_CHARS,
    MAX_XMLTV_CHARS
  }
})()