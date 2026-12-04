import { test } from "node:test";
import assert from "node:assert/strict";
import { formatGoalPercent } from "./forecast-chart.mjs";

test("monthly chart and goal meter report the same precision without early qualification", () => {
  assert.equal(formatGoalPercent(198, 1400), "14.1%");
  assert.equal(formatGoalPercent(1390, 1400), "99.3%");
  assert.equal(formatGoalPercent(9999, 10000), "99.9%");
  assert.equal(formatGoalPercent(1, 2000), "<0.1%");
  assert.equal(formatGoalPercent(0, 1400), "0%");
  assert.equal(formatGoalPercent(1400, 1400), "100%");
  assert.equal(formatGoalPercent(1425, 1400), "101.8%");
  assert.equal(formatGoalPercent(0, null), "—");
});
