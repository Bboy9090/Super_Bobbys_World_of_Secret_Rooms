# Portrait investigation camera: known limitations

Scope: the portrait (stage aspect 3:4) investigation camera on the procedural/GLB foyer. Landscape (2:1) is unchanged; projection parity was checked to 0 viewBox units against main.

- **Focus scroll on portrait zoom (fixed in emulation, not on device):** in expanded zoom on a portrait stage, focusing a hotspot could scroll the page so the stage left the screen. The focus handler now brings the portrait stage back into view. Verified in Playwright mobile emulation only.
- **Narrow stage:** on a 390×844 phone the 3:4 stage is about 240px wide, because the page chrome above it takes about 530px. Clue targets are small.
- **Opening pan is -2.4.** At this pan the wall seam, pocket watch, velvet glove, oil lantern and brass key are in frame. The wax seal and silver compass are not, and need the slider.
- **Rug is not a clue.** It is decorative and excluded from the reachability test.
- **Velvet glove and oil lantern at the pan limit:** the glove is only reachable near -2.75, and the lantern is at the edge of the frame at the opening pan.
- **Backdrop shows past the walls** at the pan limits.
- **Compass** on the main baluster-stair mapping is only reachable near +2.75 pan.
- **Input:** portrait uses a slider only. One-finger drag panning is not implemented on portrait stages.
- **Spec assertions changed** (disclosed): `investigation-view` expanded-height check now asserts "taller than 3:4 baseline and fits the screen" (was 2× baseline, which a 3:4 baseline cannot meet). The default-fit check now requires the plane to fill the viewport. The expanded stage check uses the stage aspect, not a hard-coded 2:1.
- **Browser-emulation only:** all checks run in Playwright Chromium with mobile emulation. No real device was tested.
- **Phone 390×844 portrait-stress TODO remains open.**
- **Persistence is not carried over.** The save-integrity work from the earlier PR #46 branch is not part of this camera redo.

### Story save verification
The v1 save key and schema remain compatible. Save success requires exact read-back of the new record; a prior parse-verified save is kept in a separate backup slot. If a damaged primary is loaded from a verified backup, the UI explicitly identifies it as the previous save, retains the damaged original and refuses further writes until repaired. Missing, inaccessible, and unsupported-version primary saves are not replaced with a backup. A detached backup (missing primary) or unsupported backup version is never silently repurposed. This is single-tab browser storage verification, not atomic cross-tab locking, physical durability, or native packaging/relaunch proof.
