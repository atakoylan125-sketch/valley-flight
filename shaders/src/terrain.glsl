// Valley Flight — Terrain shading + atmospheric distance/height fog core (bundled against shader-art-coding)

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
