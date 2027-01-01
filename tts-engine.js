'use strict'

// 1.7.0: lightweight Edge TTS client (no Python sidecar). Speaks the public
// Edge read-aloud WebSocket protocol directly and returns MP3 audio buffers.
// Failures are always reported as structured errors; callers must never let
// speech synthesis block or break subtitles.

const crypto = require('crypto')
const WebSocket = require('ws')
const {
  normalizeTtsProvider,
  resolveMiliVoice,
  listMiliVoices,
  DEFAULT_MILI_VOICE
} = require('./mili-tts-shared')

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const EDGE_ORIGIN = 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold'
const EDGE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0'
const EDGE_GEC_VERSION = '2-143.0.3650.75'
const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'
const DEFAULT_TIMEOUT_MS = 15000
const MAX_TEXT_CHARS = 2000
const MAX_AUDIO_BYTES = 8 * 1024 * 1024
const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024

const VOICE_CATALOG = Object.freeze({
  'zh-Hans': [
    { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 女声（默认）' },
    { id: 'zh-CN-YunxiNeural', label: '云希 · 男声' },
    { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 女声' },
    { id: 'zh-CN-YunyangNeural', label: '云扬 · 男声' }
  ],
  'zh-Hant': [
    { id: 'zh-TW-HsiaoChenNeural', label: '曉臻 · 女声（默认）' },
    { id: 'zh-TW-YunJheNeural', label: '雲哲 · 男声' },
    { id: 'zh-TW-HsiaoYuNeural', label: '曉雨 · 女声' }
  ],
  en: [
    { id: 'en-US-AriaNeural', label: 'Aria · Female (default)' },
    { id: 'en-US-GuyNeural', label: 'Guy · Male' },
    { id: 'en-US-JennyNeural', label: 'Jenny · Female' },
    { id: 'en-US-DavisNeural', label: 'Davis · Male' }
  ],
  ja: [
    { id: 'ja-JP-NanamiNeural', label: '七海 · 女声（默认）' },
    { id: 'ja-JP-KeitaNeural', label: '圭太 · 男声' }
  ],
  ko: [
    { id: 'ko-KR-SunHiNeural', label: '선히 · 여성（默认）' },
    { id: 'ko-KR-InJoonNeural', label: '인준 · 남성' }
  ],
  es: [
    { id: 'es-ES-ElviraNeural', label: 'Elvira · Femenino (predeterminado)' },
    { id: 'es-ES-AlvaroNeural', label: 'Álvaro · Masculino' }
  ],
  fr: [
    { id: 'fr-FR-DeniseNeural', label: 'Denise · Féminin (par défaut)' },
    { id: 'fr-FR-HenriNeural', label: 'Henri · Masculin' }
  ],
  de: [
    { id: 'de-DE-KatjaNeural', label: 'Katja · Weiblich (Standard)' },
    { id: 'de-DE-ConradNeural', label: 'Conrad · Männlich' }
  ],
  ru: [
    { id: 'ru-RU-SvetlanaNeural', label: 'Светлана · Женский (по умолчанию)' },
    { id: 'ru-RU-DmitryNeural', label: 'Дмитрий · Мужской' }
  ],
  pt: [
    { id: 'pt-BR-FranciscaNeural', label: 'Francisca · Feminino (padrão)' },
    { id: 'pt-BR-AntonioNeural', label: 'Antônio · Masculino' }
  ]
})

const DEFAULT_VOICE_BY_LANGUAGE = Object.freeze(
  Object.fromEntries(Object.entries(VOICE_CATALOG).map(([lang, list]) => [lang, list[0].id]))
)

function normalizeTargetLanguage(language) {
  return VOICE_CATALOG[language] ? language : 'zh-Hans'
}

function getVoices(targetLanguage) {
  const lang = normalizeTargetLanguage(targetLanguage)
  return VOICE_CATALOG[lang].map((voice) => Object.assign({}, voice))
}

function defaultVoiceFor(targetLanguage) {
  return DEFAULT_VOICE_BY_LANGUAGE[normalizeTargetLanguage(targetLanguage)]
}

function resolveVoice(targetLanguage, requested) {
  const lang = normalizeTargetLanguage(targetLanguage)
  const raw = String(requested || '').trim()
  if (raw && /^[a-zA-Z0-9-]{3,80}$/.test(raw)) {
    const known = Object.values(VOICE_CATALOG).some((list) => list.some((voice) => voice.id === raw))
    if (known) return raw
  }
  return defaultVoiceFor(lang)
}

function voiceLanguageCode(voice) {
  const m = /^([a-z]{2}-[A-Z]{2})-/i.exec(String(voice || ''))
  return m ? m[1] : 'zh-CN'
}

function escapeXml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function clampRate(rate) {
  const n = Number(rate)
  if (!Number.isFinite(n)) return 0
  return Math.max(-50, Math.min(50, Math.round(n)))
}

function buildEdgeSsml({ text, voice, rate }) {
  const clean = String(text || '').normalize('NFKC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_CHARS)
  if (!clean) throw new Error('TTS 文本为空')
  const rateValue = clampRate(rate)
  const sign = rateValue >= 0 ? '+' : ''
  const lang = voiceLanguageCode(voice)
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'>` +
    `<voice name='${voice}'><prosody pitch='+0Hz' rate='${sign}${rateValue}%' volume='+0%'>${escapeXml(clean)}</prosody></voice></speak>`
}

// --- Sec-MS-GEC v2 token (required by the Edge endpoint since 2026-10) ---
// Port of the v2 token derivation used by edge-tts 7.3.x. The endpoint now
// rejects the old SHA-256-only token with HTTP 403, so this must stay in sync
// with the client version above.
const U32 = 0xFFFFFFFF
const SHA256_INITIAL = [
  0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19
]
const SHA256_STATE = [
  0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2
]
const SHA256_SCHEDULE = [
  0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6,
  0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564
]
const SHA256_ROUND_CONSTANTS = [
  0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
  0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
  0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
  0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
  0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
  0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
  0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
  0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2
]
const SHA256_ADJUSTMENT = 0xC9DC06A7
const SHA256_BLOCK_CONSTANTS = SHA256_ROUND_CONSTANTS.slice(0, 14).concat([SHA256_ADJUSTMENT], SHA256_ROUND_CONSTANTS.slice(15))
const SHA256_SIGMA0_ADJUSTMENT = 0x059C0B80
const SHA256_SIGMA1_ADJUSTMENT = 0x000B92C0
const CS64_COEFFICIENTS = [
  [0xE82E91B1, 0xB32700D0], [0x44DE24C6, 0x88DFF51D], [0x3BEB65BC, 0x29514038], [0xC89C5933, 0xB328CBDF],
  [0x8D1EC211, 0xD405B4D5], [0x314EF5D5, 0x26E55F3C], [0xE92491B1, 0x607801C6], [0xF0A5B9D5, 0x82B2C1FB],
  [0x06064CF3, 0xFA51A3DA], [0xDA79FA60, 0x207CC464], [0xBED20560, 0x3C3C74F3], [0x89F9C9F8, 0xD2D14B61],
  [0x35FA38C6, 0xBB04A2C1], [0xCB49E3C6, 0xC5626167]
]
const CS64_FACTOR = 0x82893933
const CS64_ADJUSTMENT0 = 0xF2F90B1A
const CS64_ADJUSTMENT1 = 0x0B1A0000

function u32(value) {
  return value >>> 0
}

function imul32(a, b) {
  return Math.imul(a >>> 0, b >>> 0) >>> 0
}

function rol16(value) {
  const v = value >>> 0
  return ((v << 16) | (v >>> 16)) >>> 0
}

function rotr32(value, bits) {
  const v = value >>> 0
  return ((v >>> bits) | (v << (32 - bits))) >>> 0
}

function wordsLe4Even(data) {
  const paddedLen = data.length + (((-data.length) % 4) + 4) % 4
  const padded = Buffer.alloc(paddedLen)
  data.copy(padded)
  if (!paddedLen) return []
  const words = []
  for (let offset = 0; offset < paddedLen; offset += 4) words.push(padded.readUInt32LE(offset))
  if (words.length % 2) words.push(0)
  return words
}

function sigma0(value) {
  const v = value >>> 0
  return ((v >>> 7) ^ (v << 25) ^ (v >>> 18) ^ (v << 14) ^ (v >>> 3)) >>> 0
}

function sigma1(value) {
  const v = value >>> 0
  return ((v >>> 17) ^ (v << 15) ^ (v >>> 19) ^ (v << 13) ^ (v >>> 10)) >>> 0
}

function sha256Rounds(state, words, firstRound) {
  const start = firstRound || 0
  const constants = start === 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS
  let a = state[0] >>> 0
  let b = state[1] >>> 0
  let c = state[2] >>> 0
  let d = state[3] >>> 0
  let e = state[4] >>> 0
  let f = state[5] >>> 0
  let g = state[6] >>> 0
  let h = state[7] >>> 0
  for (let i = start; i < 64; i += 1) {
    const bigS1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0
    const ch = (g ^ (e & (f ^ g))) >>> 0
    const t1 = (h + bigS1 + ch + constants[i] + words[i]) >>> 0
    const bigS0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0
    const maj = ((a & b) | (c & (a | b))) >>> 0
    const t2 = (bigS0 + maj) >>> 0
    h = g
    g = f
    f = e
    e = (d + t1) >>> 0
    d = c
    c = b
    b = a
    a = (t1 + t2) >>> 0
  }
  return [a, b, c, d, e, f, g, h]
}

function expandSha256Schedule(words, firstWord) {
  const start = firstWord || 16
  for (let index = start; index < 64; index += 1) {
    const x = words[index - 2] >>> 0
    const y = words[index - 15] >>> 0
    const s1 = ((x >>> 17) ^ (x << 15) ^ (x >>> 19) ^ (x << 13) ^ (x >>> 10)) >>> 0
    const s0 = ((y >>> 7) ^ (y << 25) ^ (y >>> 18) ^ (y << 14) ^ (y >>> 3)) >>> 0
    words[index] = (s1 + words[index - 7] + s0 + words[index - 16]) >>> 0
  }
}

function sha256Init(data) {
  const words = new Array(14).fill(0)
  words.push(data.readUIntBE(0, 3))
  words.push(data.readUIntBE(3, 4))
  for (let index = 16; index < 30; index += 1) {
    let value = SHA256_SCHEDULE[index - 16]
    if (index - 2 >= 14) {
      value += (index === 16 ? (sigma1(words[index - 2]) ^ SHA256_SIGMA1_ADJUSTMENT) : sigma1(words[index - 2]))
    }
    if (index - 7 >= 14) value += words[index - 7]
    if (index - 15 >= 14) {
      value += (index === 29 ? (sigma0(words[index - 15]) ^ SHA256_SIGMA0_ADJUSTMENT) : sigma0(words[index - 15]))
    }
    words.push(value >>> 0)
  }
  words.push((sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + SHA256_ADJUSTMENT - SHA256_ROUND_CONSTANTS[14]) >>> 0)
  expandSha256Schedule(words, 31)
  const working = sha256Rounds(SHA256_STATE, words, 14)
  return SHA256_INITIAL.map((value, index) => (value + working[index]) >>> 0)
}

function sha256DigestV2(data) {
  if (data.length < 7) throw new Error('Token salt must contain at least seven bytes')
  const length = 57 + data.length
  const zeroCount = (((55 - length) % 64) + 64) % 64
  const lengthBytes = Buffer.alloc(8)
  lengthBytes.writeBigUInt64BE(BigInt(length * 8))
  const padded = Buffer.concat([data.subarray(7), Buffer.from([0x80]), Buffer.alloc(zeroCount), lengthBytes])
  let state = sha256Init(data.subarray(0, 7))
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words = []
    for (let i = 0; i < 16; i += 1) words.push(padded.readUInt32BE(offset + i * 4))
    expandSha256Schedule(words, 16)
    const working = sha256Rounds(state, words, 0)
    state = state.map((value, index) => (value + working[index]) >>> 0)
  }
  const out = Buffer.alloc(32)
  state.forEach((value, index) => out.writeUInt32BE(value, index * 4))
  return out
}

function cs64Digest(data, digest) {
  let keyA = (digest.readUInt32LE(0) | 1) >>> 0
  let keyB = (digest.readUInt32LE(4) | 1) >>> 0
  const factors = [imul32(keyA, CS64_FACTOR), imul32(keyB, CS64_FACTOR)]
  const terms = []
  const offsets = []
  for (let index = 0; index < CS64_COEFFICIENTS.length; index += 1) {
    terms.push(imul32(CS64_COEFFICIENTS[index][0], factors[index % 2]))
    offsets.push(CS64_COEFFICIENTS[index][1] >>> 0)
  }
  const words = wordsLe4Even(Buffer.concat([Buffer.from([0]), data]))
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] >>> 0
    let term = imul32(word, index % 2 === 0 ? keyA : keyB)
    let offset = imul32(rol16(word), index % 2 === 0 ? 0xEF0569FB : 0xC31713DB)
    if (index === 0) {
      term = (term + imul32(CS64_ADJUSTMENT0, factors[0])) >>> 0
      offset = (offset + CS64_ADJUSTMENT1) >>> 0
    }
    terms.push(term >>> 0)
    offsets.push(offset >>> 0)
  }
  let swapAcc = 0
  let swapLast = 0
  let state = 0
  let acc = 0
  for (let index = 0; index < terms.length; index += 2) {
    const x = terms[index] >>> 0
    const y = terms[index + 1] >>> 0
    let t = rol16((offsets[index] + x) >>> 0)
    let q = imul32(t, 0x76F50F34)
    swapAcc = (swapAcc + ((imul32(rol16(q), 0xC3EFEA97) + q) >>> 0)) >>> 0
    t = rol16((offsets[index + 1] + y) >>> 0)
    q = imul32(t, 0x1881CE3C)
    swapLast = (imul32(rol16(q), 0x35BD1EC9) + q) >>> 0
    swapAcc = (swapAcc + swapLast) >>> 0

    state = (imul32(state, keyA) + x) >>> 0
    state = imul32(rol16(state), 0xCF98B111)
    state = imul32(rol16(state), 0x87085B9F)
    state = imul32(rol16(state), 0x12CEB96D)
    state = imul32(rol16(state), 0x257E1D83)
    acc = (acc + state) >>> 0
    t = (imul32(state, keyB) + y) >>> 0
    t = imul32(rol16(t), 0xA27416F5)
    t = imul32(rol16(t), 0xD38396FF)
    state = imul32(rol16(imul32(rol16(t), 0x7C932B89)), 0xBFA49F69)
    acc = (acc + state) >>> 0
  }
  return [(swapLast ^ state) >>> 0, (swapAcc ^ acc) >>> 0]
}

function u32leHex(value) {
  const buf = Buffer.alloc(4)
  buf.writeUInt32LE(value >>> 0, 0)
  return buf.toString('hex').toUpperCase()
}

function tokenHashV2(data) {
  const digest = sha256DigestV2(data)
  const cs = cs64Digest(data, digest)
  const cs64 = u32leHex(cs[0]) + u32leHex(cs[1])
  return [cs64, digest.toString('hex').toUpperCase()]
}

function generateSecMsGecV2(unixTimestampMs) {
  const WIN_EPOCH = 11644473600
  const seconds = Math.floor((Number.isFinite(unixTimestampMs) ? unixTimestampMs : Date.now()) / 1000) + WIN_EPOCH
  const rounded = seconds - (seconds % 300)
  const ticks = BigInt(rounded) * 10000000n
  const strToHash = Buffer.from(`${ticks.toString()}${TRUSTED_CLIENT_TOKEN}`, 'ascii')
  const [cs64, sha] = tokenHashV2(strToHash)
  return `${cs64}-${sha}`
}

function secMsGec(nowMs) {
  return generateSecMsGecV2(nowMs)
}

function buildEdgeUrl(nowMs) {
  const connectionId = crypto.randomUUID().replace(/-/g, '')
  const gec = secMsGec(nowMs)
  return `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&ConnectionId=${connectionId}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${EDGE_GEC_VERSION}`
}

function buildSpeechConfigMessage(timestamp) {
  return `X-Timestamp:${timestamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
    JSON.stringify({
      context: {
        synthesis: {
          audio: {
            metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
            outputFormat: OUTPUT_FORMAT
          }
        }
      }
    })
}

function buildSsmlMessage(requestId, timestamp, ssml) {
  return `X-RequestId:${requestId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${timestamp}\r\nPath:ssml\r\n\r\n${ssml}`
}

function parseBinaryFrame(data) {
  if (!data || data.length < 2) return null
  const headerLength = data.readUInt16BE(0)
  if (headerLength <= 0 || headerLength + 2 > data.length) return null
  const header = data.slice(2, 2 + headerLength).toString('utf8')
  const audio = data.slice(2 + headerLength)
  if (!/Path:\s*audio|Content-Type:\s*audio\//i.test(header) || !audio.length) return null
  return audio
}

function synthesizeEdgeOnce(options) {
  const opts = options || {}
  const text = String(opts.text || '').trim()
  if (!text) return Promise.reject(new Error('TTS 文本为空'))
  const voice = resolveVoice(opts.targetLanguage, opts.voice)
  const rate = clampRate(opts.rate)
  const timeoutMs = Math.max(3000, Math.min(30000, Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS))
  const ssml = buildEdgeSsml({ text, voice, rate })
  const requestId = crypto.randomUUID().replace(/-/g, '')
  const timestamp = new Date().toISOString()
  const externalSignal = opts.signal || null

  return new Promise((resolve, reject) => {
    let settled = false
    let audioBytes = 0
    const chunks = []
    let ws
    const cleanup = () => {
      clearTimeout(timer)
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort)
    }
    const finish = (error, result) => {
      if (settled) return
      settled = true
      cleanup()
      try { if (ws && ws.readyState <= 1) ws.terminate() } catch (e) { /* ignore */ }
      if (error) reject(error)
      else resolve(result)
    }
    const onAbort = () => {
      const err = new Error('TTS 已取消')
      err.name = 'AbortError'
      finish(err)
    }
    const timer = setTimeout(() => {
      const err = new Error('Edge TTS 超时')
      err.code = 'ETIMEDOUT'
      finish(err)
    }, timeoutMs)
    if (externalSignal) {
      if (externalSignal.aborted) {
        onAbort()
        return
      }
      externalSignal.addEventListener('abort', onAbort, { once: true })
    }

    try {
      ws = new WebSocket(buildEdgeUrl(Date.now()), {
        headers: {
          Origin: EDGE_ORIGIN,
          'User-Agent': EDGE_UA,
          'Accept-Encoding': 'gzip, deflate, br',
          'Accept-Language': 'en-US,en;q=0.9',
          Pragma: 'no-cache',
          'Cache-Control': 'no-cache',
          Cookie: `muid=${crypto.randomBytes(16).toString('hex').toUpperCase()};`
        },
        handshakeTimeout: 10000,
        maxPayload: MAX_WS_PAYLOAD_BYTES,
        perMessageDeflate: false
      })
    } catch (error) {
      finish(error)
      return
    }

    ws.on('open', () => {
      try {
        ws.send(buildSpeechConfigMessage(timestamp))
        ws.send(buildSsmlMessage(requestId, timestamp, ssml))
      } catch (error) {
        finish(error)
      }
    })
    ws.on('message', (data, isBinary) => {
      try {
        const payloadBytes = Buffer.isBuffer(data) ? data.length : (ArrayBuffer.isView(data) ? data.byteLength : Buffer.byteLength(String(data || ''), 'utf8'))
        if (payloadBytes > MAX_WS_PAYLOAD_BYTES) {
          finish(new Error('Edge TTS 单帧消息超过 2MB 上限'))
          return
        }
        if (isBinary || (Buffer.isBuffer(data) && parseBinaryFrame(data))) {
          const audio = Buffer.isBuffer(data) ? parseBinaryFrame(data) : null
          if (audio && audio.length) {
            audioBytes += audio.length
            if (audioBytes > MAX_AUDIO_BYTES) {
              finish(new Error('Edge TTS 音频超过 8MB 上限'))
              return
            }
            chunks.push(audio)
          }
          return
        }
        const textMessage = Buffer.isBuffer(data) ? data.toString('utf8') : String(data || '')
        const headerEnd = textMessage.indexOf('\r\n\r\n')
        const header = headerEnd >= 0 ? textMessage.slice(0, headerEnd) : textMessage
        if (/Path:\s*turn\.end/i.test(header)) {
          if (!audioBytes) {
            finish(new Error('Edge TTS 未返回音频'))
            return
          }
          const audio = Buffer.concat(chunks, audioBytes)
          finish(null, {
            audio,
            mime: 'audio/mpeg',
            voice,
            targetLanguage: normalizeTargetLanguage(opts.targetLanguage),
            rate,
            bytes: audio.length,
            durationMs: Math.round((audio.length * 8 / 48000) * 1000)
          })
          return
        }
        if (/Path:\s*response/i.test(header) && /error/i.test(header)) {
          finish(new Error('Edge TTS 服务返回错误'))
        }
      } catch (error) {
        finish(error)
      }
    })
    ws.on('error', (error) => {
      const err = new Error(`Edge TTS 连接失败: ${(error && error.message) || error}`)
      err.code = (error && error.code) || 'EWS'
      finish(err)
    })
    ws.on('unexpected-response', (request, response) => {
      const err = new Error(`Edge TTS 握手失败 HTTP ${response && response.statusCode}`)
      err.code = `EHTTP${response && response.statusCode}`
      finish(err)
    })
    ws.on('close', (code, reason) => {
      if (!settled) {
        const err = new Error(`Edge TTS 连接提前关闭 (${code}${reason && reason.length ? ' ' + reason.toString() : ''})`)
        finish(err)
      }
    })
  })
}

async function synthesizeEdgeSpeech(options) {
  const opts = options || {}
  const maxAttempts = Math.max(1, Math.min(3, Number(opts.attempts) || 2))
  const signal = opts.signal || null
  let lastError = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal && signal.aborted) {
      const err = new Error('TTS 已取消')
      err.name = 'AbortError'
      throw err
    }
    try {
      return await synthesizeEdgeOnce(opts)
    } catch (error) {
      lastError = error
      if (error && error.name === 'AbortError') throw error
      if (attempt >= maxAttempts) break
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 350 * attempt)
        const onAbort = () => {
          clearTimeout(timer)
          const err = new Error('TTS 已取消')
          err.name = 'AbortError'
          reject(err)
        }
        if (signal) {
          if (signal.aborted) onAbort()
          else signal.addEventListener('abort', onAbort, { once: true })
        }
      })
    }
  }
  throw lastError || new Error('Edge TTS 失败')
}

class TtsService {
  constructor(options) {
    const opts = options || {}
    this.cache = opts.cache || null
    this.synthesizer = typeof opts.synthesizer === 'function' ? opts.synthesizer : synthesizeEdgeSpeech
    this.miliSynthesizer = typeof opts.miliSynthesizer === 'function' ? opts.miliSynthesizer : null
    this.log = typeof opts.log === 'function' ? opts.log : () => {}
    this.inflight = new Map()
  }

  async synthesize(request) {
    const input = request || {}
    const text = String(input.text || '').trim()
    const targetLanguage = normalizeTargetLanguage(input.targetLanguage || input.language)
    const requestedProvider = String(input.provider || '').trim().toLowerCase()
    const provider = requestedProvider === 'mili' ? 'mili' : 'edge'
    const voice = provider === 'mili'
      ? resolveMiliVoice(input.voice)
      : resolveVoice(targetLanguage, input.voice)
    const rate = clampRate(input.rate)
    if (!text) return { ok: false, provider, error: 'TTS 文本为空' }
    const defaultMime = provider === 'mili' ? 'audio/wav' : 'audio/mpeg'
    const key = this.cache
      ? this.cache.keyFor({ provider, voice, rate, targetLanguage, text })
      : crypto.createHash('sha256').update(`${provider}|${voice}|${rate}|${targetLanguage}|${text}`).digest('hex')
    const startedAt = Date.now()
    if (this.cache) {
      try {
        const hit = await this.cache.get(key)
        if (hit && hit.buffer && hit.buffer.length) {
          return {
            ok: true,
            provider,
            cached: true,
            key,
            audio: hit.buffer,
            mime: (hit.meta && hit.meta.mime) || defaultMime,
            voice,
            targetLanguage,
            rate,
            bytes: hit.buffer.length,
            durationMs: hit.meta.durationMs || 0,
            elapsedMs: Date.now() - startedAt
          }
        }
      } catch (error) {
        this.log('tts cache read failed: ' + ((error && error.message) || error))
      }
    }
    if (this.inflight.has(key)) {
      try {
        const shared = await this.inflight.get(key)
        return Object.assign({}, shared, { shared: true, elapsedMs: Date.now() - startedAt })
      } catch (error) {
        // fall through and retry independently
      }
    }
    const task = (async () => {
      let result
      if (provider === 'mili') {
        if (!this.miliSynthesizer) throw new Error('mili-tts 未配置')
        result = await this.miliSynthesizer({
          text,
          voice,
          rate,
          targetLanguage,
          provider,
          timeoutMs: input.timeoutMs,
          signal: input.signal,
          miliMode: input.miliMode,
          miliServerUrl: input.miliServerUrl,
          miliApiKey: input.miliApiKey
        })
      } else {
        result = await this.synthesizer({ text, voice, rate, targetLanguage, timeoutMs: input.timeoutMs, signal: input.signal })
      }
      if (!result || !result.audio || !result.audio.length) throw new Error('TTS 未返回音频')
      const mime = result.mime || defaultMime
      if (this.cache) {
        try {
          await this.cache.put(key, result.audio, {
            text,
            provider,
            voice,
            rate,
            targetLanguage,
            mime,
            durationMs: result.durationMs || 0
          })
        } catch (error) {
          this.log('tts cache write failed: ' + ((error && error.message) || error))
        }
      }
      return {
        ok: true,
        provider,
        cached: false,
        key,
        audio: result.audio,
        mime,
        voice,
        targetLanguage,
        rate,
        bytes: result.audio.length,
        durationMs: result.durationMs || 0,
        elapsedMs: Date.now() - startedAt
      }
    })()
    this.inflight.set(key, task)
    try {
      return await task
    } catch (error) {
      return {
        ok: false,
        provider,
        cached: false,
        key,
        voice,
        targetLanguage,
        rate,
        error: String((error && error.message) || error || 'TTS 失败'),
        elapsedMs: Date.now() - startedAt
      }
    } finally {
      if (this.inflight.get(key) === task) this.inflight.delete(key)
    }
  }

  async stats() {
    return this.cache ? this.cache.getStats() : { entries: 0, bytes: 0, maxBytes: 0, hits: 0, misses: 0, hitRate: 0 }
  }

  async clearCache() {
    return this.cache ? this.cache.clear() : 0
  }
}

module.exports = {
  TtsService,
  synthesizeEdgeSpeech,
  synthesizeEdgeOnce,
  buildEdgeSsml,
  buildEdgeUrl,
  secMsGec,
  getVoices,
  defaultVoiceFor,
  resolveVoice,
  normalizeTargetLanguage,
  normalizeTtsProvider,
  resolveMiliVoice,
  listMiliVoices,
  DEFAULT_MILI_VOICE,
  clampRate,
  VOICE_CATALOG,
  DEFAULT_VOICE_BY_LANGUAGE,
  MAX_TEXT_CHARS,
  generateSecMsGecV2,
  tokenHashV2,
  sha256DigestV2,
  cs64Digest,
  wordsLe4Even
}