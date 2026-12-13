# Investigation camera: known limitations

Recorded for the portrait investigation camera (`src/investigationCamera.mjs`). Landscape (2:1) is unchanged.

- **Decorative rug is not framed at 60% at any pan.** `rug` is a large floor prop, not a discovery. It is excluded from
  the pan-reachability test in `tests/foyerVisibility.test.mjs`. Every discovery and the other furnishings are reachable.
- **Velvet glove and oil lantern sit at the pan limit on the 3:4 stage.** `PAN_LIMIT` is 2.75. The glove and lantern are
  only in the comfortable 40–350px zone at about −2.75, so they are reached at the edge of the pan range, not in the middle.
- **Pan past the room walls shows the dark backdrop.** At the pan limit the window extends past the wall edges (x = ±4).
  The clear backdrop shows there. This is intentional so that far discoveries can be reached.
- **Phone first-screen fit caps the stage width.** The 3:4 portrait stage is capped at `(100dvh − 440px) × 0.75`
  (floor 240px). On a 390×844 phone this is about 303px wide, so the whole stage sits above y = 844. The hotspots scale with it.
- **390×844 (aspect 0.46) at pan 0 is still open.** The portrait TODO in `tests/foyerVisibility.test.mjs` stays open:
  the monocle needs a pan beyond `PAN_LIMIT` at that aspect.
- **Browser emulation only.** Chromium emulation with touch events. Not native fullscreen or physical-device qualification.
