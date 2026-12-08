// The ONE role-aware measurement pricer. Anything that needs the numbers a
// shape contributes -- the canvas readout, the report roll-up, the load-time
// heal, the agent API -- comes through here, so no two surfaces can disagree
// about what a shape measures.
//
// `dims` is the sheet's logical image size (the frame `verts_norm` normalizes
// against). `feetPerPx` is that sheet's scale at the SAME baseline. `cond` is
// the shape's condition record, which carries the defaults a shape may not
// state for itself.

import { ringMetrics, runLength, ringWithVoidsMetrics, toPixels } from "./geometry.js";
import { numOrNull } from "./num.js";

/**
 * The vertical legs a linear run carries: rise and drop, in feet.
 *
 * The condition's `rise_ft` / `drop_ft` are the DEFAULTS for its runs and
 * re-flow them live. A run that carries its own value overrides that field
 * outright, even to 0 -- a run with no drop is a stated fact, not a missing
 * one. Each field resolves on its own, so a run can keep the condition's rise
 * and override only its drop. Negative or non-numeric values read as 0.
 */
export function linearVerticalFt(shape, cond) {
  // a DERIVED run (a base minted from a room's perimeter, a transition where
  // two finishes meet) is a floor-level line by construction -- it never
  // takes a leg, whatever its condition's defaults say
  if (shape?.origin?.derived) return { rise: 0, drop: 0 };
  const pick = (own, dflt) => {
    const mine = numOrNull(own);
    const v = mine !== null ? mine : numOrNull(dflt);
    return v !== null && v > 0 ? v : 0;
  };
  return {
    rise: pick(shape?.rise_ft, cond?.rise_ft),
    drop: pick(shape?.drop_ft, cond?.drop_ft),
  };
}

/**
 * The height a wall (surface_area) measurement is quantified at, and where
 * that height came from. THE one resolver: pricing, the readout, the
 * breakdown, the CSV wall schedule and the agent API all ask this, so no
 * report can quote one height beside an area priced at another.
 *
 *   height_source "override"   the wall's own `height_ft`, zero included --
 *                              a stated 0 is a wall measured for its length
 *                              and not finished vertically, never "use the
 *                              condition's"
 *   height_source "condition"  the condition's `height_ft`, live; any
 *                              `height_ft` on the shape is ignored
 *   no height_source           an in-memory record built in code: a stated
 *                              numeric `height_ft` (0 included) is its own
 *                              height, an absent one follows the condition.
 *                              (A record LOADED from a file never reaches
 *                              here without a source -- `document.js`
 *                              migrates older records explicitly.)
 *
 * An override whose `height_ft` is not a usable number (absent, negative,
 * non-numeric) cannot be honoured, and reports itself as following the
 * condition rather than inventing a height. A condition with NO height (absent
 * or unusable) gives `height_ft: null`, not 0: a condition height of 0 is a
 * stated height, a missing one is not, and quoting "0.00 ft" for it would
 * substitute a zero for a gap. Such a wall measures its length but has no
 * wall area until a height exists.
 *
 * @returns {{ height_ft: number | null, source: "condition" | "override" }}
 */
export function wallHeight(shape, cond) {
  const own = numOrNull(shape?.height_ft);
  const src = shape?.height_source;
  const usable = own !== null && own >= 0;
  if (usable && (src === "override" || src === undefined || src === null)) {
    return { height_ft: own, source: "override" };
  }
  const ch = numOrNull(cond?.height_ft);
  return { height_ft: ch !== null && ch >= 0 ? ch : null, source: "condition" };
}

/** The height, in feet, a wall is quantified at (null: none). See `wallHeight`. */
export function wallHeightFt(shape, cond) {
  return wallHeight(shape, cond).height_ft;
}

/**
 * Price one shape against one sheet's scale.
 *
 * @returns {{ area_sf?: number, perimeter_lf?: number, count?: number,
 *             plan_lf?: number, vertical_lf?: number }}
 */
export function priceShape(shape, dims, feetPerPx, cond) {
  if (shape.measure_role === "count") return { count: 1 };

  // A sheet with no scale cannot measure anything. Pricing it at 0 ft/px
  // would write a MEASURED zero into the cache -- and a cached zero is never
  // healed, so the shape would read 0 forever even after the sheet is scaled.
  // Unmeasured is an empty cache: the summers read it as nothing, `needsMetrics`
  // sees it, and the heal / recalibrate prices it once a scale exists.
  const u = numOrNull(feetPerPx);
  if (u === null || u <= 0) return {};
  const pts = toPixels(shape.verts_norm, dims);

  if (shape.measure_role === "surface_area") {
    const h = wallHeightFt(shape, cond);
    const LF = runLength(pts) * u;
    // no height anywhere: the length is measured (the base still runs along
    // it), the area is not -- an absent area, never a measured 0
    if (h === null) return { perimeter_lf: +LF.toFixed(2) };
    return { area_sf: +(LF * h).toFixed(2), perimeter_lf: +LF.toFixed(2) };
  }

  if (shape.measure_role === "linear") {
    // A run's length is what the material actually travels: the plan (2D)
    // trace PLUS its vertical legs (a home run drops 8 ft to the panel, rises
    // 2 ft to a box). `perimeter_lf` stays the TOTAL so every summer, report
    // and export keeps reading one number; `plan_lf` and `vertical_lf` ride
    // beside it only when a vertical exists, so a flat run's record is
    // byte-for-byte what it always was.
    const plan = runLength(pts) * u;
    const { rise, drop } = linearVerticalFt(shape, cond);
    const vert = rise + drop;
    const LF = plan + vert;
    const tIn = Number(cond?.thickness_in) || 0;
    return {
      perimeter_lf: +LF.toFixed(2),
      area_sf: tIn > 0 ? +((LF * tIn) / 12).toFixed(2) : 0,
      ...(vert > 0 ? { plan_lf: +plan.toFixed(2), vertical_lf: +vert.toFixed(2) } : {}),
    };
  }

  // floor_area / deduct. A shape carrying `verts_norm_voids` (a reconciled
  // Cut Out) nets its void(s) out of area and adds their boundary into
  // perimeter, so a later rescale or drag still prices the ACTUAL clipped
  // geometry rather than silently reverting to the un-voided outer ring.
  const voidsPx = (shape.verts_norm_voids || []).map((ring) => toPixels(ring, dims));
  const met = voidsPx.length ? ringWithVoidsMetrics(pts, voidsPx) : ringMetrics(pts);
  return {
    area_sf: +(met.area * u * u).toFixed(2),
    perimeter_lf: +(met.perim * u).toFixed(2),
  };
}

/**
 * True when the shape is missing the number its role feeds the summers, and
 * carries enough vertices to price honestly (a malformed ring stays unpriced
 * rather than guessed).
 */
export function needsMetrics(shape) {
  const c = shape.computed || {};
  const n = shape.verts_norm?.length || 0;
  switch (shape.measure_role) {
    case "count":
      return c.count == null;
    case "floor_area":
    case "deduct":
      return c.area_sf == null && n >= 3;
    case "surface_area":
      // `== null`, like every other role: a wall at a stated height of 0 has a
      // measured area of 0, and that is a value, not a gap. A measured length
      // with no area is a wall with no height to price at -- re-pricing it
      // would not find one, so it is not a gap the heal can fill.
      return c.area_sf == null && c.perimeter_lf == null && n >= 2;
    case "linear":
      return c.perimeter_lf == null && n >= 2;
    default:
      return false;
  }
}

/**
 * A one-line human description of what a shape measures -- the canvas readout
 * and the agent API's `describe` both render from this, so the two can never
 * quote different numbers.
 */
export function describeShape(shape, cond, fmt = {}) {
  const tag = cond?.finish_tag || "(untagged)";
  const c = shape.computed || {};
  // an unmeasured shape (no scale yet) says so rather than quoting 0.00
  const key = shape.measure_role === "count" ? null
    : shape.measure_role === "linear" ? c.perimeter_lf
    : shape.measure_role === "surface_area" ? (c.area_sf ?? c.perimeter_lf)
    : c.area_sf;
  if (shape.measure_role !== "count" && key == null) {
    return `${tag} - not measured (sheet has no scale)`;
  }
  const n2 = fmt.n2 || ((v) => (Number(v) || 0).toFixed(2));
  const area = n2(c.area_sf || 0);
  const lf = n2(c.perimeter_lf || 0);
  switch (shape.measure_role) {
    case "count":
      return `${tag} - ${c.count || 1} EA`;
    case "deduct":
      return `${tag} - -${area} SF deduct`;
    case "surface_area": {
      // the height the area was priced at, and whose it is
      const { height_ft: h, source } = wallHeight(shape, cond);
      if (h === null) {
        // no height to quote; say so rather than "x 0.00 ft"
        const sf = c.area_sf == null ? "wall area not measured" : `${area} SF wall`;
        return `${tag} - ${sf} (${lf} LF, no height: condition has none)`;
      }
      const whose = source === "override" ? "wall's own height" : "condition height";
      return `${tag} - ${area} SF wall (${lf} LF x ${n2(h)} ft, ${whose})`;
    }
    case "linear":
      return `${tag} - ${lf} LF${Number(c.area_sf) > 0 ? ` - ${area} SF border` : ""}`;
    default:
      return `${tag} - ${area} SF`;
  }
}
