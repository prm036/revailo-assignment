"""End-to-end: a whole interactive session on one scene, through public calls.

The scene is deliberately the case the brief says gets missed: a base with a
NON-identity placement (rotated about a skewed axis, off the origin), with an
ortho, a partial-sweep polar and a circular array downstream of it, and a
grouped wire elsewhere. Every comparison is of the whole document -- every
object's placement, derived Count / PlacementList, wire points, shape child
count and touched flag -- with exact equality, not a tolerance.
"""

import math
import unittest

from tests import _path  # noqa: F401

import FreeCAD as App

from draftfunctions.preview import begin_preview
from draftfunctions.rotate import rotate
from draftfunctions.scale import scale
from draftmake.make_array import (
    make_circular_array, make_ortho_array, make_polar_array,
)
from draftmake.make_wire import make_rectangle

ROT_CENTER = App.Vector(4, -1, 0)
ROT_AXIS = App.Vector(0.2, 0.3, 1)


def scene(name):
    doc = App.newDocument(name)
    App.ActiveDocument = doc
    base = make_rectangle(10, 5, doc=doc)
    base.Placement = App.Placement(App.Vector(3, -2, 1),
                                   App.Rotation(App.Vector(1, 2, 0.5), 50))
    other = make_rectangle(4, 4, doc=doc)
    other.Placement = App.Placement(App.Vector(0, 50, 0),
                                    App.Rotation(App.Vector(0, 0, 1), 30))
    grp = doc.addObject("App::DocumentObjectGroup", "G")
    grp.addObject(other)
    doc.recompute()
    grid = make_ortho_array(base, n_x=3, n_y=2, doc=doc)
    fan = make_polar_array(base, number=5, angle=200, center=App.Vector(7, 1, 0), doc=doc)
    rings = make_circular_array(base, r_distance=30, tan_distance=20, number=3, doc=doc)
    doc.recompute()
    return dict(doc=doc, base=base, other=other, grp=grp, grid=grid, fan=fan, rings=rings)


def state(doc):
    """Everything the document shows, as exactly comparable values."""
    out = []
    for o in doc.Objects:
        d = [o.Name, repr(o.Placement.Base), repr(o.Placement.Rotation.Q),
             getattr(o, "isTouched", None)]
        if hasattr(o, "Count"):
            d += [o.Count, [(repr(p.Base), repr(p.Rotation.Q)) for p in o.PlacementList]]
        if hasattr(o, "Points"):
            d += [[repr(p) for p in o.Points]]
        shape = getattr(o, "Shape", None)
        if shape is not None and hasattr(shape, "Children"):
            d += [len(shape.Children)]
        out.append(d)
    return out


class TestInteractiveSessionEndToEnd(unittest.TestCase):
    def setUp(self):
        self.s = scene("e2e")
        self.doc = self.s["doc"]
        self.before = state(self.doc)
        self.undo_before = list(self.doc.UndoNames)

    def test_scene_is_what_the_hand_calculation_says(self):
        # circular: the base counts as one circle, then floor(2*pi*r / tan)
        # copies on each ring at r = 30 and 60
        rings = self.s["rings"]
        self.assertEqual(rings.Count, 1 + math.floor(2 * math.pi * 30 / 20)
                         + math.floor(2 * math.pi * 60 / 20))
        self.assertEqual(rings.Count, 28)
        # the rings lie in the plane through the base point normal to the
        # GLOBAL axis, however the base itself is rotated
        z0 = self.s["base"].Placement.Base.z
        for p in rings.PlacementList:
            self.assertAlmostEqual(p.Base.z, z0, places=9)

    def test_drag_cancel_then_drag_commit_undo(self):
        base, doc = self.s["base"], self.doc
        session = begin_preview(base)
        # a long drag that switches between kinds of transformation
        for i in range(100):
            session.move(App.Vector(i, -i, i * 0.1))
            session.rotate(i * 3.7, App.Vector(1, 2, 3))
        session.move(App.Vector(0, 0, 0))
        self.assertEqual(state(doc), self.before, "a zero move after a drag must show the original")
        session.rotate(0, App.Vector(5, 5, 5))
        self.assertEqual(state(doc), self.before, "a zero-degree rotation is the identity")
        session.scale(1, App.Vector(9, 9, 9))
        self.assertEqual(state(doc), self.before, "a scale of 1 is the identity")

        session.rotate(33, ROT_CENTER, ROT_AXIS)
        shown = state(doc)
        self.assertNotEqual(shown, self.before)
        self.assertTrue(self.s["grid"].PlacementList[0].Base.isEqual(base.Placement.Base, 1e-9),
                        "the downstream array shows the previewed base")
        session.cancel()
        doc.recompute()
        self.assertEqual(state(doc), self.before, "cancel restores everything, and leaves nothing to recompute")
        self.assertEqual(list(doc.UndoNames), self.undo_before, "cancel leaves the undo stack alone")

        session = begin_preview([base])
        session.rotate(33, ROT_CENTER, ROT_AXIS)
        self.assertEqual(state(doc), shown, "a list of one shows what the bare object showed")
        session.commit()
        committed = state(doc)
        self.assertEqual(committed, shown, "what is committed is exactly what was shown")
        self.assertEqual(len(doc.UndoNames), len(self.undo_before) + 1, "one undoable step")
        doc.recompute()
        self.assertEqual(state(doc), committed, "nothing left touched after commit")

        twin = scene("e2e-twin")
        rotate([twin["base"]], 33, ROT_CENTER, ROT_AXIS)
        twin["doc"].recompute()
        self.assertEqual(state(twin["doc"]), committed, "the preview equals the immediate command")

        doc.undo()
        doc.recompute()
        self.assertEqual(state(doc), self.before, "undo returns to the state before the session")

    def test_group_list_of_group_and_its_child_are_one_selection(self):
        results = []
        for pick in (lambda s: s["grp"], lambda s: [s["grp"]], lambda s: [s["other"]]):
            s = scene("grp")
            session = begin_preview(pick(s))
            session.move(App.Vector(1, 2, 3))
            session.commit()
            results.append(state(s["doc"]))
        self.assertEqual(results[0], results[1])
        self.assertEqual(results[1], results[2], "the group's own placement is not transformed")

    def test_scale_preview_of_an_array_equals_scale(self):
        s = scene("sc")
        session = begin_preview(s["grid"])
        session.scale(2, App.Vector(1, 1, 0))
        session.commit()
        twin = scene("sc-twin")
        scale([twin["grid"]], App.Vector(2, 2, 2), App.Vector(1, 1, 0))
        twin["doc"].recompute()
        self.assertEqual(state(s["doc"]), state(twin["doc"]))

    def test_an_open_transaction_survives_a_session_as_its_own_step(self):
        doc = self.doc
        doc.openTransaction("Outer")
        self.s["other"].Placement = App.Placement(App.Vector(1, 1, 1), App.Rotation())
        session = begin_preview(self.s["base"])
        session.move(App.Vector(1, 0, 0))
        session.commit()
        self.assertEqual(list(doc.UndoNames)[-2:], ["Outer", "Preview"])
        doc.undo()
        self.assertEqual(self.s["base"].Placement.Base.x, 3.0)
        self.assertEqual(self.s["other"].Placement.Base.x, 1.0, "undoing the preview keeps the earlier step")

    def test_derived_state_after_every_recompute(self):
        s, doc = self.s, self.doc
        s["grid"].NumberX = 0
        s["fan"].NumberPolar = 0
        doc.recompute()
        self.assertEqual((s["grid"].Count, s["grid"].PlacementList, len(s["grid"].Shape.Children)), (0, [], 0))
        self.assertEqual((s["fan"].Count, s["fan"].PlacementList), (0, []))
        s["grid"].NumberX = 3
        doc.recompute()
        self.assertEqual(s["grid"].Count, 6)
        s["rings"].TangentialDistance = 0
        doc.recompute()  # must not raise
        self.assertEqual(s["rings"].Count, len(s["rings"].PlacementList))
        self.assertEqual(s["rings"].Count, len(s["rings"].Shape.Children))
        s["grid"].Base = None
        doc.recompute()
        self.assertEqual(s["grid"].Count, 0)

    def test_array_and_base_changed_before_one_recompute(self):
        s, doc = self.s, self.doc
        s["base"].Placement = App.Placement(App.Vector(0, 0, 9), s["base"].Placement.Rotation)
        s["grid"].Placement = App.Placement(App.Vector(100, 0, 0), App.Rotation())
        doc.recompute()
        for p in s["grid"].PlacementList:
            self.assertAlmostEqual(p.Base.z, 9, places=9)


if __name__ == "__main__":
    unittest.main()
