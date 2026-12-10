// Valley Flight — Terrain shading + atmospheric distance/height fog core (bundled against shader-art-coding)

// Library code below is bundled from shader-skills (MIT): https://github.com/gokayfem/shader-skills
// ---- shader-skills library: common ----
const float PI  = 3.14159265358979;

// ---- shader-skills library: hash ----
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
// Random vec2 in [0,1)^2 for an integer-valued 2D input.
vec2 hash22(vec2 p) {
    ivec2 q = ivec2(floor(p));
    return uintToUnit(pcg3d(uvec3(q.x, q.y, 0x2545u))).xy;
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
const float FOG_HEIGHT_A = 0.00036;
const float FOG_HEIGHT_B = 0.0085;
const float FOG_DIST_DENSITY = 0.00020;

vec3 evalTerrain(
    vec3 albedoSrgb,
    vec3 worldNormal,
    vec3 worldPos,
    vec3 camPos,
    vec3 sunDir,
    float ceilingY,
    vec2 fragCoord,
    int frame
) {
    vec3 albedo = srgbToLinear(albedoSrgb);
    vec3 N = normalize(worldNormal);
    vec3 L = normalize(sunDir);

    vec3 toFrag = worldPos - camPos;
    float dist = length(toFrag);
    vec3 rd = toFrag / max(dist, 1e-4);

    // Crisp alpine sun + cool sky hemisphere fill so normal-mapped ridges pop clearly
    float ndl = max(dot(N, L), 0.0);
    float shadowRelief = max(dot(N, L) * 0.5 + 0.5, 0.0);

    vec3 sunColor = vec3(2.35, 1.96, 1.50);
    vec3 skyFill = vec3(0.24, 0.40, 0.68);
    vec3 groundBounce = vec3(0.10, 0.13, 0.11);

    vec3 ambient = mix(groundBounce, skyFill, 0.5 + 0.5 * N.y);
    vec3 direct = sunColor * ndl;
    vec3 col = albedo * (direct + ambient * (0.45 + 0.40 * shadowRelief));

    // Analytic valley height fog + distance aerial perspective from shader-art-coding
    float hFog = heightFog(camPos, rd, dist, FOG_HEIGHT_A, FOG_HEIGHT_B);
    float dFog = distanceFog(dist, FOG_DIST_DENSITY);
    float fogAmount = clamp(1.0 - (1.0 - hFog) * (1.0 - dFog), 0.0, 0.96);

    float mu = clamp(dot(rd, L), -1.0, 1.0);
    float mie = phaseCornetteShanks(mu, 0.74);
    vec3 fogColor = vec3(0.42, 0.56, 0.74) + vec3(0.95, 0.74, 0.48) * (0.24 * mie + 0.12 * pow(max(mu, 0.0), 6.0));
    col = mix(col, fogColor, fogAmount);

    // Softly blend peaks that pierce near/above the cloud ceiling into cloud mist
    float cloudMist = smoothstep(ceilingY - 38.0, ceilingY + 28.0, worldPos.y);
    vec3 cloudMistCol = vec3(0.76, 0.80, 0.86) + vec3(0.22, 0.16, 0.10) * max(mu, 0.0);
    col = mix(col, cloudMistCol, cloudMist * 0.78);

    col *= TERRAIN_EXPOSURE;
    col = tonemapAgX(col);
    col = linearToSrgb(col);
    col += ditherTPDF(fragCoord, frame);
    return clamp(col, 0.0, 1.0);
}
