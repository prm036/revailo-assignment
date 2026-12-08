# Handoff

Both assessments are finished to the behaviour in the brief, and both suites are green. This file follows the shape of the template. Full reproduction numbers, per-finding notes and per-test rationale are in [takeoff/WORKNOTES.md](takeoff/WORKNOTES.md) (A) and [cad/WORKNOTES.md](cad/WORKNOTES.md) (B). This document is the map; those two files are the evidence.

| | Tests before | Tests after | Supplied tests changed | Baseline commit |
|---|---|---|---|---|
| A: takeoff engine (`takeoff/`) | 98 | **173, all green** | none | `cce91f3` |
| B: Draft placement (`cad/`) | 75 | **152, all green** | none (stand-ins untouched as well) | `cce91f3` |

To run: `cd takeoff && npm test` (Node ≥ 20) and `cd cad && python3 run_tests.py`.

## Summary

**A.** The suite was green, but the engine produced wrong quantities in several places no test reached:

* An imported `1:50` sheet priced areas 4× too large.
* Recalibrating through the API scaled areas linearly where they should scale by the square.
* A cut-out's undo snapshot kept quantities priced at the old scale.

The per-wall height was half-built. A stated 0 fell back to the condition's height, `height_source` was never saved, and "clear" wrote 0. Every report also quoted a different height from the one the area was priced at.

I fixed 19 defects that predate the feature (F1–F13, R1–R6). I finished the feature around a single height resolver, and decided how files from older builds migrate without moving their numbers.

**B.** `PreviewSession` accumulated transformations, applied the transformation a second time on commit, and on cancel restored placements but no derived state. Underneath it, arrays kept stale `Count`/`PlacementList` whenever they derived zero elements or their base moved in the same recompute. Circular arrays also went out of plane for any rotated base.

I fixed 17 defects (F1–F12, R1–R5) and rebuilt the session around one document transaction, so cancel is exact and commit is free.

**Where it's left:** shippable as far as I can test it. A handful of judgement calls are listed under Assumptions, and the ones I'd want confirmed before shipping are marked **⚑**.

## Findings

One line each. *How I found it / how I confirmed it* is in the WORKNOTES entry with the same ID. Every finding was reproduced by a script before it was changed, the expected value was worked out by hand or by a second method, and each has a regression test that fails on the baseline.

### A: takeoff

| ID | Finding | Expected vs got |
|---|---|---|
| F1 | `scaleFromRatio` dropped the 2× render baseline, so the ratio door disagreed with the label door | 1:50 → 0.02894 ft/px vs 0.05787 (areas 4×) |
| F2 | The recalibrate fast path (always taken by the API) multiplied cached area by new/old scale and stretched vertical legs | 800 SF vs 400. Run: 88 LF vs 96 |
| F3 | A cut-out's frozen pre-cut snapshot was not repriced on recalibrate, so un-cut restored old-scale numbers | 149.6 SF vs 598.4 |
| F4 | A sheet with no scale cached *measured* zeros that heal never repaired | Heals to 200 SF vs stuck at 0 |
| F5 | `needsMetrics` read a wall's measured 0 SF as missing (`!area` vs `== null` for every other role) | — |
| F6 | `numOrNull(" " / false / [])` returned 0, and so did a blank `drop_ft` (overriding the condition's 8 ft) | null vs 0 |
| F7 | Paste or duplicate near the sheet edge clamped each vertex separately, squashing shapes | 2 LF / 18 SF vs 0 / 0 |
| F8 | Reassigning to a missing condition silently zeroed a wall | Now refused |
| F9 | `deleteCutout` reported a restore when the parent was gone | — |
| F10 | The API accepted unknown roles (priced, then invisible in the roll-up) and 2-vertex floors (a fake 0 SF) | Now `UserError` |
| F11 | `set_condition_height {height:null}` stored 0 and zeroed every following wall | Now `UserError` |
| F12 | The multiplier-repair load note didn't say which condition or what it now bills at | — |
| F13 | None of the four wall reports used the height the area was priced at | "× 0.00 ft" beside 270 SF. CSV "9" beside 360 SF |
| R1 | A floor went negative when deducts exceeded it, and the negative ate wall SF in `total_sf` | floor −30 SF, total 240 vs 270 |
| R2 | Materials on a zero basis showed `-0` | — |
| R3 | Walls on a condition with *no* height were priced at a measured 0 and quoted "0.00 ft" | Now "area not measured" |
| R4 | Measurements on a missing condition dropped out of every total silently. A `null` entry crashed the loader | 5000 SF vanished, with no note |
| R5 | `commit_measurement` accepted non-numeric or off-sheet vertices | Stored `area_sf: NaN` |
| R6 | The breakdown invented zeros (`lf \|\| 0`) and re-measured despite its "never re-measures" contract | — |

### B: cad

| ID | Finding | Expected vs got |
|---|---|---|
| F1 | An array that derives no elements kept the old Count, PlacementList and Shape | Count 0 vs 3 |
| F2 | Polar `NumberPolar=0` and circular `NumberCircles=0` still gave one element. Polar with 1 element over a partial sweep crashed | 0 vs 1, and a ZeroDivisionError |
| F3 | Circular array: `comp=False` converted the centre into the local frame but not the axis | Base rotated 90° about X: z = ±43.3 vs 0 |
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
| Feature | The half-built `PreviewSession`: `set_transform` composed onto the shown placement, `commit` re-applied it, `cancel` restored no derived state, and a bare group ≠ `[group]` | — |

## Root causes

**A**

* **Presence tested by truthiness** (F5, F13, most of the feature bugs). `x || fallback` and `!x` treat 0 as absent. The wall code was written when 0 was never a meaningful height, and the feature made it one.
* **Absence coerced to 0 by `Number()`** (F6, F11). This is the same class as truthiness, in the other direction: `Number(null) === 0` turns "not given" into "stated zero".
* **A cache treated as the source of truth** (F2, F3). The modules say geometry is the truth, but the fast path transformed the cache instead. F3 is the same assumption in a second cache, and fixing F2 alone wouldn't have fixed it.
* **"No scale" folded into the number 0** (F4). This has the same symptom as F5 (a fake measured zero) but a different cause.
* **Several readers each re-deriving "the height"** (F13, R6). There was no single resolver, so the reports drifted from pricing and from each other.
* **Missing validation at the boundary** (F10, F11, R5). Bad input priced to a plausible-looking number.
* **Unrelated to the rest:** F1 (a constant re-derived instead of reused) and F7 (a per-vertex operation where a rigid one was needed).

**B**

* **"Empty means nothing to do"** (F1, F2, F11, R1, R2). Derived state was only published when there was something to derive, and the brief's "a computed zero is an answer" is exactly this.
* **Frames** (F3). Only the circular array is affected. The polar array *looks* similar but is correct, because it left-multiplies with a global centre. A test pins it so the two aren't "harmonised" the wrong way.
* **Change tracking that sees only the object's own properties** (F4). The assumption holds for a Wire but not for anything derived from another object. F5 is a separate contract break that showed up through the same shortcut.
* **Groups aren't geometry** (F9 and part of the feature). The stand-in gives groups a Placement, so anything that iterates the contents without skipping groups "transforms" them.
* **Floating-point identity** (F10). This looks like preview drift but has a different cause and fix. The preview never composes on a previous result; scale skips arithmetic for a factor of 1.

## Feature implementation

**Assessment A: per-wall height**

* **Already in place:** the `height_ft`/`height_source` vocabulary in `model.js`, `setWallHeight`/`clearWallHeight`, and the API set/clear ops. All of them treated 0 as absent somewhere.
* **What I implemented:**
  * `pricing.wallHeight(shape, cond) → {height_ft, source}` is now **the one resolver**. Pricing, the readout, the breakdown, the CSV wall schedule and the API all call it, so a report can't quote one height beside an area priced at another.
  * A stated 0 is an override (0 SF, length still counts). Clear *removes* `height_ft` rather than zeroing it.
  * Saving always writes `height_source`, and writes `height_ft` only for an override. That keeps absent and 0 distinct through JSON and lets a loader recognise an older file.
  * Copy, paste and duplicate carry the height. A paste onto another scale re-measures only the length. Reassign and recalibrate keep a stated height, and a condition height change re-prices only the walls that follow it.
  * Loading migrates older records without ever re-pricing (see Assumptions).
  * The CSV gets an appended "Height source" column, and the API returns `height_source`.
* **Which parts it had to reach, and why:**
  * **pricing:** one rule for the height.
  * **rollup, exportCsv, api, describeShape:** "every report quotes the height actually used, and its source".
  * **editing:** "travels with the measurement".
  * **recalibrate:** a stated height survives a re-measure.
  * **document:** save/load and older files.
  * **model:** the prose contract.
  * **fixture:** regenerated. The only diff is `height_source` on 3 walls; every number is identical.
* **Not implemented:** UI, an API op for paste-to-another-sheet (the library function exists and is tested), and metric in `describeShape`.

**Assessment B: previewable placement**

* **Already in place:** the API shape (`begin_preview`, `move`, `rotate`, `set_transform`, `commit`, `cancel`) and stored originals that nothing used.
* **What I implemented:**
  * **Input:** every input normalises through `filter_objects(get_group_contents(...))`, so object, `[object]`, group, `[group]` and nested groups are identical. Groups themselves are never transformed.
  * **Transaction:** the session opens **one document transaction for its lifetime**. If one is already open, the session commits it first, as FreeCAD's own `openTransaction` does.
  * **Applying a transformation:** `set_transform` writes `T * original` (a global left-multiplication, the same composition `rotate(comp=True)` and `move` perform) and recomputes. Nothing accumulates or drifts.
  * **Commit:** commits the transaction without re-applying anything, so it is exactly what was shown, as one undo step.
  * **Cancel:** aborts the transaction, which restores placements, Count, PlacementList, shapes and touched flags across the whole document. It leaves the undo and redo stacks untouched.
  * **One session per document:** a new session cancels an unfinished one.
  * **Scale (not asked for):** I added a scale preview that reuses the real `scale()`.
* **Which parts it had to reach, and why:**
  * `utils`: group expansion and `is_group`, for single == list.
  * `base`/`array`: the F4 shortcut fix. Otherwise previewing an array together with its base shows, and commits, a stale array.
  * `draftlink`: the F1 fix. Otherwise a downstream array that derives zero elements isn't correct once the session ends.
  * `scale`: the scale preview needs scale-of-1 exact and groups skipped.
* **Not implemented:** previews under `RecomputesFrozen`, sessions spanning documents, sub-element previews, and guarding against `undo()` or a foreign `openTransaction` while a session is open.

## Changes made

Grouped by intent; see `git log` (8 feature/fix commits on top of the baseline).

**A**

1. **Scale correctness:** F1.
2. **Geometry is the truth:** recalibrate always re-measures, including the cut-out snapshot. `prevFeetPerPx` is kept and ignored (F2, F3).
3. **Unmeasured ≠ zero:** an unscaled `priceShape` returns `{}`; `needsMetrics` uses `== null`; `numOrNull` is stricter; a condition with no height gives "area not measured" (F4–F6, R3, R6).
4. **Editing preserves quantities:** rigid nudge, reassign guard, an honest `deleteCutout` (F7–F9).
5. **API totality:** role, vertex and height validation, all as `UserError` (F10, F11, R5).
6. **Impossible totals:** floors clamp at 0 with a row warning, and no `-0` (R1, R2).
7. **Operator messaging:** multiplier repair, orphans, migration notes (F12, R4).
8. **The feature.**

**Not asked for:**

* the CSV "Height source" column (needed for "say where it came from"; headers are append-only, so it is appended);
* the `reassign_measurement` API op;
* the "not measured" readout text;
* stricter `commit_measurement` (callers that sent a 2-vertex floor now get an error);
* the `warnings` key on roll-up rows (omitted when empty).

**B**

1. **Derived state always published:** `buildShape`, polar, circular, Wire, a missing base, spacing 0.
2. **Frames:** the circular-array axis.
3. **Change tracking:** no shortcut for objects with dependencies; restore chains up.
4. **utils:** fixes to match the docstrings.
5. **scale:** groups handled, and exact for a factor of 1.
6. **The feature:** `preview.py`.

**Not asked for:** `isColinear` (unused but wrong), the Wire fewer-than-two-points case, the scale preview, and the one-session-per-document rule. **The stand-ins (`FreeCAD.py`, `Part.py`) are unchanged.**

## Verification

* **Supplied tests:** A has 98 and B has 75, all passing and **none modified**.
  * A's supplied tests never exercised the recalibrate fast path, the ratio door, snapshots after a rescale, unscaled sheets, edge pastes, or any height behaviour beyond a basic wall.
  * B's supplied tests are all on identity placements. They never covered empty arrays, dependency change-tracking, reopen, cancel or commit fidelity, undo, or groups in a preview.
* **Tests I added:**
  * **A** (75 tests):
    * `defects.test.js` (20): one per F-finding with a hand-derived value. It also includes "recalibrate there and back gives a byte-identical report" and "1:R label == 1:R imported for every standard R".
    * `wall-height.test.js` (29): one or more per brief bullet. After each scenario an `assertCoherent` helper checks every wall's area == LF × resolved height, and that the API, readout, CSV and breakdown all quote the same height and source. That makes the brief's "a report that quotes one height and an area computed from another is a bug" an executable invariant.
    * `review.test.js` (14): R1–R6.
    * `e2e-workflow.test.js` (12 sequential steps): one estimator session on the shipped demo through the agent tool surface. It covers set own heights (0 and 11.5) → condition 9→10 ft → the CSV → save/JSON/load → recalibrate there and back → duplicate → reassign → clear → an older-build file → bad input → metric. Every number is worked by hand from the demo's 40.8 / 30.8 / 23.8 LF walls.
  * **B** (77 tests):
    * `test_defects.py` (28).
    * `test_preview_contract.py` (26): every owed behaviour is checked by comparing the *whole document* (every property, shape points, touched flags) with exact float equality. The scene has a non-identity base rotation and downstream arrays. It includes 200 back-and-forth drags then `move(0)` → bit-identical, and the preview matching the real `move`/`rotate`/`scale` in a twin document.
    * `test_review.py` (16).
    * `test_e2e.py` (7): one whole interactive session on a non-identity scene with three arrays downstream. It covers a 100-step drag → zero move, rotate and scale → cancel → commit → twin-document `rotate()` → undo, plus group == [group] == [child], an array scale preview == `scale()`, an open outer transaction kept, and derived state after zero counts, zero spacing and `Base=None`.
  * **Baseline check:**
    * **A:** all 20 of `defects.test.js` fail on baseline numbers. The wall-height file can't import on baseline (`wallHeight` didn't exist).
    * **B:** 21/28 + 16/26 fail on baseline, and 10/16 review tests fail on the pre-review code.
    * **End-to-end files:** run against the baseline, 11/12 takeoff steps fail and 6/7 cad tests fail. The takeoff steps share one session, so some of those failures cascade from step 1; steps 6 (ratio scale) and 10 (input validation) fail independently. The ones that pass on baseline are deliberate "keep doing this" pins, such as the polar global-centre frame.
* **Manual experiments:** the demo projects in both packages, and a separate black-box check through public APIs only.
  * **A:** three walls (follow / 0 / 12 ft) → save → JSON → load → condition 9→10 ft → clear → paste onto a 1/4" sheet.
  * **B:** on a non-identity base with three downstream arrays, preview-drag-rotate then commit vs a direct `rotate()` in a twin doc → identical, then undo == before. Cancel restores and leaves the undo stack unchanged.
* **Independent calculations:**
  * **A:** 1:50 = 50/12/144 ft/px, also derived via a 10 m calibration. The 200×100 px rescale by hand. The run with legs 48→88 LF. The demo snapshot 6.8×22 = 149.6 SF. Every fixture number re-derived from geometry.
  * **B:** the circular array written out by hand for an arbitrary 3D base rotation, and independently re-derived by the reviewer with Rodrigues' formula (agreement to 2e-14). Polar as explicit left products. `rotate` on a rotated object by hand ((10,0) about (0,5) by +90° → (5,15)).
* **Not covered by any test:** B previews with recomputes frozen; A forward compatibility (an older build opening a new file).

## Regressions considered

**A**

* **Supplied tests and demo numbers:** unchanged, and the fixture regenerated with identical numbers.
* **Removing the fast path:** negligible cost, and it removes compounding 2dp rounding.
* **`priceShape` returning `{}` for unscaled sheets:** every consumer checked (the summers read nothing; heal now prices them once scaled).
* **Stricter `numOrNull`:** all four callers want it.
* **Older files:** the fixture with sources stripped loads with no notes and an identical roll-up.
* **Clamping floors at 0:** ordinary rows are unchanged, and the warning key is absent when empty.
* **Circular imports:** pricing imports only geometry and num.
* **Real and unresolved:** an *older* build opening a *new* file reprices a stated-0 wall at the condition height.

**B**

* **Arrays always rebuilding:** deterministic, so the result is identical and only slower. Wire still takes the shortcut, and a test pins that.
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

**A**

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

**B**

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
| A: F1–F3 (scale and recalibrate) are fixed correctly | High | Hand-derived and cross-checked through all three scale doors; re-measuring is correct by definition |
| A: a stated 0 never falls back, and absent ≠ 0 survives save/load | High | One resolver; `assertCoherent` runs after every scenario; a JSON-text round trip of all states; independent black-box check |
| A: older files load without their numbers moving | High | Cached quantities are never touched on load; roll-up equality tested |
| A: the *interpretation* of older records is right | Moderate | It rests on the older pricer being `own \|\| cond`, which this repo shows. I haven't seen an older build |
| A: no quantity defects remain | Moderate | Audited by two independent passes, and the second still found six |
| A: "area not measured" for a no-height condition | Moderate | Follows the brief's absent ≠ zero rule, but it is a judgement call |
| B: the preview contract is met | High | Whole-document exact-equality tests on non-identity scenes, a twin-document comparison with the real commands, and an independent black-box check |
| B: the circular-array frame fix | High | Two independent constructions (hand-written algebra and Rodrigues) agree to 1e-14 |
| B: arrays always rebuilding (the F4 fix) | High for correctness, Moderate for design | Always right, but gives up the optimisation; a finer fix needs the document to tell proxies which inputs changed |
| B: zero-count and zero-spacing semantics | Moderate | Follows the brief; deviates from upstream |
| B: previews with frozen recomputes | Low | Not handled, not tested |

## AI and tools

All of this work was done unattended overnight by Claude (Claude Code) agents. One agent implemented each assessment. A second, fresh agent per assessment then reviewed the result adversarially: it was told to treat every claim as unverified and try to break it. The coordinating session then ran its own black-box checks. Nobody reviewed it by hand before handoff; **the owner should read the diffs before the live review.**

* **Used for:** reading both codebases, reproducing suspected defects, implementing fixes and the two features, writing tests and these notes.
* **Clear win:** the review pass. The second agent found 11 real defects the first had missed or left as "product decisions" (for example a negative floor area that ate wall SF, and a preview that silently discarded an open undo step).
* **Rejected or changed:**
  * A's first pass proposed leaving negative floor SF and zero-priced no-height walls as product decisions. The review overruled that, because the brief calls impossible or substituted numbers defects.
  * B's first pass called the transaction clobbering "a stand-in limitation". The review showed the session owns that decision.
  * A tempting `filter_objects` change that drops array bases was rejected, because it contradicts "an array whose base object moved".
* **Verified independently:**
  * Every regression test was run against the baseline to show it fails there.
  * Expected values come from hand calculation or second constructions, not the code under test.
  * The coordinating session re-ran both suites and its own end-to-end scripts through public APIs only (numbers in Verification).

## Anything else

* **Toolchain:** verified with Homebrew Node 26.14 / npm 11.21 (`npm test`) and Python 3.14. The JS suite also passed earlier under Node 24.
* **A, for a new maintainer:** `wallHeight()` is the only place a wall's height may be derived. Anything new that reports a wall should call it, and the `assertCoherent` helper in `wall-height.test.js` will catch a report that doesn't.
* **B, for a new maintainer:** know which composition each `Placement` method performs (`comp=True` = left = global). The circular array (`comp=False`) and the polar array (explicit global left-multiplication) are both correct and look inconsistent. Tests pin both.
* **B:** in the stand-in, `_snapshot`/`copyObject` share `Shape` objects by reference. It's harmless because every read re-stamps the placement, but it will surprise someone.
* **Questions for the team:**
  * Is there a shipped build older than the half-built one, and what did it write for `height_ft`?
  * Should selecting an array together with its base move the copies twice?
  * Should a zero polar count mean "no elements" or "the base"?
