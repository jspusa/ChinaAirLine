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
    strategy: "fit",
  });
  const preferences = {
    hideBusinessExceptD: false,
    hideEconomyL: false,
    strategy: "price",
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
