# SPDX-License-Identifier: LGPL-2.1-or-later
# ***************************************************************************
# *   Copyright (c) 2020 FreeCAD Developers                                 *
# *   This program is free software under the LGPL; see LICENCE.            *
# ***************************************************************************
"""The Draft Wire: a polyline defined by points in its own local frame."""

import FreeCAD as App
import Part

from draftobjects.base import DraftObject


class Wire(DraftObject):
    """A polyline. `Points` are LOCAL; `Placement` puts them in the world."""

    def __init__(self, obj):
        super().__init__(obj, "Wire")
        self.set_properties(obj)

    def attach(self, obj):
        self.set_properties(obj)

    def set_properties(self, obj):
        props = obj.PropertiesList
        if "Points" not in props:
            obj.addProperty("App::PropertyVectorList", "Points", "Draft",
                            "The vertices of the wire", locked=True)
            obj.Points = []
        if "Closed" not in props:
            obj.addProperty("App::PropertyBool", "Closed", "Draft",
                            "If the wire is closed or not", locked=True)
            obj.Closed = False
        if "Length" not in props:
            obj.addProperty("App::PropertyDistance", "Length", "Draft",
                            "The length of this line", locked=True)
            obj.setEditorMode("Length", 1)
        if "Area" not in props:
            obj.addProperty("App::PropertyFloat", "Area", "Draft",
                            "The area of this object", locked=True)
            obj.setEditorMode("Area", 1)

    def onChanged(self, obj, prop):
        self.props_changed_store(prop)

    def execute(self, obj):
        if self.props_changed_placement_only():
            self.props_changed_clear()
            return
        pts = list(obj.Points)
        if len(pts) < 2:
            # Fewer than two points is still an answer: no edges, no length,
            # no area. Returning early would leave the previous shape and its
            # Length / Area describing points that are no longer there.
            obj.Shape = Part.Wire(pts, False)
            obj.Length = 0.0
            obj.Area = 0.0
            self.props_changed_clear()
            return
        shape = Part.makePolygon(pts, closed=bool(obj.Closed))
        obj.Shape = shape
        obj.Length = shape.Length
        obj.Area = shape.Area
        self.props_changed_clear()
