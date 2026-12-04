import { test } from "node:test";
import assert from "node:assert/strict";
import {
  automaticOptions,
  chineseFareLabel,
  fareFamilies,
  groupOptions,
  isGroupFare,
  routes,
} from "./fare-candidates.mjs";
import { fares } from "./fare.mjs";
import { recommendPlanning } from "./total-plan.mjs";

test("undecided routes offer distinct roundtrip point totals with Chinese cabin names", () => {
  assert.ok(!fareFamilies.some((f) => f.id === "G"));
  assert.deepEqual(automaticOptions("unknown"), []);
  for (const { id, label, sourceLabel, sourceUrl } of routes) {
    const offers = automaticOptions(id);
    assert.ok(sourceLabel && sourceUrl && label && offers.length > 1);
    assert.deepEqual(
      offers.map((o) => o.points),
      [...new Set(offers.map((o) => o.points))].sort((a, b) => a - b),
    );
    assert.ok(
      offers.every((o) => !/[A-Za-z]|團體/.test(o.label) && o.price === null),
    );
  }
  assert.deepEqual(
    automaticOptions("NRT").find((o) => o.points === 48),
    {
      label: "經濟艙靈活／豪華經濟艙基本",
      points: 48,
      price: null,
    },
  );
  assert.equal(
    automaticOptions("FRA").find((o) => o.label === "商務艙標準").points,
    250,
  );
  assert.ok(
    automaticOptions("SIN").every((o) => !o.label.includes("豪華經濟艙")),
  );
});

test("distinct old codes and classes collapse by score, keeping the lowest actual offer and original IDs", () => {
  const fare = (id, code, points, price) => ({
    id,
    label: fares.find((f) => f.code === code).label,
    points,
    price,
  });
  const options = [
    fare("lowest", "M", 48, 0),
    fare("higher", "E", 48, 10000),
    fare("unknown", "B", 48, null),
    fare("group", "G", 10, 1),
  ];
  assert.equal(chineseFareLabel(options[0].label), "經濟艙靈活");
  assert.equal(chineseFareLabel("我找到的優惠票"), "我找到的優惠票");
  assert.ok(isGroupFare(options[3].label));
  assert.ok(isGroupFare("去程 R／回程 G"));
  assert.equal(
    chineseFareLabel("去程 A／回程 U"),
    "去程豪華經濟艙標準／回程豪華經濟艙靈活",
  );
  assert.equal(chineseFareLabel("去程 R／回程 Q"), "經濟艙基本");
  const groups = groupOptions(options);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, "lowest");
  assert.equal(groups[0].label, "經濟艙靈活／豪華經濟艙基本");
  assert.equal(groups[0].price, 0);
  assert.deepEqual(groups[0].ids, ["lowest", "higher", "unknown"]);
  assert.equal(options.length, 4);
});

const now = "2026-12";
const offer = (id, points, price = null) => ({ id, label: id, points, price });
const plan = (id, month, required, ...options) => ({
  id,
  month,
  required,
  options,
});
const input = (points, plans, month = now) => ({
  tier: "dynasty",
  mode: "upgrade",
  records: [{ kind: "past", points, month }],
  plans,
});

test("no-price plans select the smallest sufficient fares, and never present a synthetic ticket price", () => {
  const trip = plan(
    "tokyo",
    "2027-01",
    true,
    ...automaticOptions("NRT").map((o) => ({ ...o, id: "fare" + o.points })),
  );
  const s = input(315, [trip]);
  const rec = recommendPlanning(s, now);
  assert.deepEqual(
    [rec.basis, rec.cost, rec.earliest],
    ["points", null, trip.month],
  );
  assert.deepEqual(rec.picks, [{ planId: "tokyo", optionId: "fare48" }]);
  assert.deepEqual(
    trip.options.map((o) => o.price),
    trip.options.map(() => null),
  );
  assert.equal(
    recommendPlanning(input(0, [trip]), now).picks[0].optionId,
    "fare86",
  );
});

test("required, optional, and expired points are considered together", () => {
  const a = plan("a", "2027-01", true, offer("small", 36), offer("large", 52));
  const b = plan("b", "2027-04", false, offer("extra", 24));
  const expired = recommendPlanning(input(310, [a, b], "2026-02"), now);
  assert.ok(expired.reached);
  assert.deepEqual(
    expired.picks.map((p) => p.optionId),
    ["large"],
  );
  const enough = recommendPlanning(
    input(360, [{ ...a, required: false }, b]),
    now,
  );
  assert.deepEqual(enough.picks, []);
});

test("partial prices use real quotes for attainable goals and point advice when an unpriced ticket can do better", () => {
  const p = plan(
    "mixed",
    "2027-01",
    true,
    offer("cheap", 38, 3000),
    offer("high", 75),
  );
  const priced = recommendPlanning(input(325, [p]), now);
  assert.deepEqual(
    [priced.basis, priced.cost, priced.incomplete],
    ["price", 3000, true],
  );
  const points = recommendPlanning(input(310, [p]), now);
  assert.deepEqual(
    [points.basis, points.cost, points.picks[0].optionId, points.earliest],
    ["points", null, "high", "2027-01"],
  );
  const closest = recommendPlanning(input(1, [p]), now);
  assert.equal(closest.basis, "points");
  assert.equal(closest.peak, 76);
});

test("existing group tickets cannot become the suggested fare", () => {
  const group = {
    ...offer("old", 500, 1),
    label: fares.find((f) => f.code === "G").label,
  };
  const trip = plan("trip", now, true, offer("single", 36), group);
  assert.equal(
    recommendPlanning(input(100, [trip]), now).picks[0].optionId,
    "single",
  );
  assert.equal(
    recommendPlanning(input(100, [{ ...trip, options: [group] }]), now).reason,
    "no-options",
  );
});
