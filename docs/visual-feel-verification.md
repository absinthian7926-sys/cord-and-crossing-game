# Visual and feel pass verification

This branch stacks on open PR #7 at `13c6c945e8c017ea1fd974cc4671642cb2fa4236` (`codex/milestone-7-polish-audio`). It retains the earlier visual pass at `4f4215e`. No merge or deployment was performed.

## What changed

- A low WSW sun, physical sky, drifting clouds and haze over Saltwind Rise. Sea mist integrates an exponential height profile over the camera ray and thins inland. The shadow projection follows the player at the specified extent.
- Generated water with broken glints and shoreline foam from the terrain heights. Rock and timber weathering, terrain blending, wind-driven grass patches and swaying rope rails use procedural data. The road shares the terrain triangles, eliminating the clipping seam and saving one draw and 21400 triangles.
- Code-generated models for the runner, Hollen, enemies, gear, waystation, carts, tents, lookout, ruins and portico. Crossing Hollow has a cool stone palette, four receding cliff layers, a lashed practice rail and a two-sided target.
- Visual follow damping and running FOV, rendered-pose hit stop, light hit shake, pooled dust, embers, sparks, cord trails, brighter portico edges and a warm Strength glow. Low skips post. Medium uses SMAA, and High adds bloom, vignette and warm highlight and teal shadow grading. The renderer uses ACES and sRGB.
- No changes to gameplay values, collider dimensions, quest logic, input or aim rules, save format or existing test expectations. All artwork was generated in code.

## Five staged views

The development fixture starts a new game in a disposable Playwright context and uses the existing debug teleport, unlock, encounter and effect helpers plus ordinary camera and movement events. It has no access to a player's real save. All five final captures use headed Chromium at 1600 x 900, DPR 1, High. Draw and triangle counts are the last overlay sample before capture.

| Scene           | Capture                                            | Draws | Triangles |
| --------------- | -------------------------------------------------- | ----: | --------: |
| Spawn           | [PNG](../output/playwright/01-spawn.png)           |    74 |    396163 |
| Cart road       | [PNG](../output/playwright/02-cart-road.png)       |    65 |    396395 |
| Camp            | [PNG](../output/playwright/03-camp.png)            |   117 |    390393 |
| Portico         | [PNG](../output/playwright/04-portico.png)         |   144 |    454131 |
| Crossing Hollow | [PNG](../output/playwright/05-crossing-hollow.png) |    58 |     56023 |

The five full-resolution images were inspected for silhouettes, ground contact, the cart verge, the complete lintel, the two bright portico edges and the separation of the practice rail and return screen. Additional views near X -101 and -108, Z -151 were used to check the surf and sun path. The five linked PNGs are unedited game captures.

## Production and automation

- `npm run typecheck`, `npm run lint`, changed source Prettier checks and `git diff --check` passed. The existing repository-wide Prettier check reports line endings in untouched files.
- `npm test` passed 403 tests across 62 files.
- `npm run build` passed, including production debug-hook exclusion and every bundle check. Vite still emits its general large-chunk advisory.
- `npx playwright test --workers=1` passed all 15 tests headless, including the full quest, visuals and production-preview checks. The supplementary single-worker headed suite passed 13 of 15. The M7 animation check passed in isolation. The movement smoke check also failed on the untouched #7 checkout.
- Two earlier seven-worker SwiftShader runs passed 14 of 15. The key prompt missed its 5 s deadline. The original key test passed in both one-worker configurations. No timeout or assertion changed.
- In the first headed run, a reduced-motion style read returned 0 s before the next HUD poll. The fade now follows the setting immediately. In the final headed suite the M7 check timed out waiting for the dodge clip. An isolated headed rerun passed that test, including the 0.3 s fade assertion.
- The headed movement smoke test sometimes sampled 0.493 m immediately after the forward threshold, or timed out waiting for the subsequent backward dodge. On the unmodified Milestone 7 checkout, two headed repeats sampled 0.497 and 0.496 m and another timed out at the same dodge step. The visual branch also timed out at that step in isolation. These failures remain open on headed Chromium. The movement code and input rules were left unchanged.

| Production asset              | Observed kB | Limit kB |
| ----------------------------- | ----------: | -------: |
| Main entry JS gzip            |     1248.75 |     1300 |
| Lazy audio gzip               |        5.58 |       40 |
| Lazy performance overlay gzip |        1.67 |       10 |
| Lazy post-processing gzip     |       29.20 |       60 |
| Hollow gzip                   |        4.69 |     5000 |
| GLB models on disk            |      494.96 |     1500 |
| Largest GLB on disk           |       79.37 |      400 |
| Initial download gzip         |     1441.00 |     4000 |

## Hardware measurements

Headed Playwright Chromium 156.0.8078.4 reported `ANGLE (Intel, Intel(R) Graphics (0x00007D67) Direct3D11 vs_5_0 ps_5_0, D3D11)`. The machine was a Lenovo 83F5, Windows 11 Pro 10.0.26300, Core Ultra 9 275HX, 68112736256 bytes RAM and a 2560 x 1600 display at 240 Hz. An RTX 5090 Laptop GPU is also installed. The WebGL renderer identified Intel Graphics. The specified 2020 laptop was unavailable.

The M7 overlay sampled the development build in isolation at 1280 x 720, DPR 1. Each scene reset the sampler, then ran for 1750 ms. The overlay refreshes every 250 ms. FPS covers the preceding second. Mean, P95 and the slowest 1% use frames since reset through the last refresh. Draws and triangles cover the preceding complete renderer frame including shadow and post passes. These samples cannot establish a worst case for every camera angle.

| Tier and scene        |    FPS | Mean ms | P95 ms | 1% low FPS | Draws | Triangles |
| --------------------- | -----: | ------: | -----: | ---------: | ----: | --------: |
| Low spawn             | 238.00 |    4.36 |   4.40 |      54.79 |    70 |    183203 |
| Low Ruin Shelf        | 240.00 |    4.16 |   4.30 |     224.72 |    43 |    142409 |
| Low camp              | 240.59 |    4.16 |   4.30 |     166.67 |   117 |    195737 |
| Low pause             | 205.71 |    4.82 |   5.60 |     149.81 |   117 |    195737 |
| Low Hollow arrival    | 239.98 |    4.69 |   4.30 |      18.01 |    54 |     62774 |
| Low Hollow fight      | 239.95 |    4.17 |   4.30 |     231.21 |    46 |     62312 |
| Medium spawn          | 238.21 |    4.55 |   4.30 |      26.63 |    73 |    291892 |
| Medium Ruin Shelf     | 239.99 |    4.17 |   4.30 |     196.08 |    46 |    240346 |
| Medium camp           | 238.98 |    4.17 |   4.30 |     170.21 |   119 |    293674 |
| Medium pause          | 172.95 |    5.65 |   6.50 |     131.00 |   120 |    293686 |
| Medium Hollow arrival | 239.97 |    4.20 |   4.30 |     121.07 |    57 |     62777 |
| Medium Hollow fight   | 239.98 |    4.17 |   4.30 |     232.56 |    49 |     62315 |
| High spawn            | 194.71 |    5.14 |   6.20 |      64.52 |    89 |    413615 |
| High Ruin Shelf       | 201.04 |    4.91 |   5.60 |     142.35 |    62 |    346709 |
| High camp             | 197.13 |    5.09 |   6.10 |      99.01 |   132 |    399569 |
| High pause            | 149.48 |    6.53 |   7.90 |     109.89 |   133 |    399581 |
| High Hollow arrival   | 239.98 |    4.16 |   4.30 |     219.78 |    73 |     62793 |
| High Hollow fight     | 239.00 |    4.18 |   4.30 |     185.19 |    65 |     62331 |

The highest observed totals across these samples, the post comparisons and the staged captures were 144 draws and 454131 triangles. The limits are strictly below 250 and 500000. On this machine Low measured 205.7 to 240.6 fps and Medium 172.9 to 240.0 fps including pause. The slowest 1% averaged only 18.0 fps on Low Hollow arrival and 26.6 fps at Medium spawn. These short samples include the cost of scene and tier changes. The GDD Low floor of 30 fps and Medium target of 60 fps on the specified 2020 integrated laptop remain unverified.

### Post-processing cost

Low never mounts the composer. Each pair below uses two additional 1750 ms windows. The delta is total mean frame time with post enabled minus the mean with it disabled. Near the 240 Hz display ceiling, pacing and scene variation can outweigh the difference. Negative deltas do not demonstrate a speedup. There is no isolated GPU-pass timer.

| Tier and scene | Off ms | On ms | Delta ms | Off draws | On draws |
| -------------- | -----: | ----: | -------: | --------: | -------: |
| Medium spawn   |  4.166 | 4.176 |    0.009 |        70 |       73 |
| Medium camp    |  4.176 | 4.176 |    0.000 |       116 |      120 |
| High spawn     |  4.306 | 5.088 |    0.782 |        70 |       89 |
| High camp      |  4.188 | 5.025 |    0.837 |       114 |      133 |

[Raw samples, browser details and post pairs](../output/playwright/performance.json)

### Production entry point

A separate headed Playwright probe opened the built Vite preview at `/?perf=1` in a fresh context per tier, 1280 x 720, DPR 1. Chromium network emulation disabled cache and used 50 Mbps with 20 ms latency. Timing starts at navigation and includes clicking New game, waiting for the player HUD, model requests and rendered frames, observing a stamina decrease on C, then holding W for 240 ms. All tiers loaded without the development hook. One cold run per tier was below the 8 s target.

| Tier   | Input observed by | Texture requests MB | Renderbuffer requests MB |
| ------ | ----------------: | ------------------: | -----------------------: |
| Low    |            2.04 s |                4.56 |                     4.19 |
| Medium |            2.10 s |               30.72 |                     4.19 |
| High   |            1.83 s |               55.60 |                    16.78 |

Texture estimates sum WebGL texture storage and image allocation calls by dimensions, levels and format at spawn, including render targets. Renderbuffers are counted separately. These estimates describe allocation requests. They do not measure driver-resident VRAM. They exclude browser buffers, driver overhead and other resolutions. The 150 MB texture cap remains unverified across all devices, zones and DPR settings.

## Remaining limitations

- The reference 2020 integrated laptop and sustained play across the entire map were not tested. The separate [headless run](../output/playwright/performance-swiftshader.json) used Chrome 156 with ANGLE Vulkan SwiftShader (Subzero) at 1280 x 720, DPR 1, 1750 ms per scene on the same host. It measured 7.07 to 20.89 fps on Low, 2.74 to 15.73 on Medium and 3.74 to 10.68 on High. These software-rendered samples missed both targets.
- This is a stylized low-poly landscape. Distant ridges and scrub still show simplified silhouettes. The five staged views cover fixed viewpoints. Other live camera angles can still overlap scenery.
