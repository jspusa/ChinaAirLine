import { test } from "node:test";
import assert from "node:assert/strict";
import {
  automaticOptions,
  chineseFareLabel,
  countries,
  defaultFarePreferences,
  eligibleOptions,
  fareFamilies,
  groupOptions,
  isGroupFare,
  oneWayOptions,
  mixedOptions,
  mixedCatalogOptions,
  visibleFareFamilies,
  strategyOptions,
  routes,
  routesForCountry,
} from "./fare-candidates.mjs";
import { fares } from "./fare.mjs";
import { recommendPlanning } from "./total-plan.mjs";

test("Tokyo defaults to Narita; previously saved airports are available only on their own plan", () => {
  const ids = (country, saved) =>
    routesForCountry(country, saved).map((r) => r.id);
  assert.deepEqual(ids("JP"), ["NRT", "FUK", "KIX", "CTS"]);
  for (const id of ["HND", "TYO"]) {
    assert.deepEqual(new Set(ids("JP", id)), new Set([...ids("JP"), id]));
    assert.deepEqual(ids("US", id), ids("US"));
    assert.ok(oneWayOptions(id).some((option) => option.id === "D"));
  }
  assert.deepEqual(ids(""), []);
});

test("every city belongs to a selectable country and the six US airports use the official route scores", () => {
  const us = routes.filter((route) => route.countryCode === "US");
  assert.deepEqual(us.map(({ id }) => id).sort(), [
    "JFK",
    "LAX",
    "ONT",
    "PHX",
    "SEA",
    "SFO",
  ]);
  for (const route of routes) {
    assert.equal(
      countries.find((country) => country.id === route.countryCode)?.label,
      route.country,
    );
    assert.ok(route.short && route.label.includes(route.short));
    assert.equal(route.sourceLabel, "華航官方積分試算");
    assert.equal(
      route.sourceUrl,
      "https://dynasty-flyer.china-airlines.com/member/mileagecalculator/earn?lang=zh-TW",
    );
  }
  for (const { id, label } of us) {
    assert.ok(label.includes(id));
    assert.equal(
      oneWayOptions(id).find((fare) => fare.id === "D").points,
      id === "JFK" ? 110 : 105,
    );
    assert.equal(
      oneWayOptions(id).find((fare) => fare.id === "L").points,
      id === "JFK" ? 38 : 33,
    );
    assert.equal(
      oneWayOptions(id).find((fare) => fare.id === "J").points,
      id === "JFK" ? 180 : 150,
    );
  }
});

test("official calculator scores include newly published cabins and work for saved Tokyo airports", () => {
  for (const [route, family, points] of [
    ["SIN", "L", 12],
    ["SIN", "E", 24],
    ["SIN", "A", 26],
    ["SIN", "UW", 30],
    ["LHR", "L", 33],
    ["MEL", "L", 18],
    ["SGN", "L", 6],
    ["YVR", "J", 150],
  ]) {
    assert.equal(
      oneWayOptions(route).find((fare) => fare.id === family)?.points,
      points,
    );
  }
  for (const tokyo of ["HND", "TYO"]) {
    assert.deepEqual(oneWayOptions(tokyo), oneWayOptions("NRT"));
  }
});

test("independent visibility preferences filter complete offers before totals are grouped", () => {
  const filtered = visibleFareFamilies(defaultFarePreferences).map(
    ({ id }) => id,
  );
  assert.deepEqual(filtered, ["RQHN", "KVT", "YBM", "E", "A", "UW", "D"]);
  for (const hideBusinessExceptD of [true, false]) {
    for (const hideEconomyL of [true, false]) {
      const prefs = { hideBusinessExceptD, hideEconomyL };
      const visible = oneWayOptions("NRT", prefs);
      for (const id of ["C", "J", "L"]) {
        const hidden = id === "L" ? hideEconomyL : hideBusinessExceptD;
        assert.equal(
          visible.some((fare) => fare.id === id),
          !hidden,
        );
        assert.equal(
          mixedOptions("NRT", "A", id, true, prefs).length,
          hidden ? 0 : 1,
        );
      }
      assert.deepEqual(
        eligibleOptions(automaticOptions("NRT"), prefs),
        automaticOptions("NRT", false, prefs),
      );
      for (const split of [false, true]) {
        const full = mixedCatalogOptions("NRT", "", "", split);
        const actual = eligibleOptions(full, prefs);
        const expected = mixedOptions("NRT", "", "", split, prefs);
        const key = (o) => [o.points, o.outboundPoints].join(":");
        assert.deepEqual(new Set(actual.map(key)), new Set(expected.map(key)));
        assert.ok(
          expected.every((option) =>
            actual.some((candidate) => option.label === candidate.label),
          ),
        );
      }
    }
  }
  assert.deepEqual(
    eligibleOptions(
      mixedCatalogOptions("SEA", "J", "D"),
      defaultFarePreferences,
    ),
    [],
  );
});

test("saved bookings keep quote identities and personally named options through cabin preference switches", () => {
  const labels = [
    "J",
    fares.find((fare) => fare.code === "L").short,
    "去程 C／回程 D",
    "去程豪華經濟艙靈活 U/W、回程經濟艙特惠 L",
    "去程 C 艙 / 回程 D 艙",
    "商務艙標準 C／豪華經濟艙靈活 U/W",
    "專案 C 優惠",
    "去程 A／回程 U",
    "G",
  ];
  const offers = labels.map((label, id) => ({
    id,
    label,
    price: 100 + id,
    points: 55,
    outboundPoints: 18,
  }));
  const seen = eligibleOptions(offers, defaultFarePreferences);
  assert.deepEqual(
    seen.map((offer) => offer.id),
    [5, 6, 7],
  );
  assert.deepEqual(seen[0], { ...offers[5], label: "豪華經濟艙靈活 U/W" });
  assert.deepEqual(
    offers.map((offer) => offer.label),
    labels,
  );
  assert.deepEqual(eligibleOptions(offers, {}), offers.slice(0, -1));
});

test("whole cabin-and-code labels obey preferences without matching personal descriptions", () => {
  const labels = [
    "商務艙 C",
    "經濟艙 L",
    "商務艙 J 艙",
    "商務艙C艙",
    "去程商務艙 D、回程經濟艙 L",
    "商務艙 D",
    "豪華經濟艙 W 艙",
    "經濟艙 LAX",
    "商務艙 C 公司價",
    "經濟艙 C",
    "去程 LAX / 回程 SFO",
    "經濟艙 G",
  ];
  const quotes = labels.map((label, id) => ({
    id,
    label,
    points: 10,
    price: 200,
  }));
  assert.deepEqual(
    eligibleOptions(quotes, defaultFarePreferences),
    quotes.slice(5, 11),
  );
  assert.deepEqual(eligibleOptions(quotes, {}), quotes.slice(0, 11));
});

test("undecided routes offer distinct roundtrip point totals with Chinese cabin names and booking codes", () => {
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
      offers.every(
        (o) =>
          !/[a-z]|團體/.test(o.label) &&
          /[A-Z]/.test(o.label) &&
          o.price === null,
      ),
    );
  }
  assert.deepEqual(
    automaticOptions("NRT").find((o) => o.points === 48),
    {
      label: "經濟艙靈活 Y/B/M／豪華經濟艙基本 E",
      points: 48,
      price: null,
    },
  );
  assert.equal(
    automaticOptions("FRA").find((o) => o.label === "商務艙標準 C").points,
    250,
  );
  assert.equal(
    automaticOptions("SIN").find((o) => o.label === "豪華經濟艙標準 A").points,
    52,
  );
});

test("one-way candidates expose only a route's applicable fares and keep the requested direction and code", () => {
  assert.deepEqual(
    oneWayOptions("YVR").find((f) => f.id === "UW"),
    {
      id: "UW",
      label: "豪華經濟艙靈活 U/W",
      points: 100,
    },
  );
  assert.deepEqual(mixedOptions("YVR", "A", "UW"), [
    {
      label: "去程豪華經濟艙標準 A、回程豪華經濟艙靈活 U/W",
      points: 190,
      price: null,
    },
  ]);
  assert.deepEqual(mixedOptions("YVR", "U", "A"), [
    {
      label: "去程豪華經濟艙靈活 U、回程豪華經濟艙標準 A",
      points: 190,
      price: null,
    },
  ]);
  assert.equal(
    mixedOptions("YVR", "R", "Q")[0].label,
    "去程經濟艙基本 R、回程經濟艙基本 Q",
  );
  assert.deepEqual(mixedOptions("SIN", "A", "D", true), [
    {
      label: "去程豪華經濟艙標準 A、回程商務艙基本 D",
      points: 58,
      outboundPoints: 26,
      price: null,
    },
  ]);
  assert.deepEqual(mixedOptions("YVR", "", "G"), []);
  assert.deepEqual(mixedOptions("unknown"), []);
});

test("mixed cabins cover all unique achievable scores with a concise, feasible ticket at each score", () => {
  for (const { id } of routes) {
    const fares = oneWayOptions(id);
    const pairs = fares.flatMap((out) =>
      fares.map((back) => ({
        out,
        back,
        points: out.points + back.points,
        label:
          out.id === back.id
            ? out.label
            : "去程" + out.label + "、回程" + back.label,
      })),
    );
    for (const [out, back] of [
      ["", ""],
      [fares[0].id, ""],
      ["", fares.at(-1).id],
    ]) {
      const candidates = pairs.filter(
        (pair) =>
          (!out || out === pair.out.id) && (!back || back === pair.back.id),
      );
      const options = mixedOptions(id, out, back);
      assert.deepEqual(
        options.map((option) => option.points),
        [...new Set(candidates.map((pair) => pair.points))].sort(
          (a, b) => a - b,
        ),
      );
      assert.ok(
        options.every((option) =>
          candidates.some(
            (pair) =>
              pair.points === option.points && pair.label === option.label,
          ),
        ),
      );
    }
  }
  assert.equal(
    mixedOptions("YVR").find((o) => o.points === 190).label,
    mixedOptions("YVR", "A", "UW")[0].label,
  );
  assert.equal(
    chineseFareLabel("經濟艙靈活／豪華經濟艙基本"),
    "經濟艙靈活 Y/B/M／豪華經濟艙基本 E",
  );
});

test("cross-month mixed candidates preserve every achievable allocation, including the reverse order", () => {
  for (const { id } of routes) {
    const points = new Set(oneWayOptions(id).map((fare) => fare.points));
    const expected = [...points].flatMap((outbound) =>
      [...points].map((back) => outbound + ":" + back),
    );
    const candidates = mixedOptions(id, "", "", true);
    assert.deepEqual(
      candidates
        .map(
          (offer) =>
            offer.outboundPoints + ":" + (offer.points - offer.outboundPoints),
        )
        .sort(),
      expected.sort(),
    );
    assert.ok(
      automaticOptions(id, true).every(
        (o) => o.outboundPoints * 2 === o.points,
      ),
    );
  }
  const quoted = [
    {
      id: "a",
      label: "去程 A／回程 U",
      points: 190,
      outboundPoints: 90,
      price: 6000,
    },
    {
      id: "b",
      label: "去程 U／回程 A",
      points: 190,
      outboundPoints: 100,
      price: 7000,
    },
    {
      id: "c",
      label: "另一張同組合",
      points: 190,
      outboundPoints: 90,
      price: 5000,
    },
  ];
  assert.deepEqual(
    groupOptions(quoted, true).map((g) => [g.outboundPoints, g.id, g.price]),
    [
      [90, "c", 5000],
      [100, "b", 7000],
    ],
  );
  assert.equal(groupOptions(quoted).length, 1);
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
  assert.equal(chineseFareLabel(options[0].label), "經濟艙靈活 M");
  assert.equal(chineseFareLabel("我找到的優惠票"), "我找到的優惠票");
  assert.ok(isGroupFare(options[3].label));
  assert.ok(isGroupFare("去程 R／回程 G"));
  assert.equal(
    chineseFareLabel("去程 A／回程 U"),
    "去程豪華經濟艙標準 A、回程豪華經濟艙靈活 U",
  );
  assert.equal(
    chineseFareLabel("去程 R／回程 Q"),
    "去程經濟艙基本 R、回程經濟艙基本 Q",
  );
  const groups = groupOptions(options);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, "lowest");
  assert.equal(groups[0].label, "經濟艙靈活 B/M／豪華經濟艙基本 E");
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

test("the planner recommends a mixed cabin pair when it closes a smaller gap", () => {
  const candidates = mixedOptions("YVR").map((option) => ({
    ...option,
    id: "pair-" + option.points,
  }));
  const trip = plan("yvr", "2027-02", true, ...candidates);
  const choice = recommendPlanning(input(170, [trip]), now);
  assert.equal(choice.earliest, "2027-02");
  assert.deepEqual(choice.picks, [{ planId: "yvr", optionId: "pair-190" }]);
  assert.equal(
    candidates.find((fare) => fare.id === choice.picks[0].optionId).label,
    "去程豪華經濟艙標準 A、回程豪華經濟艙靈活 U/W",
  );
  assert.ok(!automaticOptions("YVR").some((o) => o.points === 190));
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

test("cabin strategy separates same-score cabins and honors explicit individual leg codes", () => {
  const offer = {
    id: "quote",
    label: "豪華經濟艙基本 E／經濟艙靈活 Y/B/M",
    points: 85,
    price: 5020,
  };
  assert.deepEqual(strategyOptions([offer], "economy"), [
    { ...offer, label: "經濟艙靈活 Y/B/M" },
  ]);
  assert.deepEqual(strategyOptions([offer], "business"), []);
  const labels = [
    "去程 U／回程 D",
    "去程 W／回程 D",
    "經濟艙靈活 B/M",
    "洛杉磯 D",
    "商務艙 D",
    "商務艙標準 C",
  ];
  const fares = labels.map((label, id) => ({ label, id }));
  assert.deepEqual(
    strategyOptions(fares, "business").map((o) => o.id),
    [4],
  );
  assert.deepEqual(
    strategyOptions(fares, "business", { outbound: "U", inbound: "" }).map(
      (o) => o.id,
    ),
    [0],
  );
  assert.deepEqual(
    strategyOptions(fares, "economy").map((o) => o.id),
    [2],
  );
});

test("flexible plans retain valid economy and D alternatives even when premium has the same points", () => {
  for (const { id } of routes) {
    const fares = oneWayOptions(id, defaultFarePreferences);
    for (const pinned of ["", "A"]) {
      const first = fares.filter((o) =>
        pinned ? o.id === pinned : "LRQHNKVTYBM".includes(o.id),
      );
      const back = fares.filter((o) => "LRQHNKVTYBM".includes(o.id));
      const catalog = eligibleOptions(
        mixedCatalogOptions(id, pinned, "", true),
        defaultFarePreferences,
      );
      const selected = strategyOptions(catalog, "economy", {
        outbound: pinned,
        inbound: "",
      });
      assert.deepEqual(
        new Set(
          selected.map(
            (o) => o.outboundPoints + "/" + (o.points - o.outboundPoints),
          ),
        ),
        new Set(
          first.flatMap((a) => back.map((b) => a.points + "/" + b.points)),
        ),
        id,
      );
    }
  }
});
