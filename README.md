# Revailo: Finishing two features in takeoff and CAD

This repo contains two small engineering tools I picked up partway through a feature. In both cases, the data model had changed, but some of the code still followed the old rules. Both test suites passed when I started. Both tools were already producing wrong numbers.

I finished the features, traced the calculation errors I found, and added tests that check the results against hand calculations. Those numbers have practical consequences. Contractors order material from takeoff totals, and CAD placements determine where parts get cut.

The original brief is in [task-specification.md](task-specification.md).

## Construction takeoff engine ([`takeoff/`](takeoff/))

Before a contractor can bid or order material, an estimator measures the building from its drawings. The takeoff engine turns those measurements into quantities the contractor can buy, such as 1,240 square feet of LVT-1 and three gallons of adhesive.

Previously, every wall with the same finish inherited a single height from its finish condition. That works until you get to a stair soffit, or a wall you’re measuring for base trim alone. A wall can now specify its own height. If it doesn’t, it uses the condition height.

The trickiest value was `0`. It means the wall contributes no area, but its length still counts toward base trim. That meaning has to hold when you paste a wall onto a sheet at a different scale, recalibrate the sheet, or save and reopen the file. Older files also need to reopen with the same quantities they had before. The on-screen readout, CSV, API, and line-by-line breakdown all show the height used in the area calculation.

I fixed 19 defects in takeoff. An imported 1:50 sheet priced areas at four times their correct value. Recalibrating a sheet scaled area by the linear factor, giving 400 SF in a case that should have produced 800 SF. A floor could report a negative area and pull down the wall total. And a wall with an explicit height of zero could silently get priced at the full condition height.

## CAD placement and preview ([`cad/`](cad/))

This is a Python CAD workbench modeled on FreeCAD’s Draft module. Objects have a placement that defines their position and rotation. Parametric objects, such as arrays, use that placement and their own parameters to calculate where their copies go. After a recompute, the calculated layout has to match what’s on screen.

Move, Rotate, and Scale used to apply immediately. They can now preview a transformation across a whole selection while the user drags, then commit or cancel it. Each drag update starts from the original state, so moving back and forth doesn’t introduce drift. Commit applies the exact values shown in the preview and creates one undo step. Cancel restores the original document, including downstream arrays, and adds nothing to the undo stack.

A zero transformation still goes through the same preview flow, and passing a single object behaves the same as passing a list containing it, including when that object is a group. Rotation about a center also respects the chosen coordinate frame. Testing with an already rotated object exposed a global-versus-local bug that’s easy to miss when the object starts unrotated.

I fixed 17 defects in CAD. Arrays could keep showing old copies after recalculating to zero. Circular arrays could tilt out of plane when the base object was rotated. An array could keep a stale layout when it and its base moved together. Starting a preview could also discard an undo transaction that was already open.

## How I verified the work

For each defect, I wrote a small reproduction, checked the expected result by hand, and added a regression test that fails on the original code. The added tests cover the requirements in the brief and include an end-to-end session for each product with hand-calculated results. The supplied suites are unchanged.

| Project | Supplied tests | Added tests | Passing |
|---|---:|---:|---:|
| Takeoff | 98 | 75 | 173 |
| CAD | 75 | 77 | 152 |

The private suite checks behavior against the brief. The live review walks through specific changes and asks for an adjustment when a requirement changes.

## Running the tests

From the repo root, run each command separately.

```sh
(cd takeoff && npm test)
(cd cad && python3 run_tests.py)
```

Takeoff requires Node 20 or later. CAD requires Python 3.9 or later. Neither suite needs extra dependencies. I ran both with Node 26 and Python 3.14.

The [takeoff README](takeoff/README.md) and [CAD README](cad/README.md) describe how each project is organized. The pure-Python CAD kernel stand-ins, `FreeCAD.py` and `Part.py`, are unchanged.

## Handoff

Both features are complete against the brief. A few product decisions are still open for confirmation. For example, this workbench treats a polar array count of zero as zero copies. Upstream FreeCAD shows the base object in that case.

| If you’re looking for… | Start here |
|---|---|
| The original requirements | [task-specification.md](task-specification.md) |
| What I found, what changed, how I verified it, and where I’m less certain | [HANDOFF.md](HANDOFF.md) |
| Judgment calls and the options I considered, with ⚑ marking decisions to confirm | [DECISIONS.md](DECISIONS.md) |
| Reproductions with expected and actual values | [Takeoff work notes](takeoff/WORKNOTES.md) and [CAD work notes](cad/WORKNOTES.md) |
| The starting point and change history | `git log`. The first commit, `cce91f3`, contains the code as I received it. |
