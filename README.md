# Michigan Bike Maps

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

![screenshot of deployed app](static/screenshot.png)

Live site: [michigan-bike-maps.netlify.app](https://michigan-bike-maps.netlify.app)

Michigan Bike Maps collects GPX rides from cyclists to build a route map of
Michigan. The project is in R&D and is deliberately kept out of search
engines (see [Search engines](#search-engines)).

## What it does

- **`/`**: a full-screen map of everyone's shared routes, coloured by
  elevation, with a "Share your ride" card linking to the upload page.
- **`/upload`**: the upload form. After choosing a GPX file the rider sees a
  preview and uses two sliders to hide the start and end of the ride (so it
  doesn't reveal where they live or work). On success they're taken back to
  the map, zoomed to their route.

### How an upload is processed

1. **In the browser**: the file is checked, then a Rust/WebAssembly module
   (`gpx-file-processor-wasm/`) trims the chosen start/end distance, keeps only
   latitude, longitude and elevation (rounded to about 1 m), drops names,
   times, device and fitness data, and gzips the result as GPX 1.1.
   The raw file is never uploaded.
2. **On the server** (`src/lib/server/upload.ts`, shared by `/` and
   `/upload`): rate limits are checked, the file is validated again (size,
   gzip bombs, coordinates, script content, and at least half the points in
   Michigan), and it's stored in S3.
3. **Storage**: processed uploads go to `routes/v1/` and are public on the
   map. Anything else goes to `gpx/` and is never listed. Older uploads from
   before the trim sliders are in `gpx/`.

### Michigan only

Routes must have at least half their points inside Michigan. The browser
checks this right after reading the file, and the server checks it again
before storing anything. The boundary (`src/lib/config/michigan.ts`) is the
state's legal boundary, so it includes Michigan's part of the Great Lakes:
shoreline paths, the Mackinac Bridge and the islands count as inside. It's
simplified to about 1 km, so a ride within a few hundred metres of the
Wisconsin, Ohio, Indiana or Ontario line can land on the wrong side. The
half-the-points rule covers rides that cross the border for a while.
`src/lib/utils/michigan.test.ts` checks the border towns.

## Demo mode

Set `DEMO_MODE=true` to run the site as a portfolio demo. Any other value,
or leaving it unset, keeps the normal behaviour.

In demo mode:

- **Uploads go through every real step but aren't stored.** Rate limits, the
  10 MB limit, the browser processing, server validation, the Michigan check
  and the UUID rename all run. The action then returns the same success
  response as dev mode, without writing to S3. The visitor's route shows on
  their map until they leave the page.
- **The upload card says so**: "Demo: your route is shown on the map but not
  saved."
- **A "Try a sample ride" link** loads `src/lib/data/sample-ride.gpx` (a
  Marquette ride with timestamps removed and 500 m cut from each end), for
  visitors without a GPX file of their own.
- **The renderer badge** (top right, normally dev only) is shown.
- **The map still loads the real routes from S3**, and the rate limiter still
  uses DynamoDB. The site still needs AWS credentials, but only ones that can
  read. See [Demo IAM user](#demo-iam-user).

To turn it on in Netlify: **Site configuration > Environment variables > Add
a variable**, key `DEMO_MODE`, value `true`, then trigger a new deploy
(**Deploys > Trigger deploy > Deploy site**). Environment changes only take
effect on the next deploy. To turn it off, delete the variable (or set it to
anything else) and redeploy.

To try it locally, run `DEMO_MODE=true npm run dev`, or add `DEMO_MODE=true`
to `.env`.

### How the map loads routes

`GET /api/routes` lists the newest 300 files in `routes/v1/` and returns
short-lived (1 hour) signed S3 links. The browser downloads each small file
directly from S3. The list is cached for 5 minutes per server instance and on
Netlify's CDN, so a new upload can take up to 5 minutes to appear for other
visitors.

### Map renderers

The main map has two renderers with the same props and look: a MapLibre GL
map (`src/lib/components/map/MapLibreMap.svelte`, WebGL2 on the GPU) and the
original Leaflet map (`src/lib/components/map/index.svelte`, 2D canvas). The
home page picks one when it loads (`src/lib/utils/mapRenderer.ts`):

1. `?map=leaflet` or `?map=maplibre` in the URL forces that renderer. Use it
   for testing and support.
2. If MapLibre already failed in this tab, the session-storage key
   `mbm:maplibre-failed` is `1` and the page uses Leaflet.
3. Otherwise the page asks for a WebGL2 context with
   `failIfMajorPerformanceCaveat`. If it gets one, it uses MapLibre. If not
   (no WebGL2, or software rendering only), it uses Leaflet.

If the MapLibre map can't start, or loses its WebGL context and doesn't get
it back within 3 seconds, the page records the failure in session storage and
switches to Leaflet, which redraws every route. If the MapLibre code itself
won't download, the page uses Leaflet for that visit without recording a
failure.

WebGPU isn't used. MapLibre GL JS (6.22) only has a WebGL2 backend so far.

Slow GPUs (`src/lib/utils/mapPerformance.ts`): devices that report 2 GB of
memory or less, 2 CPU cores or fewer, or Data Saver start MapLibre at pixel
ratio 1. For the first minute after load the map times its frames. If they're
slow (typical frame over 34 ms) at a higher pixel ratio, it drops to ratio 1.
If they're very slow (over 55 ms) at ratio 1, the page switches to Leaflet and
remembers that for the tab, like any other MapLibre failure. `?perf=reduced`
starts at ratio 1. In dev, `?perf=slow` pretends frames take 5x as long, so
you can watch both steps in the dev-only renderer badge (top right).

### Map and route themes

Themes live in `src/lib/config/map.ts`. The base map (Topo Dark, Standard,
or one of the MapTiler styles) and the route colours are chosen separately.
Route colours follow the base map (`matchingRouteTheme`) until the visitor
picks some in the theme card's route row (the "Map theme" button in the
bottom-left control stack). That pick
sticks until they choose "Match map" again. Both choices are saved in
localStorage under `mbm:theme` (`src/lib/themePrefs.svelte.ts`). Route width
is `ROUTE_LINE_WIDTH` in the same config file, shared by both renderers.

## Tech

SvelteKit 3 (Svelte 5), Tailwind 4, MapLibre GL or Leaflet with OpenTopoMap
and MapTiler tiles, Rust compiled to WebAssembly with wasm-pack, AWS S3 and
DynamoDB, hosted on Netlify.

## Running locally

Requirements: Node 22.17+, the Rust toolchain (`rustup`; `rust-toolchain.toml`
pins stable plus the `wasm32-unknown-unknown` target) and
[wasm-pack](https://rustwasm.github.io/wasm-pack/) 0.13.

```bash
npm ci
npm run dev
```

`npm run dev` builds the wasm package into `static/wasm/` first.

In dev mode:

- **Uploads are not saved.** The upload action returns a mock success instead
  of writing to S3. Your route still shows on the map for that visit.
- **The map reads the real bucket**, so production routes appear locally.
- **Rate limits are off.**

## Environment variables

Set these in `.env` locally and in Netlify's site settings for production.

| Variable                                               | Purpose                                                                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `AWS_REGION_PROD`                                      | AWS region of the bucket and table (`us-east-2`)                                                              |
| `AWS_ACCESS_KEY_ID_PROD`, `AWS_SECRET_ACCESS_KEY_PROD` | IAM user the site runs as                                                                                     |
| `AWS_S3_BUCKET_GPX_PROD`                               | Bucket for uploads and instruction images                                                                     |
| `RATE_LIMIT_TABLE`                                     | DynamoDB table for shared rate-limit counters. **Required in production**: without it every upload is refused |
| `RATE_LIMITER_SECRET`                                  | Signs the rate-limit cookie. Without it the cookie limit is off (IP limits still apply)                       |
| `PUBLIC_MAP_TILER_API_KEY`                             | MapTiler key for the dark map themes                                                                          |
| `DEMO_MODE`                                            | `true` turns on [demo mode](#demo-mode): uploads are checked and shown but never stored                       |
| `MAP_TILER_API_KEY`, `OPEN_TOPO_API_KEY`               | Not currently used (their API routes are commented out)                                                       |

## AWS setup

**S3 bucket**

- IAM user needs `s3:PutObject` on `routes/v1/*` and `gpx/*`, `s3:GetObject`
  on `routes/v1/*` and `instructions/*`, and `s3:ListBucket` for those
  prefixes.
- A CORS rule allowing `GET` from the site's origins, so browsers can
  download route files. Netlify deploy previews use
  `https://*--michigan-bike-maps.netlify.app`.

**DynamoDB rate-limit table**

- Partition key `pk` (String), on-demand billing, TTL enabled on `expiresAt`.
- IAM user needs `dynamodb:UpdateItem` on the table.

**Demo IAM user**

In demo mode the site never writes to S3, so it can run as a user that can
only read:

- `s3:ListBucket` on the bucket, limited to the `routes/v1/` and
  `instructions` prefixes
- `s3:GetObject` on `routes/v1/*` and `instructions/*`
- `dynamodb:UpdateItem` on the rate-limit table

Nothing under `gpx/` is readable, and nothing can be written or deleted. If
demo mode is switched off while this user's keys are set, uploads fail with
a 500 ("Failed to upload file") instead of being stored.

Limits (in `src/lib/rateLimiter.ts`): 5 uploads per minute per browser,
2 per minute per cookie, 10 per hour per IP, and 100 per hour site-wide. If
DynamoDB can't be reached, uploads are refused rather than accepted without
limits, and the error is logged with a `[rate-limit]` prefix.

## Tests

```bash
npm run wasm       # tests use the built package in static/wasm
npm test           # Vitest
npm run test:rust  # cargo test for the wasm crate
npm run check      # svelte-check (types)
```

GitHub Actions (`.github/workflows/ci.yml`) runs all four on every push to
`main` and on pull requests. Netlify builds don't run tests.

The most important tests:

- `src/lib/wasm.test.ts`: the preview shows exactly what gets uploaded, for
  every slider position. If this fails, riders could upload more than they
  think.
- `src/lib/server/gpx.test.ts`: server-side upload validation.
- `src/lib/utils/ssr-safe.test.ts`: modules used during server rendering
  don't load Leaflet (which crashes without `window`).

## Deploying

Pushing to `main` deploys on Netlify using `build-netlify.sh`, which installs
Rust and wasm-pack, builds the wasm package and then the site.

## Search engines

The site sends `noindex` (a `<meta>` tag in `src/app.html` and an
`X-Robots-Tag` header from `src/hooks.server.ts` and `netlify.toml`), and
`static/robots.txt` disallows all crawling. The SEO component is commented
out in `src/routes/+layout.svelte`. Reverse all of these to open the site to
search engines.

## Credits

Myles Walimaa, Brahm Van Houzen

Michigan boundary: © [OpenStreetMap](https://www.openstreetmap.org/copyright)
contributors, ODbL 1.0.

## License

[MIT](https://opensource.org/licenses/MIT)

## Contributing

Upload your rides at
[michigan-bike-maps.netlify.app/upload](https://michigan-bike-maps.netlify.app/upload).

Questions: brahm@brahmvanhouzen.studio, or [brahmvanh](https://github.com/brahmvanh)
on GitHub.
