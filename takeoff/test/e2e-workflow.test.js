// End-to-end: an estimator's whole session on the shipped demo project, driven
// through the agent tool surface (Session), save/load and the CSV export.
// Every expected number is worked by hand from the demo's wall lengths
// (40.8 / 30.8 / 23.8 LF) and its 9 ft condition. The steps share one session
// and run in order -- each one starts from the state the last one left.
import fs from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as T from "../src/index.js";
const { Session, UserError, wallScheduleToCsv, conditionRowsToCsv } = T;
const raw = fs.readFileSync(fileURLToPath(new URL("../fixtures/demo-project.json", import.meta.url)), "utf8");
const check = (name, fn) => test(name, fn);
const near = (a, b, tol = 0.011) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const row = (s, id) => s.report().conditions.find(r => r.condition_id === id || r.id === id);
const wall = (s, id) => s.list_measurements().find(m => m.id === id);
const walls = (s) => Object.fromEntries(["shp-wall-a","shp-wall-b","shp-wall-c"].map(id => [id, wall(s,id)]));

let { session: s, notes, healed } = Session.load(JSON.parse(raw));
check("1. demo loads clean, numbers as carried", () => {
  assert.deepEqual(notes, []); assert.ok(!healed || healed === 0 || healed.length === 0, "healed " + JSON.stringify(healed));
  const w = walls(s);
  near(w["shp-wall-a"].computed.area_sf, 40.8*9); near(w["shp-wall-b"].computed.area_sf, 30.8*9); near(w["shp-wall-c"].computed.area_sf, 23.8*9);
  for (const m of Object.values(w)) { assert.equal(m.height_ft, 9); assert.equal(m.height_source, "condition"); }
});
const baseReport = JSON.stringify(s.report());

check("2. set own heights (0 and 11.5), condition 9->10: only followers move", () => {
  s.set_measurement_height({ shape_id: "shp-wall-c", height: 0 });
  s.set_measurement_height({ shape_id: "shp-wall-b", height: 11.5 });
  s.set_condition_height({ condition_id: "c-wall", height: 10 });
  const w = walls(s);
  near(w["shp-wall-a"].computed.area_sf, 408);   assert.equal(w["shp-wall-a"].height_source, "condition"); assert.equal(w["shp-wall-a"].height_ft, 10);
  near(w["shp-wall-b"].computed.area_sf, 354.2); assert.equal(w["shp-wall-b"].height_source, "override");  assert.equal(w["shp-wall-b"].height_ft, 11.5);
  assert.equal(w["shp-wall-c"].computed.area_sf, 0); assert.equal(w["shp-wall-c"].height_source, "override"); assert.equal(w["shp-wall-c"].height_ft, 0);
  near(w["shp-wall-c"].computed.perimeter_lf, 23.8); // length still counts
  assert.match(w["shp-wall-c"].describe, /0\.00 SF wall \(23\.80 LF x 0\.00 ft, wall's own height\)/);
});


check("3. CSV wall schedule quotes the priced height + source on every row", () => {
  const csv = wallScheduleToCsv(s.shapes, s.conditions, { units: "imperial" });
  const lines = csv.trim().split("\n");
  assert.ok(lines[0].includes("Height source"));
  assert.ok(lines.some(l => l.includes("11.5") && l.includes("354.2") && l.includes("wall")));
  assert.ok(lines.some(l => /,0,/.test(l) && l.includes("wall") && l.includes("23.8")));
  assert.ok(lines.some(l => l.includes("408") && l.includes("condition")));
});

let saved;
check("4. save -> JSON text -> load: identical report, no notes, no heal", () => {
  saved = JSON.stringify(s.save());
  const back = Session.load(JSON.parse(saved));
  assert.deepEqual(back.notes, []);
  assert.equal(JSON.stringify(back.session.report()), JSON.stringify(s.report()));
  assert.deepEqual(walls(back.session), walls(s));
  const doc = JSON.parse(saved); const c = doc.shapes.find(x => x.id === "shp-wall-c");
  assert.equal(c.height_ft, 0); assert.equal(c.height_source, "override");
  const a = doc.shapes.find(x => x.id === "shp-wall-a"); assert.ok(!("height_ft" in a)); assert.equal(a.height_source, "condition");
});

check("5. recalibrate A101 1/8\" -> 1/4\": lengths halve, areas quarter, stated heights kept", () => {
  const floorBefore = s.shapes.find(x => x.id === "shp-floor-a").computed.area_sf;
  s.set_sheet_scale({ sheet_id: "A101", label: '1/4" = 1\'-0"' });
  const w = walls(s);
  near(w["shp-wall-a"].computed.perimeter_lf, 20.4); near(w["shp-wall-a"].computed.area_sf, 204);
  near(w["shp-wall-b"].computed.perimeter_lf, 15.4); near(w["shp-wall-b"].computed.area_sf, 177.1); assert.equal(w["shp-wall-b"].height_ft, 11.5);
  near(s.shapes.find(x => x.id === "shp-floor-a").computed.area_sf, floorBefore / 4, 0.02);
  near(w["shp-wall-c"].computed.area_sf, 0); // other sheet, untouched
  s.set_sheet_scale({ sheet_id: "A101", label: '1/8" = 1\'-0"' });
  assert.equal(JSON.stringify(Session.load(JSON.parse(JSON.stringify(s.save()))).session.report()), JSON.stringify(Session.load(JSON.parse(saved)).session.report()));
});

check("6. imported ratio 1:96 == label 1/8\" (three doors agree)", () => {
  const a = T.scaleFromRatio(96).feet_per_px, b = T.scaleFromLabel('1/8" = 1\'-0"').feet_per_px; near(a, b, 1e-12);
});

check("7. duplicate keeps a stated 0; reassign keeps own height, follower adopts new condition", () => {
  const { ids } = s.duplicate_measurement({ shape_id: "shp-wall-c" });
  const d = wall(s, ids[0]); assert.equal(d.height_ft, 0); assert.equal(d.height_source, "override"); assert.equal(d.computed.area_sf, 0); near(d.computed.perimeter_lf, 23.8);
  s.shapes = s.shapes.filter(x => x.id !== ids[0]);
  s.conditions.push({ id: "c-wall2", finish_tag: "P-3", height_ft: 14, waste_pct: 0, multiplier: 1, materials: [] });
  const rb = s.reassign_measurement({ shape_id: "shp-wall-b", condition_id: "c-wall2" }); near(rb.computed.area_sf, 354.2); assert.equal(rb.height_source, "override");
  const ra = s.reassign_measurement({ shape_id: "shp-wall-a", condition_id: "c-wall2" }); near(ra.computed.area_sf, 40.8*14); assert.equal(ra.height_ft, 14);
  s.reassign_measurement({ shape_id: "shp-wall-a", condition_id: "c-wall" }); s.reassign_measurement({ shape_id: "shp-wall-b", condition_id: "c-wall" });
  s.conditions = s.conditions.filter(c => c.id !== "c-wall2");
  near(wall(s, "shp-wall-a").computed.area_sf, 408);
});

check("8. clear puts the 0 wall back on the condition (10 ft), and it then follows live", () => {
  const r = s.clear_measurement_height({ shape_id: "shp-wall-c" }); near(r.computed.area_sf, 238); assert.equal(r.height_source, "condition");
  s.set_condition_height({ condition_id: "c-wall", height: 8 }); near(wall(s, "shp-wall-c").computed.area_sf, 190.4);
  near(wall(s, "shp-wall-b").computed.area_sf, 354.2);
  const doc = s.save(); assert.ok(!("height_ft" in doc.shapes.find(x => x.id === "shp-wall-c")));
});

check("9. a file from an older build (no height_source) loads with an identical report", () => {
  const legacy = JSON.parse(raw); for (const sh of legacy.shapes) delete sh.height_source;
  const L = Session.load(legacy); assert.deepEqual(L.notes, []); assert.equal(JSON.stringify(L.session.report()), baseReport);
  // older record with a positive own height carried at that height
  const legacy2 = JSON.parse(raw); const w = legacy2.shapes.find(x => x.id === "shp-wall-b"); delete w.height_source; w.height_ft = 12; w.computed = { area_sf: 369.6, perimeter_lf: 30.8 };
  const L2 = Session.load(legacy2); const m = wall(L2.session, "shp-wall-b"); assert.equal(m.height_ft, 12); assert.equal(m.height_source, "override"); near(m.computed.area_sf, 369.6);
});

check("10. agent surface refuses bad input with UserError", () => {
  for (const bad of [null, undefined, "", " ", -1]) assert.throws(() => s.set_measurement_height({ shape_id: "shp-wall-a", height: bad }), UserError, String(bad));
  assert.throws(() => s.set_measurement_height({ shape_id: "shp-floor-a", height: 3 }), UserError);
  assert.throws(() => s.set_condition_height({ condition_id: "c-wall", height: null }), UserError);
  assert.throws(() => s.commit_measurement({ sheet_id: "A101", condition_id: "c-floor", measure_role: "florr_area", verts_norm: [[0,0],[1,0],[1,1]] }), UserError);
  assert.throws(() => s.commit_measurement({ sheet_id: "A101", condition_id: "c-floor", measure_role: "floor_area", verts_norm: [[0,0],[1,0],["x",1]] }), UserError);
});

check("11. commit a new wall with height_ft 0 / omitted, and a metric session converts", () => {
  const z = s.commit_measurement({ sheet_id: "A101", condition_id: "c-wall", measure_role: "surface_area", verts_norm: [[0.1,0.9],[0.3,0.9]], height_ft: 0 });
  const lf = 0.2*2448*T.scaleFromLabel('1/8" = 1\'-0"').feet_per_px;
  assert.equal(z.computed.area_sf, 0); near(z.computed.perimeter_lf, lf);
  const f = s.commit_measurement({ sheet_id: "A101", condition_id: "c-wall", measure_role: "surface_area", verts_norm: [[0.1,0.8],[0.3,0.8]] });
  near(f.computed.area_sf, lf*8); assert.equal(wall(s, f.id).height_source, "condition");
  const M = new Session({ units: "metric", sheets: JSON.parse(raw).sheets, conditions: JSON.parse(raw).conditions, shapes: JSON.parse(raw).shapes });
  const r = M.set_measurement_height({ shape_id: "shp-wall-a", height: 2.4 }); near(r.height_ft, 2.4/0.3048, 0.001); near(r.computed.area_sf, 40.8*2.4/0.3048, 0.02);
});

check("12. every wall: area == LF x reported height (coherence across the session)", () => {
  for (const m of s.list_measurements().filter(m => m.measure_role === "surface_area")) near(m.computed.area_sf, m.computed.perimeter_lf * m.height_ft, 0.05);
});
