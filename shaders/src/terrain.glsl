// Valley Flight v1.1 — Balanced alpine terrain shader core (bundled against shader-art-coding)
// Masks (occlusion AO, wear, deposit scree, flow gullies) and baked self-shadows stay active at ALL distances.
// Uses unified analytic-derivative noise (single pass produces both rock/scree albedo & micro-normals) so
// full triplanar rock + fine octaves cover the entire near canyon corridor at ~60 fps without quality loss.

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
