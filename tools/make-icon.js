// Generates the TV Atlas app / tray icons procedurally (no dependencies).
// Output: build/icon.png (512px), build/icon.ico, build/tray.png (32px), build/tray-active.png (32px)
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const outDir = path.join(__dirname, '..', 'build')
fs.mkdirSync(outDir, { recursive: true })

function crc32(buf) {
  let c, crc = 0xffffffff
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function encodePNG(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] }

// Draw one icon at high resolution, return supersampled-down RGBA buffer.
function render(size, opts) {
  const SS = 4
  const S = size * SS
  const buf = Buffer.alloc(S * S * 4)
  const put = (fx, fy, r, g, b, a) => {
    const x = Math.floor(fx), y = Math.floor(fy)
    if (x < 0 || y < 0 || x >= S || y >= S || a <= 0) return
    const i = (y * S + x) * 4
    const da = buf[i + 3] / 255
    const oa = a + da * (1 - a)
    if (oa <= 0) return
    buf[i] = (r * a + buf[i] * da * (1 - a)) / oa
    buf[i + 1] = (g * a + buf[i + 1] * da * (1 - a)) / oa
    buf[i + 2] = (b * a + buf[i + 2] * da * (1 - a)) / oa
    buf[i + 3] = oa * 255
  }
  const s = S / 256
  const bg = hex('#14141f')
  const line = hex(opts.line)
  const accent = hex(opts.accent || '#8b8bc0')
  const live = hex(opts.live || '#ff8a3d')

  // rounded-rect plate
  const r = 54 * s, x0 = 8 * s, y0 = 8 * s, x1 = S - 8 * s, y1 = S - 8 * s
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const cx = Math.max(x0 + r, Math.min(x1 - r, x + 0.5))
    const cy = Math.max(y0 + r, Math.min(y1 - r, y + 0.5))
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
    if (d <= r) put(x, y, bg[0], bg[1], bg[2], 1)
  }

  // signed distance to a rounded rectangle centered at (cx, cy) with half sizes (hw, hh)
  const sdRoundRect = (px, py, cx, cy, hw, hh, rad) => {
    const qx = Math.abs(px - cx) - (hw - rad)
    const qy = Math.abs(py - cy) - (hh - rad)
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad
  }
  // segment distance with round caps
  const sdSegment = (px, py, ax, ay, bx, by) => {
    const vx = bx - ax, vy = by - ay
    const wx = px - ax, wy = py - ay
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)))
    return Math.hypot(px - (ax + vx * t), py - (ay + vy * t))
  }

  const lw = 10.5
  // TV screen outline
  const screenCx = 128, screenCy = 121, screenHw = 80, screenHh = 52, screenRad = 18
  // antennas
  const antLeftA = [128, 70], antLeftB = [92, 38]
  const antRightA = [128, 70], antRightB = [164, 38]
  // stand
  const standA = [128, 173], standB = [128, 192]
  const baseA = [100, 200], baseB = [156, 200]

  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const px = (x + 0.5) / s, py = (y + 0.5) / s
    const sd = sdRoundRect(px, py, screenCx, screenCy, screenHw, screenHh, screenRad)
    let onOutline = Math.abs(sd) <= lw / 2
    if (!onOutline) {
      if (sdSegment(px, py, ...antLeftA, ...antLeftB) <= lw / 2) onOutline = true
      if (sdSegment(px, py, ...antRightA, ...antRightB) <= lw / 2) onOutline = true
      if (sdSegment(px, py, ...standA, ...standB) <= lw / 2) onOutline = true
      if (sdSegment(px, py, ...baseA, ...baseB) <= lw / 2) onOutline = true
    }
    if (onOutline) put(x, y, line[0], line[1], line[2], 1)
  }

  // play triangle (accent)
  const triA = [114, 96], triB = [114, 146], triC = [154, 121]
  const insideTriangle = (px, py) => {
    const sign = (ax, ay, bx, by) => (px - bx) * (ay - by) - (ax - bx) * (py - by)
    const d1 = sign(triA[0], triA[1], triB[0], triB[1])
    const d2 = sign(triB[0], triB[1], triC[0], triC[1])
    const d3 = sign(triC[0], triC[1], triA[0], triA[1])
    const neg = d1 < 0 || d2 < 0 || d3 < 0
    const pos = d1 > 0 || d2 > 0 || d3 > 0
    return !(neg && pos)
  }
  // rounded corners for the triangle by sampling: keep small radius via distance to edges
  const distEdge = (px, py, ax, ay, bx, by) => sdSegment(px, py, ax, ay, bx, by)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const px = (x + 0.5) / s, py = (y + 0.5) / s
    if (insideTriangle(px, py)) {
      // shrink slightly near corners for a softer look
      const md = Math.min(
        distEdge(px, py, triA[0], triA[1], triB[0], triB[1]),
        distEdge(px, py, triB[0], triB[1], triC[0], triC[1]),
        distEdge(px, py, triC[0], triC[1], triA[0], triA[1])
      )
      if (md >= 1.4 || insideTriangle(px, py)) put(x, y, accent[0], accent[1], accent[2], 1)
    }
    // live indicator dot
    if (Math.hypot(px - 186, py - 84) <= 7.5) put(x, y, live[0], live[1], live[2], 1)
  }

  // downsample
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let rr = 0, gg = 0, bb = 0, aa = 0
    for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
      const k = ((y * SS + j) * S + (x * SS + i)) * 4
      const a = buf[k + 3] / 255
      rr += buf[k] * a; gg += buf[k + 1] * a; bb += buf[k + 2] * a; aa += a
    }
    const k = (y * size + x) * 4
    const a = aa / (SS * SS)
    out[k] = aa > 0 ? Math.round(rr / aa) : 0
    out[k + 1] = aa > 0 ? Math.round(gg / aa) : 0
    out[k + 2] = aa > 0 ? Math.round(bb / aa) : 0
    out[k + 3] = Math.round(a * 255)
  }
  return out
}

function writeICO(file, pngBuf, size) {
  const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4)
  const entry = Buffer.alloc(16)
  entry[0] = size >= 256 ? 0 : size; entry[1] = size >= 256 ? 0 : size; entry[2] = 0; entry[3] = 0
  entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(pngBuf.length, 8); entry.writeUInt32LE(22, 12)
  fs.writeFileSync(file, Buffer.concat([header, entry, pngBuf]))
}

// 512px master icon for Linux / macOS packaging (electron-builder needs >= 512).
const icon512 = encodePNG(512, 512, render(512, { line: '#d5dae2' }))
fs.writeFileSync(path.join(outDir, 'icon.png'), icon512)
// Windows ICO keeps a 256px PNG payload.
const icon256 = encodePNG(256, 256, render(256, { line: '#d5dae2' }))
writeICO(path.join(outDir, 'icon.ico'), icon256, 256)
fs.writeFileSync(path.join(outDir, 'tray.png'), encodePNG(32, 32, render(32, { line: '#e2e6ec' })))
fs.writeFileSync(path.join(outDir, 'tray-active.png'), encodePNG(32, 32, render(32, { line: '#e2e6ec', accent: '#a6a6e0' })))
console.log('icons written to', outDir)