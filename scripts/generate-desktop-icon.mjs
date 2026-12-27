import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(__dirname, '..', 'apps', 'desktop', 'build');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const s = (ay - cy) * (px - cx) + (cx - bx) * (py - cy);
  const t = (cy - ay) * (px - cx) + (ax - cx) * (py - cy);
  if ((s < 0) !== (t < 0) && s !== 0 && t !== 0) return false;
  const d = (by - cy) * (px - cx) + (cx - bx) * (py - cy);
  return d === 0 || (d < 0) === (s + t <= 0);
}

function buildCineTogetherPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const cornerR = size * 0.22;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const dx = Math.max(0, Math.abs(x - cx) - (cx - cornerR));
      const dy = Math.max(0, Math.abs(y - cy) - (cy - cornerR));
      const distCorner = Math.hypot(dx, dy);

      if (distCorner > cornerR) {
        rgba[idx + 3] = 0;
        continue;
      }

      const distCenter = Math.hypot(x - cx, y - cy);
      const t = (x + y) / (size * 2);

      // Base dark surface
      let r = 15;
      let g = 15;
      let b = 26;

      // Subtle violet-indigo radial glow & ring
      if (distCenter >= size * 0.27 && distCenter <= size * 0.34) {
        r = Math.round(124 * (1 - t) + 99 * t);
        g = Math.round(58 * (1 - t) + 102 * t);
        b = Math.round(237 * (1 - t) + 241 * t);
      } else if (distCenter < size * 0.27) {
        r = 24;
        g = 22;
        b = 42;
      }

      // Crisp play triangle
      if (
        pointInTriangle(
          x,
          y,
          cx - size * 0.08,
          cy - size * 0.13,
          cx - size * 0.08,
          cy + size * 0.13,
          cx + size * 0.14,
          cy,
        )
      ) {
        r = 248;
        g = 250;
        b = 252;
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }

  return encodePng(size, size, rgba);
}

function wrapPngInIco(pngBuffers) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(pngBuffers.length, 4);

  const entries = [];
  let offset = 6 + pngBuffers.length * 16;
  for (const { size, buf } of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += buf.length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers.map((p) => p.buf)]);
}

fs.mkdirSync(BUILD_DIR, { recursive: true });
const png256 = buildCineTogetherPng(256);
const png64 = buildCineTogetherPng(64);
const png32 = buildCineTogetherPng(32);

fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), png256);
fs.writeFileSync(
  path.join(BUILD_DIR, 'icon.ico'),
  wrapPngInIco([
    { size: 256, buf: png256 },
    { size: 64, buf: png64 },
    { size: 32, buf: png32 },
  ]),
);
console.log('[ok] Generated desktop icons in', BUILD_DIR);
