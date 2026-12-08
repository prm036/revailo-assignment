# SPDX-License-Identifier: LGPL-2.1-or-later
# ***************************************************************************
# *   Copyright (c) 2026 FreeCAD Developers                                  *
# *   This program is free software under the LGPL; see LICENCE.             *
# ***************************************************************************
"""Previewable placement.

Move, Rotate and Scale each apply their transformation the moment they are
called. The interactive tools want to SHOW a transformation first and only
write it into the document when the user accepts it, and they want to do that
for a whole selection at once rather than one object at a time.

A `PreviewSession` holds a transformation over a set of objects. While the
session is open the document shows the transformed state; `commit` makes it
permanent as a single undoable step and `cancel` puts everything back.

How it works
------------
* The session opens a document transaction when it starts. Everything the
  preview does -- placements, the recompute it triggers, every derived
  property and shape downstream -- happens inside it.
* A transformation is always applied to the placements the objects had when
  the session OPENED, never to what is currently shown. Setting a new one
  replaces the last; nothing accumulates and nothing drifts.
* `commit` writes nothing new. The document already shows the result, so
  committing the transaction makes exactly that permanent, as one undoable
  step whose undo is the state before the session opened.
* `cancel` aborts the transaction. That restores the document's own snapshot
  -- placements, Count / PlacementList, shapes, touched flags, for every
  object -- rather than undoing the transformation arithmetically, and leaves
  nothing on the undo stack.

A single object and a list holding it are the same selection; groups are
expanded exactly the way `move` and `rotate` expand them, and a group itself
is not transformed (it has no geometry of its own).

The session holds the document's one open transaction for its lifetime, so
it should be ended (committed or cancelled) before another command opens
one. At the start it commits a transaction that is already open, exactly as
FreeCAD's own `openTransaction` does, rather than discarding the caller's undo
step. Only one session per document can be open: a second would take over the
first one's transaction, so starting one cancels an unfinished predecessor.
"""

import weakref

import FreeCAD as App

from draftfunctions import scale as _scale
from draftutils import gui_utils
from draftutils import utils

# The open session of each document, if any.
_ACTIVE = weakref.WeakKeyDictionary()


class PreviewSession:
    """A transformation shown over a set of objects before it is committed."""

    def __init__(self, objects, label="Preview"):
        # One normalisation for every input shape: a bare object, a list of
        # one, a group or a list containing a group expand identically.
        self.objects = utils.filter_objects(utils.get_group_contents(objects))

        if not self.objects:
            raise ValueError("A preview needs at least one object.")

        self.label = label
        self.document = self.objects[0].Document
        # A second session would take over the first one's transaction, after
        # which the first could no longer cancel. Starting a new preview
        # abandons an unfinished one, the way an interactive tool does.
        previous = _ACTIVE.get(self.document)
        if previous is not None:
            previous.cancel()
        self.transform = App.Placement()
        # Only these have their placement written; groups are carried in
        # `objects` (and selected on commit) but have no geometry to move.
        self._targets = [o for o in self.objects
                         if not utils.is_group(o) and hasattr(o, "Placement")]
        self._originals = {obj.Name: App.Placement(obj.Placement) for obj in self.objects}
        # Wires carry their own points, which a scale preview rewrites.
        self._original_points = {
            obj.Name: [App.Vector(p) for p in obj.Points]
            for obj in self._targets if "Points" in obj.PropertiesList
        }
        self._scaled = False
        # A transaction somebody else left open is committed first, as
        # FreeCAD does when a new one opens: overwriting it would silently
        # lose that undo step. A no-op when nothing is open.
        self.document.commitTransaction()
        self.document.openTransaction(label)
        self._active = True
        _ACTIVE[self.document] = self

    # -- state -------------------------------------------------------------
    @property
    def is_active(self):
        return self._active

    def original_placement(self, obj):
        """The placement `obj` had when the session opened."""
        return App.Placement(self._originals[obj.Name])

    def placements(self):
        """What the preview is currently showing, per object."""
        return {obj.Name: App.Placement(obj.Placement) for obj in self.objects}

    # -- driving the preview ----------------------------------------------
    def set_transform(self, placement):
        """Show `placement`, applied in global coordinates, over the set.

        Replaces whatever the session was showing: the transformation is
        applied to the ORIGINAL placements, so the result depends only on
        `placement`, not on the history of calls before it.
        """
        self._check_active()
        self._restore_points()
        self.transform = App.Placement(placement)
        for obj in self._targets:
            # Left-multiplication: the transformation is in GLOBAL
            # coordinates. This is the same composition `rotate` performs
            # (Placement.rotate with comp=True) and, for a pure translation,
            # the same sum `move` performs, so the preview shows exactly what
            # the immediate command would have produced.
            obj.Placement = self.transform * self._originals[obj.Name]
        self.document.recompute()
        return self

    def move(self, vector):
        """Show a translation by `vector`."""
        return self.set_transform(App.Placement(App.Vector(vector), App.Rotation()))

    def rotate(self, angle, center=App.Vector(0, 0, 0), axis=App.Vector(0, 0, 1)):
        """Show a rotation of `angle` degrees about `axis` through `center`."""
        return self.set_transform(
            App.Placement(App.Vector(0, 0, 0), App.Rotation(App.Vector(axis), angle),
                          App.Vector(center))
        )

    def scale(self, scale_factor, center=App.Vector(0, 0, 0)):
        """Show a scale about `center`, exactly as `draftfunctions.scale` does it.

        A scale is not a placement, so `transform` is left as the identity
        while a scale is shown.
        """
        self._check_active()
        if isinstance(scale_factor, (int, float)):
            # A number is a uniform factor; `Vector(2)` would be (2, 0, 0).
            scale_factor = App.Vector(scale_factor, scale_factor, scale_factor)
        self._restore_points()
        self.transform = App.Placement()
        for obj in self._targets:
            obj.Placement = App.Placement(self._originals[obj.Name])
        # `scale` selects what it touched; a preview must not change the
        # selection until it is committed.
        selection = gui_utils.get_selection()
        _scale.scale(list(self._targets), App.Vector(scale_factor), App.Vector(center))
        gui_utils.select(selection)
        self._scaled = True
        self.document.recompute()
        return self

    def _restore_points(self):
        if not self._scaled:
            return
        for obj in self._targets:
            if obj.Name in self._original_points:
                obj.Points = [App.Vector(p) for p in self._original_points[obj.Name]]
        self._scaled = False

    # -- ending the session ------------------------------------------------
    def commit(self):
        """Make what the preview is showing permanent, as one undoable step.

        Nothing is re-applied: the document already holds the transformed
        state, so committing it cannot differ from what was shown.
        """
        self._check_active()
        # Normally a no-op (the preview recomputed already); it only matters
        # if something was left touched while the preview was open.
        self.document.recompute()
        self.document.commitTransaction()
        self._end()
        gui_utils.select(self.objects)
        return self.objects

    def cancel(self):
        """Put the document back exactly as it was when the session opened."""
        if not self._active:
            return self.objects
        self.document.abortTransaction()
        # The abort restores properties without going through onChanged, so
        # whatever a proxy recorded during the preview is not a change any
        # more. Dropping it can only cause a rebuild, never skip one.
        for obj in self._targets + utils.dependents_of(self._targets):
            proxy = getattr(obj, "Proxy", None)
            if proxy is not None and hasattr(proxy, "props_changed_clear"):
                proxy.props_changed_clear()
        self._end()
        return self.objects

    def _end(self):
        self._active = False
        if _ACTIVE.get(self.document) is self:
            del _ACTIVE[self.document]

    def _check_active(self):
        if not self._active:
            raise RuntimeError("This preview session has already ended.")


def begin_preview(objects, label="Preview"):
    """Open a preview session over `objects`."""
    return PreviewSession(objects, label=label)
