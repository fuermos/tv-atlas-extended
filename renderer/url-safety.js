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

  const api = { redactUrl, redactText, MAX_URL_DISPLAY }

  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (typeof window !== 'undefined') window.TVUrlSafety = api
})()