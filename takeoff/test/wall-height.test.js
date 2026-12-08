// The per-wall height contract (task brief, "a height of its own, per wall").
//
// One invariant runs through every test here: whatever reports a wall quotes
// the height its stored area was ACTUALLY priced at, and says whose height it
// is. `assertCoherent` checks that across every surface after each operation.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Session, UserError } from "../src/api.js";
import { priceShape, wallHeight, describeShape, needsMetrics } from "../src/pricing.js";
import {
  copyShape, pasteShapes, duplicateShape, setWallHeight, clearWallHeight,
  changeConditionHeight, reassignCondition,
} from "../src/editing.js";
import { repriceSheet } from "../src/recalibrate.js";
import { measurementBreakdown, rollUpConditions } from "../src/rollup.js";
import { wallScheduleToCsv } from "../src/exportCsv.js";
import { buildTakeoffDocument, parseTakeoffDocument, toJson, fromJson } from "../src/document.js";
import { M_PER_FT } from "../src/units.js";

const here = dirname(fileURLToPath(import.meta.url));
const demo = () => JSON.parse(readFileSync(join(here, "../fixtures/demo-project.json"), "utf8"));

// 1000 px sheets. A: 0.1 ft/px (10 px per foot). B: 0.2 ft/px.
const dims = { w: 1000, h: 1000 };
const sheetA = { sheet_id: "A", dims, feet_per_px: 0.1 };
const sheetB = { sheet_id: "B", dims, feet_per_px: 0.2 };
const P2 = { id: "c-wall", finish_tag: "P-2", height_ft: 9 };
const P9 = { id: "c-tall", finish_tag: "P-9", height_ft: 14 };
const conditions = [P2, P9];

// a 300 px trace: 30 LF on sheet A, 60 LF on sheet B
const wall = (over = {}) => {
  const s = { id: "w", sheet_id: "A", condition_id: "c-wall", measure_role: "surface_area",
    verts_norm: [[0.1, 0.5], [0.4, 0.5]], ...over };
  const cond = conditions.find((c) => c.id === s.condition_id);
  const sheet = s.sheet_id === "B" ? sheetB : sheetA;
  return { ...s, computed: priceShape(s, sheet.dims, sheet.feet_per_px, cond) };
};

const session = () => new Session({
  sheets: [{ ...sheetA }, { ...sheetB }],
  conditions: conditions.map((c) => ({ ...c })),
  shapes: [],
});
const commitWall = (s, over = {}) => s.commit_measurement({
  sheet_id: "A", condition_id: "c-wall", measure_role: "surface_area",
  verts_norm: [[0.1, 0.5], [0.4, 0.5]], ...over,
}).id;

/**
 * Every surface that reports a wall must quote one height, the one the
 * stored area was priced at, and the same source.
 */
function assertCoherent(sess) {
  const condById = new Map(sess.conditions.map((c) => [c.id, c]));
  const listed = new Map(sess.list_measurements().map((r) => [r.id, r]));
  const csv = wallScheduleToCsv(sess.shapes, sess.conditions).split("\n").slice(1);
  let i = 0;
  for (const s of sess.shapes) {
    if (s.measure_role !== "surface_area") continue;
    const cond = condById.get(s.condition_id);
    const { height_ft: h, source } = wallHeight(s, cond);
    const lf = s.computed.perimeter_lf;
    assert.ok(Math.abs(lf * h - s.computed.area_sf) <= 0.005 * h + 0.011,
      `${s.id}: area ${s.computed.area_sf} is not ${lf} LF x ${h} ft`);
    const row = listed.get(s.id);
    assert.equal(row.height_ft, h, "API height");
    assert.equal(row.height_source, source, "API source");
    assert.ok(row.describe.includes(`x ${h.toFixed(2)} ft`), row.describe);
    assert.ok(row.describe.includes(source === "override" ? "wall's own height" : "condition height"), row.describe);
    const cells = csv[i++].split(",");
    assert.equal(Number(cells[4]), Math.round(h * 100) / 100, "CSV height");
    assert.equal(cells[6], source === "override" ? "wall" : "condition", "CSV source");
    const [b] = measurementBreakdown([s], s.condition_id, cond);
    assert.equal(b.h, h, "breakdown height");
    assert.equal(b.h_source, source, "breakdown source");
  }
}

// -- the resolver ------------------------------------------------------------

test("a wall with no height of its own follows its condition", () => {
  assert.deepEqual(wallHeight({ measure_role: "surface_area" }, P2), { height_ft: 9, source: "condition" });
  assert.equal(wall().computed.area_sf, 270);
});

test("a stated height of zero is a height: zero wall area, length still counts", () => {
  const w = wall({ height_ft: 0, height_source: "override" });
  assert.deepEqual(w.computed, { area_sf: 0, perimeter_lf: 30 });
  assert.deepEqual(wallHeight(w, P2), { height_ft: 0, source: "override" });
  // also when built in code without a source: a stated number is stated
  assert.equal(wall({ height_ft: 0 }).computed.area_sf, 0);
});

test("a wall that follows its condition ignores any stray height_ft", () => {
  assert.equal(wall({ height_ft: 0, height_source: "condition" }).computed.area_sf, 270);
  assert.equal(wall({ height_ft: 12, height_source: "condition" }).computed.area_sf, 270);
});

test("an override with no usable number says it follows the condition rather than inventing one", () => {
  for (const bad of [null, undefined, "", " ", -3, "abc"]) {
    assert.deepEqual(wallHeight({ height_source: "override", height_ft: bad }, P2),
      { height_ft: 9, source: "condition" }, JSON.stringify(bad));
  }
});

// -- set / clear -------------------------------------------------------------

test("setting a wall to 0 zeroes its area and every report says 0 ft, from the wall", () => {
  const s = session();
  const id = commitWall(s);
  const res = s.set_measurement_height({ shape_id: id, height: 0 });
  assert.equal(res.computed.area_sf, 0);
  assert.equal(res.computed.perimeter_lf, 30);
  assert.equal(res.height_ft, 0);
  assert.equal(res.height_source, "override");
  assert.equal(s.report().conditions[0].wall_sf, 0);
  assert.match(s.list_measurements()[0].describe, /0\.00 SF wall \(30\.00 LF x 0\.00 ft, wall's own height\)/);
  assertCoherent(s);
});

test("clearing a wall's height puts it back on the condition and removes the number", () => {
  const sheet = sheetA;
  const zero = setWallHeight(wall(), 0, sheet, P2);
  const cleared = clearWallHeight(zero, sheet, P2);
  assert.equal(cleared.height_source, "condition");
  assert.equal("height_ft" in cleared, false, "cleared is absent, not 0");
  assert.equal(cleared.computed.area_sf, 270);
});

test("set_measurement_height refuses an absent height rather than storing 0", () => {
  const s = session();
  const id = commitWall(s);
  for (const height of [undefined, null, "", "  "]) {
    assert.throws(() => s.set_measurement_height({ shape_id: id, height }), UserError, JSON.stringify(height));
  }
  assert.throws(() => s.set_measurement_height({ shape_id: id, height: -1 }), UserError);
  assert.equal(s.shape(id).height_source, "condition");
  assert.equal(s.shape(id).computed.area_sf, 270);
});

test("set_measurement_height takes metres on a metric project and stores feet", () => {
  const s = session();
  s.units = "metric";
  const id = commitWall(s);
  const res = s.set_measurement_height({ shape_id: id, height: 3 });
  assert.ok(Math.abs(s.shape(id).height_ft - 3 / M_PER_FT) < 1e-12);
  // 30 LF x 9.8425 ft = 295.28 SF
  assert.equal(res.computed.area_sf, +(30 * (3 / M_PER_FT)).toFixed(2));
});

test("only a wall carries a height through the API", () => {
  const s = session();
  s.conditions.push({ id: "c-floor", finish_tag: "LVT-1" });
  const { id } = s.commit_measurement({ sheet_id: "A", condition_id: "c-floor", measure_role: "floor_area",
    verts_norm: [[0, 0], [0.1, 0], [0.1, 0.1]] });
  assert.throws(() => s.set_measurement_height({ shape_id: id, height: 3 }), UserError);
  assert.throws(() => s.clear_measurement_height({ shape_id: id }), UserError);
  assert.throws(() => s.commit_measurement({ sheet_id: "A", condition_id: "c-floor", measure_role: "floor_area",
    verts_norm: [[0, 0], [0.1, 0], [0.1, 0.1]], height_ft: 3 }), UserError);
});

test("commit_measurement: height_ft 0 is a stated zero, null is no height of its own", () => {
  const s = session();
  const zero = s.commit_measurement({ sheet_id: "A", condition_id: "c-wall", measure_role: "surface_area",
    verts_norm: [[0.1, 0.5], [0.4, 0.5]], height_ft: 0 });
  assert.equal(zero.computed.area_sf, 0);
  assert.equal(zero.height_source, "override");
  const none = s.commit_measurement({ sheet_id: "A", condition_id: "c-wall", measure_role: "surface_area",
    verts_norm: [[0.1, 0.5], [0.4, 0.5]], height_ft: null });
  assert.equal(none.computed.area_sf, 270);
  assert.equal(none.height_source, "condition");
  assertCoherent(s);
});

// -- the condition's height --------------------------------------------------

test("changing the condition's height re-flows followers and leaves stated heights alone", () => {
  const follows = wall({ id: "f" });
  const own = setWallHeight(wall({ id: "o" }), 12, sheetA, P2);
  const zero = setWallHeight(wall({ id: "z" }), 0, sheetA, P2);
  const res = changeConditionHeight(conditions, [follows, own, zero], "c-wall", 10, [sheetA]);
  const [f, o, z] = res.shapes;
  assert.equal(f.computed.area_sf, 300);
  assert.equal(o, own, "a stated height is not touched at all");
  assert.equal(z, zero);
  assert.equal(z.computed.area_sf, 0);
});

test("through the API too, and every report follows", () => {
  const s = session();
  const f = commitWall(s);
  const o = commitWall(s, { height_ft: 4 });
  const z = commitWall(s, { height_ft: 0 });
  s.set_condition_height({ condition_id: "c-wall", height: 12 });
  assert.equal(s.shape(f).computed.area_sf, 360);
  assert.equal(s.shape(o).computed.area_sf, 120);
  assert.equal(s.shape(z).computed.area_sf, 0);
  assert.equal(s.report().conditions[0].wall_sf, 480);
  assertCoherent(s);
});

// -- travel: copy, paste, duplicate, reassign --------------------------------

test("copy carries a stated height, zero included, and a follower stays a follower", () => {
  const zero = copyShape(setWallHeight(wall(), 0, sheetA, P2));
  assert.equal(zero.height_ft, 0);
  assert.equal(zero.height_source, "override");
  const follower = copyShape(wall());
  assert.equal(follower.height_source, "condition");
  assert.equal("height_ft" in follower, false);
});

test("duplicating a wall keeps its own height", () => {
  for (const h of [0, 12]) {
    const src = setWallHeight(wall(), h, sheetA, P2);
    const [dup] = duplicateShape(src, sheetA, conditions);
    assert.equal(dup.height_ft, h);
    assert.equal(dup.height_source, "override");
    assert.deepEqual(dup.computed, src.computed);
  }
});

test("pasting onto a sheet at another scale re-measures the length and keeps the height", () => {
  for (const h of [0, 12]) {
    const src = setWallHeight(wall(), h, sheetA, P2);
    const [made] = pasteShapes([copyShape(src)], sheetB, conditions);
    assert.equal(made.computed.perimeter_lf, 60, "300 px at 0.2 ft/px");
    assert.equal(made.height_ft, h);
    assert.equal(made.computed.area_sf, 60 * h);
  }
  // a follower pasted across takes the condition's height at the new length
  const [f] = pasteShapes([copyShape(wall())], sheetB, conditions);
  assert.equal(f.computed.area_sf, 540);
});

test("moving a wall to another condition keeps its own height; a follower follows the new one", () => {
  const own = reassignCondition(setWallHeight(wall(), 0, sheetA, P2), "c-tall", sheetA, conditions);
  assert.equal(own.computed.area_sf, 0);
  assert.equal(own.height_ft, 0);
  const follows = reassignCondition(wall(), "c-tall", sheetA, conditions);
  assert.equal(follows.computed.area_sf, 30 * 14);
  const s = session();
  const id = commitWall(s, { height_ft: 0 });
  const res = s.reassign_measurement({ shape_id: id, condition_id: "c-tall" });
  assert.equal(res.computed.area_sf, 0);
  assert.equal(res.height_source, "override");
  assertCoherent(s);
});

// -- recalibrate -------------------------------------------------------------

test("recalibrating re-measures length and keeps a stated height", () => {
  const own = setWallHeight(wall({ id: "o" }), 12, sheetA, P2);
  const zero = setWallHeight(wall({ id: "z" }), 0, sheetA, P2);
  const [o, z] = repriceSheet([own, zero], dims, 0.2, conditions, 0.1);
  assert.deepEqual(o.computed, { area_sf: 720, perimeter_lf: 60 });
  assert.equal(o.height_ft, 12);
  assert.deepEqual(z.computed, { area_sf: 0, perimeter_lf: 60 });
  assert.equal(z.height_ft, 0);
  const s = session();
  commitWall(s, { height_ft: 0 });
  commitWall(s, { height_ft: 5 });
  commitWall(s);
  s.set_sheet_scale({ sheet_id: "A", ratio: 50 });
  assertCoherent(s);
});

test("a stated zero is never healed back to the condition's height", () => {
  const z = setWallHeight(wall(), 0, sheetA, P2);
  assert.equal(needsMetrics(z), false);
});

// -- save / load -------------------------------------------------------------

test("absent, zero and a stated height survive save and reload as three different states", () => {
  const s = session();
  const f = commitWall(s);
  const z = commitWall(s, { height_ft: 0 });
  const o = commitWall(s, { height_ft: 12 });
  const c = commitWall(s, { height_ft: 7 });
  s.clear_measurement_height({ shape_id: c });
  const before = s.report();
  const { session: back, notes } = Session.load(fromJson(toJson(s.save())).doc);
  assert.deepEqual(notes, []);
  assert.deepEqual(back.report(), before);
  assert.deepEqual(back.list_measurements(), s.list_measurements());
  assert.equal(back.shape(f).height_source, "condition");
  assert.equal("height_ft" in back.shape(f), false);
  assert.equal(back.shape(z).height_ft, 0);
  assert.equal(back.shape(z).height_source, "override");
  assert.equal(back.shape(o).height_ft, 12);
  assert.equal(back.shape(c).height_source, "condition");
  assert.equal("height_ft" in back.shape(c), false);
  // and after reload the states still behave: only the followers re-flow
  back.set_condition_height({ condition_id: "c-wall", height: 10 });
  assert.equal(back.shape(f).computed.area_sf, 300);
  assert.equal(back.shape(c).computed.area_sf, 300);
  assert.equal(back.shape(z).computed.area_sf, 0);
  assert.equal(back.shape(o).computed.area_sf, 360);
  assertCoherent(back);
});

test("a saved wall always states its source; a follower carries no height number", () => {
  const s = session();
  commitWall(s);
  commitWall(s, { height_ft: 0 });
  const [f, z] = s.save().shapes;
  assert.equal(f.height_source, "condition");
  assert.equal("height_ft" in f, false);
  assert.equal(z.height_source, "override");
  assert.equal(z.height_ft, 0);
});

// -- an older build's file ---------------------------------------------------

/** The demo walls as an older build wrote them: no height_source. */
const legacyDemo = (edit = () => {}) => {
  const raw = demo();
  for (const s of raw.shapes) if (s.measure_role === "surface_area") delete s.height_source;
  edit(raw);
  return raw;
};

test("an older file loads without a single number moving", () => {
  const raw = legacyDemo();
  const before = rollUpConditions(raw.conditions, raw.shapes);
  const { session: s, notes, healed } = Session.load(raw);
  assert.deepEqual(notes, []);
  assert.equal(healed, 0);
  assert.deepEqual(s.report().conditions, before);
  for (const w of s.shapes.filter((x) => x.measure_role === "surface_area")) {
    assert.equal(w.height_source, "condition", "a pre-feature wall followed its condition");
  }
  assertCoherent(s);
});

test("an older wall with its own height keeps it, and its numbers", () => {
  const raw = legacyDemo((r) => {
    const w = r.shapes.find((s) => s.id === "shp-wall-c");
    w.height_ft = 12; // and the older build priced it at 12: 23.8 LF x 12
    w.computed = { area_sf: 285.6, perimeter_lf: 23.8 };
  });
  const { session: s, notes } = Session.load(raw);
  assert.deepEqual(notes, []);
  const w = s.shape("shp-wall-c");
  assert.equal(w.height_source, "override");
  assert.equal(w.computed.area_sf, 285.6);
  s.set_condition_height({ condition_id: "c-wall", height: 10 });
  assert.equal(s.shape("shp-wall-c").computed.area_sf, 285.6);
  assertCoherent(s);
});

test("an older wall saved with height 0 was priced at the condition's height, and still is", () => {
  // the older pricer read `height_ft || condition`, so its 0 carried 23.8 x 9
  const raw = legacyDemo((r) => { r.shapes.find((s) => s.id === "shp-wall-c").height_ft = 0; });
  const before = rollUpConditions(raw.conditions, raw.shapes);
  const { session: s, notes } = Session.load(raw);
  assert.deepEqual(s.report().conditions, before);
  const w = s.shape("shp-wall-c");
  assert.equal(w.computed.area_sf, 214.2);
  assert.equal(w.height_source, "condition");
  assert.equal("height_ft" in w, false);
  assert.ok(notes.some((n) => /shp-wall-c/.test(n) && /height of 0/.test(n)), "the operator is told");
  assertCoherent(s);
});

test("an older wall whose carried area is 0 at height 0 stays a zero-height wall", () => {
  const raw = legacyDemo((r) => {
    const w = r.shapes.find((s) => s.id === "shp-wall-c");
    w.height_ft = 0;
    w.computed = { area_sf: 0, perimeter_lf: 23.8 };
  });
  const { session: s } = Session.load(raw);
  const w = s.shape("shp-wall-c");
  assert.equal(w.height_source, "override");
  assert.equal(w.height_ft, 0);
  assert.equal(w.computed.area_sf, 0);
  assertCoherent(s);
});

test("an unreadable height source costs the wall its source, not its quantity", () => {
  const raw = legacyDemo((r) => { r.shapes.find((s) => s.id === "shp-wall-c").height_source = "bogus"; });
  const { session: s, notes } = Session.load(raw);
  assert.equal(s.shapes.length, 9);
  assert.equal(s.shape("shp-wall-c").computed.area_sf, 214.2);
  assert.ok(notes.some((n) => /height source/.test(n)));
});

test("a current-build override of 0 is not mistaken for an older record", () => {
  const doc = buildTakeoffDocument({
    sheets: [sheetA], conditions: [P2],
    shapes: [setWallHeight(wall(), 0, sheetA, P2)],
  });
  const { doc: back, notes } = parseTakeoffDocument(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(notes, []);
  assert.equal(back.shapes[0].height_ft, 0);
  assert.equal(back.shapes[0].height_source, "override");
});

// -- reports -----------------------------------------------------------------

test("the readout quotes the wall's own height, not the condition's", () => {
  const own = setWallHeight(wall(), 12, sheetA, P2);
  assert.equal(describeShape(own, P2), "P-2 - 360.00 SF wall (30.00 LF x 12.00 ft, wall's own height)");
  assert.equal(describeShape(wall(), P2), "P-2 - 270.00 SF wall (30.00 LF x 9.00 ft, condition height)");
});

test("the CSV wall schedule quotes the height the area was priced at, with its source", () => {
  const csv = wallScheduleToCsv([setWallHeight(wall(), 12, sheetA, P2), wall()], [P2]).split("\n");
  assert.equal(csv[0], "Sheet,Finish,Label,Length LF,Height ft,Wall SF,Height source");
  assert.equal(csv[1], "A,P-2,,30,12,360,wall");
  assert.equal(csv[2], "A,P-2,,30,9,270,condition");
  const metric = wallScheduleToCsv([setWallHeight(wall(), 0, sheetA, P2)], [P2], { units: "metric" }).split("\n");
  assert.equal(metric[1], "A,P-2,,9.14,0,0,wall");
});

test("the line-by-line breakdown quotes the wall's own height, zero included", () => {
  const rows = measurementBreakdown([setWallHeight(wall(), 0, sheetA, P2), wall({ id: "w2" })], "c-wall", P2);
  assert.deepEqual(rows.map((r) => [r.h, r.h_source, r.sf]), [[0, "override", 0], [9, "condition", 270]]);
});
