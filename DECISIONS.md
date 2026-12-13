# Decisions log

This log records the choices that affect how the two systems behave and the alternatives I considered. 
## Project setup and verification

| # | Decision | Why I chose it |
|---|---|---|
| P1 | Started with [task-specification.md](task-specification.md) and the two project READMEs. | Together, they explain the scope and how to run each project. |
| P2 | I mapped `takeoff/` to `assessment_opentakeoff` and `cad/` to `assessment_freecad`. | Each directory’s README and code matched the corresponding description in the brief. |
| P3 | Ran the initial JavaScript tests with Node 24 and verified the final suite with Node 26.14 and `npm test`. | Both versions meet the project’s Node 20 minimum. |
| P4 | Committed the files as received before making changes. | The baseline, `cce91f3`, gives each change a common point of comparison. The repo is local. |
| P5 | Checked the height resolver, legacy migration, and preview transaction, then ran both workflows end to end. | Those checks cover the places where a result can look right in isolation but change after a reload or a recompute. |
| P6 | I ran both suites before changing the code. | Takeoff started at 98/98 and CAD at 75/75. Those runs established the baseline the brief asks us to preserve. |
| P7 | Kept detailed reproductions in each project’s `WORKNOTES.md` and summarized the findings in [HANDOFF.md](HANDOFF.md). | The reproduction steps and expected numbers are easy to find next to the code they exercise. |
| P8 | Used failing tests to reproduce defects and kept the fixes focused. | Each change can be traced back to a specific failure. |
| P9 | I kept the supplied tests and the CAD stand-ins as shipped. | The brief treats `cad/FreeCAD.py` and `cad/Part.py` as the test environment. The private suite uses those versions. |

## Takeoff decisions

| # | What I chose | What I considered and why |
|---|---|---|
| A1 ⚑ | For older walls with no `height_source`, start with the legacy pricing rule, `own height \|\| condition height`. An absent height or a legacy zero follows the condition. A positive height belongs to the wall. The loader records a note for legacy zeros and uses the saved area to resolve ambiguous cases. Cached quantities stay as saved on load. | Treating every legacy zero as an explicit zero or ignoring every legacy height could change the numbers on reopening or make the reported height disagree with the saved area. |
| A2 | Use `wallHeight` to resolve the effective height for pricing and reporting. | Storing the priced height in `computed` would change the cache shape the supplied tests expect. Sharing the resolver gives pricing and reporting the same rule. |
| A3 | Clearing a wall height removes `height_ft`. Saving always writes `height_source`. | An absent field is unambiguous. Writing `0` would reuse a valid measurement, and writing `null` would add another representation for the same state. The source field also lets the loader identify records written by older builds. |
| A4 | Recalibrate by measuring the geometry again. | Fixing the fast path for each measurement type would retain two ways to compute the same result. The shortcut had scaled areas linearly and stretched vertical legs. Re-measuring is cheap and follows the invariant in the brief. |
| A5 | Leave the quantity cache empty until the sheet has a scale. | I considered keeping zeros with a separate flag. An empty cache represents a quantity that hasn’t been measured yet. A measured zero still has a value, and setting the scale fills the cache. |
| A6 ⚑ | When the condition has no height and the wall has no override, report its wall area as unmeasured and still report its length. An explicit height of zero yields 0 SF. | Pricing the missing height at 0 SF would make it look like someone measured it as zero. Totals stay the same, but this changes the reported value for a missing height. A private test that expects `area_sf: 0` in that case would disagree. |
| A7 | Clamp net floor area at zero when deductions exceed the measured area, and add a warning to the roll-up row. | Keeping a negative floor area also reduced the wall total. Throwing would stop the roll-up. The warning keeps the bad input visible while the reported floor area stays physically possible. |
| A8 | Calculate materials from the measured quantity before waste, and keep rounding up material rows per sheet. | The brief specifies measured quantities as the basis for materials. Per-sheet rows still answer how much material each sheet needs. |
| A9 | Return `UserError` for unknown roles, too few vertices, nonnumeric or off-sheet vertices, and null heights. | These inputs previously produced quantities that could look plausible. API callers that sent them will now get an error. |
| A10 | Append a **Height source** column to CSV exports and add the `reassign_measurement` API operation. | Reports need to identify where the height came from, and CSV headers are append-only. |

## CAD decisions

| # | What I chose | What I considered and why |
|---|---|---|
| B1 | Keep one document transaction open throughout the preview. Commit closes it as an undo step. Cancel aborts it. | Manually restoring values and reapplying on commit could miss derived state or touched flags. The transaction restores those on cancel, and commit keeps the exact previewed state without another recompute. |
| B2 | Apply each drag update to the placements captured when the preview opened. | Applying and reversing every update would let rounding errors accumulate. Each drag update starts from the same placements. |
| B3 | Commit an already-open transaction before starting a preview. Starting another preview on the same document cancels the first. | Committing the existing transaction follows FreeCAD’s `openTransaction` behavior. The stand-in has one transaction slot, so nesting is unavailable. Raising an error would prevent callers from opening another session to compare. |
| B4 ⚑ | A polar or circular count of zero yields an empty array with `Count = 0`. | Upstream FreeCAD keeps the base and reports `Count = 1`. I kept the requested count because zero copies is a meaningful result. |
| B5 ⚑ | A circular spacing of zero produces a warning and leaves just the base, with `Count = 1`. | Zero spacing previously crashed and left stale elements. Keeping the base matches the existing result for negative spacing. An empty array or a raised error would give zero spacing its own behavior. |
| B6 ⚑ | When an array and its own base are both selected, moving them together still moves the copies twice. | That is how the direct commands and upstream FreeCAD behave. Dropping the base from the selection would change what the direct command does, and the preview needs to match it. |
| B7 | Rebuild arrays on recompute. Keep the placement-only shortcut for objects with no dependencies. | The shortcut could leave arrays with stale layouts. Tracking exactly which inputs changed could recover some speed, but rebuilding fixes the stale layout with a local change. |
| B8 | Leave a group’s own placement alone in move, rotate, scale, and preview. Treat a bare object like a list containing that object. | Groups have no geometry of their own, and the brief requires the two forms of a single-object selection to behave alike. |

## Checks I ran

The final runs used Node 26.14 with npm 11 and Python 3.14. Takeoff passed **173/173** and CAD passed **152/152**, including the end-to-end tests. I checked the diff against the baseline to verify that the supplied tests and CAD stand-ins stayed as shipped.

### Takeoff

- I ran three 54.4 LF walls through the public exports. One inherited a 9 ft condition height, one had an explicit height of 0, and one had an explicit height of 12 ft. I saved and reloaded the JSON, then changed the condition to 10 ft. Only the inherited wall’s area changed. Clearing an override removed `height_ft`. I also checked that pasting a wall with a zero-height override onto a 1/4-inch sheet reduced its length to 27.2 LF and preserved the zero height.
- I ran a 12-step estimator session through the public API using the shipped demo. It covered 0 and 11.5 ft overrides, a condition change from 9 to 10 ft, CSV export, a JSON round trip, recalibrating in both directions, duplication, reassignment, clearing, loading an older file, invalid input, and metric units. The P-2 walls, for example, totaled 762.2 SF before waste and 800.31 SF after 5% waste. Regenerating the demo fixture gave a byte-for-byte match.

### CAD

- I used a rotated base with three downstream arrays and dragged through 10°, 80°, −45°, 0°, and 30°. The committed document matched the preview exactly, and its serialized state matched a direct `rotate()` in a second copy of the document. Undo restored the pre-session state. Cancel restored the document and left the undo stack at its original state.
- I ran the suite and each module individually. The demo circular array matched my hand count of 1 + 7 + 14 = 22 elements. A seven-part interactive test on a rotated scene checked exact equality across the whole document, including all three downstream arrays.

I kept the end-to-end scripts as [takeoff/test/e2e-workflow.test.js](takeoff/test/e2e-workflow.test.js) and [cad/tests/test_e2e.py](cad/tests/test_e2e.py). Against the original code, 11 of the 12 takeoff steps and six of the seven CAD steps failed.

I fixed two issues in the temporary scripts along the way. One called `isTouched` as a method even though the stand-in exposes it as a property. The other cut a fixture at the wrong point.

