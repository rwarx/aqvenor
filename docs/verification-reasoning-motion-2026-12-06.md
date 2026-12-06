# Reasoning slider animation and release recovery

Verified on 6 December 2026 for v0.3.5-alpha.

The five-position reasoning input keeps its native range behavior. Decorative
layers animate thumb translation, clipped gradient fill and thumb color for
220 ms. The thumb uses the track's available travel, including its own width,
so endpoints agree with the native hit targets. Shared theme tokens define
the gray and white colors, geometry, duration and easing.

## Local checks

- Renderer and Electron shell TypeScript checks passed.
- Renderer production build passed with the existing chunk-size and mixed-import warnings.
- Renderer tests: 45 files, 312 passed with two workers. The initial unrestricted run hit worker startup timeouts; limiting workers resolved those environment failures.
- Published-package verifier regression tests: 3 passed, using real local-feed restores and rejecting changed archives.
- NuGet metadata validation: 10 checks passed. Release asset validation: 7 passed.
- actionlint v1.7.12 passed CI, release and package-recovery workflows.
- Independent slider and workflow security review found no blocking issues.

The local machine has SDK 11, while the solution requires SDK 10. The local
solution build could not start; CI and release workflows install SDK 10 and
run the backend build and tests before publication.

## Browser checks

Playwright exercised all five levels with Home, End and arrow keys, pointer
drag, reset to medium, Escape focus return and persistence after reload.
Frame samples during a minimum-to-maximum transition showed intermediate
positions and colors, ending at the white thumb and fully revealed gradient.
Reversing direction before completion settled at the latest requested level.

The popup had no horizontal overflow at viewport widths 280, 320, 414 and
1280 px. The thumb reached the exact track endpoint at each width. Both themes
were rendered and visually inspected. Reduced-motion emulation shortened the
transition to 0.01 ms; forced-colors emulation hid decorative layers and
exposed the native thumb.

Screenshots are stored locally under qa-audit/screenshots/reasoning-animation-*.
The browser preview used cached conversation data without a live provider;
backend connection errors were expected in this standalone renderer preview.

The external design-kit accuracy script returned 0/40 because its sample app,
scripts and Python runtime were unavailable in this repository. No aggregate
kit score or WCAG certification is claimed; the actual application checks
above were run separately.

## Release recovery

The v0.3.4-alpha installer was already published and CI passed. Both package
uploads returned success, but restore verification inherited repository central
package settings and failed with NU1507. The new verifier isolates its probe,
sources, credentials and cache, then compares restored archives against the
original metadata and SHA-256 manifests. Recovery checks the original release
run and immutable tag commit using read-only GitHub permissions.
