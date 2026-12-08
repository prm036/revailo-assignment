// The agent-facing tool surface.
//
// This is the same engine the canvas drives, exposed as a small set of named
// operations with validated arguments and JSON-serializable results, so an
// assistant can do a takeoff without a browser. Two rules:
//
//   - every operation is total: it either does the whole thing or throws a
//     UserError naming what the caller has to change;
//   - what an operation reports is what the canvas would show. If the two can
//     disagree, the operation is wrong.

import { priceShape, describeShape, wallHeight } from "./pricing.js";
import { repriceSheet } from "./recalibrate.js";
import { rollUpConditions, rollUpBySheet, grandTotals } from "./rollup.js";
import {
  setWallHeight, clearWallHeight, changeConditionHeight, duplicateShape, reassignCondition,
} from "./editing.js";
import { buildTakeoffDocument, parseTakeoffDocument, healDocument } from "./document.js";
import { scaleFromLabel, scaleFromCalibration, scaleFromRatio, describeScale } from "./scale.js";
import { mintId, isRole } from "./model.js";
import { numOrNull } from "./num.js";
import { heightInputToFeet } from "./units.js";

/** The fewest vertices each role can be measured from honestly. */
const MIN_VERTS = { floor_area: 3, deduct: 3, surface_area: 2, linear: 2, count: 1 };

/**
 * A height the caller typed, in display units, as internal feet -- or a
 * UserError. Absent (`undefined`, `null`, blank) is NOT zero: `Number(null)`
 * is 0, and an omitted argument must never be stored as a height of nothing.
 */
function heightArgToFeet(height, units, what) {
  const v = numOrNull(height);
  if (v === null) throw new UserError(`Provide ${what} (a number, 0 allowed).`);
  if (v < 0) throw new UserError(`${what} must not be negative.`);
  return heightInputToFeet(v, units);
}

export class UserError extends Error {}

/** An in-memory project the tools operate on. */
export class Session {
  constructor(init = {}) {
    this.projectName = init.projectName || "";
    this.units = init.units === "metric" ? "metric" : "imperial";
    this.sheets = init.sheets || [];
    this.conditions = init.conditions || [];
    this.shapes = init.shapes || [];
  }

  sheet(sheetId) {
    const s = this.sheets.find((x) => x.sheet_id === sheetId);
    if (!s) throw new UserError(`No sheet "${sheetId}".`);
    return s;
  }

  condition(conditionId) {
    const c = this.conditions.find((x) => x.id === conditionId);
    if (!c) throw new UserError(`No condition "${conditionId}".`);
    return c;
  }

  shape(shapeId) {
    const s = this.shapes.find((x) => x.id === shapeId);
    if (!s) throw new UserError(`No measurement "${shapeId}".`);
    return s;
  }

  // -- scale ---------------------------------------------------------------

  /**
   * Set a sheet's scale. Exactly one of `label`, `calibrate` or `ratio`.
   * Existing dimensional quantities on that sheet are repriced.
   */
  set_sheet_scale({ sheet_id, label, calibrate, ratio }) {
    const sheet = this.sheet(sheet_id);
    const given = [label, calibrate, ratio].filter((v) => v !== undefined);
    if (given.length !== 1) {
      throw new UserError("Provide exactly one of: label, calibrate, ratio.");
    }
    const resolved =
      label !== undefined ? scaleFromLabel(label)
      : calibrate !== undefined ? scaleFromCalibration(calibrate)
      : scaleFromRatio(ratio);
    if (!resolved) throw new UserError("Could not read that as a drawing scale.");

    const prev = sheet.feet_per_px;
    if (prev === resolved.feet_per_px) {
      return { sheet_id, feet_per_px: prev, changed: false };
    }
    const onSheet = this.shapes.filter((s) => s.sheet_id === sheet_id);
    if (onSheet.some((s) => s.measure_role !== "count" && s.origin?.reviewed === true)) {
      throw new UserError(
        "This sheet carries human-reviewed measurements. Recalibrate it in the canvas.",
      );
    }
    const repriced = repriceSheet(onSheet, sheet.dims, resolved.feet_per_px, this.conditions, prev);
    const byId = new Map(repriced.map((s) => [s.id, s]));
    this.shapes = this.shapes.map((s) => byId.get(s.id) ?? s);

    sheet.feet_per_px = resolved.feet_per_px;
    sheet.scale_source = resolved.source;
    sheet.scale_confirmed = true;
    return {
      sheet_id,
      feet_per_px: resolved.feet_per_px,
      scale_source: resolved.source,
      standard_label: describeScale(resolved.feet_per_px),
      repriced: repriced.length,
      changed: true,
    };
  }

  // -- measurements --------------------------------------------------------

  commit_measurement({ sheet_id, condition_id, measure_role, verts_norm, label, height_ft }) {
    const sheet = this.sheet(sheet_id);
    const cond = this.condition(condition_id);
    if (!isRole(measure_role)) {
      throw new UserError(`Unknown measure_role "${measure_role}".`);
    }
    if (!Array.isArray(verts_norm) || verts_norm.length < MIN_VERTS[measure_role]) {
      throw new UserError(
        `A ${measure_role} needs at least ${MIN_VERTS[measure_role]} vertices in verts_norm.`,
      );
    }
    // verts_norm is 0..1 of the sheet frame. A vertex that is not a pair of
    // finite numbers prices to NaN (stored, then saved as null); one off the
    // sheet measures something that is not on the drawing.
    const onSheet = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
    if (!verts_norm.every((p) => Array.isArray(p) && p.length === 2 && onSheet(p[0]) && onSheet(p[1]))) {
      throw new UserError("Every vertex in verts_norm must be an [x, y] pair of numbers from 0 to 1.");
    }
    // `height_ft` is internal FEET. Absent (undefined or null) means the wall
    // follows its condition; any number >= 0 is its own height, 0 included.
    let heightFields = {};
    if (height_ft !== undefined && height_ft !== null) {
      if (measure_role !== "surface_area") {
        throw new UserError("Only a wall (surface_area) measurement carries a height.");
      }
      const h = numOrNull(height_ft);
      if (h === null || h < 0) {
        throw new UserError("height_ft must be a non-negative number of feet (0 allowed).");
      }
      heightFields = { height_ft: h, height_source: "override" };
    } else if (measure_role === "surface_area") {
      heightFields = { height_source: "condition" };
    }
    const shape = {
      id: mintId("shp"),
      sheet_id,
      condition_id,
      measure_role,
      verts_norm,
      ...(label ? { label } : {}),
      ...heightFields,
      origin: { method: "agent_v1", actor: "agent", reviewed: false },
    };
    shape.computed = priceShape(shape, sheet.dims, sheet.feet_per_px, cond);
    this.shapes.push(shape);
    return { id: shape.id, computed: shape.computed, ...this.#heightReport(shape) };
  }

  /**
   * For a wall: the height its area was priced at, in feet, and whether that
   * came from the condition or the wall. Empty for every other role.
   */
  #heightReport(shape) {
    if (shape.measure_role !== "surface_area") return {};
    const cond = this.conditions.find((c) => c.id === shape.condition_id);
    const { height_ft, source } = wallHeight(shape, cond);
    return { height_ft, height_source: source };
  }

  #wall(shape_id) {
    const shape = this.shape(shape_id);
    if (shape.measure_role !== "surface_area") {
      throw new UserError(`Measurement "${shape_id}" is not a wall; only a wall carries a height.`);
    }
    return shape;
  }

  /**
   * Set one wall's own height, in the project's display units. 0 is a
   * height: the wall's length still counts, its wall area is zero.
   */
  set_measurement_height({ shape_id, height }) {
    const shape = this.#wall(shape_id);
    const sheet = this.sheet(shape.sheet_id);
    const cond = this.condition(shape.condition_id);
    const feet = heightArgToFeet(height, this.units, "a wall height");
    const next = setWallHeight(shape, feet, sheet, cond);
    this.shapes = this.shapes.map((s) => (s.id === shape_id ? next : s));
    return { id: shape_id, computed: next.computed, ...this.#heightReport(next) };
  }

  /** Put a wall back on its condition's height. */
  clear_measurement_height({ shape_id }) {
    const shape = this.#wall(shape_id);
    const sheet = this.sheet(shape.sheet_id);
    const cond = this.condition(shape.condition_id);
    const next = clearWallHeight(shape, sheet, cond);
    this.shapes = this.shapes.map((s) => (s.id === shape_id ? next : s));
    return { id: shape_id, computed: next.computed, ...this.#heightReport(next) };
  }

  /**
   * Move a measurement to another condition. Its own stated values (a wall's
   * own height) travel; what it inherits comes from the new condition.
   */
  reassign_measurement({ shape_id, condition_id }) {
    const shape = this.shape(shape_id);
    const sheet = this.sheet(shape.sheet_id);
    this.condition(condition_id);
    const next = reassignCondition(shape, condition_id, sheet, this.conditions);
    this.shapes = this.shapes.map((s) => (s.id === shape_id ? next : s));
    return { id: shape_id, condition_id, computed: next.computed, ...this.#heightReport(next) };
  }

  set_condition_height({ condition_id, height }) {
    this.condition(condition_id);
    const feet = heightArgToFeet(height, this.units, "a condition height");
    const res = changeConditionHeight(this.conditions, this.shapes, condition_id, feet, this.sheets);
    this.conditions = res.conditions;
    this.shapes = res.shapes;
    return { condition_id, height_ft: feet };
  }

  duplicate_measurement({ shape_id }) {
    const shape = this.shape(shape_id);
    const sheet = this.sheet(shape.sheet_id);
    const made = duplicateShape(shape, sheet, this.conditions);
    this.shapes.push(...made);
    return { ids: made.map((s) => s.id) };
  }

  /** Everything the canvas would show about the measurements on a sheet. */
  list_measurements({ sheet_id } = {}) {
    const condById = new Map(this.conditions.map((c) => [c.id, c]));
    return this.shapes
      .filter((s) => (sheet_id ? s.sheet_id === sheet_id : true))
      .map((s) => {
        const cond = condById.get(s.condition_id);
        return {
          id: s.id,
          sheet_id: s.sheet_id,
          finish_tag: cond?.finish_tag,
          measure_role: s.measure_role,
          label: s.label,
          computed: s.computed,
          // the height the area was priced at and whose it is -- not the
          // condition's height when the wall states its own
          ...this.#heightReport(s),
          describe: describeShape(s, cond),
        };
      });
  }

  // -- reporting -----------------------------------------------------------

  report() {
    const rows = rollUpConditions(this.conditions, this.shapes);
    return {
      project_name: this.projectName,
      units: this.units,
      conditions: rows,
      by_sheet: rollUpBySheet(this.conditions, this.shapes),
      totals: grandTotals(rows),
    };
  }

  // -- persistence ---------------------------------------------------------

  save() {
    return buildTakeoffDocument({
      projectName: this.projectName,
      units: this.units === "metric" ? "metric" : undefined,
      sheets: this.sheets,
      conditions: this.conditions,
      shapes: this.shapes,
    });
  }

  static load(raw) {
    const { doc, notes } = parseTakeoffDocument(raw);
    const { shapes, healed } = healDocument(doc);
    const session = new Session({
      projectName: doc.project_name,
      units: doc.units,
      sheets: doc.sheets,
      conditions: doc.conditions,
      shapes,
    });
    return { session, notes, healed };
  }
}
