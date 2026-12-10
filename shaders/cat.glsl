// Valley Flight — Sculptural SDF Flying Tabby Cat shader core (bundled against shader-art-coding)
// Local space: nose toward -Z, tail toward +Z, up +Y, right +X.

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

// ---- shader-skills library: sdf3d ----
// Sphere of radius r.
float sdSphere(vec3 p, float r) { return length(p) - r; }
// Capsule: segment a-b swept by radius r.
float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
    vec3 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h) - r;
}
// Round cone: sphere r1 at y = 0 smoothly hulled with sphere r2 at y = h.
float sdRoundCone(vec3 p, float r1, float r2, float h) {
    float b = (r1 - r2) / h;
    float a = sqrt(1.0 - b * b);
    vec2 q = vec2(length(p.xz), p.y);
    float k = dot(q, vec2(-b, a));
    if (k < 0.0) return length(q) - r1;
    if (k > a * h) return length(q - vec2(0.0, h)) - r2;
    return dot(q, vec2(a, b)) - r1;
}
// Ellipsoid with semi-axes r. A fast approximation: the zero set is exact and the field is a bound outside for aspect ratios up to about 2:1. Inside, and for more stretched ellipsoids, the gradient exceeds 1 (measured: 2.5 at 4:1). March with stepScale 0.7-0.8 there, or build long shapes from sdCapsule / sdRoundCone instead.
float sdEllipsoid(vec3 p, vec3 r) {
    float k0 = length(p / r);
    float k1 = length(p / (r * r));
    if (k1 < 1e-8) return -min(r.x, min(r.y, r.z));
    return k0 * (k0 - 1.0) / k1;
}

// ---- shader-skills library: operators ----
// Smooth union (polynomial, C1). Blends where |a - b| < k, with a max bulge of k/4.
float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
// Smooth intersection, the mirror of smin.
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
// Smooth subtraction: a with b carved out, with filleted edges.
float smoothSubtract(float a, float b, float k) { return smax(a, -b, k); }
// Smooth union with a C2 (cubic) transition, so specular highlights and normals have no visible seam. Blends where |a - b| < k, with a max bulge of k/6.
float sminCubic(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0) / k;
    return min(a, b) - h * h * h * k * (1.0 / 6.0);
}

// ---- shader-skills library: intersect ----
// Ray vs axis-aligned box centered at the origin with half-extents b (slab method). Returns vec2(tNear, tFar), or vec2(-1) on a miss. Works when the ray starts inside (tNear < 0 < tFar).
vec2 iBox(vec3 ro, vec3 rd, vec3 b) {
    vec3 m = 1.0 / rd;
    vec3 n = m * ro;
    vec3 k = abs(m) * b;
    vec3 t1 = -n - k;
    vec3 t2 = -n + k;
    float tN = max(max(t1.x, t1.y), t1.z);
    float tF = min(min(t2.x, t2.y), t2.z);
    if (tN > tF || tF < 0.0) return vec2(-1.0);
    return vec2(tN, tF);
}

// ---- shader-skills library: shading ----
// Schlick Fresnel. u is VoH for lights and NoV for environment reflections and rims. f0 = 0.04 for dielectrics (plastic, skin, stone, water ~0.02); for metals f0 = base color.
vec3 fresnelSchlick(float u, vec3 f0) {
    float m = clamp(1.0 - u, 0.0, 1.0);
    float m2 = m * m;
    return f0 + (1.0 - f0) * (m2 * m2 * m);
}
// GGX / Trowbridge-Reitz normal distribution. alpha = roughness^2.
float distributionGGX(float NoH, float alpha) {
    float a2 = alpha * alpha;
    float d = NoH * NoH * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}
// Height-correlated Smith visibility. Already contains the 1 / (4 NoL NoV) term.
float visibilitySmithGGX(float NoV, float NoL, float alpha) {
    float a2 = alpha * alpha;
    float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
    float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
    return 0.5 / max(gv + gl, 1e-6);
}
// Microfacet specular for one light: pi * D * V * F * NoL (artist units). roughness is perceptual, in [0,1].
vec3 specularGGX(vec3 n, vec3 v, vec3 l, float roughness, vec3 f0) {
    vec3 h = normalize(v + l);
    float NoL = clamp(dot(n, l), 0.0, 1.0);
    float NoV = max(dot(n, v), 1e-4);
    float NoH = clamp(dot(n, h), 0.0, 1.0);
    float VoH = clamp(dot(v, h), 0.0, 1.0);
    float alpha = max(roughness, 0.045);
    alpha *= alpha;
    return PI * distributionGGX(NoH, alpha) * visibilitySmithGGX(NoV, NoL, alpha) * fresnelSchlick(VoH, f0) * NoL;
}
// Complete metallic-roughness shading for one light (diffuse + specular, NoL included, artist units). Multiply by light color and shadow. Keep albedo around 0.05-0.7 (linear); brighten lights, not albedo.
vec3 shadePBR(vec3 n, vec3 v, vec3 l, vec3 albedo, float roughness, float metallic) {
    vec3 f0 = mix(vec3(0.04), albedo, metallic);
    float NoL = clamp(dot(n, l), 0.0, 1.0);
    vec3 F = fresnelSchlick(max(dot(n, v), 0.0), f0);
    vec3 diffuse = albedo * (1.0 - metallic) * (1.0 - F) * NoL;
    return diffuse + specularGGX(n, v, l, roughness, f0);
}
// Energy-conserving wrap diffuse: light wraps past the terminator by w (0 = Lambert, 0.5 = soft).
float wrapDiffuse(vec3 n, vec3 l, float w) {
    return max((dot(n, l) + w) / ((1.0 + w) * (1.0 + w)), 0.0);
}
// Hemisphere light: sky color from above blended to ground color from below.
vec3 hemisphereLight(vec3 n, vec3 skyColor, vec3 groundColor) {
    return mix(groundColor, skyColor, 0.5 + 0.5 * n.y);
}
// Fast translucency (Barre-Brisebois and Bouchard 2011): light passing through thin parts, seen from the back. distortion bends the light along the normal (0.2-0.5). thickness is 0 (thin) .. 1 (thick); see sdfThickness.
float translucency(vec3 n, vec3 v, vec3 l, float distortion, float power, float thickness) {
    vec3 h = normalize(l + n * distortion);
    return pow(clamp(dot(v, -h), 0.0, 1.0), power) * (1.0 - thickness);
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
// Distance fog amount (0 = clear, 1 = fully fogged) for distance t.
float distanceFog(float t, float density) { return 1.0 - exp(-t * density); }

// ---- shader-skills library: post ----
// Triangular-PDF dither of +-1 LSB for 8-bit output. Add AFTER linearToSrgb, right before writing fragColor.
vec3 ditherTPDF(vec2 fragCoord, int frame) {
    vec2 r = hash22(vec2(floor(fragCoord) + 7919.0 * float(frame % 1024)));
    return vec3((r.x + r.y - 1.0) / 255.0);
}

// ---- shader ----
const float CAT_EXPOSURE = 1.12;
const vec3 CAT_BOX_CENTER = vec3(0.0, 0.12, 0.52);
const vec3 CAT_BOX_HALF = vec3(1.25, 1.05, 3.95);

// Helper: tapered capsule between arbitrary 3D points a -> b with radii r1 -> r2 using sdRoundCone
float sdTaperedLimb(vec3 p, vec3 a, vec3 b, float r1, float r2) {
    vec3 ba = b - a;
    float h = length(ba);
    if (h < 1e-5) return sdSphere(p - a, max(r1, r2));
    vec3 yAxis = ba / h;
    vec3 ref = (abs(yAxis.y) < 0.92) ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 xAxis = normalize(cross(ref, yAxis));
    vec3 zAxis = cross(xAxis, yAxis);
    vec3 q = p - a;
    vec3 local = vec3(dot(q, xAxis), dot(q, yAxis), dot(q, zAxis));
    return sdRoundCone(local, r1, r2, h);
}

// Tail centerline at normalized arc parameter s in [0, 1]
vec3 catTailPoint(float s, float time, float tailLag) {
    float z = 1.02 + s * 2.48;
    float waveY = 0.085 * sin(s * 3.9 - time * 3.2) * s + 0.10 * s - 0.04 * s * s;
    float waveX = 0.055 * sin(s * 3.1 - time * 2.5 + 0.6) * s + tailLag * s * s * 0.95;
    return vec3(waveX, 0.12 + waveY, z);
}

// Returns vec2(distance, partHint) where partHint tags ears (~1.0) vs tail (~2.0) vs body (0.0)
vec2 mapCatParts(vec3 p, float time, float tailLag) {
    // Very subtle breathing & ear wind flutter
    float breath = sin(time * 2.1) * 0.018;
    float earFlutter = sin(time * 5.4) * 0.024 + sin(time * 8.9 + 1.1) * 0.012;

    // 1. Sleek feline torso: muscular ribcage, slender pinched waist, sculpted haunches
    float dChest = sdEllipsoid(p - vec3(0.0, 0.04 + breath * 0.3, -0.56), vec3(0.41 + breath, 0.36 + breath, 0.64));
    float dWaist = sdCapsule(p, vec3(0.0, 0.07, -0.34), vec3(0.0, 0.04, 0.56), 0.285);
    float dHips  = sdEllipsoid(p - vec3(0.0, 0.02, 0.72), vec3(0.38, 0.32, 0.50));
    float dBody  = sminCubic(dChest, dWaist, 0.22);
    dBody = sminCubic(dBody, dHips, 0.22);

    // Subtle shoulder blades & spine contour visible from chase camera
    vec3 qSym = vec3(abs(p.x), p.y, p.z);
    float dShoulder = sdEllipsoid(qSym - vec3(0.22, 0.16, -0.76), vec3(0.18, 0.15, 0.30));
    dBody = sminCubic(dBody, dShoulder, 0.14);

    // 2. Graceful neck & sculpted feline head (slightly raised for serene forward profile)
    float dNeck = sdTaperedLimb(p, vec3(0.0, 0.12, -0.94), vec3(0.0, 0.30, -1.36), 0.26, 0.22);
    float dCranium = sdEllipsoid(p - vec3(0.0, 0.35, -1.56), vec3(0.37, 0.31, 0.35));
    float dCheeks = sdEllipsoid(qSym - vec3(0.16, 0.27, -1.62), vec3(0.22, 0.18, 0.22));
    float dMuzzle = sdEllipsoid(p - vec3(0.0, 0.26, -1.89), vec3(0.175, 0.125, 0.165));
    float dChin = sdSphere(p - vec3(0.0, 0.195, -1.86), 0.085);

    float dHead = sminCubic(dCranium, dCheeks, 0.10);
    dHead = sminCubic(dHead, dMuzzle, 0.085);
    dHead = sminCubic(dHead, dChin, 0.06);
    dBody = sminCubic(dBody, dNeck, 0.15);
    dBody = sminCubic(dBody, dHead, 0.11);

    // 3. Flattened-back aerodynamic ears (crisp pointed silhouette from behind!)
    vec3 earBase = vec3(0.22, 0.49, -1.48);
    vec3 earTip  = vec3(0.47, 0.77 + earFlutter, -1.14 + earFlutter * 0.5);
    // Slightly flatten ear thickness along the ear's forward-normal axis for sculpted cat pinnae
    vec3 eAxis = normalize(earTip - earBase);
    vec3 eSide = normalize(cross(eAxis, vec3(0.0, 0.0, 1.0)));
    vec3 eFlat = normalize(cross(eSide, eAxis));
    vec3 qe = qSym - earBase;
    vec3 earLocal = vec3(dot(qe, eSide), dot(qe, eAxis), dot(qe, eFlat) * 1.55);
    float dEarOuter = sdRoundCone(earLocal, 0.145, 0.022, length(earTip - earBase)) / 1.55;
    // Subtle inner ear hollow facing slightly forward-outward
    float dEarHollow = sdEllipsoid(earLocal - vec3(0.0, 0.16, -0.095), vec3(0.075, 0.16, 0.075)) / 1.55;
    float dEar = smoothSubtract(dEarOuter, dEarHollow, 0.02);

    vec2 res = vec2(dBody, 0.0);
    float dBodyEar = sminCubic(res.x, dEar, 0.055);
    float earWeight = clamp((res.x - dEar) * 6.0 + 0.5, 0.0, 1.0);
    res = vec2(dBodyEar, mix(res.y, 1.0, earWeight));

    // 4. Front legs stretched forward ("superman" glide) — subtly spread so white paws read from behind
    float dFrontUpper = sdTaperedLimb(qSym, vec3(0.27, -0.03, -0.84), vec3(0.39, 0.01, -1.66), 0.155, 0.112);
    float dFrontLower = sdTaperedLimb(qSym, vec3(0.39, 0.01, -1.66), vec3(0.36, 0.04, -2.44), 0.108, 0.082);
    float dFrontPaw   = sdEllipsoid(qSym - vec3(0.36, 0.03, -2.52), vec3(0.118, 0.072, 0.165));
    float dFrontLeg   = sminCubic(dFrontUpper, dFrontLower, 0.08);
    dFrontLeg = sminCubic(dFrontLeg, dFrontPaw, 0.05);
    res.x = sminCubic(res.x, dFrontLeg, 0.13);

    // 5. Hind legs stretched back aerodynamically — spread gently to frame the tail from behind
    float dThigh = sdTaperedLimb(qSym, vec3(0.26, -0.01, 0.72), vec3(0.41, -0.04, 1.42), 0.195, 0.118);
    float dShin  = sdTaperedLimb(qSym, vec3(0.41, -0.04, 1.42), vec3(0.39, -0.02, 2.20), 0.112, 0.080);
    float dHindPaw = sdEllipsoid(qSym - vec3(0.39, -0.03, 2.30), vec3(0.115, 0.068, 0.175));
    float dHindLeg = sminCubic(dThigh, dShin, 0.08);
    dHindLeg = sminCubic(dHindLeg, dHindPaw, 0.05);
    res.x = sminCubic(res.x, dHindLeg, 0.14);

    // 6. Plush streaming tabby tail (5 smooth segments with wind wave & turn lag)
    vec3 t0 = catTailPoint(0.00, time, tailLag);
    vec3 t1 = catTailPoint(0.25, time, tailLag);
    vec3 t2 = catTailPoint(0.50, time, tailLag);
    vec3 t3 = catTailPoint(0.75, time, tailLag);
    vec3 t4 = catTailPoint(1.00, time, tailLag);

    float dTail = sdTaperedLimb(p, t0, t1, 0.118, 0.108);
    dTail = sminCubic(dTail, sdTaperedLimb(p, t1, t2, 0.108, 0.098), 0.06);
    dTail = sminCubic(dTail, sdTaperedLimb(p, t2, t3, 0.098, 0.088), 0.06);
    dTail = sminCubic(dTail, sdTaperedLimb(p, t3, t4, 0.088, 0.072), 0.06);

    float dAll = sminCubic(res.x, dTail, 0.11);
    float tailWeight = clamp((res.x - dTail) * 8.0 + 0.5, 0.0, 1.0);
    res = vec2(dAll, mix(res.y, 2.0, tailWeight));

    return res;
}

float mapCat(vec3 p, float time, float tailLag) {
    return mapCatParts(p, time, tailLag).x;
}

vec3 calcCatNormal(vec3 p, float time, float tailLag) {
    const float e = 0.0028;
    const vec2 k = vec2(1.0, -1.0);
    return normalize(
        k.xyy * mapCat(p + k.xyy * e, time, tailLag) +
        k.yyx * mapCat(p + k.yyx * e, time, tailLag) +
        k.yxy * mapCat(p + k.yxy * e, time, tailLag) +
        k.xxx * mapCat(p + k.xxx * e, time, tailLag)
    );
}

// Fast 3-tap local self-AO for sculptural depth under limbs, chin, and ears
float calcCatAO(vec3 p, vec3 n, float time, float tailLag) {
    float occ = 0.0;
    float sca = 1.0;
    for (int i = 0; i < 3; i++) {
        float h = 0.04 + 0.12 * float(i);
        float d = mapCat(p + n * h, time, tailLag);
        occ += (h - d) * sca;
        sca *= 0.62;
    }
    return clamp(1.0 - 2.1 * occ, 0.25, 1.0);
}

// Orange-and-white tabby coat color + wind-swept fine fur micro-variation
vec3 evalCatAlbedo(vec3 p, vec3 localN, float partHint, float furGrain, float tailLag) {
    vec3 gingerBase   = srgbToLinear(vec3(0.83, 0.44, 0.16));
    vec3 gingerLight  = srgbToLinear(vec3(0.91, 0.60, 0.30));
    vec3 tabbyDark    = srgbToLinear(vec3(0.45, 0.19, 0.07));
    vec3 furWhite     = srgbToLinear(vec3(0.95, 0.93, 0.88));
    vec3 earInnerTint = srgbToLinear(vec3(0.82, 0.56, 0.48));

    // Organic fur-tuft breakup along color borders
    float edgeNoise = (fbm(p * 8.5 + vec3(1.3, 4.1, 2.7), 3, 2.0, 0.5) - 0.5) * 0.14;
    float coatMacro = fbm(p * 3.4 + vec3(2.1, 0.7, 5.2), 3, 2.0, 0.5);

    // Base ginger coat: slightly richer on the back, softer cream-ginger on flanks
    float dorsalMask = smoothstep(-0.12, 0.45, localN.y);
    vec3 col = mix(gingerLight, gingerBase, 0.35 + 0.65 * dorsalMask);
    col = mix(col, gingerLight, coatMacro * 0.22);

    // Soft mackerel tabby stripes across the back, flanks, and crown
    float warp = (fbm(p * 4.2 + vec3(0.0, 3.1, 1.7), 3, 2.0, 0.5) - 0.5) * 1.15;
    float ribPhase = p.z * 7.6 + abs(p.x) * 2.6 + warp;
    float ribStripes = smoothstep(0.28, 0.84, 0.5 + 0.5 * sin(ribPhase));
    // Soft darker dorsal stripe running down the spine
    float spineBand = (1.0 - smoothstep(0.06, 0.26, abs(p.x) + edgeNoise * 0.4)) * smoothstep(0.15, 0.65, localN.y);
    float bodyStripeMask = max(ribStripes * 0.65, spineBand * 0.82) * smoothstep(-0.35, 0.25, p.y + 0.15);
    // Keep stripes stronger on torso & crown, softer on muzzle
    bodyStripeMask *= smoothstep(-1.95, -1.35, p.z);
    col = mix(col, tabbyDark, bodyStripeMask * 0.68);

    // Classic tabby rings along the streaming tail
    float isTail = smoothstep(1.35, 1.85, partHint);
    if (isTail > 0.01) {
        float sTail = clamp((p.z - 1.02) / 2.48, 0.0, 1.0);
        float ringWave = 0.5 + 0.5 * sin(sTail * 25.0 + warp * 0.9);
        float rings = smoothstep(0.32, 0.82, ringWave);
        vec3 tailCol = mix(gingerBase, tabbyDark, rings * 0.78);
        // Subtle creamy underside on tail
        tailCol = mix(tailCol, gingerLight, (1.0 - smoothstep(-0.6, 0.2, localN.y)) * 0.35);
        col = mix(col, tailCol, isTail);
    }

    // Soft warm inner ear shading on ear pinnae
    float isEar = (1.0 - smoothstep(1.2, 1.6, partHint)) * smoothstep(0.45, 0.85, partHint);
    if (isEar > 0.01) {
        float innerFace = 1.0 - smoothstep(-0.65, -0.15, localN.z);
        col = mix(col, earInnerTint, isEar * innerFace * 0.65);
    }

    // White chest, throat, belly & lower muzzle
    float chestZone = (1.0 - smoothstep(-1.55, -1.15, p.z)) * smoothstep(-2.05, -1.70, p.z);
    float whiteBellyY = mix(-0.08, 0.13, chestZone) + edgeNoise;
    float whiteUnder = (1.0 - smoothstep(whiteBellyY - 0.11, whiteBellyY + 0.09, p.y))
                     * (1.0 - smoothstep(0.28, 0.44, abs(p.x) + edgeNoise * 0.5))
                     * (1.0 - isTail);
    // Keep white bib cleanly on front of chest & throat
    float whiteBib = (1.0 - smoothstep(-0.02, 0.19, p.y + edgeNoise * 0.6))
                   * (1.0 - smoothstep(-1.15, -0.75, p.z))
                   * smoothstep(-1.98, -1.82, p.z)
                   * (1.0 - smoothstep(0.22, 0.36, abs(p.x)));
    float whiteMask = clamp(max(whiteUnder, whiteBib), 0.0, 1.0);

    // White socks on all four outstretched paws
    float frontPawWhite = (1.0 - smoothstep(-2.12 + edgeNoise * 0.5, -1.92 + edgeNoise * 0.5, p.z));
    float hindPawWhite  = smoothstep(1.86 + edgeNoise * 0.5, 2.06 + edgeNoise * 0.5, p.z) * (1.0 - isTail);
    whiteMask = clamp(max(whiteMask, max(frontPawWhite, hindPawWhite)), 0.0, 1.0);

    col = mix(col, furWhite, whiteMask);

    // Fine wind-swept fur strand micro-contrast
    col *= (0.89 + 0.22 * furGrain);
    return col;
}

struct CatHit {
    bool hit;
    vec3 localPos;
    vec3 color;
};

CatHit evalFlyingCat(
    vec3 localRo,
    vec3 localRd,
    mat3 modelRot,
    vec3 worldCamPos,
    vec3 worldSunDir,
    vec3 worldOrigin,
    float time,
    float tailLag,
    vec2 fragCoord,
    int frame
) {
    CatHit outHit;
    outHit.hit = false;
    outHit.localPos = vec3(0.0);
    outHit.color = vec3(0.0);

    vec2 boxT = iBox(localRo - CAT_BOX_CENTER, localRd, CAT_BOX_HALF);
    if (boxT.y < 0.0) return outHit;

    float t = max(boxT.x, 0.0);
    float tMax = boxT.y;
    bool found = false;

    for (int i = 0; i < 64; i++) {
        vec3 p = localRo + localRd * t;
        float d = mapCat(p, time, tailLag);
        if (d < 0.0025) {
            found = true;
            break;
        }
        t += d * 0.84;
        if (t > tMax) break;
    }

    if (!found) return outHit;

    vec3 p = localRo + localRd * t;
    vec2 parts = mapCatParts(p, time, tailLag);
    vec3 localN = calcCatNormal(p, time, tailLag);

    // Fine wind-swept fur normal perturbation & strand grain (breaks smooth clay/plastic look)
    vec3 furCoord = vec3(p.x * 34.0, p.y * 34.0, p.z * 13.0);
    vec4 furG1 = gradientNoiseD(furCoord);
    vec4 furG2 = gradientNoiseD(furCoord * 2.15 + vec3(7.3, 2.9, 5.1));
    float furGrain = clamp(0.5 + 0.35 * furG1.x + 0.18 * furG2.x, 0.0, 1.0);
    vec3 furGrad = furG1.yzw * vec3(1.0, 1.0, 0.45) + furG2.yzw * vec3(0.5, 0.5, 0.25);
    // Project fur gradient onto tangent plane so silhouette stays clean
    furGrad -= localN * dot(furGrad, localN);
    vec3 perturbedLocalN = normalize(localN + furGrad * 0.13);

    vec3 albedo = evalCatAlbedo(p, localN, parts.y, furGrain, tailLag);
    float ao = calcCatAO(p, localN, time, tailLag);

    // Transform normal & view into world space so lighting matches the mountain sun & alpine sky
    vec3 N = normalize(modelRot * perturbedLocalN);
    vec3 V = normalize(-(modelRot * localRd));
    vec3 L = normalize(worldSunDir);

    // Matte-velvet fur shading via shader-art-coding PBR + wrap diffuse + hemisphere + sun rim
    float roughness = mix(0.88, 0.74, furGrain);
    vec3 sunColor = vec3(2.35, 1.96, 1.50);
    vec3 skyFill = vec3(0.32, 0.46, 0.72);
    vec3 groundBounce = vec3(0.16, 0.18, 0.15);

    vec3 pbrDirect = shadePBR(N, V, L, albedo, roughness, 0.0);
    // Soft wrap-diffuse fur scattering past the terminator
    float furWrap = wrapDiffuse(N, L, 0.42);
    vec3 direct = sunColor * (pbrDirect * 0.72 + albedo * furWrap * 0.52);

    // Alpine hemisphere ambient with local self-AO
    vec3 ambient = albedo * hemisphereLight(N, skyFill, groundBounce) * 0.75 * ao;

    // Warm sunlit fur rim halo (grazing backscatter on silhouette)
    float sunAlign = 0.35 + 0.65 * clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
    float rim = rimLight(N, V, 2.6);
    vec3 rimCol = mix(albedo, vec3(1.0, 0.86, 0.68), 0.55) * sunColor * rim * sunAlign * 0.48 * ao;

    // Subtle warm backlit translucency on the thin cat ears
    float isEar = (1.0 - smoothstep(1.2, 1.6, parts.y)) * smoothstep(0.45, 0.85, parts.y);
    float earBacklit = translucency(N, V, L, 0.35, 3.0, 0.25) * isEar;
    vec3 earGlow = srgbToLinear(vec3(0.95, 0.48, 0.30)) * sunColor * earBacklit * 0.45;

    vec3 col = direct + ambient + rimCol + earGlow;

    // Subtle distance atmospheric consistency with terrain shader
    float dist = length(worldOrigin - worldCamPos);
    float dFog = distanceFog(dist, 0.00020);
    vec3 fogColor = vec3(0.42, 0.56, 0.74);
    col = mix(col, fogColor, dFog * 0.5);

    col *= CAT_EXPOSURE;
    col = tonemapAgX(col);
    col = linearToSrgb(col);
    col += ditherTPDF(fragCoord, frame);

    outHit.hit = true;
    outHit.localPos = p;
    outHit.color = clamp(col, 0.0, 1.0);
    return outHit;
}
