# Decisions log

Overnight work on both assessments. This file records the decisions I made and why,
so you can check them in the morning. Engineering detail for each assessment lives in
`HANDOFF.md` (the deliverable the spec asks for); this file is the short version of
"what did I choose, and what else could it have been".

## Process

| # | Decision | Alternatives | Why |
|---|---|---|---|
| P1 | There is no root `README.md`, so I started from `task-specification.md` plus `takeoff/README.md` and `cad/README.md`. | Stop and ask. | The two sub-READMEs plus the spec are clearly the intended entry points. You were asleep, and stopping would have cost the night. |
| P2 | I treated `takeoff/` as the spec's `assessment_opentakeoff` and `cad/` as `assessment_freecad`. | — | Their READMEs and contents match the spec's descriptions exactly. |
| P3 | Node is not on `PATH`, so I ran the JS suite with the Node 24 runtime bundled inside another app (`~/Library/Application Support/Codex/.../runtime/bin/node`). I installed nothing. | Install Node via Homebrew. | That would have been a system change you didn't ask for. The package needs Node ≥ 20 and nothing else, and v24 satisfies that. **Update:** you have since installed Node 26.14 (Homebrew), and everything was re-verified with `npm test`. |
| P4 | I ran `git init` and made a baseline commit of the files exactly as received before changing anything. | Work without version control. | Every change is now reviewable as a diff against `cce91f3`. You asked for incremental commits, which also needs a repo. |
| P5 | One implementation agent per assessment, run in parallel, each committing only its own directory. A separate fresh agent then reviewed each result adversarially, and I spot-checked the key diffs (the height resolver, the migration, the preview session) and ran my own end-to-end checks. | A single agent doing both one after the other. | The two codebases are independent (JS vs Python), so running them in parallel halves the wall-clock time. An independent reviewer catches what the author can't see. |
| P6 | Baseline: takeoff has 98/98 tests passing and cad has 75/75. Both suites must stay green. | — | The spec requires it. |
| P7 | Each assessment's own agent wrote a detailed `WORKNOTES.md` in its directory. I wrote the combined `HANDOFF.md` at the root (the spec's deliverable) from those notes, my own checks, and the review results. | Put everything in one file. | `HANDOFF.md` stays readable at about 250 lines. The repro numbers live next to the code they're about. |
| P8 | Neither review agent was allowed to restyle the first agent's work. They could only add a failing test and then the minimal fix. | Let reviewers refactor. | That keeps the diff reviewable and every change justified by a test. |
| P9 | No supplied test and no stand-in (`cad/FreeCAD.py`, `cad/Part.py`) was modified. | Patch the stand-ins where convenient. | The spec says the stand-ins aren't the exercise. A hidden suite will run against them as shipped. |

## Verification I did myself (beyond the agents)

- I re-ran both suites with Homebrew Node 26 / npm 11 and Python 3.14: takeoff **173/173** and cad **152/152** pass, including the end-to-end tests added in the morning pass (below). A `git diff` confirms that the supplied tests and the stand-ins are unchanged.
- **Takeoff, end-to-end through public exports.** I used three walls of 54.4 LF each: one following its condition, one with a stated 0, and one with a stated 12 ft. The sequence was save → JSON → load → change the condition from 9 to 10 ft → clear the 0 → paste onto a 1/4" sheet. Every area equals LF × the expected height by hand. The stated heights ignored the condition change. "Cleared" removed `height_ft` (it didn't set it to 0). The paste halved the length to 27.2 LF and kept height 0.
- **CAD.** On a base with a non-identity rotation and three downstream arrays, I previewed a drag through 10°, 80°, −45°, 0° and 30°, then committed:
  - The committed state is identical to what was shown, and string-identical to a direct `rotate()` in a twin document.
  - Undo brings back the pre-session state.
  - Cancel restores the document and leaves the undo stack unchanged.

## Product and engineering decisions: please confirm the ⚑ ones

### Takeoff (Assessment A)

| # | Decision | Alternatives | Why |
|---|---|---|---|
| A1 ⚑ | **What an older file's wall meant:** no `height_source` → read by the old pricing rule `own height || condition height`. Absent → follows condition. Positive → its own height. 0 → follows condition, plus a note. The carried area decides ambiguous cases. Cached quantities are **never** changed on load. | Treat a legacy 0 as a stated 0. Ignore every legacy height. | That's how the received code priced walls, and `model.js` says a record "carrying neither means condition". The other two options would either move numbers on load or quote a height different from the area's. |
| A2 | **One height resolver** (`wallHeight`) that every report must use. | Store the priced height inside `computed`. | It makes "report height ≠ priced height" structurally impossible without changing the cache shape that supplied tests pin. |
| A3 | **Clear removes `height_ft`** rather than writing 0 or null. Saving always writes `height_source`. | Write null; write 0 with source "condition". | Absent is the only state nobody can misread as a stated 0, and always writing the source is what lets a loader recognise an older file. |
| A4 | **Recalibrate always re-measures from geometry.** The fast path is deleted. | Fix the fast path role by role. | The fast path was the bug: areas scaled linearly, vertical legs got stretched. Re-measuring is cheap and is the stated invariant. |
| A5 | **A sheet with no scale → quantities "not measured"** (an empty cache), not 0. | Keep zeros and add a flag. | "A measured zero is a number, not a gap." It now heals automatically once the sheet gets a scale. |
| A6 ⚑ | **A condition with no height → wall area "not measured"** (length still measured), reported as such everywhere. A height of **0** is still a real 0 SF. | Keep pricing at 0 SF. | Absent ≠ zero, the same reasoning as A5. Totals don't change. A hidden test expecting `area_sf: 0` would disagree. |
| A7 | **Floor area clamps at 0 when deducts exceed it**, and a warning goes on the roll-up row. | Leave the negative. Throw. | A negative floor is impossible, and it was also subtracting from the wall area. The warning keeps the data error visible. |
| A8 | **Materials stay computed from the measured quantity** (not waste-adjusted). Per-sheet material rows still round up per sheet. | Change both. | The brief says materials "come off the measured quantity". Per-sheet rows answer "what does this sheet need". Not defects. |
| A9 | **The API rejects bad input** with `UserError`: unknown roles, too few or non-numeric or off-sheet vertices, a null height. | Keep accepting it. | Each of those priced to a plausible-looking but wrong number. **Behaviour change for API callers.** |
| A10 | **Added a "Height source" CSV column** (appended) and a `reassign_measurement` API op. | — | The brief requires reports to say where the height came from, and the CSV headers are append-only. |

### CAD (Assessment B)

| # | Decision | Alternatives | Why |
|---|---|---|---|
| B1 | **The preview holds one document transaction for its whole life.** Commit commits it, and cancel aborts it. | Restore stored values by hand, then re-apply on commit. | Cancel then restores *everything* exactly, derived state and touched flags included. Commit can't differ from what was shown because nothing is recomputed. |
| B2 | **Each new transformation is applied to the placements captured when the session opened.** | Apply, then un-apply. | No accumulation and no float drift, by construction. |
| B3 | **If a transaction is already open, the session commits it first.** A second session on the same document cancels the first. | Nest. Raise. | That matches FreeCAD's own `openTransaction`. Nesting can't work with a single transaction slot. Raising would break "open two and compare". |
| B4 ⚑ | **Zero polar or circular count → no elements** (Count 0). | Upstream returns the base (Count 1). | "A computed zero is an answer"; reporting 1 when 0 was asked for is a substituted number. **This deviates from upstream FreeCAD.** |
| B5 ⚑ | **Circular spacing 0 → the ring is unpopulated, with a warning (Count 1, the base).** | An empty array. Raise. | It used to crash and leave stale state. Count 1 matches what a negative spacing already gave. |
| B6 ⚑ | **An array moved together with its own base moves its copies twice.** Kept. | Drop the base from the selection when its array is also selected. | Upstream does this, and the preview equals the real commands. Dropping either object breaks a stated behaviour. |
| B7 | **Arrays always rebuild.** The placement-only shortcut is now only used by objects with no dependencies. | Track which inputs changed. | The shortcut produced stale arrays. Always rebuilding is the only local fix that's always right; the cost is speed. |
| B8 | **Groups are never transformed themselves** in move, rotate, scale or preview, and a bare object is treated as a list of one. | — | Groups have no geometry; and the brief says "one object behaves exactly like a set of one". |

## Things I did not do

- I didn't push anywhere or create a remote. The repo is local only (`git log` shows the commits on top of the baseline).
- I didn't install Node myself; you did (see P3).
- I didn't change any stand-in or supplied test.
- Nobody has read the code by hand. Before the live review, read the diffs for `takeoff/src/document.js` (the migration) and `cad/draftkit/draftfunctions/preview.py`. These are the two most likely "walk me through this" changes.

## Morning pass: end-to-end with the real toolchain

After you installed Node, I re-ran everything and drove both systems end to end through their public surfaces, with every expected number worked out by hand.

- **Takeoff:** `npm test` passes. Regenerating the demo fixture gives a byte-identical file. A 12-step estimator session runs on the shipped demo through the agent API:
  - set own heights (0 and 11.5 ft), then change the condition height from 9 to 10 ft;
  - CSV export, then save → JSON → load;
  - recalibrate there and back, duplicate, reassign, clear;
  - load a file from an older build, feed it bad input, and use metric units.

  Every number matched. For example, the P-2 walls total 762.2 SF, which is 800.31 with 5% waste.
- **CAD:** the suite and every test module on its own pass. The demo scene matches a hand count (circular array: 1 + 7 + 14 = 22 elements). The 7-part interactive session on a non-identity scene with three arrays downstream passes with exact whole-document equality.
- **Nothing was wrong, so no code changed.** I turned the two scripts into permanent tests (`takeoff/test/e2e-workflow.test.js` and `cad/tests/test_e2e.py`) so the whole workflow stays pinned. Both fail against the code as received (11/12 and 6/7).
- Two failures along the way were bugs in my own throwaway scripts, not the product. One called `isTouched` as a method when it is a property in the stand-in kernel. The other cut a file at the wrong place in a test harness. Both were fixed in the scripts.
