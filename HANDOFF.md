# Handoff

Both features are complete against the brief. All 173 takeoff tests and all 152 CAD tests pass. The work notes have the reproduction steps, expected values, and test details for each finding. [Takeoff work notes](takeoff/WORKNOTES.md) · [CAD work notes](cad/WORKNOTES.md)

| | Tests before | Tests after | Supplied tests changed | Baseline commit |
|---|---|---|---|---|
| A: takeoff engine (`takeoff/`) | 98 | **173 passing** | none | `cce91f3` |
| B: Draft placement (`cad/`) | 75 | **152 passing** | none | `cce91f3` |

Run the suites from the repo root. Takeoff requires Node 20 or later. CAD uses Python 3.

```sh
(cd takeoff && npm test)
(cd cad && python3 run_tests.py)
```

## What changed

### Takeoff

The quickest way to see the problem is to load the same scale two ways. A sheet imported at 1:50 produced four times the area of a sheet set to the equivalent scale by label. Recalibration had its own problem: doubling the scale doubled the cached area when it should have quadrupled it. And if you removed a cut-out after recalibrating, the old numbers came back.

The wall-height feature exposed a smaller-looking bug with the same consequence. A wall marked zero could end up priced at the full condition height. Clearing the height also wrote a zero, so the file couldn't reliably tell those two cases apart. Pricing and reporting now use the same height rule, and the loader keeps the quantities already saved in older files. Takeoff has 19 fixes in all (F1–F13 and R1–R6).

### CAD

The bug you could feel was a preview that changed as you dragged back and forth. The bug you might miss was what happened afterward. Commit could apply the transformation twice, and cancel could put an object back while leaving a downstream array in its previewed state. Arrays also kept old copies after deriving zero elements, and a circular array could go out of plane when its base was rotated.

A preview now lives inside one document transaction. Commit keeps the state on screen as one undo step, and cancel restores the document, including the arrays that depend on it. CAD has 17 fixes in all (F1–F12 and R1–R5).

I'd like to confirm the five items marked **⚑** under [Assumptions](#assumptions) before release. The test results cover the behavior described here. [Unresolved](#unresolved) lists the cases that still need a decision or more work.

## Findings

Each finding has a matching entry in the project’s work notes. The reproductions were run before the fixes, and expected values were calculated by hand or checked by a second method. Each finding has a regression test that fails before its fix.

### A: Takeoff

| ID | Finding | Expected vs. original result |
|---|---|---|
| F1 | `scaleFromRatio` dropped the 2× render baseline, so a scale imported as a ratio differed from the same scale entered as a label | 1:50 → 0.02894 ft/px vs 0.05787 (areas 4×) |
| F2 | The recalibrate fast path (always taken by the API) multiplied cached area by new/old scale and stretched vertical legs | 800 SF vs 400. Run: 88 LF vs 96 |
| F3 | Recalibrating left the cut-out’s saved snapshot at the old scale. Removing the cut-out restored those quantities | 149.6 SF vs 598.4 |
| F4 | An unscaled sheet cached measured zeros and kept them after calibration | 200 SF after calibration vs. 0 SF |
| F5 | `needsMetrics` read a wall's measured 0 SF as missing (`!area` vs `== null` for every other role) | — |
| F6 | `numOrNull(" " / false / [])` returned 0, and so did a blank `drop_ft` (overriding the condition's 8 ft) | null vs 0 |
| F7 | Paste or duplicate near the sheet edge clamped each vertex separately, squashing shapes | 2 LF / 18 SF vs 0 / 0 |
| F8 | Reassigning to a missing condition silently zeroed a wall | Now refused |
| F9 | `deleteCutout` reported a restore when the parent was gone | — |
| F10 | The API accepted unknown roles (priced, then invisible in the roll-up) and 2-vertex floors (a fake 0 SF) | Now `UserError` |
| F11 | `set_condition_height {height:null}` stored 0 and zeroed every following wall | Now `UserError` |
| F12 | The multiplier-repair load note didn't say which condition or what it now bills at | — |
| F13 | None of the four wall reports used the height the area was priced at | "× 0.00 ft" beside 270 SF. CSV "9" beside 360 SF |
| R1 | A floor went negative when deducts exceeded it, and the negative ate wall SF in `total_sf` | floor 0 SF and total 270 SF vs. floor −30 SF and total 240 SF |
| R2 | Materials on a zero basis showed `-0` | — |
| R3 | Walls on a condition with *no* height were priced at a measured 0 and quoted "0.00 ft" | Now "area not measured" |
| R4 | Measurements on a missing condition dropped out of every total silently. A `null` entry crashed the loader | 5000 SF vanished, with no note |
| R5 | `commit_measurement` accepted non-numeric or off-sheet vertices | Stored `area_sf: NaN` |
| R6 | The breakdown invented zeros (`lf \|\| 0`) and re-measured despite its "never re-measures" contract | — |

### B: CAD

| ID | Finding | Expected vs. original result |
|---|---|---|
| F1 | An array that derives no elements kept the old Count, PlacementList and Shape | Count 0 vs 3 |
| F2 | Polar `NumberPolar=0` and circular `NumberCircles=0` still gave one element. Polar with 1 element over a partial sweep crashed | 0 vs 1, and a ZeroDivisionError |
| F3 | Circular array: `comp=False` converted the centre into the local frame but not the axis | With the base rotated 90° about X, z = 0 vs. z = ±43.3 |
| F4 | The placement-only rebuild shortcut fired when array and base both changed before one recompute | Array z [9,9] vs [0,0] |
| F5 | `Array.onDocumentRestored` didn't chain up, so stale `props_changed` survived reopen | — |
| F6–F8 | `get_type`, `get_real_name("Level2Walls003")` → "Level", and `is_closed_edge` true on an open wire: all contradicted their own docstrings | — |
| F9 | `scale` moved a group's own placement. With `copy=True` the new group linked the *original* children | — |
| F10 | A scale of 1 wasn't the identity | 0.1 → 0.09999999999999998 |
| F11 | A wire cut to fewer than two points kept its old Length and Area | — |
| F12 | `DraftVecUtils.isColinear` depended on the size of the drawing (unused in draftkit) | — |
| R1 | A circular array with `TangentialDistance=0` crashed the recompute, leaving stale derived state | — |
| R2 | An array with `Base=None` kept its old Count, PlacementList and shape | Count 0 vs 6 |
| R3 | Opening a preview while a transaction was open discarded that transaction (a lost undo step) | `['Outer','Preview']` vs `['Preview']` |
| R4 | A second session on the same document took over the first session's transaction | — |
| R5 | `session.scale(2)` became `Vector(2)` = (2,0,0), flattening Y and Z | — |
| Feature | `set_transform` composed onto the displayed placement, `commit` applied it again, and `cancel` left derived state behind. A group behaved differently from `[group]` | — |

## Root causes

### Takeoff

* **Truthiness checks** (F5, F13, and the height feature). Expressions such as `x || fallback` and `!x` treat a valid zero as a missing value.
* **Absence coerced to 0 by `Number()`** (F6, F11). This is the same class as truthiness, in the other direction: `Number(null) === 0` turns "not given" into "stated zero".
* **A cache treated as the source of truth** (F2, F3). Recalibration scaled the cached quantities without measuring the geometry again. The cut-out snapshot was a separate cache and needed the same fix.
* **"No scale" folded into the number 0** (F4). This has the same symptom as F5 (a fake measured zero) but a different cause.
* **Several readers each re-deriving "the height"** (F13, R6). There was no single resolver, so the reports drifted from pricing and from each other.
* **Missing validation at the boundary** (F10, F11, R5). Bad input priced to a plausible-looking number.
* The ratio importer also omitted the shared render baseline (F1), and paste clamped vertices individually when it needed to translate the entire shape (F7).

### CAD

* **"Empty means nothing to do"** (F1, F2, F11, R1, R2). Derived state was only published when there was something to derive, and the brief's "a computed zero is an answer" is exactly this.
* **Coordinate frames** (F3). The circular array converted the center to the local frame and left the axis in the global frame. The polar array already uses global left-multiplication. A test covers each case.
* **Change tracking that sees only the object's own properties** (F4). The assumption holds for a Wire but not for anything derived from another object. F5 is a separate contract break that showed up through the same shortcut.
* **Groups aren't geometry** (F9 and part of the feature). The stand-in gives groups a Placement, so anything that iterates the contents without skipping groups "transforms" them.
* **Floating-point identity** (F10). This looks like preview drift but has a different cause and fix. The preview never composes on a previous result; scale skips arithmetic for a factor of 1.

## How the features work

### Per-wall height

The fields and set/clear operations already existed. The missing piece was a consistent meaning for zero. `pricing.wallHeight(shape, cond)` now returns `{height_ft, source}`, and pricing, the readout, the CSV wall schedule, the API, and the line-by-line breakdown all use it. An explicit zero produces 0 SF and keeps the wall length. Clearing removes `height_ft` and puts the wall back on its condition.

A save always writes `height_source` and writes `height_ft` only for an override. The loader uses the source to identify older records and preserves their cached quantities. Copy, paste, duplicate, and reassign carry the override, and recalibration leaves it in place. Pasting onto another sheet measures the length at the destination scale. Changing the condition height recalculates only the walls that follow it.

The changes run through `pricing`, `rollup`, `exportCsv`, `api`, and `describeShape` for quantities and reporting, then through `editing`, `recalibrate`, `document`, and `model` for edits and persistence. The CSV appends a **Height source** column, and the API returns `height_source`. The regenerated demo adds the source on three walls and retains the same quantities.

The library supports cross-sheet paste and has a test for it. The remaining integration work is a cross-sheet paste API operation and UI support. `describeShape` still reports in imperial units.

### Placement preview

The partial session already had `begin_preview`, `move`, `rotate`, `set_transform`, `commit`, and `cancel`, along with saved original placements. Those originals are now what every drag starts from. `set_transform` writes `T * original` and recomputes, using the same global left-multiplication as `rotate(comp=True)` and `move`. Scale preview calls the same `scale()` implementation as the immediate command.

A session holds one transaction. If the document already has an open transaction, it commits that first, following FreeCAD's `openTransaction` behavior. Starting a new preview on the same document cancels the unfinished one. Commit closes the transaction without applying the transform again. Cancel aborts the transaction and restores placements, `Count`, `PlacementList`, shapes, and touched flags. The undo and redo stacks remain as they were before the cancelled session.

The part that surprised me was how much depended on recompute. The preview could put every selected object in the right place and still show an old array. The `base` and `array` changes fix the rebuild shortcut when the array and base move together, and `draftlink` publishes an empty result when an array derives zero copies. In `utils`, `filter_objects(get_group_contents(...))` expands both bare groups and list selections the same way, including nested groups. The group containers themselves keep their placements. `scale` skips group containers and preserves exact values for a factor of 1.

The session covers whole objects in one document with recomputes enabled. Calling `undo()` or opening an unrelated transaction during a preview can still interfere with its transaction.

## Changes made

The eight feature and fix commits follow baseline `cce91f3` in `git log`.

### Takeoff

1. **Scale correctness:** F1.
2. **Recalibration:** remeasure the geometry, including the cut-out snapshot. The signature still accepts `prevFeetPerPx` for compatibility (F2, F3).
3. **Unmeasured ≠ zero:** an unscaled `priceShape` returns `{}`; `needsMetrics` uses `== null`; `numOrNull` is stricter; a condition with no height gives "area not measured" (F4–F6, R3, R6).
4. **Editing preserves quantities:** rigid nudge, reassign guard, an honest `deleteCutout` (F7–F9).
5. **API validation:** role, vertex and height validation, all as `UserError` (F10, F11, R5).
6. **Impossible totals:** floors clamp at 0 with a row warning, and no `-0` (R1, R2).
7. **Load notes:** multiplier repair, orphans, migration notes (F12, R4).
8. **The feature.**

**Additional takeoff changes**

* the CSV "Height source" column (needed for "say where it came from"; headers are append-only, so it is appended);
* the `reassign_measurement` API op;
* the "not measured" readout text;
* stricter `commit_measurement` (callers that sent a 2-vertex floor now get an error);
* the `warnings` key on roll-up rows (omitted when empty).

### CAD

1. **Derived state always published:** `buildShape`, polar, circular, Wire, a missing base, spacing 0.
2. **Frames:** the circular-array axis.
3. **Change tracking:** no shortcut for objects with dependencies; restore chains up.
4. **utils:** fixes to match the docstrings.
5. **scale:** groups handled, and exact for a factor of 1.
6. **The feature:** `preview.py`.

Additional CAD changes cover `isColinear`, wires with fewer than two points, scale preview, and the one-session-per-document rule. The supplied `FreeCAD.py` and `Part.py` stand-ins were used for verification.

## Verification

* **Supplied tests:** A has 98 and B has 75, all passing and **none modified**.
  * A's supplied tests never exercised the recalibrate fast path, importing scale from a ratio, snapshots after a rescale, unscaled sheets, edge pastes, or any height behaviour beyond a basic wall.
  * B's supplied tests are all on identity placements. They never covered empty arrays, dependency change-tracking, reopen, cancel or commit fidelity, undo, or groups in a preview.
* **Added tests**
  * **A** (75 tests):
    * `defects.test.js` (20): one per F-finding with a hand-derived value. It also includes "recalibrate there and back gives a byte-identical report" and "1:R label == 1:R imported for every standard R".
    * `wall-height.test.js` (29): one or more per brief bullet. After each scenario an `assertCoherent` helper checks every wall's area == LF × resolved height, and that the API, readout, CSV and breakdown all quote the same height and source. That makes the brief's "a report that quotes one height and an area computed from another is a bug" an executable invariant.
    * `review.test.js` (14): R1–R6.
    * `e2e-workflow.test.js` (12 sequential steps): one estimator session on the shipped demo through the public API. It covers set own heights (0 and 11.5) → condition 9→10 ft → the CSV → save/JSON/load → recalibrate there and back → duplicate → reassign → clear → an older-build file → bad input → metric. Every number is worked by hand from the demo's 40.8 / 30.8 / 23.8 LF walls.
  * **B** (77 tests):
    * `test_defects.py` (28).
    * `test_preview_contract.py` (26): the preview contract is checked by comparing the *whole document* (every property, shape points, touched flags) with exact float equality. The scene has a non-identity base rotation and downstream arrays. It includes 200 back-and-forth drags then `move(0)` → bit-identical, and the preview matching the real `move`/`rotate`/`scale` in a twin document.
    * `test_review.py` (16).
    * `test_e2e.py` (7): one whole interactive session on a non-identity scene with three arrays downstream. It covers a 100-step drag → zero move, rotate and scale → cancel → commit → twin-document `rotate()` → undo, plus group == [group] == [child], an array scale preview == `scale()`, an open outer transaction kept, and derived state after zero counts, zero spacing and `Base=None`.
  * **Baseline check:**
    * **A:** all 20 of `defects.test.js` fail on baseline numbers. The wall-height file can't import on baseline (`wallHeight` didn't exist).
    * **B:** 21/28 + 16/26 fail on baseline, and 10/16 review tests fail on the pre-review code.
    * **End-to-end files:** run against the baseline, 11/12 takeoff steps fail and 6/7 cad tests fail. The takeoff steps share one session, so some of those failures cascade from step 1; steps 6 (ratio scale) and 10 (input validation) fail independently. The cases that already passed protect existing behavior, including the polar array’s global center.
* **Manual experiments:** the demo projects in both packages, and a separate black-box check through public APIs only.
  * **A:** three walls (follow / 0 / 12 ft) → save → JSON → load → condition 9→10 ft → clear → paste onto a 1/4" sheet.
  * **B:** on a non-identity base with three downstream arrays, preview-drag-rotate then commit vs a direct `rotate()` in a twin doc → identical, then undo == before. Cancel restores and leaves the undo stack unchanged.
* **Independent calculations:**
  * **A:** 1:50 = 50/12/144 ft/px, also derived via a 10 m calibration. The 200×100 px rescale by hand. The run with legs 48→88 LF. The demo snapshot 6.8×22 = 149.6 SF. Every fixture number re-derived from geometry.
  * **B:** the circular array written out by hand for an arbitrary 3D base rotation, and checked independently with Rodrigues' formula (agreement to 2e-14). Polar as explicit left products. `rotate` on a rotated object by hand ((10,0) about (0,5) by +90° → (5,15)).
* **Coverage gaps:** CAD previews with frozen recomputes and an older takeoff build opening a new file.

## Regressions considered

### Takeoff

* **Supplied tests and demo numbers:** unchanged, and the fixture regenerated with identical numbers.
* **Removing the fast path:** negligible cost, and it removes compounding 2dp rounding.
* **`priceShape` returning `{}` for unscaled sheets:** The roll-up skips unmeasured quantities, and recalibration prices them once the sheet has a scale.
* **Stricter `numOrNull`:** All four callers benefit from distinguishing missing values from zero.
* **Older files:** the fixture with sources stripped loads with no notes and an identical roll-up.
* **Clamping floors at 0:** ordinary rows are unchanged, and the warning key is absent when empty.
* **Circular imports:** pricing imports only geometry and num.
* **Real and unresolved:** an *older* build opening a *new* file reprices a stated-0 wall at the condition height.

### CAD

* **Arrays always rebuilding:** deterministic, so the result is identical and only slower. A regression test checks that wires still take the shortcut.
* **Polar/circular 0 → no elements:** a deliberate change from upstream (Assumptions).
* **`get_type` for groups is now the TypeId:** nothing compares against "Group".
* **Group-first DFS order kept:** `copy=True` paths still find each group before its children.
* **Commit selection, closed-rectangle edges, factors ≠ 1:** unchanged.
* **The preview transaction:** an earlier undo history is undisturbed, and commit adds exactly one entry.

## Unresolved

| What | Next step | Time |
|---|---|---|
| A: forward compatibility. An older build opening a new file reprices a stated-0 wall at the condition height | Schema bump, or a sentinel the old pricer can't misread. Needs a team decision | 2–4 h after the decision |
| A: legacy "fake zeros" (pre-F4 files with 0/0 cached for shapes drawn before scaling) are never healed, because healing would move a carried number | A load-time check that heals with a note. Needs a decision | 1–2 h |
| A: measurements on a missing condition are now noted on load, but are still in no total | An "unassigned" roll-up row (a change to the report's shape) | 1–2 h |
| A: `1 1/2" = 1'-0"` with a space is declined (null), not misread | Accept the form | 30 min |
| A: no API op for paste-to-another-sheet | Wrap `pasteShapes` | 30 min |
| B: an array moved *together with* its base moves its copies twice. Upstream does the same; kept (Assumptions ⚑) | If ruled otherwise, drop the base in `filter_objects` when its array is also selected | ~1 h |
| B: a base deleted via `doc.removeObject` leaves the array with its old elements. The stand-in doesn't break links on removal | Outside draftkit; real FreeCAD breaks the link | — |
| B: `undo()` or a foreign `openTransaction` while a session is open takes over its transaction | Guard in the session, or a document-level hook | 1–2 h |
| B: previews with `RecomputesFrozen`, sessions across documents, `AxisReference` overriding the circular `Center` offset with a global position (upstream does the same) | Decide intent, then test | 1–3 h |

## Assumptions

### Takeoff

* **⚑ What an older record meant.** A wall with no `height_source` came from an older build. Those builds, including the half-built one received here, priced at `Number(height_ft) || condition`. `model.js` also says a record "carrying neither" means *condition*. So:
  * absent height → follows the condition;
  * a positive height → its own;
  * 0 or unusable → follows the condition, with a note telling the operator to set 0 if the wall really is unfinished.

  The carried quantities are used as evidence: if an own-0 wall carries 0 SF at a non-zero condition height, it was priced at 0, so it becomes a stated 0. **Cached quantities are never modified on load, so numbers can't move.**

  Alternatives: treat a legacy 0 as a stated 0 (that would either move the number or quote 0 ft beside a 9 ft area), or ignore every legacy `height_ft` (wrong for genuine overrides).

  To confirm: no shipped build ever stamped the condition's height onto the wall as a snapshot.
* **⚑ A condition with *no* height** gives walls whose length is measured but whose area is *not measured* (null), reported as such. A condition height of 0 is a stated 0 (0 SF). Totals are identical either way. A test expecting `area_sf: 0` there would disagree.
* **Materials come off the measured quantity, not the waste-adjusted one:** the brief says so, and so does the code's labelling.
* **By-sheet material rows round up per sheet:** each row is what that sheet needs in whole units. Order from the condition row.
* **API `height` is in project units** (it was already documented that way); `commit_measurement.height_ft` is feet. The CSV says `wall`/`condition`; the API says `override`/`condition`.

### CAD

* **⚑ Polar `NumberPolar=0` / circular `NumberCircles=0` → no elements.** Upstream returns the base. I followed "a computed zero is an answer": reporting Count 1 for a request of 0 is a substituted number.
* **⚑ Circular spacing 0 → the ring is unpopulated, with a warning; Count = 1 (the base).** This matches what a negative spacing already did. The alternative was an empty array.
* **⚑ Array + base transformed together → copies move twice.** Upstream does the same, and the preview equals the immediate commands. Dropping either object breaks a stated behaviour.
* **Starting a new session while one is open on the same document cancels the old one** rather than raising.
* **Commit with no transformation set** is a zero transformation and creates one no-op undo step.
* **"Exactly"** means bit-identical floats (modulo -0.0 == 0.0).
* **The circular `Center` is an offset from the base,** as upstream has it.

## Confidence

| Claim | Confidence | Why |
| --- | --- | --- |
| A: F1–F3 (scale and recalibrate) are fixed correctly | High | Hand-derived and cross-checked across all three ways of setting scale; re-measuring is correct by definition |
| A: a stated 0 never falls back, and absent ≠ 0 survives save/load | High | One resolver; `assertCoherent` runs after every scenario; a JSON-text round trip of all states; independent black-box check |
| A: older files load without their numbers moving | High | Cached quantities are never touched on load; roll-up equality tested |
| A: the *interpretation* of older records is right | Moderate | It rests on the older pricer being `own \|\| cond`, which this repo shows. I haven't seen an older build |
| A: no quantity defects remain | Moderate | A second review found six more takeoff defects. The tests cover the cases reproduced so far |
| A: "area not measured" for a no-height condition | Moderate | Follows the brief's absent ≠ zero rule, but it is a judgement call |
| B: the preview contract is met | High | Whole-document exact-equality tests on non-identity scenes, a twin-document comparison with the real commands, and an independent black-box check |
| B: the circular-array frame fix | High | Two independent constructions (hand-written algebra and Rodrigues) agree to 1e-14 |
| B: arrays always rebuilding (the F4 fix) | High for correctness, Moderate for design | Rebuilding covers dependency changes at a performance cost. A narrower fix would need to track which inputs changed |
| B: zero-count and zero-spacing semantics | Moderate | Follows the brief; deviates from upstream |
| B: previews with frozen recomputes | Low | Outside current support and test coverage |

## What changed after review

A second review found 11 defects, including a negative floor area that reduced the wall total and a preview that discarded an open undo transaction.

- The takeoff fixes clamp negative floor totals and represent a missing wall height as unmeasured. Both cases previously produced a number that could be mistaken for a valid quantity.
- The CAD fix preserves the open undo transaction before a preview starts. The session controls that decision.
- Keeping both the array and its base in the selection preserves the direct command’s behavior.

A full code review is still pending. The two diffs I’d read first are [the takeoff migration](takeoff/src/document.js) and [the CAD preview transaction](cad/draftkit/draftfunctions/preview.py) before the live walkthrough.

## Maintainer notes

* **Toolchain:** verified with Homebrew Node 26.14 / npm 11.21 (`npm test`) and Python 3.14. The JS suite also passed earlier under Node 24.
* **A, for a new maintainer:** `wallHeight()` is the only place a wall's height may be derived. Anything new that reports a wall should call it, and the `assertCoherent` helper in `wall-height.test.js` will catch a report that doesn't.
* **B, for a new maintainer:** know which composition each `Placement` method performs (`comp=True` = left = global). The circular array uses local composition (`comp=False`), and the polar array uses explicit global left-multiplication. Each has a test for its frame.
* **B:** in the stand-in, `_snapshot`/`copyObject` share `Shape` objects by reference. Every read re-stamps the placement, which is what makes the shared reference safe in the current stand-in.
* **Questions for the team**
  * Is there a shipped build older than the half-built one, and what did it write for `height_ft`?
  * Should selecting an array together with its base move the copies twice?
  * Should a zero polar count mean "no elements" or "the base"?
