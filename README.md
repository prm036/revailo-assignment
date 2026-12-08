# revailo: two half-finished features, finished

This repo holds two small but real engineering subsystems. Each one arrived with a feature part-way built, and its original author was gone. The data model had moved on, only some of the code had followed, and both test suites were green even though both systems produced wrong numbers.

The job was to finish each feature, find and fix whatever else was wrong, prove it with tests, and hand it back honestly. The full brief is in [task-specification.md](task-specification.md).

Both systems produce numbers that people act on: **material gets ordered and parts get cut.** That sets the standard for everything here. A number that is wrong, impossible, or quietly substituted for another counts as a defect, even when nothing crashes and every test passes.

## The two products

### A. Construction takeoff engine: [`takeoff/`](takeoff/) (JavaScript)

**The business problem.** Before a flooring or finishes contractor can bid or order, an estimator works through the building drawings and measures everything that will be built: floor areas, wall runs, base trim, fixture counts. This is the *takeoff*. The engine turns those traced shapes into the quantities each trade buys ("1,240 SF of LVT-1, 3 gal of adhesive"). If a number is wrong, the wrong amount of material arrives on site.

**The feature.** Previously every wall of a finish took its height from that finish (the *condition*): one height for every wall of that finish. Real buildings don't work that way. A stair soffit isn't the height of the room it's in, and some walls are measured only for their length, because base trim runs along them while the wall itself isn't painted. So **each wall can now state its own height**, which overrides the condition's.

**The hard parts:**
* A stated height of **0** is a real answer (no wall area, but the length still counts). It must never be confused with "no height of its own".
* That distinction has to survive every path: copy/paste across sheets at different scales, recalibrating a sheet, saving and reopening, and opening files written by older builds without their numbers moving.
* Every report (the on-screen readout, the CSV, the API an AI assistant drives, the line-by-line breakdown) must quote the height the area was actually priced at.

### B. CAD placement and preview: [`cad/`](cad/) (Python)

**The business problem.** This is a parametric CAD workbench, modelled on FreeCAD's Draft module. Objects have a *placement* (position plus rotation). Some objects are *parametric*: an **Array**, for example, owns a base shape plus some numbers and derives where each copy goes. Its derived state has to describe what's on screen after every recompute.

**The feature.** Move, Rotate and Scale used to apply instantly. Interactive tools need to **preview** a transformation over a whole selection, let the user drag it around, and only then commit or cancel.

**The hard parts:**
* A preview holds *one* transformation, not an accumulating history. Dragging back and forth must not drift.
* What gets committed is *exactly* what was shown, bit for bit, and it is one undo step.
* Cancel restores the document *exactly*, including arrays downstream of what moved, and leaves nothing on the undo stack.
* A zero transformation is still a transformation. One object behaves exactly like a list of one, including for groups.
* Rotations about a centre mean different things in global and local frames. The two only agree on an unrotated object, which is the case everyone tests by hand.

## What we found and fixed

Both suites were green on arrival. Neither system was correct.

| | Pre-existing defects fixed | Examples | Feature |
|---|---|---|---|
| **Takeoff** | 19 | An imported 1:50 sheet priced areas **4× too large**. Rescaling a sheet scaled areas linearly instead of by the square (400 SF where 800 was right). A floor could total a **negative** area, which also reduced the wall total. A wall with height 0 silently priced at the full condition height. | Per-wall height: done |
| **CAD** | 17 | Arrays that derived zero copies kept showing the old copies. Circular arrays went **out of plane** for any rotated base (the global/local frame trap). An array kept a stale layout when it and its base moved together. Starting a preview silently **destroyed an open undo step**. | Previewable placement: done |

Each defect was reproduced with a script and checked against a hand calculation before it was changed. Each one has a regression test that fails on the original code. Details are in [HANDOFF.md](HANDOFF.md).

## How it is evaluated

1. **The supplied test suites** (98 takeoff, 75 CAD) must stay green. They still pass, **unmodified**.
2. **The tests we added count as evidence.** What you choose to test shows what you decided each contract was. The added tests state what the code is *for*, not what it currently does:
   * contract tests for every requirement in the brief;
   * a regression test per defect;
   * an end-to-end session per product, with hand-computed numbers.

   | | Supplied | Added | Total |
   |---|---|---|---|
   | Takeoff | 98 | 75 | **173, all passing** |
   | CAD | 75 | 77 | **152, all passing** |
3. **A hidden private suite** tests *behaviour* against the brief. It doesn't care how a fix is shaped.
4. **[HANDOFF.md](HANDOFF.md)** is the written account: findings, root causes, verification, regressions considered, what's unresolved, and a confidence level for each claim.
5. **A live review** walks through specific changes and responds to a requirement changed on the spot.

## Running it

```sh
cd takeoff && npm test            # Node >= 20, no dependencies
cd cad && python3 run_tests.py    # Python >= 3.9, no dependencies
```

Each sub-project has its own README describing its layers: [takeoff/README.md](takeoff/README.md) and [cad/README.md](cad/README.md). In `cad/`, `FreeCAD.py` and `Part.py` are pure-Python **stand-ins** for the CAD kernel. They are deliberately left untouched.

## Where to read next

| If you want… | Read |
|---|---|
| The original brief | [task-specification.md](task-specification.md) |
| What was found, done, verified and left open | [HANDOFF.md](HANDOFF.md) |
| Every judgement call, with alternatives (⚑ = please confirm) | [DECISIONS.md](DECISIONS.md) |
| Per-finding reproductions with expected vs actual numbers | [takeoff/WORKNOTES.md](takeoff/WORKNOTES.md), [cad/WORKNOTES.md](cad/WORKNOTES.md) |
| The history | `git log`. The first commit, `cce91f3`, is the code exactly as received |

## Status

Both features are finished to the brief, and both suites pass with Node 26 and Python 3.14. A few product decisions are flagged for confirmation in [DECISIONS.md](DECISIONS.md). One example: a polar array with a count of 0 now means "no copies", whereas upstream FreeCAD shows the base object.
