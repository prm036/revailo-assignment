"""Capture a whole document as plain values, for exact before/after comparison.

Shapes are compared by the points they actually show (placement applied), so
two states are equal only if every object reads back identically: placements,
derived properties (Count, PlacementList, Length, Area), shapes and touched
flags. Floats are compared exactly -- the preview contract is "exactly", not
"nearly".
"""

from tests import _path  # noqa: F401

import FreeCAD as App
import Part


def _value(v):
    if isinstance(v, App.Placement):
        return ("Placement", tuple(v.Base), tuple(v.Rotation.Q))
    if isinstance(v, App.Vector):
        return ("Vector", tuple(v))
    if isinstance(v, Part.Shape):
        return ("Shape", v.ShapeType, tuple(tuple(p) for p in v.Points))
    if isinstance(v, App.DocumentObject):
        return ("Link", v.Name)
    if isinstance(v, App.Quantity):
        return ("Quantity", v.Value)
    if isinstance(v, list):
        return tuple(_value(x) for x in v)
    return v


def document_state(doc):
    out = {}
    for obj in doc.Objects:
        props = {name: _value(getattr(obj, name)) for name in obj.PropertiesList}
        out[obj.Name] = (obj.isTouched, props)
    return out


def object_values(obj, *names):
    return tuple(_value(getattr(obj, n)) for n in names)
