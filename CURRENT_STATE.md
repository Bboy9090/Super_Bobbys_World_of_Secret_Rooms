# CURRENT_STATE — Super Bobby's World of Secret Rooms

> Read this file FIRST before creating a branch or editing code. See `AGENTS.md` for the 4-Rule Single-Lane Protocol.

- **`main` at the 2026-12-16 verification:** `2bea1b55098579d1528cf3817f94cc3c0c0b063d` (merged #45). Re-fetch before work.
- **Active game draft:** [#47](https://github.com/Bboy9090/Super_Bobbys_World_of_Secret_Rooms/pull/47), `feat/portrait-camera-on-main`. #45 is merged; #46 closed unmerged. The portrait work does not carry the #46 persistence changes.
- **Historical Branch Audit Finding (2026-12-08):**
  - Diffing `origin/main` (`7891fe46`) against all 7 historical feature/gameplay branches (`feature/timed-hidden-object-library-20261127`, `feature/hidden-doors-scene-puzzles`, `feature/attic-threshold`, `feature/workshop-combination-dial`, `gameplay/basement-clue-key-gate`, `gameplay/hidden-wing-save-compatible`, `gameplay/workshop-coordinate-puzzle`) and `fix/hidden-doors-game-only-bundle-20261127` confirmed **all 8 are older snapshots already superseded on `main`**.
  - `origin/main` already contains the expanded `exports/house-hidden-doors-bootstrap/` implementation (1,014-line `src/browserApp.mjs`, `cluePermutation.mjs`, `timedSearch.mjs`, `searchApp.mjs`, `e2e/vertical-slice.e2e.cjs`) and passes `30/30` existing unit tests. **Never merge those older branches backwards onto `main`.**
- **3D Relic Diorama Upgrade (`feat/secret-rooms-3d-glb-diorama-and-branch-audit`):**
  - Added `exports/house-hidden-doors-bootstrap/scripts/build_secret_rooms_glb.py` generating 4 binary `.glb` props (`foyer_grandfather_clock.glb`, `library_secret_bookshelf_latch.glb`, `workshop_brass_combination_dial.glb`, `attic_heirloom_lantern_chest.glb`).
  - Added offline WebGL diorama viewer `exports/house-hidden-doors-bootstrap/src/roomDiorama3d.mjs` (`parseGlbMesh` + `createRoomDiorama3D` with safe headless fallback) wired into `index.html` and `src/browserApp.mjs`, verified by `tests/roomDiorama3d.test.mjs`.

## Product and package authority

- This is the **Secret Rooms entertainment repository**. The **Bobby’s House of Hidden Doors** Foyer game source is [`exports/house-hidden-doors-bootstrap/`](exports/house-hidden-doors-bootstrap/README.md). The legacy repair/compliance text in the root README is not the launcher, runtime, or product authority for this game. Do not package or integrate repair/compliance components with the Foyer.
- Preserve Warp Zones and Bobbyverse Archive Edition as separately identified lineages. Do not assume their scenes, packages, or save formats are shared with the Foyer.
- Use a package built from the intended Foyer candidate and record the exact source and artifact hash. A prior desktop package, browser reload, or a portrait-only test is not proof that an actual clue survives quitting and relaunching the packaged app.

## Visual Target Lock (Do Not Regress)

- Target aesthetic: stylized Switch / PS5-grade 3D hidden-object dioramas with tactile interactive props, rich lighting, and readable clues — avoid splintering room puzzles across new parallel branches.

## Next Single Priority Task

Qualify the existing Foyer on #47 from its exact candidate package: record the source and artifact, inspect a clue, fully quit, reopen and verify the restored state. Report portrait rendering, durable save and recovery as separate gates; do not inherit #46 persistence or an older package’s evidence. Keep existing artwork and save compatibility intact.
