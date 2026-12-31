'use strict'

// 1.9.0: URL display / log redaction shared by renderer, main process and tests.
// Userinfo is always removed and any query string is replaced with "?…" so
// credential-bearing M3U/EPG/probe URLs never leak into status lines, logs,
// error messages or copied diagnostics.

;(function () {
  'use strict'

  const MAX_URL_DISPLAY = 320

  function truncate(value) {
    const text = String(value || '')
    if (text.length <= MAX_URL_DISPLAY) return text
    return text.slice(0, MAX_URL_DISPLAY - 1) + '…'
  }

  function isNonPublicIpv4(host) {
    const parts = host.split('.').map(part => Number(part))
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return true
    const [a, b, c] = parts
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true
    if (a === 192 && b === 168) return true
    if (a === 198 && (b === 18 || b === 19)) return true
    if (a === 198 && b === 51 && c === 100) return true
    if (a === 203 && b === 0 && c === 113) return true
    if (a >= 224) return true
    return false
  }

  function isNonPublicIpv6(host) {
    const value = host.toLowerCase().replace(/%.*$/, '')
    if (value === '::' || value === '::1') return true
    if (/^f[cd][0-9a-f]{0,2}:/.test(value)) return true
    if (/^fe[89ab][0-9a-f]?:/.test(value) || /^fe[c-f][0-9a-f]?:/.test(value)) return true
    if (/^ff[0-9a-f]{0,2}:/.test(value)) return true
    if (/^2001:db8:/.test(value) || /^3fff:/.test(value)) return true
    if (/^2001:0:/.test(value)) return true
    if (/^2002:/.test(value)) return true
    if (/^64:ff9b:/.test(value)) return true
    if (/^::ffff:/.test(value)) {
      const tail = value.slice('::ffff:'.length)
      if (tail.includes('.')) return isNonPublicIpv4(tail)
      const hex = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
      if (!hex) return true
      const high = parseInt(hex[1], 16)
      const low = parseInt(hex[2], 16)
      return isNonPublicIpv4([high >> 8, high & 255, low >> 8, low & 255].join('.'))
    }
    return false
  }

  // Renderer-side hint used before retrying a failed direct stream through the
  // same-origin /stream relay. It blocks obvious loopback / LAN / reserved
  // literals and single-label hostnames; the main process relay still performs
  // the authoritative DNS + public-address check for every request.
  function isLikelyPublicStreamUrl(raw) {
    const value = String(raw === undefined || raw === null ? '' : raw).trim()
    if (!value || value.length > 2048) return false
    if (/[\s\u0000-\u001f\u007f\\]/.test(value)) return false
    let parsed
    try { parsed = new URL(value) } catch (error) { return false }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (parsed.username || parsed.password) return false
    let host = String(parsed.hostname || '').toLowerCase().replace(/\.$/, '')
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
    if (!host) return false
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
        host.endsWith('.internal') || host.endsWith('.home.arpa')) return false
    if (host.includes(':')) return !isNonPublicIpv6(host)
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return !isNonPublicIpv4(host)
    if (!host.includes('.')) return false
    return true
  }

  function redactUrl(raw) {
    const value = String(raw === undefined || raw === null ? '' : raw).trim()
    if (!value) return ''
    try {
      const parsed = new URL(value)
      parsed.username = ''
      parsed.password = ''
      const hadQuery = Boolean(parsed.search)
      parsed.search = ''
      parsed.hash = ''
      return truncate(parsed.href + (hadQuery ? '?…' : ''))
    } catch (error) {
      let out = value
      // Strip any scheme://userinfo@ authority and bare userinfo@ prefix.
      out = out.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#\s]*@/i, '$1')
      out = out.replace(/^\/\/[^/?#\s]*@/, '//')
      out = out.replace(/^[^/?#\s]+@(?=[^/?#\s]+)/, '')
      const hashAt = out.indexOf('#')
      if (hashAt >= 0) out = out.slice(0, hashAt)
      const queryAt = out.indexOf('?')
      if (queryAt >= 0) out = out.slice(0, queryAt) + '?…'
      return truncate(out)
    }
  }

  function redactText(text) {
    const value = String(text === undefined || text === null ? '' : text)
    return value.replace(/https?:\/\/[^\s"'<>]+/gi, match => {
      const tailMatch = /[),.;\]]+$/.exec(match)
      const tail = tailMatch ? tailMatch[0] : ''
      const core = tail ? match.slice(0, match.length - tail.length) : match
      return redactUrl(core) + tail
    })
  }

  const api = { redactUrl, redactText, isLikelyPublicStreamUrl, MAX_URL_DISPLAY }

  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (typeof window !== 'undefined') window.TVUrlSafety = api
})()