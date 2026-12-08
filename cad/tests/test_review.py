"""Contracts pinned by the independent review pass.

Each class states one behaviour the brief owes and that the first pass either
left broken or left unpinned. Expected values are worked out by hand or from
the brief, not read back from the code.
"""

import unittest

from tests import _path  # noqa: F401
from tests._state import document_state

import FreeCAD as App

from draftfunctions.move import move
from draftfunctions.preview import begin_preview
from draftmake.make_array import make_circular_array, make_ortho_array
from draftmake.make_wire import make_rectangle
from draftutils import gui_utils, messages


def _scene(name):
    doc = App.newDocument(name)
    App.ActiveDocument = doc
    base = make_rectangle(10, 5, doc=doc)
    base.Placement = App.Placement(App.Vector(7, 3, 1),
                                   App.Rotation(App.Vector(1, 2, 3), 37))
    other = make_rectangle(4, 2, doc=doc)
    other.Placement = App.Placement(App.Vector(-20, 11, 4), App.Rotation())
    doc.recompute()
    grid = make_ortho_array(base, v_x=App.Vector(30, 0, 0), v_y=App.Vector(0, 20, 0),
                            n_x=3, n_y=2, n_z=1, doc=doc)
    ring = make_circular_array(base, r_distance=40, tan_distance=30, number=3, doc=doc)
    doc.recompute()
    return doc, base, other, grid, ring


def _shown_elements(arr):
    return len(arr.Shape.Children)


class TestCircularArrayWithNoTangentialSpacing(unittest.TestCase):
    """A ring whose spacing is zero (or negative) cannot be populated: no
    finite number of copies sits zero apart. That must not crash the
    recompute -- a crash leaves the array touched and every derived property
    describing the previous parameters. The rings get no copies (the same
    answer a negative spacing already gave), the base circle remains, and
    Count / PlacementList / Shape all say so."""

    def setUp(self):
        messages.clear()
        self.doc, self.base, _, _, self.ring = _scene("tan0")

    def _assert_base_only(self):
        self.assertEqual(self.ring.Count, 1)
        self.assertEqual(len(self.ring.PlacementList), 1)
        self.assertEqual(_shown_elements(self.ring), 1)
        self.assertTrue(self.ring.PlacementList[0].isSame(self.base.Placement, 0))
        self.assertFalse(self.ring.isTouched)

    def test_zero_tangential_distance_publishes_the_base_circle_only(self):
        self.ring.TangentialDistance = 0
        self.doc.recompute()
        self._assert_base_only()

    def test_zero_radial_and_tangential_distance_publishes_the_base_circle_only(self):
        self.ring.RadialDistance = 0
        self.ring.TangentialDistance = 0
        self.doc.recompute()
        self._assert_base_only()

    def test_it_is_not_silent(self):
        self.ring.TangentialDistance = 0
        self.doc.recompute()
        self.assertTrue(any(kind == "wrn" for kind, _ in messages.LOG))

    def test_and_back_to_a_real_spacing(self):
        self.ring.TangentialDistance = 0
        self.doc.recompute()
        self.ring.TangentialDistance = 30
        self.doc.recompute()
        # rings at 40 and 80: floor(2*pi*40/30) = 8, floor(2*pi*80/30) = 16
        self.assertEqual(self.ring.Count, 1 + 8 + 16)
        self.assertEqual(_shown_elements(self.ring), 25)


class TestArrayWithoutABase(unittest.TestCase):
    """An array whose Base is cleared derives nothing. Its derived properties
    must say so after the recompute, not keep describing the old base."""

    def test_clearing_the_base_empties_the_array(self):
        doc, _, _, grid, _ = _scene("nobase")
        self.assertEqual(grid.Count, 6)
        grid.Base = None
        doc.recompute()
        self.assertEqual(grid.Count, 0)
        self.assertEqual(grid.PlacementList, [])
        self.assertEqual(_shown_elements(grid), 0)

    def test_and_setting_it_again_restores_the_elements(self):
        doc, base, _, grid, _ = _scene("nobase2")
        grid.Base = None
        doc.recompute()
        grid.Base = base
        doc.recompute()
        self.assertEqual(grid.Count, 6)
        self.assertEqual(_shown_elements(grid), 6)


class TestPreviewWithAnOpenTransaction(unittest.TestCase):
    """The document holds one open transaction. A session that simply opened
    its own would throw away the one already open, and with it the caller's
    undo step. Real FreeCAD commits the open transaction before opening a new
    one; the session does the same, so nothing is lost and the session is
    still exactly one step of its own."""

    def setUp(self):
        self.doc, self.base, self.other, self.grid, _ = _scene("outer")
        self.pristine = document_state(self.doc)
        self.doc.openTransaction("Outer")
        self.other.Placement = App.Placement(App.Vector(100, 0, 0), App.Rotation())
        self.doc.recompute()
        self.before_session = document_state(self.doc)

    def test_commit_keeps_the_outer_step_and_adds_one(self):
        s = begin_preview(self.base)
        s.move(App.Vector(0, 0, 5))
        s.commit()
        self.assertEqual(self.doc.UndoNames, ["Outer", "Preview"])
        self.doc.undo()
        self.assertEqual(document_state(self.doc), self.before_session)
        self.doc.undo()
        self.assertEqual(document_state(self.doc), self.pristine)

    def test_cancel_keeps_the_outer_step(self):
        s = begin_preview(self.base)
        s.move(App.Vector(0, 0, 5))
        s.cancel()
        self.assertEqual(document_state(self.doc), self.before_session)
        self.assertEqual(self.doc.UndoNames, ["Outer"])
        self.doc.undo()
        self.assertEqual(document_state(self.doc), self.pristine)


class TestOneSessionPerDocument(unittest.TestCase):
    """A second session on the same document would take over the first one's
    transaction, after which the first one's cancel restores the wrong state
    and its commit records the wrong step. Starting a new session abandons an
    unfinished one (cancels it), so the document never holds a half-owned
    transaction."""

    def test_a_new_session_cancels_an_unfinished_one(self):
        doc, base, other, _, _ = _scene("two")
        before = document_state(doc)
        first = begin_preview(base)
        first.move(App.Vector(1, 0, 0))
        second = begin_preview(other)
        self.assertFalse(first.is_active)
        self.assertEqual(document_state(doc), before)
        second.move(App.Vector(0, 1, 0))
        first.cancel()  # already ended: must not touch the second session
        self.assertTrue(second.is_active)
        second.cancel()
        self.assertEqual(document_state(doc), before)
        self.assertEqual(doc.UndoNames, [])

    def test_the_second_session_commits_as_one_step_of_its_own(self):
        doc, base, other, _, _ = _scene("two-commit")
        before = document_state(doc)
        begin_preview(base).move(App.Vector(1, 0, 0))
        second = begin_preview(other)
        second.move(App.Vector(0, 1, 0))
        second.commit()
        self.assertEqual(doc.UndoNames, ["Preview"])
        doc.undo()
        self.assertEqual(document_state(doc), before)

    def test_sessions_on_different_documents_are_independent(self):
        doc_a, base_a, _, _, _ = _scene("docA")
        _, base_b, _, _, _ = _scene("docB")
        a = begin_preview(base_a)
        b = begin_preview(base_b)
        self.assertTrue(a.is_active)
        self.assertTrue(b.is_active)
        a.cancel()
        b.cancel()


class TestPreviewScaleFactor(unittest.TestCase):
    """`session.scale(2)` means a uniform factor of 2. Turning the number into
    `Vector(2)` would silently mean (2, 0, 0) and flatten Y and Z onto the
    centre."""

    def test_a_number_is_a_uniform_factor(self):
        doc_a, base_a, _, _, _ = _scene("sa")
        s = begin_preview(base_a)
        s.scale(2, App.Vector(1, 1, 1))
        a = document_state(doc_a)
        s.cancel()
        doc_b, base_b, _, _, _ = _scene("sb")
        s = begin_preview(base_b)
        s.scale(App.Vector(2, 2, 2), App.Vector(1, 1, 1))
        self.assertEqual(a, document_state(doc_b))
        s.cancel()


class TestUndoRedoAroundASession(unittest.TestCase):
    """Cancel leaves BOTH stacks alone (an aborted preview is not an action,
    so it must not cost the user their redo history); redo after undoing a
    commit brings back exactly what was committed."""

    def setUp(self):
        gui_utils.select(None)
        self.doc, self.base, self.other, self.grid, self.ring = _scene("ur")

    def test_cancel_keeps_the_redo_stack(self):
        move(self.other, App.Vector(1, 0, 0))
        self.doc.openTransaction("Move")
        self.other.Placement = App.Placement(App.Vector(5, 5, 5), App.Rotation())
        self.doc.commitTransaction()
        self.doc.recompute()
        self.doc.undo()
        before = document_state(self.doc)
        s = begin_preview(self.base)
        s.rotate(30, App.Vector(1, 2, 0))
        s.cancel()
        self.assertEqual(document_state(self.doc), before)
        self.assertTrue(self.doc.redo())

    def test_redo_after_undo_is_exactly_what_was_committed(self):
        s = begin_preview([self.base, self.other])
        s.rotate(30, App.Vector(1, 2, 0), App.Vector(1, 0, 1))
        s.commit()
        committed = document_state(self.doc)
        self.doc.undo()
        self.doc.redo()
        self.assertEqual(document_state(self.doc), committed)


class TestSwitchingKindsWithinASession(unittest.TestCase):
    """move -> rotate -> scale -> move(0) within one session ends exactly
    where it started: the session holds one transformation of any kind."""

    def test_round_trip_through_every_kind(self):
        doc, base, other, _, _ = _scene("kinds")
        before = document_state(doc)
        s = begin_preview([base, other])
        s.move(App.Vector(1, 2, 3))
        s.rotate(33, App.Vector(1, 1, 1), App.Vector(0, 1, 0))
        s.scale(App.Vector(2, 3, 1), App.Vector(3, 3, 3))
        s.move(App.Vector(0, 0, 0))
        self.assertEqual(document_state(doc), before)
        s.cancel()
        self.assertEqual(document_state(doc), before)


class TestNestedGroups(unittest.TestCase):
    """A group inside a group: the bare outer group, a list holding it, and a
    list of its leaf objects all preview the same transformation."""

    def _run(self, name, pick):
        doc, base, other, _, _ = _scene(name)
        inner = doc.addObject("App::DocumentObjectGroup", "Inner")
        inner.addObject(other)
        outer = doc.addObject("App::DocumentObjectGroup", "Outer")
        outer.addObject(inner)
        outer.addObject(base)
        doc.recompute()
        s = begin_preview(pick(outer, base, other))
        s.rotate(25, App.Vector(4, -2, 0))
        s.commit()
        return document_state(doc)

    def test_bare_list_and_leaves_agree(self):
        bare = self._run("n1", lambda g, b, o: g)
        listed = self._run("n2", lambda g, b, o: [g])
        leaves = self._run("n3", lambda g, b, o: [o, b])
        self.assertEqual(bare, listed)
        self.assertEqual(bare, leaves)


if __name__ == "__main__":
    unittest.main()
