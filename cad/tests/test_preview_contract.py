"""The PreviewSession contract.

Each test states one of the behaviours the feature owes (see the brief):

* while open, the document shows the transformation;
* one transformation, not a history -- a new one replaces the last, with no
  accumulation and no drift;
* what is committed is exactly what was shown;
* cancel restores the document exactly, derived state and downstream objects
  included, and leaves nothing for a later recompute to trip over;
* commit is one undoable step whose undo is the pre-session state; cancel
  leaves the undo stack alone;
* a zero transformation is a transformation;
* downstream arrays are right after commit and after cancel;
* one object behaves exactly like a list of one, groups included.

The scenes deliberately use NON-IDENTITY placements and off-origin centres:
global-versus-local frame mistakes cancel out on an identity placement.
"""

import math
import unittest

from tests import _path  # noqa: F401
from tests._state import document_state, object_values

import FreeCAD as App

from draftfunctions.move import move
from draftfunctions.preview import begin_preview
from draftfunctions.rotate import rotate
from draftfunctions.scale import scale
from draftmake.make_array import make_ortho_array, make_polar_array
from draftmake.make_wire import make_rectangle
from draftutils import gui_utils


def build_scene(name):
    """A rotated base, two arrays downstream of it, and a grouped wire."""
    doc = App.newDocument(name)
    App.ActiveDocument = doc
    base = make_rectangle(10, 5, doc=doc)
    base.Placement = App.Placement(App.Vector(7, 3, 0),
                                   App.Rotation(App.Vector(0, 0, 1), 30))
    other = make_rectangle(4, 2, doc=doc)
    other.Placement = App.Placement(App.Vector(-20, 11, 4),
                                    App.Rotation(App.Vector(1, 1, 0), 40))
    group = doc.addObject("App::DocumentObjectGroup", "Group")
    group.addObject(other)
    doc.recompute()
    grid = make_ortho_array(base, v_x=App.Vector(30, 0, 0), v_y=App.Vector(0, 20, 0),
                            n_x=3, n_y=2, n_z=1, doc=doc)
    fan = make_polar_array(base, number=5, angle=360, center=App.Vector(-15, 2, 0),
                           doc=doc)
    doc.recompute()
    return doc, base, other, group, grid, fan


def shown_points(arr):
    return [tuple(p) for p in arr.Shape.Points]


def expected_points(arr, base):
    """What the array must show, computed from first principles: the base's
    local geometry, stamped at each derived placement, under the array's own
    placement."""
    local = [App.Vector(p) for p in base.Points]
    out = []
    for pla in arr.PlacementList:
        for p in local:
            out.append(arr.Placement.multVec(pla.multVec(p)))
    return out


class PreviewTestCase(unittest.TestCase):
    def setUp(self):
        gui_utils.select(None)
        self.doc, self.base, self.other, self.group, self.grid, self.fan = build_scene("p")
        self.before = document_state(self.doc)
        self.undo_before = list(self.doc.UndoNames)

    def assertDocumentUnchanged(self):
        self.assertEqual(document_state(self.doc), self.before)

    def assertArrayConsistent(self, arr, base):
        self.assertEqual(arr.Count, len(arr.PlacementList))
        self.assertEqual(len(arr.Shape.Children), arr.Count)
        got = arr.Shape.Points
        want = expected_points(arr, base)
        self.assertEqual(len(got), len(want))
        for g, w in zip(got, want):
            self.assertTrue(g.isEqual(w, 1e-9), (g, w))


class TestShowing(PreviewTestCase):
    def test_while_open_the_document_shows_the_move_and_downstream_follows(self):
        s = begin_preview(self.base)
        s.move(App.Vector(1, 2, 3))
        orig = s.original_placement(self.base)
        self.assertEqual(object_values(self.base, "Placement"),
                         object_values_of(App.Placement(orig).move(App.Vector(1, 2, 3))))
        # the array downstream has already been rederived from the moved base
        self.assertTrue(self.grid.PlacementList[0].Base.isEqual(
            orig.Base + App.Vector(1, 2, 3), 1e-12))
        self.assertArrayConsistent(self.grid, self.base)
        self.assertArrayConsistent(self.fan, self.base)
        s.cancel()

    def test_the_preview_shows_what_the_immediate_command_would_produce(self):
        # Twin documents: one driven by the preview, one by the real commands.
        s = begin_preview([self.base, self.grid])
        s.rotate(33, App.Vector(4, -9, 2), App.Vector(0.2, 0.3, 1))
        shown = document_state(self.doc)
        s.cancel()

        doc2, base2, _o, _g, grid2, _f = build_scene("twin")
        rotate([base2, grid2], 33, App.Vector(4, -9, 2), App.Vector(0.2, 0.3, 1))
        doc2.recompute()
        self.assertEqual(document_state(doc2), shown)


class TestOneTransformationNotAHistory(PreviewTestCase):
    def test_a_new_transformation_replaces_the_last(self):
        s = begin_preview([self.base, self.other])
        s.move(App.Vector(100, 0, 0))
        s.move(App.Vector(0, 1, 0))
        for obj in (self.base, self.other):
            want = App.Placement(s.original_placement(obj)).move(App.Vector(0, 1, 0))
            self.assertEqual(object_values(obj, "Placement"), object_values_of(want))
        s.cancel()

    def test_a_rotation_then_a_move_is_just_the_move(self):
        s = begin_preview(self.base)
        s.rotate(90, App.Vector(3, 3, 0))
        s.move(App.Vector(5, 0, 0))
        want = App.Placement(s.original_placement(self.base)).move(App.Vector(5, 0, 0))
        self.assertEqual(object_values(self.base, "Placement"), object_values_of(want))
        s.cancel()

    def test_dragging_back_and_forth_does_not_drift(self):
        s = begin_preview([self.base, self.grid, self.other])
        for i in range(200):
            s.rotate(17.3 * (i % 7) - 50, App.Vector(1.1, -2.7, 0.3), App.Vector(0.3, -0.1, 1))
            s.move(App.Vector(0.1 * i, -0.3, 0.7))
        s.move(App.Vector(0, 0, 0))
        # back at a zero move: bit-for-bit the state the session opened on
        self.assertDocumentUnchanged()
        s.cancel()

    def test_a_scale_then_a_move_leaves_no_scale_behind(self):
        s = begin_preview(self.base)
        s.scale(App.Vector(2, 3, 1), App.Vector(1, 1, 0))
        self.assertNotEqual(object_values(self.base, "Points"), self.before[self.base.Name][1]["Points"])
        s.move(App.Vector(0, 0, 0))
        self.assertDocumentUnchanged()
        s.cancel()


class TestCommit(PreviewTestCase):
    def test_what_is_committed_is_exactly_what_was_shown(self):
        s = begin_preview([self.base, self.grid, self.group])
        s.rotate(27, App.Vector(13, -4, 0), App.Vector(0, 0.2, 1))
        shown = document_state(self.doc)
        s.commit()
        self.assertEqual(document_state(self.doc), shown)

    def test_a_committed_scale_is_exactly_what_was_shown(self):
        s = begin_preview([self.base, self.grid])
        s.scale(App.Vector(1.5, 0.5, 1), App.Vector(2, 2, 0))
        shown = document_state(self.doc)
        s.commit()
        self.assertEqual(document_state(self.doc), shown)

    def test_commit_is_one_undoable_step(self):
        s = begin_preview([self.base, self.other], label="Move preview")
        s.move(App.Vector(1, 0, 0))
        s.move(App.Vector(2, 0, 0))
        s.commit()
        self.assertEqual(self.doc.UndoNames, self.undo_before + ["Move preview"])

    def test_undo_returns_to_the_state_before_the_session(self):
        s = begin_preview([self.base, self.grid])
        s.rotate(45, App.Vector(1, 2, 0))
        s.commit()
        self.assertTrue(self.doc.undo())
        self.assertDocumentUnchanged()

    def test_downstream_arrays_are_right_after_commit(self):
        s = begin_preview(self.base)
        s.rotate(60, App.Vector(-3, 8, 0))
        s.commit()
        self.assertArrayConsistent(self.grid, self.base)
        self.assertArrayConsistent(self.fan, self.base)
        # and a later recompute agrees with what the commit left
        after = document_state(self.doc)
        self.grid.touch()
        self.fan.touch()
        self.doc.recompute()
        self.assertEqual(document_state(self.doc), after)

    def test_an_array_moved_together_with_its_base_is_rederived(self):
        # The array's own change is placement-only; its base moved as well.
        s = begin_preview([self.grid, self.base])
        s.move(App.Vector(0, 0, 9))
        s.commit()
        for pla in self.grid.PlacementList:
            self.assertAlmostEqual(pla.Base.z, 9, places=12)
        self.assertArrayConsistent(self.grid, self.base)


class TestCancel(PreviewTestCase):
    def test_cancel_restores_everything_including_derived_state(self):
        s = begin_preview([self.base, self.grid, self.group])
        s.rotate(80, App.Vector(5, 5, 0))
        s.cancel()
        self.assertDocumentUnchanged()

    def test_cancel_leaves_nothing_for_a_later_recompute_to_trip_over(self):
        s = begin_preview([self.base, self.grid])
        s.move(App.Vector(3, 3, 3))
        s.cancel()
        for obj in self.doc.Objects:
            self.assertFalse(obj.isTouched, obj.Name)
        self.doc.recompute()
        self.assertDocumentUnchanged()
        # and a real edit afterwards still rebuilds everything downstream
        self.base.Placement = App.Placement(App.Vector(0, 0, 1), App.Rotation())
        self.doc.recompute()
        self.assertArrayConsistent(self.grid, self.base)
        self.assertAlmostEqual(self.grid.PlacementList[0].Base.z, 1)

    def test_cancel_after_a_scale_restores_the_points(self):
        s = begin_preview([self.base, self.other])
        s.scale(App.Vector(3, 3, 3), App.Vector(-1, 0, 0))
        s.cancel()
        self.assertDocumentUnchanged()

    def test_cancel_leaves_nothing_on_the_undo_stack(self):
        s = begin_preview(self.base)
        s.move(App.Vector(1, 1, 1))
        s.cancel()
        self.assertEqual(self.doc.UndoNames, self.undo_before)

    def test_cancel_does_not_disturb_earlier_undo_history(self):
        self.doc.openTransaction("earlier")
        self.other.Placement = App.Placement(App.Vector(1, 1, 1), App.Rotation())
        self.doc.commitTransaction()
        self.doc.recompute()
        undo_names = list(self.doc.UndoNames)
        s = begin_preview(self.base)
        s.move(App.Vector(1, 0, 0))
        s.cancel()
        self.assertEqual(self.doc.UndoNames, undo_names)


class TestZeroTransformations(PreviewTestCase):
    def test_a_zero_move_shows_and_commits_the_unchanged_document(self):
        s = begin_preview([self.base, self.grid, self.other])
        s.move(App.Vector(0, 0, 0))
        self.assertDocumentUnchanged()
        s.commit()
        self.assertDocumentUnchanged()
        self.assertEqual(len(self.doc.UndoNames), len(self.undo_before) + 1)

    def test_a_zero_degree_rotation_about_an_off_origin_centre_changes_nothing(self):
        s = begin_preview([self.base, self.other, self.fan])
        s.rotate(0, App.Vector(123, -45, 6), App.Vector(1, 2, 3))
        self.assertDocumentUnchanged()
        s.commit()
        self.assertDocumentUnchanged()

    def test_a_scale_of_one_changes_nothing(self):
        s = begin_preview([self.base, self.other, self.grid])
        s.scale(App.Vector(1, 1, 1), App.Vector(0.3, 0.7, 0.1))
        self.assertDocumentUnchanged()
        s.cancel()

    def test_committing_without_setting_anything_is_a_zero_transformation(self):
        s = begin_preview(self.base)
        s.commit()
        self.assertDocumentUnchanged()
        self.assertTrue(self.doc.undo())
        self.assertDocumentUnchanged()


class TestOneObjectIsASetOfOne(unittest.TestCase):
    def _run(self, make_selection, name):
        doc, base, other, group, grid, fan = build_scene(name)
        sel = make_selection(base, other, group, grid)
        s = begin_preview(sel)
        names = [o.Name for o in s.objects]
        s.rotate(21, App.Vector(2, 2, 0))
        shown = document_state(doc)
        s.commit()
        return names, shown, document_state(doc)

    def test_a_bare_object_and_a_list_of_one_do_the_same_thing(self):
        self.assertEqual(self._run(lambda b, o, g, a: b, "single"),
                         self._run(lambda b, o, g, a: [b], "list"))

    def test_a_bare_group_and_a_list_holding_it_do_the_same_thing(self):
        single = self._run(lambda b, o, g, a: g, "gsingle")
        listed = self._run(lambda b, o, g, a: [g], "glist")
        self.assertEqual(single, listed)
        # the group's contents were previewed, through either door
        self.assertIn("Wire002", single[0])

    def test_a_group_preview_moves_its_contents_not_the_group(self):
        doc, base, other, group, grid, fan = build_scene("g")
        before_group = object_values(group, "Placement")
        s = begin_preview(group)
        s.move(App.Vector(0, 0, 5))
        self.assertEqual(object_values(group, "Placement"), before_group)
        self.assertAlmostEqual(other.Placement.Base.z, 4 + 5)
        s.cancel()

    def test_a_group_preview_matches_the_move_command(self):
        doc, base, other, group, grid, fan = build_scene("gp")
        s = begin_preview(group)
        s.move(App.Vector(1, -2, 5))
        s.commit()
        doc2, _b, _o, group2, _a, _f = build_scene("gm")
        move(group2, App.Vector(1, -2, 5))
        doc2.recompute()
        self.assertEqual(document_state(doc), document_state(doc2))

    def test_the_scale_preview_matches_the_scale_command(self):
        doc, base, other, group, grid, fan = build_scene("sp")
        s = begin_preview([base, group, grid])
        s.scale(App.Vector(2, 0.5, 1), App.Vector(3, -1, 0))
        s.commit()
        doc2, base2, _o, group2, grid2, _f = build_scene("sm")
        scale([base2, group2, grid2], App.Vector(2, 0.5, 1), App.Vector(3, -1, 0))
        doc2.recompute()
        self.assertEqual(document_state(doc), document_state(doc2))


def object_values_of(placement):
    from tests._state import _value
    return (_value(placement),)


if __name__ == "__main__":
    unittest.main()
