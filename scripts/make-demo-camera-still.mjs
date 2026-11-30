// Writes public/demo/camera-still.png: a fictional 640x360 road-camera picture (sky, hills, road, lane marks).
// Node built-ins only. Run: node scripts/make-demo-camera-still.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const W = 640;
const H = 360;
const HORIZON = 150;
const VANISH_X = W / 2;

const SKY_TOP = [96, 150, 210];
const SKY_LOW = [190, 215, 235];
const HILLS = [92, 118, 96];
const GRASS = [104, 134, 88];
const ROAD = [70, 72, 76];
const EDGE = [225, 225, 220];
const LANE = [235, 200, 70];
const HOOD = [38, 40, 44];

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function pixel(x, y) {
  if (y >= H - 34) return HOOD;
  if (y < HORIZON) {
    const hill = HORIZON - 14 - 10 * Math.sin(x / 55) - 6 * Math.sin(x / 23 + 1);
    if (y >= hill) return HILLS;
    return mix(SKY_TOP, SKY_LOW, y / HORIZON);
  }
  // Perspective: the road widens from the horizon down.
  const t = (y - HORIZON) / (H - HORIZON);
  const half = 14 + t * 300;
  const dx = x - VANISH_X;
  const edge = Math.max(1, t * 7);
  if (Math.abs(dx) > half + edge) return GRASS;
  if (Math.abs(dx) > half - edge) return EDGE;
  // Dashed centre line: dashes lengthen toward the viewer.
  const along = 1 / (t + 0.04);
  if (Math.abs(dx) <= Math.max(1, t * 5) && Math.floor(along * 1.5) % 2 === 0) return LANE;
  return mix(ROAD, [92, 94, 98], t * 0.5);
}

const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) {
  const row = y * (W * 3 + 1);
  raw[row] = 0; // filter: none
  for (let x = 0; x < W; x++) {
    const [r, g, b] = pixel(x, y);
    raw[row + 1 + x * 3] = r;
    raw[row + 2 + x * 3] = g;
    raw[row + 3 + x * 3] = b;
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type: RGB

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "demo", "camera-still.png");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`wrote ${out} (${png.length} bytes)`);
