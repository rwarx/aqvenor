# Resilience and reasoning control verification

Checked on 6 December 2026 for v0.3.4-alpha.

The final interface has one combined model and reasoning control. Its popup
contains the selected level, model selector, reset and five-position slider.
There are no source-mode choices, explanatory paragraphs or normal composer
placeholder. Reasoning levels append a system instruction to the existing
custom prompt and are inherited by delegated agent runs.

## Checks

- .NET solution build with warnings as errors: no errors or warnings.
- .NET tests: 1188 passed, 8 skipped, 1196 total.
- Renderer tests: 45 files, 312 passed.
- Renderer and Electron shell TypeScript checks passed.
- Production renderer build passed. Existing large-chunk and mixed-import
  warnings remain.
- Release asset validation: 7 passed.
- NuGet archive validation: 10 checks passed; both libraries packed locally.
- Release workflow passed actionlint.

Browser verification exercised all five levels with Home and ArrowRight,
Escape with focus returned to the trigger, persistence after reload, model
selection through the existing picker, and popup bounds at 280, 320 and 414
pixels. The popup stayed within the viewport at each width. Dark and light
themes were visually inspected using the application's theme switch.

Regression checks cover failed renderer recovery, stale update-save
acknowledgments, missing save acknowledgments, malformed caches and optional
message fields, storage refusal, failed IPC callbacks, incomplete or oversized
NDJSON frames, and failed first response reads. Mutating stream requests are
never automatically replayed.

The external design-kit accuracy script could not run its harnesses in this
repository: its expected scripts/sample app were absent. No aggregate WCAG
or kit-gate pass is claimed.

## Limits

Handled failures keep the application usable or present recovery actions.
Fatal native faults, an exhausted recovery budget, disk failure and unsaved
state lost when a renderer process crashes cannot be eliminated by exception
handling. Cache failure warnings distinguish durable storage from temporary
in-memory preferences. Live provider answers were not exercised without a
configured credential; request construction and server policy were tested.
