// Generates assets/icon.png without any image dependency: a white cloud with
// a small calendar, envelope and contact mark, on a blue tile.
// Run once with `node scripts/make-icon.mjs`; the result is committed.

import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';

const SIZE = 512;
const TOP = [74, 160, 245];
const BOTTOM = [22, 96, 200];
const WHITE = [255, 255, 255];
const BLUE = [30, 110, 215];

const px = new Uint8Array(SIZE * SIZE * 4);

function roundedRectDistance(x, y, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(x - cx) - (halfW - radius);
  const dy = Math.abs(y - cy) - (halfH - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  return outside + Math.min(Math.max(dx, dy), 0) - radius;
}

const circle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;

function blend(index, colour, alpha) {
  for (let c = 0; c < 3; c++) {
    px[index + c] = Math.round(px[index + c] * (1 - alpha) + colour[c] * alpha);
  }
  px[index + 3] = Math.round(px[index + 3] * (1 - alpha) + 255 * alpha);
}

const coverage = (distance) => Math.min(Math.max(0.5 - distance, 0), 1);

function paint(distanceAt, colour) {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const a = coverage(distanceAt(x + 0.5, y + 0.5));
      if (a > 0) blend((y * SIZE + x) * 4, colour, a);
    }
  }
}

// Background tile with a vertical gradient.
for (let y = 0; y < SIZE; y++) {
  const t = y / (SIZE - 1);
  const colour = TOP.map((c, i) => Math.round(c * (1 - t) + BOTTOM[i] * t));
  for (let x = 0; x < SIZE; x++) {
    blend((y * SIZE + x) * 4, colour, coverage(roundedRectDistance(x + 0.5, y + 0.5, 256, 256, 256, 256, 112)));
  }
}

// Cloud: union of three circles and a rounded base.
paint(
  (x, y) =>
    Math.min(
      circle(x, y, 190, 270, 78),
      circle(x, y, 280, 222, 104),
      circle(x, y, 358, 284, 66),
      roundedRectDistance(x, y, 262, 312, 158, 52, 52),
    ),
  WHITE,
);

// Three small marks inside the cloud: calendar, envelope, contact.
paint((x, y) => roundedRectDistance(x, y, 186, 300, 30, 28, 6), BLUE);
paint((x, y) => roundedRectDistance(x, y, 186, 308, 22, 14, 3), WHITE);
paint((x, y) => roundedRectDistance(x, y, 262, 300, 34, 24, 5), BLUE);
paint((x, y) => {
  // envelope flap: a V of two thin strokes
  const d1 = Math.abs((y - 280) - (x - 228) * 0.6) / Math.hypot(1, 0.6);
  const d2 = Math.abs((y - 280) + (x - 296) * 0.6) / Math.hypot(1, 0.6);
  const inBox = roundedRectDistance(x, y, 262, 300, 30, 20, 3);
  return Math.max(Math.min(d1, d2) - 3.5, inBox, y - 302);
}, WHITE);
paint((x, y) => circle(x, y, 338, 290, 12), BLUE);
paint((x, y) => roundedRectDistance(x, y, 338, 318, 22, 12, 10), BLUE);
// --- PNG encoding -----------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;  // bit depth
ihdr[9] = 6;  // colour type RGBA
// bytes 10-12 stay 0: deflate, adaptive filtering, no interlace

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0; // filter type "none"
  Buffer.from(px.buffer, y * SIZE * 4, SIZE * 4).copy(raw, y * (SIZE * 4 + 1) + 1);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

await mkdir('assets', { recursive: true });
await writeFile('assets/icon.png', png);
console.log(`assets/icon.png: ${SIZE}x${SIZE}, ${(png.length / 1024).toFixed(1)} kB`);
