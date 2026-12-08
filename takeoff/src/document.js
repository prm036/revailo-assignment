// Persistence: the saved takeoff document.
//
// A saved file is the project. It is read back by this engine, by the agent
// API, and by other people's tooling, so the key set is a contract: additive,
// omit-when-empty, and stable. `TAKEOFF_SCHEMA` is its first key.
//
// Two rules that have cost us before:
//   1. Round-tripping must not change a number. Save then load then roll up
//      has to produce exactly what rolling up produced before the save.
//   2. A file written by an older build must load without its quantities
//      moving. Fields gained since are absent, not wrong. (Walls: see
//      `migrateWallHeight` for what an older record's height meant.)

import { TAKEOFF_SCHEMA } from "./constants.js";
import { priceShape, needsMetrics, wallHeight } from "./pricing.js";
import { numOrNull } from "./num.js";
import { isHeightSource } from "./model.js";
import { repairConditionMultipliers, describeMultiplierRepair } from "./multiplier.js";
import { validateShape, validateCondition } from "./model.js";

/** The condition keys a saved document carries. */
const CONDITION_KEYS = [
  "id", "finish_tag", "color", "fill", "hatch", "multiplier", "waste_pct",
  "height_ft", "rise_ft", "drop_ft", "thickness_in", "materials", "created_at",
];

/** The shape keys a saved document carries. */
const SHAPE_KEYS = [
  "id", "sheet_id", "condition_id", "measure_role", "verts_norm",
  "verts_norm_voids", "computed", "label", "height_ft", "height_source",
  "rise_ft", "drop_ft", "cuts_shape_id", "origin",
];

/**
 * A wall as it is WRITTEN: `height_source` always stated, `height_ft` only
 * when the wall states its own height (0 included). A wall that follows its
 * condition carries no `height_ft` at all, so nothing downstream -- this
 * engine, an older build, someone else's tooling -- can read a leftover
 * number as a stated height. Every wall a current build writes therefore has
 * a source, which is what lets a load tell an older build's record apart.
 */
function shapeForSave(s) {
  if (s.measure_role !== "surface_area") return pick(s, SHAPE_KEYS);
  const { height_ft, source } = wallHeight(s, null);
  const { height_ft: _old, ...rest } = s;
  return pick(
    { ...rest, height_source: source, ...(source === "override" ? { height_ft } : {}) },
    SHAPE_KEYS,
  );
}

/** Can the carried area be read as `lf x h`, allowing for the 2dp caches? */
function carriedFits(computed, h) {
  const lf = numOrNull(computed?.perimeter_lf);
  const a = numOrNull(computed?.area_sf);
  if (lf === null || a === null || lf <= 0) return null; // can't tell
  return Math.abs(lf * h - a) <= 0.005 * h + 0.011;
}

/**
 * Give a LOADED wall an explicit height state, without moving its numbers.
 *
 * A record with a valid `height_source` is from a current build and is taken
 * at its word (a "condition" wall drops any stray `height_ft`).
 *
 * A record WITHOUT one was written by an older build. Those builds priced a
 * wall at `Number(shape.height_ft) || condition height`: a positive own
 * height won, and a 0 / absent / unusable one fell back to the condition. So
 * that is what the record meant, and that is how it migrates -- which keeps
 * the quantity it carries consistent with the height it will now report.
 * The carried `computed` is evidence too: if it plainly fits the OTHER
 * reading (an own 0 whose carried area is 0 at a non-zero condition height,
 * or an own height the area was not priced at but the condition's was), the
 * carried numbers win, because a load must not move a number. Anything the
 * evidence cannot settle is reported in `notes`. `computed` is never touched.
 */
function migrateWallHeight(s, cond, notes) {
  if (s.measure_role !== "surface_area") return s;
  const where = `Wall ${s.id}${s.label ? ` (${s.label})` : ""}`;
  const own = numOrNull(s.height_ft);
  // what the older build priced a following wall at: a condition with no
  // height gave 0 there (`|| 0`), and the evidence checks compare against that
  const condH = wallHeight({ height_source: "condition" }, cond).height_ft ?? 0;
  const asCondition = () => {
    const { height_ft: _x, ...rest } = s;
    return { ...rest, height_source: "condition" };
  };
  const asOverride = (h) => ({ ...s, height_ft: h, height_source: "override" });

  if (s.height_source !== undefined && s.height_source !== null) {
    if (!isHeightSource(s.height_source)) {
      notes.push(`${where}: unknown height source ${JSON.stringify(s.height_source)} - read as an older record.`);
      const { height_source: _bad, ...rest } = s;
      return migrateWallHeight(rest, cond, notes);
    }
    if (s.height_source === "condition") return asCondition();
    if (own !== null && own >= 0) return asOverride(own);
    notes.push(`${where}: its own height ${JSON.stringify(s.height_ft)} is not a usable number - it now follows its condition (${condH} ft). Check its area.`);
    return asCondition();
  }

  // -- an older build's record ----------------------------------------------
  if (own === null && (s.height_ft === undefined || s.height_ft === null || s.height_ft === "")) {
    return asCondition(); // the pre-feature shape: it always followed the condition
  }
  if (own !== null && own > 0) {
    if (carriedFits(s.computed, own) === false && carriedFits(s.computed, condH) === true) {
      notes.push(`${where}: carried ${own} ft but its area was priced at the condition's ${condH} ft - it follows the condition.`);
      return asCondition();
    }
    if (carriedFits(s.computed, own) === false) {
      notes.push(`${where}: its stored area does not match ${own} ft or the condition's ${condH} ft - kept as saved; re-measure to check.`);
    }
    return asOverride(own);
  }
  if (own === 0) {
    if (condH > 0 && carriedFits(s.computed, 0) === true) {
      return asOverride(0); // its carried area is 0: it was priced as an unfinished wall
    }
    if (condH === 0) return asCondition(); // both readings price at 0
    notes.push(`${where}: saved with a height of 0, which the build that wrote it priced at the condition's height (${condH} ft). It still follows the condition; set its height to 0 if it is not finished vertically.`);
    return asCondition();
  }
  notes.push(`${where}: its own height ${JSON.stringify(s.height_ft)} is not a usable number - it follows its condition (${condH} ft).`);
  return asCondition();
}

const pick = (obj, keys) => {
  // a null / non-object entry passes through so the validators can report it
  if (!obj || typeof obj !== "object") return obj;
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
};

/** Serialize the in-memory project into the saved document shape. */
export function buildTakeoffDocument({
  projectName = "",
  units,
  sheets = [],
  conditions = [],
  shapes = [],
} = {}) {
  return {
    schema: TAKEOFF_SCHEMA,
    project_name: projectName,
    ...(units === "metric" ? { units: "metric" } : {}),
    sheets: sheets.map((s) => ({
      sheet_id: s.sheet_id,
      dims: { w: s.dims.w, h: s.dims.h },
      feet_per_px: s.feet_per_px ?? null,
      ...(s.scale_source ? { scale_source: s.scale_source } : {}),
      ...(s.scale_confirmed === false ? { scale_confirmed: false } : {}),
    })),
    conditions: conditions.map((c) => pick(c, CONDITION_KEYS)),
    shapes: shapes.map(shapeForSave),
  };
}

/**
 * Read a saved document back.
 *
 * @returns {{ doc: object, notes: string[] }} `notes` carries anything the
 *   operator has to be told about -- a repaired value, a dropped record.
 */
export function parseTakeoffDocument(raw) {
  const notes = [];
  if (!raw || typeof raw !== "object") {
    return { doc: emptyDocument(), notes: ["File is not a takeoff document."] };
  }
  if (raw.schema !== TAKEOFF_SCHEMA) {
    notes.push(`Unexpected schema "${raw.schema}" - loading anyway.`);
  }

  const sheets = (raw.sheets || []).map((s) => ({
    sheet_id: s.sheet_id,
    dims: { w: Number(s.dims?.w) || 0, h: Number(s.dims?.h) || 0 },
    feet_per_px: s.feet_per_px ?? null,
    scale_source: s.scale_source,
    scale_confirmed: s.scale_confirmed !== false,
  }));

  const { conditions, repaired } = repairConditionMultipliers(
    (raw.conditions || []).map((c) => pick(c, CONDITION_KEYS)),
  );
  if (repaired.length) {
    // name WHICH condition and what it now bills at -- a bare count leaves
    // the operator nothing to check
    notes.push(describeMultiplierRepair(repaired));
  }
  for (const c of conditions) {
    const errs = validateCondition(c);
    if (errs.length) notes.push(`Condition ${c?.id}: ${errs.join("; ")}`);
  }

  const condById = new Map(conditions.map((c) => [c?.id, c]));
  const shapes = [];
  for (const s of raw.shapes || []) {
    let kept = pick(s, SHAPE_KEYS);
    // a wall's height state is settled BEFORE validation, so an unreadable
    // height source costs the wall its own height (with a note), not the
    // whole measurement and its quantity
    if (kept && kept.measure_role === "surface_area") {
      kept = migrateWallHeight(kept, condById.get(kept.condition_id), notes);
    }
    const errs = validateShape(kept);
    if (errs.length) {
      notes.push(`Dropped a measurement: ${errs.join("; ")}`);
      continue;
    }
    if (!condById.has(kept.condition_id)) {
      // kept (its geometry and numbers are the operator's), but it belongs to
      // no condition, so it lands in no roll-up row: its quantity would vanish
      // from every total without a word
      notes.push(`Measurement ${kept.id}${kept.label ? ` (${kept.label})` : ""} belongs to condition "${kept.condition_id}", which is not in the file - it is not counted in any total. Reassign it.`);
    }
    shapes.push(kept);
  }

  return {
    doc: {
      schema: TAKEOFF_SCHEMA,
      project_name: raw.project_name || "",
      units: raw.units === "metric" ? "metric" : undefined,
      sheets,
      conditions,
      shapes,
    },
    notes,
  };
}

export function emptyDocument() {
  return {
    schema: TAKEOFF_SCHEMA,
    project_name: "",
    units: undefined,
    sheets: [],
    conditions: [],
    shapes: [],
  };
}

/**
 * Load-time heal. A shape that ARRIVES without `computed` -- an import that
 * carried geometry only -- draws fine but reads as 0 in every summer and
 * silently zeroes its condition's totals. Price those, and only those.
 *
 * @returns {{ shapes: any[], healed: number }}
 */
export function healDocument(doc) {
  const sheetById = new Map((doc.sheets || []).map((s) => [s.sheet_id, s]));
  const condById = new Map((doc.conditions || []).map((c) => [c.id, c]));
  let healed = 0;
  const shapes = (doc.shapes || []).map((s) => {
    if (!needsMetrics(s)) return s;
    const sheet = sheetById.get(s.sheet_id);
    if (!sheet || !sheet.feet_per_px) return s;
    healed += 1;
    return {
      ...s,
      computed: priceShape(s, sheet.dims, sheet.feet_per_px, condById.get(s.condition_id)),
    };
  });
  return { shapes, healed };
}

/** Serialize to the JSON text that actually lands on disk. */
export const toJson = (doc) => JSON.stringify(doc, null, 2);

/** Parse JSON text from disk and run it through `parseTakeoffDocument`. */
export function fromJson(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { doc: emptyDocument(), notes: [`Could not parse the file: ${e.message}`] };
  }
  return parseTakeoffDocument(raw);
}
