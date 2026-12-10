// Valley Flight — Sky dome shader core (bundled against shader-art-coding)

const float SKY_VIEW_HEIGHT_KM = 1.2;
const float SKY_SUN_INTENSITY = 21.0;
const float SKY_EXPOSURE = 1.08;
const float SKY_SUN_ANGULAR_RADIUS = 0.022;
const float SKY_SUN_PIXEL_ANGLE = 0.003;

vec3 evalHorizonHaze(vec3 rd, vec3 sunDir) {
    float mu = clamp(dot(rd, sunDir), -1.0, 1.0);
    float mie = phaseCornetteShanks(mu, 0.74);
    vec3 coolHaze = vec3(0.28, 0.46, 0.78);
    vec3 warmGlow = vec3(0.84, 0.65, 0.42) * (0.18 * mie + 0.08 * pow(max(mu, 0.0), 8.0));
    return coolHaze + warmGlow;
}

vec3 evalSky(vec3 rd, vec3 sunDir, float time, vec2 fragCoord, int frame) {
    vec3 dir = normalize(rd);
    vec3 sDir = normalize(sunDir);

    // Physically based Rayleigh + Mie + ozone single-scattering sky
    vec3 skyDir = normalize(vec3(dir.x, max(dir.y, 0.002), dir.z));
    vec3 col = atmosphereSky(skyDir, sDir, SKY_VIEW_HEIGHT_KM, SKY_SUN_INTENSITY);

    // Subtle multiple-scattering ambient lift so upper sky & horizon stay luminous
    float zenithT = clamp(skyDir.y, 0.0, 1.0);
    col += mix(vec3(0.14, 0.18, 0.24), vec3(0.03, 0.06, 0.12), pow(zenithT, 0.55));

    // Limb-darkened sun disk above the horizon
    if (dir.y > -0.02) {
        vec3 disk = sunDisk(dir, sDir, SKY_SUN_ANGULAR_RADIUS, SKY_SUN_PIXEL_ANGLE);
        col += disk * vec3(18.0, 14.5, 10.5) * smoothstep(-0.02, 0.05, dir.y);
    }

    // Subtle high-altitude cirrus wisps above the cloud ceiling
    if (dir.y > 0.02) {
        vec2 skyUv = dir.xz / (dir.y + 0.18);
        float cirrus = fbm(skyUv * 1.35 + vec2(time * 0.006, -time * 0.004), 3);
        float wisp = smoothstep(0.48, 0.85, cirrus) * smoothstep(0.02, 0.22, dir.y) * (1.0 - smoothstep(0.55, 0.95, dir.y));
        vec3 cirrusCol = vec3(0.82, 0.86, 0.94) + vec3(0.35, 0.24, 0.12) * pow(max(dot(dir, sDir), 0.0), 4.0);
        col = mix(col, col + cirrusCol * 0.22, wisp * 0.5);
    }

    // Smooth alpine horizon haze band matching terrain distance fog
    vec3 horizonHaze = evalHorizonHaze(dir, sDir);
    float horizonBand = 1.0 - smoothstep(-0.03, 0.18, dir.y);
    col = mix(col, horizonHaze, horizonBand * 0.72);

    // Below horizon: soft misty alpine valley floor fade (seen only beyond world edge)
    float belowMask = 1.0 - smoothstep(-0.18, 0.0, dir.y);
    col = mix(col, horizonHaze * 0.78, belowMask);

    col *= SKY_EXPOSURE;
    col = tonemapAgX(col);
    col = linearToSrgb(col);
    col += ditherTPDF(fragCoord, frame);
    return clamp(col, 0.0, 1.0);
}
