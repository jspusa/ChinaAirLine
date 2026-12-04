import { test } from "node:test";
import assert from "node:assert/strict";
import { forecast, recommend, recommendPlanning } from "./total-plan.mjs";
import { monthlyCredits } from "./trip-credit.mjs";

const now = "2026-12";
const state = (records = [], plans = [], extra = {}) => ({
  tier: "dynasty",
  mode: "upgrade",
  memberStart: "",
  memberEnd: "",
  records,
  plans,
  ...extra,
});
const record = (month, points, kind = "past") => ({
  month,
  points,
  kind,
  own: 0,
  date: month + "-01",
});
const quote = (id, points, price) => ({ id, label: id, points, price });
const trip = (id, month, required, ...options) => ({
  id,
  name: id,
  month,
  required,
  options,
});

test("calendar-month totals exclude last December, stale booked, and future actuals; today earned differs from forecast", () => {
  const f = forecast(
    state([
      record("2025-12", 999),
      record("2026-01", 120),
      record(now, 200),
      record(now, 40, "booked"),
      record("2026-11", 88, "booked"),
      record("2027-01", 999),
    ]),
    now,
  );
  assert.equal(f.current, 320);
  assert.equal(f.earliest, now);
  assert.equal(f.peak, 360);
  assert.equal(f.trajectory[1].total, 240);
  assert.equal(f.trajectory.at(-1).total, 0);
  assert.equal(f.trajectory.length, 13);
});
test("earned, booked and one recommended fare per plan share one rolling window", () => {
  const s = state(
    [
      record("2026-01", 150),
      record(now, 170),
      record("2027-01", 120, "booked"),
    ],
    [
      trip("trip", "2027-02", true, quote("a", 40, 100), quote("b", 75, 120)),
      trip("other", "2027-01", false, quote("unused", 99, 550)),
    ],
  );
  const chosen = [{ planId: "trip", optionId: "b" }];
  const projection = forecast(s, now, chosen);
  const amounts = (row) => [row.earned, row.booked, row.planned, row.total];
  assert.deepEqual(projection.trajectory.slice(0, 3).map(amounts), [
    [320, 0, 0, 320],
    [170, 120, 0, 290],
    [170, 120, 75, 365],
  ]);
  assert.equal(projection.earliest, "2027-02");
  assert.equal(projection.peakMonth, "2027-02");
  assert.equal(forecast(s, now).trajectory[2].total, 290);
  s.plans = [];
  s.records.push(record("2027-02", 75, "booked"));
  assert.deepEqual(
    amounts(forecast(s, now, chosen).trajectory[2]),
    [170, 195, 0, 365],
  );
});
test("projection respects renewal month bounds and keeps full current term earnings", () => {
  const s = state(
    [
      record("2025-01", 999),
      record("2025-03", 575),
      record("2027-02", 5, "booked"),
    ],
    [],
    {
      tier: "gold",
      mode: "renew",
      memberStart: "2025-02-01",
      memberEnd: "2027-02-28",
    },
  );
  assert.equal(forecast(s, now).earliest, "2027-02");
  assert.equal(forecast(s, now).current, 575);
  assert.equal(
    forecast({ ...s, memberStart: "" }, now).reason,
    "membership-dates",
  );
  assert.equal(
    forecast({ ...s, memberEnd: "2027-03-31" }, now).reason,
    "membership-range",
  );
  assert.equal(
    forecast({ ...s, memberStart: "2024-04", memberEnd: "2026-04" }, now)
      .reason,
    "membership-ended",
  );
});
test("minimum cash full booking package may cost less by buying more points on an already required trip", () => {
  const plans = [
    trip(
      "required",
      "2027-01",
      true,
      quote("basic", 75, 8000),
      quote("flex", 120, 10000),
    ),
    trip("extra", "2027-02", false, quote("extra-basic", 50, 5000)),
  ];
  const r = recommend(state([record("2026-05", 250)], plans), now);
  assert.equal(r.cost, 10000);
  assert.equal(r.earliest, "2027-01");
  assert.deepEqual(r.picks, [{ planId: "required", optionId: "flex" }]);
});
test("expired points prevent a false cheapest attainment and dated combinations are exclusive", () => {
  const plans = [
    trip("p", "2027-02", true, quote("p1", 70, 100), quote("p2", 80, 500)),
    trip("q", "2027-03", false, quote("q1", 40, 150)),
  ];
  const r = recommend(
    state([record("2026-01", 290), record("2026-03", 20)], plans),
    now,
  );
  assert.equal(r.reached, false);
  assert.equal(r.peak, 310);
  assert.equal(r.cost, 100);
  assert.deepEqual(r.picks, [{ planId: "p", optionId: "p1" }]);
});
test("first attainment may precede departures of other required trips, all fares still counted", () => {
  const s = state(
    [record("2026-02", 325)],
    [
      trip("now", now, false, quote("opt", 35, 300)),
      trip(
        "late",
        "2027-10",
        true,
        quote("bargain", 15, 700),
        quote("plus", 90, 1500),
      ),
    ],
    { memberEnd: "2027-02-28" },
  );
  const r = recommend(s, now);
  assert.equal(r.cost, 1000);
  assert.equal(r.earliest, now);
  assert.deepEqual(
    r.picks.map((x) => x.optionId),
    ["opt", "bargain"],
  );
});
test("if unattainable compare peak then price; same-cost attainment chooses earlier month", () => {
  const s = state(
    [],
    [
      trip("one", "2027-02", true, quote("a", 50, 40), quote("b", 50, 15)),
      trip("two", "2027-04", false, quote("c", 20, 10)),
    ],
  );
  const r = recommend(s, now);
  assert.deepEqual([r.peak, r.gap, r.cost], [70, 290, 25]);
  const tie = recommend(
    state(
      [record(now, 325)],
      [
        trip("late", "2027-04", false, quote("l", 35, 300)),
        trip("early", "2027-01", false, quote("e", 35, 300)),
      ],
    ),
    now,
  );
  assert.equal(tie.earliest, "2027-01");
  assert.deepEqual(
    tie.picks.map((x) => x.optionId),
    ["e"],
  );
});
test("missing quotes never become free; optional trips can be skipped and true zero-price options count", () => {
  const plan = trip(
    "partial",
    "2027-02",
    true,
    quote("unknown", 360, null),
    quote("deal", 160, 0),
  );
  const r = recommend(state([record(now, 200)], [plan]), now);
  assert.ok(r.incomplete);
  assert.equal(r.cost, 0);
  assert.ok(r.reached);
  assert.equal(r.picks[0].optionId, "deal");
  assert.equal(
    recommend(
      state([], [trip("missing", now, true, quote("a", 360, null))]),
      now,
    ).reason,
    "missing-prices",
  );
  const skip = recommend(
    state([record(now, 360)], [trip("skip", now, false, quote("a", 1, 5000))]),
    now,
  );
  assert.equal(skip.cost, 0);
  assert.deepEqual(skip.picks, []);
});
test("weighted itinerary solutions agree with an exhaustive small portfolio comparison", () => {
  let seed = 1234678;
  const rng = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  for (let trial = 0; trial < 40; trial++) {
    const months = ["2026-12", "2027-01", "2027-03", "2027-08", "2027-12"];
    const hist = [
      record("2026-03", rng(200)),
      record("2026-10", rng(150)),
      record("2027-02", rng(70), "booked"),
    ];
    const plans = Array.from({ length: 5 }, (_, i) =>
      trip(
        "p" + i,
        months[rng(months.length)],
        rng(2) === 1,
        quote("a" + i, rng(80), rng(6) * 50),
        quote("b" + i, rng(110), rng(6) * 50),
      ),
    );
    const actual = recommend(state(hist, plans), now);
    const choices = [];
    const visit = (i, add, cost) => {
      if (i === plans.length) {
        const f = forecast(state([...hist, ...add]), now);
        choices.push({ cost, earliest: f.earliest, peak: f.peak });
        return;
      }
      const p = plans[i];
      if (!p.required) visit(i + 1, add, cost);
      for (const o of p.options)
        visit(
          i + 1,
          [...add, record(p.month, o.points, "booked")],
          cost + o.price,
        );
    };
    visit(0, [], 0);
    const relevant = choices.filter((c) => c.earliest);
    if (relevant.length) {
      relevant.sort(
        (a, b) => a.cost - b.cost || a.earliest.localeCompare(b.earliest),
      );
      assert.deepEqual(
        [actual.cost, actual.earliest],
        [relevant[0].cost, relevant[0].earliest],
      );
    } else {
      choices.sort((a, b) => b.peak - a.peak || a.cost - b.cost);
      assert.deepEqual(
        [actual.peak, actual.cost],
        [choices[0].peak, choices[0].cost],
      );
    }
  }
});

test("oversized comparison returns a complexity notice instead of an unproven cheap result", () => {
  const plans = Array.from({ length: 40 }, (_, i) =>
    trip(
      "p" + i,
      now,
      true,
      ...Array.from({ length: 80 }, (_, j) => quote(i + "-" + j, j, 100 + j)),
    ),
  );
  const r = recommend(
    state([], plans, {
      tier: "paragon",
      mode: "renew",
      memberStart: "2026-01",
      memberEnd: "2027-12",
    }),
    now,
  );
  assert.equal(r.reason, "too-complex");
  assert.equal(r.cost, null);
  assert.deepEqual(r.picks, []);
});

test("a two-month plan credits only the outbound before the return and expires each leg separately", () => {
  const option = { ...quote("flex", 190, 64000), outboundPoints: 90 };
  const plan = { ...trip("trip", now, true, option), returnMonth: "2027-01" };
  const s = state([record("2026-01", 170)], [plan]);
  const picks = [{ planId: "trip", optionId: "flex" }];
  const f = forecast(s, now, picks);
  assert.deepEqual(
    f.trajectory.slice(0, 2).map((r) => [r.planned, r.total]),
    [
      [90, 260],
      [190, 190],
    ],
  );
  assert.equal(f.trajectory.at(-1).planned, 100);
  const result = recommend(s, now);
  assert.deepEqual(
    [result.reached, result.peak, result.peakMonth],
    [false, 260, now],
  );
});
test("orientation affects attaining a goal before old points expire at the return", () => {
  const lowOut = { ...quote("early90", 190, 15000), outboundPoints: 90 };
  const highOut = { ...quote("early100", 190, 19000), outboundPoints: 100 };
  const plan = {
    ...trip("yvr", "2027-01", true, lowOut, highOut),
    returnMonth: "2027-02",
  };
  const s = state([record("2026-02", 265)], [plan]);
  for (const priceBasis of [true, false]) {
    if (!priceBasis)
      plan.options = plan.options.map((o) => ({ ...o, price: null }));
    const r = recommendPlanning(s, now);
    assert.deepEqual(
      [r.picks[0]?.optionId, r.earliest, r.peak],
      ["early100", "2027-01", 365],
    );
    assert.equal(r.cost, priceBasis ? 19000 : null);
  }
});
test("a return can qualify in the second month, including when its unposted outbound is already past", () => {
  const plan = {
    ...trip("return", "2026-11", true, {
      ...quote("fare", 190, 1234),
      outboundPoints: 90,
    }),
    returnMonth: "2027-01",
  };
  const s = state([record(now, 265)], [plan]);
  const r = recommendPlanning(s, now);
  assert.deepEqual(
    [r.reached, r.earliest, r.peak, r.cost],
    [true, "2027-01", 365, 1234],
  );
  const f = forecast(s, now, r.picks);
  assert.deepEqual(
    f.trajectory.slice(0, 2).map((row) => row.planned),
    [0, 100],
  );
  plan.month = now;
  s.records = [record(now, 200)];
  assert.equal(recommendPlanning(s, now).earliest, "2027-01");
  // The second leg after the member's term cannot make an earlier upgrade.
  s.memberEnd = "2026-12-31";
  assert.deepEqual(
    [recommendPlanning(s, now).peak, recommendPlanning(s, now).reached],
    [290, false],
  );
});

test("same-month legacy totals stay intact and cross-month trips require an explicit split", () => {
  const opt = quote("historical", 155, 1000);
  assert.deepEqual(monthlyCredits({ month: now }, opt), [
    { month: now, points: 155 },
  ]);
  const plan = { month: now, returnMonth: "2027-01" };
  for (const invalid of [undefined, -1, 156, 0.5])
    assert.throws(
      () => monthlyCredits(plan, { ...opt, outboundPoints: invalid }),
      /積分/,
    );
  assert.deepEqual(monthlyCredits(plan, { ...opt, outboundPoints: 0 }), [
    { month: now, points: 0 },
    { month: "2027-01", points: 155 },
  ]);
  assert.throws(
    () => monthlyCredits({ month: "2027-02", returnMonth: "2027-01" }, opt),
    /月份/,
  );
});
test("split-fare optimizer agrees with exhaustive monthly ledgers across both price and point objectives", () => {
  let seed = 9243632;
  const random = (max) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * max);
  };
  const month = (offset) =>
    new Date(Date.UTC(2026, 11 + offset, 1)).toISOString().slice(0, 7);
  for (let trial = 0; trial < 64; trial++) {
    const unpriced = trial % 2 === 0;
    const earned = [
      { offset: -10, points: random(210) },
      { offset: -2, points: random(180) },
    ];
    const booked = [{ offset: 3, points: random(60) }];
    const r = [
      ...earned.map((x) => record(month(x.offset), x.points)),
      ...booked.map((x) => record(month(x.offset), x.points, "booked")),
    ];
    const trips = Array.from({ length: 4 }, (_, i) => {
      const first = random(12) - 1;
      const last = first + 1 + random(4);
      const options = Array.from({ length: 2 }, (_, j) => {
        const outboundPoints = 10 + random(9) * 10;
        return {
          ...quote(
            i + "-" + j,
            outboundPoints + 10 + random(8) * 10,
            unpriced ? null : random(8) * 300,
          ),
          outboundPoints,
        };
      });
      return {
        ...trip("trip" + i, month(first), random(2) === 1, ...options),
        returnMonth: month(last),
        first,
        last,
      };
    });
    let expected = null;
    function visit(i, credits, cost) {
      if (i < trips.length) {
        const plan = trips[i];
        if (!plan.required) visit(i + 1, credits, cost);
        for (const o of plan.options) {
          const legs = [
            { offset: plan.first, points: o.outboundPoints },
            { offset: plan.last, points: o.points - o.outboundPoints },
          ];
          visit(
            i + 1,
            [...credits, ...legs.filter((x) => x.offset >= 0)],
            cost + (unpriced ? o.points : o.price),
          );
        }
        return;
      }
      const rows = [...earned, ...booked, ...credits];
      const totals = Array.from({ length: 13 }, (_, end) =>
        rows.reduce(
          (sum, row) =>
            sum +
            (end - 11 <= row.offset && row.offset <= end ? row.points : 0),
          0,
        ),
      );
      const earliest = totals.findIndex((total) => total >= 360);
      const peak = Math.max(...totals);
      const rank = earliest < 0 ? [1, -peak, cost] : [0, cost, earliest];
      const difference = expected
        ? rank.findIndex((n, j) => n !== expected.rank[j])
        : -1;
      if (
        !expected ||
        (difference >= 0 && rank[difference] < expected.rank[difference])
      )
        expected = { rank, cost, earliest, peak };
    }
    visit(0, [], 0);
    const actual = recommendPlanning(state(r, trips), now);
    const byId = new Map(trips.flatMap((p) => p.options.map((o) => [o.id, o])));
    const actualCost = unpriced
      ? actual.picks.reduce((sum, p) => sum + byId.get(p.optionId).points, 0)
      : actual.cost;
    assert.equal(actualCost, expected.cost);
    assert.equal(
      actual.earliest,
      expected.earliest < 0 ? null : month(expected.earliest),
    );
    if (!actual.reached) assert.equal(actual.peak, expected.peak);
  }
});
