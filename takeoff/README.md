# takeoff-engine

This is the part of a construction takeoff app that turns marks on a drawing into quantities an estimator can order from. Trace a wall and the engine uses the sheet scale to find its length, then applies the right height to get its area. Trace a floor and the engine accounts for its cut-outs before rolling up the finish and its supporting materials.

The same engine handles edits, saving and reopening projects, CSV exports, and the API an assistant can call. It runs without a browser, PDF library, or third-party dependencies.

## Running the tests

Use Node 20 or newer. There’s nothing to install.

```sh
npm test                          # Run the full suite
node --test test/*.test.js         # Run the full suite directly
node --test test/scale.test.js     # Run just the scale tests
node fixtures/build-fixture.mjs    # Regenerate the demo project
```

## Finding your way around

If you’re tracing a quantity through the code, start with `scale.js` and `pricing.js`. The first tells you how many feet a pixel represents. The second tells you what a particular trace measures at that scale. From there, `rollup.js` shows how those quantities become totals by finish, sheet, and material. If you’re following a recalibration, `recalibrate.js` is where the measurements are recalculated from the geometry.

| Module | Where to look |
| --- | --- |
| `constants.js` | IDs, the render baseline, palettes, and measurement roles |
| `num.js` | Rounding and the rules for distinguishing numeric values from missing ones |
| `geometry.js` | Ring areas and perimeters, run lengths, and interior voids |
| `units.js` | Imperial and metric conversion at the boundaries. The engine works in feet internally. |
| `scale.js` | Standard scales and scale input from drawing notes, calibration, or imported metadata |
| `model.js` | Record shapes, their documented rules, and the guards that check them |
| `pricing.js` | Calculating quantities by role and resolving the height used for a wall |
| `recalibrate.js` | Remeasuring a sheet after its scale changes |
| `rollup.js` | Totals by condition and sheet, material quantities, and the line-by-line breakdown |
| `multiplier.js` | Applying a condition’s multiplier |
| `document.js` | Building, parsing, migrating, and repairing saved projects |
| `editing.js` | Copy, paste, duplicate, set or clear a wall height, reassign a measurement, and undo a cut-out |
| `exportCsv.js` | The CSV files an estimator can hand to purchasing |
| `api.js` | Session state and the named operations exposed through the API |

## Terms you’ll see in the code

- **Condition** means a finish or scope, such as painted walls or plank flooring. It holds defaults for its measurements and settings such as waste and multipliers.
- **Measurement**, called a *shape* in the code, is one traced item with one role.
- **Role** tells the engine how to measure the trace. The supported roles are `floor_area`, `deduct`, `surface_area` (a wall), `linear`, and `count`.
- **Sheet** is a drawing page with its own scale.
- **`feet_per_px`** is the number of real-world feet represented by one image pixel at `RENDER_SCALE`.
- **`verts_norm`** holds the vertices as coordinates from 0 to 1 within the sheet. Recalibrating the sheet changes the quantities while those coordinates stay in place.
- **`computed`** holds the cached quantities calculated from the geometry, sheet scale, and any inputs the role requires. For a wall, that includes its effective height.
- **Cut-out** is a deduction that becomes a void in the floor’s geometry. It keeps a snapshot of the floor before the cut so the original can be restored later.
