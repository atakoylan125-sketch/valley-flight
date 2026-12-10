// Valley Flight — Web Worker for client-side TerraBanana .zip extraction & valley discovery.
// Everything stays strictly inside the browser; nothing is ever uploaded.

import { unzipSync, strFromU8 } from "../vendor/fflate/fflate.esm.js";

function postProgress(value, label) {
  self.postMessage({ type: "progress", value, label });
}

function cleanPath(name) {
  return name.replace(/\\/g, "/").replace(/^\.\//, "");
}

function isIgnoredZipEntry(name) {
  const p = cleanPath(name);
  if (!p || p.endsWith("/")) return true;
  if (p.startsWith("__MACOSX/") || p.includes("/__MACOSX/")) return true;
  const base = p.split("/").pop();
  return base.startsWith("._");
}

function depthOf(p) {
  return p.split("/").length - 1;
}

function classifyEntries(allNames) {
  let terrainJson = null;
  let heightR16 = null;
  let colorCandidates = [];
  let normalCandidates = [];
  const maskEntries = { occlusion: null, wear: null, deposit: null, flow: null };

  for (const raw of allNames) {
    if (isIgnoredZipEntry(raw)) continue;
    const p = cleanPath(raw);
    const lower = p.toLowerCase();
    const base = lower.split("/").pop();
    const inSub = lower.includes("source/") || lower.includes("masks/");

    if (base === "terrain.json") {
      if (!terrainJson || depthOf(p) < depthOf(terrainJson)) terrainJson = raw;
      continue;
    }
    if (base.endsWith(".r16")) {
      if (!heightR16 || depthOf(p) < depthOf(heightR16)) heightR16 = raw;
      continue;
    }

    const isImg = /\.(jpg|jpeg|png|webp)$/.test(base);
    if (!isImg) continue;

    if (lower.includes("masks/")) {
      if (/^(occlusion|ao)\./.test(base)) maskEntries.occlusion = raw;
      else if (/^wear\./.test(base)) maskEntries.wear = raw;
      else if (/^deposit\./.test(base)) maskEntries.deposit = raw;
      else if (/^flow\./.test(base)) maskEntries.flow = raw;
      continue;
    }

    if (!inSub && /(colou?r|satellite|albedo|diffuse)/.test(base)) {
      colorCandidates.push({ raw, score: (depthOf(p) === 0 ? 10 : 5) + (base.includes("satellite") ? 3 : 0) });
    } else if (!inSub && /normal/.test(base)) {
      normalCandidates.push({ raw, score: depthOf(p) === 0 ? 10 : 5 });
    } else if (inSub && /normal/.test(base)) {
      normalCandidates.push({ raw, score: 1 });
    }
  }

  colorCandidates.sort((a, b) => b.score - a.score);
  normalCandidates.sort((a, b) => b.score - a.score);

  return {
    terrainJson,
    heightR16,
    colorMap: colorCandidates[0]?.raw || null,
    normalMap: normalCandidates[0]?.raw || null,
    masks: maskEntries,
  };
}

function mimeForFilename(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function decodeHeightU16(bytes, byteOrder) {
  const count = bytes.byteLength / 2;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = byteOrder !== "big";
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getUint16(i * 2, little);
  }
  return out;
}

function downsampleHeightU16(src, srcSize, dstSize) {
  const dst = new Uint16Array(dstSize * dstSize);
  const scale = (srcSize - 1) / (dstSize - 1);
  for (let y = 0; y < dstSize; y++) {
    const sy = y * scale;
    const y0 = Math.floor(sy);
    const y1 = Math.min(y0 + 1, srcSize - 1);
    const ty = sy - y0;
    const row0 = y0 * srcSize;
    const row1 = y1 * srcSize;
    for (let x = 0; x < dstSize; x++) {
      const sx = x * scale;
      const x0 = Math.floor(sx);
      const x1 = Math.min(x0 + 1, srcSize - 1);
      const tx = sx - x0;
      const h0 = src[row0 + x0] + (src[row0 + x1] - src[row0 + x0]) * tx;
      const h1 = src[row1 + x0] + (src[row1 + x1] - src[row1 + x0]) * tx;
      dst[y * dstSize + x] = Math.round(h0 + (h1 - h0) * ty);
    }
  }
  return dst;
}

// Binary min-heap for fast Dijkstra valley routing
class MinHeap {
  constructor() {
    this.keys = [];
    this.vals = [];
  }
  push(key, val) {
    let i = this.keys.length;
    this.keys.push(key);
    this.vals.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      const tk = this.keys[p]; this.keys[p] = this.keys[i]; this.keys[i] = tk;
      const tv = this.vals[p]; this.vals[p] = this.vals[i]; this.vals[i] = tv;
      i = p;
    }
  }
  pop() {
    if (this.keys.length === 0) return -1;
    const top = this.vals[0];
    const lk = this.keys.pop();
    const lv = this.vals.pop();
    if (this.keys.length > 0) {
      this.keys[0] = lk;
      this.vals[0] = lv;
      let i = 0;
      const n = this.keys.length;
      while (true) {
        let l = (i << 1) + 1;
        let r = l + 1;
        let s = i;
        if (l < n && this.keys[l] < this.keys[s]) s = l;
        if (r < n && this.keys[r] < this.keys[s]) s = r;
        if (s === i) break;
        const tk = this.keys[s]; this.keys[s] = this.keys[i]; this.keys[i] = tk;
        const tv = this.vals[s]; this.vals[s] = this.vals[i]; this.vals[i] = tv;
        i = s;
      }
    }
    return top;
  }
  get size() {
    return this.keys.length;
  }
}

function sampleHeightWorldWorker(heightU16, gridSize, worldSize, heightScale, x, z) {
  const u = Math.max(0, Math.min(1, x / worldSize + 0.5));
  const v = Math.max(0, Math.min(1, z / worldSize + 0.5));
  const gx = u * (gridSize - 1);
  const gy = v * (gridSize - 1);
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(x0 + 1, gridSize - 1);
  const y1 = Math.min(y0 + 1, gridSize - 1);
  const tx = gx - x0;
  const ty = gy - y0;
  const r0 = y0 * gridSize;
  const r1 = y1 * gridSize;
  const h0 = heightU16[r0 + x0] + (heightU16[r0 + x1] - heightU16[r0 + x0]) * tx;
  const h1 = heightU16[r1 + x0] + (heightU16[r1 + x1] - heightU16[r1 + x0]) * tx;
  return ((h0 + (h1 - h0) * ty) / 65535) * heightScale;
}

function sampleFootprintMaxWorker(heightU16, gridSize, worldSize, heightScale, x, z, radius) {
  let hi = sampleHeightWorldWorker(heightU16, gridSize, worldSize, heightScale, x, z);
  const offsets = [
    [radius, 0], [-radius, 0], [0, radius], [0, -radius],
    [radius * 0.7, radius * 0.7], [-radius * 0.7, radius * 0.7],
    [radius * 0.7, -radius * 0.7], [-radius * 0.7, -radius * 0.7],
  ];
  for (let i = 0; i < offsets.length; i++) {
    const h = sampleHeightWorldWorker(heightU16, gridSize, worldSize, heightScale, x + offsets[i][0], z + offsets[i][1]);
    if (h > hi) hi = h;
  }
  return hi;
}

/**
 * Measures distance from (x, z) along unit direction (dx, dz) until terrain reaches targetY.
 * Returns maxDist if no wall rises to targetY within maxDist.
 */
function measureWallDist(heightU16, gridSize, worldSize, heightScale, x, z, dx, dz, targetY, maxDist = 320, step = 8) {
  for (let d = step; d <= maxDist; d += step) {
    const sx = x + dx * d;
    const sz = z + dz * d;
    const h = sampleHeightWorldWorker(heightU16, gridSize, worldSize, heightScale, sx, sz);
    if (h >= targetY) return d;
  }
  return maxDist;
}

/**
 * Places 6–8 holographic checkpoint rings (last = finish) at the hardest, tightest points
 * along the valley route: narrow gaps between ridges, tight canyon bends, and low passes,
 * while guaranteeing every ring is clearly passable (diameter + margin) above terrain and below clouds.
 */
function generateCheckpointRings(smoothPts, heightU16, gridSize, worldSize, heightScale, maxTerrainH, cloudCeilingRatio, ringCount = 7) {
  const cumLen = new Float32Array(smoothPts.length);
  cumLen[0] = 0;
  for (let i = 1; i < smoothPts.length; i++) {
    const dx = (smoothPts[i].u - smoothPts[i - 1].u) * worldSize;
    const dz = (smoothPts[i].v - smoothPts[i - 1].v) * worldSize;
    cumLen[i] = cumLen[i - 1] + Math.hypot(dx, dz);
  }
  const totalLen = Math.max(cumLen[smoothPts.length - 1], 1);

  function pointAtDist(dTarget) {
    const d = Math.max(0, Math.min(totalLen, dTarget));
    let lo = 0;
    let hi = smoothPts.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cumLen[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(cumLen[hi] - cumLen[lo], 1e-5);
    const t = (d - cumLen[lo]) / segLen;
    const u = smoothPts[lo].u + (smoothPts[hi].u - smoothPts[lo].u) * t;
    const v = smoothPts[lo].v + (smoothPts[hi].v - smoothPts[lo].v) * t;
    return { u, v, x: (u - 0.5) * worldSize, z: (v - 0.5) * worldSize };
  }

  function tangentAtDist(dAlong) {
    const pBack = pointAtDist(dAlong - 48);
    const pFwd = pointAtDist(dAlong + 48);
    let tx = pFwd.x - pBack.x;
    let tz = pFwd.z - pBack.z;
    const len = Math.hypot(tx, tz) || 1;
    return { tx: tx / len, tz: tz / len };
  }

  let ceilingRatio = cloudCeilingRatio;
  let ceilingY = maxTerrainH * ceilingRatio;

  const ringRadius = 35;      // Slightly tighter than 42, still generous; challenge comes from surrounding walls
  const finishRadius = 42;
  const sideMargin = 24;      // Required extra clearance beyond ring radius on EACH side (gap >= diam + 48)
  const minGroundMargin = 9;  // Bottom rim clearance above terrain footprint
  const minCeilingMargin = 16;

  // Build finish ring at end of route first so ceiling headroom & spacing are exact
  const finishPt = pointAtDist(totalLen);
  const finishTan = tangentAtDist(totalLen);
  const finFoot = sampleFootprintMaxWorker(heightU16, gridSize, worldSize, heightScale, finishPt.x, finishPt.z, finishRadius * 0.8);
  const finMinY = finFoot + finishRadius + minGroundMargin;
  if (finMinY + finishRadius + minCeilingMargin > ceilingY && maxTerrainH > 1) {
    ceilingRatio = Math.min(0.97, Number(((finMinY + finishRadius + minCeilingMargin) / maxTerrainH).toFixed(2)));
    ceilingY = maxTerrainH * ceilingRatio;
  }
  const finMaxY = Math.max(finMinY, ceilingY - finishRadius - minCeilingMargin);
  const finY = Math.min(finMaxY, finMinY + Math.min(20, (finMaxY - finMinY) * 0.25));
  const finishRing = {
    dAlong: totalLen,
    u: Number((finishPt.x / worldSize + 0.5).toFixed(4)),
    v: Number((finishPt.z / worldSize + 0.5).toFixed(4)),
    x: finishPt.x,
    y: finY,
    z: finishPt.z,
    radius: finishRadius,
    yawRad: Math.atan2(-finishTan.tx, -finishTan.tz),
    forwardX: finishTan.tx,
    forwardZ: finishTan.tz,
    isFinish: true,
    gapWidth: 999,
    difficulty: 0,
  };

  // Sample dense candidate stations along the interior valley route (10% .. 90% of arc length)
  const sampleCount = 150;
  const candidates = [];
  const startMinDist = Math.max(175, totalLen * 0.09);
  const endMaxDist = totalLen - Math.max(190, totalLen * 0.10);

  for (let s = 0; s < sampleCount; s++) {
    const dAlong = startMinDist + ((endMaxDist - startMinDist) * s) / Math.max(1, sampleCount - 1);
    const pCur = pointAtDist(dAlong);
    const { tx, tz } = tangentAtDist(dAlong);
    const rx = -tz;
    const rz = tx;

    // Initial center height nestled low inside the V-shaped canyon so walls flank both sides closely
    let footMax = sampleFootprintMaxWorker(heightU16, gridSize, worldSize, heightScale, pCur.x, pCur.z, ringRadius * 0.8);
    let minCenterY = footMax + ringRadius + minGroundMargin;
    let maxCenterY = ceilingY - ringRadius - minCeilingMargin;
    if (minCenterY > maxCenterY) continue; // Not enough vertical headroom under cloud ceiling

    let wy = Math.min(maxCenterY, minCenterY + Math.min(8, (maxCenterY - minCenterY) * 0.08));

    // Measure wall distances on both sides at flight altitude wy (plus slightly above center for steep walls)
    const probeY = wy + ringRadius * 0.25;
    let leftDist = measureWallDist(heightU16, gridSize, worldSize, heightScale, pCur.x, pCur.z, -rx, -rz, probeY, 340, 8);
    let rightDist = measureWallDist(heightU16, gridSize, worldSize, heightScale, pCur.x, pCur.z, rx, rz, probeY, 340, 8);

    // Re-center ring cleanly inside the gap between both canyon walls if one wall is closer
    let wx = pCur.x;
    let wz = pCur.z;
    if (leftDist < 340 && rightDist < 340) {
      const shift = Math.max(-42, Math.min(42, (rightDist - leftDist) * 0.5));
      const candX = pCur.x + rx * shift;
      const candZ = pCur.z + rz * shift;
      const shiftedFoot = sampleFootprintMaxWorker(heightU16, gridSize, worldSize, heightScale, candX, candZ, ringRadius * 0.8);
      const shiftedMinY = shiftedFoot + ringRadius + minGroundMargin;
      if (shiftedMinY <= maxCenterY) {
        wx = candX;
        wz = candZ;
        footMax = shiftedFoot;
        minCenterY = shiftedMinY;
        wy = Math.min(maxCenterY, minCenterY + Math.min(8, (maxCenterY - minCenterY) * 0.08));
        leftDist = measureWallDist(heightU16, gridSize, worldSize, heightScale, wx, wz, -rx, -rz, wy + ringRadius * 0.25, 340, 8);
        rightDist = measureWallDist(heightU16, gridSize, worldSize, heightScale, wx, wz, rx, rz, wy + ringRadius * 0.25, 340, 8);
      }
    }

    // Strict passability gate: gap must be clearly wider than ring diameter + safety margin on BOTH sides
    if (leftDist < ringRadius + sideMargin || rightDist < ringRadius + sideMargin) {
      // Try lifting slightly higher in the V-shaped canyon where the gap widens; skip if still too narrow
      const liftedY = Math.min(maxCenterY, wy + 28);
      const l2 = measureWallDist(heightU16, gridSize, worldSize, heightScale, wx, wz, -rx, -rz, liftedY + ringRadius * 0.25, 340, 8);
      const r2 = measureWallDist(heightU16, gridSize, worldSize, heightScale, wx, wz, rx, rz, liftedY + ringRadius * 0.25, 340, 8);
      if (l2 < ringRadius + sideMargin || r2 < ringRadius + sideMargin) continue;
      wy = liftedY;
      leftDist = l2;
      rightDist = r2;
    }

    const gapWidth = leftDist + rightDist;

    // 1. Two-sided canyon pinch score (strongest when ridges close in tightly on BOTH sides)
    const leftCloseness = Math.max(0, 1.0 - leftDist / 340);
    const rightCloseness = Math.max(0, 1.0 - rightDist / 340);
    const twoSidedPinch = Math.min(leftCloseness, rightCloseness); // high only when BOTH walls are close
    const meanCloseness = 0.5 * (leftCloseness + rightCloseness);
    const narrowness = Math.max(0, 1.0 - (gapWidth - (ringRadius * 2 + sideMargin * 2)) / 420);

    // 2. Canyon bend curvature score (sharp turns where the player must bank hard)
    const tPrev = tangentAtDist(dAlong - 95);
    const tNext = tangentAtDist(dAlong + 95);
    const dotT = Math.max(-1, Math.min(1, tPrev.tx * tNext.tx + tPrev.tz * tNext.tz));
    const bendAngle = Math.acos(dotT); // radians
    const bendScore = Math.min(1.0, bendAngle / 0.85);

    // 3. Pass / vertical squeeze score (higher valley saddles closer to the cloud ceiling)
    const headroomFrac = Math.max(0, Math.min(1, (ceilingY - footMax) / Math.max(maxTerrainH, 1)));
    const passSqueeze = 1.0 - headroomFrac;

    const difficulty =
      twoSidedPinch * 3.0 +
      narrowness * 2.2 +
      meanCloseness * 0.8 +
      bendScore * 1.55 +
      passSqueeze * 1.15;

    candidates.push({
      dAlong,
      u: Number((wx / worldSize + 0.5).toFixed(4)),
      v: Number((wz / worldSize + 0.5).toFixed(4)),
      x: wx,
      y: wy,
      z: wz,
      radius: ringRadius,
      yawRad: Math.atan2(-tx, -tz),
      forwardX: tx,
      forwardZ: tz,
      isFinish: false,
      gapWidth: Math.round(gapWidth),
      leftDist: Math.round(leftDist),
      rightDist: Math.round(rightDist),
      bendDeg: Math.round((bendAngle * 180) / Math.PI),
      difficulty,
    });
  }

  // Greedily pick the hardest, tightest spots (5–7 interior spots -> 6–8 total rings including finish),
  // skipping wide-open filler spots once we already have at least 5 genuine tight canyon pinches.
  const maxInterior = Math.max(5, Math.min(7, ringCount));
  const minInterior = 5;
  const chosen = [];
  const sortedByDiff = [...candidates].sort((a, b) => b.difficulty - a.difficulty);

  let minSpacing = Math.max(195, (endMaxDist - startMinDist) / (maxInterior + 1.5));
  for (const relax of [1.0, 0.82, 0.65]) {
    const spacing = minSpacing * relax;
    for (const c of sortedByDiff) {
      if (chosen.length >= maxInterior) break;
      if (chosen.length >= minInterior && c.difficulty < 2.4) break;
      if (chosen.some((e) => Math.abs(e.dAlong - c.dAlong) < spacing)) continue;
      chosen.push(c);
    }
    if (chosen.length >= minInterior) break;
  }

  // Sort chosen checkpoints back into route order from start to finish, then append finish ring
  chosen.sort((a, b) => a.dAlong - b.dAlong);
  const all = [...chosen, finishRing];

  const rings = all.map((r, i) => ({
    ...r,
    index: i,
    hueT: r.isFinish ? 0.14 : (i / Math.max(1, all.length - 1)) * 0.82,
  }));

  return { rings, cloudCeilingRatio: ceilingRatio };
}

/**
 * Discovers the longest dramatic low valley crossing the terrain heightfield
 * and generates 6–8 checkpoint rings at the tightest canyon spots along the path.
 */
function findBestValleyRoute(heightU16, gridSize, worldSize, heightScale, ringCount = 7) {
  let maxU16 = 1;
  for (let i = 0; i < heightU16.length; i++) {
    if (heightU16[i] > maxU16) maxU16 = heightU16[i];
  }

  const G = 128;
  const hGrid = new Float32Array(G * G);
  for (let gy = 0; gy < G; gy++) {
    const py = Math.round((gy / (G - 1)) * (gridSize - 1));
    const row = py * gridSize;
    for (let gx = 0; gx < G; gx++) {
      const px = Math.round((gx / (G - 1)) * (gridSize - 1));
      hGrid[gy * G + gx] = heightU16[row + px] / maxU16;
    }
  }

  // Compute TRUE two-sided canyon flanking relief: positive only when taller ridges rise on BOTH sides
  // (distinguishes genuine mountain valleys from flat coastal beaches alongside water).
  const flankRelief = new Float32Array(G * G);
  const nearWater = new Uint8Array(G * G);
  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const idx = gy * G + gx;
      const h = hGrid[idx];
      let maxN = h, maxS = h, maxW = h, maxE = h;
      let maxNW = h, maxSE = h, maxNE = h, maxSW = h;
      let hasWaterClose = h < 0.028;

      for (const r of [6, 11, 16, 22]) {
        if (gy - r >= 0) { const v = hGrid[(gy - r) * G + gx]; if (v > maxN) maxN = v; if (r <= 6 && v < 0.028) hasWaterClose = true; }
        if (gy + r < G)  { const v = hGrid[(gy + r) * G + gx]; if (v > maxS) maxS = v; if (r <= 6 && v < 0.028) hasWaterClose = true; }
        if (gx - r >= 0) { const v = hGrid[gy * G + (gx - r)]; if (v > maxW) maxW = v; if (r <= 6 && v < 0.028) hasWaterClose = true; }
        if (gx + r < G)  { const v = hGrid[gy * G + (gx + r)]; if (v > maxE) maxE = v; if (r <= 6 && v < 0.028) hasWaterClose = true; }
        const rd = Math.round(r * 0.72);
        if (gy - rd >= 0 && gx - rd >= 0) { const v = hGrid[(gy - rd) * G + (gx - rd)]; if (v > maxNW) maxNW = v; }
        if (gy + rd < G  && gx + rd < G)  { const v = hGrid[(gy + rd) * G + (gx + rd)]; if (v > maxSE) maxSE = v; }
        if (gy - rd >= 0 && gx + rd < G)  { const v = hGrid[(gy - rd) * G + (gx + rd)]; if (v > maxNE) maxNE = v; }
        if (gy + rd < G  && gx - rd >= 0) { const v = hGrid[(gy + rd) * G + (gx - rd)]; if (v > maxSW) maxSW = v; }
      }

      nearWater[idx] = hasWaterClose ? 1 : 0;
      const nsCanyon = Math.min(maxN - h, maxS - h);
      const ewCanyon = Math.min(maxW - h, maxE - h);
      const d1Canyon = Math.min(maxNW - h, maxSE - h);
      const d2Canyon = Math.min(maxNE - h, maxSW - h);
      flankRelief[idx] = Math.max(0, nsCanyon, ewCanyon, d1Canyon, d2Canyon);
    }
  }

  // Per-cell traversal cost for valley-hugging Dijkstra
  const cellCost = new Float32Array(G * G);
  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const idx = gy * G + gx;
      const h = hGrid[idx];
      const flank = flankRelief[idx];
      // Discourage skimming flat ocean/coastline beaches or hugging extreme map perimeter
      const waterPenalty = h < 0.028 ? 5.0 : (nearWater[idx] ? 1.85 : 0.0);
      const borderDist = Math.min(gx, gy, G - 1 - gx, G - 1 - gy);
      const borderPenalty = borderDist < 7 ? 1.2 : 0.0;
      const elevPenalty = Math.pow(h, 2.3) * 8.0 + (h > 0.72 ? (h - 0.72) * 28.0 : 0.0);
      const canyonReward = Math.min(flank * 2.4, 0.78);
      cellCost[idx] = Math.max(0.14, 1.05 + elevPenalty + waterPenalty + borderPenalty - canyonReward);
    }
  }

  const dirs = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142],
  ];

  // Helper to run multi-source Dijkstra from a band of start cells to a set of goal cells
  function solveCorridor(startCells, goalMask) {
    const dist = new Float32Array(G * G);
    const parent = new Int32Array(G * G);
    dist.fill(Infinity);
    parent.fill(-1);
    const heap = new MinHeap();

    for (const s of startCells) {
      // Slight startup preference for non-water low mouths with nearby ridges
      const initCost = hGrid[s] * 1.5 + (hGrid[s] < 0.025 ? 4.0 : 0.0) - flankRelief[s] * 0.4;
      dist[s] = initCost;
      heap.push(initCost, s);
    }

    let bestGoal = -1;
    let bestGoalDist = Infinity;

    while (heap.size > 0) {
      const u = heap.pop();
      const du = dist[u];
      if (du >= bestGoalDist) break;
      if (goalMask[u]) {
        bestGoal = u;
        bestGoalDist = du;
        break;
      }
      const ux = u % G;
      const uy = (u - ux) / G;
      for (let d = 0; d < 8; d++) {
        const vx = ux + dirs[d][0];
        const vy = uy + dirs[d][1];
        if (vx < 3 || vx >= G - 3 || vy < 3 || vy >= G - 3) continue;
        const v = vy * G + vx;
        const nd = du + dirs[d][2] * cellCost[v];
        if (nd < dist[v]) {
          dist[v] = nd;
          parent[v] = u;
          heap.push(nd, v);
        }
      }
    }

    if (bestGoal < 0) return null;

    const rawPath = [];
    let cur = bestGoal;
    while (cur >= 0) {
      rawPath.push(cur);
      cur = parent[cur];
    }
    rawPath.reverse();

    // Evaluate route metrics
    let maxElev = 0;
    let sumElev = 0;
    let sumFlank = 0;
    let pathLen = 0;
    for (let i = 0; i < rawPath.length; i++) {
      const idx = rawPath[i];
      const h = hGrid[idx];
      if (h > maxElev) maxElev = h;
      sumElev += h;
      sumFlank += flankRelief[idx];
      if (i > 0) {
        const ax = rawPath[i - 1] % G, ay = (rawPath[i - 1] - ax) / G;
        const bx = idx % G, by = (idx - bx) / G;
        pathLen += Math.hypot(bx - ax, by - ay) / (G - 1);
      }
    }
    const avgElev = sumElev / rawPath.length;
    const avgFlank = sumFlank / rawPath.length;

    // Score prefers: low peak elevation, strong surrounding mountain walls, and long cross-map length
    const score =
      pathLen * 1.4 +
      avgFlank * 3.2 -
      maxElev * 2.4 -
      avgElev * 1.4;

    return { rawPath, maxElev, avgElev, avgFlank, pathLen, score };
  }

  const margin = 9; // ~7% from map edge
  const west = [], east = [], north = [], south = [];
  const westMask = new Uint8Array(G * G);
  const eastMask = new Uint8Array(G * G);
  const northMask = new Uint8Array(G * G);
  const southMask = new Uint8Array(G * G);

  for (let i = margin; i <= G - 1 - margin; i++) {
    const wi = i * G + margin;
    const ei = i * G + (G - 1 - margin);
    const ni = margin * G + i;
    const si = (G - 1 - margin) * G + i;
    // Prefer land mouths (avoid starting/ending over flat sea if possible)
    if (hGrid[wi] >= 0.022 && hGrid[wi] <= 0.55) { west.push(wi); westMask[wi] = 1; }
    if (hGrid[ei] >= 0.022 && hGrid[ei] <= 0.55) { east.push(ei); eastMask[ei] = 1; }
    if (hGrid[ni] >= 0.022 && hGrid[ni] <= 0.55) { north.push(ni); northMask[ni] = 1; }
    if (hGrid[si] >= 0.022 && hGrid[si] <= 0.55) { south.push(si); southMask[si] = 1; }
  }

  // Fallback if an entire border is below 0.022 or above 0.55
  const fillFallback = (arr, mask, fn) => {
    if (arr.length > 0) return;
    for (let i = margin; i <= G - 1 - margin; i++) {
      const idx = fn(i);
      arr.push(idx);
      mask[idx] = 1;
    }
  };
  fillFallback(west, westMask, (i) => i * G + margin);
  fillFallback(east, eastMask, (i) => i * G + (G - 1 - margin));
  fillFallback(north, northMask, (i) => margin * G + i);
  fillFallback(south, southMask, (i) => (G - 1 - margin) * G + i);

  // Test the two primary cross-map axes (West->East and South->North)
  const candidates = [
    solveCorridor(west, eastMask),
    solveCorridor(south, northMask),
  ].filter(Boolean);

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];

  // Smooth & subsample waypoints for clean display on the "Valley found" map
  const pts = best.rawPath.map((idx) => {
    const gx = idx % G;
    const gy = (idx - gx) / G;
    return { u: gx / (G - 1), v: gy / (G - 1) };
  });

  // Gentle moving-average smoothing (keeps endpoints exact)
  const smoothPts = pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return p;
    let su = 0, sv = 0, cnt = 0;
    for (let k = Math.max(0, i - 3); k <= Math.min(pts.length - 1, i + 3); k++) {
      su += pts[k].u;
      sv += pts[k].v;
      cnt++;
    }
    return { u: su / cnt, v: sv / cnt };
  });

  // Subsample to ~28 points for UI overlay rendering
  const waypoints = [];
  const stride = Math.max(1, Math.floor(smoothPts.length / 28));
  for (let i = 0; i < smoothPts.length; i += stride) {
    waypoints.push(smoothPts[i]);
  }
  if (waypoints[waypoints.length - 1] !== smoothPts[smoothPts.length - 1]) {
    waypoints.push(smoothPts[smoothPts.length - 1]);
  }

  const startPt = smoothPts[0];
  const lookIdx = Math.min(smoothPts.length - 1, Math.max(4, Math.floor(smoothPts.length * 0.14)));
  const startLook = smoothPts[lookIdx];
  const dxStart = startLook.u - startPt.u;
  const dzStart = startLook.v - startPt.v;
  // Game heading convention: fx = -sin(yaw), fz = -cos(yaw) -> yaw = atan2(-dx, -dz)
  const headingRad = Math.atan2(-dxStart, -dzStart);

  const finishPt = smoothPts[smoothPts.length - 1];
  const prevIdx = Math.max(0, smoothPts.length - 1 - Math.max(4, Math.floor(smoothPts.length * 0.1)));
  const finishPrev = smoothPts[prevIdx];
  const dxFin = finishPt.u - finishPrev.u;
  const dzFin = finishPt.v - finishPrev.v;
  // Orient finish ring face normal along incoming approach direction
  const finishYawRad = Math.atan2(-dxFin, -dzFin);

  // Pick a safe initial altitude above the early valley floor rise
  const maxTerrainH = (maxU16 / 65535) * heightScale;
  let earlyMaxH = 0;
  for (let i = 0; i <= Math.min(smoothPts.length - 1, Math.floor(smoothPts.length * 0.25)); i++) {
    const px = Math.round(smoothPts[i].u * (gridSize - 1));
    const py = Math.round(smoothPts[i].v * (gridSize - 1));
    const hy = (heightU16[py * gridSize + px] / 65535) * heightScale;
    if (hy > earlyMaxH) earlyMaxH = hy;
  }
  const startGroundH = (heightU16[Math.round(startPt.v * (gridSize - 1)) * gridSize + Math.round(startPt.u * (gridSize - 1))] / 65535) * heightScale;
  const altitudeOffset = Math.max(52, Math.min(130, (earlyMaxH - startGroundH) + 34));

  // Ensure cloud ceiling sits cleanly above the discovered route
  let cloudCeilingRatio = 0.85;
  const minRequiredRatio = best.maxElev + 0.12;
  if (minRequiredRatio > cloudCeilingRatio) {
    cloudCeilingRatio = Math.min(0.96, Number(minRequiredRatio.toFixed(2)));
  }

  // Generate 10–14 evenly spaced holographic checkpoint rings along the valley path (last = finish)
  const ringBuild = generateCheckpointRings(
    smoothPts,
    heightU16,
    gridSize,
    worldSize,
    heightScale,
    maxTerrainH,
    cloudCeilingRatio,
    ringCount
  );
  cloudCeilingRatio = ringBuild.cloudCeilingRatio;
  const rings = ringBuild.rings;
  const lastRing = rings[rings.length - 1];
  const firstRing = rings[0];

  // Aim takeoff directly toward Ring #1 at a smooth cruising altitude
  const startW_x = (startPt.u - 0.5) * worldSize;
  const startW_z = (startPt.v - 0.5) * worldSize;
  const startHeading = firstRing
    ? Math.atan2(-(firstRing.x - startW_x), -(firstRing.z - startW_z))
    : headingRad;
  const targetStartAlt = firstRing
    ? Math.max(altitudeOffset, firstRing.y - startGroundH)
    : altitudeOffset;

  return {
    startPos: {
      u: Number(startPt.u.toFixed(4)),
      v: Number(startPt.v.toFixed(4)),
      altitudeOffset: Math.round(Math.min(targetStartAlt, maxTerrainH * cloudCeilingRatio - startGroundH - 28)),
      headingRad: startHeading,
    },
    finishPos: lastRing
      ? {
          u: lastRing.u,
          v: lastRing.v,
          altitudeOffset: Math.round(Math.max(40, lastRing.y - sampleHeightWorldWorker(heightU16, gridSize, worldSize, heightScale, lastRing.x, lastRing.z))),
          radius: lastRing.radius,
          yawRad: lastRing.yawRad,
        }
      : {
          u: Number(finishPt.u.toFixed(4)),
          v: Number(finishPt.v.toFixed(4)),
          altitudeOffset: 56,
          radius: 48,
          yawRad: finishYawRad,
        },
    rings,
    waypoints,
    maxElev: best.maxElev,
    avgElev: best.avgElev,
    pathLen: best.pathLen,
    cloudCeilingRatio,
    maxTerrainH,
  };
}

/**
 * Bakes a 1024x1024 directional soft terrain self-shadow map from heightU16 along sunDir.
 * Row 0 = North (-Z), Col 0 = West (-X). Returns { size: 1024, data: Uint8Array } (0 = shadow, 255 = lit).
 */
function bakeTerrainShadowMap(heightU16, gridSize, worldSize, heightScale, sunDir) {
  const S = 1024;
  const hGrid = new Float32Array(S * S);
  let maxH = 0;
  const gScale = (gridSize - 1) / (S - 1);
  for (let y = 0; y < S; y++) {
    const py = Math.round(y * gScale) * gridSize;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const h = (heightU16[py + Math.round(x * gScale)] / 65535) * heightScale;
      hGrid[row + x] = h;
      if (h > maxH) maxH = h;
    }
  }

  const sx = sunDir?.x ?? 0.42;
  const sy = sunDir?.y ?? 0.44;
  const sz = sunDir?.z ?? -0.79;
  const sLen = Math.hypot(sx, sy, sz) || 1;
  const ux = sx / sLen;
  const uy = Math.max(sy / sLen, 0.05);
  const uz = sz / sLen;

  const hLen = Math.hypot(ux, uz) || 1;
  const stepX = ux / hLen;
  const stepY = uz / hLen;
  const cellWorld = worldSize / (S - 1);
  const risePerCell = (uy / hLen) * cellWorld;

  const raw = new Float32Array(S * S);

  // Bilinear height sampler on the baked SxS grid (eliminates nearest-neighbor shadow acne)
  const sampleH = (fx, fy) => {
    const ix = fx | 0;
    const iy = fy | 0;
    const tx = fx - ix;
    const ty = fy - iy;
    const r0 = iy * S + ix;
    const r1 = r0 + S;
    const h00 = hGrid[r0];
    const h10 = hGrid[r0 + 1];
    const h01 = hGrid[r1];
    const h11 = hGrid[r1 + 1];
    return (h00 + (h10 - h00) * tx) * (1 - ty) + (h01 + (h11 - h01) * tx) * ty;
  };

  for (let y = 0; y < S; y++) {
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const h0 = hGrid[row + x];
      // Local slope estimate so steep sunlit faces don't self-shadow on 1-texel height quantization
      const hx = (x < S - 1 ? hGrid[row + x + 1] : h0) - (x > 0 ? hGrid[row + x - 1] : h0);
      const hy = (y < S - 1 ? hGrid[row + S + x] : h0) - (y > 0 ? hGrid[row - S + x] : h0);
      const slopeBias = 1.6 + Math.hypot(hx, hy) * 0.42;

      let maxBlock = 0;
      let t = 2.5;
      while (t < 440) {
        const rayY = h0 + slopeBias + t * risePerCell;
        if (rayY > maxH) break;
        const px = x + stepX * t;
        const py = y + stepY * t;
        if (px < 0 || px >= S - 1.001 || py < 0 || py >= S - 1.001) break;
        const hSample = sampleH(px, py);
        const excess = hSample - rayY;
        if (excess > 0) {
          const penumbra = 5.5 + t * 0.11;
          const block = excess / penumbra;
          if (block > maxBlock) {
            maxBlock = block;
            if (maxBlock >= 1.0) {
              maxBlock = 1.0;
              break;
            }
          }
        }
        t += t < 28 ? 1.5 : t < 120 ? 3.0 : 6.0;
      }
      raw[row + x] = 1.0 - maxBlock;
    }
  }

  // Two-pass separable 3-tap blur for smooth alpine penumbra without jagged grid edges
  const tmp = new Float32Array(S * S);
  const srcBuf = raw;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < S; y++) {
      const row = y * S;
      tmp[row] = srcBuf[row];
      tmp[row + S - 1] = srcBuf[row + S - 1];
      for (let x = 1; x < S - 1; x++) {
        tmp[row + x] = 0.25 * srcBuf[row + x - 1] + 0.5 * srcBuf[row + x] + 0.25 * srcBuf[row + x + 1];
      }
    }
    for (let y = 0; y < S; y++) {
      const ym = y > 0 ? (y - 1) * S : 0;
      const y0 = y * S;
      const yp = y < S - 1 ? (y + 1) * S : (S - 1) * S;
      for (let x = 0; x < S; x++) {
        srcBuf[y0 + x] = 0.25 * tmp[ym + x] + 0.5 * tmp[y0 + x] + 0.25 * tmp[yp + x];
      }
    }
  }

  const out = new Uint8Array(S * S);
  for (let i = 0; i < S * S; i++) {
    out[i] = Math.round(Math.max(0, Math.min(1, srcBuf[i])) * 255);
  }

  return { size: S, data: out };
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "findValley") {
    try {
      const heightU16 = new Uint16Array(msg.buffer);
      const worldSize = msg.worldSize || 2400;
      const route = findBestValleyRoute(
        heightU16,
        msg.gridSize,
        worldSize,
        msg.heightScale,
        msg.ringCount || 7
      );
      const shadow = bakeTerrainShadowMap(heightU16, msg.gridSize, worldSize, msg.heightScale, msg.sunDir);
      self.postMessage(
        {
          type: "valleyDone",
          requestId: msg.requestId,
          route,
          shadowSize: shadow.size,
          shadowBytes: shadow.data,
        },
        [shadow.data.buffer]
      );
    } catch (err) {
      self.postMessage({
        type: "error",
        requestId: msg.requestId,
        message: String(err?.message || err),
      });
    }
    return;
  }
  if (msg.type !== "processZip") return;

  try {
    postProgress(0.12, "Inspecting TerraBanana bundle…");
    const zipBytes = new Uint8Array(msg.buffer);

    // Pass 1: list filenames quickly via fflate filter without inflating unused maps
    const allNames = [];
    unzipSync(zipBytes, {
      filter(file) {
        allNames.push(file.name);
        return false;
      },
    });

    const picked = classifyEntries(allNames);
    if (!picked.terrainJson) {
      self.postMessage({
        type: "error",
        message: "Missing terrain.json — this doesn't look like a TerraBanana map bundle.",
      });
      return;
    }
    if (!picked.heightR16) {
      self.postMessage({
        type: "error",
        message: "Missing height.r16 — export a Map bundle (.zip) with height data from TerraBanana.",
      });
      return;
    }
    if (!picked.colorMap) {
      self.postMessage({
        type: "error",
        message: "Missing colour map image (e.g. colour_satellite.jpg or color.png) in this bundle.",
      });
      return;
    }

    postProgress(0.32, "Extracting heightfield, maps & masks…");
    const wanted = new Set([picked.terrainJson, picked.heightR16, picked.colorMap]);
    if (picked.normalMap) wanted.add(picked.normalMap);
    for (const k of ["occlusion", "wear", "deposit", "flow"]) {
      if (picked.masks[k]) wanted.add(picked.masks[k]);
    }

    const extracted = unzipSync(zipBytes, {
      filter(file) {
        return wanted.has(file.name);
      },
    });

    // Validate terrain.json
    let terrainJson;
    try {
      terrainJson = JSON.parse(strFromU8(extracted[picked.terrainJson]));
    } catch {
      self.postMessage({
        type: "error",
        message: "Could not parse terrain.json — the bundle appears corrupted.",
      });
      return;
    }

    // Validate height.r16 length === n * n * 2
    const r16Bytes = extracted[picked.heightR16];
    if (!r16Bytes || r16Bytes.byteLength < 512 || r16Bytes.byteLength % 2 !== 0) {
      self.postMessage({
        type: "error",
        message: `Invalid height.r16 size (${r16Bytes ? r16Bytes.byteLength : 0} bytes) — expected n×n×2 raw 16-bit data.`,
      });
      return;
    }
    const sampleCount = r16Bytes.byteLength / 2;
    const origGridSize = Math.round(Math.sqrt(sampleCount));
    if (origGridSize * origGridSize !== sampleCount || origGridSize < 16) {
      self.postMessage({
        type: "error",
        message: `height.r16 (${r16Bytes.byteLength.toLocaleString()} bytes) is not a square 16-bit height grid.`,
      });
      return;
    }

    postProgress(0.55, `Reading ${origGridSize}×${origGridSize} elevation grid…`);
    const byteOrder = terrainJson?.height?.rawByteOrder === "big-endian" ? "big" : "little";
    let heightU16 = decodeHeightU16(r16Bytes, byteOrder);
    let gridSize = origGridSize;

    // Downsample grids larger than 2048 to 2048 for fast collision
    if (gridSize > 2048) {
      postProgress(0.68, `Downsampling ${origGridSize}×${origGridSize} grid to 2048×2048…`);
      heightU16 = downsampleHeightU16(heightU16, origGridSize, 2048);
      gridSize = 2048;
    }

    const worldSize = msg.worldSize || 2400;
    const worldM = Number(terrainJson.worldSizeMetres) || 34000;
    const reliefM = Number(terrainJson.heightRangeMetres) || 7125;
    const heightScale = worldSize * (reliefM / worldM);

    postProgress(0.76, "Finding the tightest valley checkpoints…");
    const route = findBestValleyRoute(heightU16, gridSize, worldSize, heightScale, msg.ringCount || 7);

    postProgress(0.88, "Baking mountain sun shadows…");
    const shadow = bakeTerrainShadowMap(heightU16, gridSize, worldSize, heightScale, msg.sunDir);

    // Copy into tightly-sized standalone Uint8Arrays so we never transfer the full 100 MB zip buffer
    // or hit duplicate ArrayBuffer transfer errors on STORED (level 0) zip entries.
    const colorBytes = extracted[picked.colorMap].slice();
    const normalBytes = picked.normalMap ? extracted[picked.normalMap].slice() : null;
    const maskBlobs = {};
    const transfers = [heightU16.buffer, colorBytes.buffer, shadow.data.buffer];
    if (normalBytes) transfers.push(normalBytes.buffer);

    for (const k of ["occlusion", "wear", "deposit", "flow"]) {
      if (picked.masks[k] && extracted[picked.masks[k]]) {
        const copy = extracted[picked.masks[k]].slice();
        maskBlobs[k] = { bytes: copy, mime: mimeForFilename(picked.masks[k]) };
        transfers.push(copy.buffer);
      }
    }

    postProgress(1.0, "Valley found");

    self.postMessage(
      {
        type: "done",
        name: terrainJson.name || msg.fileName || "Custom Terrain",
        terrainJson,
        gridSize,
        origGridSize,
        byteOrder,
        worldM,
        reliefM,
        heightScale,
        heightData: heightU16,
        colorBytes,
        colorMime: mimeForFilename(picked.colorMap),
        normalBytes,
        normalMime: picked.normalMap ? mimeForFilename(picked.normalMap) : null,
        maskBlobs,
        shadowSize: shadow.size,
        shadowBytes: shadow.data,
        route,
      },
      transfers
    );
  } catch (err) {
    self.postMessage({
      type: "error",
      message: "Could not unzip that file — please drop a valid TerraBanana Map bundle (.zip).",
      detail: String(err?.message || err),
    });
  }
};
