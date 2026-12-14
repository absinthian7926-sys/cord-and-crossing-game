# Visual and feel pass verification

This report records the final local evidence for `codex/visual-feel-pass`, stacked on commit `13c6c945e8c017ea1fd974cc4671642cb2fa4236` from `codex/milestone-7-polish-audio`. It is not evidence of a merge or deployment.

## Completed scope

- Added code-generated coastal sky, haze, clouds, gulls, shader sea, contour-following shoreline foam, terrain blending, instanced vegetation, varied rock forms and swaying rope rails.
- Refined the code-generated runner, Hollen, brigands, archers, hounds, waystation, carts, tents, lookout, ruins and portico while keeping the existing simulation and colliders.
- Added quality-gated post-processing, presentation particles, fire embers, render-pose-only hit stop, Strength glow, portico edge effects, visual follow damping and run FOV widening.
- Added a dev-only Playwright staging fixture in a disposable browser context. It does not read or mutate a real save.

## Staged screenshots

All shots were captured at 1600 x 900, DPR 1, High quality. The numbers are the renderer totals logged by the screenshot test.

| Scene           | Artifact                                   | Draw calls | Triangles |
| --------------- | ------------------------------------------ | ---------: | --------: |
| Spawn           | `output/playwright/01-spawn.png`           |         73 |    376389 |
| Cart road       | `output/playwright/02-cart-road.png`       |         64 |    376621 |
| Camp            | `output/playwright/03-camp.png`            |        116 |    370619 |
| Portico         | `output/playwright/04-portico.png`         |         61 |    320791 |
| Crossing Hollow | `output/playwright/05-crossing-hollow.png` |         62 |     25951 |

Each image was inspected at full resolution. The runner silhouette, shoulder coil and ring are readable; cart wheels contact the road; the tents frame the camp fire; the portico screen is unobstructed; and the Hollow has a separate cool stone palette and layered skyline.

## Production and automated checks

- `npm run typecheck`: pass.
- `npm run lint`: pass.
- `npm test -- --run`: 403 tests pass in 62 files.
- `npm run build`: pass, including the production debug-hook exclusion and bundle checks.
- `npx playwright test e2e/visual-screenshots.spec.ts --project=development --workers=1`: pass.
- `npm run test:e2e`: 15 tests pass.
- `npx playwright test e2e/performance.spec.ts --project=development --workers=1`: pass.
- Changed and new source files pass Prettier and `git diff --check`. The repository-wide formatting command still reports the existing Windows line-ending baseline in untouched files.

Final production budgets:

| Asset               |          Observed |           Limit |
| ------------------- | ----------------: | --------------: |
| Main entry          |        1244.27 kB |         1300 kB |
| Audio engine        |           5.58 kB |           40 kB |
| Performance readout |           1.67 kB |           10 kB |
| Post-processing     |          29.20 kB |           60 kB |
| Hollow              |           3.93 kB |         5000 kB |
| All GLB models      | 470.38 kB on disk | 1500 kB on disk |
| Largest GLB         |  79.37 kB on disk |  400 kB on disk |
| Initial download    |        1436.52 kB |         4000 kB |

## Performance observation

The isolated Playwright run used Headless Chrome 156 at 1280 x 720, DPR 1, with a 1750 ms sample window for each scene. The WebGL renderer was `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`.

The host was a Lenovo 83F5 running Windows 11 Pro 10.0.26300, with an Intel Core Ultra 9 275HX, 68112736256 bytes of RAM, Intel Graphics, an NVIDIA GeForce RTX 5090 Laptop GPU and a 2560 x 1600 display at 240 Hz. Headless Chromium used SwiftShader, not either hardware GPU. Neither SwiftShader nor the host's discrete GPU validates the 2020 integrated-laptop target.

| Tier and scene        |   FPS | Mean frame ms | P95 frame ms | Draw calls | Triangles |
| --------------------- | ----: | ------------: | -----------: | ---------: | --------: |
| Low spawn             |  9.37 |        103.73 |       291.50 |         69 |    193774 |
| Low Ruin Shelf        | 12.35 |         81.53 |        88.60 |         42 |    152980 |
| Low camp              | 11.59 |         86.35 |        98.90 |        117 |    206320 |
| Low Hollow arrival    | 28.43 |         44.97 |        47.10 |         58 |     33134 |
| Low Hollow fight      | 31.36 |         31.81 |        33.20 |         47 |     35944 |
| Medium spawn          |  4.09 |        187.96 |       698.40 |         73 |    291641 |
| Medium Ruin Shelf     |  8.00 |        124.73 |       127.30 |         45 |    240095 |
| Medium camp           |  8.37 |        119.56 |       124.90 |        118 |    293423 |
| Medium Hollow arrival | 17.81 |         57.84 |        65.40 |         61 |     33137 |
| Medium Hollow fight   | 20.10 |         49.88 |        53.40 |         50 |     35947 |
| High spawn            |  4.74 |        199.32 |       281.20 |         89 |    393841 |
| High Ruin Shelf       |  5.42 |        185.14 |       191.70 |         61 |    326935 |
| High camp             |  5.43 |        184.55 |       190.60 |        134 |    380263 |
| High Hollow arrival   | 11.39 |         89.27 |        96.40 |         77 |     33153 |
| High Hollow fight     | 11.79 |         83.95 |        90.40 |         66 |     35963 |

All sampled scenes stayed below 250 draw calls and 500000 triangles. Low mounts no post-processing. Medium total frame-time deltas with post toggled on were 1.85 ms at spawn and 0.99 ms at camp. High deltas were -14.25 ms at spawn and 27.21 ms at camp. These are short-window total frame-time deltas, not isolated GPU timings; negative values show sample variance and are not claimed as a performance gain. The complete raw record is `output/playwright/performance.json`.

The 30 fps Low floor and 60 fps Medium target on the specified 2020 integrated laptop remain unverified. SwiftShader did not meet those targets in most scenes and is not representative hardware evidence.

## Open polish findings

- Distant scatter remains deliberately sparse and stylized.
- A narrow grass seam remains visible along part of the cart road.
- The staged portico view crops part of the outer lintel.
- The practice rail overlaps the lower edge of the Hollow return screen from the staged camera angle.

These findings are presentation-only and were kept separate from the completed requirements. No gameplay values, collider dimensions, quest logic, input or aim rules, save format or existing test expectations were changed.
