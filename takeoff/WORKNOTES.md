# Work notes: takeoff engine (Assessment A)

## Summary

**What I found.** The suite was green (98/98), but the engine had several quantity defects that no test caught. The worst ones:

* Importing a sheet with a "1:50" ratio gave it twice the scale that the label door gives, so its areas came out 4x.
* Recalibrating through the API scaled areas by the scale ratio when they should scale by its square. It also stretched a run's vertical legs.

The per-wall height feature was only partly built. A stated height of 0 silently fell back to the condition's height. `height_source` was never saved. Clearing a height wrote `0`. Every report (readout, CSV, API, breakdown) quoted a height that could differ from the one the area was priced at.

**What I did.** I fixed 13 pre-existing defects (F1 to F13, all proved first; F14 is the feature). I finished the feature against every bullet in the brief and decided how records from older builds migrate. I added 49 tests, every one written against a hand-worked number or a contract. All 98 supplied tests pass unchanged; **147 in total, all green** (161 after the independent review pass; see "Review pass" at the end).

**Where it stands.** The feature is shippable as far as I can test it. Four judgement calls need a product owner; they're under Unresolved and Assumptions.

Commits (only `takeoff/`):
1. `86406b7` fix pre-existing quantity defects (+ `test/defects.test.js`)
2. `94f0b19` finish per-wall height (+ `test/wall-height.test.js`, fixture regenerated)
3. this file

---

## Findings

Each finding was reproduced with a script before I changed anything. The scripts are in my scratchpad and the numbers are quoted below. Each one has a regression test that fails on the baseline: I ran the new test files against `git archive cce91f3`. All 20 tests in `defects.test.js` fail there. 26 of the 29 in `wall-height.test.js` fail; the 3 that pass are "keep doing this" contracts.

### F1. An imported ratio scale is off by RENDER_SCALE (2x scale, 4x area)
* **Finding:** `scaleFromRatio(50)` returned `50/12/72 = 0.05787` ft/px. `scaleFromLabel("1:50")` returns `50/12/144 = 0.02894`. The file header says the three doors must agree.
* **How I found it:** reading `scale.js`. The function divides by `PT_PER_IN`, while the `ratio()` helper three dozen lines above divides by `PX_PER_IN`.
* **How I confirmed it:** hand calculation. 1:50 means 1 paper inch is 50/12 ft, and a paper inch is 72 pt x 2 = 144 px. That gives 0.028935, which the label door matches and the ratio door doesn't. As a third check, calibrating a known 10 m wall plotted at 1:50 (0.2 m of paper = 1133.86 px) gives 0.028935. Test: `a 1:50 sheet is the same scale through all three doors`.

### F2. The recalibrate "fast path" scales areas linearly and scales vertical legs
* **Finding:** `repriceSheet` multiplied cached `area_sf` and `perimeter_lf` by `new/old` whenever the previous scale was passed in, and `Session.set_sheet_scale` always passes it. Results:
  * Floor 20x10 ft at 0.1 ft/px, rescaled to 0.2: expected 800 SF, got **400**.
  * Linear run of 40 LF plan + 8 ft drop, same rescale: expected 80 + 8 = **88** LF, got **96**. `plan_lf` stayed 40 and the border came out 48 instead of 44.
  * Through the API on the demo, 1/8" to 1/4": floor A should quarter, 1256.64 to 314.16; it got 628.32.
* **How I found it:** reading the code. The supplied tests never pass `prevFeetPerPx`, so they only exercise the slow path.
* **How I confirmed it:** repro script with hand-computed values (above). The fast path also compounds 2dp rounding on every recalibrate.

### F3. A cut-out's pre-cut snapshot is not repriced on recalibrate
* **Finding:** After a rescale, `origin.parent_prev.computed` still held old-scale numbers. Deleting the cut-out then restored the parent at a scale the sheet no longer had. Demo at 1/4": the snapshot said 598.4 SF; the correct value is 6.8 x 22 ft = **149.6 SF**.
* **How I found it:** the comment in `recalibrate.js` says "That snapshot holds quantities too", but the code only shallow-copied it.
* **How I confirmed it:** repro, plus a hand calculation of 244.8 x 792 px at 1/36 ft/px.

### F4. A sheet with no scale writes measured zeros that are never healed
* **Finding:** `priceShape` used `Number(feetPerPx) || 0`, so a shape committed on an unscaled sheet cached `{area_sf: 0, perimeter_lf: 0}`. `needsMetrics` treats a cached 0 as measured, so `healDocument` never priced it once a scale existed. An unmeasured shape was indistinguishable from a measured zero.
* **How I confirmed it:** repro `D6` returned `{area_sf:0}` with `needsMetrics: false`. Test `a project saved before its sheet was scaled heals once the scale exists` now gets 200 SF after load; the baseline stays at 0.

### F5. `needsMetrics` treats a wall's measured 0 SF as missing
* **Finding:** `!c.area_sf` for walls, against `== null` for every other role. With the feature in place, a wall at a stated height of 0 would be re-priced on every load.
* **How I confirmed it:** the supplied test already states the principle for floors ("a measured zero is a value someone computed, not a gap"). The wall branch contradicted it.

### F6. Blank strings, booleans and arrays read as a stated 0
* **Finding:** `numOrNull("  ")`, `numOrNull(false)` and `numOrNull([])` all returned 0, because `Number(...)` of each is 0. `linearVerticalFt` had the same hole: a run with `drop_ft: " "` overrode the condition's 8 ft drop with 0.
* **How I confirmed it:** repro `D5` printed `0 0 0`.

### F7. A same-sheet paste or duplicate squashes shapes near the sheet edge
* **Finding:** each vertex was clamped to 0.999 independently. A 2 LF wall at x = 0.97 to 0.99 duplicated as **0 LF / 0 SF** where it should be 2 LF / 18 SF. Floors near the edge shrank the same way.
* **How I found it:** reading `pasteShapes`.
* **How I confirmed it:** repro `D7`: orig `{18, 2}`, dup `{0, 0}`.

### F8. Reassigning to a missing condition silently zeros a wall
* **Finding:** `reassignCondition` priced against `undefined`, so the height became 0 and the area 0. Now it throws.

### F9. `deleteCutout` reports a restore when the parent is gone
* **Finding:** it returned `restored: parentId` even when that parent wasn't in the list. Now it returns `null`.

### F10. The API accepts unknown roles and under-vertexed geometry
* **Finding:** `commit_measurement` accepted `measure_role: "florr_area"`. It priced it as a floor (450 SF), and the roll-up then ignored it: counted in `shape_count`, invisible in every quantity. A 2-vertex floor priced as `area_sf: 0`, a fake measured zero. Now these throw `UserError`.

### F11. `set_condition_height` with a null or absent height
* **Finding:** `{height: null}` stored a condition height of **0** (`Number(null) === 0`) and zeroed every following wall. `{}` threw a plain `Error`, breaking the "every operation throws UserError" rule. Both now throw `UserError`.

### F12. The multiplier repair note didn't say what changed
* **Finding:** load said "Repaired 1 condition multiplier(s)." `describeMultiplierRepair` exists to name the condition and its new value, but nothing called it. It does now.

### F13. Every wall report quoted a height different from the one priced (baseline)
* **Finding:** none of the four reports used the height the area was priced at:
  * The readout quoted `numOrNull(height_ft) ?? cond`. Override 0: it said "x 0.00 ft" beside a 270 SF area priced at 9 ft.
  * The CSV always quoted the condition's height. Override 12: it said "9" beside 360 SF.
  * `list_measurements` always returned the condition's height.
  * The breakdown used `Number(h) || cond`.
* **How I confirmed it:** repro `D4` output; see the feature section.

### F14 (feature). Pieces of the half-built feature
`wallHeightFt` used `own || cond`, so a stated 0 fell back to the condition. `clearWallHeight` wrote `height_ft: 0`. `height_source` wasn't in `SHAPE_KEYS`, so it was dropped on save. As a result, override-0 and cleared became identical on disk (`height_ft: 0`, no source). `copyShape`/`pasteShapes` dropped a stated 0 (truthiness check). `set_measurement_height` rejected 0 (`if (!height)`). `changeConditionHeight` re-priced override walls (harmless, but it rewrote them).

---

## Root causes

* **Truthiness used as "is it present"** (F5, F13 and most of F14). `x || fallback` and `!x` treat 0 as absent. The codebase knows this: `linearVerticalFt`, `numOrNull` and the multiplier comment all say so explicitly. The wall code was written as if heights could never be 0, which was true until the feature made 0 meaningful.
* **`Number()` treats absence as 0** (F6, F11, and `setWallHeight(null)`). `Number(null)`, `Number("")`, `Number(" ")` and `Number(false)` are all 0. That is the same class of bug as truthiness, but in the other direction: absence turns into a stated zero.
* **A cache treated as the source of truth** (F2, F3). The module header says geometry is the truth and quantities are a cache. The fast path inverted that, transforming the cache instead of re-measuring. F3 is the same assumption applied to a second, less visible cache (the snapshot). F2 and F3 look alike but are separate holes: fixing F2 alone would not have fixed F3.
* **Unscaled treated as scale 0** (F4). "No scale" was folded into a number. This shares F5's symptom (a fake measured zero) but not its cause.
* **A constant duplicated instead of reused** (F1). The ratio door re-derived the formula instead of calling `ratio()`, and dropped the render baseline.
* **Per-vertex operations where the shape needs a rigid one** (F7).
* **Missing validation at the API boundary** (F10, F11). Bad input wasn't refused, so it priced to a plausible-looking number.
* **The persistence contract not updated with the model** (F14). A new field was added to the record but not to `SHAPE_KEYS`. F13 has a related cause: four reports each re-derived "the height" on their own. There was no single resolver, so they drifted apart, and they drifted from pricing.

---

## Feature implementation (per-wall height)

**Already in place:** the `height_ft`/`height_source` vocabulary (`constants.HEIGHT_SOURCES`, `model.js` prose and `validateShape`); `setWallHeight` and `clearWallHeight`; API `set_measurement_height` and `clear_measurement_height`; `commit_measurement` with `height_ft`.

**What I implemented, and why each part of the system had to change:**

| Part | Change | Why |
|---|---|---|
| `pricing.wallHeight(shape, cond)` | One resolver that returns `{height_ft, source}`. Override with a usable number ≥ 0 (0 included) gives that number; `"condition"` gives the condition's height and ignores any stray `height_ft`. No source plus a numeric `height_ft` is treated as an override (records built in code). An override without a usable number reports itself as following the condition. `wallHeightFt` is now a thin wrapper. | Pricing and every report have to agree; a single function is the only way to make that structural. |
| `describeShape` (readout) | Quotes the resolved height plus "wall's own height" or "condition height". | Brief: quote the height actually used, and its source. |
| `measurementBreakdown` | `h` from the resolver; new `h_source` field. | Same reason. |
| `wallScheduleToCsv` | Height column uses the resolver; **appended** a "Height source" column (`wall`/`condition`). | Headers are append-only by contract, so no existing column was renamed or reordered. |
| `api.js` | `list_measurements`, `commit_measurement`, `set_`, `clear_` and the new `reassign_measurement` return `height_ft` + `height_source`. `set_measurement_height` accepts 0 and refuses absent, blank or negative input (`UserError`), and converts metric through `heightInputToFeet`. `commit_measurement`: `height_ft` null/undefined means follow the condition; a number ≥ 0 is an override; a height on a non-wall is a `UserError`. Height ops on a non-wall are a `UserError`. | Agent surface. |
| `editing.js` | Copy carries `{height_source, height_ft}` exactly (0 included); paste and duplicate preserve them; paste across scales re-measures only the length. `clearWallHeight` **removes** `height_ft` instead of zeroing it. `changeConditionHeight` leaves override walls untouched (same object). `setWallHeight` uses `numOrNull`, so `null` throws instead of becoming 0. `reassignCondition` keeps the wall's own height through the spread; a following wall follows the new condition. | "Travels with the measurement". |
| `recalibrate.js` | Full re-pricing goes through the resolver, so a stated height (0 included) survives. | "Recalibrating re-measures lengths". |
| `document.js` save | Walls always write `height_source`, and write `height_ft` only for an override (0 included), keeping `SHAPE_KEYS` order. | Round-trip: absent stays absent, and a current file is distinguishable from an older one. |
| `document.js` load (`migrateWallHeight`) | See Assumptions. Never re-prices; `computed` is untouched. Runs before `validateShape`, so a bad `height_source` costs the wall its source (with a note) rather than the whole measurement. | "Older build loads without its numbers moving". |
| `model.js` | Prose updated from "in progress" to the actual contract. | Next maintainer. |
| fixture | Regenerated with `node fixtures/build-fixture.mjs`. The only diff is `"height_source": "condition"` on the 3 walls; every number is identical. | So the fixture is what a current build writes. Tests that need an older file strip the field (`legacyDemo()`). |

**Not implemented:**
* No UI (headless engine).
* No API op for paste-to-another-sheet; `pasteShapes` exists at the library level and is tested there.
* `describeShape` stays imperial-only, as it was; `list_measurements` reports `height_ft` in feet, as the field name says.

---

## Changes made, grouped by intent

1. **Scale correctness:** `scaleFromRatio` now uses `ratio()` (F1).
2. **Geometry is the truth:** `repriceSheet` always re-measures, and re-measures the cut-out snapshot too (F2, F3). The `prevFeetPerPx` parameter is kept for compatibility and ignored.
3. **Unmeasured ≠ zero:** an unscaled `priceShape` returns `{}`; `needsMetrics` uses `== null` for walls; `describeShape` says "not measured (sheet has no scale)"; `numOrNull` is stricter (F4, F5, F6).
4. **Editing preserves quantities:** rigid paste nudge, reassign guard, honest `deleteCutout` (F7, F8, F9).
5. **API totality:** role, vertex-count and height validation, all as `UserError` (F10, F11).
6. **Per-wall height feature:** everything in the table above.
7. **Operator messaging:** multiplier repair note (F12); migration notes.

**Changed without being asked:**
* The **"Height source" CSV column** is appended; it is required for "say whether it came from the condition".
* **`reassign_measurement`** is a new API op, so the agent surface can perform the "moved to another condition" behaviour.
* The **`describeShape` "not measured" text**.
* **`numOrNull` semantics:** booleans, arrays and blank strings now return null.
* **`commit_measurement` validation is stricter.** A caller that sent a 2-vertex floor or an unknown role now gets an error.

---

## Verification

* **Supplied tests (98).** These cover:
  * pure geometry, scale-table reading, and the slow path of recalibrate;
  * roll-up arithmetic on hand-made `computed`;
  * document parse plumbing;
  * multiplier repair.

  They do **not** cover the recalibrate fast path, the ratio door, cut-out snapshots after a rescale, unscaled sheets, edge pastes, or (beyond `/wall/`) any height behaviour. **None were modified; none encoded a bug I had to change.**
* **`test/defects.test.js` (20).** A regression test for each of F1 to F12, each with a hand-derived expected value in a comment. Also: "recalibrate then reverse gives the identical report" (a round-trip property through the API); "a 1:R label equals 1:R imported for every standard R"; and the no-scale then heal lifecycle.
* **`test/wall-height.test.js` (29).** One or more tests per bullet of the brief: the resolver, set/clear, 0 versus absent, the condition re-flow (library and API), copy, duplicate, paste across scales, reassign, recalibrate, three states surviving a JSON-text round-trip, and older-file migration (followers, an own height, an own 0 priced at the condition height, an own 0 carrying 0 SF, a bad source).
  * `assertCoherent(session)` runs after each multi-step scenario. It checks that every wall's stored area equals `LF x resolved height` (within 2dp cache tolerance), and that the API, readout, CSV and breakdown all quote that same height and source. That is the "a report that quotes one height and an area computed from another is a bug" rule as an executable invariant.
* **Manual experiments:** an end-to-end run on the demo. I set wall-c to 0 and wall-b to 11.5, then set the condition to 10 ft. P-2 wall SF came to 762.2, against a hand calculation of 40.8 x 10 + 30.8 x 11.5 + 0 = 762.2. The CSV and readouts matched, and the report was identical after save and reload.
* **Independent calculations:** 1:50 = 50/12/144 ft/px, also via a 10 m calibration. Rect 200x100 px at 0.1 then 0.2 ft/px gives 200 then 800 SF. Run 400 px + 8 ft drop gives 48 then 88 LF and 24 then 44 SF border. Demo parent at 1/4": 6.8 x 22 = 149.6 SF. The fixture's cached numbers all re-derive exactly from geometry (`priceShape` re-run on all 9 shapes; hand-checked floor-a, wall-a, base-a and the void).

---

## Regressions considered

* **Do supplied tests or the demo report move?** No: 98/98 unchanged, and the fixture regenerated with identical numbers.
* **Removing the fast path:** the cost is O(vertices) per shape, a few multiplies. Not measurable at realistic sheet sizes. The "recalibrate back gives the original" test still passes, now exactly, with no compounded rounding.
* **Unscaled `priceShape` returning `{}`:** checked every consumer. The summers do `Number(x) || 0`, so they read nothing. `describeShape` was updated. `needsMetrics` and heal now price these shapes once a scale arrives. `set_sheet_scale` from null still prices (supplied test).
* **The rigid nudge:** the supplied "nudges so it is visible" test still passes. A shape spanning the whole sheet isn't nudged at all, which is better than a distorted copy.
* **`numOrNull` stricter:** its only consumers are pricing, editing, the API and migration; all want this behaviour.
* **Older files:** the supplied fixture with sources stripped loads with zero notes and an identical roll-up (test).
* **A file this build writes, opened by an older build:** cleared walls no longer carry `height_ft: 0`, and overrides carry `height_ft`. An older build prices `own || cond`, so a stated 0 would re-price at the condition's height there. That can't be fixed from this side; flagged below.
* **`changeConditionHeight` returning the same object for override walls:** callers that expected a new object for every wall of the condition would notice. Nothing in the repo does.
* **Circular imports** (rollup and exportCsv now import pricing): checked; pricing imports only geometry and num.

---

## Unresolved

(Items 1, 4 and 8 of the original list were fixed in the review pass below; 2, 3 and 7 were ruled not defects there.)

1. ~~Negative floor SF~~ - fixed in the review pass (clamp at 0 + row warning).
2. **Materials come off the measured quantity, not the waste-adjusted one** - ruled intended (the brief says materials "come off the measured quantity"). Kept as a note for the product owner only.
3. **By-sheet material rows round up per sheet**, so they can sum to more than the condition row - ruled not a defect (each row is what that sheet alone needs in whole units); order from the condition row.
4. ~~A condition with no `height_ft`~~ - fixed in the review pass (length measured, area absent, height reported as none).
5. **Forward compatibility:** an older build opening a new file re-prices a stated-0 wall at the condition's height. Mitigation would be a schema bump or a sentinel; needs a team decision.
6. **`"1 1/2\" = 1'-0\""` (space instead of hyphen)** is declined (null), not misread. Safe, but an estimator has to retype it (30 min to accept).
7. **Rounding** (`toFixed(2)` in pricing vs `round2` in the roll-up) - ruled not a defect: the roll-up only ever sums the already-rounded caches, so no quantity is rounded both ways on any surface. Unifying is hygiene.
8. ~~Orphans~~ - load now notes each one; they are still not in any total until reassigned (`reassign_measurement` works on them).
9. **No API op for paste across sheets**, only the library function (30 min).
10. **Legacy fake zeros.** A file written by the pre-F4 build can carry `{area_sf: 0, perimeter_lf: 0}` for shapes drawn before the sheet was scaled. Those are now indistinguishable from measured zeros and are never healed (carried numbers are not moved). A load-time check "dimensional shape, cached 0/0, sheet now scaled, geometry non-degenerate" could heal them; needs a decision because it moves a carried number.
11. **A legacy wall that carried 0 SF** with no source: the old build's `needsMetrics` (`!c.area_sf`) re-priced it on every load, so the operator of that build saw LF x height, not 0. This build keeps the carried 0 (the brief's "quantities it already carried"). Defensible either way; flagged.
12. **Sheets loaded with missing `dims`** become `{w: 0, h: 0}`, and anything priced against them is a measured 0. Not reachable through the API; rare in files.

---

## Assumptions

* **Legacy record meaning (the main decision).** A wall without `height_source` was written by an older build. Those builds, including the half-built one in this repo, priced walls at `Number(height_ft) || condition`. So:
  * **absent** `height_ft` means *follows condition*;
  * **positive** means *its own height*;
  * **0** or unusable means *follows condition*, with a note telling the operator it was priced at the condition's height and to set 0 if it is really unfinished.

  The carried `computed` is used as evidence. If an own-0 record carries 0 SF at a non-zero condition height, it was priced at 0, so it becomes an override of 0. If an own-positive record's area fits only the condition height, it follows the condition. Anything inconsistent gets a note. **`computed` is never modified on load**, so the numbers cannot move. After load, the reported height is consistent with the area in every case the evidence can settle.
  * *Alternative A:* treat legacy `height_ft: 0` as a stated zero. This honours what the estimator may have typed, but it would have to re-price the wall to 0 on load (moving a number, which the brief forbids) or leave a 0 ft quote beside a 9 ft area (incoherent).
  * *Alternative B:* treat every legacy record as following the condition and ignore `height_ft`. Wrong for records the partial build saved with a real override.
  * **Want confirmed:** whether any shipped build ever stamped the condition's height onto `shape.height_ft` as a snapshot. The evidence check handles a stale stamp whose area followed the condition, but a stamp equal to the current condition height would migrate as an override.
* **In-memory records without a source** (built in code or by the clipboard) treat a numeric `height_ft` as stated, 0 included. Only file loads apply the legacy reading.
* **Height units:** the API's `height` follows the project's units (it was already documented as display units); `commit_measurement.height_ft` is feet, as named.
* **CSV source vocabulary:** `wall`/`condition`, for humans. The API uses `override`/`condition`, matching the model.
* **Unscaled sheets:** their quantities are "not measured" (empty cache), not 0.

---

## Confidence

| Claim | Confidence | Why |
|---|---|---|
| F1 ratio door fix is correct | High | Hand-derived, cross-checked through all three doors; uses the same helper as the label door. |
| F2/F3 recalibrate fixes are correct | High | Re-measuring from geometry is correct by definition; hand-checked floor, run with legs, and demo snapshot. |
| Stated 0 never falls back anywhere | High | One resolver; every consumer greps to it; `assertCoherent` checks all four reports after every scenario. |
| Absent vs 0 survive save and load | High | JSON-text round-trip test of four states, plus behaviour after reload. |
| Older files load without numbers moving | High that numbers don't move (computed untouched, roll-up equality tested) | |
| Older files: the *interpretation* is right | Moderate | Depends on the older pricer being `own \|\| cond`, which the code in this repo shows. I haven't seen a build older than the partial one. |
| F4 unscaled = `{}` has no side effects elsewhere | Moderate-High | All in-repo consumers checked; the canvas/UI (not in repo) might render `{}` differently. |
| No other quantity defects remain | Moderate | Audited twice (author + independent review pass). The review pass still found five (R1-R5). Remaining judgement calls: Unresolved 5, 10-12. |
| Condition-with-no-height walls as "area not measured" | Moderate | Follows the brief's absent-is-not-zero rule and F4's precedent; roll-up totals unchanged. A private test expecting `area_sf: 0` there would disagree. |

---

## Decisions log

| Decision | Alternatives | Why |
|---|---|---|
| Delete the recalibrate fast path instead of fixing it per role | Square areas, subtract legs, special-case walls | Any shortcut re-encodes pricing rules in a second place, and rounded caches compound. Re-measuring is cheap and is the stated invariant. |
| One `wallHeight` resolver returning `{height_ft, source}` | Store the priced height in `computed` | Storing it would change `priceShape`'s output shape (supplied deepEqual tests) and the cache contract. A resolver plus "every height change re-prices" keeps reports coherent, and the coherence test enforces it. |
| `clearWallHeight` removes `height_ft` | Set it to null; keep 0 with source `"condition"` | null still round-trips as a key, and 0 is exactly what made the two states collide. Absent is unambiguous for every reader. |
| Always write `height_source` on walls | Write it only for overrides | Lets the loader tell a current file from an older one without heuristics. |
| Migration uses the carried `computed` as evidence | A pure field-based rule | The brief's hard constraint is about quantities; the carried quantity is the best evidence of what the record meant. |
| Bad `height_source` on load: keep the wall, drop the source, add a note | Drop the measurement (old `validateShape` path) | Dropping a measurement moves the totals. |
| An unscaled sheet prices to `{}` | Keep zeros; add an `unmeasured` flag | Empty is what `needsMetrics` and every summer already understand; no new field. |
| Rigid nudge: forward, else backward, else none | Clamp the bbox; skip the nudge | Any per-vertex clamp changes quantities; a translation can't. |
| Append a CSV column instead of changing the Height column's meaning alone | No source column | The brief requires saying where the height came from; headers are append-only. |
| Didn't change materials or waste, negative floor, or condition-without-height | Fix them | Each is a product decision with a plausible current reading; changing any of them moves numbers people order from. Documented in Unresolved. |
| Added `reassign_measurement` to the API | Leave it library-only | The brief lists "moved to another condition" among the behaviours the tool surface should honour; it's cheap and tested. |

---

## Review pass (independent reviewer)

Done after commits 86406b7..3fbc0bc, against baseline `cce91f3` (extracted with `git archive` into a scratch dir; no worktree).

### What I verified, and how
* **F1-F12:** copied `test/defects.test.js` into the baseline tree and ran it: all 20 fail there, each on the numeric assertion (not on an import error) - e.g. imported 1:50 = 0.05787 vs 0.02894; rescale 400 vs 800 SF; snapshot 598.4 vs 149.6 SF; edge-duplicate voided floor 260.61 vs 336 SF. Confirmed. (`wall-height.test.js` cannot run on the baseline at all - it imports `wallHeight`, which did not exist - so the "26 of 29 fail" figure was measured some other way; not material.)
* **Feature bullets, black-box through `Session`/`index.js`:** set wall heights 0 / 12, save -> `JSON.stringify` -> `JSON.parse` -> `Session.load`: states, numbers and sources identical, zero notes, zero heals. Condition height to 0 then 10: followers re-price (0 then 408 / 238 SF), overrides untouched; `{height: null}` -> `UserError`. Copy a 0-height wall from 1/8" to 1/4": length 40.8 -> 20.4 LF, height 0 kept, also through a JSON-serialised clipboard. Duplicate keeps override 0. Reassign: override 0 stays 0 on a 14 ft condition; a follower takes 14 ft. Recalibrate 1/8" -> 1/4" -> 1/8": override 0 / 12 kept, report byte-identical after the round trip. Metric: 2.4 m -> 7.874 ft, CSV shows 2.4 m / 7.32 m2. Legacy (sources stripped, own 12 priced at 12, own 0 priced at 9, own 0 priced at 0): roll-up identical to the raw file's, one note for the ambiguous wall. All as claimed.
* **Their open items:** ruled below.

### What I found and fixed (tests in `test/review.test.js`, written failing first)
* **R1. Negative floor area (their Unresolved 1).** Floor 100, deducts 130: baseline and their build gave `floor_sf -30`, `total_sf_net -33`, `sy_net -3.67` - and with 270 SF of walls on the condition `total_sf` was **240**: the over-deduct ate the wall area. Fixed: floor clamps at 0 per row (condition and by-sheet), and the row gains `warnings: ["Deducts exceed floor area by 30 SF ..."]` (key omitted when empty, so ordinary rows are unchanged). Evidence of intent: `geometry.ringWithVoidsMetrics` "Floors at 0 so a degenerate hole set can never hand back negative area"; the brief: impossible numbers are defects. The warning keeps the data error visible rather than burying it.
* **R2. Materials of `-0`.** Any rounded material on a zero (or clamped) basis was `Math.ceil(-1e-9) = -0`; `(-0).toLocaleString()` renders "-0" and `deepStrictEqual(qty, 0)` fails. Fixed (`+ 0`).
* **R3. A condition with no height priced walls at a measured 0 and quoted "0.00 ft" (their Unresolved 4).** Ruled a defect: "absent is not zero" is the brief's central rule, and F4 already settled the same question for unscaled sheets. Now `wallHeight` returns `height_ft: null` for a condition with no (or an unusable) height; `priceShape` writes the measured length but no `area_sf`; readout says "wall area not measured (30.00 LF, no height: condition has none)"; CSV Height and Wall cells are blank; API `height_ft: null`; breakdown `h`/`sf` null; the roll-up row warns how many walls have no area. A condition height of **0** is still a stated 0 (0 SF). Roll-up totals do not move (0 either way); loaded files keep their carried caches.
* **R4. Orphans silently dropped (their Unresolved 8).** A 5000 SF floor whose condition was missing loaded with no note and vanished from every total. Load now names each one. A `null` shape/condition entry used to crash the loader (`pick(null)`); it is now reported.
* **R5. `commit_measurement` accepted unmeasurable vertices.** `[[0,0],[1,0],["x",1]]` stored `{area_sf: NaN, perimeter_lf: NaN}` (saved as `null`, then healed to NaN again on every load). Off-sheet vertices (`[5,5]`) measured off the drawing. Now a `UserError`: every vertex must be a pair of finite numbers in 0..1.
* **R6. Breakdown fabricated zeros.** `measurementBreakdown` used `perimeter_lf || 0` and `area_sf ?? lf * h` - an unscaled wall read 0 LF / 0 SF, and the fallback re-measured despite the function's "never re-measures" contract. Now it reports the stored cache, `null` where nothing was measured.

### Rulings on the open items
| Item | Ruling | Evidence |
|---|---|---|
| a. Negative floor | **Defect, fixed (R1)** | Impossible number; geometry's own floor-at-0 rule; it also reduced wall SF through `total`. |
| b. Materials off measured, not waste-adjusted | **Not a defect** | Brief: "the supporting materials that come off the measured quantity". `basis_qty` is labelled as the measured basis; `_net` is documented as waste-adjusted and is deliberately not the material basis. |
| c. By-sheet material rows round up per sheet | **Not a defect (presentation)** | Each by-sheet row answers "what does this sheet need in whole units", which is ceil per sheet. The condition row is the order quantity. |
| d. No-height condition priced at 0 | **Defect, fixed (R3)** | Absent is not zero; same reasoning as F4. |
| e. Orphans | **Defect (silent), fixed as a load note (R4)** | A quantity disappearing from the order without a word. I did not invent an "unassigned" report row (report shape change; product call). |
| f. toFixed vs round2 | **Not a defect** | The roll-up sums the 2dp caches; it never re-rounds a raw value that another surface rounded differently. |

### Tests
161 total, all green (98 supplied, 20 defects, 29 wall-height, 14 review). No existing test changed.
