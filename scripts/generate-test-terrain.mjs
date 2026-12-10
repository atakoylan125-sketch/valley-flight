#!/usr/bin/env node
/**
 * Generates synthetic test terrain for Valley Flight:
 *   ./terrain/test/height.r16  (512x512 little-endian uint16 raw heightfield)
 *   ./terrain/test/color.png   (512x512 RGB color map: green valley, grey slopes, white peaks)
 *   ./terrain/test/normal.png  (512x512 RGB tangent-space normal map, OpenGL +Y/+V convention)
 *
 * Orientation:
 *   row 0       = top edge    (North, -Z, finish)
 *   row SIZE-1  = bottom edge (South, +Z, start)
 *   col 0       = left edge   (West,  -X)
 *   col SIZE-1  = right edge  (East,  +X)
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const SIZE = 512;
const OUT_DIR = path.resolve("terrain/test");
// Match default game proportions (WORLD_SIZE = 2400, HEIGHT_SCALE = 420) for accurate normal.png
const WORLD_SIZE = 2400;
const HEIGHT_SCALE = 420;

fs.mkdirSync(OUT_DIR, { recursive: true });

// Deterministic integer hash (PCG-style, no Math.sin)
function hash2(ix, iy) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function valueNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const v00 = hash2(ix, iy);
  const v10 = hash2(ix + 1, iy);
  const v01 = hash2(ix, iy + 1);
  const v11 = hash2(ix + 1, iy + 1);
  return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
}

function fbm(x, y, octaves = 6) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    // Rotate each octave slightly to break grid alignment
    const rx = x * freq * 0.8 - y * freq * 0.6;
    const ry = x * freq * 0.6 + y * freq * 0.8;
    sum += valueNoise(rx + i * 17.3, ry + i * 31.7) * amp;
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum / norm;
}

function ridgedFbm(x, y, octaves = 6) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let weight = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const rx = x * freq * 0.8 - y * freq * 0.6;
    const ry = x * freq * 0.6 + y * freq * 0.8;
    let n = 1.0 - Math.abs(valueNoise(rx + i * 23.1, ry + i * 41.9) * 2.0 - 1.0);
    n = n * n * weight;
    weight = clamp(n * 1.6, 0.2, 1.0);
    sum += n * amp;
    norm += amp;
    freq *= 2.06;
    amp *= 0.5;
  }
  return sum / norm;
}

// Winding valley centerline u in [0, 1] as a function of v in [0, 1] (0 = top/finish, 1 = bottom/start)
function valleyCenterU(v) {
  const env = Math.sin(v * Math.PI);
  return (
    0.5 +
    env * (0.17 * Math.sin(v * Math.PI * 2.0) + 0.055 * Math.cos(v * Math.PI * 3.0))
  );
}

const heights = new Float32Array(SIZE * SIZE);

for (let row = 0; row < SIZE; row++) {
  const v = row / (SIZE - 1); // 0 = top (North/finish), 1 = bottom (South/start)
  const centerU = valleyCenterU(v);
  for (let col = 0; col < SIZE; col++) {
    const u = col / (SIZE - 1); // 0 = left (West), 1 = right (East)

    // Lateral distance from winding valley axis
    const warp = (fbm(u * 4.5 + 3.1, v * 4.5 + 7.4, 3) - 0.5) * 0.045;
    const dist = Math.abs(u - centerU + warp);

    // Valley floor mask: 0 in center of valley, 1 up on the mountain ranges
    const valleyWidth = 0.044 + 0.014 * fbm(u * 3.0 + 1.2, v * 3.0 + 9.8, 3);
    const wallMask = smoothstep(valleyWidth, 0.20, dist);
    const outerBoost = smoothstep(0.16, 0.42, dist);

    // Mountain ridge structure + secondary peaks (high prominence flanking the valley)
    const ridge = ridgedFbm(u * 5.8 + 11.4, v * 5.8 + 4.7, 6);
    const macro = fbm(u * 3.1 + 2.3, v * 3.1 + 8.1, 4);
    const detail = fbm(u * 14.0 + 5.0, v * 14.0 + 1.9, 4);

    // Valley floor stays low and navigable with subtle undulation
    const floorHeight = 0.045 + 0.032 * fbm(u * 6.0, v * 6.0, 4) - 0.015 * (1.0 - smoothstep(0.0, 0.028, dist));

    // Towering peaks on either side of the valley, reaching 0.78–0.98
    const mountainBase = 0.28 + 0.54 * ridge + 0.22 * macro + 0.08 * outerBoost;
    let h = lerp(floorHeight, mountainBase, Math.pow(wallMask, 1.1));

    // Fine rocky crags on slopes & ridges
    h += (detail - 0.5) * (0.02 + 0.065 * wallMask);

    heights[row * SIZE + col] = clamp(h, 0.0, 1.0);
  }
}

// Normalize gently to use ~[0.02, 0.99] of the 16-bit range so peaks and valleys have full dynamic range
let minH = Infinity;
let maxH = -Infinity;
for (let i = 0; i < heights.length; i++) {
  if (heights[i] < minH) minH = heights[i];
  if (heights[i] > maxH) maxH = heights[i];
}
const span = Math.max(maxH - minH, 1e-6);
for (let i = 0; i < heights.length; i++) {
  heights[i] = 0.02 + 0.96 * ((heights[i] - minH) / span);
}

// 1. Write height.r16 (little-endian uint16)
const r16Buf = Buffer.allocUnsafe(SIZE * SIZE * 2);
for (let i = 0; i < heights.length; i++) {
  const val = Math.round(clamp(heights[i], 0, 1) * 65535);
  r16Buf.writeUInt16LE(val, i * 2);
}
fs.writeFileSync(path.join(OUT_DIR, "height.r16"), r16Buf);

// PNG encoder (RGB8, minimal stdlib implementation)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function writeRgbPng(filePath, width, height, rgbData) {
  const raw = Buffer.allocUnsafe(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const rowOff = y * (1 + width * 3);
    raw[rowOff] = 0; // filter type None
    rgbData.copy(raw, rowOff + 1, y * width * 3, (y + 1) * width * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
}

// 2. Build color.png & normal.png
const colorRgb = Buffer.allocUnsafe(SIZE * SIZE * 3);
const normalRgb = Buffer.allocUnsafe(SIZE * SIZE * 3);
const cellWorld = WORLD_SIZE / (SIZE - 1);

function sampleH(col, row) {
  const c = clamp(col, 0, SIZE - 1);
  const r = clamp(row, 0, SIZE - 1);
  return heights[r * SIZE + c];
}

for (let row = 0; row < SIZE; row++) {
  const v = row / (SIZE - 1);
  const centerU = valleyCenterU(v);
  for (let col = 0; col < SIZE; col++) {
    const u = col / (SIZE - 1);
    const idx = row * SIZE + col;
    const h = heights[idx];

    // Central differences in world space
    const hL = sampleH(col - 1, row) * HEIGHT_SCALE;
    const hR = sampleH(col + 1, row) * HEIGHT_SCALE;
    const hU = sampleH(col, row - 1) * HEIGHT_SCALE; // North (-Z, +V)
    const hD = sampleH(col, row + 1) * HEIGHT_SCALE; // South (+Z, -V)

    const dhdx = (hR - hL) / (2 * cellWorld);
    const dhdv = (hU - hD) / (2 * cellWorld); // +V is row decreasing

    // Tangent-space normal (T=+X, B=-Z=+V, N=+Y)
    let nx = -dhdx;
    let ny = -dhdv;
    let nz = 1.0;
    const invLen = 1.0 / Math.hypot(nx, ny, nz);
    nx *= invLen;
    ny *= invLen;
    nz *= invLen;

    const p3 = idx * 3;
    normalRgb[p3] = Math.round(clamp(nx * 0.5 + 0.5, 0, 1) * 255);
    normalRgb[p3 + 1] = Math.round(clamp(ny * 0.5 + 0.5, 0, 1) * 255);
    normalRgb[p3 + 2] = Math.round(clamp(nz * 0.5 + 0.5, 0, 1) * 255);

    // Slope (0 = flat, 1 = vertical)
    const slope = 1.0 - nz;
    const n1 = fbm(u * 18.0 + 4.2, v * 18.0 + 1.1, 4);
    const n2 = fbm(u * 42.0 + 9.3, v * 42.0 + 6.7, 3);

    // Palette (sRGB colors)
    // Lush meadow/forest green valley floor
    const grassLo = [52, 92, 46];
    const grassHi = [84, 128, 62];
    const pine = [38, 68, 42];
    // Alpine granite/slate rock slopes
    const rockDark = [82, 86, 92];
    const rockLight = [128, 130, 134];
    const scree = [110, 104, 96];
    // Snow peaks
    const snow = [238, 243, 250];
    const snowShadow = [208, 220, 234];

    // Base valley vegetation
    const grassT = clamp(n1 * 1.1 - 0.1, 0, 1);
    let r = lerp(grassLo[0], grassHi[0], grassT);
    let g = lerp(grassLo[1], grassHi[1], grassT);
    let b = lerp(grassLo[2], grassHi[2], grassT);

    // Darker pine bands on lower foothills
    const pineMask = smoothstep(0.11, 0.24, h) * (1.0 - smoothstep(0.28, 0.42, h)) * smoothstep(0.35, 0.7, n1);
    r = lerp(r, pine[0], pineMask * 0.65);
    g = lerp(g, pine[1], pineMask * 0.65);
    b = lerp(b, pine[2], pineMask * 0.65);

    // Subtle river/gravel ribbon in the deepest valley center
    const dist = Math.abs(u - centerU);
    const riverMask = (1.0 - smoothstep(0.008, 0.022, dist)) * (1.0 - smoothstep(0.08, 0.14, h));
    r = lerp(r, 64, riverMask * 0.55);
    g = lerp(g, 96, riverMask * 0.45);
    b = lerp(b, 108, riverMask * 0.65);

    // Transition to rocky grey slopes by altitude AND steepness
    const rockAlt = smoothstep(0.24 + (n1 - 0.5) * 0.08, 0.48 + (n1 - 0.5) * 0.08, h);
    const rockSlope = smoothstep(0.11, 0.28, slope);
    const rockMask = clamp(Math.max(rockAlt, rockSlope * 0.92), 0, 1);
    const rockTone = clamp(n2 * 0.7 + n1 * 0.3, 0, 1);
    const rr = lerp(lerp(rockDark[0], scree[0], n1 * 0.4), rockLight[0], rockTone);
    const rg = lerp(lerp(rockDark[1], scree[1], n1 * 0.4), rockLight[1], rockTone);
    const rb = lerp(lerp(rockDark[2], scree[2], n1 * 0.4), rockLight[2], rockTone);
    r = lerp(r, rr, rockMask);
    g = lerp(g, rg, rockMask);
    b = lerp(b, rb, rockMask);

    // Snow on upper peaks (sheds slightly on sheer cliffs)
    const snowLine = 0.54 + (n1 - 0.5) * 0.09 + slope * 0.28;
    const snowMask = smoothstep(snowLine, snowLine + 0.11, h);
    const sr = lerp(snowShadow[0], snow[0], clamp(0.4 + n2 * 0.6, 0, 1));
    const sg = lerp(snowShadow[1], snow[1], clamp(0.4 + n2 * 0.6, 0, 1));
    const sb = lerp(snowShadow[2], snow[2], clamp(0.4 + n2 * 0.6, 0, 1));
    r = lerp(r, sr, snowMask);
    g = lerp(g, sg, snowMask);
    b = lerp(b, sb, snowMask);

    colorRgb[p3] = Math.round(clamp(r, 0, 255));
    colorRgb[p3 + 1] = Math.round(clamp(g, 0, 255));
    colorRgb[p3 + 2] = Math.round(clamp(b, 0, 255));
  }
}

writeRgbPng(path.join(OUT_DIR, "color.png"), SIZE, SIZE, colorRgb);
writeRgbPng(path.join(OUT_DIR, "normal.png"), SIZE, SIZE, normalRgb);

console.log(`Generated synthetic test terrain in ${OUT_DIR}:`);
console.log(`  height.r16 (${r16Buf.length} bytes, ${SIZE}x${SIZE} uint16 LE)`);
console.log(`  color.png  (${SIZE}x${SIZE} RGB)`);
console.log(`  normal.png (${SIZE}x${SIZE} RGB tangent-space)`);
console.log(`  Valley start (v=0.92): u=${valleyCenterU(0.92).toFixed(3)}, h=${heights[Math.round(0.92 * (SIZE - 1)) * SIZE + Math.round(valleyCenterU(0.92) * (SIZE - 1))].toFixed(3)}`);
console.log(`  Valley finish (v=0.08): u=${valleyCenterU(0.08).toFixed(3)}, h=${heights[Math.round(0.08 * (SIZE - 1)) * SIZE + Math.round(valleyCenterU(0.08) * (SIZE - 1))].toFixed(3)}`);
