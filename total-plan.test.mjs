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

const fit = (s, preferences = {}) =>
  recommendPlanning(s, now, { strategy: "fit", ...preferences });
const price = (s, preferences = {}) =>
  recommendPlanning(s, now, { strategy: "price", ...preferences });

test("fit minimizes the first qualifying surplus while the quoted strategy minimizes cash", () => {
  const s = state(
    [record(now, 310)],
    [
      trip(
        "trip",
        "2027-01",
        true,
        quote("base", 10, 12000),
        quote("match", 50, null),
        quote("promotion", 90, 0),
      ),
    ],
  );
  const r = fit(s);
  assert.deepEqual(
    [r.picks[0].optionId, r.earliest, r.fitMonth, r.fitExcess, r.cost],
    ["match", "2027-01", "2027-01", 0, null],
  );
  assert.deepEqual(
    [price(s).picks[0].optionId, price(s).cost],
    ["promotion", 0],
  );
});

test("fit respects the first qualifying month even when later expiry would mask surplus", () => {
  const offer = (id, total, outbound, cash = null) => ({
    ...quote(id, total, cash),
    outboundPoints: outbound,
  });
  const p = {
    ...trip(
      "trip",
      "2027-01",
      true,
      offer("basic", 10, 5),
      offer("front-loaded", 100, 100, 0),
      offer("mid", 80, 80),
    ),
    returnMonth: "2027-02",
  };
  const s = state([record("2026-02", 40), record(now, 260)], [p]);
  assert.deepEqual([fit(s).picks[0].optionId, fit(s).fitExcess], ["mid", 20]);
  // The outbound on the alternative fare stays below target, so its return is a genuine exact match.
  p.options.push(offer("back-loaded", 100, 20, 30));
  const r = fit(s);
  assert.deepEqual(
    [r.picks[0].optionId, r.fitMonth, r.fitExcess],
    ["back-loaded", "2027-02", 0],
  );
});

test("required basic fares suffice without an upgrade or optional trip after older points expire", () => {
  const s = state(
    [record("2026-02", 60), record(now, 300)],
    [
      trip(
        "required",
        "2027-01",
        true,
        quote("basic", 30, null),
        quote("upgrade", 60, 100),
      ),
      trip("optional", "2027-02", false, quote("boost", 30, 0)),
    ],
  );
  const r = fit(s);
  assert.deepEqual(r.picks, [{ planId: "required", optionId: "basic" }]);
  assert.deepEqual([r.fitMonth, r.fitExcess, r.cost], [now, 0, null]);
  s.records[0].points += 10;
  assert.deepEqual([fit(s).picks[0].optionId, fit(s).fitExcess], ["basic", 10]);
});

test("unreachable goals keep only basic required fares or the cheapest entered required quotes", () => {
  const s = state(
    [record(now, 100)],
    [
      trip(
        "required",
        "2027-01",
        true,
        quote("basic", 10, 80),
        quote("discount", 20, 20),
        quote("highest", 100, 99),
      ),
      trip("optional", "2027-02", false, quote("extra", 80, 0)),
    ],
  );
  assert.deepEqual(
    [fit(s).picks, fit(s).gap, fit(s).fitMonth],
    [[{ planId: "required", optionId: "basic" }], 250, null],
  );
  assert.deepEqual(
    [price(s).picks, price(s).gap, price(s).cost],
    [[{ planId: "required", optionId: "discount" }], 240, 20],
  );
});

test("both strategies obey hidden cabin settings on stored trips without losing original quotes", () => {
  const opts = [
    { ...quote("business", 50, 0), label: "商務艙靈活 J" },
    { ...quote("rare", 60, 0), label: "經濟艙特惠 L" },
    { ...quote("visible", 70, 10), label: "商務艙基本 D" },
  ];
  const s = state([record(now, 310)], [trip("required", now, true, ...opts)]);
  const prefs = { hideBusinessExceptD: true, hideEconomyL: true };
  for (const advise of [fit, price]) {
    const r = advise(s, prefs);
    assert.deepEqual(r.picks, [{ planId: "required", optionId: "visible" }]);
    assert.equal(r.cost, 10);
    assert.equal(
      advise(state([], [trip("hidden", now, true, opts[0])]), prefs).reason,
      "no-options",
    );
    assert.equal(
      advise(state([], [trip("hidden", now, false, opts[0])]), prefs).reason,
      "no-plans",
    );
  }
  assert.equal(fit(s).picks[0].optionId, "business");
  assert.equal(s.plans[0].options.length, 3);
});

test("first-qualification fit and selected fare effort agree with exhaustive cross-month combinations", () => {
  let seed = 21008;
  const random = (max) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * max);
  };
  const month = (offset) =>
    new Date(Date.UTC(2026, 11 + offset, 1)).toISOString().slice(0, 7);
  const rank = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  };
  for (let trial = 0; trial < 120; trial++) {
    const s = state([
      record(month(-10), random(110)),
      record(month(-8), random(100)),
      record(now, 60 + random(145)),
      record(month(3), random(80), "booked"),
    ]);
    for (let i = 0; i < 4; i++) {
      const out = random(7),
        back = out + random(4);
      const options = Array.from({ length: 2 }, (_, k) => {
        const first = random(10) * 5,
          second = random(10) * 5;
        return {
          ...quote(
            "fare" + k,
            first + second,
            random(3) === 0 ? null : random(6) * 10,
          ),
          outboundPoints: first,
        };
      });
      s.plans.push({
        ...trip("p" + i, month(out), random(3) !== 0, ...options),
        returnMonth: month(back),
      });
    }
    const required = s.plans.filter((p) => p.required);
    const minimumPoints = required.reduce(
      (n, p) => n + Math.min(...p.options.map((o) => o.points)),
      0,
    );
    const choices = [];
    const visit = (idx, picks, points, missing, cash) => {
      if (idx === s.plans.length) {
        const f = forecast(s, now, picks);
        const i = f.trajectory.findIndex((r) => r.qualified);
        if (i >= 0)
          choices.push([
            f.trajectory[i].total - f.target,
            points,
            picks.length,
            missing,
            missing ? 0 : cash,
            i,
          ]);
        return;
      }
      const p = s.plans[idx];
      if (!p.required) visit(idx + 1, picks, points, missing, cash);
      for (const o of p.options)
        visit(
          idx + 1,
          [...picks, { planId: p.id, optionId: o.id }],
          points + o.points,
          missing + Number(o.price === null),
          cash + (o.price ?? 0),
        );
    };
    visit(0, [], 0, 0, 0);
    const r = fit(s);
    assert.equal(r.reason, null, "portfolio " + trial);
    const picked = r.picks.map((p) =>
      s.plans
        .find((plan) => plan.id === p.planId)
        .options.find((o) => o.id === p.optionId),
    );
    const points = picked.reduce((n, o) => n + o.points, 0);
    const f = forecast(s, now, r.picks);
    assert.equal(r.reached, choices.length > 0);
    assert.equal(r.gap, Math.max(0, f.target - f.peak));
    if (!r.reached) {
      assert.deepEqual(
        [points, picked.length],
        [minimumPoints, required.length],
      );
      continue;
    }
    const basic = choices.filter(
      (c) => c[1] === minimumPoints && c[2] === required.length,
    );
    const expected = (basic.length ? basic : choices).sort(rank)[0];
    assert.deepEqual(
      [
        r.fitExcess,
        points,
        picked.length,
        picked.filter((o) => o.price === null).length,
        r.cost ?? 0,
        f.trajectory.findIndex((row) => row.month === r.fitMonth),
      ],
      expected,
      "portfolio " + trial,
    );
  }
});

test("earned and booked alone can qualify when all optional quotes are unpriced or hidden", () => {
  const q = { ...quote("unpriced", 100, null), label: "商務艙標準 C" };
  const s = state(
    [record(now, 300), record("2027-01", 60, "booked")],
    [trip("optional", "2027-02", false, q)],
  );
  for (const advise of [price, fit]) {
    for (const hideBusinessExceptD of [true, false]) {
      const r = advise(s, { hideBusinessExceptD });
      assert.deepEqual(
        [r.reason, r.reached, r.earliest, r.picks, r.cost],
        [null, true, "2027-01", [], 0],
      );
    }
  }
  s.plans[0].required = true;
  assert.equal(price(s).reason, "missing-prices");
  assert.equal(price(s, { hideBusinessExceptD: true }).reason, "no-options");
});

const cabin = (s, strategy, preferences = {}) =>
  recommendPlanning(s, now, {
    strategy,
    hideEconomyL: true,
    hideBusinessExceptD: true,
    ...preferences,
  });
const ids = (r) => r.picks.map((p) => p.optionId);
const cabinOffer = (id, label, points, price = null, outboundPoints) => ({
  ...quote(id, points, price),
  label,
  ...(outboundPoints === undefined ? {} : { outboundPoints }),
});
const autoTrip = (id, month, required, ...options) => ({
  ...trip(id, month, required, ...options),
  cabinMode: "auto",
});

test("business estimates mandatory and optional D even when unreachable, then skips unneeded optional trips", () => {
  const s = state(
    [record(now, 100), record("2027-01", 30, "booked")],
    [
      autoTrip(
        "mandatory",
        "2027-01",
        true,
        cabinOffer("r", "R", 55, 1),
        cabinOffer("firstD", "D", 100, 300),
      ),
      autoTrip(
        "optional",
        "2027-02",
        false,
        cabinOffer("premium", "W", 110, 0),
        cabinOffer("otherD", "D", 80, 100),
      ),
    ],
  );
  let r = cabin(s, "mixed");
  assert.deepEqual(
    [r.effectiveStrategy, r.mixedAvailable, r.reached, r.peak, r.gap, ids(r)],
    ["business", false, false, 310, 50, ["firstD", "otherD"]],
  );
  s.records[0].points = 230;
  r = cabin(s, "business");
  assert.deepEqual(
    [r.effectiveStrategy, r.mixedAvailable, r.reached, r.earliest, ids(r)],
    ["business", true, true, "2027-01", ["firstD"]],
  );
  s.plans.forEach((p) => (p.required = false));
  s.records[0].points = 330;
  r = cabin(s, "business");
  assert.deepEqual([r.reached, r.earliest, ids(r)], [true, "2027-01", []]);
});

test("only actual D/D and recorded points unlock mixed, with expiry and return credits by month", () => {
  const p = {
    ...autoTrip(
      "west",
      "2027-01",
      true,
      cabinOffer("premium", "A", 140, 0, 120),
      cabinOffer("d", "D", 120, 90, 60),
    ),
    returnMonth: "2027-02",
  };
  const s = state(
    [record("2026-02", 210), record(now, 70), record("2027-01", 10, "booked")],
    [p],
  );
  const locked = cabin(s, "mixed");
  assert.deepEqual(
    [locked.mixedAvailable, locked.effectiveStrategy, locked.peak, ids(locked)],
    [false, "business", 350, ["d"]],
  );
  s.records[2].points = 20;
  const unlocked = cabin(s, "mixed");
  assert.deepEqual(
    [
      unlocked.mixedAvailable,
      unlocked.effectiveStrategy,
      unlocked.earliest,
      unlocked.fitExcess,
      ids(unlocked),
    ],
    [true, "mixed", "2027-01", 0, ["d"]],
  );
  const row = forecast(s, now, unlocked.picks).trajectory;
  assert.deepEqual(
    [row[1].planned, row[2].planned, row[2].earned],
    [60, 120, 70],
  );
});

test("fixed non-D and personal scores remain projected without qualifying as all-business proof", () => {
  const s = state(
    [record(now, 200)],
    [
      trip("manual", "2027-01", true, cabinOffer("score", "我的固定積分", 70)),
      {
        ...autoTrip(
          "pinned",
          "2027-01",
          true,
          cabinOffer("qD", "去程經濟艙基本 Q、回程商務艙基本 D", 90),
          cabinOffer("qA", "去程經濟艙基本 Q、回程豪華經濟艙標準 A", 65),
        ),
        legSelection: { outbound: "Q", inbound: "" },
      },
    ],
  );
  const advis = cabin(s, "mixed");
  assert.deepEqual(
    [advis.reached, advis.mixedAvailable, advis.effectiveStrategy, ids(advis)],
    [true, false, "business", ["score", "qD"]],
  );
  s.plans.push(
    autoTrip("unrelated", "2027-02", false, cabinOffer("realD", "D", 160)),
  );
  assert.equal(cabin(s, "mixed").mixedAvailable, true);
  // A manual required entry with several unknown candidates cannot supply a D/D benchmark.
  s.plans[0].options.push(cabinOffer("other-score", "另一個待定分數", 120));
  assert.equal(cabin(s, "mixed").mixedAvailable, true);
  s.plans.pop();
  assert.equal(cabin(s, "mixed").mixedAvailable, false);
});

test("economy excludes premium and hidden L, respects a pinned leg and seeks attainable points before considering prices", () => {
  const s = state(
    [record(now, 260)],
    [
      autoTrip(
        "trip",
        "2027-01",
        true,
        cabinOffer("hidden", "L", 100, 2),
        cabinOffer("basic", "Q", 40, 5),
        cabinOffer("flex", "Y", 80, 800),
        cabinOffer("premium", "U", 100, 0),
        cabinOffer("business", "D", 120, 10),
      ),
    ],
  );
  const econ = cabin(s, "economy");
  assert.deepEqual(
    [econ.mixedAvailable, econ.reached, econ.gap, ids(econ)],
    [true, false, 20, ["flex"]],
  );
  assert.deepEqual(ids(cabin(s, "economy", { hideEconomyL: false })), [
    "hidden",
  ]);
  assert.deepEqual(ids(cabin(s, "mixed")), ["premium"]);
  s.plans[0] = {
    ...autoTrip(
      "pinned",
      "2027-03",
      true,
      cabinOffer("ua", "去程豪華經濟艙靈活 U、回程豪華經濟艙標準 A", 100),
      cabinOffer("uq", "去程豪華經濟艙靈活 U、回程經濟艙基本 Q", 75),
      cabinOffer("ud", "去程豪華經濟艙靈活 U、回程商務艙基本 D", 110),
    ),
    legSelection: { outbound: "U", inbound: "" },
  };
  assert.deepEqual(ids(cabin(s, "economy")), ["uq"]);
  assert.deepEqual(ids(cabin(s, "business")), ["ud"]);
  assert.equal(cabin(s, "mixed").mixedAvailable, false);
});

test("cabin strategies do not rank equivalent points by entered prices and narrow grouped labels", () => {
  const s = state(
    [record(now, 280)],
    [
      autoTrip(
        "fare",
        "2027-01",
        true,
        cabinOffer("chosen", "豪華經濟艙靈活 U/W／商務艙基本 D", 80, 200),
        cabinOffer("cheaperD", "D", 80, 0),
        cabinOffer("other", "Y", 60, 50),
      ),
    ],
  );
  for (const strategy of ["business", "mixed"]) {
    const r = cabin(s, strategy);
    assert.deepEqual(
      [r.reached, r.earliest, ids(r)],
      [true, "2027-01", ["chosen"]],
    );
    if (strategy === "business") assert.equal(r.picks[0].label, "商務艙基本 D");
    assert.equal(r.cost, 200);
  }
});

test("one undecided required ticket does not erase other D picks, and reaching never silently switches to a different cabin", () => {
  const unknown = trip(
    "unknown",
    now,
    true,
    cabinOffer("x", "自訂一", 500),
    cabinOffer("y", "自訂二", 800),
  );
  const route = autoTrip(
    "city",
    "2027-01",
    true,
    cabinOffer("exact-economy", "Q", 60),
    cabinOffer("d1", "D", 85),
    cabinOffer("d2", "商務艙基本 D", 100),
  );
  const s = state([record(now, 300)], [unknown, route]);
  const d = cabin(s, "business");
  assert.deepEqual(
    [
      d.reason,
      d.effectiveStrategy,
      d.mixedAvailable,
      d.peak,
      ids(d),
      d.unavailablePlanIds,
    ],
    [null, "business", true, 385, ["d1"], ["unknown"]],
  );
  s.plans = [unknown];
  const unresolved = cabin(s, "business");
  assert.deepEqual(
    [
      unresolved.reason,
      unresolved.mixedAvailable,
      unresolved.unavailablePlanIds,
    ],
    ["no-options", false, ["unknown"]],
  );
  s.plans = [route];
  assert.deepEqual(ids(cabin(s, "business")), ["d1"]);
  assert.deepEqual(ids(cabin(s, "mixed")), ["exact-economy"]);
});

test("single-cabin modes use qualifying required trips before considering optional tickets", () => {
  const s = state(
    [record(now, 300)],
    [
      autoTrip(
        "must",
        "2027-01",
        true,
        cabinOffer("d-low", "D", 30),
        cabinOffer("d-enough", "商務艙基本 D", 80),
        cabinOffer("q-low", "Q", 30),
        cabinOffer("y-enough", "Y", 80),
      ),
      autoTrip(
        "maybe",
        "2027-02",
        false,
        cabinOffer("d-extra", "D", 30),
        cabinOffer("q-extra", "Q", 30),
      ),
    ],
  );
  assert.deepEqual(ids(cabin(s, "business")), ["d-enough"]);
  assert.deepEqual(ids(cabin(s, "economy")), ["y-enough"]);
  const mixed = cabin(s, "mixed");
  assert.deepEqual(
    [mixed.mixedAvailable, mixed.fitExcess, mixed.picks.length],
    [true, 0, 2],
  );
});

test("custom is available with mixed locked, honors a fixed leg and re-fits the other across rolling months", () => {
  const p = {
    ...autoTrip(
      "west",
      "2027-01",
      true,
      cabinOffer("not-my-leg", "D", 180, 900, 90),
      cabinOffer("aq", "去程豪華經濟艙標準 A、回程經濟艙基本 Q", 95, 500, 65),
      cabinOffer("ad", "去程豪華經濟艙標準 A、回程商務艙基本 D", 135, 800, 65),
    ),
    legSelection: { outbound: "A", inbound: "" },
    returnMonth: "2027-02",
  };
  const s = state(
    [record(now, 260), record("2026-02", 13), record("2027-02", 5, "booked")],
    [p],
  );
  let custom = cabin(s, "custom");
  assert.deepEqual(
    [
      custom.mixedAvailable,
      custom.effectiveStrategy,
      custom.earliest,
      custom.fitExcess,
      ids(custom),
    ],
    [false, "custom", "2027-02", 0, ["aq"]],
  );
  assert.deepEqual(
    forecast(s, now, custom.picks)
      .trajectory.slice(1, 3)
      .map((r) => [r.earned, r.booked, r.planned]),
    [
      [273, 0, 65],
      [260, 5, 95],
    ],
  );
  s.records[0].points = 220;
  custom = cabin(s, "custom");
  assert.deepEqual([custom.fitExcess, ids(custom)], [0, ["ad"]]);
  p.legSelection.inbound = "Q";
  custom = cabin(s, "custom");
  assert.deepEqual(
    [custom.reached, custom.gap, ids(custom)],
    [false, 40, ["aq"]],
  );
});

test("custom uses D for each undecided leg if no combination reaches the target, and keeps a manual score", () => {
  const s = state(
    [record(now, 100)],
    [
      autoTrip(
        "west",
        "2027-01",
        true,
        cabinOffer("economy", "Q", 30),
        cabinOffer("premium-or-d", "豪華經濟艙靈活 U/W／商務艙基本 D", 90),
        cabinOffer("higher-premium", "A", 135),
      ),
      trip("manual", "2027-02", true, cabinOffer("mine", "自填的票", 15)),
    ],
  );
  const output = cabin(s, "custom");
  assert.deepEqual(
    [
      output.reached,
      output.peak,
      output.picks.map((p) => p.label),
      ids(output),
    ],
    [false, 205, ["商務艙基本 D", "自填的票"], ["premium-or-d", "mine"]],
  );
  s.records[0].points = 215;
  const reaches = cabin(s, "custom");
  assert.deepEqual(
    [reaches.mixedAvailable, reaches.reached, ids(reaches)],
    [false, true, ["higher-premium", "mine"]],
  );
});
