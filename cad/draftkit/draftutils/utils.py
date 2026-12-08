"""Type checks and object helpers shared by the Draft functions."""

import FreeCAD as App

from draftutils.messages import _wrn


ARRAY_TYPES = ("Array", "PathArray", "PointArray")


def type_check(args_and_types, name="?"):
    """Check that each argument is an instance of the paired type."""
    for v, t in args_and_types:
        if not isinstance(v, t):
            _wrn(f"type_check[{name}]: {v} is not {t}")
            raise TypeError(name)


def get_type(obj):
    """The Draft type of an object, or its TypeId when it has no proxy.

    All objects have a `TypeId`, which names the C++ class. A scripted object
    also carries `Proxy.Type`, which is what distinguishes a Draft Wire from a
    Draft Circle when both are `Part::Part2DObjectPython`.
    """
    if not obj:
        return None
    proxy = getattr(obj, "Proxy", None)
    if proxy is not None and hasattr(proxy, "Type"):
        return proxy.Type
    type_id = getattr(obj, "TypeId", None)
    if type_id:
        return type_id
    return "Unknown"


def get_real_name(name):
    """Strip FreeCAD's numeric suffix from an internal name."""
    # Only the TRAILING digits are the suffix: "Level2Walls003" -> "Level2Walls".
    # A name that is nothing but digits is returned unchanged.
    stripped = name.rstrip("0123456789")
    return stripped if stripped else name


def is_closed_edge(edge_index, obj):
    """True when `edge_index` names the edge that closes a wire.

    A closed wire of N points has N edges; the last of them joins point N-1
    back to point 0. An open wire of N points has only N-1 edges, so this is
    never true for one.
    """
    if not getattr(obj, "Closed", False):
        return False
    return edge_index + 1 >= len(obj.Points)


def get_group_contents(objects):
    """Flatten groups into the objects they contain.

    The group itself is kept in the result, ahead of its contents, so that a
    copy can recreate it; callers that act on placements must skip it (see
    `is_group`). A single object and a list holding it expand identically.
    Every object appears once, in first-seen order, even if it is reachable
    through more than one group.
    """
    if isinstance(objects, tuple):
        objects = list(objects)
    if not isinstance(objects, list):
        objects = [objects]
    out = []
    seen = set()

    def visit(obj):
        if obj is None or id(obj) in seen:
            return
        seen.add(id(obj))
        out.append(obj)
        if is_group(obj):
            for child in obj.Group:
                visit(child)

    for obj in objects:
        visit(obj)
    return out


def is_group(obj):
    """True for a document group: it has contents, not geometry of its own."""
    return obj.isDerivedFrom("App::DocumentObjectGroup")


def filter_objects(objects, copy=False):
    """Drop what a modifier must not act on directly.

    An array's elements are derived from its Base, so moving an element is
    meaningless; the array as a whole is what moves.
    """
    out = []
    for obj in objects:
        if obj in out:
            continue
        out.append(obj)
    return out


def is_modification_allowed(obj):
    """False for an object whose placement is owned by something else."""
    for parent in obj.InList:
        if get_type(parent) in ARRAY_TYPES and getattr(parent, "Base", None) is obj:
            return False
    return True


def dependents_of(objects):
    """Every object whose shape is derived, directly or transitively, from one
    of `objects`."""
    if not isinstance(objects, list):
        objects = [objects]
    seen = []
    frontier = list(objects)
    while frontier:
        current = frontier.pop()
        for parent in current.InList:
            if parent in seen or parent in objects:
                continue
            seen.append(parent)
            frontier.append(parent)
    return seen
