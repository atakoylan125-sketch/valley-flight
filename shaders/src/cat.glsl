// Valley Flight — Sculptural SDF Flying Tabby Cat shader core (bundled against shader-art-coding)
// Local space: nose toward -Z, tail toward +Z, up +Y, right +X.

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
