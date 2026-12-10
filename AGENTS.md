# AGENTS.md — Super Bobby's World of Secret Rooms

Read `CURSOR_RULES.md`, `CONTRIBUTING.md`, `BOBBYS_WORKSHOP_CURRENT_STATE.md`, and `CURRENT_STATE.md` before making changes. Preserve original artwork, puzzle mechanics, save compatibility, and product lineage boundaries (`Bobbys-Workshop--3.0.0` vs. `Super_Bobbys_World_of_Secret_Rooms` game).

## Multi-Agent Single-Lane Protocol (Mandatory Across Antigravity, ChatGPT/Codex & Claude)

To prevent duplicate rewrites and drifting parallel branches, **every agent working on this repository must follow these 4 rules**:

1. **Max 1 Open PR Per Game (Always Branch From `origin/main`):**
   - Check `gh pr list` before starting. If a feature/fix PR is already open, merge or close it first instead of opening a second PR.
   - Always start new work from fresh `origin/main` (`git fetch origin && git checkout -B <branch> origin/main`). **Never** branch off an older feature branch.
2. **Split Roles, Single PR Branch:**
   - **Builder** (e.g., Antigravity or Codex) implements features on the active PR branch.
   - **Reviewer / QA** (e.g., Claude or ChatGPT) runs tests/audits and pushes fixes to that **exact same PR branch** — never create a competing side branch.
3. **Update `CURRENT_STATE.md` on Every Merge:**
   - Every merged PR must update `CURRENT_STATE.md` at the repo root with the blessed `main` SHA, what currently works, visual/runtime locks, and the next single priority task.
   - Always read `CURRENT_STATE.md` first before changing any code.
4. **One Local Checkout Per Game:**
   - Keep a single local working folder synced to `origin/main` after each merge. Delete temporary/duplicate working copies once verified merged.

## SERAPH-ZERO preflight

Read INTEGRITY_POLICY.md and ZERO_ILLUSION_STANDARD.md before any edit. Reconcile the active PR, exact head, clean/dirty checkout, other agents, approved artwork and state before modifying. Preserve the single-lane protocol; no unauthorized merge, cleanup or publication. Establish a baseline, record scoped acceptance and rollback, execute real tests and retain negative evidence. Advance another authorized lane if blocked. Never confuse effort with accomplishment, and never confuse accomplishment with verified completion.
