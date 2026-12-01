// Generates the Windows SARF icon deterministically (no external asset tools).
// Run with: node scripts/generate-icon.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const SIZE = 256;
const SCALE = SIZE / 64;
const OUT = path.resolve("build/icon.ico");

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (const byte of buf) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function roundedRect(x, y, radius, size = SIZE) {
  const r = radius;
  const left = r;
  const top = r;
  const right = size - r;
  const bottom = size - r;
  if (x < left && y < top) return (x - left) ** 2 + (y - top) ** 2 <= r ** 2;
  if (x > right && y < top) return (x - right) ** 2 + (y - top) ** 2 <= r ** 2;
  if (x < left && y > bottom) return (x - left) ** 2 + (y - bottom) ** 2 <= r ** 2;
  if (x > right && y > bottom) return (x - right) ** 2 + (y - bottom) ** 2 <= r ** 2;
  return true;
}

function pixel(x, y) {
  const u = x / SCALE;
  const v = y / SCALE;
  if (!roundedRect(u, v, 12, 64)) return [0, 0, 0, 0];
  // Gate pillars and beam (white) with a central amber marker.
  const pillar = (u >= 15 && u <= 22) || (u >= 42 && u <= 49);
  const beam = v >= 27 && v <= 34 && u >= 15 && u <= 49;
  if ((pillar && v >= 14 && v <= 50) || beam) return [248, 250, 252, 255];
  const dx = u - 32;
  const dy = v - 32;
  if (dx * dx + dy * dy <= 64) return [245, 158, 11, 255];
  return [15, 23, 42, 255];
}

function makePng() {
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const rowStart = y * (SIZE * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < SIZE; x++) {
      const [r, g, b, a] = pixel(x, y);
      const off = rowStart + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = SIZE;
  entry[1] = SIZE;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png]);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
const ico = makeIco(makePng());
fs.writeFileSync(OUT, ico);
console.log(`Wrote ${OUT} (${ico.length} bytes)`);
