// Valley Flight — Holographic checkpoint ring shader core (bundled against shader-art-coding)
// Renders both the glowing rim and the semi-transparent filled holographic disc on a single quad/disc
// or 3D ring surface, with soft Fresnel edge, faint scanlines, gentle pulse, pass flash, and missed grey state.

// Library code below is bundled from shader-skills (MIT): https://github.com/gokayfem/shader-skills
// ---- shader-skills library: common ----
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

// ---- shader-skills library: shading ----
// Schlick Fresnel. u is VoH for lights and NoV for environment reflections and rims. f0 = 0.04 for dielectrics (plastic, skin, stone, water ~0.02); for metals f0 = base color.
vec3 fresnelSchlick(float u, vec3 f0) {
    float m = clamp(1.0 - u, 0.0, 1.0);
    float m2 = m * m;
    return f0 + (1.0 - f0) * (m2 * m2 * m);
}
// Rim light from the viewing angle: strongest at silhouettes.
float rimLight(vec3 n, vec3 v, float power) {
    return pow(clamp(1.0 - dot(n, v), 0.0, 1.0), power);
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
// Cosine palette a + b * cos(2 pi (c t + d)). Output is display-like (sRGB-ish), so decode it for albedo. Integer c values loop seamlessly over t in [0,1].
vec3 cosinePalette(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
    return a + b * cos(TAU * (c * t + d));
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

// ---- shader-skills library: post ----
// Triangular-PDF dither of +-1 LSB for 8-bit output. Add AFTER linearToSrgb, right before writing fragColor.
vec3 ditherTPDF(vec2 fragCoord, int frame) {
    vec2 r = hash22(vec2(floor(fragCoord) + 7919.0 * float(frame % 1024)));
    return vec3((r.x + r.y - 1.0) / 255.0);
}

// ---- shader ----
const float RING_EXPOSURE = 1.08;

vec3 adjustSaturation(vec3 c, float s) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return mix(vec3(luma), c, s);
}

// Colourful holographic palette per ring (cyan -> teal -> emerald -> gold -> coral -> magenta -> finish gold)
vec3 evalHoloPalette(float hueT, float isFinish) {
    vec3 palSrgb = cosinePalette(
        hueT,
        vec3(0.55, 0.56, 0.62),
        vec3(0.42, 0.40, 0.36),
        vec3(1.0, 1.0, 1.0),
        vec3(0.00, 0.33, 0.67)
    );
    vec3 col = srgbToLinear(clamp(palSrgb, 0.0, 1.0));
    // Boost vividness slightly so holograms read crisply against bright alpine skies & dark basalt canyons
    col = adjustSaturation(col, 1.25);
    vec3 finishGold = srgbToLinear(vec3(1.0, 0.84, 0.36));
    return mix(col, finishGold, isFinish);
}

// Evaluates holographic ring colour & alpha on a double-sided circular disc of normalized radius r in [0, 1].
// uEmphasis: 1.0 = active next ring, ~0.45 = ring after next, ~0.18 = distant rings
// uMissed:   0.0 = active/upcoming, 1.0 = missed (desaturated grey)
// uPassFlash: 0.0..1.0 flash burst right after passing through
// uFadeOut:   1.0 = visible, 0.0 = faded out after pass
vec4 evalCheckpointRing(
    vec2 localUv,
    vec3 worldNormal,
    vec3 viewDir,
    float hueT,
    float isFinish,
    float emphasis,
    float missed,
    float passFlash,
    float fadeOut,
    float time,
    vec2 fragCoord,
    int frame
) {
    vec2 p = localUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) return vec4(0.0);

    float angle = atan(p.y, p.x);
    vec3 N = normalize(worldNormal);
    vec3 V = normalize(viewDir);

    // Soft Fresnel grazing edge (works on both front and back faces of the holographic disc)
    float ndv = abs(dot(N, V));
    float fresnel = clamp(fresnelSchlick(ndv, vec3(0.12)).r, 0.0, 1.0);
    float edgeRim = rimLight(N * sign(dot(N, V) + 1e-5), V, 2.2);

    // Crisp outer glowing rim + delicate inner reticle ring
    float outerRim = exp(-pow((r - 0.90) / 0.052, 2.0));
    float coreRim  = exp(-pow((r - 0.90) / 0.018, 2.0));
    float innerReticle = exp(-pow((r - 0.78) / 0.014, 2.0)) * 0.45;
    float outerEdgeMask = 1.0 - smoothstep(0.955, 1.0, r);

    // Subtle rotating angular dashes along the inner reticle for holographic precision
    float rotAngle = angle + time * (0.45 + 0.35 * isFinish);
    float ticks = smoothstep(0.15, 0.85, 0.5 + 0.5 * sin(rotAngle * 12.0));
    float reticle = innerReticle * (0.35 + 0.65 * ticks);

    // Semi-transparent holographic inner disc with readable horizontal scanlines & subtle shimmer
    float insideDisc = 1.0 - smoothstep(0.88, 0.93, r);
    float scanWave = 0.5 + 0.5 * sin(p.y * 58.0 - time * 4.5);
    float scanlines = mix(0.62, 1.0, scanWave);
    float energyNoise = fbm(p * 3.2 + vec2(0.0, -time * 0.45), 3);
    float radialGlow = mix(0.28, 0.85, pow(clamp(r / 0.90, 0.0, 1.0), 1.8));
    float discFill = insideDisc * radialGlow * scanlines * (0.82 + 0.36 * energyNoise);

    // Gentle rhythmic pulse (stronger on the active next ring)
    float pulseSpeed = mix(2.0, 3.6, emphasis);
    float pulse = 1.0 + (0.05 + 0.08 * emphasis) * sin(time * pulseSpeed - r * 3.0);

    // Base holographic colour
    vec3 baseCol = evalHoloPalette(hueT, isFinish);
    vec3 missedGrey = vec3(0.32, 0.35, 0.39);
    vec3 col = mix(baseCol, missedGrey, missed);

    // Keep rich hologram hue on near rings instead of blowing out to flat white
    float satLevel = mix(0.70, 1.18, emphasis) * (1.0 - missed * 0.92);
    col = adjustSaturation(col, satLevel);

    // Controlled luminous rim (saturated halo + crisp coloured core, never clipped solid white)
    vec3 rimTint = mix(col, vec3(1.0, 0.98, 0.95), 0.18);
    float rimEnergy = (outerRim * 0.92 + coreRim * 0.95 + reticle * 0.55) * (0.72 + 0.48 * fresnel + 0.32 * edgeRim);
    float discEnergy = discFill * (0.34 + 0.45 * fresnel);

    float brightness = mix(0.32, 0.96, emphasis) * (1.0 - missed * 0.55) * pulse;
    vec3 hdr = (col * discEnergy + rimTint * rimEnergy) * brightness;

    // Bright white-gold flash upon flying through
    vec3 flashCol = mix(vec3(1.0, 0.97, 0.88), rimTint, 0.35);
    hdr += flashCol * (outerRim * 1.8 + insideDisc * 1.1) * passFlash * 2.0;

    // Final alpha: crisp glowing coloured rim + airy semi-transparent interior disc
    float rimAlpha = clamp(outerRim * 0.86 + coreRim * 0.92 + reticle * 0.52, 0.0, 1.0);
    float discAlpha = clamp(discFill * (0.20 + 0.24 * fresnel) * (0.55 + 0.45 * emphasis), 0.0, 0.46);
    float baseAlpha = max(rimAlpha * mix(0.32, 0.92, emphasis), discAlpha);
    baseAlpha = mix(baseAlpha, baseAlpha * 0.52, missed);
    baseAlpha = max(baseAlpha, (outerRim + insideDisc * 0.65) * passFlash);
    float finalAlpha = clamp(baseAlpha * outerEdgeMask * fadeOut, 0.0, 0.98);

    // Tone-map into the scene's unified AgX sRGB pipeline
    vec3 displayCol = tonemapAgX(hdr * RING_EXPOSURE);
    displayCol = linearToSrgb(displayCol);
    displayCol += ditherTPDF(fragCoord, frame);

    return vec4(clamp(displayCol, 0.0, 1.0), finalAlpha);
}
