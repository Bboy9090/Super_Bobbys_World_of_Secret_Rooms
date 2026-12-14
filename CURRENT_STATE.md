# CURRENT_STATE — Super Bobby's World of Secret Rooms

> Read this file FIRST before creating a branch or editing code. See `AGENTS.md` for the 4-Rule Single-Lane Protocol.

- **Blessed `main` SHA:** `7891fe46` (verified after merging `#43` and `#44`)
- **Active Feature/Fix PR:** `feat/secret-rooms-3d-glb-diorama-and-branch-audit` (adds sculpted glTF 2.0 `.glb` room relic dioramas + `roomDiorama3d.mjs` offline WebGL renderer + records the historical branch audit)
- **Historical Branch Audit Finding (2026-12-08):**
  - Diffing `origin/main` (`7891fe46`) against all 7 historical feature/gameplay branches (`feature/timed-hidden-object-library-20261127`, `feature/hidden-doors-scene-puzzles`, `feature/attic-threshold`, `feature/workshop-combination-dial`, `gameplay/basement-clue-key-gate`, `gameplay/hidden-wing-save-compatible`, `gameplay/workshop-coordinate-puzzle`) and `fix/hidden-doors-game-only-bundle-20261127` confirmed **all 8 are older snapshots already superseded on `main`**.
  - `origin/main` already contains the expanded `exports/house-hidden-doors-bootstrap/` implementation (1,014-line `src/browserApp.mjs`, `cluePermutation.mjs`, `timedSearch.mjs`, `searchApp.mjs`, `e2e/vertical-slice.e2e.cjs`) and passes `30/30` existing unit tests. **Never merge those older branches backwards onto `main`.**
- **3D Relic Diorama Upgrade (`feat/secret-rooms-3d-glb-diorama-and-branch-audit`):**
  - Added `exports/house-hidden-doors-bootstrap/scripts/build_secret_rooms_glb.py` generating 4 binary `.glb` props (`foyer_grandfather_clock.glb`, `library_secret_bookshelf_latch.glb`, `workshop_brass_combination_dial.glb`, `attic_heirloom_lantern_chest.glb`).
  - Added offline WebGL diorama viewer `exports/house-hidden-doors-bootstrap/src/roomDiorama3d.mjs` (`parseGlbMesh` + `createRoomDiorama3D` with safe headless fallback) wired into `index.html` and `src/browserApp.mjs`, verified by `tests/roomDiorama3d.test.mjs`.

## Visual Target Lock (Do Not Regress)

- Target aesthetic: stylized Switch / PS5-grade 3D hidden-object dioramas with tactile interactive props, rich lighting, and readable clues — avoid splintering room puzzles across new parallel branches.

## Next Single Priority Task

1. Expand 3D WebGL scene coverage across the room viewports (combining interactive SVG/DOM clue hitboxes or full 3D room picking) and capture Chromium E2E screenshots (`e2e/vertical-slice.e2e.cjs`) in **one** PR off fresh `origin/main`.
