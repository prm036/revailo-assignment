# draftkit

Draftkit is the part of a parametric CAD workbench that handles where things go. It includes Move, Rotate, and Scale, the Draft Array that places copies of a base object, and a preview session that lets you try a transformation before committing it.

The whole package runs in Python. You can follow a placement from the command that changes it to the array that recomputes from it without building the FreeCAD kernel.

## Running the tests

Use Python 3.9 or newer. There are no third-party dependencies to install.

```sh
python3 run_tests.py             # Run the full suite
python3 run_tests.py test_array  # Run just the array tests
```

## What comes from FreeCAD

In FreeCAD, a C++ extension supplies the kernel types and document framework. This package uses two small Python stand-ins so you can run the tests directly.

| File | What’s in it |
| --- | --- |
| `FreeCAD.py` | Python versions of `Vector`, `Rotation`, and `Placement`, along with the document, property, and transaction machinery. The module docstring lists the FreeCAD behaviors it models. |
| `Part.py` | Polyline geometry with `Vertex`, `Edge`, `Wire`, and `Compound`. It’s enough to place a shape and check where its points end up. |
| `DraftVecUtils.py` | Upstream vector helpers. A module constant takes the place of the original preference lookups. |
| `draftkit/` | Restructured upstream Draft code with the GUI and translation code removed. It also contains the preview module written for this package. |

If a rotation lands somewhere you didn’t expect, start with `Placement` in `FreeCAD.py`. The side you compose on determines which coordinate frame you’re working in, and that difference is easy to miss if you only test objects in their default placement.

## Finding your way around

| Module | Where to look |
| --- | --- |
| `draftutils/utils.py` | Type checks, group expansion, and the closed-edge test |
| `draftobjects/base.py` | Common code for scripted objects, including change tracking |
| `draftobjects/draftlink.py` | Objects whose shape is made from copies of another object |
| `draftobjects/wire.py` | A polyline’s local points and placement |
| `draftobjects/array.py` | How array parameters become placements for each copy |
| `draftfunctions/move.py` | Moving and copying whole objects or sub-elements |
| `draftfunctions/rotate.py` | Rotating and copying objects |
| `draftfunctions/scale.py` | Scaling objects about a center |
| `draftfunctions/preview.py` | Showing a transformation across a selection, then committing or cancelling it |
| `draftmake/` | Factories that create objects in a document |

For a concrete path through the code, follow an array from `draftmake/` to `draftobjects/array.py`, then look at `draftfunctions/preview.py` to see what happens when you preview a move on its base.

## Terms you’ll see in the code

- **Placement** is position plus rotation. In `A * B`, `B` applies first.
- **`comp`** controls which side a rotation composes on. With `comp=True`, composition is on the left and the center is in global coordinates, as it is when rotating a shape. With `comp=False`, composition is on the right and the center is in the placement’s local frame. An identity placement makes the frames coincide, so use an already transformed object to check the difference.
- **Scripted object** means its behavior lives on its `Proxy`. The document calls methods such as `execute`, `onChanged`, and `onDocumentRestored`.
- **Derived properties** are computed from the object’s inputs. An array’s `Count` and `PlacementList` describe the copies it shows after recompute.
- **`props_changed`** tracks which properties changed since the last `execute`. Objects without dependencies can use it to skip a rebuild when only their placement changed.
- **Recompute** walks the document in dependency order and executes touched objects and the objects that depend on them.
