"""Regression tests for defects that predate the preview feature.

Every expected value here is computed independently of the code under test --
by hand, or by the placement algebra written out explicitly -- and the scenes
use non-identity placements wherever a frame could be confused, because the
global and local readings of a centre or an axis agree on the identity.
"""

import math
import unittest

from tests import _path  # noqa: F401

import FreeCAD as App
import DraftVecUtils

from draftfunctions.move import move_edge
from draftfunctions.rotate import rotate
from draftfunctions.scale import scale
from draftmake.make_array import (
    make_ortho_array, make_polar_array, make_circular_array,
)
from draftmake.make_wire import make_rectangle, make_wire
from draftobjects.array import polar_placements, circ_placements
from draftutils import utils


def new_doc(name="d"):
    doc = App.newDocument(name)
    App.ActiveDocument = doc
    return doc


def assertArrayShowsItsPlacements(tc, arr, base):
    """Count / PlacementList must describe the shape actually shown."""
    tc.assertEqual(arr.Count, len(arr.PlacementList))
    tc.assertEqual(len(arr.Shape.Children), arr.Count)
    local = list(base.Points)
    want = [arr.Placement.multVec(pla.multVec(p)) for pla in arr.PlacementList for p in local]
    got = arr.Shape.Points
    tc.assertEqual(len(got), len(want))
    for g, w in zip(got, want):
        tc.assertTrue(g.isEqual(w, 1e-9), (g, w))


# ---------------------------------------------------------------------------
# A computed zero is an answer
# ---------------------------------------------------------------------------
class TestEmptyArrays(unittest.TestCase):
    def setUp(self):
        self.doc = new_doc()
        self.rect = make_rectangle(10, 5, doc=self.doc)

    def test_an_ortho_array_taken_to_zero_says_zero(self):
        # It had three elements; after NumberX = 0 it has none, and the derived
        # properties and the shape must say so rather than keep the old three.
        a = make_ortho_array(self.rect, n_x=3, n_y=1, n_z=1, doc=self.doc)
        self.assertEqual(a.Count, 3)
        a.NumberX = 0
        self.doc.recompute()
        self.assertEqual(a.Count, 0)
        self.assertEqual(a.PlacementList, [])
        self.assertEqual(len(a.Shape.Children), 0)

    def test_and_back_again(self):
        a = make_ortho_array(self.rect, n_x=3, n_y=1, n_z=1, doc=self.doc)
        a.NumberY = 0
        self.doc.recompute()
        a.NumberY = 2
        self.doc.recompute()
        self.assertEqual(a.Count, 6)
        assertArrayShowsItsPlacements(self, a, self.rect)

    def test_a_polar_array_of_zero_has_no_elements(self):
        a = make_polar_array(self.rect, number=0, angle=360, doc=self.doc)
        self.assertEqual(a.Count, 0)
        self.assertEqual(a.PlacementList, [])
        self.assertEqual(len(a.Shape.Children), 0)

    def test_polar_placements_of_zero_is_empty(self):
        self.assertEqual(polar_placements(App.Placement(), App.Vector(), 360, 0,
                                          App.Vector(0, 0, 1), None), [])

    def test_a_polar_array_of_one_over_a_partial_sweep_is_the_base(self):
        # Used to divide by number - 1 == 0.
        self.rect.Placement = App.Placement(App.Vector(3, 4, 0), App.Rotation())
        self.doc.recompute()
        a = make_polar_array(self.rect, number=1, angle=90, doc=self.doc)
        self.assertEqual(a.Count, 1)
        self.assertTrue(a.PlacementList[0].isSame(self.rect.Placement, 1e-12))

    def test_a_circular_array_of_zero_circles_has_no_elements(self):
        # NumberCircles counts the base as one circle: zero circles is nothing.
        a = make_circular_array(self.rect, number=0, doc=self.doc)
        self.assertEqual(a.Count, 0)
        self.assertEqual(a.PlacementList, [])
        self.assertEqual(len(a.Shape.Children), 0)

    def test_a_wire_reduced_below_two_points_measures_zero(self):
        w = make_wire([App.Vector(0, 0, 0), App.Vector(3, 4, 0)], doc=self.doc)
        self.assertAlmostEqual(w.Length, 5)
        w.Points = [App.Vector(0, 0, 0)]
        self.doc.recompute()
        self.assertEqual(w.Length, 0)
        self.assertEqual(w.Area, 0)
        self.assertEqual(w.Shape.Length, 0)


# ---------------------------------------------------------------------------
# Frames: the circular array turns about the GLOBAL axis
# ---------------------------------------------------------------------------
class TestCircularArrayFrames(unittest.TestCase):
    def _expected(self, base_pl, r, tan, axis, center, circles):
        """The circular array written out by hand.

        Ring k sits at `direction * k * r` from the base, holds
        floor(2 pi k r / tan) copies, and copy j is the translated base turned
        by j * 360 / n about the GLOBAL `axis` through `base + center` (the
        centre is an offset from the base, as upstream reads it).
        """
        lead = App.Vector(1, 0, 0) if (axis.x == 0 and axis.z == 0) else App.Vector(0, 1, 0)
        direction = axis.cross(lead).normalize()
        out = [App.Placement(base_pl)]
        pivot = base_pl.Base + center
        for k in range(1, circles):
            rc = k * r
            n = math.floor(2 * math.pi * rc / tan)
            for j in range(n):
                moved = App.Placement(base_pl.Base + direction * rc, base_pl.Rotation)
                turn = App.Placement(App.Vector(), App.Rotation(axis, j * 360.0 / n), pivot)
                out.append(turn * moved)
        return out

    def test_elements_of_a_rotated_base_stay_in_the_ring_plane(self):
        doc = new_doc()
        rect = make_rectangle(10, 5, doc=doc)
        rect.Placement = App.Placement(App.Vector(0, 0, 0),
                                       App.Rotation(App.Vector(1, 0, 0), 90))
        doc.recompute()
        a = make_circular_array(rect, r_distance=50, tan_distance=100, number=2, doc=doc)
        # by hand: ring 1 holds floor(2*pi*50/100) = 3 copies, all in z = 0
        self.assertEqual(a.Count, 4)
        for pla in a.PlacementList:
            self.assertAlmostEqual(pla.Base.z, 0, places=9)
        self.assertEqual(sorted(round(p.Base.Length, 6) for p in a.PlacementList),
                         [0.0, 50.0, 50.0, 50.0])

    def test_matches_the_hand_calculation_for_an_arbitrary_base(self):
        base_pl = App.Placement(App.Vector(12, -7, 3),
                                App.Rotation(App.Vector(1, 2, 0.5), 50))
        axis = App.Vector(0, 0, 1)
        center = App.Vector(4, 1, 0)
        got = circ_placements(base_pl, 30, 20, axis, center, 3, 1)
        want = self._expected(base_pl, 30, 20, axis, center, 3)
        self.assertEqual(len(got), len(want))
        for g, w in zip(got, want):
            self.assertTrue(g.isSame(w, 1e-9), (g, w))

    def test_every_copy_is_turned_about_the_array_axis(self):
        # The relative rotation from the base to each copy must be a rotation
        # about `axis` itself, whatever the base's own orientation.
        base_rot = App.Rotation(App.Vector(0, 1, 0), 70)
        base_pl = App.Placement(App.Vector(), base_rot)
        axis = App.Vector(0, 0, 1)
        for pla in circ_placements(base_pl, 40, 30, axis, App.Vector(), 2, 1)[1:]:
            rel = pla.Rotation.multiply(base_rot.inverted())
            if not rel.isIdentity(1e-9):
                self.assertTrue(rel.Axis.cross(axis).Length < 1e-9, rel)


class TestPolarArrayFrames(unittest.TestCase):
    def test_polar_turns_a_rotated_base_about_the_global_centre(self):
        # Pins the comp=True / left-multiplied reading: element i is the base
        # turned by i * 90 degrees about the GLOBAL centre.
        base_pl = App.Placement(App.Vector(20, 5, 1), App.Rotation(App.Vector(1, 0, 0), 35))
        center = App.Vector(-3, 2, 0)
        pls = polar_placements(base_pl, center, 360, 4, App.Vector(0, 0, 1), None)
        for i, pla in enumerate(pls):
            turn = App.Placement(App.Vector(), App.Rotation(App.Vector(0, 0, 1), 90 * i), center)
            self.assertTrue(pla.isSame(turn * base_pl, 1e-9), (i, pla))


class TestRotateFrames(unittest.TestCase):
    def test_rotate_reads_the_centre_globally_on_a_rotated_object(self):
        doc = new_doc()
        rect = make_rectangle(10, 5, doc=doc)
        start = App.Placement(App.Vector(10, 0, 0), App.Rotation(App.Vector(0, 0, 1), 45))
        rect.Placement = start
        rotate(rect, 90, App.Vector(0, 5, 0), App.Vector(0, 0, 1))
        # by hand: (10,0) about (0,5) by +90 -> (0,5) + R90 * (10,-5) = (5, 15)
        self.assertTrue(rect.Placement.Base.isEqual(App.Vector(5, 15, 0), 1e-9))
        self.assertAlmostEqual(math.degrees(rect.Placement.Rotation.Angle), 135)


# ---------------------------------------------------------------------------
# Change tracking: a placement-only change must not hide a moved base
# ---------------------------------------------------------------------------
class TestChangeTracking(unittest.TestCase):
    def setUp(self):
        self.doc = new_doc()
        self.rect = make_rectangle(10, 5, doc=self.doc)
        self.arr = make_ortho_array(self.rect, n_x=2, n_y=1, n_z=1, doc=self.doc)

    def test_an_array_moved_in_the_same_recompute_as_its_base_follows_the_base(self):
        self.rect.Placement = App.Placement(App.Vector(0, 0, 9), App.Rotation())
        self.arr.Placement = App.Placement(App.Vector(100, 0, 0), App.Rotation())
        self.doc.recompute()
        self.assertEqual([round(p.Base.z, 9) for p in self.arr.PlacementList], [9, 9])
        assertArrayShowsItsPlacements(self, self.arr, self.rect)

    def test_a_placement_only_change_of_an_array_still_shows_correctly(self):
        self.arr.Placement = App.Placement(App.Vector(0, 7, 0), App.Rotation(App.Vector(0, 0, 1), 20))
        self.doc.recompute()
        assertArrayShowsItsPlacements(self, self.arr, self.rect)

    def test_a_wire_placement_change_still_skips_the_rebuild(self):
        # The shortcut is still taken where it is valid: nothing a wire's shape
        # depends on lives outside it.
        shape_before = self.rect.Shape
        self.rect.Placement = App.Placement(App.Vector(1, 0, 0), App.Rotation())
        self.doc.recompute()
        self.assertIs(self.rect.Shape, shape_before)
        self.assertAlmostEqual(self.rect.Shape.BoundBox.XMin, 1)

    def test_reopening_drops_the_recorded_changes(self):
        # Base contract: onDocumentRestored chains up on every path.
        self.arr.Placement = App.Placement(App.Vector(5, 0, 0), App.Rotation())
        buf = self.doc.saveToBuffer()
        self.doc.restoreFromBuffer(buf)
        self.assertFalse(hasattr(self.arr.Proxy, "props_changed"))

    def test_after_reopening_an_array_follows_its_base(self):
        self.arr.Placement = App.Placement(App.Vector(5, 0, 0), App.Rotation())
        buf = self.doc.saveToBuffer()
        self.doc.restoreFromBuffer(buf)
        self.rect.Placement = App.Placement(App.Vector(0, 0, 4), App.Rotation())
        self.doc.recompute()
        self.assertEqual([round(p.Base.z, 9) for p in self.arr.PlacementList], [4, 4])


# ---------------------------------------------------------------------------
# utils
# ---------------------------------------------------------------------------
class TestUtils(unittest.TestCase):
    def setUp(self):
        self.doc = new_doc()

    def test_get_type_of_an_object_without_a_proxy_is_its_type_id(self):
        feat = self.doc.addObject("Part::Feature", "Feat")
        group = self.doc.addObject("App::DocumentObjectGroup", "Group")
        rect = make_rectangle(1, 1, doc=self.doc)
        self.assertEqual(utils.get_type(feat), "Part::Feature")
        self.assertEqual(utils.get_type(group), "App::DocumentObjectGroup")
        self.assertEqual(utils.get_type(rect), "Wire")
        self.assertIsNone(utils.get_type(None))

    def test_get_real_name_strips_only_the_numeric_suffix(self):
        self.assertEqual(utils.get_real_name("Level2Walls003"), "Level2Walls")
        self.assertEqual(utils.get_real_name("Group"), "Group")
        self.assertEqual(utils.get_real_name("Wire002"), "Wire")
        self.assertEqual(utils.get_real_name("123"), "123")

    def test_an_open_wire_has_no_closing_edge(self):
        line = make_wire([App.Vector(0, 0, 0), App.Vector(1, 0, 0), App.Vector(1, 1, 0)],
                         closed=False, doc=self.doc)
        for i in range(4):
            self.assertFalse(utils.is_closed_edge(i, line))

    def test_moving_the_last_edge_of_an_open_wire_never_touches_point_zero(self):
        line = make_wire([App.Vector(0, 0, 0), App.Vector(1, 0, 0), App.Vector(1, 1, 0)],
                         closed=False, doc=self.doc)
        move_edge(line, 1, App.Vector(0, 0, 1))
        self.assertEqual(line.Points[0], App.Vector(0, 0, 0))
        self.assertEqual(line.Points[2], App.Vector(1, 1, 1))

    def test_group_expansion_is_the_same_for_one_object_and_a_list(self):
        outer = self.doc.addObject("App::DocumentObjectGroup", "Outer")
        inner = self.doc.addObject("App::DocumentObjectGroup", "Inner")
        a = make_rectangle(1, 1, doc=self.doc)
        b = make_rectangle(2, 2, doc=self.doc)
        inner.addObject(a)
        outer.addObject(inner)
        outer.addObject(b)
        outer.addObject(a)          # reachable twice
        self.assertEqual(utils.get_group_contents(outer), utils.get_group_contents([outer]))
        self.assertEqual(utils.get_group_contents((outer,)), utils.get_group_contents([outer]))
        self.assertEqual(utils.get_group_contents(outer), [outer, inner, a, b])


# ---------------------------------------------------------------------------
# scale
# ---------------------------------------------------------------------------
class TestScale(unittest.TestCase):
    def setUp(self):
        self.doc = new_doc()
        self.rect = make_rectangle(0.1, 0.7, doc=self.doc)
        self.rect.Placement = App.Placement(App.Vector(0.3, 0.1, 0),
                                            App.Rotation(App.Vector(0, 0, 1), 33))
        self.doc.recompute()

    def test_a_scale_of_one_changes_nothing_exactly(self):
        pts = [tuple(p) for p in self.rect.Points]
        base = tuple(self.rect.Placement.Base)
        scale(self.rect, App.Vector(1, 1, 1), App.Vector(0.3, 0.7, 0.1))
        self.assertEqual([tuple(p) for p in self.rect.Points], pts)
        self.assertEqual(tuple(self.rect.Placement.Base), base)

    def test_a_scale_of_one_leaves_a_placement_exactly(self):
        arr = make_ortho_array(self.rect, n_x=2, n_y=1, n_z=1, doc=self.doc)
        arr.Placement = App.Placement(App.Vector(0.1, 0.2, 0.3), App.Rotation())
        # 0.7 + (0.1 - 0.7) == 0.09999999999999998: the naive formula drifts
        scale(arr, App.Vector(1, 1, 1), App.Vector(0.7, 1.7, 5.3))
        self.assertEqual(tuple(arr.Placement.Base), (0.1, 0.2, 0.3))

    def test_scaling_a_group_leaves_the_group_itself_alone(self):
        group = self.doc.addObject("App::DocumentObjectGroup", "Group")
        group.addObject(self.rect)
        scale(group, App.Vector(2, 2, 2), App.Vector(10, 10, 0))
        self.assertTrue(group.Placement.isIdentity())

    def test_a_scaled_copy_of_a_group_holds_the_copies_not_the_originals(self):
        group = self.doc.addObject("App::DocumentObjectGroup", "Group")
        group.addObject(self.rect)
        out = scale(group, App.Vector(2, 2, 1), App.Vector(), copy=True)
        new_group, new_rect = out
        self.assertIsNot(new_group, group)
        self.assertEqual(group.Group, [self.rect])
        self.assertEqual(new_group.Group, [new_rect])
        self.doc.recompute()
        self.assertAlmostEqual(new_rect.Area, 4 * self.rect.Area, places=9)


# ---------------------------------------------------------------------------
# DraftVecUtils
# ---------------------------------------------------------------------------
class TestVecUtils(unittest.TestCase):
    def test_colinearity_does_not_depend_on_the_size_of_the_drawing(self):
        tiny_right_angle = [App.Vector(0, 0, 0), App.Vector(1e-4, 0, 0), App.Vector(0, 1e-4, 0)]
        self.assertFalse(DraftVecUtils.isColinear(tiny_right_angle))
        long_straight = [App.Vector(0, 0, 0), App.Vector(1000, 0, 0), App.Vector(2000, 1e-7, 0)]
        self.assertTrue(DraftVecUtils.isColinear(long_straight))

    def test_points_doubling_back_are_still_colinear(self):
        self.assertTrue(DraftVecUtils.isColinear(
            [App.Vector(0, 0, 0), App.Vector(5, 5, 0), App.Vector(-3, -3, 0)]))
        self.assertFalse(DraftVecUtils.isColinear(
            [App.Vector(0, 0, 0), App.Vector(5, 5, 0), App.Vector(-3, -2, 0)]))


if __name__ == "__main__":
    unittest.main()
