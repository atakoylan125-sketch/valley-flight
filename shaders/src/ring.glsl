// Valley Flight — Holographic checkpoint ring shader core (bundled against shader-art-coding)
// Renders both the glowing rim and the semi-transparent filled holographic disc on a single quad/disc
// or 3D ring surface, with soft Fresnel edge, faint scanlines, gentle pulse, pass flash, and missed grey state.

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
