# SPDX-License-Identifier: LGPL-2.1-or-later
# ***************************************************************************
# *   Copyright (c) 2009, 2010 Yorik van Havre <yorik@uncreated.net>        *
# *   Copyright (c) 2020 FreeCAD Developers                                 *
# *   This program is free software under the LGPL; see LICENCE.            *
# ***************************************************************************
"""Scale Draft objects about a centre."""

import FreeCAD as App

from draftmake import make_copy
from draftutils import gui_utils
from draftutils import params
from draftutils import utils


def scale_vector_from_center(vector, scale, center):
    """Scale a point away from `center` component-wise.

    A component whose factor is exactly 1 is returned untouched rather than
    pushed through `center + (v - center) * 1`, which is not exact in floating
    point: a scale of 1 must leave the document exactly as it was.
    """
    def one(v, s, c):
        return v if s == 1 else c + (v - c) * s

    return App.Vector(one(vector.x, scale.x, center.x),
                      one(vector.y, scale.y, center.y),
                      one(vector.z, scale.z, center.z))


def _is_identity(scale_factor):
    return scale_factor.x == 1 and scale_factor.y == 1 and scale_factor.z == 1


def scale(objects, scale_factor=App.Vector(1, 1, 1), center=App.Vector(0, 0, 0),
          copy=False):
    """scale(objects, [scale_factor], [center], [copy])

    Scale the points of a Draft Wire, and the placement of anything else, away
    from `center`.

    A non-uniform factor cannot be expressed as a placement, so only objects
    that carry their own points can be scaled non-uniformly; everything else
    has its position scaled and its size left alone.

    Groups are handled the way `move` and `rotate` handle them: a group has
    no geometry of its own, so its contents are scaled and the group is left
    alone (or, with `copy`, recreated around the copies).
    """
    if not isinstance(objects, list):
        objects = [objects]
    if not objects:
        return None

    objs = utils.filter_objects(utils.get_group_contents(objects), copy)
    if not objs:
        return None

    identity = _is_identity(scale_factor)
    newobjs = []
    newgroups = {}

    if copy:
        for obj in objs:
            if utils.is_group(obj) and obj.Name not in newgroups:
                newgroups[obj.Name] = obj.Document.addObject(
                    obj.TypeId, utils.get_real_name(obj.Name)
                )

    for obj in objs:
        if utils.is_group(obj):
            newobj = newgroups[obj.Name] if copy else obj
        else:
            newobj = make_copy.make_copy(obj) if copy else obj

            if identity:
                # Nothing to do, and nothing to round: the round trip through
                # the global frame below is not exact for a rotated placement.
                pass
            elif utils.get_type(newobj) == "Wire":
                glp = newobj.getGlobalPlacement()
                inv = glp.inverse()
                points = [
                    inv.multVec(
                        scale_vector_from_center(glp.multVec(p), scale_factor, center)
                    )
                    for p in newobj.Points
                ]
                newobj.Points = points
            elif hasattr(newobj, "Placement"):
                pla = App.Placement(newobj.Placement)
                pla.Base = scale_vector_from_center(pla.Base, scale_factor, center)
                newobj.Placement = pla

        newobjs.append(newobj)
        if copy:
            for parent in obj.InList:
                if utils.is_group(parent) and parent in objs:
                    newgroups[parent.Name].addObject(newobj)

    if not copy or params.get_param("selectBaseObjects"):
        gui_utils.select(objs)
    else:
        gui_utils.select(newobjs)

    return newobjs[0] if len(newobjs) == 1 else newobjs
