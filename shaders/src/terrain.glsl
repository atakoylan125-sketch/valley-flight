// Valley Flight v1.1 — Photorealistic alpine terrain shader core (bundled against shader-art-coding)
// Uses baked directional self-shadow map, packed TerraBanana masks (R=occlusion, G=wear, B=deposit, A=flow),
// triplanar rock strata & micro-normals on steep slopes, distance-faded ground micro-detail,
// warm sun vs cool alpine blue sky fill, and crisp cool-blue aerial perspective.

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
