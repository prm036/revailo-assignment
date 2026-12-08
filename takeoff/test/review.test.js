// Review pass: defects found after the first round of fixes. Each expected
// number is worked by hand in the comment beside it.
import test from "node:test";
import assert from "node:assert/strict";
import { Session, UserError } from "../src/api.js";
import { priceShape, describeShape, needsMetrics } from "../src/pricing.js";
import { rollUpConditions, rollUpBySheet, measurementBreakdown } from "../src/rollup.js";
import { wallScheduleToCsv } from "../src/exportCsv.js";
import { buildTakeoffDocument, parseTakeoffDocument, healDocument } from "../src/document.js";
import { num } from "../src/num.js";

const cond = (over = {}) => ({
  id: "c1", finish_tag: "LVT-1", multiplier: 1, waste_pct: 0, materials: [], ...over,
});
const shp = (over = {}) => ({
  id: "s", sheet_id: "A", condition_id: "c1", measure_role: "floor_area",
  computed: { area_sf: 100 }, ...over,
});

// -- materials never come out as negative zero --------------------------------

test("a material with nothing to cover is 0, not -0", () => {
  // ceil(0 / 250 - 1e-9) is -0; (-0).toLocaleString() renders "-0"
  const [r] = rollUpConditions([cond({
    materials: [{ name: "Adhesive", per: 250, basis: "area", unit: "gal" }],
  })], []);
  assert.ok(Object.is(r.materials[0].qty, 0), `qty is ${Object.is(r.materials[0].qty, -0) ? "-0" : r.materials[0].qty}`);
  assert.equal(num(r.materials[0].qty), "0");
});

// -- a floor total can never go negative --------------------------------------

test("deducts larger than the floor give 0 SF of floor and say so, not -30 SF", () => {
  // 100 SF floor, 130 SF of deducts: there is no floor to order, and 30 SF of
  // deduct had nothing to come out of. -30 SF is not a quantity anyone can buy.
  const [r] = rollUpConditions([cond({
    waste_pct: 10,
    materials: [{ name: "Adhesive", per: 250, basis: "area", unit: "gal" }],
  })], [
    shp({ id: "f" }),
    shp({ id: "d", measure_role: "deduct", computed: { area_sf: 130 } }),
  ]);
  assert.equal(r.floor_sf, 0);
  assert.equal(r.total_sf, 0);
  assert.equal(r.floor_sf_net, 0);
  assert.equal(r.total_sf_net, 0);
  assert.equal(r.sy_net, 0);
  assert.ok(Object.is(r.materials[0].qty, 0));
  assert.ok(r.warnings?.some((w) => /30 SF/.test(w) && /deduct/i.test(w)), JSON.stringify(r.warnings));
});

test("an over-deducted floor does not eat into the condition's wall area", () => {
  // floor 100 - deduct 130 clamps to 0; walls 270 stay 270; total 270, not 240
  const [r] = rollUpConditions([cond()], [
    shp({ id: "f" }),
    shp({ id: "d", measure_role: "deduct", computed: { area_sf: 130 } }),
    shp({ id: "w", measure_role: "surface_area", computed: { area_sf: 270, perimeter_lf: 30 } }),
  ]);
  assert.equal(r.floor_sf, 0);
  assert.equal(r.wall_sf, 270);
  assert.equal(r.total_sf, 270);
});

test("an ordinary condition row carries no warnings key", () => {
  const [r] = rollUpConditions([cond()], [shp({ id: "f" })]);
  assert.equal(r.floor_sf, 100);
  assert.equal("warnings" in r, false);
});

test("a by-sheet row whose sheet only has deducts is 0, not negative", () => {
  const rows = rollUpBySheet([cond()], [
    shp({ id: "f", sheet_id: "A" }),
    shp({ id: "d", sheet_id: "B", measure_role: "deduct", computed: { area_sf: 30 } }),
  ]);
  for (const r of rows) assert.ok(r.floor_sf >= 0, `${r.sheet_id}: ${r.floor_sf}`);
});

// -- a measurement pointing at a missing condition is not silently dropped ----

test("loading a measurement whose condition is missing tells the operator", () => {
  // 5000 SF that lands in no roll-up row: the order would be short by it
  const doc = buildTakeoffDocument({
    sheets: [{ sheet_id: "A", dims: { w: 100, h: 100 }, feet_per_px: 1 }],
    conditions: [cond()],
    shapes: [{
      id: "orphan-1", sheet_id: "A", condition_id: "gone", measure_role: "floor_area",
      verts_norm: [[0, 0], [1, 0], [1, 1]], computed: { area_sf: 5000, perimeter_lf: 341.42 },
    }],
  });
  const { notes } = Session.load(doc);
  assert.ok(notes.some((n) => n.includes("orphan-1") && n.includes("gone")), JSON.stringify(notes));
});

test("a null entry in a saved file is reported, not a crash", () => {
  const { doc, notes } = parseTakeoffDocument({
    schema: "takeoff.canvas.v1", sheets: [], conditions: [null], shapes: [null],
  });
  assert.equal(doc.shapes.length, 0);
  assert.ok(notes.length >= 1);
});

// -- the API refuses coordinates that cannot be measured ----------------------

test("commit_measurement refuses non-numeric or off-sheet vertices", () => {
  const s = new Session({
    sheets: [{ sheet_id: "A", dims: { w: 100, h: 100 }, feet_per_px: 1 }],
    conditions: [cond()],
  });
  const bad = [
    [[0, 0], [1, 0], ["x", 1]],      // area NaN
    [[0, 0], [1, 0], [NaN, 1]],
    [[0, 0], [1, 0], [1]],           // not a pair
    [[0, 0], [5, 0], [5, 5]],        // 0..1 is the sheet frame
    [[0, 0], [1, 0], null],
  ];
  for (const verts_norm of bad) {
    assert.throws(() => s.commit_measurement({
      sheet_id: "A", condition_id: "c1", measure_role: "floor_area", verts_norm,
    }), UserError, JSON.stringify(verts_norm));
  }
  assert.equal(s.shapes.length, 0);
});

// -- a condition with NO height is not a condition with a height of 0 ---------

const dims = { w: 1000, h: 1000 };
const wallOn = (c) => ({
  id: "w", sheet_id: "A", condition_id: c.id, measure_role: "surface_area",
  height_source: "condition", verts_norm: [[0.1, 0.5], [0.4, 0.5]],
});

test("a following wall on a condition with no height measures its length but not an area", () => {
  // 300 px at 0.1 ft/px = 30 LF. The condition has no height: there is no
  // wall area to compute, and 0 SF would be a measured zero nobody measured.
  const c = cond({ id: "c-nohigh", finish_tag: "X-1" });
  const computed = priceShape(wallOn(c), dims, 0.1, c);
  assert.equal(computed.perimeter_lf, 30);
  assert.equal(computed.area_sf, undefined);
  assert.equal(needsMetrics({ ...wallOn(c), computed }), false, "the length was measured");
});

test("a condition height stated as 0 is a measured zero, not 'no height'", () => {
  const c = cond({ id: "c0", finish_tag: "X-0", height_ft: 0 });
  assert.deepEqual(priceShape(wallOn(c), dims, 0.1, c), { area_sf: 0, perimeter_lf: 30 });
});

test("every report says a wall on a condition with no height has no height, never 0.00 ft", () => {
  const s = new Session({
    sheets: [{ sheet_id: "A", dims, feet_per_px: 0.1 }],
    conditions: [cond({ id: "c-nohigh", finish_tag: "X-1" })],
  });
  const { id, height_ft, computed } = s.commit_measurement({
    sheet_id: "A", condition_id: "c-nohigh", measure_role: "surface_area",
    verts_norm: [[0.1, 0.5], [0.4, 0.5]],
  });
  assert.equal(height_ft, null);
  assert.equal(computed.perimeter_lf, 30);
  const [row] = s.list_measurements();
  assert.equal(row.height_ft, null);
  assert.equal(row.height_source, "condition");
  assert.doesNotMatch(row.describe, /0\.00 ft/);
  assert.match(row.describe, /30\.00 LF/);
  assert.match(row.describe, /no height/i);

  const csv = wallScheduleToCsv(s.shapes, s.conditions).split("\n")[1].split(",");
  assert.equal(csv[3], "30");  // Length
  assert.equal(csv[4], "");    // Height: absent, not 0
  assert.equal(csv[5], "");    // Wall SF: not measured, not 0
  assert.equal(csv[6], "condition");

  const [b] = measurementBreakdown(s.shapes, "c-nohigh", s.conditions[0]);
  assert.equal(b.lf, 30);
  assert.equal(b.h, null);
  assert.equal(b.sf, null);

  const [r] = s.report().conditions;
  assert.equal(r.wall_sf, 0);
  assert.ok(r.warnings?.some((w) => /no height/i.test(w)), JSON.stringify(r.warnings));

  // giving the condition a height prices the wall, live
  s.set_condition_height({ condition_id: "c-nohigh", height: 9 });
  assert.deepEqual(s.shape(id).computed, { area_sf: 270, perimeter_lf: 30 });
  assert.equal(s.list_measurements()[0].height_ft, 9);
  assert.equal("warnings" in s.report().conditions[0], false);
});

test("a wall's own height on a condition with no height is still its own height", () => {
  const s = new Session({
    sheets: [{ sheet_id: "A", dims, feet_per_px: 0.1 }],
    conditions: [cond({ id: "c-nohigh", finish_tag: "X-1" })],
  });
  const r = s.commit_measurement({
    sheet_id: "A", condition_id: "c-nohigh", measure_role: "surface_area",
    verts_norm: [[0.1, 0.5], [0.4, 0.5]], height_ft: 0,
  });
  assert.deepEqual(r.computed, { area_sf: 0, perimeter_lf: 30 });
  assert.equal(r.height_ft, 0);
  assert.equal(r.height_source, "override");
  // and survives save -> JSON -> load
  const { session } = Session.load(JSON.parse(JSON.stringify(s.save())));
  assert.deepEqual(session.shapes[0].computed, { area_sf: 0, perimeter_lf: 30 });
  assert.equal(session.list_measurements()[0].height_ft, 0);
});

test("an older file's wall on a condition with no height loads without moving and quotes no height", () => {
  // what the build before this one wrote: area 0 at a missing height
  const raw = {
    schema: "takeoff.canvas.v1",
    sheets: [{ sheet_id: "A", dims, feet_per_px: 0.1 }],
    conditions: [cond({ id: "c-nohigh", finish_tag: "X-1" })],
    shapes: [{ ...wallOn({ id: "c-nohigh" }), height_source: undefined,
      computed: { area_sf: 0, perimeter_lf: 30 } }],
  };
  const { session, healed } = Session.load(JSON.parse(JSON.stringify(raw)));
  assert.equal(healed, 0);
  assert.deepEqual(session.shapes[0].computed, { area_sf: 0, perimeter_lf: 30 });
  const [row] = session.list_measurements();
  assert.equal(row.height_ft, null);
  assert.doesNotMatch(row.describe, /0\.00 ft/);
  // and an unscaled wall is still described as unscaled
  const bare = { ...wallOn({ id: "c-nohigh" }), computed: {} };
  assert.match(describeShape(bare, raw.conditions[0]), /no scale/);
  assert.equal(healDocument({ ...raw, sheets: [], shapes: [bare] }).healed, 0);
});

test("the breakdown quotes an unmeasured wall or run as unmeasured, not as 0", () => {
  // a sheet with no scale: nothing was measured, so nothing is 0
  const rows = measurementBreakdown([
    shp({ id: "w", measure_role: "surface_area", height_source: "condition", computed: {} }),
    shp({ id: "l", measure_role: "linear", computed: {} }),
  ], "c1", { height_ft: 9 });
  assert.equal(rows[0].lf, null);
  assert.equal(rows[0].h, 9);
  assert.equal(rows[0].sf, null);
  assert.equal(rows[1].lf, null);
});
