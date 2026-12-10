// Valley Flight v1.1 — Photorealistic alpine terrain shader core (bundled against shader-art-coding)
// Uses baked directional self-shadow map, packed TerraBanana masks (R=occlusion, G=wear, B=deposit, A=flow),
// triplanar rock strata & micro-normals on steep slopes, distance-faded ground micro-detail,
// warm sun vs cool alpine blue sky fill, and crisp cool-blue aerial perspective.

// Library code below is bundled from shader-skills (MIT): https://github.com/gokayfem/shader-skills
// ---- shader-skills library: common ----
const float PI  = 3.14159265358979;
const float TAU = 6.28318530717959;

// ---- shader-skills library: hash ----
// PCG-style 1D integer hash.
uint pcgHash(uint v) {
    uint state = v * 747796405u + 2891336453u;
    uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}
// 3D integer hash, three decorrelated outputs.
uvec3 pcg3d(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    return v;
}
// Map a uint to [0,1) using the top 24 bits, so the result can never round up to 1.0.
float uintToUnit(uint h) { return float(h >> 8u) * (1.0 / 16777216.0); }
vec2 uintToUnit(uvec2 h) { return vec2(h >> 8u) * (1.0 / 16777216.0); }
vec3 uintToUnit(uvec3 h) { return vec3(h >> 8u) * (1.0 / 16777216.0); }
vec4 uintToUnit(uvec4 h) { return vec4(h >> 8u) * (1.0 / 16777216.0); }
// Random float in [0,1) for an integer-valued 2D input.
float hash12(vec2 p) {
    uvec2 q = uvec2(ivec2(floor(p)));
    return uintToUnit(pcgHash(q.x + pcgHash(q.y)));
}
// Random vec2 in [0,1)^2 for an integer-valued 2D input.
vec2 hash22(vec2 p) {
    ivec2 q = ivec2(floor(p));
    return uintToUnit(pcg3d(uvec3(q.x, q.y, 0x2545u))).xy;
}
// Random vec3 in [0,1)^3 for an integer-valued 3D input.
vec3 hash33(vec3 p) { return uintToUnit(pcg3d(uvec3(ivec3(floor(p))))); }

// ---- shader-skills library: noise ----
// Quintic fade 6t^5 - 15t^4 + 10t^3: C2-continuous interpolation weights for lattice noise.
vec2 quinticFade(vec2 f) { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }
vec3 quinticFade(vec3 f) { return f * f * f * (f * (f * 6.0 - 15.0) + 10.0); }
// Derivative of quinticFade: 30 t^2 (t - 1)^2.
vec2 quinticFadeDeriv(vec2 f) { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }
vec3 quinticFadeDeriv(vec3 f) { return 30.0 * f * f * (f * (f - 2.0) + 1.0); }
// Unit gradient for a 2D lattice point.
vec2 latticeGradient(vec2 cell) {
    float a = TAU * hash12(cell);
    return vec2(cos(a), sin(a));
}
// 2D gradient (Perlin-style) noise with analytic derivatives. Returns vec3(value, d/dx, d/dy). Gradient noise has less grid-aligned blockiness than value noise. Prefer it for fBm.
vec3 gradientNoiseD(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = quinticFade(f), du = quinticFadeDeriv(f);
    vec2 ga = latticeGradient(i);
    vec2 gb = latticeGradient(i + vec2(1.0, 0.0));
    vec2 gc = latticeGradient(i + vec2(0.0, 1.0));
    vec2 gd = latticeGradient(i + vec2(1.0, 1.0));
    float va = dot(ga, f);
    float vb = dot(gb, f - vec2(1.0, 0.0));
    float vc = dot(gc, f - vec2(0.0, 1.0));
    float vd = dot(gd, f - vec2(1.0, 1.0));
    float k = va - vb - vc + vd;
    float value = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
    vec2 deriv = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
               + du * (vec2(vb - va, vc - va) + u.yx * k);
    return vec3(value, deriv);
}
// 2D gradient noise.
float gradientNoise(vec2 p) { return gradientNoiseD(p).x; }
// Dot product of a hashed 3D gradient with the offset to its lattice corner.
float latticeGradDot(vec3 cell, vec3 corner, vec3 f) {
    vec3 g = hash33(cell + corner) * 2.0 - 1.0;
    return dot(g, f - corner);
}
// 3D gradient noise.
float gradientNoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = quinticFade(f);
    return mix(mix(mix(latticeGradDot(i, vec3(0, 0, 0), f), latticeGradDot(i, vec3(1, 0, 0), f), u.x),
                   mix(latticeGradDot(i, vec3(0, 1, 0), f), latticeGradDot(i, vec3(1, 1, 0), f), u.x), u.y),
               mix(mix(latticeGradDot(i, vec3(0, 0, 1), f), latticeGradDot(i, vec3(1, 0, 1), f), u.x),
                   mix(latticeGradDot(i, vec3(0, 1, 1), f), latticeGradDot(i, vec3(1, 1, 1), f), u.x), u.y), u.z);
}
// 3D gradient noise with analytic derivatives. Returns vec4(value, d/dx, d/dy, d/dz); value equals gradientNoise(p). The trilinear blend is expanded as a polynomial in the fade weights, so the gradient is the same blend of the corner gradients plus the chain-rule term of the fade.
vec4 gradientNoiseD(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = quinticFade(f), du = quinticFadeDeriv(f);
    vec3 g000 = hash33(i) * 2.0 - 1.0;
    vec3 g100 = hash33(i + vec3(1, 0, 0)) * 2.0 - 1.0;
    vec3 g010 = hash33(i + vec3(0, 1, 0)) * 2.0 - 1.0;
    vec3 g110 = hash33(i + vec3(1, 1, 0)) * 2.0 - 1.0;
    vec3 g001 = hash33(i + vec3(0, 0, 1)) * 2.0 - 1.0;
    vec3 g101 = hash33(i + vec3(1, 0, 1)) * 2.0 - 1.0;
    vec3 g011 = hash33(i + vec3(0, 1, 1)) * 2.0 - 1.0;
    vec3 g111 = hash33(i + vec3(1, 1, 1)) * 2.0 - 1.0;
    float v000 = dot(g000, f);
    float v100 = dot(g100, f - vec3(1, 0, 0));
    float v010 = dot(g010, f - vec3(0, 1, 0));
    float v110 = dot(g110, f - vec3(1, 1, 0));
    float v001 = dot(g001, f - vec3(0, 0, 1));
    float v101 = dot(g101, f - vec3(1, 0, 1));
    float v011 = dot(g011, f - vec3(0, 1, 1));
    float v111 = dot(g111, f - vec3(1, 1, 1));
    // value = v000 + kx u.x + ky u.y + kz u.z + kxy u.x u.y + kyz u.y u.z + kzx u.z u.x + kxyz u.x u.y u.z
    float kx = v100 - v000, ky = v010 - v000, kz = v001 - v000;
    float kxy = v000 - v100 - v010 + v110;
    float kyz = v000 - v010 - v001 + v011;
    float kzx = v000 - v100 - v001 + v101;
    float kxyz = -v000 + v100 + v010 - v110 + v001 - v101 - v011 + v111;
    float value = v000 + kx * u.x + ky * u.y + kz * u.z
                + kxy * u.x * u.y + kyz * u.y * u.z + kzx * u.z * u.x + kxyz * u.x * u.y * u.z;
    vec3 grad = g000 + (g100 - g000) * u.x + (g010 - g000) * u.y + (g001 - g000) * u.z
              + (g000 - g100 - g010 + g110) * u.x * u.y
              + (g000 - g010 - g001 + g011) * u.y * u.z
              + (g000 - g100 - g001 + g101) * u.z * u.x
              + (-g000 + g100 + g010 - g110 + g001 - g101 - g011 + g111) * u.x * u.y * u.z
              + du * vec3(kx + kxy * u.y + kzx * u.z + kxyz * u.y * u.z,
                          ky + kxy * u.x + kyz * u.z + kxyz * u.x * u.z,
                          kz + kyz * u.y + kzx * u.x + kxyz * u.x * u.y);
    return vec4(value, grad);
}
const int FBM_MAX_OCTAVES = 12;
// Fractional Brownian motion over 2D gradient noise. Each octave is rotated to hide lattice alignment. persistence 0.5 is the classic look (H = 1). Lower is smoother, higher is rougher.
float fbm(vec2 p, int octaves, float lacunarity, float persistence) {
    const mat2 octaveRotation = mat2(0.8, 0.6, -0.6, 0.8);
    float sum = 0.0, amp = 1.0, norm = 0.0;
    for (int i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) break;
        sum += amp * gradientNoise(p);
        norm += amp;
        amp *= persistence;
        p = lacunarity * (octaveRotation * p) + vec2(17.13, -3.71);
    }
    return 1.4 * sum / norm;
}
// 2D fBm with the usual defaults (lacunarity 2.01 so octave peaks never re-align, persistence 0.5).
float fbm(vec2 p, int octaves) { return fbm(p, octaves, 2.01, 0.5); }
// Screen-filtered 2D fBm with the same spectrum as fbm(p, octaves). Pass the pixel width in input lattice cells. Each octave fades between 4 and 2 pixels per cell. Unresolved bands contribute their mean (zero).
float fbmLod(vec2 p, int octaves, float footprint) {
    int count = clamp(octaves, 0, FBM_MAX_OCTAVES);
    if (count == 0) return 0.0;
    float width = max(footprint, 0.0);
    float sum = 0.0, amplitude = 1.0;
    const mat2 rotation = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= count || width >= 0.5) break;
        float keep = 1.0 - smoothstep(0.25, 0.5, width);
        sum += amplitude * keep * gradientNoise(p);
        p = 2.01 * (rotation * p) + vec2(17.13, -3.71);
        amplitude *= 0.5;
        width *= 2.01;
    }
    // Normalize by the requested spectrum so removing detail never boosts the remaining bands.
    return 1.4 * sum / (2.0 * (1.0 - exp2(-float(count))));
}
// fBm over 3D gradient noise.
float fbm(vec3 p, int octaves, float lacunarity, float persistence) {
    const mat3 octaveRotation = mat3(0.00, 0.80, 0.60,
                                     -0.80, 0.36, -0.48,
                                     -0.60, -0.48, 0.64);
    float sum = 0.0, amp = 1.0, norm = 0.0;
    for (int i = 0; i < FBM_MAX_OCTAVES; i++) {
        if (i >= octaves) break;
        sum += amp * gradientNoise(p);
        norm += amp;
        amp *= persistence;
        p = lacunarity * (octaveRotation * p) + vec3(17.13, -3.71, 5.29);
    }
    return sum / norm;
}

// ---- shader-skills library: color ----
// Exact sRGB decode (EOTF): encoded [0,1] -> linear.
vec3 srgbToLinear(vec3 c) {
    c = max(c, 0.0);
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
// Exact sRGB encode (OETF): linear -> display [0,1]. Apply exactly once, after tonemapping. pow(c, 1/2.2) is visibly wrong near black (0.001 encodes to 0.013 here vs 0.043 with 2.2).
vec3 linearToSrgb(vec3 c) {
    c = max(c, 0.0);
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// ---- shader-skills library: tonemap ----
// AgX: log encoding plus a sigmoid inside an inset/outset gamut. Mid-grey 0.18 maps to about 0.5 display. Minimal implementation after Troy Sobotka's AgX and Benjamin Wrensch's polynomial fit (both MIT).
vec3 tonemapAgX(vec3 c) {
    const mat3 inset = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                            0.0784335999999992, 0.878468636469772, 0.0784336,
                            0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const mat3 outset = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                             -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                             -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
    const float minEv = -12.47393, maxEv = 4.026069;
    c = inset * max(c, 0.0);
    c = clamp((log2(max(c, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
    vec3 x2 = c * c, x4 = x2 * x2;
    c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
    c = outset * c;
    return pow(max(c, 0.0), vec3(2.2));
}

// ---- shader-skills library: volume ----
// Cornette-Shanks phase (a better-normalized Mie approximation). g = 0.8 for atmospheric haze.
float phaseCornetteShanks(float mu, float g) {
    float g2 = g * g;
    return 3.0 / (8.0 * PI) * (1.0 - g2) * (1.0 + mu * mu)
         / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-6), 1.5));
}
// Distance fog amount (0 = clear, 1 = fully fogged) for distance t.
float distanceFog(float t, float density) { return 1.0 - exp(-t * density); }
// Analytic height fog for density a * exp(-b * y) along the ray segment [0, t]. Thick near the ground, thin above. Returns the fog amount in [0,1].
float heightFog(vec3 ro, vec3 rd, float t, float a, float b) {
    float base = a * exp(-ro.y * b);
    float amount = (abs(rd.y) < 1e-4) ? base * t
                                       : base * (1.0 - exp(-t * rd.y * b)) / (rd.y * b);
    return 1.0 - exp(-max(amount, 0.0));
}

// ---- shader-skills library: post ----
// Triangular-PDF dither of +-1 LSB for 8-bit output. Add AFTER linearToSrgb, right before writing fragColor.
vec3 ditherTPDF(vec2 fragCoord, int frame) {
    vec2 r = hash22(vec2(floor(fragCoord) + 7919.0 * float(frame % 1024)));
    return vec3((r.x + r.y - 1.0) / 255.0);
}

// ---- shader ----
const float TERRAIN_EXPOSURE = 1.12;
const float FOG_HEIGHT_A = 0.00017;
const float FOG_HEIGHT_B = 0.0095;
const float FOG_DIST_DENSITY = 0.00036;

vec3 evalTerrain(
    vec3 albedoSrgb,
    vec3 worldNormal,
    vec4 packedMasks,
    float sunShadow,
    vec3 worldPos,
    vec3 camPos,
    vec3 sunDir,
    vec2 fragCoord,
    int frame
) {
    vec3 albedo = srgbToLinear(albedoSrgb);
    vec3 baseN = normalize(worldNormal);
    vec3 L = normalize(sunDir);

    vec3 toFrag = worldPos - camPos;
    float dist = length(toFrag);
    vec3 rd = toFrag / max(dist, 1e-4);
    vec3 V = -rd;

    // Unpack TerraBanana engine masks (derived slope = 1.0 - N.y for 0 extra bytes)
    float occ = clamp(packedMasks.r, 0.0, 1.0);
    float wear = clamp(packedMasks.g, 0.0, 1.0);
    float deposit = clamp(packedMasks.b, 0.0, 1.0);
    float flow = clamp(packedMasks.a, 0.0, 1.0);
    float slope = 1.0 - clamp(baseN.y, 0.0, 1.0);

    // Smooth view-distance fades so close terrain is crisp without distant shimmer/aliasing
    float nearFade = 1.0 - smoothstep(105.0, 440.0, dist);
    float midFade = 1.0 - smoothstep(280.0, 1150.0, dist);
    float pxFoot = max(dist * 0.0022, 0.012);

    // ------------------------------------------------------------------------
    // 1. Distance-tiered procedural rock & ground detail:
    //    - Near (< 440u): full 3-axis triplanar rock + finest noise octaves
    //    - Far (>= 440u): single dominant projection + fewer octaves (zero fine octaves)
    // ------------------------------------------------------------------------
    float steepMask = smoothstep(0.14, 0.40, slope + wear * 0.20);
    float sheerCliff = smoothstep(0.32, 0.62, slope);

    vec3 cliffGrad = vec3(0.0);
    vec3 groundGrad = vec3(0.0);

    // A. Cliff rock strata & triplanar fractures (only evaluated on slopes that actually use it)
    if (steepMask > 0.01) {
        float triRock;
        float strataWarp;

        if (dist < 440.0) {
            // Near range: full 3-axis triplanar rock detail + 2-octave geological strata warp
            vec3 absN = abs(baseN);
            vec3 triW = absN * absN * absN * absN;
            triW /= max(triW.x + triW.y + triW.z, 1e-4);

            strataWarp = fbm(worldPos.xz * 0.014, 2) * 18.0 + gradientNoise(worldPos.xz * 0.048) * 4.5;
            float rockYZ = fbmLod(worldPos.yz * vec2(0.14, 0.048), 3, pxFoot * 0.12);
            float rockXY = fbmLod(worldPos.xy * vec2(0.048, 0.14), 3, pxFoot * 0.12);
            float rockXZ = fbmLod(worldPos.xz * 0.075, 2, pxFoot * 0.09);
            float fullTri = rockYZ * triW.x + rockXZ * triW.y + rockXY * triW.z;

            // Smooth blend to single-projection across 340..440 so LOD transition is invisible
            float singleDom = (absN.x > absN.z) ? rockYZ : rockXY;
            triRock = mix(singleDom, fullTri, nearFade);

            // Fast 2D analytic derivatives along the dominant cliff plane (2x faster than 3D noise, crisp strata relief)
            bool xDom = absN.x > absN.z;
            vec2 cliffUV = xDom ? worldPos.yz : worldPos.xy;
            vec3 gCliffMacro = gradientNoiseD(cliffUV * vec2(0.11, 0.34));
            cliffGrad = (xDom ? vec3(0.0, gCliffMacro.y, gCliffMacro.z) : vec3(gCliffMacro.y, gCliffMacro.z, 0.0)) * (0.21 * midFade);
            if (nearFade > 0.01) {
                vec3 gCliffFine = gradientNoiseD(cliffUV * vec2(0.46, 0.84) + vec2(4.1, 9.3));
                cliffGrad += (xDom ? vec3(0.0, gCliffFine.y, gCliffFine.z) : vec3(gCliffFine.y, gCliffFine.z, 0.0)) * (0.16 * nearFade);
            }
        } else {
            // Far terrain: single dominant projection + fewer octaves, zero fine 3D octaves
            vec2 domCoord = (abs(baseN.x) > abs(baseN.z))
                ? worldPos.yz * vec2(0.14, 0.048)
                : worldPos.xy * vec2(0.048, 0.14);
            strataWarp = gradientNoise(worldPos.xz * 0.014) * 18.0;
            if (dist < 1150.0) {
                triRock = fbmLod(domCoord, 2, pxFoot * 0.12);
                vec3 gDom = gradientNoiseD(domCoord * 2.2);
                cliffGrad = ((abs(baseN.x) > abs(baseN.z))
                    ? vec3(0.0, gDom.y, gDom.z)
                    : vec3(gDom.y, gDom.z, 0.0)) * (0.18 * midFade);
            } else {
                triRock = gradientNoise(domCoord) * 0.7;
            }
        }

        float strataMacro = 0.5 + 0.5 * sin((worldPos.y + strataWarp) * 0.36);
        float strataFine = (dist < 440.0)
            ? (0.5 + 0.5 * sin((worldPos.y + strataWarp * 0.65) * 1.45))
            : 0.5;
        float strataLedge = smoothstep(0.22, 0.78, strataMacro) * 0.65 + strataFine * 0.35;

        float lumBase = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
        vec3 rockMineral = mix(vec3(0.16, 0.15, 0.15), vec3(0.38, 0.32, 0.27), clamp(lumBase * 2.1, 0.0, 1.0));
        rockMineral = mix(rockMineral, albedo, 0.58);
        float cliffContrast = mix(0.58, 1.32, clamp(0.46 + 0.54 * triRock, 0.0, 1.0)) * mix(0.72, 1.24, strataLedge);
        vec3 cliffAlbedo = rockMineral * cliffContrast;
        albedo = mix(albedo, cliffAlbedo, steepMask * (0.48 + 0.42 * sheerCliff) * (0.55 + 0.45 * midFade));
    }

    // B. Ground/scree/grass micro-detail (2D analytic noise in mid/near, finest octave near-only, skipped far)
    if (dist < 1150.0 && steepMask < 0.99) {
        float screeBoost = 0.65 + 0.75 * deposit;
        vec3 gGroundMid = gradientNoiseD(worldPos.xz * 0.38 + vec2(1.7, 3.3));
        float groundMicro = gGroundMid.x;
        groundGrad = vec3(gGroundMid.y, 0.0, gGroundMid.z) * (0.19 * midFade);

        if (nearFade > 0.01) {
            vec3 gGroundFine = gradientNoiseD(worldPos.xz * 1.35 + vec2(8.4, 6.2));
            groundMicro = 0.62 * gGroundMid.x + 0.38 * gGroundFine.x;
            groundGrad += vec3(gGroundFine.y, 0.0, gGroundFine.z) * (0.22 * nearFade * screeBoost);
        }

        float groundAlbedoMod = 1.0 + groundMicro * 0.36 * screeBoost * nearFade + gGroundMid.x * 0.14 * midFade;
        albedo *= mix(groundAlbedoMod, 1.0, steepMask * 0.58);
    }

    // Hydraulic flow channels: slightly darker carved wet gravel / drainage tracks
    float flowDarken = smoothstep(0.28, 0.84, flow) * (1.0 - steepMask * 0.4);
    albedo *= mix(1.0, 0.72, flowDarken);

    // Perturb world normal in tangent plane for realistic alpine rock relief (kept physical so grazing cliffs don't blotch)
    vec3 totalGrad = mix(groundGrad, cliffGrad, steepMask);
    // Project perturbation onto tangent plane of baseN so silhouettes stay solid
    totalGrad -= baseN * dot(totalGrad, baseN);
    vec3 N = normalize(baseN + totalGrad);

    // ------------------------------------------------------------------------
    // 2. Warm daylight sun + baked self-shadow + occlusion-modulated cool alpine sky fill
    // ------------------------------------------------------------------------
    float baseNdl = max(dot(baseN, L), 0.0);
    float microNdl = max(dot(N, L), 0.0);
    // Prevent micro-normal perturbation from zeroing out directly lit grazing faces into leopard-spot blotches
    float ndl = mix(baseNdl, microNdl, 0.72);
    float shadowFactor = clamp(sunShadow, 0.0, 1.0);

    // Crisp alpine daylight (~7.5:1 warm sun vs deep cool alpine blue sky fill)
    vec3 sunColor = vec3(3.45, 2.70, 1.88);
    vec3 skyFill = vec3(0.11, 0.25, 0.62);
    vec3 groundBounce = vec3(0.020, 0.028, 0.040);

    // Occlusion mask darkens ambient/sky fill ONLY (never direct sun!) for real crevice & gully depth
    float ao = mix(0.16, 1.0, pow(occ, 1.55));
    vec3 ambient = mix(groundBounce, skyFill, 0.38 + 0.62 * clamp(N.y, 0.0, 1.0)) * ao;

    // Direct sunlit contribution (gated by baked ridge self-shadow map!)
    vec3 direct = sunColor * ndl * shadowFactor;

    // Subtle crisp mineral grazing glint on sunlit fractured slopes & wet flow gullies (zero plastic shine)
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float specPower = mix(20.0, 56.0, flowDarken);
    float specStrength = mix(0.025, 0.14, flowDarken) * (0.5 + 0.5 * steepMask + flowDarken);
    vec3 mineralSpec = sunColor * pow(ndh, specPower) * specStrength * ndl * shadowFactor;

    vec3 col = albedo * (direct + ambient) + mineralSpec;

    // ------------------------------------------------------------------------
    // 3. True cool-blue aerial perspective (haze-free foreground, zero flat peak milk-caps)
    // ------------------------------------------------------------------------
    float fogDist = max(dist - 120.0, 0.0);
    float hFog = heightFog(camPos, rd, fogDist, FOG_HEIGHT_A, FOG_HEIGHT_B);
    float dFog = distanceFog(fogDist, FOG_DIST_DENSITY);
    float fogAmount = clamp(1.0 - (1.0 - hFog) * (1.0 - dFog), 0.0, 0.88);

    float mu = clamp(dot(rd, L), -1.0, 1.0);
    float mie = phaseCornetteShanks(mu, 0.74);
    // Cool Rayleigh alpine blue aerial haze; warm golden Mie scatter stays concentrated near the sun
    vec3 fogColor = vec3(0.24, 0.46, 0.84) + vec3(0.84, 0.65, 0.42) * (0.14 * mie + 0.07 * pow(max(mu, 0.0), 8.0));
    col = mix(col, fogColor, fogAmount);

    col *= TERRAIN_EXPOSURE;
    col = tonemapAgX(col);
    col = linearToSrgb(col);
    col += ditherTPDF(fragCoord, frame);
    return clamp(col, 0.0, 1.0);
}
