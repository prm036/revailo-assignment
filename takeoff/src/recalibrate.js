// Recalibration: what happens to a sheet's stored quantities when its scale
// changes.
//
// Geometry does NOT move. `verts_norm` is normalized to the sheet frame and
// is the source of truth; changing the scale changes only what those
// vertices are worth. Counts are untouched -- a count is not a dimension.

import { priceShape } from "./pricing.js";

/**
 * Reprice one sheet's shapes for a new scale, as a unit.
 *
 * Every dimensional shape is re-measured from its own `verts_norm` at the new
 * scale. There is deliberately no "rescale the cached numbers by new/old"
 * shortcut: an area goes with the SQUARE of the scale, a run's vertical legs
 * are not on the drawing and do not scale at all, a wall's height does not
 * scale, and multiplying already-rounded caches compounds rounding on every
 * recalibrate. Re-measuring a ring is a handful of multiplies per vertex.
 *
 * @param shapes        every shape on the sheet
 * @param dims          the sheet's logical image size
 * @param feetPerPx     the NEW scale
 * @param conditions    all conditions (for the defaults a shape inherits)
 * @param _prevFeetPerPx the scale being replaced -- accepted for callers that
 *                      pass it, and ignored: the answer cannot depend on it
 */
export function repriceSheet(shapes, dims, feetPerPx, conditions, _prevFeetPerPx = null) {
  const byId = new Map(shapes.map((s) => [s.id, s]));
  const conds = new Map((conditions || []).map((c) => [c.id, c]));

  return shapes.map((shape) => {
    if (shape.measure_role === "count") return shape;

    const computed = priceShape(shape, dims, feetPerPx, conds.get(shape.condition_id));
    const next = { ...shape, computed };

    // A deduct that was reconciled into a parent carries the parent's frozen
    // pre-cut snapshot, so deleting the deduct can put the parent back. That
    // snapshot holds quantities too, priced at the OLD scale: re-measure them
    // from the snapshot's own geometry, or un-cutting after a recalibrate
    // restores the parent at a scale the sheet no longer has.
    const prevSnap = shape.origin?.parent_prev;
    if (prevSnap && Array.isArray(prevSnap.verts_norm)) {
      const parent = byId.get(shape.cuts_shape_id);
      const snapShape = {
        ...(parent || { measure_role: "floor_area" }),
        verts_norm: prevSnap.verts_norm,
        verts_norm_voids: prevSnap.verts_norm_voids,
      };
      next.origin = {
        ...shape.origin,
        parent_prev: {
          ...prevSnap,
          computed: priceShape(snapShape, dims, feetPerPx, conds.get(snapShape.condition_id)),
        },
      };
    }
    return next;
  });
}

/**
 * The shapes on a sheet that a recalibration would change. Used to warn
 * before a destructive recalibrate and to decide whether the change is worth
 * a journal entry at all.
 */
export function shapesAffectedByRecalibration(shapes, sheetId) {
  return (shapes || []).filter(
    (s) => s.sheet_id === sheetId && s.measure_role !== "count",
  );
}
