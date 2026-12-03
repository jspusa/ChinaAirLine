import { test } from "node:test";
import assert from "node:assert/strict";
import { cities, fares, suggestedPoints } from "./fare.mjs";

test("Distinct individual RBDs retain both fare names for mixed-cabin itineraries", () => {
  const rows = Object.fromEntries(fares.map((f) => [f.code, f.label]));
  assert.equal(Object.keys(rows).length, fares.length);
  assert.match(rows.D, /商務艙 基本 \/ Business Basic/);
  assert.match(rows.A, /豪華經濟艙 標準 \/ Premium Economy Standard/);
  assert.match(rows.U, /豪華經濟艙 靈活 \/ Premium Economy Flex/);
  assert.match(rows.Y, /經濟艙 靈活 \/ Economy Flex/);
});

test("Tokyo without a settled airport and route/class pairs without a published figure need manual points", () => {
  assert(cities.some((city) => city.id === "TYO"));
  assert.equal(suggestedPoints("NRT", "M"), 24);
  assert.equal(suggestedPoints("FRA", "C"), 125);
  for (const pair of [
    ["TYO", "M"],
    ["HND", "M"],
    ["HAN", "D"],
    ["SIN", "A"],
    ["XYZ", "!"],
  ]) {
    assert.equal(suggestedPoints(...pair), null);
  }
});
