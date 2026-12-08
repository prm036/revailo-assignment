// Regression tests for defects that predate the per-wall height feature.
// Every expected number here is worked out by hand in the comment beside it,
// not read back from the engine.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { scaleFromLabel, scaleFromRatio, scaleFromCalibration, sameScale } from "../src/scale.js";
import { priceShape, needsMetrics, linearVerticalFt, describeShape } from "../src/pricing.js";
import { repriceSheet } from "../src/recalibrate.js";
import { duplicateShape, pasteShapes, copyShape, deleteCutout, reassignCondition } from "../src/editing.js";
import { healDocument, parseTakeoffDocument } from "../src/document.js";
import { numOrNull } from "../src/num.js";
import { Session, UserError } from "../src/api.js";
import { RENDER_SCALE } from "../src/constants.js";
import { M_PER_FT } from "../src/units.js";

const here = dirname(fileURLToPath(import.meta.url));
const demo = () => JSON.parse(readFileSync(join(here, "../fixtures/demo-project.json"), "utf8"));
const dims = { w: 1000, h: 1000 };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

// -- scale: the three doors must agree ---------------------------------------

test("a 1:50 sheet is the same scale through all three doors", () => {
  // 1:50 -> one paper inch is 50 real inches = 50/12 ft, over 72 pt x RENDER_SCALE px
  const expected = 50 / 12 / (72 * RENDER_SCALE);
  const label = scaleFromLabel("1:50").feet_per_px;
  const imported = scaleFromRatio(50).feet_per_px;
  // a known 10 m wall plotted at 1:50 is 0.2 m of paper = 0.2/0.0254 in
  const px = (0.2 / 0.0254) * 72 * RENDER_SCALE;
  const calibrated = scaleFromCalibration({ feet: 10 / M_PER_FT, pixels: px }).feet_per_px;
  assert.ok(near(label, expected));
  assert.ok(near(imported, expected), `imported 1:50 gave ${imported}, expected ${expected}`);
  assert.ok(sameScale(calibrated, expected));
});

test("every standard ratio label agrees with the same ratio imported as metadata", () => {
  for (const r of [20, 25, 50, 75, 100, 125, 200, 250, 500]) {
    assert.equal(scaleFromRatio(r).feet_per_px, scaleFromLabel(`1:${r}`).feet_per_px, `1:${r}`);
  }
});

// -- recalibration re-measures from geometry ---------------------------------

const conds = [
  { id: "c-floor", finish_tag: "LVT-1" },
  { id: "c-wall", finish_tag: "P-2", height_ft: 9 },
  { id: "c-run", finish_tag: "EC-1", thickness_in: 6, drop_ft: 8 },
];
const priced = (s, fpp) => ({ ...s, computed: priceShape(s, dims, fpp, conds.find((c) => c.id === s.condition_id)) });

test("recalibrating with the previous scale known still squares an area", () => {
  // 200 x 100 px at 0.1 ft/px = 20 x 10 ft = 200 SF; at 0.2 ft/px = 40 x 20 = 800 SF
  const floor = priced({ id: "f", sheet_id: "S", condition_id: "c-floor", measure_role: "floor_area",
    verts_norm: [[0, 0], [0.2, 0], [0.2, 0.1], [0, 0.1]] }, 0.1);
  const [after] = repriceSheet([floor], dims, 0.2, conds, 0.1);
  assert.equal(after.computed.area_sf, 800);
  assert.equal(after.computed.perimeter_lf, 120);
});

test("recalibrating a run rescales its plan length but not its vertical legs", () => {
  // plan 400 px: 40 LF at 0.1, 80 LF at 0.2; the 8 ft drop is not on the drawing
  const run = priced({ id: "r", sheet_id: "S", condition_id: "c-run", measure_role: "linear",
    verts_norm: [[0, 0], [0.4, 0]] }, 0.1);
  assert.equal(run.computed.perimeter_lf, 48);
  const [after] = repriceSheet([run], dims, 0.2, conds, 0.1);
  assert.equal(after.computed.plan_lf, 80);
  assert.equal(after.computed.vertical_lf, 8);
  assert.equal(after.computed.perimeter_lf, 88);
  assert.equal(after.computed.area_sf, 44); // 88 LF x 6 in / 12
});

test("set_sheet_scale through the API reprices areas as areas", () => {
  const { session } = Session.load(demo());
  const before = session.shape("shp-floor-a").computed.area_sf;
  // 1/8" -> 1/4" halves feet-per-px, so a plan area quarters
  session.set_sheet_scale({ sheet_id: "A101", label: '1/4" = 1\'-0"' });
  const after = session.shape("shp-floor-a").computed.area_sf;
  assert.ok(near(after, before / 4, 0.01), `${after} vs ${before / 4}`);
});

test("recalibrating then reversing it returns the exact original numbers", () => {
  const { session } = Session.load(demo());
  const before = session.report();
  session.set_sheet_scale({ sheet_id: "A101", ratio: 33 });
  session.set_sheet_scale({ sheet_id: "A101", label: '1/8" = 1\'-0"' });
  assert.deepEqual(session.report(), before);
});

test("a cut-out's frozen pre-cut snapshot is repriced with its sheet", () => {
  const { session } = Session.load(demo());
  session.set_sheet_scale({ sheet_id: "A101", label: '1/4" = 1\'-0"' });
  const cut = session.shape("shp-cut-b");
  const sheet = session.sheet("A101");
  const expected = priceShape({ measure_role: "floor_area", verts_norm: cut.origin.parent_prev.verts_norm },
    sheet.dims, sheet.feet_per_px, null);
  assert.deepEqual(cut.origin.parent_prev.computed, expected);
  // and deleting the cut-out afterwards restores the parent at the NEW scale
  const { shapes } = deleteCutout(session.shapes, "shp-cut-b");
  const parent = shapes.find((s) => s.id === "shp-floor-b");
  // 0.10 x 0.50 of 2448 x 1584 px = 244.8 x 792 px at 1/36 ft/px = 6.8 x 22 ft = 149.6 SF
  assert.equal(parent.computed.area_sf, 149.6);
});

// -- not measured is not zero ------------------------------------------------

test("a measurement on a sheet with no scale is unmeasured, not a measured zero", () => {
  const s = { measure_role: "floor_area", verts_norm: [[0, 0], [0.2, 0], [0.2, 0.1], [0, 0.1]] };
  const c = priceShape(s, dims, null, conds[0]);
  assert.equal(c.area_sf, undefined);
  assert.equal(needsMetrics({ ...s, computed: c }), true);
  assert.match(describeShape({ ...s, computed: c }, conds[0]), /not measured/);
});

test("a project saved before its sheet was scaled heals once the scale exists", () => {
  const session = new Session({
    sheets: [{ sheet_id: "U", dims, feet_per_px: null }],
    conditions: [conds[0]], shapes: [],
  });
  session.commit_measurement({ sheet_id: "U", condition_id: "c-floor", measure_role: "floor_area",
    verts_norm: [[0, 0], [0.2, 0], [0.2, 0.1], [0, 0.1]] });
  const saved = session.save();
  saved.sheets[0].feet_per_px = 0.1; // scaled by other tooling between save and load
  const { session: back, healed } = Session.load(saved);
  assert.equal(healed, 1);
  assert.equal(back.shapes[0].computed.area_sf, 200);
});

test("numOrNull treats blank and non-numeric values as absent, not as zero", () => {
  assert.equal(numOrNull("  "), null);
  assert.equal(numOrNull(false), null);
  assert.equal(numOrNull([]), null);
  assert.equal(numOrNull(0), 0);
  assert.equal(numOrNull("0"), 0);
  assert.equal(numOrNull(" 12.5 "), 12.5);
});

test("a blank leg on a run does not override the condition's with a zero", () => {
  assert.deepEqual(linearVerticalFt({ drop_ft: " " }, { drop_ft: 8 }), { rise: 0, drop: 8 });
});

// -- editing must not quietly change a quantity ------------------------------

test("duplicating a wall near the sheet edge keeps its length", () => {
  const cond = conds[1];
  const sheet = { sheet_id: "S", dims, feet_per_px: 0.1 };
  const wall = priced({ id: "e", sheet_id: "S", condition_id: "c-wall", measure_role: "surface_area",
    verts_norm: [[0.97, 0.5], [0.99, 0.5]] }, 0.1); // 20 px = 2 LF, x 9 ft = 18 SF
  const [dup] = duplicateShape(wall, sheet, [cond]);
  assert.equal(dup.computed.perimeter_lf, 2);
  assert.equal(dup.computed.area_sf, 18);
  assert.notDeepEqual(dup.verts_norm, wall.verts_norm, "still nudged so it is visible");
  for (const [x, y] of dup.verts_norm) assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1);
});

test("pasting a voided floor onto its own sheet moves the void with it", () => {
  const sheet = { sheet_id: "S", dims, feet_per_px: 0.1 };
  const floor = priced({ id: "f", sheet_id: "S", condition_id: "c-floor", measure_role: "floor_area",
    verts_norm: [[0.8, 0.8], [0.99, 0.8], [0.99, 0.99], [0.8, 0.99]],
    verts_norm_voids: [[[0.85, 0.85], [0.9, 0.85], [0.9, 0.9], [0.85, 0.9]]] }, 0.1);
  const [made] = pasteShapes([copyShape(floor)], sheet, conds);
  assert.deepEqual(made.computed, floor.computed);
});

test("reassigning to a condition that does not exist is refused", () => {
  const sheet = { sheet_id: "S", dims, feet_per_px: 0.1 };
  const wall = priced({ id: "w", sheet_id: "S", condition_id: "c-wall", measure_role: "surface_area",
    verts_norm: [[0, 0], [0.3, 0]] }, 0.1);
  assert.throws(() => reassignCondition(wall, "nope", sheet, conds), /condition/);
});

test("deleting a cut-out whose parent is gone restores nothing", () => {
  const cut = { id: "d", sheet_id: "S", condition_id: "c-floor", measure_role: "deduct",
    verts_norm: [[0, 0], [0.1, 0], [0.1, 0.1]], cuts_shape_id: "gone",
    origin: { parent_prev: { verts_norm: [], computed: { area_sf: 1 } } } };
  const { shapes, restored } = deleteCutout([cut], "d");
  assert.equal(shapes.length, 0);
  assert.equal(restored, null);
});

// -- the API is total --------------------------------------------------------

const apiSession = () => new Session({
  sheets: [{ sheet_id: "S", dims, feet_per_px: 0.1 }],
  conditions: [{ id: "c-floor", finish_tag: "LVT-1" }, { id: "c-wall", finish_tag: "P-2", height_ft: 9 }],
  shapes: [],
});

test("commit_measurement refuses a role the roll-up does not know", () => {
  const s = apiSession();
  assert.throws(() => s.commit_measurement({ sheet_id: "S", condition_id: "c-floor",
    measure_role: "florr_area", verts_norm: [[0, 0], [0.3, 0], [0.3, 0.3]] }), UserError);
  assert.equal(s.shapes.length, 0);
});

test("commit_measurement refuses too few vertices for the role rather than pricing a zero", () => {
  const s = apiSession();
  assert.throws(() => s.commit_measurement({ sheet_id: "S", condition_id: "c-floor",
    measure_role: "floor_area", verts_norm: [[0, 0], [0.3, 0]] }), UserError);
  assert.throws(() => s.commit_measurement({ sheet_id: "S", condition_id: "c-wall",
    measure_role: "surface_area", verts_norm: [[0, 0]] }), UserError);
});

test("set_condition_height refuses an absent height instead of storing zero", () => {
  const s = apiSession();
  assert.throws(() => s.set_condition_height({ condition_id: "c-wall", height: null }), UserError);
  assert.throws(() => s.set_condition_height({ condition_id: "c-wall" }), UserError);
  assert.throws(() => s.set_condition_height({ condition_id: "c-wall", height: "" }), UserError);
  assert.equal(s.condition("c-wall").height_ft, 9);
});

test("a load repair names the condition it reset", () => {
  const raw = demo();
  raw.conditions[0].multiplier = 0;
  const { notes } = parseTakeoffDocument(raw);
  assert.ok(notes.some((n) => /LVT-1/.test(n)), notes.join(" | "));
});

test("heal does not re-price a wall that carried a measured zero", () => {
  const doc = {
    sheets: [{ sheet_id: "S", dims, feet_per_px: 0.1 }],
    conditions: [{ id: "c-wall", finish_tag: "P-2", height_ft: 9 }],
    shapes: [{ id: "w", sheet_id: "S", condition_id: "c-wall", measure_role: "surface_area",
      verts_norm: [[0, 0], [0.3, 0]], height_ft: 0, height_source: "override",
      computed: { area_sf: 0, perimeter_lf: 30 } }],
  };
  const { healed } = healDocument(doc);
  assert.equal(healed, 0);
});
