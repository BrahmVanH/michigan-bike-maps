# MapLibre GL renderer: task list

Goal: add a second main-map renderer built on MapLibre GL JS (GPU, WebGL2).
The page detects at runtime whether the browser can run it well and uses it;
otherwise it uses the existing Leaflet map. Same props, same behaviour, same
look.

## Facts that shaped this plan

- **MapLibre GL JS has no WebGPU backend yet.** In maplibre-gl 6.22.0 (latest
  on npm) `contextType` is typed as `"webgl2"` only, and the typings call it "a
  forward-looking API for future WebGPU support". WebGPU is phase 4 of the
  [Graphics Modernization roadmap](https://maplibre.org/roadmap/maplibre-gl-js/graphics-modernization/).
  So detection is **WebGL2 → MapLibre, otherwise → Leaflet**. When MapLibre
  ships WebGPU, it slots into `detectMapRenderer()` without touching the page.
- The old prototype in `~/Dev-Stuff/map-stuff/maplibregl` (SvelteKit 2,
  maplibre 4, hard-coded GPX, demo tiles, 1 GB contour GeoJSON) isn't worth
  porting. Its one useful idea, per-segment colour from a feature property via
  `['get', ...]`, is used below.
- Leaflet map: `src/lib/components/map/index.svelte`. Its behaviour is the
  spec for the MapLibre one.
- MapLibre zoom levels are one lower than Leaflet's for the same view (512 px
  vs 256 px tiles). Leaflet z17 ≈ MapLibre z16, maxZoom 14 ≈ 13, 13 ≈ 12.

## Already done (foundation, before dispatch)

- `maplibre-gl@^6.22.0` installed. Don't install or remove packages.
- `src/lib/config/map.ts` no longer imports Leaflet. `initialMapCenter` is a
  plain `{ lat, lng }` (`LatLngLiteral`).
- Pure colour code moved to `src/lib/utils/routeColor.ts`
  (`getColorFromElevation(x, theme)`), GPX parsing moved to
  `src/lib/utils/routeParse.ts` (`getGpxRouteAndCenterFromString`,
  `convertGpxStringToGeoJson`, `getGeoJsonRouteCenter`). `geojson.ts`
  re-exports them, so old imports still work. **MapLibre code must import from
  `routeColor.ts` / `routeParse.ts`, never from `geojson.ts`** (that pulls in
  Leaflet).
- `src/lib/components/map/types.ts`: `RouteMapProps` and `MapRenderer`.

## Rules for every agent

1. Work in `C:\Users\Brahm\Dev-Stuff\Apps\michigan-bike-maps\michigan-bike-maps-official`
   on the current branch (`feature/mapgl`). No commits, branch switches,
   stashes, resets or reverts. Other agents are editing other files at the
   same time.
2. **Edit only the files your task owns.** If you need a change in someone
   else's file or in a foundation file, don't make it. Put it in your report.
3. Implement the contracts below exactly (names, signatures, file paths).
   Others are coding against them right now. If a contract is wrong, say so in
   your report rather than changing it.
4. Don't guess the MapLibre API. Check
   `node_modules/maplibre-gl/dist/maplibre-gl.d.ts` (v6.22) for anything you
   use.
5. Conventions: tabs, single quotes, Svelte 5 runes, TypeScript. Comments
   explain why, in the same plain voice as the existing code. No stray
   `console.log`.
6. Verify only your own work:
   - `npx prettier --write <your files>`
   - `npx vitest run <your test file>` (if you have one)
   - `npm run check`. Errors in files you don't own may be another agent
     mid-edit; ignore them and mention them. Baseline is 0 errors, 8 warnings.
   - Don't run `npm run build`, `npm run dev` or `npm run wasm` (slow
     wasm-pack build, and dev never exits). The lead runs the full build.
7. Shell is PowerShell on Windows.
8. Final report, short: files changed; what you verified and the actual
   results; anything you couldn't verify; contract problems; changes you need
   in files you don't own.

## Contracts

```ts
// src/lib/components/map/types.ts (exists)
export interface RouteMapProps {
	routes: string[];
	focus?: number | null;
	settled?: boolean;
	onfail?: (reason: string) => void;
}
export type MapRenderer = 'maplibre' | 'leaflet';

// src/lib/utils/mapRenderer.ts (Task A)
export function detectMapRenderer(opts?: {
	search?: string; // defaults to location.search
	createCanvas?: () => HTMLCanvasElement; // test seam
	storage?: Pick<Storage, 'getItem'>; // defaults to sessionStorage
}): MapRenderer;
export function rememberMapLibreFailure(storage?: Pick<Storage, 'setItem'>): void;

// src/lib/utils/maplibreStyle.ts (Task B)
import type { StyleSpecification, ExpressionSpecification } from 'maplibre-gl';
export function baseStyleFor(theme: MapThemeOptions, apiKey: string): StyleSpecification | string;
export function routeColorExpression(theme: MapThemeOptions): ExpressionSpecification;

// src/lib/utils/maplibreRoutes.ts (Task B)
import type { Feature, FeatureCollection, LineString } from 'geojson';
export type RouteSegmentProps = { e: number }; // quantised normalised elevation, 0..1
export const ROUTE_LINE_WIDTH = 4.5;
export const ROUTE_FADE_MS = 700;
export function routeToSegments(
	route: Feature<LineString>
): Feature<LineString, RouteSegmentProps>[];
export type LngLatBox = [[number, number], [number, number]]; // [[west, south], [east, north]]
export function routeBounds(route: Feature<LineString>): LngLatBox | null;
export function mergeBounds(a: LngLatBox | null, b: LngLatBox | null): LngLatBox | null;
export function toFeatureCollection(
	segments: Feature<LineString, RouteSegmentProps>[]
): FeatureCollection<LineString, RouteSegmentProps>;

// src/lib/components/map/MapLibreMap.svelte (Task C)
// Props: RouteMapProps. Default export, same as index.svelte.
```

## Tasks (A, B, C, D run in parallel)

### A. Renderer detection

Owns: `src/lib/utils/mapRenderer.ts`, `src/lib/utils/mapRenderer.test.ts`.

`detectMapRenderer()` decides, in this order:

1. No `document` (SSR) → `'leaflet'`.
2. `?map=leaflet` or `?map=maplibre` in `search` → that value (testing and
   support override).
3. `storage.getItem('mbm:maplibre-failed') === '1'` → `'leaflet'` (MapLibre
   already failed this session; don't make the visitor watch it fail again).
4. Create a canvas and call `getContext('webgl2', { failIfMajorPerformanceCaveat: true })`.
   Non-null → `'maplibre'`. The caveat flag rejects software rendering
   (SwiftShader etc.), where Leaflet's canvas renderer is faster. Release the
   probe context with `WEBGL_lose_context` if available.
5. Anything throws → `'leaflet'`. Storage access can throw (privacy modes);
   treat that as "no failure recorded".

`rememberMapLibreFailure()` sets `mbm:maplibre-failed` to `'1'`, swallowing
storage errors. Add a short comment noting where a WebGPU check would go once
MapLibre supports it. Don't implement one.

Tests (vitest, `environment: 'node'`, so stub `document`/canvas with fakes
through the `createCanvas` seam and `vi.stubGlobal`): every branch above,
including storage that throws.

### B. MapLibre style and route data helpers

Owns: `src/lib/utils/maplibreStyle.ts`, `src/lib/utils/maplibreRoutes.ts`,
`src/lib/utils/maplibreStyle.test.ts`, `src/lib/utils/maplibreRoutes.test.ts`.

Use only `import type` from `maplibre-gl` so these modules stay light and
testable. No Leaflet imports.

`baseStyleFor(theme, apiKey)`:

- `MapThemeOptions.default`: an inline `StyleSpecification` that matches the
  Leaflet default. Black `background` layer, OpenTopoMap raster source
  (`https://a.tile.opentopomap.org/{z}/{x}/{y}.png`, plus b and c subdomains,
  `tileSize: 256`, `maxzoom: 17`, attribution as in `index.svelte`). Leaflet
  shows it greyscale and inverted via a CSS filter; reproduce that with raster
  paint: `raster-saturation: -1`, and swap `raster-brightness-min: 1` /
  `raster-brightness-max: 0` to invert. Check those properties exist in the
  v6 typings.
- Other themes: `mapThemeOptions[theme]` is a `MapStyleVariant` from
  `@maptiler/client`. Return `${variant.getExpandedStyleURL()}?key=${encodeURIComponent(apiKey)}`
  (e.g. `https://api.maptiler.com/maps/streets-v2-night/style.json?key=...`).

`routeColorExpression(theme)`: an `['interpolate', ['linear'], ['get', 'e'], ...]`
expression with 33 evenly spaced stops (0, 1/32, ... 1), each colour taken from
`getColorFromElevation(stop, theme)` in `routeColor.ts`. That keeps colours
the same as Leaflet's, and switching theme becomes one `setPaintProperty`
call.

`routeToSegments(route)`: must colour exactly like `createGpxRouteGroup` in
`geojson.ts`. Skip points with missing or zero elevation (and the segment
after such a point). Each segment's value is the mean of its two endpoint
elevations divided by the route's max elevation (not min-max). Then cut
feature count: quantise `e` to the nearest 1/64 and merge consecutive
segments with the same quantised value into one LineString. A gap from a
skipped point breaks a run. Coordinates stay `[lng, lat]` (drop elevation).
Routes from the public feed can have 50k+ points and there can be hundreds of
them, so keep this O(n) and allocation-light.

`routeBounds`/`mergeBounds`: plain min/max over coordinates. `null` for empty
input.

Tests: colour parity (sample stops match `getColorFromElevation`), skipping
zero-elevation points, merging and run breaks, bounds, empty routes, both
style branches (inline default and URL with the key encoded).

### C. MapLibre map component

Owns: `src/lib/components/map/MapLibreMap.svelte` only.

Code against Task B's contract (B is writing it at the same time; read the
files once they exist, but don't edit them). Props are `RouteMapProps`. Read
`index.svelte` first. Match its behaviour:

- **Setup:** static `import maplibregl from 'maplibre-gl'` and
  `import 'maplibre-gl/dist/maplibre-gl.css'` are fine because the page loads
  this component lazily, client-side only. Start at `initialMapCenter`,
  MapLibre zoom 16. API key is `PUBLIC_MAP_TILER_API_KEY` from
  `$app/env/public` (see `src/lib/utils/maptiler.ts`). Base style comes from
  `baseStyleFor(selectedTheme, key)`.
- **Intro:** same fade-ins and timings as `index.svelte`: container `.active`
  at 200 ms, zoom control at 6 s, attribution at 9 s, `introDone` after 800 ms
  (no focus) or 3000 ms (focus). Use MapLibre's `NavigationControl` (no
  compass) and an `AttributionControl` styled like the Leaflet one (white
  text, transparent background).
- **Routes:** append-only `routes`. Parse each with
  `getGpxRouteAndCenterFromString` from `routeParse.ts`, convert with
  `routeToSegments`, and keep segments and bounds per index. Yield to the
  browser between routes (e.g. `await new Promise(r => setTimeout(r))` every
  few routes) so a large public feed doesn't freeze the page. Bad GPX is
  logged with `console.error` and skipped, as in Leaflet.
- **Two sources and layers:** `routes` holds every route except the focused
  one. Push updates to it with `setData` at most about every 500 ms while
  routes stream in. `focus-route` holds only the focused route and sits above
  `routes`. Both are `line` layers with round join and cap, width
  `ROUTE_LINE_WIDTH`, and colour `routeColorExpression(selectedTheme)`. The
  focused route fades in over `ROUTE_FADE_MS` using a `line-opacity`
  transition (0 → 1). With `prefers-reduced-motion: reduce`, show it at once.
  If `focus` points at a route already in `routes` (the session de-duplicates
  uploads), move it from `routes` to `focus-route`.
- **Framing:** same as Leaflet's `frame()`. The focused route uses
  `fitBounds` with padding 48 and maxZoom 13, once per focus value. Otherwise,
  once `settled`, fit all routes once with padding 32 and maxZoom 12.
- **Themes:** reuse `ThemeSelector.svelte` unchanged, with the same four
  props. `setMapTheme` calls `map.setStyle(baseStyleFor(...), { transformStyle })`,
  where `transformStyle` copies the two route sources and layers into the new
  style, so routes survive a theme change without re-parsing. Build the
  copied layers with the colour expression for the newly selected theme.
  `setGpxRouteStyle` calls `setPaintProperty(..., 'line-color', ...)` on both
  layers, guarded by `map.getLayer` because it can run mid-style-swap.
- **Failure → `onfail`:** call `onfail` at most once, with a short reason,
  if: the `Map` constructor throws; an `error` event fires before the first
  `load` and looks like a WebGL or context failure (tile 404s don't count);
  or `webglcontextlost` fires and `webglcontextrestored` hasn't followed
  within 3 s. The page handles the swap; the component just reports.
- **Layout:** fill the parent the same way as `.map-shell` / `.map` in
  `index.svelte` (absolute inset 0, z-index 500, black background), so the
  page's overlays (z-3000 status pill, z-10 upload card) still sit correctly.
- **Cleanup:** clear timers, remove listeners, `map.remove()`.

Verify with `npm run check` (your file must be error-free). You can't
browser-test it; say so in your report, and list what the lead should check
by hand.

### D. Page integration, CSP, Leaflet props, docs

Owns: `src/routes/+page.svelte`, `vite.config.ts` (the `csp` block only),
`src/lib/components/map/index.svelte` (props typing only), `README.md`.

- `index.svelte`: type its props as `RouteMapProps` from `./types` (accepting
  and ignoring `onfail`). No behaviour changes.
- `+page.svelte`: in `onMount`, `renderer = detectMapRenderer()` (Task A's
  contract) and lazily import `MapLibreMap.svelte` or `index.svelte`. If the
  MapLibre chunk fails to import, fall back to Leaflet. Pass
  `onfail={handleMapFail}` to the map. `handleMapFail` calls
  `rememberMapLibreFailure()` and swaps to the Leaflet import. The Leaflet map
  redraws every session route from scratch on mount, so nothing is lost. Keep
  the existing fade-in, status pill and upload card as they are.
- CSP in `vite.config.ts`: MapLibre fetches raster tiles with `fetch`, not
  `<img>`, so add `https://*.tile.opentopomap.org` to `connect-src`. Check the
  maplibre-gl 6.22 source in `node_modules/maplibre-gl/dist` (image loading,
  `createImageBitmap`, blob URLs, worker creation) and add `blob:` to
  `img-src` only if it's actually needed. Workers already allow `blob:`.
  MapTiler styles, tiles, glyphs and sprites come from `*.maptiler.com`, which
  is already in `connect-src` and `img-src`; confirm the expanded style URLs
  don't point to another host. Add a comment for each new entry saying which
  renderer needs it.
- `README.md`: a short "Map renderers" section. Cover how detection works,
  the `?map=leaflet|maplibre` override, the session-storage fallback key, and
  that WebGPU isn't used because MapLibre doesn't support it yet. Only state
  what's implemented.

## After A–D (lead)

1. Read every diff and fix contract mismatches.
2. `npx prettier --check` on changed files, `npm run check`, `npx vitest run`,
   `npm run build`.
3. Hand the user a manual browser checklist (`?map=maplibre` and
   `?map=leaflet`, theme switching, upload focus and fade, the
   `chrome://gpu` software-rendering fallback, mobile).
