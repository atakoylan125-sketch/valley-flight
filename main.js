import * as THREE from "./vendor/three/three.module.min.js";

// ============================================================================
// TUNING CONSTANTS — adjust gameplay feel, world scale, and placement here
// ============================================================================
const CONFIG = {
  // Terrain folder: "./terrain" for real TerraBanana export, "./terrain/test" for synthetic test terrain
  TERRAIN_DIR: "./terrain",
  COLOR_MAP_FILE: "colour_satellite.jpg", // TerraBanana colour map ("color.png" for test terrain)
  HEIGHT_BYTE_ORDER: "little", // Confirmed in terrain.json & terrabanana src/export/bundle.js:45,62

  // Real-world dimensions from terrain.json (worldSizeMetres = 34000, heightRangeMetres = 7125)
  TERRAIN_WORLD_METRES: 34000,
  TERRAIN_HEIGHT_METRES: 7125,

  // Game world scale (preserves exact 7125 / 34000 real relief ratio -> matches normal.png 1:1)
  WORLD_SIZE: 2400,            // X and Z span in world units
  HEIGHT_SCALE: 2400 * (7125 / 34000), // ~502.94 world units (uint16 = 65535)
  MAX_MESH_SEGMENTS: 511,      // Cap render mesh at 512x512 vertices for 60 fps (collision uses full 2048x2048 .r16)

  // Flight model (smooth, slightly floaty alpine glider feel)
  FLIGHT_SPEED: 70,            // Constant forward speed (world units / sec)
  TURN_RATE: 1.05,             // Max yaw rate (rad / sec)
  PITCH_RATE: 0.85,            // Max pitch rate (rad / sec)
  INVERT_PITCH: false,         // false: W/Up pitches up; true: flight-sim inverted stick
  MAX_PITCH: 0.78,             // Pitch clamp (~45 deg)
  MAX_BANK: 0.85,              // Visual bank angle at full turn (~49 deg)
  TURN_SMOOTHING: 4.8,         // Yaw responsiveness (lower = floatier)
  PITCH_SMOOTHING: 5.2,        // Pitch responsiveness
  BANK_SMOOTHING: 5.6,         // Roll/bank visual smoothing

  // Cloud ceiling & collision
  CLOUD_CEILING_RATIO: 0.85,   // Cloud ceiling sits at 85% of max loaded terrain height
  CLOUD_THICKNESS: 135,        // Volumetric cloud slab thickness above ceilingY
  COLLISION_MARGIN: 3.0,       // Flyer crash clearance above terrain surface (sized to cat)

  // Flying cat SDF scale & motion
  CAT_SCALE: 1.55,             // World scale of the raymarched cat sculpture
  TAIL_LAG_SMOOTHING: 2.8,     // Slower than bank so the tail trails smoothly behind turns

  // Chase camera
  CAMERA_DISTANCE: 17.5,
  CAMERA_HEIGHT: 5.2,
  CAMERA_LOOK_AHEAD: 42,
  CAMERA_SMOOTHING: 6.5,
  CAMERA_TERRAIN_MARGIN: 8.5,  // Camera is always clamped above terrain + this margin

  // Lighting & normal map (OpenGL +Y = north confirmed in terrabanana src/export/bundle.js:20-29,63)
  SUN_DIRECTION: { x: 0.42, y: 0.44, z: -0.79 },
  NORMAL_MAP_STRENGTH: 1.0,
  NORMAL_MAP_FLIP_Y: false,

  // Start & finish positions in normalized map UV coordinates:
  //   u: 0 = West (-X), 1 = East (+X)
  //   v: 0 = North (-Z, top edge), 1 = South (+Z, bottom edge)
  // Longest low valley crossing the map: West volcanic canyon mouth -> East glacial delta valley
  // (threads between the northern alpine peaks and the central terracotta massif, max floor ~29% of peak height)
  START_POS: { u: 0.070, v: 0.340, altitudeOffset: 105, headingRad: -Math.PI / 2 },
  FINISH_POS: { u: 0.895, v: 0.275, altitudeOffset: 56, radius: 48, yawRad: Math.PI / 2 },
};

// ============================================================================
// DOM ELEMENTS
// ============================================================================
const canvas = document.getElementById("viewport");
const hudTimer = document.getElementById("hud-timer");
const statusOverlay = document.getElementById("status-overlay");
const statusTitle = document.getElementById("status-title");
const statusSub = document.getElementById("status-sub");
const loadingOverlay = document.getElementById("loading-overlay");
const loadingText = document.getElementById("loading-text");

const debugHeightPanel = document.getElementById("debug-height");
const debugHeightCanvas = document.getElementById("debug-height-canvas");
const debugHeightMeta = document.getElementById("debug-height-meta");

const debugMapPanel = document.getElementById("debug-map");
const debugMapCanvas = document.getElementById("debug-map-canvas");
const debugMapMeta = document.getElementById("debug-map-meta");

// ============================================================================
// TERRAIN DATA & BILINEAR HEIGHTFIELD SAMPLER
// ============================================================================
let heightData = null; // Uint16Array (full resolution, never downsampled for collision)
let gridSize = 0;
let heightByteLength = 0;
let minU16 = 0;
let maxU16 = 65535;
let maxTerrainHeight = CONFIG.HEIGHT_SCALE;
let cloudCeilingY = CONFIG.HEIGHT_SCALE * CONFIG.CLOUD_CEILING_RATIO;
let mapBackdropImage = null; // color.png Image for M debug view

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

/**
 * Full-resolution bilinear heightfield lookup in world units.
 * Used identically by terrain mesh vertices, aircraft collision, and camera clamping.
 */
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

/**
 * Sample maximum terrain height in a small horizontal footprint (used for camera clearance).
 */
function sampleMaxTerrainFootprint(x, z, radius) {
  let h = sampleHeightWorld(x, z);
  h = Math.max(h, sampleHeightWorld(x + radius, z));
  h = Math.max(h, sampleHeightWorld(x - radius, z));
  h = Math.max(h, sampleHeightWorld(x, z + radius));
  h = Math.max(h, sampleHeightWorld(x, z - radius));
  return h;
}

async function loadHeightfieldR16(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`);
  }
  const buf = await res.arrayBuffer();
  heightByteLength = buf.byteLength;
  if (buf.byteLength % 2 !== 0) {
    throw new Error(`Invalid .r16 byte length (${buf.byteLength}): not divisible by 2`);
  }
  const count = buf.byteLength / 2;
  const inferred = Math.round(Math.sqrt(count));
  if (inferred * inferred !== count) {
    throw new Error(`Heightfield is not a square 16-bit grid (${count} samples)`);
  }
  gridSize = inferred;

  if (CONFIG.HEIGHT_BYTE_ORDER === "big") {
    const view = new DataView(buf);
    const out = new Uint16Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = view.getUint16(i * 2, false);
    }
    heightData = out;
  } else {
    // Little-endian (native on Apple Silicon & x86-64; DataView ensures correctness regardless of host endianness)
    const view = new DataView(buf);
    const out = new Uint16Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = view.getUint16(i * 2, true);
    }
    heightData = out;
  }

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
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping; // Sky, clouds, and terrain run unified AgX in GLSL

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.8,
  CONFIG.WORLD_SIZE * 5
);

const sunDir = new THREE.Vector3(
  CONFIG.SUN_DIRECTION.x,
  CONFIG.SUN_DIRECTION.y,
  CONFIG.SUN_DIRECTION.z
).normalize();

// Lighting for non-shader meshes (aircraft & finish ring)
const dirLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
dirLight.position.copy(sunDir).multiplyScalar(1000);
scene.add(dirLight);
scene.add(new THREE.HemisphereLight(0x9ec0e8, 0x3b483d, 0.95));

// Shader uniform references updated per frame
let skyUniforms = null;
let cloudUniforms = null;
let terrainUniforms = null;
let catUniforms = null;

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
    uniforms: skyUniforms,
    vertexShader: `
      out vec3 vDir;
      void main() {
        vDir = position;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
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
    transparent: true,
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
        outColor = evalCloudCeiling(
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
      }
    `,
  });
}

function buildTerrainMaterial(bundledTerrainGlsl, colorTex, normalTex) {
  // Fallback 1x1 flat normal texture when normal.png is absent
  const fallbackNormal = new THREE.DataTexture(
    new Uint8Array([128, 128, 255, 255]),
    1,
    1
  );
  fallbackNormal.needsUpdate = true;

  terrainUniforms = {
    uColorMap: { value: colorTex },
    uNormalMap: { value: normalTex || fallbackNormal },
    uHasNormalMap: { value: normalTex ? 1.0 : 0.0 },
    uNormalStrength: { value: CONFIG.NORMAL_MAP_STRENGTH },
    uNormalFlipY: { value: CONFIG.NORMAL_MAP_FLIP_Y ? -1.0 : 1.0 },
    uCamPos: { value: new THREE.Vector3() },
    uSunDir: { value: sunDir.clone() },
    uCeilingY: { value: cloudCeilingY },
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
      uniform float uHasNormalMap;
      uniform float uNormalStrength;
      uniform float uNormalFlipY;
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      uniform float uCeilingY;
      uniform int uFrame;
      in vec2 vUv;
      in vec3 vWorldPos;
      in vec3 vVertexNormal;
      out vec4 outColor;
      ${bundledTerrainGlsl}
      void main() {
        vec3 albedoSrgb = texture(uColorMap, vUv).rgb;
        vec3 worldN = normalize(vVertexNormal);
        if (uHasNormalMap > 0.5) {
          vec3 mapN = texture(uNormalMap, vUv).xyz * 2.0 - 1.0;
          // Top-down OpenGL terrain normal map: R=+X, G=+V(-Z), B=+Y(up)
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
          vWorldPos,
          uCamPos,
          uSunDir,
          uCeilingY,
          gl_FragCoord.xy,
          uFrame
        );
        outColor = vec4(col, 1.0);
      }
    `,
  });
}

function buildTerrainMesh(material) {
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

  const mesh = new THREE.Mesh(geom, material);
  mesh.frustumCulled = false;
  return mesh;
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
    side: THREE.BackSide, // Renders reliably even when camera is very close to the bounding box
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

  // Match CAT_BOX_CENTER (0, 0.12, 0.52) and CAT_BOX_HALF (1.25, 1.05, 3.95) in shaders/src/cat.glsl
  const boxGeom = new THREE.BoxGeometry(2.5, 2.1, 7.9);
  boxGeom.translate(0, 0.12, 0.52);

  const mesh = new THREE.Mesh(boxGeom, mat);
  mesh.scale.setScalar(CONFIG.CAT_SCALE);
  mesh.renderOrder = 1; // After opaque terrain (0), before volumetric cloud ceiling (2)
  mesh.frustumCulled = false;
  return mesh;
}

let finishRingGroup = null;
let finishCenter = new THREE.Vector3();

function createFinishRing() {
  const group = new THREE.Group();
  const radius = CONFIG.FINISH_POS.radius;

  const outerRing = new THREE.Mesh(
    new THREE.TorusGeometry(radius, 2.2, 16, 64),
    new THREE.MeshStandardMaterial({
      color: 0xffd15c,
      emissive: 0xff9b1a,
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.4,
    })
  );
  group.add(outerRing);

  const innerRing = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.88, 0.75, 12, 48),
    new THREE.MeshBasicMaterial({
      color: 0xfff5d6,
      transparent: true,
      opacity: 0.85,
    })
  );
  group.add(innerRing);

  // Subtle translucent golden portal disk so it reads clearly from far down the valley
  const portal = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.88, 48),
    new THREE.MeshBasicMaterial({
      color: 0xffcf56,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  group.add(portal);

  const world = uvToWorld(CONFIG.FINISH_POS.u, CONFIG.FINISH_POS.v);
  const groundY = sampleHeightWorld(world.x, world.z);
  const centerY = Math.min(
    groundY + CONFIG.FINISH_POS.altitudeOffset,
    cloudCeilingY - radius * 0.6
  );

  finishCenter.set(world.x, centerY, world.z);
  group.position.copy(finishCenter);
  group.rotation.y = CONFIG.FINISH_POS.yawRad || 0;
  return group;
}

// ============================================================================
// GAME STATE & CONTROLS
// ============================================================================
const keys = new Set();
let gameState = "loading"; // "loading" | "playing" | "crashed" | "finished"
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

function showStatus(mode, reasonText = "") {
  statusOverlay.classList.add("visible");
  statusTitle.classList.remove("crashed", "finished");
  if (mode === "finished") {
    statusTitle.textContent = formatTimer(elapsedRunTime);
    statusTitle.classList.add("finished");
    statusSub.textContent = "VALLEY COMPLETE";
  } else {
    statusTitle.textContent = "CRASHED";
    statusTitle.classList.add("crashed");
    statusSub.textContent = reasonText;
  }
}

function hideStatus() {
  statusOverlay.classList.remove("visible");
}

function resetRun() {
  const startWorld = uvToWorld(CONFIG.START_POS.u, CONFIG.START_POS.v);
  const groundY = sampleHeightWorld(startWorld.x, startWorld.z);
  const startY = Math.min(
    groundY + CONFIG.START_POS.altitudeOffset,
    cloudCeilingY - 25
  );

  craftPos.set(startWorld.x, startY, startWorld.z);
  prevCraftPos.copy(craftPos);

  yaw = CONFIG.START_POS.headingRad || 0;
  pitch = 0;
  yawVel = 0;
  pitchVel = 0;
  bankAngle = 0;
  tailLag = 0;
  elapsedRunTime = 0;
  gameState = "playing";

  hudTimer.textContent = formatTimer(0);
  hideStatus();

  if (aircraft) {
    aircraft.position.copy(craftPos);
    aircraft.rotation.order = "YXZ";
    aircraft.rotation.set(pitch, yaw, bankAngle);
  }

  // Place chase camera immediately behind aircraft on reset (clamped above terrain)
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
 * Shortest distance from point P to line segment AB (prevents tunneling through finish ring).
 */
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
// DEBUG VIEWS: H (RAW HEIGHTFIELD) & M (TOP-DOWN MAP)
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
      // Raw upper 8 bits of uint16 so endianness or range errors are immediately visible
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
    `File: ${CONFIG.TERRAIN_DIR}/height.r16 (${heightByteLength.toLocaleString()} B)\n` +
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

  // Subtle coordinate grid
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

  // Start marker (green)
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

  // Finish marker (gold)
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

  // Aircraft marker (cyan chevron showing live position & heading)
  const craftUv = worldToUv(craftPos.x, craftPos.z);
  const cx = clamp(craftUv.u, 0, 1) * w;
  const cy = clamp(craftUv.v, 0, 1) * h;

  ctx.save();
  ctx.translate(cx, cy);
  // Canvas Y points down (+Z), yaw=0 faces North (-Z = up on canvas), +yaw turns West (-X = left)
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

  // Clicked placement marker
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
    info += `\nClick map to pick { u, v } for START_POS / FINISH_POS`;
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
// INPUT HANDLING
// ============================================================================
window.addEventListener("keydown", (e) => {
  const code = e.code;
  if (
    code === "ArrowUp" ||
    code === "ArrowDown" ||
    code === "ArrowLeft" ||
    code === "ArrowRight" ||
    code === "Space"
  ) {
    e.preventDefault();
  }
  keys.add(code);

  if (e.repeat) return;

  if (code === "KeyR" && gameState !== "loading") {
    resetRun();
  } else if (code === "KeyH") {
    showHeightDebug = !showHeightDebug;
    if (showHeightDebug) showMapDebug = false;
    debugHeightPanel.classList.toggle("visible", showHeightDebug);
    debugMapPanel.classList.toggle("visible", showMapDebug);
  } else if (code === "KeyM") {
    showMapDebug = !showMapDebug;
    if (showMapDebug) showHeightDebug = false;
    debugMapPanel.classList.toggle("visible", showMapDebug);
    debugHeightPanel.classList.toggle("visible", showHeightDebug);
    if (showMapDebug) renderMapDebugCanvas();
  } else if (code === "KeyC") {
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
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ============================================================================
// MAIN LOOP
// ============================================================================
let lastTs = performance.now();

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastTs) / 1000, 0.05);
  lastTs = now;
  frameCount += 1;

  if (gameState === "playing") {
    totalTime += dt;
    elapsedRunTime += dt;
    hudTimer.textContent = formatTimer(elapsedRunTime);

    // Read controls: WASD + Arrow keys
    const left = keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0;
    const right = keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0;
    const up = keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0;
    const down = keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0;

    const turnInput = left - right; // +1 = left (+yaw), -1 = right (-yaw)
    const rawPitchInput = up - down; // +1 = W/Up, -1 = S/Down
    const pitchInput = CONFIG.INVERT_PITCH ? -rawPitchInput : rawPitchInput;

    // Smooth exponential damping for slightly floaty alpine glider feel
    const yawAlpha = 1 - Math.exp(-CONFIG.TURN_SMOOTHING * dt);
    const pitchAlpha = 1 - Math.exp(-CONFIG.PITCH_SMOOTHING * dt);
    const bankAlpha = 1 - Math.exp(-CONFIG.BANK_SMOOTHING * dt);

    yawVel += (turnInput * CONFIG.TURN_RATE - yawVel) * yawAlpha;
    pitchVel += (pitchInput * CONFIG.PITCH_RATE - pitchVel) * pitchAlpha;

    yaw += yawVel * dt;
    pitch = clamp(pitch + pitchVel * dt, -CONFIG.MAX_PITCH, CONFIG.MAX_PITCH);

    // Gently auto-level pitch slightly when no vertical input is held? Keep subtle so flight feels smooth
    if (pitchInput === 0) {
      pitch *= Math.exp(-0.35 * dt);
    }

    const targetBank = clamp((yawVel / Math.max(CONFIG.TURN_RATE, 0.01)) * CONFIG.MAX_BANK, -CONFIG.MAX_BANK, CONFIG.MAX_BANK);
    bankAngle += (targetBank - bankAngle) * bankAlpha;

    // Tail lags slightly behind turn inertia (sweeps outward opposite the turn)
    const tailAlpha = 1 - Math.exp(-CONFIG.TAIL_LAG_SMOOTHING * dt);
    const targetTailLag = clamp((yawVel / Math.max(CONFIG.TURN_RATE, 0.01)) * 0.9, -1.0, 1.0);
    tailLag += (targetTailLag - tailLag) * tailAlpha;

    // Constant-speed forward vector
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

    // 1. Finish ring check (segment distance prevents tunneling)
    if (distPointToSegment(finishCenter, prevCraftPos, craftPos) <= CONFIG.FINISH_POS.radius) {
      gameState = "finished";
      showStatus("finished");
    }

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

    // 3. Cloud ceiling check (entering cloud ceiling ends the run)
    if (gameState === "playing" && craftPos.y >= cloudCeilingY) {
      craftPos.y = cloudCeilingY;
      aircraft.position.copy(craftPos);
      gameState = "crashed";
      showStatus("crashed", "CLOUD CEILING");
    }

    if (sideInspectMode) {
      // Close side-profile view perpendicular to the cat's heading for silhouette & fur inspection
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
      // Chase camera (smoothed, always clamped above terrain)
      const camSmooth = 1 - Math.exp(-CONFIG.CAMERA_SMOOTHING * dt);
      const desiredCamX = craftPos.x - fx * CONFIG.CAMERA_DISTANCE;
      const desiredCamY = craftPos.y - fy * (CONFIG.CAMERA_DISTANCE * 0.45) + CONFIG.CAMERA_HEIGHT;
      const desiredCamZ = craftPos.z - fz * CONFIG.CAMERA_DISTANCE;

      camPos.x += (desiredCamX - camPos.x) * camSmooth;
      camPos.y += (desiredCamY - camPos.y) * camSmooth;
      camPos.z += (desiredCamZ - camPos.z) * camSmooth;

      // Hard terrain clamp so camera NEVER goes inside a mountain
      const camTerrainH = sampleMaxTerrainFootprint(camPos.x, camPos.z, 4.5);
      const minCamY = camTerrainH + CONFIG.CAMERA_TERRAIN_MARGIN;
      if (camPos.y < minCamY) {
        camPos.y = minCamY;
      }
      // Keep camera just under the cloud deck during normal flight
      if (camPos.y > cloudCeilingY - 2.0) {
        camPos.y = cloudCeilingY - 2.0;
      }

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

  // Keep sky dome & cloud plane centered on camera X/Z so horizon stays seamless
  if (skyDome) {
    skyDome.position.copy(camera.position);
  }
  if (cloudPlane) {
    cloudPlane.position.set(camera.position.x, cloudCeilingY, camera.position.z);
  }
  if (finishRingGroup) {
    finishRingGroup.children[0].rotation.z = totalTime * 0.55;
    finishRingGroup.children[1].rotation.z = -totalTime * 0.85;
  }

  // Update shader uniforms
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

  renderer.render(scene, camera);
}

// ============================================================================
// BOOTSTRAP
// ============================================================================
async function init() {
  try {
    loadingText.textContent = `Loading ${CONFIG.TERRAIN_DIR}/height.r16 & shaders…`;

    // Read terrain.json if present so height scale matches real-world worldSizeMetres / heightRangeMetres
    try {
      const metaRes = await fetch(`${CONFIG.TERRAIN_DIR}/terrain.json`);
      if (metaRes.ok) {
        const meta = await metaRes.json();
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
      // Optional for synthetic test terrain
    }

    const colorUrl = `${CONFIG.TERRAIN_DIR}/${CONFIG.COLOR_MAP_FILE}`;
    const texLoader = new THREE.TextureLoader();
    const [
      skyShaderSrc,
      cloudsShaderSrc,
      terrainShaderSrc,
      catShaderSrc,
      ,
      colorTex,
      normalTex,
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
      loadHeightfieldR16(`${CONFIG.TERRAIN_DIR}/height.r16`),
      loadTextureOptional(texLoader, colorUrl, true),
      loadTextureOptional(texLoader, `${CONFIG.TERRAIN_DIR}/normal.png`, false),
      loadImageOptional(colorUrl),
    ]);

    mapBackdropImage = backdropImg;

    // Color texture stays in raw sRGB bytes because evalTerrain decodes with srgbToLinear()
    colorTex.colorSpace = THREE.NoColorSpace;
    colorTex.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
    colorTex.wrapS = THREE.ClampToEdgeWrapping;
    colorTex.wrapT = THREE.ClampToEdgeWrapping;

    if (normalTex) {
      normalTex.colorSpace = THREE.NoColorSpace;
      normalTex.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
      normalTex.wrapS = THREE.ClampToEdgeWrapping;
      normalTex.wrapT = THREE.ClampToEdgeWrapping;
    }

    // 1. Sky dome
    const skyMat = buildSkyMaterial(skyShaderSrc);
    skyDome = new THREE.Mesh(new THREE.SphereGeometry(CONFIG.WORLD_SIZE * 4.2, 32, 20), skyMat);
    skyDome.renderOrder = -2;
    scene.add(skyDome);

    // 2. Terrain mesh directly from height.r16
    const terrainMat = buildTerrainMaterial(terrainShaderSrc, colorTex, normalTex);
    const terrainMesh = buildTerrainMesh(terrainMat);
    scene.add(terrainMesh);

    // 3. Volumetric cloud ceiling canopy at y = cloudCeilingY
    const cloudMat = buildCloudMaterial(cloudsShaderSrc);
    const cloudGeom = new THREE.PlaneGeometry(CONFIG.WORLD_SIZE * 6, CONFIG.WORLD_SIZE * 6, 1, 1);
    cloudGeom.rotateX(Math.PI / 2); // face downward toward valley
    cloudPlane = new THREE.Mesh(cloudGeom, cloudMat);
    cloudPlane.position.y = cloudCeilingY;
    cloudPlane.renderOrder = 2;
    cloudPlane.frustumCulled = false;
    scene.add(cloudPlane);

    // 4. Flying Cat (SDF raymarch) & Finish Ring
    aircraft = createFlyingCatMesh(catShaderSrc);
    scene.add(aircraft);

    finishRingGroup = createFinishRing();
    scene.add(finishRingGroup);

    // Prepare H debug view immediately
    renderHeightDebugCanvas();

    // Start run
    resetRun();
    loadingOverlay.classList.add("hidden");

    // Expose tiny read-only debug handle on window for verification & tuning
    window.__VALLEY_FLIGHT__ = {
      CONFIG,
      getState: () => ({
        gameState,
        elapsedRunTime,
        gridSize,
        maxTerrainHeight,
        cloudCeilingY,
        pos: { x: craftPos.x, y: craftPos.y, z: craftPos.z },
        terrainBelow: sampleHeightWorld(craftPos.x, craftPos.z),
        yaw,
        pitch,
        bankAngle,
      }),
      sampleHeightWorld,
      resetRun,
    };

    lastTs = performance.now();
    requestAnimationFrame(animate);
  } catch (err) {
    console.error("[Valley Flight] Initialization failed:", err);
    loadingText.textContent = `Error: ${err.message}`;
  }
}

init();
