// Valley Flight — Volumetric cloud ceiling shader core (bundled against shader-art-coding)

const float CLOUD_EXPOSURE = 1.08;
const float CLOUD_SCALE = 0.00145;
const float CLOUD_DETAIL_SCALE = 0.0042;
const float CLOUD_EXTINCTION = 0.026;
const float CLOUD_COVERAGE = 0.60;
const float CLOUD_FOG_DENSITY = 0.00038;

float sampleCloudDensity(vec3 p, float ceilingY, float thickness, float time) {
    float hFrac = clamp((p.y - ceilingY) / max(thickness, 1.0), 0.0, 1.0);
    // Rounded cumulus underside and soft upper taper
    float heightProfile = smoothstep(0.0, 0.22, hFrac) * (1.0 - smoothstep(0.58, 1.0, hFrac));

    vec2 wind = vec2(time * 9.5, time * 4.0);
    vec2 q = (p.xz + wind) * CLOUD_SCALE;

    // Billowy macro lobes + lighter detail erosion
    float macro = billowFbm(q, 3);
    float detail = fbm(q * (CLOUD_DETAIL_SCALE / CLOUD_SCALE) - vec2(time * 0.015, -time * 0.008), 3);

    // Combine into a readable, dramatic overcast-to-broken alpine cloud ceiling
    float base = mix(macro, detail, 0.34);
    float d = smoothstep(1.0 - CLOUD_COVERAGE, 0.96, base + 0.28);
    // Keep a subtle thin veil everywhere so the ceiling boundary is always legible
    d = max(d, 0.18 * smoothstep(0.15, 0.75, macro));
    return d * heightProfile;
}

vec4 evalCloudCeiling(
    vec3 camPos,
    vec3 worldPos,
    vec3 sunDir,
    float ceilingY,
    float thickness,
    float time,
    float proximity,
    vec2 fragCoord,
    int frame
) {
    vec3 toFrag = worldPos - camPos;
    float dist = length(toFrag);
    vec3 rd = toFrag / max(dist, 1e-4);
    vec3 sDir = normalize(sunDir);

    // March through the cloud ceiling slab starting at the plane hit
    const int STEPS = 7;
    float sinEl = max(abs(rd.y), 0.16);
    float marchDist = min(thickness / sinEl, thickness * 4.2);
    float ds = marchDist / float(STEPS);

    float mu = clamp(dot(rd, sDir), -1.0, 1.0);
    float phase = phaseDualHG(mu, 0.72, -0.22, 0.65);

    vec3 sunLight = vec3(2.05, 1.70, 1.28);
    vec3 skyAmbient = vec3(0.46, 0.58, 0.76);
    vec3 groundBounce = vec3(0.24, 0.29, 0.28);

    // Gentle static sub-step jitter removes banding without temporal speckle grain
    float jitter = 0.25 + 0.5 * hash12(fragCoord);

    vec3 radiance = vec3(0.0);
    vec3 transmittance = vec3(1.0);

    for (int i = 0; i < STEPS; i++) {
        float t = (float(i) + jitter) * ds;
        vec3 p = worldPos + rd * t;
        float dens = sampleCloudDensity(p, ceilingY, thickness, time);
        if (dens > 0.001) {
            // Single directional shadow tap toward the sun for lit tops & brooding undersides
            vec3 pSun = p + sDir * (thickness * 0.42);
            float densSun = sampleCloudDensity(pSun, ceilingY, thickness, time);
            float sunOpticalDepth = densSun * thickness * CLOUD_EXTINCTION * 1.45;
            float directAtten = exp(-sunOpticalDepth) + 0.55 * beerPowder(sunOpticalDepth);

            float hFrac = clamp((p.y - ceilingY) / max(thickness, 1.0), 0.0, 1.0);
            vec3 ambient = mix(groundBounce, skyAmbient, 0.25 + 0.75 * hFrac);
            vec3 inScatter = dens * CLOUD_EXTINCTION * (sunLight * directAtten * (0.35 + 3.2 * phase) + ambient * 0.85);

            volumeStep(radiance, transmittance, vec3(dens * CLOUD_EXTINCTION), inScatter, ds);
            if (transmittance.r < 0.03) break;
        }
    }

    float rawAlpha = clamp(1.0 - transmittance.r, 0.0, 1.0);

    // Distance fade so cloud ceiling melts cleanly into the horizon sky
    float farFog = distanceFog(dist, CLOUD_FOG_DENSITY);
    vec3 horizonCol = vec3(0.46, 0.58, 0.75) + vec3(0.55, 0.40, 0.24) * pow(max(mu, 0.0), 5.0);

    // Un-premultiply radiance before tonemapping so thin cloud wisps stay luminous instead of grey
    vec3 cloudLinear = radiance / max(rawAlpha, 0.001);
    cloudLinear = mix(cloudLinear, horizonCol, farFog * 0.72);

    // As aircraft nears the cloud ceiling, slightly brighten mist as visual warning
    float finalAlpha = clamp(mix(rawAlpha, max(rawAlpha, 0.82), proximity * 0.65) * (1.0 - farFog * 0.65), 0.0, 0.94);

    vec3 col = cloudLinear * CLOUD_EXPOSURE;
    col = tonemapAgX(col);
    col = linearToSrgb(col);
    col += ditherTPDF(fragCoord, frame);
    return vec4(clamp(col, 0.0, 1.0), finalAlpha);
}
