// The editing operations an estimator performs on measurements after they
// exist: copy, duplicate, paste, change a wall's height, change a
// condition's default, convert a measurement from one role to another, and
// undo a cut-out.
//
// Every operation here returns NEW records; nothing mutates in place. The
// caller owns the shape list.

import { priceShape, wallHeight } from "./pricing.js";
import { mintId } from "./model.js";
import { numOrNull } from "./num.js";

/**
 * A wall's height state, as the fields that travel with it. A wall that
 * states its own height carries `height_source: "override"` and its
 * `height_ft` -- zero included, which a truthiness check would drop. A wall
 * that follows its condition carries only the source: the condition it lands
 * on supplies the height. Not measured off the drawing, so it never rescales.
 */
function wallHeightFields(shape) {
  if (shape?.measure_role !== "surface_area") return {};
  const { height_ft, source } = wallHeight(shape, null);
  return source === "override"
    ? { height_source: "override", height_ft }
    : { height_source: "condition" };
}

/**
 * Lift a shape onto the clipboard. The clipboard entry is deliberately not a
 * whole shape: ids, provenance and cut-out links do not travel with a copy.
 */
export function copyShape(shape) {
  if (!shape) return null;
  return {
    condition_id: shape.condition_id,
    measure_role: shape.measure_role,
    verts_norm: shape.verts_norm.map((v) => [...v]),
    verts_norm_voids: (shape.verts_norm_voids || []).map((r) => r.map((v) => [...v])),
    label: shape.label,
    from_sheet: shape.sheet_id,
    ...wallHeightFields(shape),
    ...(shape.rise_ft != null ? { rise_ft: shape.rise_ft } : {}),
    ...(shape.drop_ft != null ? { drop_ft: shape.drop_ft } : {}),
  };
}

/**
 * Drop clipboard entries onto a sheet.
 *
 * Pasting onto the SAME sheet nudges the copy so it is visible; pasting onto
 * another sheet keeps the same relative position.
 */
export function pasteShapes(clipboard, target, conditions, offset = 0.03) {
  const conds = new Map((conditions || []).map((c) => [c.id, c]));
  return (clipboard || []).map((entry) => {
    const sameSheet = entry.from_sheet === target.sheet_id;
    // The nudge is ONE rigid translation of the whole shape, voids included.
    // Clamping each vertex to the sheet edge on its own would squash a shape
    // that sits near the edge and the copy would quietly measure less than
    // the original. Per axis: nudge forward if the shape still fits, else
    // backward, else not at all.
    const [dx, dy] = sameSheet ? rigidNudge(entry.verts_norm, offset) : [0, 0];
    const move = ([x, y]) => [x + dx, y + dy];
    const verts = entry.verts_norm.map(move);
    const voids = (entry.verts_norm_voids || []).map((ring) => ring.map(move));
    const shape = {
      id: mintId("shp"),
      sheet_id: target.sheet_id,
      condition_id: entry.condition_id,
      measure_role: entry.measure_role,
      verts_norm: verts,
      ...(voids.length ? { verts_norm_voids: voids } : {}),
      ...(entry.label ? { label: entry.label } : {}),
      // the wall's own height travels as stated (0 included); only the
      // LENGTH is re-measured, against the target sheet's scale, below
      ...(entry.height_source !== undefined ? { height_source: entry.height_source } : {}),
      ...(entry.height_ft !== undefined && entry.height_ft !== null ? { height_ft: entry.height_ft } : {}),
      ...(entry.rise_ft != null ? { rise_ft: entry.rise_ft } : {}),
      ...(entry.drop_ft != null ? { drop_ft: entry.drop_ft } : {}),
      origin: { method: "manual", copied: true },
    };
    return {
      ...shape,
      computed: priceShape(shape, target.dims, target.feet_per_px, conds.get(shape.condition_id)),
    };
  });
}

/** The per-axis offset that keeps every vertex of `verts` inside 0..1. */
function rigidNudge(verts, offset) {
  const axis = (i) => {
    let lo = Infinity, hi = -Infinity;
    for (const v of verts) { lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]); }
    if (hi + offset <= 1) return offset;
    if (lo - offset >= 0) return -offset;
    return 0;
  };
  return verts.length ? [axis(0), axis(1)] : [0, 0];
}

/** Copy a shape and immediately paste it back onto its own sheet. */
export function duplicateShape(shape, sheet, conditions, offset = 0.03) {
  const entry = copyShape(shape);
  if (!entry) return [];
  return pasteShapes([entry], sheet, conditions, offset);
}

/**
 * Give one wall its own height.
 *
 * @param heightFt the height in internal FEET
 */
export function setWallHeight(shape, heightFt, sheet, cond) {
  if (shape.measure_role !== "surface_area") {
    throw new Error("Only a wall measurement carries a height.");
  }
  // numOrNull, not Number: Number(null) and Number("") are 0, and "no
  // height given" must never become "a height of zero"
  const h = numOrNull(heightFt);
  if (h === null || h < 0) {
    throw new Error("A wall height must be a finite, non-negative number of feet.");
  }
  const next = { ...shape, height_ft: h, height_source: "override" };
  return { ...next, computed: priceShape(next, sheet.dims, sheet.feet_per_px, cond) };
}

/**
 * Put a wall back on its condition's height. The wall's own `height_ft` is
 * REMOVED, not zeroed: "no height of its own" and "a height of 0" are
 * different states, and a leftover 0 is exactly what a later reader (or an
 * older build opening the file) would mistake for a stated zero.
 */
export function clearWallHeight(shape, sheet, cond) {
  if (shape.measure_role !== "surface_area") return shape;
  const { height_ft: _dropped, ...rest } = shape;
  const next = { ...rest, height_source: "condition" };
  return { ...next, computed: priceShape(next, sheet.dims, sheet.feet_per_px, cond) };
}

/**
 * Change a condition's default wall height and re-flow the walls that follow
 * it. Sheets are keyed by id so each wall reprices against its own scale.
 */
export function changeConditionHeight(conditions, shapes, conditionId, heightFt, sheets) {
  const h = numOrNull(heightFt);
  if (h === null || h < 0) {
    throw new Error("A condition height must be a finite, non-negative number of feet.");
  }
  const nextConditions = conditions.map((c) =>
    c.id === conditionId ? { ...c, height_ft: h } : c,
  );
  const condById = new Map(nextConditions.map((c) => [c.id, c]));
  const sheetById = new Map((sheets || []).map((s) => [s.sheet_id, s]));

  const nextShapes = shapes.map((s) => {
    if (s.condition_id !== conditionId) return s;
    if (s.measure_role !== "surface_area") return s;
    // a wall that states its own height is not reached by its condition's
    if (wallHeight(s, null).source === "override") return s;
    const sheet = sheetById.get(s.sheet_id);
    if (!sheet || !sheet.feet_per_px) return s;
    return {
      ...s,
      computed: priceShape(s, sheet.dims, sheet.feet_per_px, condById.get(s.condition_id)),
    };
  });

  return { conditions: nextConditions, shapes: nextShapes };
}

/**
 * Move a measurement to a different condition. The measurement keeps its
 * geometry and its own stated values (a wall's own height, a run's own legs);
 * what it inherits changes -- a wall that follows its condition now follows
 * the new one.
 */
export function reassignCondition(shape, conditionId, sheet, conditions) {
  const conds = new Map((conditions || []).map((c) => [c.id, c]));
  if (!conds.has(conditionId)) {
    // pricing against a missing condition would quietly zero a wall's area
    throw new Error(`No condition "${conditionId}" to move the measurement to.`);
  }
  const next = { ...shape, condition_id: conditionId };
  return {
    ...next,
    computed: priceShape(next, sheet.dims, sheet.feet_per_px, conds.get(conditionId)),
  };
}

/**
 * Delete a deduct that was reconciled into a parent, and put the parent back
 * the way it was before the cut. The parent's pre-cut state was frozen onto
 * the deduct at cut time precisely so this can work after the undo journal
 * is gone.
 *
 * @returns {{ shapes: any[], restored: string | null }}
 */
export function deleteCutout(shapes, deductId) {
  const deduct = shapes.find((s) => s.id === deductId);
  if (!deduct) return { shapes, restored: null };
  const snap = deduct.origin?.parent_prev;
  const parentId = deduct.cuts_shape_id;
  const out = shapes.filter((s) => s.id !== deductId);
  if (!snap || !parentId || !out.some((s) => s.id === parentId)) {
    return { shapes: out, restored: null };
  }
  return {
    shapes: out.map((s) =>
      s.id === parentId
        ? {
            ...s,
            verts_norm: snap.verts_norm,
            verts_norm_voids: snap.verts_norm_voids,
            computed: snap.computed,
          }
        : s,
    ),
    restored: parentId,
  };
}
