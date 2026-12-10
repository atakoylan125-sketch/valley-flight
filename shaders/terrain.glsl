// Valley Flight v1.1 — Balanced alpine terrain shader core (bundled against shader-art-coding)
// Masks (occlusion AO, wear, deposit scree, flow gullies) and baked self-shadows stay active at ALL distances.
// Uses unified analytic-derivative noise (single pass produces both rock/scree albedo & micro-normals) so
// full triplanar rock + fine octaves cover the entire near canyon corridor at ~60 fps without quality loss.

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
    float nearRange,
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

    // Unpack TerraBanana engine masks — ALL masks remain active at EVERY distance
    float occ = clamp(packedMasks.r, 0.0, 1.0);
    float wear = clamp(packedMasks.g, 0.0, 1.0);
    float deposit = clamp(packedMasks.b, 0.0, 1.0);
    float flow = clamp(packedMasks.a, 0.0, 1.0);
    float slope = 1.0 - clamp(baseN.y, 0.0, 1.0);

    // Keep 100% full near detail across the walls flown past (0 .. 0.65*nearRange),
    // then transition smoothly across 0.65*nearRange .. nearRange with zero LOD pop.
    float nearFade = 1.0 - smoothstep(nearRange * 0.65, nearRange, dist);
    float midFade = 1.0 - smoothstep(nearRange * 0.78, max(nearRange * 1.9, 1450.0), dist);

    float steepMask = smoothstep(0.14, 0.40, slope + wear * 0.20);
    float sheerCliff = smoothstep(0.32, 0.62, slope);

    // ------------------------------------------------------------------------
    // 1. Scree (deposit) & wet gullies (flow) — ACTIVE AT EVERY DISTANCE
    // ------------------------------------------------------------------------
    float screeMask = smoothstep(0.10, 0.84, deposit) * (1.0 - steepMask * 0.48);
    float lumInit = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    // Persistent pale mineral talus/scree fan shading readable even on distant valley fans
    vec3 screeMineral = mix(albedo, vec3(0.30, 0.27, 0.24) * (0.68 + 0.64 * lumInit), 0.34);
    albedo = mix(albedo, screeMineral, screeMask * 0.70);

    // Mid-scale 2D ground/scree noise (reused for top-down triplanar axis too -> zero wasted calls!)
    vec3 gGroundMid = gradientNoiseD(worldPos.xz * 0.36 + vec2(1.7, 3.3));
    vec3 groundGrad = vec3(gGroundMid.y, 0.0, gGroundMid.z) * (0.21 * max(midFade, 0.20 * screeMask));

    if (steepMask < 0.98) {
        float screeBoost = 0.70 + 0.85 * deposit;
        float groundMicro = gGroundMid.x;

        // Finest pebble/tuft octave active across the full nearRange
        if (dist < nearRange && nearFade > 0.01) {
            vec3 gGroundFine = gradientNoiseD(worldPos.xz * 1.32 + vec2(8.4, 6.2));
            groundMicro = mix(gGroundMid.x, 0.56 * gGroundMid.x + 0.44 * gGroundFine.x, nearFade);
            groundGrad += vec3(gGroundFine.y, 0.0, gGroundFine.z) * (0.25 * nearFade * screeBoost);
        }

        float groundAlbedoMod = 1.0
            + groundMicro * 0.38 * screeBoost * nearFade
            + gGroundMid.x * (0.18 * midFade + 0.14 * screeMask);
        albedo *= mix(groundAlbedoMod, 1.0, steepMask * 0.54);
    }

    // ------------------------------------------------------------------------
    // 2. Stratified rock & triplanar cliff fix:
    //    Unified analytic-derivative octaves produce BOTH rock albedo AND cliff micro-normals in one pass!
    //    - Within nearRange: full 3-axis triplanar rock + fine fracture octave + warped strata
    //    - Beyond nearRange: single dominant projection + fewer octaves, strata & cliff fix stay active
    // ------------------------------------------------------------------------
    vec3 cliffGrad = vec3(0.0);
    if (steepMask > 0.01) {
        vec3 absN = abs(baseN);
        bool xDom = absN.x > absN.z;
        float triRock;
        float strataWarp = gradientNoise(worldPos.xz * 0.014) * 19.0;

        if (dist < nearRange) {
            vec3 triW = absN * absN * absN * absN;
            triW /= max(triW.x + triW.y + triW.z, 1e-4);

            // Macro horizontal rock strata & crags on BOTH vertical cliff axes (unified albedo + normal)
            vec3 mYZ = gradientNoiseD(worldPos.yz * vec2(0.13, 0.052));
            vec3 mXY = gradientNoiseD(worldPos.xy * vec2(0.052, 0.13));
            float macroTri = mYZ.x * triW.x + gGroundMid.x * triW.y + mXY.x * triW.z;
            float macroDom = xDom ? mYZ.x : mXY.x;

            float wx = triW.x / max(triW.x + triW.z, 1e-4);
            cliffGrad = (vec3(0.0, mYZ.y, mYZ.z) * wx + vec3(mXY.y, mXY.z, 0.0) * (1.0 - wx)) * (0.25 * max(midFade, 0.28));

            float fineTerm = 0.0;
            if (nearFade > 0.01) {
                // Fine fractured rock grain & strata micro-relief (active across the entire nearRange)
                vec3 fYZ = gradientNoiseD(worldPos.yz * vec2(0.42, 0.22) + vec2(4.1, 9.3));
                vec3 fXY = gradientNoiseD(worldPos.xy * vec2(0.22, 0.42) + vec2(4.1, 9.3));
                float fineTri = fYZ.x * triW.x + gGroundMid.x * 0.5 * triW.y + fXY.x * triW.z;
                fineTerm = fineTri * 0.48 * nearFade;
                cliffGrad += (vec3(0.0, fYZ.y, fYZ.z) * wx + vec3(fXY.y, fXY.z, 0.0) * (1.0 - wx)) * (0.19 * nearFade);
                strataWarp += gGroundMid.x * 2.4 * nearFade;
            }
            triRock = mix(macroDom, macroTri, nearFade) + fineTerm;
        } else {
            // Far cliffs: single dominant projection + 1 analytic octave (keeps strata & kills vertical streaks)
            vec2 domCoord = xDom ? worldPos.yz * vec2(0.13, 0.052) : worldPos.xy * vec2(0.052, 0.13);
            vec3 mDom = gradientNoiseD(domCoord);
            triRock = mDom.x;
            if (midFade > 0.01) {
                cliffGrad = (xDom ? vec3(0.0, mDom.y, mDom.z) : vec3(mDom.y, mDom.z, 0.0)) * (0.22 * midFade);
            }
        }

        float strataMacro = 0.5 + 0.5 * sin((worldPos.y + strataWarp) * 0.36);
        float strataFine = (dist < nearRange)
            ? mix(0.5, 0.5 + 0.5 * sin((worldPos.y + strataWarp * 0.65) * 1.45), nearFade)
            : 0.5;
        float strataLedge = smoothstep(0.20, 0.80, strataMacro) * 0.66 + strataFine * 0.34;

        // Replace vertical UV-stretched colour bands on steep cliffs with mineral rock strata at ALL distances
        float lumBase = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
        vec3 rockMineral = mix(vec3(0.16, 0.15, 0.15), vec3(0.38, 0.32, 0.27), clamp(lumBase * 2.1, 0.0, 1.0));
        rockMineral = mix(rockMineral, albedo, 0.56);
        float cliffContrast = mix(0.54, 1.36, clamp(0.48 + 0.52 * triRock, 0.0, 1.0)) * mix(0.70, 1.26, strataLedge);
        vec3 cliffAlbedo = rockMineral * cliffContrast;
        albedo = mix(albedo, cliffAlbedo, steepMask * (0.54 + 0.38 * sheerCliff) * (0.68 + 0.32 * midFade));
    }

    // Hydraulic flow channels (wet carved drainage gullies) — active at EVERY distance
    float flowDarken = smoothstep(0.26, 0.84, flow) * (1.0 - steepMask * 0.38);
    albedo *= mix(1.0, 0.72, flowDarken);

    // Perturb world normal in tangent plane for realistic alpine rock & scree relief
    vec3 totalGrad = mix(groundGrad, cliffGrad, steepMask);
    totalGrad -= baseN * dot(totalGrad, baseN);
    vec3 N = normalize(baseN + totalGrad);

    // ------------------------------------------------------------------------
    // 3. Warm daylight sun + baked self-shadow + occlusion-modulated cool alpine sky fill
    //    (Active at EVERY distance)
    // ------------------------------------------------------------------------
    float baseNdl = max(dot(baseN, L), 0.0);
    float microNdl = max(dot(N, L), 0.0);
    float ndl = mix(baseNdl, microNdl, 0.72);
    float shadowFactor = clamp(sunShadow, 0.0, 1.0);

    vec3 sunColor = vec3(3.45, 2.70, 1.88);
    vec3 skyFill = vec3(0.11, 0.25, 0.62);
    vec3 groundBounce = vec3(0.020, 0.028, 0.040);

    // Occlusion mask darkens ambient/sky fill ONLY (never direct sun!) at every distance
    float ao = mix(0.16, 1.0, pow(occ, 1.55));
    vec3 ambient = mix(groundBounce, skyFill, 0.38 + 0.62 * clamp(N.y, 0.0, 1.0)) * ao;

    vec3 direct = sunColor * ndl * shadowFactor;

    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float specPower = mix(20.0, 56.0, flowDarken);
    float specStrength = mix(0.025, 0.14, flowDarken) * (0.5 + 0.5 * steepMask + flowDarken);
    vec3 mineralSpec = sunColor * pow(ndh, specPower) * specStrength * ndl * shadowFactor;

    vec3 col = albedo * (direct + ambient) + mineralSpec;

    // ------------------------------------------------------------------------
    // 4. True cool-blue aerial perspective (haze-free foreground, zero flat peak milk-caps)
    // ------------------------------------------------------------------------
    float fogDist = max(dist - 120.0, 0.0);
    float hFog = heightFog(camPos, rd, fogDist, FOG_HEIGHT_A, FOG_HEIGHT_B);
    float dFog = distanceFog(fogDist, FOG_DIST_DENSITY);
    float fogAmount = clamp(1.0 - (1.0 - hFog) * (1.0 - dFog), 0.0, 0.88);

    float mu = clamp(dot(rd, L), -1.0, 1.0);
    float mie = phaseCornetteShanks(mu, 0.74);
    vec3 fogColor = vec3(0.24, 0.46, 0.84) + vec3(0.84, 0.65, 0.42) * (0.14 * mie + 0.07 * pow(max(mu, 0.0), 8.0));
    col = mix(col, fogColor, fogAmount);

    col *= TERRAIN_EXPOSURE;
    col = tonemapAgX(col);
    col = linearToSrgb(col);
    col += ditherTPDF(fragCoord, frame);
    return clamp(col, 0.0, 1.0);
}
