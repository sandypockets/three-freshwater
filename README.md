<h1 align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="./docs/media/freshwater.jpg">
    <img src="./docs/media/freshwater.webp" width="100%" alt="Freshwater — Real-time water for Three.js. A speedboat turns across the Ottawa River, leaving a curved trail of foam.">
  </picture>
</h1>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#at-the-waterline">Waterline</a> ·
  <a href="#boat-wakes">Boat wakes</a> ·
  <a href="#integration">Integration</a> ·
  <a href="#synthetic-depths">Depths</a> ·
  <a href="#licence">Licence</a>
</p>

**three-freshwater** renders freshwater surfaces, boat wakes and underwater scenes in Three.js. It uses TypeScript and GLSL. The waves that bend a bridge’s reflection also lift the bow of a boat. Lower the camera into the river and you can see both sides of the surface as each crest passes the lens.

## Quick start

Use **Node.js 24.2 or later** and a browser with **WebGL 2** and half-float render targets. The example includes its models, textures and depth grids.

```sh
git clone https://github.com/sandypockets/three-freshwater.git
cd three-freshwater
npm ci --ignore-scripts
npm run dev -- --open
```

The [Waterline explorer](examples/waterline.ts) opens at Alexandra Bridge. You can switch views while the progress bar tracks downloads and scene preparation. The first 3D frame opens in the view you selected.

Drag to look around, or focus the scene and use the arrow keys. Move the depth slider to dive. **Reset camera** or **Home** returns to the waterline.

Pause, then switch to **Surface** to see the same wave from 60 cm higher. **Look up** and **Riverbed** take you closer to the pier. Reduced motion starts the scene paused. If WebGL is unavailable, the four views show still images.

### Host the demo

Run `npm run build:demo` and `npm run preview:demo` to check the static site locally. Serve `dist-demo/` at the root of a domain or subdomain. The separate `npm run build` command still builds the library in `dist/`.

The [live demo](https://freshwater.kobez.dev/) builds from `main`. It imports the renderer directly from `src/`. The demo build puts data, models and textures in a directory named by their content hash. It uses lossless delta encoding before gzip for the river depths and ripple animation. The library still accepts the original files. Keep long-lived caching limited to versioned files under `/assets/` so browsers can pick up new builds from the HTML.

If you host the demo on another domain, replace `https://freshwater.kobez.dev` in [index.html](index.html) before building so link previews use your site’s URL and images.

For Vercel, import the repository root with Node.js 24.x. [vercel.json](vercel.json) sets the install command, build command and output directory. No environment variables or backend are required. To use a subdomain, add it under **Settings → Domains** and follow the [DNS instructions](https://vercel.com/docs/domains/working-with-domains/add-a-domain) for that project.

## At the waterline

| Surface | Waterline |
| :--- | :--- |
| ![The steel bridge and stone pier reflected in the river](docs/media/surface.jpg) | ![A sloping wave crosses the lens, revealing the submerged base of the pier](docs/media/waterline.jpg) |
| **Look up** | **Riverbed** |
| ![The bridge truss bends through ripples around a bright patch of sky](docs/media/up.jpg) | ![Yellow perch beside the pier above river grass and stones](docs/media/bed.jpg) |

All four frames come from the example. Follow the edge of the stone pier in the top row. The [waterline shader](src/water/diveWaterline.ts) combines separate views of the air and water along the moving wave, so the split can tilt and slide across the frame. From below, the [underside shader](src/water/diveUnderside.ts) shows the sky through a bright window surrounded by reflections of the riverbed.

### Follow a wave

The [wave model](src/waves/diveWaves.ts) uses the same six long waves in TypeScript and GLSL. To float a camera at the surface, add their vertical displacement to the local water level. Coordinates are in metres, Y points up and time is in seconds.

```ts
import { diveSites, loadDiveWater, waterHeight, waveStrength } from './src/index';

const [site] = diveSites;
const water = await loadDiveWater(site.water);
const [x, z] = site.waterlineAt ?? [site.x, site.z];
const strength = waveStrength(water, x, z);

function surfaceY(seconds: number) {
  return water.surface + waterHeight(x, z, seconds, strength);
}
```

This samples a fixed point. For a moving camera, recompute `waveStrength` at the new position. It estimates how far the wind can travel over open water. The [boating model](src/waves/boatSwell.ts) adds crossing swells in exposed water with `riverHeight`. Neither height function includes a passing boat’s wake.

## Boat wakes

![A speedboat lifts its bow and throws spray against the sunset at Alexandra Bridge](docs/media/wake.jpg)

*Both speedboat shots come from Ottawa World. The standalone example above shows the four diving views.*

Watch the foam in the opening shot. As the driver turns, the outboard redirects the jet. The old trail stays on the river. Each [wake sample](src/wakes/boatTrail.ts) keeps the heading and bank at the moment it left the hull.

- **Canoe** — Paddle strokes drive the boat. The sound follows each catch and drip.
- **Speedboat** — The hull meets each wave at a different angle. The load on each side changes the lift, spray and shape of the wake.
- **Pontoon** — Three tubes sample the swell separately. Spray leaves their rims and strakes, then feeds the foam where it lands.

In the realistic speedboat mode, the [displacement solver](src/wakes/boatDisplacement.ts) lets crests travel after the driver cuts the throttle. The [foam simulation](src/wakes/boatFoamFlow.ts) carries surface foam and submerged bubbles with the current and lets them fade at different rates. Wave speeds and losses are visual estimates. The solver omits reflections from shore.

## Integration

Import from [`src/index.ts`](src/index.ts). The library uses `three@0.185.1` and `three-mesh-bvh@0.9.17`. Supply your own renderer, scene and camera. Serve [the bundled assets](public/assets/freshwater) at `/assets/freshwater/`. The [asset root](src/shared/assetRoot.ts) sets this path for all model, texture and depth loaders.

| Goal | Start here |
| :--- | :--- |
| Render a surface in an existing scene | [`waterMaterial`](src/water/surfaces.ts) and [planar reflections](src/reflections/diveReflections.ts) |
| Cross the waterline with your own camera | [`createDiveScene`](examples/river.ts) and [`loadDiveWater`](src/water/diveWaters.ts) |
| Simulate a hull without rendering it | [`Boat`, `BOATS` and `BoatWorld`](src/boating/boat.ts) |
| Render boat waves, spray and foam | [`createBoatWater`](src/water/boatWater.ts) and [`createWake`](src/wakes/boatWake.ts) |
| Work with changing water levels | [Canal and ice](src/environment/canal.ts) and [the eight Ottawa Locks](src/environment/lockage.ts) |

To build the first nearby bridge in a Web Worker while assets load, pass `{ water: loadDiveWater(site.water), x, z }` as the second argument to `createDiveScene`. Use the starting camera coordinates for `x` and `z`. The [example](examples/river.ts) reuses the same water promise. If workers are unavailable, the scene builds the bridge on the main thread.

The [boating](src/boating/boating.ts) and [diving](src/underwater/diving.ts) modes expect the host application to supply controls, UI elements and scene callbacks. The standalone example uses the dive renderer directly.

For `createDiving`, insert `diveRows` and a button with class `freshwater-dive-button` into the host container. Use `freshwater-root` on the container and `freshwater-canvas` on its canvas for the dive styles.

## Synthetic depths

The [depth generator](scripts/build-depths.mjs) uses a [shoreline mask](data/water-masks.json) for each waterway. Distance from the bank sets the slope of the bed. Broad channels and smaller shoals change the depth across open water. The canal has a flatter bed and steeper banks. Boats and divers sample the same grids.

**All depths are fictional. Never use them for navigation or dive planning.**

| Waterway | ID | Grid spacing |
| --- | --- | --- |
| Ottawa River | `river` | 4 m |
| Rideau Canal and Dow’s Lake | `canal` | 2 m |
| Lac Deschênes | `deschenes` | 6 m |

To change the shape of the bed, edit `bedDepth` and run `npm run depths`. Each row of the mask lists pairs of column indices. A pair includes the first column and stops before the second. Coordinates use metres, with one row per step along positive Z.

Each compressed grid starts with five little-endian 32-bit signed integers giving the X and Z origin, width, height and cell size. The remaining samples are little-endian unsigned 16-bit depths in centimetres, in row order. Zero marks dry land. [DiveWater](src/water/diveWaters.ts) interpolates between samples.

## Development

The [source tree](src) groups related modules by feature.

| Directory | Contents |
| :--- | :--- |
| [water](src/water) | Surface meshes, materials, waterline, underside and depth sampling |
| [waves](src/waves) | Wave spectrum, surface height and boat swell |
| [reflections](src/reflections) | Planar reflections, cube probes and shadows |
| [underwater](src/underwater) | Dive scene, optics, fish, vegetation and instruments |
| [boating](src/boating) | Hull physics, boat models, crew, cameras and controls |
| [wakes](src/wakes) | Displacement, ripples, foam, spray and propeller wash |
| [environment](src/environment) | Bridges, piers, locks, ice and materials |
| [audio](src/audio) | Boat, engine and dive sounds |
| [shared](src/shared) | Asset loading, coordinates, mesh helpers and touch input |

```sh
npm test
npm run build
```

The [tests](tests) cover boat motion, surface geometry, reflections, wakes, grid reproducibility and all five dive sites. The build typechecks the library and the example, then writes ES modules, CSS, assets and notices to `dist/`. Use `npm run dev` for the interactive example.

## Licence

Freshwater’s original code and documentation use the [MIT licence](LICENSE). [Third-party notices](THIRD_PARTY_NOTICES.md) cover the map data, artwork and dependencies. Water outlines include data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database Licence 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
