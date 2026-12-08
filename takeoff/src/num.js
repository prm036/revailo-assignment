// Leaf numeric helpers -- import nothing, so anything may import from here
// without creating a cycle.

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Guarded display formatter: a missing/non-numeric value renders "0". */
export const num = (v, d = 1) =>
  (Number(v) || 0).toLocaleString("en-US", { maximumFractionDigits: d });

/** True for a value that is a real, finite number (0 included). */
export const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Coerce a stored field to a number, or `null` when the field is ABSENT.
 * `null`, `undefined`, `""` and a blank string are absence; a number or a
 * numeric string is returned only when it lands on a finite number. Anything
 * else (a boolean, an array, an object) is not a number at all and reads as
 * absent -- `Number(" ")`, `Number(false)` and `Number([])` are all 0, and a
 * stored field that is not a number must never become a measured zero.
 */
export function numOrNull(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
