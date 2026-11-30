# Audit findings parked for later (tier 3)

From the whole-app review (four read-only reviewers; nothing was run in a browser). Tiers 1 and 2 were fixed separately. These are leaks, polish and rare cases. Each line says where to look; re-check the code before fixing, since the reviewers only read it.

## Leaks and slowness
- **Ruler label textures are never freed** (`src/scene/labels.ts`): the `cache` Map of CanvasTextures is never cleared or disposed, and `labelCache` is emptied at 500 entries without disposing geometries or materials. A rotate or Size drag with snapping off creates a new label every frame (roughly 100-200 MB over a 10 s drag). Fix idea: LRU with disposal, or DOM/SVG labels.
- **Small manifold leaks** (`src/geometry/features.ts:74` the untranslated cube in `pointInside`; `src/geometry/threads.ts:225` the translated cone of the Phillips drive). Wrap in keep/delete.
- **An abandoned heavy job keeps blocking the worker** (`src/geometry/workerClient.ts:205-215`): a job aborted under 400 ms after it started is only marked `dropped`. Fix idea: terminate the worker after `SUPERSEDE_AFTER_MS` when something is queued.
- **"All outer faces" texture can be quadratic** (`src/geometry/surfaceTexture.ts:689-702`, `cylinderWallAt` 491-529): when `fitWall` fails the explored triangles are not marked as seen. Not timed.
- **Closing any exclusive tool cancels unrelated quiet jobs** (`src/ui/toolLock.ts:48` `cancelAll()`): Details can stay on "Working out…" and edge lines go missing. Fix idea: abort the tool's own job, or call `updateDetails` from the rejection handler.

## Stuck states and error paths
- **A worker error while posting a job leaves the lane busy** (`src/geometry/workerClient.ts:111-117`): `pump` sets `lane.running` before `post`. Wrap `post` in try/catch, reject, pump again.
- **Stale tool bars after a restore**: `stopTools` closes only Split and measuring (`src/main.ts:415-418`), and `SplitTool.stop()` always sets `gizmo.enabled = true` (`src/ui/splitTool.ts:154-160`). Close the other tools and view tools on restore.
- **Stale preview applied after a non-field change** (`src/ui/featureBar.ts:353-359`): a Bevel/Round edge click and Enter within 50 ms can apply a result computed before the click.
- **Without the Web Locks API, tabs can take each other's saves** (`src/app/autosave.ts`, `claimTab`/`heldSlotKeys`): a duplicated tab shares its sessionStorage id. This is a design change (a BroadcastChannel ping, or never taking over a young slot).
- **Leftover localStorage copy** (`LOCAL_KEY`) is never removed once IndexedDB works again, so a new tab with no free slot can offer an old scene.

## View and input
- **Pixel ratio is not refreshed** on browser zoom or a move to another monitor (`src/scene/viewport.ts:152`, `resize()` at ~531).
- **A pinch can register as a click** (`src/main.ts:494-510`): one `down` slot, no pointerId check.
- **Points behind the camera are drawn mirrored** (`src/scene/viewport.ts:611-614` `project()` ignores `v.z > 1`): measurement lines, the Size frame, `edgePicker.nearestChain`.
- **Fit ignores the horizontal field of view in portrait** (`src/scene/viewport.ts:899`): use `min(vfov, hfov)`.
- **Near-miss snapping uses a moved shared raycaster** (`src/scene/viewport.ts:617-624` `rayAt`, `src/ui/snapPicker.ts:251-266`): edge points can shift up to about 7 px.
- **Mirror/Duplicate Line, Esc while picking** leaves the hint asking for point N (`src/ui/turnTools.ts:103-111` has no `onCancel`).
- **Duplicate on a hidden row makes a hidden, unselected copy** (`src/scene/document.ts` `partsWith`); may be intended.
- **Ctrl+Z/C/V/A use `e.key`**, which may not fire on Cyrillic or Greek layouts (`src/app/keyboard.ts:121`). Not verified per browser.

## Geometry and import
- **Tap clearance is lost to polygon chords** (`src/geometry/threads.ts:112-118`): M20 Draft loses 0.086 mm of 0.2 mm. Push taps' outline points out by `r(1/cos(π/steps) - 1)`.
- **Texture features cut off at the margin** with vertical walls (`surfaceTexture.ts:755-756`): slivers below `minFeature`, flat ceilings on vertical faces.
- **Latent double delete in extrude** (`cut.ts:89-90/210`): currently unreachable.
- **Extrude edge key overflow** (`cut.ts:132`): `u*2^32+v` loses exactness above 2,097,152 vertices (silently takes the slower boolean path).
- **3MF in metres or feet is welded with 1e-4 in its own units** before scaling (`src/io/meshParse.ts:31`, `importFile.ts:119-124`).
- **`repair3mfNamespaces` skips `.model` files over 1 MB** (`meshParse.ts:101`).
- **"Separate pieces" import with more than about 120k pieces** overflows the stack in `Math.min(...all)` (`src/app/fileActions.ts:383`) and leaves an empty undo step.
- **Worker messages say "mm"** even with inches selected (for example the texture "at least 0.4 mm").
- **`isPlaneMiss` text** is also thrown at `cut.ts:149` in a non-miss case (fixed for the tilted-plane case in tier 2; re-check).
