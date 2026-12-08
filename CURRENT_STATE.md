# CURRENT_STATE — Super Bobby's World of Secret Rooms

> Read this file FIRST before creating a branch or editing code. See `AGENTS.md` for the 4-Rule Single-Lane Protocol.

- **Blessed `main` SHA:** `2b989f26`
- **Currently Open PRs (Resolve First Before New Work per Rule 1):**
  - `#43` — `build(deps-dev): Bump concurrently from 9.2.5 to 10.1.0` (`dependabot/npm_and_yarn/concurrently-10.1.0`)
- **Current Repo & Branch Topology (Important Context):**
  - `main` currently carries the `Bobbys-Workshop--3.0.0` / Warp Zones base plus a `Super_Bobbys_World_of_Secret_Rooms` entry (see `BOBBYS_WORKSHOP_CURRENT_STATE.md` for legacy Workshop hardware state).
  - Active hidden-object / secret-room branches exist on origin and have not yet been unified onto `main`, including:
    - `feature/timed-hidden-object-library-20261127`
    - `feature/hidden-doors-scene-puzzles`
    - `feature/attic-threshold`
    - `feature/workshop-combination-dial`
    - `gameplay/basement-clue-key-gate`
    - `gameplay/hidden-wing-save-compatible`
    - `gameplay/workshop-coordinate-puzzle`
    - `product/house-hidden-doors-split`
    - `fix/hidden-doors-game-only-bundle-20261127`
  - Native mobile shells also live in `nextwave-app-redesigns` (`Apps/SuperBobbysSecretRooms`).

## Visual Target Lock (Do Not Regress)

- Target aesthetic: stylized Switch / PS5-grade 3D hidden-object dioramas with tactile interactive props, rich lighting, and readable clues — avoid splintering room puzzles across new parallel branches.

## Next Single Priority Task

1. Resolve open PR `#43` (`concurrently` bump).
2. Audit `feature/timed-hidden-object-library-20261127`, `feature/hidden-doors-scene-puzzles`, and `product/house-hidden-doors-split` (plus any local Windows `.glb` assets) so **one** unified PR off `origin/main` brings the best 3D hidden-object rooms cleanly onto `main`.
