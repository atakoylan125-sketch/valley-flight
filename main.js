import * as THREE from "./vendor/three/three.module.min.js";

// ============================================================================
// TUNING CONSTANTS — adjust gameplay feel, world scale, and placement here
// ============================================================================
const CONFIG = {
  // Default demo terrain folder (web-optimized 2048px textures + 2048px height.r16 + 1024px packed masks, < 12 MB total)
  TERRAIN_DIR: "./terrain",
  COLOR_MAP_FILE: "colour_satellite.jpg",
  NORMAL_MAP_FILE: "normal.jpg", // falls back to normal.png if absent
  MASKS_FILE: "masks_packed.webp", // R=occlusion, G=wear, B=deposit, A=flow (auto-packed for dropped zips too)
  HEIGHT_BYTE_ORDER: "little",   // Confirmed in terrain.json & terrabanana src/export/bundle.js:45,62

  // Real-world dimensions from terrain.json (updated dynamically per loaded terrain)
  TERRAIN_WORLD_METRES: 34000,
  TERRAIN_HEIGHT_METRES: 7125,

  // Game world scale (preserves exact relief/world ratio -> matches normal map 1:1)
  WORLD_SIZE: 2400,
  HEIGHT_SCALE: 2400 * (7125 / 34000),
  MAX_MESH_SEGMENTS: 511,        // Cap render mesh at 512x512 vertices (collision uses full <= 2048 grid)

  // Flight model (smooth, slightly floaty alpine glide)
  FLIGHT_SPEED: 70,
  TURN_RATE: 1.05,
  PITCH_RATE: 0.85,
  INVERT_PITCH: false,           // false: W/Up pitches up; true: flight-sim inverted stick
  MAX_PITCH: 0.78,
  MAX_BANK: 0.85,
  TURN_SMOOTHING: 4.8,
  PITCH_SMOOTHING: 5.2,
  BANK_SMOOTHING: 5.6,

  // Cloud ceiling & collision
  CLOUD_CEILING_RATIO: 0.85,
  CLOUD_THICKNESS: 135,
  COLLISION_MARGIN: 3.0,
  CHECKPOINT_COUNT: 7,           // 6–8 holographic rings placed at the tightest canyon spots (last = finish)

  // Flying cat SDF scale & motion
  CAT_SCALE: 1.55,
  TAIL_LAG_SMOOTHING: 2.8,

  // Chase camera
  CAMERA_DISTANCE: 17.5,
  CAMERA_HEIGHT: 5.2,
  CAMERA_LOOK_AHEAD: 42,
  CAMERA_SMOOTHING: 6.5,
  CAMERA_TERRAIN_MARGIN: 8.5,

  // Lighting & normal map (OpenGL +Y = north confirmed in terrabanana src/export/bundle.js:20-29,63)
  SUN_DIRECTION: { x: 0.42, y: 0.44, z: -0.79 },
  NORMAL_MAP_STRENGTH: 1.0,
  NORMAL_MAP_FLIP_Y: false,

  // Performance & rendering
  MAX_PIXEL_RATIO: 1.5,          // Cap Retina DPR at 1.5 (cuts 4x pixel load to 2.25x with sharp edges)
  ADAPTIVE_RES_MIN: 0.85,        // Adaptive resolution floor (0.85..1.0 of capped DPR -> min 1.275 DPR on Retina)
  ADAPTIVE_RES_MAX: 1.0,
  TARGET_FRAME_MS: 16.67,        // 60 fps target
  NEAR_DETAIL_RANGE: 800,        // World units for full triplanar rock + fine octaves (covers p90 canyon walls)

  // Default demo route (West volcanic canyon mouth -> East glacial delta valley)
  START_POS: { u: 0.070, v: 0.340, altitudeOffset: 105, headingRad: -Math.PI / 2 },
  FINISH_POS: { u: 0.895, v: 0.275, altitudeOffset: 56, radius: 48, yawRad: Math.PI / 2 },
};

// ============================================================================
// DOM ELEMENTS
// ============================================================================
const canvas = document.getElementById("viewport");
const progressWrap = document.getElementById("progress-bar-wrap");
const progressFill = document.getElementById("progress-bar-fill");
const progressCaption = document.getElementById("progress-caption");
const topChrome = document.getElementById("top-chrome");
const hudTimer = document.getElementById("hud-timer");
const hudClock = document.getElementById("hud-clock");
const hudRings = document.getElementById("hud-rings");

const titleScreen = document.getElementById("title-screen");
const playDemoBtn = document.getElementById("play-demo-btn");
const dropZone = document.getElementById("drop-zone");
const zipFileInput = document.getElementById("zip-file-input");
const dropError = document.getElementById("drop-error");
const dragScrim = document.getElementById("drag-scrim");

const valleyFoundScreen = document.getElementById("valley-found-screen");
const valleyFoundName = document.getElementById("valley-found-name");
const valleyFoundCanvas = document.getElementById("valley-found-canvas");
const valleyFoundMeta = document.getElementById("valley-found-meta");
const valleyCountdownFill = document.getElementById("valley-countdown-fill");

const statusOverlay = document.getElementById("status-overlay");
const statusKicker = document.getElementById("status-kicker");
const statusTitle = document.getElementById("status-title");
const statusStats = document.getElementById("status-stats");
const statusRetryBtn = document.getElementById("status-retry-btn");
const statusCustomBtn = document.getElementById("status-custom-btn");

const aboutBtn = document.getElementById("about-btn");
const aboutModal = document.getElementById("about-modal");
const aboutCloseBtn = document.getElementById("about-close-btn");
const fullscreenBtn = document.getElementById("fullscreen-btn");

const debugHeightPanel = document.getElementById("debug-height");
const debugHeightCanvas = document.getElementById("debug-height-canvas");
const debugHeightMeta = document.getElementById("debug-height-meta");

const debugMapPanel = document.getElementById("debug-map");
const debugMapCanvas = document.getElementById("debug-map-canvas");
const debugMapMeta = document.getElementById("debug-map-meta");

// Detect touch-only (no-keyboard) devices so they see a clear message instead of a broken game
const isNoKeyboardDevice =
  window.matchMedia("(pointer: coarse)").matches &&
  !window.matchMedia("(pointer: fine)").matches;
if (isNoKeyboardDevice) {
  document.body.classList.add("no-keyboard");
}

// ============================================================================
// PROGRESS LINE & LOCAL STORAGE (BEST TIMES)
// ============================================================================
function setProgress(fraction, captionText = "") {
  const pct = clamp(fraction * 100, 0, 100);
  progressFill.style.width = `${pct.toFixed(1)}%`;
  progressWrap.classList.add("visible");
  if (captionText) {
    progressCaption.textContent = captionText;
    progressCaption.classList.add("visible");
  }
}

function hideProgress() {
  progressFill.style.width = "100%";
  setTimeout(() => {
    progressWrap.classList.remove("visible");
    progressCaption.classList.remove("visible");
    setTimeout(() => {
      if (!progressWrap.classList.contains("visible")) {
        progressFill.style.width = "0%";
      }
    }, 260);
  }, 160);
}

function showDropError(msg) {
  dropError.textContent = msg;
  dropError.classList.toggle("visible", Boolean(msg));
}

function readBestResult(terrainKey) {
  try {
    const raw = window.localStorage.getItem(`valley_flight_best_v2::${terrainKey}`);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (
      typeof obj?.rings === "number" &&
      typeof obj?.total === "number" &&
      typeof obj?.time === "number" &&
      Number.isFinite(obj.time)
    ) {
      return obj;
    }
    return null;
  } catch {
    return null;
  }
}

function saveBestResult(terrainKey, rings, total, seconds) {
  const prev = readBestResult(terrainKey);
  const isBetter =
    !prev ||
    rings > prev.rings ||
    (rings === prev.rings && seconds < prev.time);

  if (isBetter) {
    const record = { rings, total, time: Number(seconds.toFixed(2)) };
    try {
      window.localStorage.setItem(`valley_flight_best_v2::${terrainKey}`, JSON.stringify(record));
    } catch {
      // Storage blocked (private browsing / quota) — ignore gracefully
    }
    return { best: record, isNewBest: true };
  }
  return { best: prev, isNewBest: false };
}

// ============================================================================
// TERRAIN DATA & BILINEAR HEIGHTFIELD SAMPLER
// ============================================================================
let heightData = null; // Uint16Array (full resolution <= 2048, used for collision)
let gridSize = 0;
let heightByteLength = 0;
let minU16 = 0;
let maxU16 = 65535;
let maxTerrainHeight = CONFIG.HEIGHT_SCALE;
let cloudCeilingY = CONFIG.HEIGHT_SCALE * CONFIG.CLOUD_CEILING_RATIO;
let mapBackdropImage = null;
let currentTerrainName = "Demo Mountain";
let currentTerrainKey = "demo::2048::34000x7125";
let currentTerrainLabel = `${CONFIG.TERRAIN_DIR}/height.r16`;
let activeRouteWaypoints = null;
let activeObjectUrls = [];

function uvToWorld(u, v) {
  return {
    x: (u - 0.5) * CONFIG.WORLD_SIZE,
    z: (v - 0.5) * CONFIG.WORLD_SIZE,
  };
}

function worldToUv(x, z) {
  return {
    u: x / CONFIG.WORLD_SIZE + 0.5,
    v: z / CONFIG.WORLD_SIZE + 0.5,
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function sampleHeightWorld(x, z) {
  if (!heightData || gridSize < 2) return 0;
  const u = clamp(x / CONFIG.WORLD_SIZE + 0.5, 0, 1);
  const v = clamp(z / CONFIG.WORLD_SIZE + 0.5, 0, 1);
  const gx = u * (gridSize - 1);
  const gy = v * (gridSize - 1);

  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = x0 < gridSize - 1 ? x0 + 1 : x0;
  const y1 = y0 < gridSize - 1 ? y0 + 1 : y0;
  const tx = gx - x0;
  const ty = gy - y0;

  const row0 = y0 * gridSize;
  const row1 = y1 * gridSize;
  const h00 = heightData[row0 + x0];
  const h10 = heightData[row0 + x1];
  const h01 = heightData[row1 + x0];
  const h11 = heightData[row1 + x1];

  const h0 = h00 + (h10 - h00) * tx;
  const h1 = h01 + (h11 - h01) * tx;
  const h = h0 + (h1 - h0) * ty;
  return (h / 65535) * CONFIG.HEIGHT_SCALE;
}

function sampleMaxTerrainFootprint(x, z, radius) {
  let h = sampleHeightWorld(x, z);
  h = Math.max(h, sampleHeightWorld(x + radius, z));
  h = Math.max(h, sampleHeightWorld(x - radius, z));
  h = Math.max(h, sampleHeightWorld(x, z + radius));
  h = Math.max(h, sampleHeightWorld(x, z - radius));
  return h;
}

function recomputeHeightStats() {
  let lo = 65535;
  let hi = 0;
  for (let i = 0; i < heightData.length; i++) {
    const v = heightData[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  minU16 = lo;
  maxU16 = hi;
  maxTerrainHeight = (maxU16 / 65535) * CONFIG.HEIGHT_SCALE;
  cloudCeilingY = maxTerrainHeight * CONFIG.CLOUD_CEILING_RATIO;
}

async function loadHeightfieldR16(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`);
  const buf = await res.arrayBuffer();
  heightByteLength = buf.byteLength;
  if (buf.byteLength % 2 !== 0) {
    throw new Error(`Invalid .r16 byte length (${buf.byteLength})`);
  }
  const count = buf.byteLength / 2;
  const inferred = Math.round(Math.sqrt(count));
  if (inferred * inferred !== count) {
    throw new Error(`Heightfield is not a square 16-bit grid (${count} samples)`);
  }
  gridSize = inferred;
  const view = new DataView(buf);
  const little = CONFIG.HEIGHT_BYTE_ORDER !== "big";
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getUint16(i * 2, little);
  }
  heightData = out;
  recomputeHeightStats();
}

function loadTextureOptional(loader, url, required = false) {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => resolve(tex),
      undefined,
      (err) => {
        if (required) reject(err);
        else resolve(null);
      }
    );
  });
}

function loadImageOptional(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// ============================================================================
// THREE.JS SCENE & SHADER SETUP
// ============================================================================
const _urlParams = new URLSearchParams(window.location.search);
const isCaptureMode = _urlParams.get("capture") === "v1.1";
const _nearParam = parseFloat(_urlParams.get("near") || "0");
if (_nearParam > 0) CONFIG.NEAR_DETAIL_RANGE = _nearParam;

let adaptiveScale = 1.0;
let adaptiveFramesSeen = 0;
let adaptiveUptimeSec = 0;
let emaFrameMs = 16.67;
let slowAccumSec = 0;
let fastAccumSec = 0;
let lastAdaptiveChangeSec = -10;

function getCappedDpr() {
  return Math.min(window.devicePixelRatio || 1, CONFIG.MAX_PIXEL_RATIO);
}
function getEffectiveDpr() {
  return isCaptureMode ? 1 : getCappedDpr() * adaptiveScale;
}
function applyEffectiveResolution() {
  if (isCaptureMode) return;
  renderer.setPixelRatio(getEffectiveDpr());
  renderer.setSize(window.innerWidth, window.innerHeight, false);
}
function updateAdaptiveResolution(rawDtMs) {
  if (isCaptureMode || rawDtMs <= 0 || rawDtMs > 250) return;
  adaptiveFramesSeen += 1;
  // Skip first 12 frames of initial shader compilation / upload
  if (adaptiveFramesSeen <= 12) return;

  const dtSec = rawDtMs / 1000;
  adaptiveUptimeSec += dtSec;
  const inStartup = adaptiveUptimeSec < 4.0;
  const alpha = inStartup ? 0.20 : 0.08;
  emaFrameMs += (rawDtMs - emaFrameMs) * alpha;

  const downThreshold = CONFIG.TARGET_FRAME_MS * 1.16; // ~19.3 ms (< 52 fps)
  // On 60 Hz VSync, locked 60 fps reports ~16.67 ms, so allow scale-up when solidly holding >= 57.5 fps
  const upThreshold = CONFIG.TARGET_FRAME_MS * 1.045;  // ~17.4 ms

  if (emaFrameMs > downThreshold) {
    slowAccumSec += dtSec;
    fastAccumSec = 0;
  } else if (emaFrameMs < upThreshold) {
    fastAccumSec += dtSec;
    slowAccumSec = Math.max(0, slowAccumSec - dtSec * 0.5);
  } else {
    slowAccumSec = Math.max(0, slowAccumSec - dtSec * 0.25);
    fastAccumSec = Math.max(0, fastAccumSec - dtSec * 0.25);
  }

  const cooldown = inStartup ? 0.45 : 1.5;
  if (adaptiveUptimeSec - lastAdaptiveChangeSec < cooldown) return;

  const downHold = inStartup ? 0.35 : 0.75;
  if (slowAccumSec >= downHold && adaptiveScale > CONFIG.ADAPTIVE_RES_MIN + 0.001) {
    const step = emaFrameMs > 28 ? 0.15 : 0.10;
    adaptiveScale = clamp(adaptiveScale - step, CONFIG.ADAPTIVE_RES_MIN, CONFIG.ADAPTIVE_RES_MAX);
    applyEffectiveResolution();
    slowAccumSec = 0;
    fastAccumSec = 0;
    emaFrameMs = CONFIG.TARGET_FRAME_MS;
    lastAdaptiveChangeSec = adaptiveUptimeSec;
  } else if (fastAccumSec >= 2.2 && adaptiveScale < CONFIG.ADAPTIVE_RES_MAX - 0.001) {
    adaptiveScale = clamp(adaptiveScale + 0.05, CONFIG.ADAPTIVE_RES_MIN, CONFIG.ADAPTIVE_RES_MAX);
    applyEffectiveResolution();
    slowAccumSec = 0;
    fastAccumSec = 0;
    emaFrameMs = CONFIG.TARGET_FRAME_MS;
    lastAdaptiveChangeSec = adaptiveUptimeSec;
  }
}

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: "high-performance",
  preserveDrawingBuffer: isCaptureMode,
});
renderer.setPixelRatio(getEffectiveDpr());
renderer.setSize(isCaptureMode ? 1920 : window.innerWidth, isCaptureMode ? 1080 : window.innerHeight, !isCaptureMode);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  60,
  isCaptureMode ? 1920 / 1080 : window.innerWidth / window.innerHeight,
  0.8,
  CONFIG.WORLD_SIZE * 5
);

const sunDir = new THREE.Vector3(
  CONFIG.SUN_DIRECTION.x,
  CONFIG.SUN_DIRECTION.y,
  CONFIG.SUN_DIRECTION.z
).normalize();

const dirLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
dirLight.position.copy(sunDir).multiplyScalar(1000);
scene.add(dirLight);
scene.add(new THREE.HemisphereLight(0x9ec0e8, 0x3b483d, 0.95));

let skyUniforms = null;
let cloudUniforms = null;
let cloudUpsampleUniforms = null;
let terrainUniforms = null;
let catUniforms = null;

// Half-resolution offscreen render target & mini-scene for volumetric clouds (4x fewer cloud pixels)
let cloudScene = null;
let cloudVolPlane = null;
let cloudRT = null;
const _drawBufSize = new THREE.Vector2();

function ensureCloudRTSize() {
  if (!cloudRT || !cloudUpsampleUniforms) return;
  renderer.getDrawingBufferSize(_drawBufSize);
  const hw = Math.max(1, Math.round(_drawBufSize.x * 0.5));
  const hh = Math.max(1, Math.round(_drawBufSize.y * 0.5));
  if (cloudRT.width !== hw || cloudRT.height !== hh) {
    cloudRT.setSize(hw, hh);
  }
  cloudUpsampleUniforms.uResolution.value.set(Math.max(_drawBufSize.x, 1), Math.max(_drawBufSize.y, 1));
}

let terrainShaderSrcCached = "";
let ringShaderSrcCached = "";
let terrainMesh = null;
let activeColorTex = null;
let activeNormalTex = null;
let activeMasksTex = null;
let activeShadowTex = null;
let fallbackNormalTex = null;
let fallbackMasksTex = null;
let fallbackShadowTex = null;

function buildSkyMaterial(bundledSkyGlsl) {
  skyUniforms = {
    uSunDir: { value: sunDir.clone() },
    uTime: { value: 0 },
    uFrame: { value: 0 },
  };
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    uniforms: skyUniforms,
    vertexShader: `
      out vec3 vDir;
      void main() {
        vDir = position;
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        // Place sky at far plane (z/w = 1.0) so hardware Early-Z skips 100% of mountain-occluded pixels
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform int uFrame;
      in vec3 vDir;
      out vec4 outColor;
      ${bundledSkyGlsl}
      void main() {
        vec3 col = evalSky(vDir, uSunDir, uTime, gl_FragCoord.xy, uFrame);
        outColor = vec4(col, 1.0);
      }
    `,
  });
}

function buildCloudMaterial(bundledCloudsGlsl) {
  cloudUniforms = {
    uCamPos: { value: new THREE.Vector3() },
    uSunDir: { value: sunDir.clone() },
    uCeilingY: { value: cloudCeilingY },
    uThickness: { value: CONFIG.CLOUD_THICKNESS },
    uTime: { value: 0 },
    uProximity: { value: 0 },
    uFrame: { value: 0 },
  };
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: cloudUniforms,
    vertexShader: `
      out vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      uniform float uCeilingY;
      uniform float uThickness;
      uniform float uTime;
      uniform float uProximity;
      uniform int uFrame;
      in vec3 vWorldPos;
      out vec4 outColor;
      ${bundledCloudsGlsl}
      void main() {
        vec4 c = evalCloudCeiling(
          uCamPos,
          vWorldPos,
          uSunDir,
          uCeilingY,
          uThickness,
          uTime,
          uProximity,
          gl_FragCoord.xy,
          uFrame
        );
        // Premultiply alpha in half-res RT so bilinear upsample never produces dark fringes
        outColor = vec4(c.rgb * c.a, c.a);
      }
    `,
  });
}

function buildCloudUpsampleMaterial(cloudTexture) {
  cloudUpsampleUniforms = {
    uCloudTex: { value: cloudTexture },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
  };
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: cloudUpsampleUniforms,
    vertexShader: `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uCloudTex;
      uniform vec2 uResolution;
      out vec4 outColor;
      void main() {
        vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
        outColor = texture(uCloudTex, uv);
      }
    `,
  });
}

function buildTerrainMaterial(bundledTerrainGlsl, colorTex, normalTex, masksTex, shadowTex) {
  if (!fallbackNormalTex) {
    fallbackNormalTex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    fallbackNormalTex.needsUpdate = true;
  }
  if (!fallbackMasksTex) {
    // Default masks: R=255 (open occlusion), G=0 (wear), B=0 (deposit), A=0 (flow)
    fallbackMasksTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 0]), 1, 1);
    fallbackMasksTex.needsUpdate = true;
  }
  if (!fallbackShadowTex) {
    fallbackShadowTex = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat);
    fallbackShadowTex.needsUpdate = true;
  }

  terrainUniforms = {
    uColorMap: { value: colorTex },
    uNormalMap: { value: normalTex || fallbackNormalTex },
    uMasksMap: { value: masksTex || fallbackMasksTex },
    uShadowMap: { value: shadowTex || fallbackShadowTex },
    uHasNormalMap: { value: normalTex ? 1.0 : 0.0 },
    uNormalStrength: { value: CONFIG.NORMAL_MAP_STRENGTH },
    uNormalFlipY: { value: CONFIG.NORMAL_MAP_FLIP_Y ? -1.0 : 1.0 },
    uCamPos: { value: new THREE.Vector3() },
    uSunDir: { value: sunDir.clone() },
    uNearRange: { value: CONFIG.NEAR_DETAIL_RANGE },
    uFrame: { value: 0 },
  };

  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: terrainUniforms,
    vertexShader: `
      out vec2 vUv;
      out vec3 vWorldPos;
      out vec3 vVertexNormal;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vVertexNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uColorMap;
      uniform sampler2D uNormalMap;
      uniform sampler2D uMasksMap;
      uniform sampler2D uShadowMap;
      uniform float uHasNormalMap;
      uniform float uNormalStrength;
      uniform float uNormalFlipY;
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      uniform float uNearRange;
      uniform int uFrame;
      in vec2 vUv;
      in vec3 vWorldPos;
      in vec3 vVertexNormal;
      out vec4 outColor;
      ${bundledTerrainGlsl}
      void main() {
        vec3 albedoSrgb = texture(uColorMap, vUv).rgb;
        vec4 packedMasks = texture(uMasksMap, vUv);
        float sunShadow = texture(uShadowMap, vUv).r;
        vec3 worldN = normalize(vVertexNormal);
        if (uHasNormalMap > 0.5) {
          vec3 mapN = texture(uNormalMap, vUv).xyz * 2.0 - 1.0;
          vec3 mappedWorldN = normalize(vec3(
            mapN.x * uNormalStrength,
            max(mapN.z, 0.05),
            -mapN.y * uNormalFlipY * uNormalStrength
          ));
          worldN = mappedWorldN;
        }
        vec3 col = evalTerrain(
          albedoSrgb,
          worldN,
          packedMasks,
          sunShadow,
          vWorldPos,
          uCamPos,
          uSunDir,
          uNearRange,
          gl_FragCoord.xy,
          uFrame
        );
        outColor = vec4(col, 1.0);
      }
    `,
  });
}

function buildShadowDataTexture(shadowBytes, shadowSize) {
  if (!shadowBytes || !shadowSize) return null;
  const tex = new THREE.DataTexture(
    shadowBytes,
    shadowSize,
    shadowSize,
    THREE.RedFormat,
    THREE.UnsignedByteType
  );
  tex.flipY = true; // Row 0 = North (-Z) = vUv.y = 1, matching height.r16 & image textures
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

async function packCustomMasksTexture(maskBlobs) {
  if (!maskBlobs) return null;
  const keysList = ["occlusion", "wear", "deposit", "flow"];
  const hasAny = keysList.some((k) => Boolean(maskBlobs[k]));
  if (!hasAny) return null;

  const size = 1024;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const packed = new Uint8Array(size * size * 4);
  // Defaults: R=255 (open AO), G=0, B=0, A=0
  for (let i = 0; i < size * size; i++) {
    packed[i * 4] = 255;
  }

  for (let ch = 0; ch < 4; ch++) {
    const entry = maskBlobs[keysList[ch]];
    if (!entry) continue;
    const blob = new Blob([entry.bytes], { type: entry.mime });
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadImageOptional(url);
      if (img) {
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        const px = ctx.getImageData(0, 0, size, size).data;
        for (let i = 0; i < size * size; i++) {
          packed[i * 4 + ch] = px[i * 4];
        }
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const tex = new THREE.DataTexture(packed, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = true;
  tex.premultiplyAlpha = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function buildTerrainGeometry() {
  const segs = Math.min(gridSize - 1, CONFIG.MAX_MESH_SEGMENTS);
  const geom = new THREE.PlaneGeometry(CONFIG.WORLD_SIZE, CONFIG.WORLD_SIZE, segs, segs);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleHeightWorld(x, z));
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

function configureTerrainTextures(colorTex, normalTex, masksTex) {
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  colorTex.colorSpace = THREE.NoColorSpace;
  colorTex.anisotropy = maxAniso;
  colorTex.wrapS = THREE.ClampToEdgeWrapping;
  colorTex.wrapT = THREE.ClampToEdgeWrapping;

  if (normalTex) {
    normalTex.colorSpace = THREE.NoColorSpace;
    normalTex.anisotropy = maxAniso;
    normalTex.wrapS = THREE.ClampToEdgeWrapping;
    normalTex.wrapT = THREE.ClampToEdgeWrapping;
  }

  if (masksTex) {
    masksTex.colorSpace = THREE.NoColorSpace;
    masksTex.premultiplyAlpha = false;
    masksTex.anisotropy = maxAniso;
    masksTex.wrapS = THREE.ClampToEdgeWrapping;
    masksTex.wrapT = THREE.ClampToEdgeWrapping;
  }
}

function mountTerrain(colorTex, normalTex, masksTex, shadowTex) {
  configureTerrainTextures(colorTex, normalTex, masksTex);

  if (terrainMesh) {
    terrainMesh.geometry.dispose();
    terrainMesh.geometry = buildTerrainGeometry();
    if (activeColorTex && activeColorTex !== colorTex) activeColorTex.dispose();
    if (activeNormalTex && activeNormalTex !== normalTex) activeNormalTex.dispose();
    if (activeMasksTex && activeMasksTex !== masksTex) activeMasksTex.dispose();
    if (activeShadowTex && activeShadowTex !== shadowTex) activeShadowTex.dispose();
    terrainUniforms.uColorMap.value = colorTex;
    terrainUniforms.uNormalMap.value = normalTex || fallbackNormalTex;
    terrainUniforms.uMasksMap.value = masksTex || fallbackMasksTex;
    terrainUniforms.uShadowMap.value = shadowTex || fallbackShadowTex;
    terrainUniforms.uHasNormalMap.value = normalTex ? 1.0 : 0.0;
  } else {
    const mat = buildTerrainMaterial(terrainShaderSrcCached, colorTex, normalTex, masksTex, shadowTex);
    terrainMesh = new THREE.Mesh(buildTerrainGeometry(), mat);
    terrainMesh.frustumCulled = false;
    scene.add(terrainMesh);
  }

  activeColorTex = colorTex;
  activeNormalTex = normalTex;
  activeMasksTex = masksTex;
  activeShadowTex = shadowTex;
  if (cloudUniforms) {
    cloudUniforms.uCeilingY.value = cloudCeilingY;
  }
  if (cloudPlane) {
    cloudPlane.position.y = cloudCeilingY;
  }
  if (cloudVolPlane) {
    cloudVolPlane.position.y = cloudCeilingY;
  }
  renderHeightDebugCanvas();
}

// ============================================================================
// FLYING CAT (OBJECT-SPACE SDF RAYMARCH) & FINISH RING
// ============================================================================
function createFlyingCatMesh(bundledCatGlsl) {
  catUniforms = {
    uLocalCamPos: { value: new THREE.Vector3() },
    uModelRot: { value: new THREE.Matrix3() },
    uCatMVP: { value: new THREE.Matrix4() },
    uWorldCamPos: { value: new THREE.Vector3() },
    uWorldSunDir: { value: sunDir.clone() },
    uWorldOrigin: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uTailLag: { value: 0 },
    uFrame: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.BackSide,
    depthTest: true,
    depthWrite: true,
    uniforms: catUniforms,
    vertexShader: `
      out vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uLocalCamPos;
      uniform mat3 uModelRot;
      uniform mat4 uCatMVP;
      uniform vec3 uWorldCamPos;
      uniform vec3 uWorldSunDir;
      uniform vec3 uWorldOrigin;
      uniform float uTime;
      uniform float uTailLag;
      uniform int uFrame;
      in vec3 vLocalPos;
      out vec4 outColor;
      ${bundledCatGlsl}
      void main() {
        vec3 localRd = normalize(vLocalPos - uLocalCamPos);
        CatHit res = evalFlyingCat(
          uLocalCamPos,
          localRd,
          uModelRot,
          uWorldCamPos,
          uWorldSunDir,
          uWorldOrigin,
          uTime,
          uTailLag,
          gl_FragCoord.xy,
          uFrame
        );
        if (!res.hit) discard;
        vec4 clipPos = uCatMVP * vec4(res.localPos, 1.0);
        gl_FragDepth = clamp((clipPos.z / clipPos.w) * 0.5 + 0.5, 0.0, 1.0);
        outColor = vec4(res.color, 1.0);
      }
    `,
  });

  const boxGeom = new THREE.BoxGeometry(2.5, 2.1, 7.9);
  boxGeom.translate(0, 0.12, 0.52);

  const mesh = new THREE.Mesh(boxGeom, mat);
  mesh.scale.setScalar(CONFIG.CAT_SCALE);
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  return mesh;
}

// ============================================================================
// HOLOGRAPHIC CHECKPOINT RINGS & LIGHT PARTICLE BURSTS
// ============================================================================
let checkpointRings = []; // Array of runtime ring objects along the valley route
let ringsRoot = new THREE.Group();
scene.add(ringsRoot);
let finishCenter = new THREE.Vector3();

let nextRingIndex = 0;
let ringsPassed = 0;

// Soft radial glow sprite texture for pass-through light particles
function createParticleSpriteTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.28, "rgba(255, 250, 230, 0.85)");
  grad.addColorStop(0.65, "rgba(255, 240, 200, 0.25)");
  grad.addColorStop(1, "rgba(255, 240, 200, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const particleSpriteTex = createParticleSpriteTexture();
const activeParticleBursts = [];

// Matches cosinePalette in shaders/src/ring.glsl for matching 3D rim tint & particle sparks
function holoRingColor(hueT, isFinish) {
  if (isFinish) return new THREE.Color(1.0, 0.86, 0.42);
  const t = hueT * Math.PI * 2;
  const r = clamp(0.55 + 0.42 * Math.cos(t + 0.0), 0, 1);
  const g = clamp(0.56 + 0.40 * Math.cos(t + 2.073), 0, 1);
  const b = clamp(0.62 + 0.36 * Math.cos(t + 4.210), 0, 1);
  return new THREE.Color(r, g, b);
}

function spawnRingBurst(ring) {
  const count = 46;
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);

  const baseCol = holoRingColor(ring.hueT, ring.isFinish);
  const sparkWhite = new THREE.Color(1.0, 0.97, 0.88);
  const rx = -ring.forwardZ;
  const rz = ring.forwardX;

  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
    const rad = ring.radius * (0.86 + Math.random() * 0.18);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    const ox = rx * ca * rad;
    const oy = sa * rad;
    const oz = rz * ca * rad;

    const p3 = i * 3;
    positions[p3] = ring.x + ox;
    positions[p3 + 1] = ring.y + oy;
    positions[p3 + 2] = ring.z + oz;

    const speedOut = 32 + Math.random() * 48;
    const speedFwd = 18 + Math.random() * 26;
    velocities[p3] = rx * ca * speedOut + ring.forwardX * speedFwd;
    velocities[p3 + 1] = sa * speedOut + (Math.random() - 0.35) * 14;
    velocities[p3 + 2] = rz * ca * speedOut + ring.forwardZ * speedFwd;

    const c = baseCol.clone().lerp(sparkWhite, 0.35 + Math.random() * 0.55);
    colors[p3] = c.r;
    colors[p3 + 1] = c.g;
    colors[p3 + 2] = c.b;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 8.5,
    map: particleSpriteTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });

  const points = new THREE.Points(geom, mat);
  points.renderOrder = 4;
  scene.add(points);

  activeParticleBursts.push({
    points,
    geom,
    mat,
    velocities,
    age: 0,
    duration: 0.9,
  });
}

function clearParticleBursts() {
  for (const b of activeParticleBursts) {
    scene.remove(b.points);
    b.geom.dispose();
    b.mat.dispose();
  }
  activeParticleBursts.length = 0;
}

function updateParticleBursts(dt) {
  for (let i = activeParticleBursts.length - 1; i >= 0; i--) {
    const b = activeParticleBursts[i];
    b.age += dt;
    if (b.age >= b.duration) {
      scene.remove(b.points);
      b.geom.dispose();
      b.mat.dispose();
      activeParticleBursts.splice(i, 1);
      continue;
    }
    const drag = Math.exp(-2.6 * dt);
    const posAttr = b.geom.attributes.position;
    const arr = posAttr.array;
    const vel = b.velocities;
    for (let k = 0; k < arr.length; k++) {
      arr[k] += vel[k] * dt;
      vel[k] *= drag;
    }
    posAttr.needsUpdate = true;
    const t = b.age / b.duration;
    b.mat.opacity = (1 - t) * (1 - t) * 0.95;
    b.mat.size = 8.5 * (1 + t * 0.55);
  }
}

function createHologramRingMaterial(ringData) {
  const uniforms = {
    uCamPos: { value: new THREE.Vector3() },
    uHueT: { value: ringData.hueT },
    uIsFinish: { value: ringData.isFinish ? 1.0 : 0.0 },
    uEmphasis: { value: 0.2 },
    uMissed: { value: 0.0 },
    uPassFlash: { value: 0.0 },
    uFadeOut: { value: 1.0 },
    uTime: { value: 0 },
    uFrame: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: `
      out vec2 vUv;
      out vec3 vWorldPos;
      out vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uCamPos;
      uniform float uHueT;
      uniform float uIsFinish;
      uniform float uEmphasis;
      uniform float uMissed;
      uniform float uPassFlash;
      uniform float uFadeOut;
      uniform float uTime;
      uniform int uFrame;
      in vec2 vUv;
      in vec3 vWorldPos;
      in vec3 vWorldNormal;
      out vec4 outColor;
      ${ringShaderSrcCached}
      void main() {
        vec3 viewDir = normalize(uCamPos - vWorldPos);
        vec4 col = evalCheckpointRing(
          vUv,
          vWorldNormal,
          viewDir,
          uHueT,
          uIsFinish,
          uEmphasis,
          uMissed,
          uPassFlash,
          uFadeOut,
          uTime,
          gl_FragCoord.xy,
          uFrame
        );
        if (col.a < 0.004) discard;
        outColor = col;
      }
    `,
  });

  return { mat, uniforms };
}

function disposeCheckpointRings() {
  for (const r of checkpointRings) {
    r.discMesh.geometry.dispose();
    r.discMat.dispose();
    r.rimMesh.geometry.dispose();
    r.rimMat.dispose();
    ringsRoot.remove(r.group);
  }
  checkpointRings = [];
}

function mountCheckpointRings(ringDefs) {
  disposeCheckpointRings();
  clearParticleBursts();

  if (!ringDefs || ringDefs.length === 0) return;

  for (let i = 0; i < ringDefs.length; i++) {
    const d = ringDefs[i];
    const group = new THREE.Group();
    group.position.set(d.x, d.y, d.z);
    group.rotation.y = d.yawRad;

    // Holographic disc + glowing shader rim (r = 0.90 on plane matches radius)
    const discSize = d.radius * 2.24;
    const { mat: discMat, uniforms } = createHologramRingMaterial(d);
    const discMesh = new THREE.Mesh(new THREE.PlaneGeometry(discSize, discSize, 1, 1), discMat);
    discMesh.renderOrder = 3;
    group.add(discMesh);

    // Subtle 3D holographic rim halo so the ring stays legible even at grazing side angles
    const rimColor = holoRingColor(d.hueT, d.isFinish);
    const rimMat = new THREE.MeshBasicMaterial({
      color: rimColor.clone(),
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const rimMesh = new THREE.Mesh(
      new THREE.TorusGeometry(d.radius, d.isFinish ? 1.55 : 1.15, 10, 48),
      rimMat
    );
    rimMesh.renderOrder = 3;
    group.add(rimMesh);

    ringsRoot.add(group);

    checkpointRings.push({
      ...d,
      group,
      discMesh,
      discMat,
      uniforms,
      rimMesh,
      rimMat,
      baseColor: rimColor,
      missedColor: new THREE.Color(0x6d7580),
      status: "upcoming", // "upcoming" | "passed" | "missed"
      emphasisCur: i === 0 ? 1.0 : i === 1 ? 0.45 : 0.18,
      missedCur: 0.0,
      passFlash: 0.0,
      fadeOut: 1.0,
      passAge: 0.0,
    });
  }

  const last = checkpointRings[checkpointRings.length - 1];
  finishCenter.set(last.x, last.y, last.z);
  updateHudRings();
}

function resetCheckpointRings() {
  clearParticleBursts();
  nextRingIndex = 0;
  ringsPassed = 0;
  for (let i = 0; i < checkpointRings.length; i++) {
    const r = checkpointRings[i];
    r.status = "upcoming";
    r.emphasisCur = i === 0 ? 1.0 : i === 1 ? 0.44 : 0.18;
    r.missedCur = 0.0;
    r.passFlash = 0.0;
    r.fadeOut = 1.0;
    r.passAge = 0.0;
    r.group.visible = true;
    r.group.scale.setScalar(1.0);
  }
  updateHudRings();
}

function updateHudRings() {
  hudRings.textContent = `${ringsPassed} / ${checkpointRings.length || CONFIG.CHECKPOINT_COUNT}`;
}

function updateCheckpointRingVisuals(dt) {
  const lerpAlpha = 1 - Math.exp(-7.5 * dt);
  for (let i = 0; i < checkpointRings.length; i++) {
    const r = checkpointRings[i];

    let targetEmph = 0.16;
    if (r.status === "upcoming") {
      if (i === nextRingIndex) targetEmph = 1.0;
      else if (i === nextRingIndex + 1) targetEmph = 0.44;
      else targetEmph = 0.17;
    } else if (r.status === "missed") {
      targetEmph = 0.25;
    } else {
      targetEmph = 1.0;
    }

    r.emphasisCur += (targetEmph - r.emphasisCur) * lerpAlpha;
    const targetMissed = r.status === "missed" ? 1.0 : 0.0;
    r.missedCur += (targetMissed - r.missedCur) * lerpAlpha;

    if (r.status === "passed") {
      r.passAge += dt;
      r.passFlash = Math.max(0, 1.0 - r.passAge / 0.24);
      r.fadeOut = clamp(1.0 - Math.max(0, r.passAge - 0.10) / 0.42, 0, 1);
      r.group.scale.setScalar(1.0 + r.passAge * 0.72);
      if (r.fadeOut <= 0.005) {
        r.group.visible = false;
      }
    }

    if (r.group.visible) {
      r.uniforms.uCamPos.value.copy(camera.position);
      r.uniforms.uEmphasis.value = r.emphasisCur;
      r.uniforms.uMissed.value = r.missedCur;
      r.uniforms.uPassFlash.value = r.passFlash;
      r.uniforms.uFadeOut.value = r.fadeOut;
      r.uniforms.uTime.value = totalTime;
      r.uniforms.uFrame.value = frameCount;

      r.rimMat.color.copy(r.baseColor).lerp(r.missedColor, r.missedCur);
      if (r.passFlash > 0.01) {
        r.rimMat.color.lerp(new THREE.Color(1, 0.98, 0.9), r.passFlash * 0.75);
      }
      // Subtle additive rim keeps near rings richly coloured instead of clipping solid white
      const rimAlpha = (0.05 + 0.24 * r.emphasisCur) * (1 - r.missedCur * 0.65) * r.fadeOut;
      r.rimMat.opacity = clamp(rimAlpha + r.passFlash * 0.45, 0, 0.72);
    }
  }
}

function checkCheckpointProgress() {
  if (checkpointRings.length === 0 || nextRingIndex >= checkpointRings.length) return;

  // Check active ring and up to 2 rings ahead so skipping a missed ring still counts the next ring cleanly
  const maxCheck = Math.min(nextRingIndex + 2, checkpointRings.length - 1);
  for (let k = nextRingIndex; k <= maxCheck; k++) {
    const r = checkpointRings[k];
    if (r.status !== "upcoming") continue;

    const dPrev = (prevCraftPos.x - r.x) * r.forwardX + (prevCraftPos.z - r.z) * r.forwardZ;
    const dCurr = (craftPos.x - r.x) * r.forwardX + (craftPos.z - r.z) * r.forwardZ;

    const crossedPlane = dPrev <= 6 && dCurr >= -6;
    const nearPlane = Math.abs(dCurr) <= 10;

    if (crossedPlane || nearPlane) {
      // Closest point on flight segment to the ring plane
      const denom = dCurr - dPrev;
      const t = Math.abs(denom) > 1e-4 ? clamp(-dPrev / denom, 0, 1) : 1.0;
      const cx = prevCraftPos.x + (craftPos.x - prevCraftPos.x) * t;
      const cy = prevCraftPos.y + (craftPos.y - prevCraftPos.y) * t;
      const cz = prevCraftPos.z + (craftPos.z - prevCraftPos.z) * t;

      const rx = -r.forwardZ;
      const rz = r.forwardX;
      const lat = (cx - r.x) * rx + (cz - r.z) * rz;
      const dy = cy - r.y;
      const radialDist = Math.hypot(lat, dy);

      // Generous disc hit radius (1.12x) so flying near the glowing rim feels rewarding
      if (radialDist <= r.radius * 1.12) {
        for (let j = nextRingIndex; j < k; j++) {
          if (checkpointRings[j].status === "upcoming") {
            checkpointRings[j].status = "missed";
          }
        }
        r.status = "passed";
        r.passFlash = 1.0;
        r.passAge = 0;
        ringsPassed += 1;
        nextRingIndex = k + 1;
        spawnRingBurst(r);
        updateHudRings();

        if (r.isFinish) {
          gameState = "finished";
          showStatus("finished");
        }
        return;
      }
    }
  }

  // Check if the player flew past the active next ring without passing through its disc
  const active = checkpointRings[nextRingIndex];
  if (active && active.status === "upcoming") {
    const dCurr = (craftPos.x - active.x) * active.forwardX + (craftPos.z - active.z) * active.forwardZ;
    if (dCurr > active.radius * 1.45) {
      active.status = "missed";
      nextRingIndex += 1;
      if (active.isFinish) {
        const rx = -active.forwardZ;
        const rz = active.forwardX;
        const lat = Math.abs((craftPos.x - active.x) * rx + (craftPos.z - active.z) * rz);
        if (lat <= active.radius * 5.5) {
          gameState = "finished";
          showStatus("finished");
        }
      }
    }
  }
}

// ============================================================================
// GAME STATE & SCREEN MANAGEMENT
// ============================================================================
const keys = new Set();
// "loading" | "title" | "valley_preview" | "playing" | "crashed" | "finished"
let gameState = "loading";
let isDemoReady = false;
let isProcessingZip = false;
let aboutOpen = false;
let valleyPreviewTimer = null;

let elapsedRunTime = 0;
let totalTime = 0;
let frameCount = 0;

let aircraft = null;
let skyDome = null;
let cloudPlane = null;

const craftPos = new THREE.Vector3();
const prevCraftPos = new THREE.Vector3();
const camPos = new THREE.Vector3();
const camLookTarget = new THREE.Vector3();
let yaw = 0;
let pitch = 0;
let yawVel = 0;
let pitchVel = 0;
let bankAngle = 0;
let tailLag = 0;
let sideInspectMode = new URLSearchParams(window.location.search).get("cam") === "side";

const invCatMatrix = new THREE.Matrix4();
const catRotMatrix = new THREE.Matrix4();
const catModelView = new THREE.Matrix4();

let showHeightDebug = false;
let showMapDebug = false;
let clickedMapUv = null;

function formatTimer(seconds) {
  const totalSec = Math.max(0, Math.floor(seconds));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function showTitleScreen(highlightDrop = false) {
  if (valleyPreviewTimer) {
    clearTimeout(valleyPreviewTimer);
    valleyPreviewTimer = null;
  }
  gameState = "title";
  titleScreen.classList.remove("hidden");
  valleyFoundScreen.classList.remove("visible");
  statusOverlay.classList.remove("visible");
  hudTimer.classList.remove("visible");
  topChrome.classList.remove("dimmed");
  sideInspectMode = false;

  if (highlightDrop) {
    dropZone.classList.add("highlight-pulse");
    setTimeout(() => dropZone.classList.remove("highlight-pulse"), 1800);
  }
}

function showStatus(mode, reasonText = "") {
  statusOverlay.classList.add("visible");
  hudTimer.classList.remove("visible");
  topChrome.classList.remove("dimmed");
  statusTitle.classList.remove("crashed", "finished");

  const totalRings = checkpointRings.length || CONFIG.CHECKPOINT_COUNT;

  if (mode === "finished") {
    const { best, isNewBest } = saveBestResult(currentTerrainKey, ringsPassed, totalRings, elapsedRunTime);
    statusKicker.textContent = isNewBest ? "NEW BEST · VALLEY COMPLETE" : "VALLEY COMPLETE";
    statusTitle.textContent = `${ringsPassed} / ${totalRings} rings · ${formatTimer(elapsedRunTime)}`;
    statusTitle.classList.add("finished");
    statusStats.innerHTML =
      `<span>Best ${best.rings} / ${best.total} rings · ${formatTimer(best.time)}</span>`;
    statusRetryBtn.textContent = "R to fly again";
    statusCustomBtn.style.display = "inline-flex";
  } else {
    statusKicker.textContent = reasonText || "TERRAIN IMPACT";
    statusTitle.textContent = "CRASHED";
    statusTitle.classList.add("crashed");
    statusStats.innerHTML =
      `<span>${ringsPassed} / ${totalRings} rings</span>` +
      `<span>Survived ${formatTimer(elapsedRunTime)}</span>`;
    statusRetryBtn.textContent = "R to retry";
    statusCustomBtn.style.display = "inline-flex";
  }
}

function hideStatus() {
  statusOverlay.classList.remove("visible");
}

function startFlight() {
  if (isNoKeyboardDevice || !heightData || isProcessingZip) return;
  if (valleyPreviewTimer) {
    clearTimeout(valleyPreviewTimer);
    valleyPreviewTimer = null;
  }
  titleScreen.classList.add("hidden");
  valleyFoundScreen.classList.remove("visible");
  aboutModal.classList.remove("visible");
  aboutOpen = false;
  resetRun();
}

function resetRun() {
  if (isNoKeyboardDevice || !heightData) return;
  resetCheckpointRings();

  const urlParams = new URLSearchParams(window.location.search);
  const approachFinish = urlParams.get("approach") === "finish";
  const approachRingParam = urlParams.get("ring");
  const lastRing = checkpointRings.length > 0 ? checkpointRings[checkpointRings.length - 1] : null;
  if (approachRingParam !== null && checkpointRings.length > 0) {
    const rIdx = clamp(parseInt(approachRingParam, 10) - 1, 0, checkpointRings.length - 1);
    const targetRing = checkpointRings[rIdx];
    nextRingIndex = rIdx;
    ringsPassed = rIdx;
    for (let i = 0; i < rIdx; i++) {
      checkpointRings[i].status = "passed";
      checkpointRings[i].group.visible = false;
    }
    updateHudRings();
    yaw = Math.atan2(-targetRing.forwardX, -targetRing.forwardZ);
    const spawnX = targetRing.x - targetRing.forwardX * 195;
    const spawnZ = targetRing.z - targetRing.forwardZ * 195;
    craftPos.set(
      spawnX,
      Math.max(targetRing.y, sampleHeightWorld(spawnX, spawnZ) + 28),
      spawnZ
    );
  } else if (approachFinish && lastRing) {
    // Position cat cleanly in front of the final checkpoint ring for end-to-end finish verification
    nextRingIndex = checkpointRings.length - 1;
    ringsPassed = Math.max(0, checkpointRings.length - 1);
    for (let i = 0; i < checkpointRings.length - 1; i++) {
      checkpointRings[i].status = "passed";
      checkpointRings[i].group.visible = false;
    }
    updateHudRings();

    yaw = Math.atan2(-lastRing.forwardX, -lastRing.forwardZ);
    const spawnX = lastRing.x - lastRing.forwardX * 155;
    const spawnZ = lastRing.z - lastRing.forwardZ * 155;
    craftPos.set(
      spawnX,
      Math.max(lastRing.y, sampleHeightWorld(spawnX, spawnZ) + 28),
      spawnZ
    );
  } else {
    const startWorld = uvToWorld(CONFIG.START_POS.u, CONFIG.START_POS.v);
    const groundY = sampleHeightWorld(startWorld.x, startWorld.z);
    const startY = Math.min(
      groundY + CONFIG.START_POS.altitudeOffset,
      cloudCeilingY - 25
    );
    craftPos.set(startWorld.x, startY, startWorld.z);
    yaw = CONFIG.START_POS.headingRad || 0;
  }
  prevCraftPos.copy(craftPos);

  pitch = 0;
  yawVel = 0;
  pitchVel = 0;
  bankAngle = 0;
  tailLag = 0;
  elapsedRunTime = 0;
  gameState = "playing";

  hudClock.textContent = formatTimer(0);
  updateHudRings();
  hudTimer.classList.add("visible");
  topChrome.classList.add("dimmed");
  hideStatus();

  if (aircraft) {
    aircraft.position.copy(craftPos);
    aircraft.rotation.order = "YXZ";
    aircraft.rotation.set(pitch, yaw, bankAngle);
  }

  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  camPos.set(
    craftPos.x - fx * CONFIG.CAMERA_DISTANCE,
    craftPos.y + CONFIG.CAMERA_HEIGHT,
    craftPos.z - fz * CONFIG.CAMERA_DISTANCE
  );
  const camGround = sampleMaxTerrainFootprint(camPos.x, camPos.z, 4.5);
  camPos.y = Math.max(camPos.y, camGround + CONFIG.CAMERA_TERRAIN_MARGIN);
  camLookTarget.set(
    craftPos.x + fx * CONFIG.CAMERA_LOOK_AHEAD,
    craftPos.y,
    craftPos.z + fz * CONFIG.CAMERA_LOOK_AHEAD
  );
  camera.position.copy(camPos);
  camera.lookAt(camLookTarget);
}

/**
 * Wide alpine canyon vista shown live behind Title / Valley Found / About screens:
 * frames open sky, clouds, sunlit & shadowed canyon depth layers, and the gliding cat.
 */
function updateOrbitBackdrop(t) {
  if (!heightData || !aircraft) return;
  const startW = uvToWorld(CONFIG.START_POS.u, CONFIG.START_POS.v);
  const finW = uvToWorld(CONFIG.FINISH_POS.u, CONFIG.FINISH_POS.v);

  // Direction down the main valley from start toward finish
  let dx = finW.x - startW.x;
  let dz = finW.z - startW.z;
  const len = Math.hypot(dx, dz) || 1;
  dx /= len;
  dz /= len;
  const rx = -dz;
  const rz = dx;

  // Position cat cleanly above the wide canyon opening looking straight down the sunlit/shadowed gorge
  // (placed ahead of Ring #1 so no foreground ring slices across the bottom corner)
  const along = 0.04 + 0.03 * Math.sin(t * 0.12);
  const sway = Math.sin(t * 0.22) * 24;
  const cx = startW.x + dx * (len * along) + rx * sway;
  const cz = startW.z + dz * (len * along) + rz * sway;
  const groundBelowCat = sampleMaxTerrainFootprint(cx, cz, 24);
  const cy = clamp(
    Math.max(groundBelowCat + 104, maxTerrainHeight * 0.46),
    groundBelowCat + 86,
    cloudCeilingY - 62
  );

  // Cat faces slightly angled down the valley axis with graceful soaring bank
  const catYaw = Math.atan2(-dx, -dz) + Math.cos(t * 0.22) * 0.12;

  craftPos.set(cx, cy, cz);
  yaw = catYaw;
  pitch = 0.02 + Math.sin(t * 0.35) * 0.03;
  bankAngle = -Math.cos(t * 0.22) * 0.18;
  tailLag = -Math.cos(t * 0.22) * 0.22;

  aircraft.position.copy(craftPos);
  aircraft.rotation.order = "YXZ";
  aircraft.rotation.set(pitch, yaw, bankAngle);

  // Wide elevated vista camera looking slightly above horizon so sky, clouds & layered ridges fill upper frame
  const fx = -Math.sin(catYaw);
  const fz = -Math.cos(catYaw);
  const crx = Math.cos(catYaw);
  const crz = -Math.sin(catYaw);
  const sideBias = -7.5 + Math.sin(t * 0.14) * 5.0;
  const backDist = 23.5;

  camPos.set(
    cx - fx * backDist + crx * sideBias,
    cy + 3.2 + Math.sin(t * 0.2) * 1.4,
    cz - fz * backDist + crz * sideBias
  );
  const camGround = sampleMaxTerrainFootprint(camPos.x, camPos.z, 8);
  camPos.y = clamp(Math.max(camPos.y, camGround + 22), camGround + 18, cloudCeilingY - 14);

  // Look far down the canyon slightly upward (+14 u) to open up the sky & clouds above the mountain walls
  camLookTarget.set(cx + fx * 190, cy + 12.0, cz + fz * 190);
  camera.position.copy(camPos);
  camera.lookAt(camLookTarget);
}

function distPointToSegment(p, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const apz = p.z - a.z;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  const t = abLenSq > 1e-8 ? clamp((apx * abx + apy * aby + apz * abz) / abLenSq, 0, 1) : 0;
  const cx = a.x + abx * t - p.x;
  const cy = a.y + aby * t - p.y;
  const cz = a.z + abz * t - p.z;
  return Math.hypot(cx, cy, cz);
}

// ============================================================================
// CUSTOM TERRABANANA ZIP FLOW (100% CLIENT-SIDE WEB WORKER)
// ============================================================================
let terrainWorker = null;

function ensureTerrainWorker() {
  if (!terrainWorker) {
    terrainWorker = new Worker("./workers/terrain-worker.js", { type: "module" });
  }
  return terrainWorker;
}

function renderValleyFoundPreview(name, route, backdropImg) {
  valleyFoundName.textContent = name;
  const ctx = valleyFoundCanvas.getContext("2d");
  const w = valleyFoundCanvas.width;
  const h = valleyFoundCanvas.height;

  ctx.clearRect(0, 0, w, h);
  if (backdropImg) {
    ctx.drawImage(backdropImg, 0, 0, w, h);
    ctx.fillStyle = "rgba(8, 12, 18, 0.24)";
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.drawImage(debugHeightCanvas, 0, 0, w, h);
  }

  // Draw discovered low valley route polyline
  if (route.waypoints && route.waypoints.length > 1) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < route.waypoints.length; i++) {
      const x = route.waypoints[i].u * w;
      const y = route.waypoints[i].v * h;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "rgba(240, 201, 122, 0.38)";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();

    ctx.strokeStyle = "#fff1c2";
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.restore();
  }

  // Draw checkpoint ring dots along the route
  if (route.rings && route.rings.length > 0) {
    for (let i = 0; i < route.rings.length - 1; i++) {
      const r = route.rings[i];
      ctx.beginPath();
      ctx.arc(r.u * w, r.v * h, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = "#fff1c2";
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "rgba(10, 14, 20, 0.75)";
      ctx.stroke();
    }
  }

  // Start marker
  const sx = route.startPos.u * w;
  const sy = route.startPos.v * h;
  ctx.beginPath();
  ctx.arc(sx, sy, 7, 0, Math.PI * 2);
  ctx.fillStyle = "#34d399";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#06281c";
  ctx.stroke();

  // Finish marker
  const fx = route.finishPos.u * w;
  const fy = route.finishPos.v * h;
  ctx.beginPath();
  ctx.arc(fx, fy, 8, 0, Math.PI * 2);
  ctx.strokeStyle = "#ffd15c";
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.font = "600 11px ui-monospace, monospace";
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = sx > w * 0.75 ? "right" : "left";
  ctx.fillText("START", sx > w * 0.75 ? sx - 12 : sx + 12, sy + 4);
  ctx.fillStyle = "#ffe59e";
  ctx.textAlign = fx > w * 0.75 ? "right" : "left";
  ctx.fillText("FINISH", fx > w * 0.75 ? fx - 12 : fx + 12, fy + 4);
  ctx.textAlign = "left";

  const maxPct = Math.round(route.maxElev * 100);
  const ceilPct = Math.round(route.cloudCeilingRatio * 100);
  const nRings = route.rings ? route.rings.length : CONFIG.CHECKPOINT_COUNT;
  valleyFoundMeta.textContent = `${nRings} rings · Valley peak ${maxPct}% · Ceiling ${ceilPct}%`;

  // Animate 2-second countdown line then launch flight
  valleyCountdownFill.style.transition = "none";
  valleyCountdownFill.style.width = "0%";
  titleScreen.classList.add("hidden");
  statusOverlay.classList.remove("visible");
  valleyFoundScreen.classList.add("visible");
  gameState = "valley_preview";

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      valleyCountdownFill.style.transition = "width 2000ms linear";
      valleyCountdownFill.style.width = "100%";
    });
  });

  if (valleyPreviewTimer) clearTimeout(valleyPreviewTimer);
  valleyPreviewTimer = setTimeout(() => {
    valleyPreviewTimer = null;
    if (gameState === "valley_preview") {
      if (isNoKeyboardDevice) {
        showTitleScreen(false);
      } else {
        startFlight();
      }
    }
  }, 2000);
}

async function handleZipFile(file) {
  if (!file || isProcessingZip) return;
  showDropError("");

  if (!file.name.toLowerCase().endsWith(".zip") && file.type && !file.type.includes("zip")) {
    showDropError("Please drop a TerraBanana Map bundle (.zip) file.");
    return;
  }

  isProcessingZip = true;
  setProgress(0.06, `Reading ${file.name}…`);

  try {
    const buffer = await file.arrayBuffer();
    const worker = ensureTerrainWorker();

    const result = await new Promise((resolve, reject) => {
      worker.onmessage = (ev) => {
        const d = ev.data;
        if (d.type === "progress") {
          setProgress(d.value * 0.9, d.label);
        } else if (d.type === "error") {
          reject(new Error(d.message));
        } else if (d.type === "done") {
          resolve(d);
        }
      };
      worker.onerror = () => {
        reject(new Error("Something went wrong reading that bundle in your browser."));
      };
      worker.postMessage(
        {
          type: "processZip",
          buffer,
          fileName: file.name,
          worldSize: CONFIG.WORLD_SIZE,
          ringCount: CONFIG.CHECKPOINT_COUNT,
          sunDir: CONFIG.SUN_DIRECTION,
        },
        [buffer]
      );
    });

    setProgress(0.94, "Building 3D mountain…");

    // Revoke any previous custom blob URLs
    for (const u of activeObjectUrls) URL.revokeObjectURL(u);
    activeObjectUrls = [];

    const colorBlob = new Blob([result.colorBytes], { type: result.colorMime });
    const colorUrl = URL.createObjectURL(colorBlob);
    activeObjectUrls.push(colorUrl);

    let normalUrl = null;
    if (result.normalBytes) {
      const normalBlob = new Blob([result.normalBytes], { type: result.normalMime });
      normalUrl = URL.createObjectURL(normalBlob);
      activeObjectUrls.push(normalUrl);
    }

    const texLoader = new THREE.TextureLoader();
    const [colorTex, normalTex, masksTex, backdropImg] = await Promise.all([
      loadTextureOptional(texLoader, colorUrl, true),
      normalUrl ? loadTextureOptional(texLoader, normalUrl, false) : Promise.resolve(null),
      packCustomMasksTexture(result.maskBlobs),
      loadImageOptional(colorUrl),
    ]);
    const shadowTex = buildShadowDataTexture(result.shadowBytes, result.shadowSize);

    // Apply custom terrain data & discovered route
    heightData = result.heightData;
    gridSize = result.gridSize;
    heightByteLength = heightData.byteLength;
    CONFIG.HEIGHT_BYTE_ORDER = result.byteOrder;
    CONFIG.TERRAIN_WORLD_METRES = result.worldM;
    CONFIG.TERRAIN_HEIGHT_METRES = result.reliefM;
    CONFIG.HEIGHT_SCALE = result.heightScale;
    CONFIG.CLOUD_CEILING_RATIO = result.route.cloudCeilingRatio;
    CONFIG.START_POS = result.route.startPos;
    CONFIG.FINISH_POS = result.route.finishPos;

    currentTerrainName = result.name;
    currentTerrainKey = `custom::${result.name}::${result.origGridSize}::${Math.round(result.worldM)}x${Math.round(result.reliefM)}`;
    currentTerrainLabel = `${file.name} (height.r16)`;
    activeRouteWaypoints = result.route.waypoints;
    mapBackdropImage = backdropImg;

    recomputeHeightStats();
    mountTerrain(colorTex, normalTex, masksTex, shadowTex);
    mountCheckpointRings(result.route.rings);
    hideProgress();
    isProcessingZip = false;

    renderValleyFoundPreview(result.name, result.route, backdropImg);
  } catch (err) {
    hideProgress();
    isProcessingZip = false;
    showDropError(err.message || "Could not load that TerraBanana bundle.");
  }
}

// ============================================================================
// HIDDEN DEBUG VIEWS: H (RAW HEIGHTFIELD) & M (TOP-DOWN MAP)
// ============================================================================
function renderHeightDebugCanvas() {
  if (!heightData || gridSize === 0) return;
  const viewSize = Math.min(gridSize, 512);
  debugHeightCanvas.width = viewSize;
  debugHeightCanvas.height = viewSize;
  const ctx = debugHeightCanvas.getContext("2d");
  const img = ctx.createImageData(viewSize, viewSize);
  const out = img.data;
  const ceilU16 = Math.round(maxU16 * CONFIG.CLOUD_CEILING_RATIO);

  for (let y = 0; y < viewSize; y++) {
    const sy = Math.floor((y / viewSize) * gridSize);
    const rowOff = sy * gridSize;
    for (let x = 0; x < viewSize; x++) {
      const sx = Math.floor((x / viewSize) * gridSize);
      const gray = heightData[rowOff + sx] >> 8;
      const o = (y * viewSize + x) * 4;
      out[o] = gray;
      out[o + 1] = gray;
      out[o + 2] = gray;
      out[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  debugHeightMeta.textContent =
    `File: ${currentTerrainLabel} (${heightByteLength.toLocaleString()} B)\n` +
    `Grid: ${gridSize}×${gridSize} | Endian: ${CONFIG.HEIGHT_BYTE_ORDER}-endian uint16\n` +
    `Scale: ${CONFIG.TERRAIN_WORLD_METRES} m × ${CONFIG.TERRAIN_HEIGHT_METRES} m relief (max ${maxTerrainHeight.toFixed(1)} u)\n` +
    `Range: ${minU16}..${maxU16} | Cloud ceiling (${Math.round(CONFIG.CLOUD_CEILING_RATIO * 100)}%): ${cloudCeilingY.toFixed(1)} u (u16 ${ceilU16})`;
}

function renderMapDebugCanvas() {
  const ctx = debugMapCanvas.getContext("2d");
  const w = debugMapCanvas.width;
  const h = debugMapCanvas.height;

  ctx.clearRect(0, 0, w, h);

  if (mapBackdropImage) {
    ctx.drawImage(mapBackdropImage, 0, 0, w, h);
    ctx.fillStyle = "rgba(8, 12, 18, 0.22)";
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.drawImage(debugHeightCanvas, 0, 0, w, h);
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const p = (i / 4) * w;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, h);
    ctx.moveTo(0, p);
    ctx.lineTo(w, p);
    ctx.stroke();
  }

  if (activeRouteWaypoints && activeRouteWaypoints.length > 1) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < activeRouteWaypoints.length; i++) {
      const px = activeRouteWaypoints[i].u * w;
      const py = activeRouteWaypoints[i].v * h;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = "rgba(255, 224, 130, 0.72)";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();
  }

  if (checkpointRings.length > 0) {
    for (let i = 0; i < checkpointRings.length - 1; i++) {
      const r = checkpointRings[i];
      ctx.beginPath();
      ctx.arc(r.u * w, r.v * h, i === nextRingIndex ? 4.8 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle =
        r.status === "passed"
          ? "#34d399"
          : r.status === "missed"
          ? "#7c8591"
          : i === nextRingIndex
          ? "#ffd15c"
          : "rgba(255, 241, 194, 0.7)";
      ctx.fill();
    }
  }

  const sx = CONFIG.START_POS.u * w;
  const sy = CONFIG.START_POS.v * h;
  ctx.beginPath();
  ctx.arc(sx, sy, 7, 0, Math.PI * 2);
  ctx.fillStyle = "#34d399";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#06281c";
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 11px ui-monospace, monospace";
  ctx.textAlign = "left";
  ctx.fillText("START", Math.max(6, sx - 14), sy + 20);

  const fx = CONFIG.FINISH_POS.u * w;
  const fy = CONFIG.FINISH_POS.v * h;
  ctx.beginPath();
  ctx.arc(fx, fy, 8, 0, Math.PI * 2);
  ctx.strokeStyle = "#ffd15c";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "#ffe59e";
  if (fx > w * 0.72) {
    ctx.textAlign = "right";
    ctx.fillText("FINISH", fx - 12, fy + 4);
  } else {
    ctx.textAlign = "left";
    ctx.fillText("FINISH", fx + 12, fy + 4);
  }
  ctx.textAlign = "left";

  const craftUv = worldToUv(craftPos.x, craftPos.z);
  const cx = clamp(craftUv.u, 0, 1) * w;
  const cy = clamp(craftUv.v, 0, 1) * h;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-yaw);
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(6, 7);
  ctx.lineTo(0, 3);
  ctx.lineTo(-6, 7);
  ctx.closePath();
  ctx.fillStyle = "#38bdf8";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.restore();

  if (clickedMapUv) {
    const px = clickedMapUv.u * w;
    const py = clickedMapUv.v * h;
    ctx.strokeStyle = "#f472b6";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px - 7, py);
    ctx.lineTo(px + 7, py);
    ctx.moveTo(px, py - 7);
    ctx.lineTo(px, py + 7);
    ctx.stroke();
  }

  const groundHere = sampleHeightWorld(craftPos.x, craftPos.z);
  const agl = craftPos.y - groundHere;
  let info =
    `Craft UV: (${craftUv.u.toFixed(3)}, ${craftUv.v.toFixed(3)})\n` +
    `Alt: ${craftPos.y.toFixed(1)} u | AGL: ${agl.toFixed(1)} u | Ceil: ${cloudCeilingY.toFixed(1)} u`;
  if (clickedMapUv) {
    const cw = uvToWorld(clickedMapUv.u, clickedMapUv.v);
    const ch = sampleHeightWorld(cw.x, cw.z);
    info += `\nPicked: { u: ${clickedMapUv.u.toFixed(3)}, v: ${clickedMapUv.v.toFixed(3)} } (h=${ch.toFixed(1)} u)`;
  } else {
    info += `\nClick map to pick { u, v }`;
  }
  debugMapMeta.textContent = info;
}

debugMapCanvas.addEventListener("click", (e) => {
  const rect = debugMapCanvas.getBoundingClientRect();
  const u = clamp((e.clientX - rect.left) / rect.width, 0, 1);
  const v = clamp((e.clientY - rect.top) / rect.height, 0, 1);
  clickedMapUv = { u, v };
  const w = uvToWorld(u, v);
  const h = sampleHeightWorld(w.x, w.z);
  console.log(
    `[Valley Flight Map Pick] { u: ${u.toFixed(3)}, v: ${v.toFixed(3)} } | world (${w.x.toFixed(1)}, ${w.z.toFixed(1)}) | terrain h = ${h.toFixed(1)}`
  );
  renderMapDebugCanvas();
});

// ============================================================================
// UI EVENT WIRING (BUTTONS, DRAG & DROP, FULLSCREEN, KEYBOARD)
// ============================================================================
playDemoBtn.addEventListener("click", () => {
  if (isDemoReady) startFlight();
});

statusRetryBtn.addEventListener("click", () => {
  if (gameState === "crashed" || gameState === "finished") resetRun();
});

statusCustomBtn.addEventListener("click", () => {
  showTitleScreen(true);
});

aboutBtn.addEventListener("click", () => {
  aboutOpen = true;
  aboutModal.classList.add("visible");
});

aboutCloseBtn.addEventListener("click", () => {
  aboutOpen = false;
  aboutModal.classList.remove("visible");
});

aboutModal.addEventListener("click", (e) => {
  if (e.target === aboutModal) {
    aboutOpen = false;
    aboutModal.classList.remove("visible");
  }
});

fullscreenBtn.addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    // Fullscreen blocked by browser policy
  }
});

// Drop zone click & keyboard activation
dropZone.addEventListener("click", () => {
  if (!isProcessingZip) zipFileInput.click();
});

dropZone.addEventListener("keydown", (e) => {
  if ((e.code === "Enter" || e.code === "Space") && !isProcessingZip) {
    e.preventDefault();
    zipFileInput.click();
  }
});

zipFileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) handleZipFile(file);
  zipFileInput.value = "";
});

// Full-window drag-and-drop support
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth += 1;
  dragScrim.classList.add("visible");
  dropZone.classList.add("dragover");
});

window.addEventListener("dragover", (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
});

window.addEventListener("dragleave", (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dragScrim.classList.remove("visible");
    dropZone.classList.remove("dragover");
  }
});

window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dragScrim.classList.remove("visible");
  dropZone.classList.remove("dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) handleZipFile(file);
});

window.addEventListener("keydown", (e) => {
  const code = e.code;
  if (
    code === "ArrowUp" ||
    code === "ArrowDown" ||
    code === "ArrowLeft" ||
    code === "ArrowRight" ||
    code === "Space"
  ) {
    if (document.activeElement !== dropZone) {
      e.preventDefault();
    }
  }
  keys.add(code);
  if (e.repeat) return;

  if (code === "Escape") {
    if (aboutOpen) {
      aboutOpen = false;
      aboutModal.classList.remove("visible");
      return;
    }
    if (gameState === "playing" || gameState === "crashed" || gameState === "finished") {
      showTitleScreen(false);
      return;
    }
  }

  if (aboutOpen) return;

  if ((code === "Enter" || code === "Space") && gameState === "title" && isDemoReady && !isProcessingZip) {
    if (document.activeElement !== dropZone && document.activeElement !== aboutBtn) {
      startFlight();
      return;
    }
  }

  if ((code === "Enter" || code === "Space") && gameState === "valley_preview") {
    startFlight();
    return;
  }

  if (code === "KeyR" && (gameState === "playing" || gameState === "crashed" || gameState === "finished")) {
    resetRun();
  } else if (code === "KeyH" && heightData) {
    showHeightDebug = !showHeightDebug;
    if (showHeightDebug) showMapDebug = false;
    debugHeightPanel.classList.toggle("visible", showHeightDebug);
    debugMapPanel.classList.toggle("visible", showMapDebug);
  } else if (code === "KeyM" && heightData) {
    showMapDebug = !showMapDebug;
    if (showMapDebug) showHeightDebug = false;
    debugMapPanel.classList.toggle("visible", showMapDebug);
    debugHeightPanel.classList.toggle("visible", showHeightDebug);
    if (showMapDebug) renderMapDebugCanvas();
  } else if (code === "KeyC" && gameState === "playing") {
    sideInspectMode = !sideInspectMode;
  }
});

window.addEventListener("keyup", (e) => {
  keys.delete(e.code);
});

window.addEventListener("blur", () => {
  keys.clear();
});

window.addEventListener("resize", () => {
  if (isCaptureMode) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(getEffectiveDpr());
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ============================================================================
// MAIN LOOP
// ============================================================================
let lastTs = performance.now();

function stepAndRender(dt, inputOverride = null) {
  frameCount += 1;

  if (gameState === "title" || gameState === "valley_preview") {
    totalTime += dt;
    updateOrbitBackdrop(totalTime);
  } else if (gameState === "playing") {
    totalTime += dt;
    elapsedRunTime += dt;
    hudClock.textContent = formatTimer(elapsedRunTime);

    const left = inputOverride ? (inputOverride.left ? 1 : 0) : (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    const right = inputOverride ? (inputOverride.right ? 1 : 0) : (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0);
    const up = inputOverride ? (inputOverride.up ? 1 : 0) : (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0);
    const down = inputOverride ? (inputOverride.down ? 1 : 0) : (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);

    const turnInput = left - right;
    const rawPitchInput = up - down;
    const pitchInput = CONFIG.INVERT_PITCH ? -rawPitchInput : rawPitchInput;

    const yawAlpha = 1 - Math.exp(-CONFIG.TURN_SMOOTHING * dt);
    const pitchAlpha = 1 - Math.exp(-CONFIG.PITCH_SMOOTHING * dt);
    const bankAlpha = 1 - Math.exp(-CONFIG.BANK_SMOOTHING * dt);

    yawVel += (turnInput * CONFIG.TURN_RATE - yawVel) * yawAlpha;
    pitchVel += (pitchInput * CONFIG.PITCH_RATE - pitchVel) * pitchAlpha;

    yaw += yawVel * dt;
    pitch = clamp(pitch + pitchVel * dt, -CONFIG.MAX_PITCH, CONFIG.MAX_PITCH);

    if (pitchInput === 0) {
      pitch *= Math.exp(-0.35 * dt);
    }

    const targetBank = clamp((yawVel / Math.max(CONFIG.TURN_RATE, 0.01)) * CONFIG.MAX_BANK, -CONFIG.MAX_BANK, CONFIG.MAX_BANK);
    bankAngle += (targetBank - bankAngle) * bankAlpha;

    const tailAlpha = 1 - Math.exp(-CONFIG.TAIL_LAG_SMOOTHING * dt);
    const targetTailLag = clamp((yawVel / Math.max(CONFIG.TURN_RATE, 0.01)) * 0.9, -1.0, 1.0);
    tailLag += (targetTailLag - tailLag) * tailAlpha;

    const cosPitch = Math.cos(pitch);
    const fx = -Math.sin(yaw) * cosPitch;
    const fy = Math.sin(pitch);
    const fz = -Math.cos(yaw) * cosPitch;

    prevCraftPos.copy(craftPos);
    craftPos.x += fx * CONFIG.FLIGHT_SPEED * dt;
    craftPos.y += fy * CONFIG.FLIGHT_SPEED * dt;
    craftPos.z += fz * CONFIG.FLIGHT_SPEED * dt;

    aircraft.position.copy(craftPos);
    aircraft.rotation.set(pitch, yaw, bankAngle);

    // 1. Ordered holographic checkpoint ring pass / miss / finish check
    checkCheckpointProgress();

    // 2. Terrain collision check (full-resolution bilinear heightfield)
    if (gameState === "playing") {
      const terrainH = sampleHeightWorld(craftPos.x, craftPos.z);
      if (craftPos.y < terrainH + CONFIG.COLLISION_MARGIN) {
        craftPos.y = terrainH + CONFIG.COLLISION_MARGIN;
        aircraft.position.copy(craftPos);
        gameState = "crashed";
        showStatus("crashed", "TERRAIN IMPACT");
      }
    }

    // 3. Cloud ceiling check
    if (gameState === "playing" && craftPos.y >= cloudCeilingY) {
      craftPos.y = cloudCeilingY;
      aircraft.position.copy(craftPos);
      gameState = "crashed";
      showStatus("crashed", "CLOUD CEILING");
    }

    if (sideInspectMode) {
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const sideDist = 11.2;
      camPos.set(
        craftPos.x + rx * sideDist - fx * 1.4,
        craftPos.y + 1.5,
        craftPos.z + rz * sideDist - fz * 1.4
      );
      const camTerrainH = sampleMaxTerrainFootprint(camPos.x, camPos.z, 3.5);
      if (camPos.y < camTerrainH + CONFIG.CAMERA_TERRAIN_MARGIN) {
        camPos.y = camTerrainH + CONFIG.CAMERA_TERRAIN_MARGIN;
      }
      camLookTarget.set(craftPos.x + fx * 0.4, craftPos.y + 0.25, craftPos.z + fz * 0.4);
      camera.position.copy(camPos);
      camera.lookAt(camLookTarget);
    } else {
      const camSmooth = 1 - Math.exp(-CONFIG.CAMERA_SMOOTHING * dt);
      const desiredCamX = craftPos.x - fx * CONFIG.CAMERA_DISTANCE;
      const desiredCamY = craftPos.y - fy * (CONFIG.CAMERA_DISTANCE * 0.45) + CONFIG.CAMERA_HEIGHT;
      const desiredCamZ = craftPos.z - fz * CONFIG.CAMERA_DISTANCE;

      camPos.x += (desiredCamX - camPos.x) * camSmooth;
      camPos.y += (desiredCamY - camPos.y) * camSmooth;
      camPos.z += (desiredCamZ - camPos.z) * camSmooth;

      const camTerrainH = sampleMaxTerrainFootprint(camPos.x, camPos.z, 4.5);
      const minCamY = camTerrainH + CONFIG.CAMERA_TERRAIN_MARGIN;
      if (camPos.y < minCamY) camPos.y = minCamY;
      if (camPos.y > cloudCeilingY - 2.0) camPos.y = cloudCeilingY - 2.0;

      const desiredLookX = craftPos.x + fx * CONFIG.CAMERA_LOOK_AHEAD;
      const desiredLookY = craftPos.y + fy * (CONFIG.CAMERA_LOOK_AHEAD * 0.5) + 1.5;
      const desiredLookZ = craftPos.z + fz * CONFIG.CAMERA_LOOK_AHEAD;
      camLookTarget.x += (desiredLookX - camLookTarget.x) * camSmooth;
      camLookTarget.y += (desiredLookY - camLookTarget.y) * camSmooth;
      camLookTarget.z += (desiredLookZ - camLookTarget.z) * camSmooth;

      camera.position.copy(camPos);
      camera.lookAt(camLookTarget);
    }
  }

  if (skyDome) skyDome.position.copy(camera.position);
  if (cloudPlane) cloudPlane.position.set(camera.position.x, cloudCeilingY, camera.position.z);
  if (cloudVolPlane) cloudVolPlane.position.set(camera.position.x, cloudCeilingY, camera.position.z);
  updateCheckpointRingVisuals(dt);
  updateParticleBursts(dt);

  if (skyUniforms) {
    skyUniforms.uTime.value = totalTime;
    skyUniforms.uFrame.value = frameCount;
  }
  if (cloudUniforms) {
    cloudUniforms.uCamPos.value.copy(camera.position);
    cloudUniforms.uTime.value = totalTime;
    cloudUniforms.uFrame.value = frameCount;
    const prox = clamp(1 - (cloudCeilingY - craftPos.y) / 65, 0, 1);
    cloudUniforms.uProximity.value = prox;
  }
  if (terrainUniforms) {
    terrainUniforms.uCamPos.value.copy(camera.position);
    terrainUniforms.uFrame.value = frameCount;
  }
  if (catUniforms && aircraft) {
    camera.updateMatrixWorld();
    aircraft.updateMatrixWorld();
    invCatMatrix.copy(aircraft.matrixWorld).invert();
    catUniforms.uLocalCamPos.value.copy(camera.position).applyMatrix4(invCatMatrix);
    catRotMatrix.makeRotationFromQuaternion(aircraft.quaternion);
    catUniforms.uModelRot.value.setFromMatrix4(catRotMatrix);
    catModelView.multiplyMatrices(camera.matrixWorldInverse, aircraft.matrixWorld);
    catUniforms.uCatMVP.value.multiplyMatrices(camera.projectionMatrix, catModelView);
    catUniforms.uWorldCamPos.value.copy(camera.position);
    catUniforms.uWorldOrigin.value.copy(aircraft.position);
    catUniforms.uTime.value = totalTime;
    catUniforms.uTailLag.value = tailLag;
    catUniforms.uFrame.value = frameCount;
  }

  if (showMapDebug && gameState !== "loading") {
    renderMapDebugCanvas();
  }

  if (cloudRT && cloudScene) {
    ensureCloudRTSize();
    renderer.setRenderTarget(cloudRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clearColor();
    renderer.render(cloudScene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 1);
  }
  renderer.render(scene, camera);
}

function animate(now) {
  requestAnimationFrame(animate);
  const rawDtMs = now - lastTs;
  const dt = Math.min(rawDtMs / 1000, 0.05);
  lastTs = now;
  updateAdaptiveResolution(rawDtMs);
  stepAndRender(dt);
}

// ============================================================================
// BOOTSTRAP
// ============================================================================
async function init() {
  try {
    setProgress(0.14, "Loading shaders & terrain…");

    try {
      const metaRes = await fetch(`${CONFIG.TERRAIN_DIR}/terrain.json`);
      if (metaRes.ok) {
        const meta = await metaRes.json();
        if (meta.name) currentTerrainName = meta.name;
        if (meta.worldSizeMetres && meta.heightRangeMetres) {
          CONFIG.TERRAIN_WORLD_METRES = meta.worldSizeMetres;
          CONFIG.TERRAIN_HEIGHT_METRES = meta.heightRangeMetres;
          CONFIG.HEIGHT_SCALE = CONFIG.WORLD_SIZE * (meta.heightRangeMetres / meta.worldSizeMetres);
        }
        if (meta.height && meta.height.rawByteOrder === "big-endian") {
          CONFIG.HEIGHT_BYTE_ORDER = "big";
        }
      }
    } catch {
      // Optional metadata
    }

    const colorUrl = `${CONFIG.TERRAIN_DIR}/${CONFIG.COLOR_MAP_FILE}`;
    const normalUrl = `${CONFIG.TERRAIN_DIR}/${CONFIG.NORMAL_MAP_FILE}`;
    const masksUrl = `${CONFIG.TERRAIN_DIR}/${CONFIG.MASKS_FILE}`;
    const texLoader = new THREE.TextureLoader();

    setProgress(0.45, "Loading heightfield & maps…");
    const [
      skyShaderSrc,
      cloudsShaderSrc,
      terrainShaderSrc,
      catShaderSrc,
      ringShaderSrc,
      ,
      colorTex,
      normalTexPrimary,
      masksTex,
      backdropImg,
    ] = await Promise.all([
      fetch("./shaders/sky.glsl").then((r) => {
        if (!r.ok) throw new Error("Failed to load ./shaders/sky.glsl");
        return r.text();
      }),
      fetch("./shaders/clouds.glsl").then((r) => {
        if (!r.ok) throw new Error("Failed to load ./shaders/clouds.glsl");
        return r.text();
      }),
      fetch("./shaders/terrain.glsl").then((r) => {
        if (!r.ok) throw new Error("Failed to load ./shaders/terrain.glsl");
        return r.text();
      }),
      fetch("./shaders/cat.glsl").then((r) => {
        if (!r.ok) throw new Error("Failed to load ./shaders/cat.glsl");
        return r.text();
      }),
      fetch("./shaders/ring.glsl").then((r) => {
        if (!r.ok) throw new Error("Failed to load ./shaders/ring.glsl");
        return r.text();
      }),
      loadHeightfieldR16(`${CONFIG.TERRAIN_DIR}/height.r16`),
      loadTextureOptional(texLoader, colorUrl, true),
      loadTextureOptional(texLoader, normalUrl, false),
      loadTextureOptional(texLoader, masksUrl, false),
      loadImageOptional(colorUrl),
    ]);

    const normalTex =
      normalTexPrimary ||
      (CONFIG.NORMAL_MAP_FILE !== "normal.png"
        ? await loadTextureOptional(texLoader, `${CONFIG.TERRAIN_DIR}/normal.png`, false)
        : null);

    setProgress(0.80, "Baking shadows & placing checkpoints…");
    terrainShaderSrcCached = terrainShaderSrc;
    ringShaderSrcCached = ringShaderSrc;
    mapBackdropImage = backdropImg;
    currentTerrainKey = `demo::${gridSize}::${CONFIG.TERRAIN_WORLD_METRES}x${CONFIG.TERRAIN_HEIGHT_METRES}`;

    // Discover demo mountain's valley route, checkpoints, & baked directional sun shadow map in worker
    const worker = ensureTerrainWorker();
    const demoWorkerRes = await new Promise((resolve, reject) => {
      const reqId = `demo_${Date.now()}`;
      const onMsg = (ev) => {
        if (ev.data?.requestId !== reqId) return;
        worker.removeEventListener("message", onMsg);
        if (ev.data.type === "error") reject(new Error(ev.data.message));
        else resolve(ev.data);
      };
      worker.addEventListener("message", onMsg);
      const copyBuf = heightData.slice().buffer;
      worker.postMessage(
        {
          type: "findValley",
          requestId: reqId,
          buffer: copyBuf,
          gridSize,
          worldSize: CONFIG.WORLD_SIZE,
          heightScale: CONFIG.HEIGHT_SCALE,
          ringCount: CONFIG.CHECKPOINT_COUNT,
          sunDir: CONFIG.SUN_DIRECTION,
        },
        [copyBuf]
      );
    });

    const demoRoute = demoWorkerRes.route;
    const shadowTex = buildShadowDataTexture(demoWorkerRes.shadowBytes, demoWorkerRes.shadowSize);

    CONFIG.CLOUD_CEILING_RATIO = demoRoute.cloudCeilingRatio;
    CONFIG.START_POS = demoRoute.startPos;
    CONFIG.FINISH_POS = demoRoute.finishPos;
    activeRouteWaypoints = demoRoute.waypoints;
    recomputeHeightStats();

    setProgress(0.92, "Building canyon…");

    // 1. Sky dome (renderOrder = 1 after opaque terrain so Early-Z skips occluded sky pixels)
    skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(CONFIG.WORLD_SIZE * 4.2, 32, 20),
      buildSkyMaterial(skyShaderSrc)
    );
    skyDome.renderOrder = 1;
    skyDome.frustumCulled = false;
    scene.add(skyDome);

    // 2. Half-resolution volumetric cloud ceiling canopy + full-res depth-tested upsample
    const cloudGeom = new THREE.PlaneGeometry(CONFIG.WORLD_SIZE * 6, CONFIG.WORLD_SIZE * 6, 1, 1);
    cloudGeom.rotateX(Math.PI / 2);

    cloudRT = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    cloudScene = new THREE.Scene();
    cloudVolPlane = new THREE.Mesh(cloudGeom, buildCloudMaterial(cloudsShaderSrc));
    cloudVolPlane.position.y = cloudCeilingY;
    cloudVolPlane.frustumCulled = false;
    cloudScene.add(cloudVolPlane);

    cloudPlane = new THREE.Mesh(cloudGeom, buildCloudUpsampleMaterial(cloudRT.texture));
    cloudPlane.position.y = cloudCeilingY;
    cloudPlane.renderOrder = 2;
    cloudPlane.frustumCulled = false;
    scene.add(cloudPlane);
    ensureCloudRTSize();

    // 3. Flying Cat & Holographic Checkpoint Rings
    aircraft = createFlyingCatMesh(catShaderSrc);
    scene.add(aircraft);

    mountCheckpointRings(demoRoute.rings);

    // 4. Mount demo terrain mesh with packed masks + baked sun self-shadow map
    mountTerrain(colorTex, normalTex, masksTex, shadowTex);

    // Start live orbiting title backdrop immediately
    isDemoReady = true;
    playDemoBtn.disabled = false;
    gameState = "title";
    updateOrbitBackdrop(0);
    hideProgress();

    // Test hook for finish/state inspection
    window.__VALLEY_FLIGHT__ = {
      CONFIG,
      getState: () => ({
        gameState,
        elapsedRunTime,
        ringsPassed,
        totalRings: checkpointRings.length,
        nextRingIndex,
        gridSize,
        maxTerrainHeight,
        cloudCeilingY,
        terrainName: currentTerrainName,
        pos: { x: craftPos.x, y: craftPos.y, z: craftPos.z },
        finishCenter: { x: finishCenter.x, y: finishCenter.y, z: finishCenter.z },
        terrainBelow: sampleHeightWorld(craftPos.x, craftPos.z),
        adaptiveScale: Number(adaptiveScale.toFixed(3)),
        effectiveDpr: Number(getEffectiveDpr().toFixed(3)),
      }),
      startFlight,
      resetRun,
      showTitleScreen,
    };

    lastTs = performance.now();
    if (isCaptureMode) {
      await runDeterministicCapture1080p();
      return;
    }
    requestAnimationFrame(animate);
  } catch (err) {
    console.error("[Valley Flight] Initialization failed:", err);
    setProgress(1, `Error: ${err.message}`);
  }
}

/**
 * Deterministic 1920x1080 direct-WebGL-canvas capture runner (?capture=v1.1).
 * Steps the simulation at exact fixed dt = 1/30 s (33.333 ms) and posts raw PNGs from canvas.toBlob()
 * to the local dev capture endpoint so judge-input/v1.1/ gets true 1920x1080 stills & exact 1/30 s frames.
 */
async function runDeterministicCapture1080p() {
  const DT = 1 / 30;
  renderer.setPixelRatio(1);
  renderer.setSize(1920, 1080, false);
  camera.aspect = 1920 / 1080;
  camera.updateProjectionMatrix();

  const saveCanvas = async (relName) => {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const res = await fetch(`/__capture?file=${encodeURIComponent(relName)}`, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: blob,
    });
    if (!res.ok) throw new Error(`Capture save failed for ${relName}: HTTP ${res.status}`);
  };

  const stepN = (n, input = null) => {
    for (let i = 0; i < n; i++) stepAndRender(DT, input);
  };

  const placeBeforeRing = (ringIdx, distBehind) => {
    resetCheckpointRings();
    const r = checkpointRings[clamp(ringIdx, 0, checkpointRings.length - 1)];
    nextRingIndex = r.index;
    ringsPassed = r.index;
    for (let i = 0; i < r.index; i++) {
      checkpointRings[i].status = "passed";
      checkpointRings[i].group.visible = false;
    }
    updateHudRings();
    yaw = Math.atan2(-r.forwardX, -r.forwardZ);
    pitch = 0;
    yawVel = 0;
    pitchVel = 0;
    bankAngle = 0;
    tailLag = 0;
    const sx = r.x - r.forwardX * distBehind;
    const sz = r.z - r.forwardZ * distBehind;
    const sy = Math.max(r.y, sampleHeightWorld(sx, sz) + 28);
    craftPos.set(sx, sy, sz);
    prevCraftPos.copy(craftPos);
    aircraft.position.copy(craftPos);
    aircraft.rotation.order = "YXZ";
    aircraft.rotation.set(0, yaw, 0);
    camPos.set(sx - r.forwardX * CONFIG.CAMERA_DISTANCE, sy + CONFIG.CAMERA_HEIGHT, sz - r.forwardZ * CONFIG.CAMERA_DISTANCE);
    camPos.y = Math.max(camPos.y, sampleMaxTerrainFootprint(camPos.x, camPos.z, 4.5) + CONFIG.CAMERA_TERRAIN_MARGIN);
    camLookTarget.set(sx + r.forwardX * CONFIG.CAMERA_LOOK_AHEAD, sy + 1.5, sz + r.forwardZ * CONFIG.CAMERA_LOOK_AHEAD);
    camera.position.copy(camPos);
    camera.lookAt(camLookTarget);
    gameState = "playing";
    sideInspectMode = false;
  };

  // 1. 01_title.png — Wide alpine vista (sky, clouds, sunlit/shadowed canyon depth, gliding cat)
  gameState = "title";
  totalTime = 1.2;
  stepAndRender(DT);
  await saveCanvas("01_title.png");

  // 2. 02_chase_canyon.png — Deep in the canyon approaching Ring #2 with cast ridge shadows & triplanar rock
  placeBeforeRing(1, 210);
  stepN(30); // 1.00s clean approach
  await saveCanvas("02_chase_canyon.png");

  // 3. 03_passing_ring.png — Cat right at / passing through glowing coloured Ring #3 between tight canyon walls
  placeBeforeRing(2, 130);
  stepN(48); // ~1.60s right into Ring #3 rim & glow
  await saveCanvas("03_passing_ring.png");

  // 4. 04_banking_turn.png — Cat banking hard into a right turn with tail lag in the canyon
  placeBeforeRing(2, 240);
  stepN(15);
  stepN(18, { right: true }); // 0.60s sustained right bank
  await saveCanvas("04_banking_turn.png");

  // 5. 05_cat_side.png — Close side profile of the cat over the canyon slope & coastal bay
  resetRun();
  sideInspectMode = true;
  stepN(45);
  await saveCanvas("05_cat_side.png");
  sideInspectMode = false;

  // 6. 06_wide_fog_clouds.png — Elevated wide alpine panorama showing aerial blue depth, shadows & cloud ceiling
  resetRun();
  stepN(34, { up: true });
  stepN(14, { down: true });
  stepN(10, { left: true });
  stepN(16);
  await saveCanvas("06_wide_fog_clouds.png");

  // 7. Four TRUE consecutive 1/30 s (33.33 ms) fixed-timestep chase-view frames
  placeBeforeRing(1, 250);
  stepN(24);
  for (let f = 0; f < 4; f++) {
    stepAndRender(DT);
    await saveCanvas(`frames/frame_0${f}.png`);
  }

  document.title = "CAPTURE_DONE_V1_1";
  console.log("[Valley Flight] Captured all 10 true 1920x1080 v1.1 frames cleanly.");
}

init();
