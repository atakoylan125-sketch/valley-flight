# Third-Party Licenses

## shader-skills (`gokayfem/shader-skills`)

Source: https://github.com/gokayfem/shader-skills

The bundled GLSL shaders in `shaders/` inline functions from `shader-skills` (`skills/shader-art-coding/glsl/`) using its bundler:

- **`shaders/sky.glsl`**
  - Direct calls: `atmosphereSky`, `sunDisk`, `fbm`, `phaseCornetteShanks`, `tonemapAgX`, `linearToSrgb`, `ditherTPDF`
  - Transitive helpers & constants: `PI`, `TAU`, `FBM_MAX_OCTAVES`, `ATMOSPHERE_GROUND_KM`, `ATMOSPHERE_TOP_KM`, `pcgHash`, `pcg3d`, `uintToUnit`, `hash12`, `hash22`, `hash33`, `quinticFade`, `quinticFadeDeriv`, `latticeGradient`, `gradientNoiseD`, `gradientNoise`, `latticeGradDot`, `iSphere`, `phaseRayleigh`, `volumeStep`, `atmosphereDensity`, `atmosphereExtinction`
- **`shaders/clouds.glsl`**
  - Direct calls: `billowFbm`, `fbm`, `phaseDualHG`, `beerPowder`, `volumeStep`, `distanceFog`, `hash12`, `tonemapAgX`, `linearToSrgb`, `ditherTPDF`
  - Transitive helpers & constants: `PI`, `TAU`, `FBM_MAX_OCTAVES`, `pcgHash`, `pcg3d`, `uintToUnit`, `hash22`, `hash33`, `quinticFade`, `quinticFadeDeriv`, `latticeGradient`, `gradientNoiseD`, `gradientNoise`, `latticeGradDot`, `phaseHG`
- **`shaders/terrain.glsl`**
  - Direct calls: `srgbToLinear`, `fbm`, `fbmLod`, `gradientNoiseD`, `heightFog`, `distanceFog`, `phaseCornetteShanks`, `tonemapAgX`, `linearToSrgb`, `ditherTPDF`
  - Transitive helpers & constants: `PI`, `TAU`, `FBM_MAX_OCTAVES`, `pcgHash`, `pcg3d`, `uintToUnit`, `hash12`, `hash22`, `hash33`, `quinticFade`, `quinticFadeDeriv`, `latticeGradient`, `gradientNoise`, `latticeGradDot`
- **`shaders/cat.glsl`**
  - Direct calls: `sdSphere`, `sdCapsule`, `sdRoundCone`, `sdEllipsoid`, `sminCubic`, `smoothSubtract`, `iBox`, `fbm`, `gradientNoiseD`, `shadePBR`, `wrapDiffuse`, `hemisphereLight`, `rimLight`, `translucency`, `distanceFog`, `srgbToLinear`, `tonemapAgX`, `linearToSrgb`, `ditherTPDF`
  - Transitive helpers & constants: `PI`, `TAU`, `FBM_MAX_OCTAVES`, `pcgHash`, `pcg3d`, `uintToUnit`, `hash12`, `hash22`, `hash33`, `quinticFade`, `quinticFadeDeriv`, `latticeGradient`, `gradientNoise`, `latticeGradDot`, `smin`, `smax`, `fresnelSchlick`, `distributionGGX`, `visibilitySmithGGX`, `specularGGX`
- **`shaders/ring.glsl`**
  - Direct calls: `cosinePalette`, `srgbToLinear`, `fresnelSchlick`, `rimLight`, `fbm`, `tonemapAgX`, `linearToSrgb`, `ditherTPDF`
  - Transitive helpers & constants: `TAU`, `FBM_MAX_OCTAVES`, `pcgHash`, `pcg3d`, `uintToUnit`, `hash12`, `hash22`, `hash33`, `quinticFade`, `quinticFadeDeriv`, `latticeGradient`, `gradientNoiseD`, `gradientNoise`, `latticeGradDot`

### License Text

```text
MIT License

Copyright (c) 2026 gokayfem

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## fflate (`vendor/fflate/`)

Source: https://github.com/101arrowz/fflate

```text
MIT License

Copyright (c) 2023 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Three.js (`vendor/three/`)

Source: https://github.com/mrdoob/three.js

```text
The MIT License

Copyright © 2010-2024 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
