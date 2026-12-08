// Role-aware roll-up: shapes in, order quantities out.
//
//   floor_area    -> adds to floor SF
//   deduct        -> subtracts from floor SF
//   surface_area  -> adds to wall SF
//   linear        -> adds to LF, and (when the condition has a thickness)
//                    border SF
//   count         -> adds to EA
//   multiplier    -> x N identical units, applied to every quantity
//   waste_pct     -> an allowance added on top of SF and LF, never EA
//
// `shape.computed` already holds the per-shape numbers, priced at draw time
// against that sheet's scale, so rolling up is pure arithmetic -- there is no
// scale in this module.
//
// Naming debt, kept deliberately: the `_net` suffix means the WASTE-ADJUSTED
// order quantity. Estimating parlance would call the un-adjusted measured
// figure "net". The names stay because the CSV headers and the versioned JSON
// export keys must remain stable.

import { round2 } from "./num.js";
import { wallHeight } from "./pricing.js";

/** Add one shape's contribution into an accumulator, by role. */
export function accumulateRole(acc, shape) {
  const c = shape.computed || {};
  switch (shape.measure_role) {
    case "floor_area":
      acc.floor += Number(c.area_sf) || 0;
      break;
    case "deduct":
      // A deduct that was reconciled INTO its parent's geometry is already
      // netted out of the parent's area; subtracting it again double-counts.
      if (!shape.cuts_shape_id) acc.floor -= Number(c.area_sf) || 0;
      break;
    case "surface_area":
      acc.wall += Number(c.area_sf) || 0;
      break;
    case "linear":
      acc.lf += Number(c.perimeter_lf) || 0;
      acc.border += Number(c.area_sf) || 0;
      break;
    case "count":
      acc.ea += Number(c.count) || 0;
      break;
    default:
      break;
  }
  return acc;
}

/** One roll-up row per condition. */
export function rollUpConditions(conditions, shapes) {
  return (conditions || []).map((c) => {
    const mult = c.multiplier || 1;
    const waste = Math.max(0, Number(c.waste_pct) || 0);
    const w = 1 + waste / 100;
    const cs = (shapes || []).filter((s) => s.condition_id === c.id);

    const acc = { floor: 0, wall: 0, border: 0, lf: 0, ea: 0 };
    for (const s of cs) accumulateRole(acc, s);

    let { floor, wall, border, lf, ea } = acc;
    // A floor cannot be less than nothing. Deducts that exceed the floor they
    // come out of (a deduct traced on the wrong condition or sheet, a floor
    // never traced) would otherwise hand back NEGATIVE square feet -- and pull
    // the condition's wall and border area down with them through `total`.
    // Same rule as a ring's voids (geometry.js): floor at 0, and say so,
    // because the deduct that had nothing to come out of is a data error the
    // estimator has to see rather than a number to bury.
    const warnings = [];
    if (floor < -0.005) {
      warnings.push(
        `Deducts exceed floor area by ${round2(-floor * mult)} SF - floor counted as 0 SF. Check the deducts on ${c.finish_tag || c.id}.`,
      );
    }
    if (floor < 0) floor = 0;
    // A wall whose length is measured but whose area is not (it follows a
    // condition with no height) adds nothing to wall_sf -- not as a zero, but
    // because there is no area yet. Say how many, or the total looks complete.
    const noArea = cs.filter((s) => s.measure_role === "surface_area" &&
      s.computed?.perimeter_lf != null && s.computed?.area_sf == null).length;
    if (noArea) {
      warnings.push(
        `${noArea} wall measurement(s) have no height (neither their own nor the condition's) - their area is not in wall SF.`,
      );
    }
    floor *= mult;
    wall *= mult;
    border *= mult;
    lf *= mult;
    ea *= mult;
    const total = floor + wall + border;

    // Supporting materials: quantity = basis / coverage, rounded up to whole
    // purchase units (you buy whole buckets and bags).
    const materials = (c.materials || [])
      .filter((m) => m && m.name)
      .map((m) => {
        const per = Math.max(0, Number(m.per) || 0);
        const basisVal =
          m.basis === "linear" ? lf : m.basis === "count" ? ea : total;
        let qty = per > 0 ? basisVal / per : 0;
        // `+ 0`: ceil of a hair below zero is -0, which renders as "-0"
        qty = (m.round === false ? round2(qty) : Math.ceil(qty - 1e-9)) + 0;
        return {
          name: m.name,
          unit: m.unit || "",
          per,
          basis: m.basis || "area",
          round: m.round !== false,
          note: m.note || "",
          basis_qty: round2(basisVal),
          qty,
        };
      });

    return {
      id: c.id,
      finish_tag: c.finish_tag,
      color: c.color,
      fill: c.fill,
      hatch: c.hatch,
      multiplier: mult,
      waste_pct: waste,
      shape_count: cs.length,
      floor_sf: round2(floor),
      wall_sf: round2(wall),
      border_sf: round2(border),
      lf: round2(lf),
      ea,
      total_sf: round2(total),
      // waste-adjusted (order quantities)
      floor_sf_net: round2(floor * w),
      wall_sf_net: round2(wall * w),
      border_sf_net: round2(border * w),
      lf_net: round2(lf * w),
      total_sf_net: round2(total * w),
      sy_net: round2((total * w) / 9),
      materials,
      ...(warnings.length ? { warnings } : {}),
    };
  });
}

/** One roll-up row per (condition, sheet) pair, for the by-sheet breakdown. */
export function rollUpBySheet(conditions, shapes) {
  const rows = [];
  for (const c of conditions || []) {
    const bySheet = new Map();
    for (const s of shapes || []) {
      if (s.condition_id !== c.id) continue;
      if (!bySheet.has(s.sheet_id)) bySheet.set(s.sheet_id, []);
      bySheet.get(s.sheet_id).push(s);
    }
    for (const [sheetId, group] of bySheet) {
      const [row] = rollUpConditions([c], group);
      rows.push({ ...row, sheet_id: sheetId });
    }
  }
  return rows.sort(
    (a, b) => String(a.sheet_id).localeCompare(String(b.sheet_id)) ||
      String(a.finish_tag).localeCompare(String(b.finish_tag)),
  );
}

/** Project-wide totals across every condition row. */
export function grandTotals(rows) {
  const t = {
    floor_sf: 0, wall_sf: 0, border_sf: 0, lf: 0, ea: 0,
    total_sf: 0, total_sf_net: 0, sy_net: 0,
  };
  for (const r of rows || []) {
    for (const k of Object.keys(t)) t[k] += Number(r[k]) || 0;
  }
  for (const k of Object.keys(t)) t[k] = round2(t[k]);
  return t;
}

/**
 * Every wall and linear run of ONE condition, in draw order, so an estimator
 * can check a total the way they built it -- line by line. Pure: reads the
 * stored `computed` metrics, never re-measures.
 */
export function measurementBreakdown(shapes, conditionId, cond) {
  const rows = [];
  for (const s of shapes || []) {
    if (!s || s.condition_id !== conditionId) continue;
    const c = s.computed || {};
    if (s.measure_role === "linear") {
      const vert = Number(c.vertical_lf) || 0;
      rows.push({
        n: rows.length + 1, id: s.id, role: "linear",
        // `?? null`: a run with no cached length was not measured (no scale)
        lf: c.perimeter_lf ?? null, h: 0, sf: 0,
        ...(vert > 0 ? { plan: Number(c.plan_lf) || 0, vert } : {}),
      });
    } else if (s.measure_role === "surface_area") {
      const lf = c.perimeter_lf ?? null;
      // the height the stored area was priced at, from the one resolver --
      // a wall's own 0 is 0, not the condition's height
      const { height_ft: h, source } = wallHeight(s, cond);
      rows.push({
        n: rows.length + 1, id: s.id, role: "wall",
        // the STORED area (this function never re-measures): absent when the
        // wall was not measured or has no height -- never a made-up 0
        lf, h, h_source: source, sf: c.area_sf ?? null,
      });
    }
  }
  return rows;
}
