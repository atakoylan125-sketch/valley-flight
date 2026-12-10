# Valley Flight

<!-- TODO: Replace with gameplay GIF -->
![Valley Flight gameplay GIF](./preview.gif)

I painted a mountain range. Nano Banana 3 on fal turned it into terrain. Then I tried not to crash into it.

**Play:** https://atakoylan125-sketch.github.io/valley-flight/

## Controls

| Key | Action |
|---|---|
| `W` / `↑` | Pitch up |
| `S` / `↓` | Pitch down |
| `A` / `←` | Bank & turn left |
| `D` / `→` | Bank & turn right |
| `R` | Restart run |
| `H` | Toggle raw 16-bit heightfield debug view |
| `M` | Toggle top-down map (Start, Finish, live aircraft; click to pick UV coordinates) |

## How It Works

1. **Paint in TerraBanana** — Sketch the mountain ridges and valley layout by hand.
2. **Generate with Nano Banana 3 on fal** — Nano Banana 3 turns the painted map into a satellite colour texture, depth/height map, and normal map.
3. **Export the height field** — Export raw 16-bit elevation (`height.r16`), `color.png`, and `normal.png` into `./terrain/`.
4. **Fly in Three.js** — The terrain mesh is built directly from `height.r16`, and aircraft collision and camera clearance sample the exact same 16-bit height field with bilinear interpolation—so the mountain's shape *is* the obstacle.

## Run Locally

Browsers block `fetch()` over `file://`, so serve the folder with any static HTTP server:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Credits

- **TerraBanana** by **xikhar**
- **shader-skills** by **gokayfem** (MIT)
- **Nano Banana 3** via **fal**
- **Code** by **Gemini 4 Neon**
