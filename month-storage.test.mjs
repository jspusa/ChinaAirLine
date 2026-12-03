import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "./model.mjs";
import {
  V1_KEY,
  V2_KEY,
  freshState,
  migrateV1,
  parseState,
  parseImport,
  loadState,
  saveState,
  recoverState,
  RECOVERY_KEY,
} from "./month-storage.mjs";

function memoryStore(seed = {}) {
  const rows = new Map(Object.entries(seed));
  return {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => rows.set(key, value),
  };
}

function flight(id, status, overrides = {}) {
  return {
    id,
    city: "example",
    purpose: "",
    status,
    own: true,
    note: "",
    outDate: "2025-08-12",
    inDate: "2025-08-23",
    outCode: "X",
    inCode: "X",
    outPoints: 25,
    inPoints: 20,
    ...overrides,
  };
}

test("history, separately posted and booked legs retain their dates, and old storage remains intact after a reload", () => {
  const old = emptyState("2025-08-20");
  old.baseline = { date: old.asOf, total: 80, own: null };
  old.history = [
    { id: "history1", date: "2025-01-20", points: 30, own: null, note: "" },
  ];
  old.trips = [
    flight("mixed", "ticketed", { outPosted: true }),
    flight("optional", "option"),
    flight("undated", "ticketed", { inDate: "", own: false }),
    flight("planned", "planned"),
  ];
  old.includedOptions = ["optional"];
  old.simulatePendingReturns = true;
  const raw = JSON.stringify(old);
  const storage = memoryStore({ [V1_KEY]: raw });
  const next = loadState(storage);
  assert.equal(storage.getItem(V1_KEY), raw);
  assert.deepEqual(
    next.records.map((r) => [r.date, r.kind, r.points, r.own]),
    [
      ["2025-01-20", "past", 30, null],
      ["2025-08-12", "past", 25, 25],
      ["2025-08-23", "booked", 20, 20],
      ["2025-08-12", "booked", 25, 0],
    ],
  );
  assert.match(next.migrationNotice, /25 分缺少月份/);
  assert.match(next.migrationNotice, /1 個已訂或已入帳航段缺少日期/);
  assert.match(next.migrationNotice, /備選/);
  assert.deepEqual(loadState(storage), next);
  assert.deepEqual(parseImport(raw), next);
});

test("a snapshot can force a known self-operated split even when the original dated row omitted it", () => {
  const old = emptyState("2025-06-15");
  old.history = [
    { id: "a", date: "2025-06-14", points: 50, own: null, note: "" },
  ];
  old.baseline = { date: old.asOf, total: 50, own: 15 };
  assert.equal(migrateV1(old).records[0].own, 15);
  old.baseline.total = 60;
  assert.equal(migrateV1(old).records[0].own, null);
  old.baseline.own = 60;
  assert.equal(migrateV1(old).records[0].own, 50);
});

test("invalid legacy, malformed v2 and storage failures never replace stored data", () => {
  const corrupt = memoryStore({ [V1_KEY]: "corrupt" });
  assert.throws(() => loadState(corrupt));
  assert.throws(() => saveState(corrupt, freshState()));
  assert.equal(corrupt.getItem(V2_KEY), null);
  assert.equal(corrupt.getItem(V1_KEY), "corrupt");
  const broken = memoryStore({ [V2_KEY]: "{}" });
  assert.throws(() => loadState(broken));
  assert.throws(() => saveState(broken, freshState()));
  assert.equal(broken.getItem(V2_KEY), "{}");
  const readonly = memoryStore({
    [V1_KEY]: JSON.stringify(emptyState("2025-06-15")),
  });
  readonly.setItem = () => {
    throw Error("quota");
  };
  assert.throws(() => loadState(readonly), /儲存/);
  assert.equal(readonly.getItem(V2_KEY), null);
});

test("stale writes abort and the saved tier, goal, dates and points survive reload", () => {
  const storage = memoryStore();
  const a = loadState(storage);
  const b = structuredClone(a);
  b.tier = "gold";
  b.mode = "renew";
  b.memberStart = "2024-05-01";
  b.memberEnd = "2026-04-30";
  b.records.push({
    id: "entry",
    month: "2025-02",
    date: "",
    kind: "past",
    points: 65,
    own: 65,
  });
  saveState(storage, b, a);
  assert.throws(() => saveState(storage, a, a), /分頁/);
  assert.deepEqual(loadState(storage), b);
});

test("actual dates, month-only data, amount bounds and complete dates are validated", () => {
  const state = freshState();
  const row = {
    id: "entry",
    month: "2024-02",
    date: "2024-02-29",
    kind: "past",
    points: 10,
    own: null,
  };
  state.records = [row];
  assert.deepEqual(parseState(state).records, [row]);
  for (const change of [
    { month: "2024-01" },
    { date: "2024-02-30" },
    { points: -2 },
    { own: 11 },
  ]) {
    assert.throws(() =>
      parseState({ ...state, records: [{ ...row, ...change }] }),
    );
  }
  assert.throws(() => parseState({ ...state, records: [row, row] }));
});

test("confirmed recovery retains original unreadable bytes and prior recovery copies before restoring", () => {
  const oldV1 = '{"incomplete":  true}';
  const damagedV2 = "broken-version-two\n";
  const storage = memoryStore({
    [V1_KEY]: oldV1,
    [V2_KEY]: damagedV2,
    [RECOVERY_KEY]: "previous recovery bytes",
  });
  assert.throws(() => recoverState(storage, {}));
  assert.equal(storage.getItem(V2_KEY), damagedV2);
  assert.equal(storage.getItem(RECOVERY_KEY + ".1"), null);
  const restored = recoverState(storage, freshState());
  assert.deepEqual(loadState(storage), restored);
  assert.equal(storage.getItem(V1_KEY), oldV1);
  assert.equal(storage.getItem(RECOVERY_KEY), "previous recovery bytes");
  assert.equal(storage.getItem(RECOVERY_KEY + ".1"), damagedV2);
  assert.throws(() => recoverState(storage, freshState()), /已能讀取/);
});

test("failed preservation aborts recovery; corrupt legacy remains even when importing a valid monthly backup", () => {
  const storage = memoryStore({ [V2_KEY]: "not-json" });
  storage.setItem = () => {
    throw Error("quota");
  };
  assert.throws(() => recoverState(storage, freshState()), /先備份/);
  assert.equal(storage.getItem(V2_KEY), "not-json");
  const legacy = memoryStore({ [V1_KEY]: "bad legacy bytes" });
  assert.deepEqual(recoverState(legacy, freshState()), freshState());
  assert.equal(legacy.getItem(V1_KEY), "bad legacy bytes");
  assert.equal(legacy.getItem(RECOVERY_KEY), null);
});
