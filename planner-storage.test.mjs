import test from "node:test";
import assert from "node:assert/strict";
import {
  KEY,
  fresh,
  load,
  save,
  decodeImport,
  recover,
} from "./planner-storage.mjs";
import { V1_KEY, V2_KEY, freshState } from "./month-storage.mjs";
import { emptyState } from "./model.mjs";
import { bookedCredits } from "./trip-credit.mjs";
import { mixedCatalogOptions, strategyOptions } from "./fare-candidates.mjs";
import { forecast } from "./total-plan.mjs";
function store(seed = {}) {
  const d = new Map(Object.entries(seed));
  return {
    getItem: (key) => d.get(key) ?? null,
    setItem: (key, v) => d.set(key, v),
  };
}
function trip(id, status, change = {}) {
  return {
    id,
    status,
    city: "Test",
    purpose: "",
    own: true,
    note: "",
    outCode: "D",
    inCode: "D",
    outDate: "2024-02-12",
    inDate: "2024-02-17",
    outPoints: 30,
    inPoints: 40,
    ...change,
  };
}
function legacy() {
  const v = emptyState("2024-03-01");
  v.trips = [
    trip("one", "planned"),
    trip("two", "planned", { outPosted: true, inDate: "2024-03-01" }),
    trip("three", "option", { inDate: "" }),
    trip("four", "ticketed"),
  ];
  return v;
}
function onePlan() {
  return {
    id: "p",
    required: false,
    month: "2025-01",
    name: "比較",
    options: [{ id: "f", label: "基本", points: 15, price: null }],
  };
}
test("v2 groups earned and booked separately without weighting own or day; no stale v1 resurrection", () => {
  const v2 = freshState();
  v2.tier = "gold";
  v2.mode = "renew";
  v2.memberStart = "2022-03-15";
  v2.memberEnd = "2024-02-25";
  v2.records = [
    ["a", "past", "2023-12-01", 80, 5],
    ["b", "past", "", 20, null],
    ["c", "booked", "2023-12-02", 60, 0],
  ].map(([id, kind, date, points, own]) => ({
    id,
    kind,
    month: "2023-12",
    date,
    points,
    own,
  }));
  const v1 = JSON.stringify(legacy()),
    old = JSON.stringify(v2),
    s = store({ [V1_KEY]: v1, [V2_KEY]: old });
  const v3 = load(s);
  assert.equal(v3.memberStart, "2022-03-01");
  assert.equal(v3.memberEnd, "2024-02-29");
  assert.deepEqual(
    v3.records.map((r) => [r.kind, r.points]),
    [
      ["past", 100],
      ["booked", 60],
    ],
  );
  assert.deepEqual(v3.plans, []);
  assert.equal(s.getItem(V1_KEY), v1);
  assert.equal(s.getItem(V2_KEY), old);
  assert.deepEqual(load(s), v3);
  assert.deepEqual(decodeImport(old), v3);
});
test("v1 restores drafted/optional plans grouped by actual leg month, without double counting posted/ticketed legs", () => {
  const raw = JSON.stringify(legacy()),
    s = store({ [V1_KEY]: raw });
  const state = load(s);
  assert.deepEqual(
    state.records.map((r) => [r.kind, r.points]),
    [
      ["past", 30],
      ["booked", 70],
    ],
  );
  assert.deepEqual(
    state.plans.map((p) => [
      p.month,
      p.required,
      p.options[0].points,
      p.options[0].price,
    ]),
    [
      ["2024-02", true, 70, null],
      ["2024-03", true, 40, null],
      ["2024-02", false, 30, null],
    ],
  );
  assert.match(state.migrationNotice, /1 個規劃航段缺少月份/);
  assert.equal(s.getItem(V1_KEY), raw);
  assert.equal(s.getItem(V2_KEY), null);
  assert.deepEqual(decodeImport(raw), state);
});
test("v3 keeps quoted zero distinct from unknown price and blocks malformed or colliding ids/groups", () => {
  const v = fresh();
  v.plans = [onePlan()];
  v.records = [{ id: "a", kind: "past", month: "2024-11", points: 22 }];
  const s = store(),
    got = save(s, v, fresh());
  assert.equal(got.plans[0].options[0].price, null);
  v.plans[0].options[0].price = 0;
  assert.deepEqual(decodeImport(v), v);
  assert.throws(() => save(s, v, fresh()), /分頁/);
  assert.deepEqual(load(s), got);
  for (const mutate of [
    (x) => x.records.push({ ...x.records[0], id: "other" }),
    (x) => x.plans[0].options.push({ ...x.plans[0].options[0] }),
    (x) => (x.plans[0].id = "a"),
    (x) => (x.plans[0].options[0].price = undefined),
    (x) => (x.plans[0].options[0].price = -1),
    (x) => (x.plans[0].options[0].price = 0.5),
    (x) => (x.plans[0].options[0].points = -1),
    (x) => (x.plans[0].options = []),
    (x) => (x.records[0].month = "2024-13"),
    (x) => (x.memberEnd = "2024-02-30"),
    (x) => {
      x.memberStart = "2024-04-01";
      x.memberEnd = "2024-01-01";
    },
    (x) => (x.tier = "bad"),
  ]) {
    const changed = structuredClone(v);
    mutate(changed);
    assert.throws(() => save(s, changed, got));
    assert.deepEqual(load(s), got);
  }
});
test("undecided cabins keep their route and comparison choices on reload and import", () => {
  const state = fresh();
  const source = onePlan();
  const automatic = { ...source, destination: "NRT", cabinMode: "auto" };
  state.plans = [automatic];
  const local = store();
  save(local, state);
  assert.deepEqual(load(local).plans, [automatic]);
  assert.deepEqual(decodeImport(JSON.stringify(state)).plans, [automatic]);
  assert.throws(
    () => decodeImport({ ...state, plans: [{ ...source, cabinMode: "auto" }] }),
    /目的地/,
  );
  assert.throws(
    () =>
      decodeImport({ ...state, plans: [{ ...source, cabinMode: "invalid" }] }),
    /艙等/,
  );
  assert.deepEqual(decodeImport({ ...state, plans: [source] }).plans, [source]);
});
test("per-leg choices and saved quotes survive editing, export and upgrade from same-cabin plans", () => {
  const source = { ...onePlan(), destination: "YVR", cabinMode: "auto" };
  const state = fresh();
  const local = store();
  for (const selection of [
    undefined,
    { outbound: "", inbound: "" },
    { outbound: "A", inbound: "UW" },
  ]) {
    const plan = selection ? { ...source, legSelection: selection } : source;
    state.plans = [plan];
    save(local, state);
    assert.deepEqual(load(local).plans, [plan]);
    assert.deepEqual(decodeImport(JSON.stringify(state)).plans, [plan]);
  }
  for (const legSelection of [
    null,
    {},
    { outbound: "G", inbound: "A" },
    { outbound: 99, inbound: "" },
  ]) {
    assert.throws(
      () => decodeImport({ ...state, plans: [{ ...source, legSelection }] }),
      /艙等/,
    );
  }
});
test("recovery preserves exact source bytes, earlier recovery versions and untouched lower versions", () => {
  const raw = "bad \n v3",
    backup = "previous",
    badV2 = "{bad";
  const s = store({ [KEY]: raw, [KEY + ".recovery"]: backup, [V2_KEY]: badV2 });
  assert.throws(() => load(s));
  assert.throws(() => save(s, fresh()));
  assert.deepEqual(recover(s, fresh()), fresh());
  assert.equal(s.getItem(KEY + ".recovery"), backup);
  assert.equal(s.getItem(KEY + ".recovery.1"), raw);
  assert.equal(s.getItem(V2_KEY), badV2);
  assert.throws(() => recover(s, fresh()), /可讀取/);
  const brokenV2 = store({ [V2_KEY]: badV2 });
  assert.throws(() => load(brokenV2));
  assert.deepEqual(recover(brokenV2, fresh()), fresh());
  assert.equal(brokenV2.getItem(V2_KEY), badV2);
});

test("a January departure and February return survive saving, reload and backup with their actual split", () => {
  const state = fresh();
  const local = store();
  state.plans = [
    {
      ...onePlan(),
      month: "2027-01",
      returnMonth: "2027-02",
      options: [
        {
          id: "quote",
          label: "去程 A、回程 U",
          points: 190,
          outboundPoints: 90,
          price: 42000,
        },
      ],
    },
  ];
  save(local, state);
  assert.deepEqual(load(local).plans, state.plans);
  assert.deepEqual(decodeImport(local.getItem(KEY)).plans, state.plans);
  for (const mutate of [
    (p) => {
      delete p.options[0].outboundPoints;
    },
    (p) => {
      p.options[0].outboundPoints = 191;
    },
    (p) => {
      p.options[0].outboundPoints = -1;
    },
    (p) => {
      p.returnMonth = "2026-12";
    },
    (p) => {
      p.returnMonth = "2027-13";
    },
  ]) {
    const edited = structuredClone(state);
    mutate(edited.plans[0]);
    assert.throws(() => save(local, edited));
    assert.deepEqual(load(local).plans, state.plans);
  }
});

test("importing an older dated round trip keeps the fare as one choice with two credit months", () => {
  const data = legacy();
  data.trips = [
    trip("two-month", "option", {
      outDate: "2027-01-31",
      inDate: "2027-02-04",
      outPoints: 90,
      inPoints: 100,
      outCode: "A",
      inCode: "U",
    }),
  ];
  const { plans } = decodeImport(JSON.stringify(data));
  assert.equal(plans.length, 1);
  assert.deepEqual(
    [plans[0].month, plans[0].returnMonth, plans[0].required],
    ["2027-01", "2027-02", false],
  );
  assert.deepEqual(
    [plans[0].options[0].points, plans[0].options[0].outboundPoints],
    [190, 90],
  );
});

test("cabin visibility and planning priority persist without editing any saved fares", () => {
  const previous = { ...fresh(), version: 4, plans: [onePlan()] };
  delete previous.preferences;
  const local = store({ [KEY]: JSON.stringify(previous) });
  const state = load(local);
  assert.deepEqual(state.preferences, {
    hideBusinessExceptD: true,
    hideEconomyL: true,
    strategy: "custom",
  });
  const preferences = {
    hideBusinessExceptD: false,
    hideEconomyL: false,
    strategy: "mixed",
  };
  save(local, { ...state, preferences }, state);
  assert.deepEqual(load(local).preferences, preferences);
  assert.deepEqual(decodeImport(local.getItem(KEY)).plans, previous.plans);
  for (const patch of [
    { strategy: "highest" },
    { hideBusinessExceptD: "false" },
    { hideEconomyL: null },
  ]) {
    assert.throws(() =>
      decodeImport({ ...state, preferences: { ...preferences, ...patch } }),
    );
  }
});

test("v5 preferences migrate to custom while names and multiple bookings persist", () => {
  const old = {
    ...fresh(),
    version: 5,
    records: [
      { id: "old", kind: "booked", month: "2027-01", points: 24 },
      { id: "posted", kind: "past", month: "2026-12", points: 30 },
    ],
  };
  for (const strategy of ["fit", "price", undefined]) {
    old.preferences = {
      hideBusinessExceptD: false,
      hideEconomyL: true,
      strategy,
    };
    const local = store({ [KEY]: JSON.stringify(old) });
    const migrated = load(local);
    assert.equal(migrated.version, 8);
    assert.deepEqual(migrated.preferences, {
      hideBusinessExceptD: false,
      hideEconomyL: true,
      strategy: "custom",
    });
    assert.deepEqual(migrated.records, old.records);
    for (const newStrategy of ["custom", "business", "economy", "mixed"]) {
      const preference = { ...migrated.preferences, strategy: newStrategy };
      assert.deepEqual(
        decodeImport({ ...migrated, preferences: preference }).preferences,
        preference,
      );
    }
    const records = [
      ...migrated.records,
      {
        id: "named",
        kind: "booked",
        month: "2027-01",
        points: 91,
        name: "溫哥華",
      },
      { id: "another", kind: "booked", month: "2027-01", points: 60 },
    ];
    const saved = save(local, { ...migrated, records }, migrated);
    assert.deepEqual(load(local).records, records);
    assert.deepEqual(decodeImport(local.getItem(KEY)), saved);
    assert.throws(() => save(local, migrated, migrated), /分頁/);
    assert.deepEqual(load(local), saved);
    assert.throws(
      () =>
        decodeImport({
          ...saved,
          records: [...records, { ...records[1], id: "dup" }],
        }),
      /重複/,
    );
    assert.throws(
      () => decodeImport({ ...saved, records: [{ ...records[0], name: 8 }] }),
      /名稱/,
    );
  }
});

test("converting a booked trip preserves other same-month entries and rolls each named leg independently", () => {
  const baseline = fresh();
  baseline.records = [
    { id: "prior", kind: "booked", month: "2027-01", points: 32, name: "東京" },
    { id: "past", kind: "past", month: "2026-02", points: 100 },
  ];
  const plan = {
    ...onePlan(),
    month: "2027-01",
    returnMonth: "2027-02",
    name: "溫哥華",
    options: [
      { id: "au", label: "A/U", points: 190, outboundPoints: 90, price: null },
    ],
  };
  let id = 0;
  const credits = bookedCredits(plan, plan.options[0], () => "book" + ++id);
  const booked = decodeImport({
    ...baseline,
    records: [...baseline.records, ...credits],
  });
  assert.deepEqual(
    credits.map((r) => [r.name, r.leg, r.month, r.points]),
    [
      ["溫哥華", "outbound", "2027-01", 90],
      ["溫哥華", "inbound", "2027-02", 100],
    ],
  );
  const f = forecast(booked, "2026-12");
  assert.deepEqual(
    f.trajectory.slice(1, 3).map((r) => [r.earned, r.booked, r.total]),
    [
      [100, 122, 222],
      [0, 222, 222],
    ],
  );
  assert.deepEqual(
    bookedCredits(
      { ...plan, returnMonth: plan.month },
      plan.options[0],
      () => "one",
    ),
    [
      {
        id: "one",
        kind: "booked",
        month: plan.month,
        points: 190,
        name: "溫哥華",
      },
    ],
  );
});

test("old complete flexible routes gain the missing economy leg without changing personal quotes", () => {
  const old = mixedCatalogOptions("HAN", "A", "", true, ["mixed"]).map(
    (o, i) => ({ ...o, id: "ticket" + i, price: 12000 + i }),
  );
  const trip = {
    id: "trip",
    month: "2027-01",
    returnMonth: "2027-02",
    cabinMode: "auto",
    name: "河內",
    destination: "HAN",
    legSelection: { outbound: "A", inbound: "" },
    required: true,
    options: old,
  };
  const backup = {
    ...fresh(),
    version: 5,
    preferences: { strategy: "fit" },
    plans: [trip],
  };
  const {
    plans: [migrated],
  } = decodeImport(backup);
  assert.deepEqual(migrated.options.slice(0, old.length), old);
  const economy = strategyOptions(
    migrated.options,
    "economy",
    trip.legSelection,
  );
  const added = economy.find((o) => o.outboundPoints === 18 && o.points === 34);
  assert.equal(added.price, null);
  const local = store({ [KEY]: JSON.stringify(backup) });
  const loaded = load(local);
  assert.deepEqual(loaded.plans[0], migrated);
  save(local, loaded, loaded);
  assert.deepEqual(load(local), loaded);
  const customTrip = { ...trip, options: [old[0]] };
  assert.deepEqual(decodeImport({ ...backup, plans: [customTrip] }).plans, [
    customTrip,
  ]);
});

test("v1 restores names per booked trip, splitting cross-month legs and respecting posted or missing legs", () => {
  const data = legacy();
  data.trips = [
    trip("single", "ticketed", { city: "河內" }),
    trip("away", "ticketed", { city: "溫哥華", inDate: "2024-03-02" }),
    trip("partial", "ticketed", {
      city: "東京",
      outPosted: true,
      inDate: "2024-03-06",
    }),
    trip("undated", "ticketed", { city: "西雅圖", inDate: "" }),
    trip("done", "posted", { city: "大阪" }),
    trip("pending", "planned", { city: "福岡" }),
  ];
  const raw = JSON.stringify(data);
  const ui = load(store({ [V1_KEY]: raw }));
  assert.deepEqual(decodeImport(raw), ui);
  assert.deepEqual(
    ui.records
      .filter((r) => r.kind === "booked")
      .map((r) => [r.name, r.leg, r.month, r.points]),
    [
      ["河內", undefined, "2024-02", 70],
      ["溫哥華", "outbound", "2024-02", 30],
      ["溫哥華", "inbound", "2024-03", 40],
      ["東京", "inbound", "2024-03", 40],
      ["西雅圖", "outbound", "2024-02", 30],
    ],
  );
  assert.deepEqual(
    ui.records.filter((r) => r.kind === "past").map((r) => [r.month, r.points]),
    [["2024-02", 100]],
  );
  assert.deepEqual(
    ui.plans.map((p) => p.name),
    ["福岡"],
  );
  assert.match(ui.migrationNotice, /1 個已訂或已入帳航段缺少月份/);
  assert.deepEqual(decodeImport(JSON.stringify(ui)), ui);
});

test("v2 imports separate same-month booked entries and stable IDs even when one resembles a posted month ID", () => {
  const data = freshState();
  const month = "2024-02";
  data.records = [
    { id: "a", kind: "past", month, points: 65 },
    {
      id: "month/past/2024-02",
      kind: "booked",
      month,
      points: 50,
      name: "東京",
    },
    { id: "b", kind: "booked", month, points: 40 },
  ];
  const raw = JSON.stringify(data);
  const local = store({ [V2_KEY]: raw });
  const state = load(local);
  assert.deepEqual(
    state.records.map((r) => [r.kind, r.name, r.points]),
    [
      ["past", undefined, 65],
      ["booked", "東京", 50],
      ["booked", undefined, 40],
    ],
  );
  assert.equal(new Set(state.records.map((r) => r.id)).size, 3);
  assert.deepEqual(decodeImport(raw), state);
  assert.deepEqual(load(local), state);
});

test("custom is the default, v6 choices and saved legs migrate once, and v7 remembers all four modes", () => {
  assert.equal(fresh().preferences.strategy, "custom");
  for (const oldStrategy of [undefined, "business", "economy", "mixed"]) {
    const legSelection = { outbound: "A", inbound: "D" };
    const old = {
      ...fresh(),
      version: 6,
      preferences: {
        hideBusinessExceptD: false,
        hideEconomyL: false,
        strategy: oldStrategy,
      },
      plans: [
        { ...onePlan(), cabinMode: "auto", destination: "LAX", legSelection },
      ],
    };
    const local = store({ [KEY]: JSON.stringify(old) });
    let saved = load(local);
    assert.equal(
      saved.preferences.strategy,
      oldStrategy === "economy" || oldStrategy === "mixed"
        ? oldStrategy
        : "custom",
    );
    assert.deepEqual(saved.plans, old.plans);
    for (const strategy of ["business", "custom", "mixed", "economy"]) {
      saved = save(
        local,
        { ...saved, preferences: { ...saved.preferences, strategy } },
        saved,
      );
      assert.deepEqual(load(local), saved);
      assert.equal(
        decodeImport(local.getItem(KEY)).preferences.strategy,
        strategy,
      );
      assert.deepEqual(saved.plans, old.plans);
    }
  }
});

test("v7 computed fares refresh on load and import; pinned cross-month legs and booked history survive", () => {
  const routes = ["LAX", "SEA", "ONT", "SFO", "PHX", "YVR", "JFK"];
  const plans = routes.map((destination) => {
    const east = destination === "JFK";
    return {
      ...onePlan(),
      id: destination,
      destination,
      cabinMode: "auto",
      month: "2027-01",
      returnMonth: "2027-02",
      legSelection: { outbound: "J", inbound: "D" },
      options: [
        {
          id: destination + "-quote",
          label: "去程商務艙靈活 J、回程商務艙基本 D",
          points: east ? 255 : 245,
          outboundPoints: east ? 145 : 140,
          price: null,
        },
      ],
    };
  });
  const records = [
    { id: "past", kind: "past", month: "2026-12", points: 280 },
    {
      id: "ticket",
      kind: "booked",
      month: "2027-02",
      points: 145,
      name: "紐約",
    },
  ];
  const old = { ...fresh(), version: 7, records, plans };
  const raw = JSON.stringify(old);
  const local = store({ [KEY]: raw });
  const next = load(local);
  for (const [i, plan] of next.plans.entries()) {
    const east = plan.destination === "JFK";
    const original = plans[i];
    assert.deepEqual(plan, {
      ...original,
      options: [
        {
          ...original.options[0],
          points: east ? 290 : 255,
          outboundPoints: east ? 180 : 150,
        },
      ],
    });
  }
  assert.deepEqual(next.records, records);
  assert.deepEqual(decodeImport(raw), next);
  assert.deepEqual(decodeImport(JSON.stringify(next)), next);
  assert.deepEqual(save(local, next, next), next);
  assert.deepEqual(load(local), next);

  // A real quote (including a zero quote), a hand-corrected allocation with
  // the same total, and an incomplete hand-picked list all retain their inputs.
  for (const patch of [
    { price: 0 },
    { price: 65000 },
    { outboundPoints: 141 },
    { points: 199 },
    { label: "去程 J／回程 D" },
  ]) {
    const plan = {
      ...plans[0],
      options: [{ ...plans[0].options[0], ...patch }],
    };
    assert.deepEqual(decodeImport({ ...old, plans: [plan] }).plans, [plan]);
  }
  const incomplete = { ...plans[0] };
  delete incomplete.legSelection;
  assert.deepEqual(decodeImport({ ...old, plans: [incomplete] }).plans, [
    incomplete,
  ]);
  const manual = { ...incomplete, cabinMode: "manual" };
  assert.deepEqual(decodeImport({ ...old, plans: [manual] }).plans, [manual]);
});

test("v7 Singapore adds newly covered cabins and keeps a corrected Y/B/M quote exclusive to those codes", () => {
  const options = [
    ["basic", "經濟艙基本 R/Q/H/N", 32],
    ["standard", "經濟艙標準 K/V/T", 36],
    ["flex", "經濟艙靈活 Y/B/M", 48],
    ["d", "商務艙基本 D", 64],
    ["c", "商務艙標準 C", 78],
    ["j", "商務艙靈活 J", 86],
  ].map(([id, label, points]) => ({ id, label, points, price: null }));
  const plan = { ...onePlan(), cabinMode: "auto", destination: "SIN", options };
  const old = { ...fresh(), version: 7, plans: [plan] };
  const update = () => decodeImport(old).plans[0].options;
  const merged = update();
  assert.equal(merged.length, 9);
  assert.equal(
    merged.find((o) => o.id === "flex").label,
    "經濟艙靈活 Y/B/M／豪華經濟艙基本 E",
  );
  for (const [label, points] of [
    ["經濟艙特惠 L", 24],
    ["豪華經濟艙標準 A", 52],
    ["豪華經濟艙靈活 U/W", 60],
  ])
    assert.equal(merged.find((o) => o.label === label).points, points);
  old.records = [
    {
      id: merged.find((o) => o.label === "豪華經濟艙標準 A").id,
      kind: "past",
      month: "2026-12",
      points: 600,
    },
  ];
  options[2].points = 46;
  const custom = {
    id: "personal",
    label: "我的報價",
    points: 73,
    price: 19000,
  };
  options.push(custom);
  const corrected = update();
  assert.deepEqual(
    corrected.find((o) => o.id === "flex"),
    options[2],
  );
  assert.deepEqual(
    corrected.find((o) => o.id === "personal"),
    custom,
  );
  assert.equal(
    corrected.find((o) => o.label === "豪華經濟艙基本 E").points,
    48,
  );
  assert.equal(corrected.filter((o) => o.label.includes("Y/B/M")).length, 1);
  assert.ok(corrected.every((o) => o.id !== old.records[0].id));
  const local = store({ [KEY]: JSON.stringify(old) });
  const state = load(local);
  save(local, state, state);
  assert.deepEqual(load(local).plans[0].options, corrected);
});
