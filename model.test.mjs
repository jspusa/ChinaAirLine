import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyState,
  expiryDate,
  summarize,
  validateState,
  windowStart,
} from "./model.mjs";

const record = (id, date, points, own = null) => ({
  id,
  date,
  points,
  own,
  note: "",
});
const trip = (id, outDate, inDate, status = "planned") => ({
  id,
  city: "目的地",
  purpose: "",
  status,
  outDate,
  inDate,
  outCode: "D",
  inCode: "D",
  outPoints: 35,
  inPoints: 35,
  own: true,
  note: "",
});
const ranges = (summary) => [
  summary.totalMin,
  summary.totalMax,
  summary.ownMin,
  summary.ownMax,
];

test("窗口含查詢日，不含上年同日；閏日失效日與窗口一致", () => {
  assert.equal(windowStart("2024-02-29"), "2023-03-01");
  assert.equal(windowStart("2025-02-28"), "2024-02-29");
  assert.equal(expiryDate("2024-02-29"), "2025-03-01");
  const s = emptyState("2025-02-28");
  s.history = [
    record("a", "2024-02-28", 5, 1),
    record("b", "2024-02-29", 7, 2),
    record("c", "2025-02-28", 8, 3),
  ];
  assert.deepEqual(ranges(summarize(s)), [15, 15, 5, 5]);
  s.asOf = "2025-03-01";
  assert.deepEqual(ranges(summarize(s)), [8, 8, 3, 3]);
  assert.equal(summarize(s).expired, 12);
});

test("基準總額及同一期間已拆分的明細只計一次", () => {
  const s = emptyState("2024-09-01");
  s.baseline = { date: s.asOf, total: 100, own: 60 };
  s.history = [
    record("lost", "2023-09-01", 55, 0),
    record("a", "2024-01-01", 40, 28),
    record("future", "2024-09-02", 9, 7),
  ];
  assert.deepEqual(ranges(summarize(s)), [100, 100, 60, 60]);
  assert.equal(summarize(s).unknownHistory, 60);
  s.asOf = "2025-09-01";
  assert.deepEqual(ranges(summarize(s)), [9, 9, 7, 7]);
});

test("基準日之後與之前均依交集估計未拆分的積分，全離開後歸零", () => {
  const s = emptyState("2024-08-01");
  s.baseline = { date: "2024-09-01", total: 100, own: 70 };
  s.history = [
    record("a", "2023-10-01", 20, 10),
    record("b", "2024-08-02", 30, 30),
  ];
  assert.deepEqual(ranges(summarize(s)), [20, 70, 10, 40]);
  s.asOf = "2024-11-01";
  assert.deepEqual(ranges(summarize(s)), [30, 80, 30, 60]);
  s.asOf = "2025-09-01";
  assert.deepEqual(ranges(summarize(s)), [0, 0, 0, 0]);
  s.asOf = "2023-09-01";
  assert.deepEqual(ranges(summarize(s)), [0, 0, 0, 0]);
});

test("自營未知的明細受基準自營總數約束", () => {
  const s = emptyState("2025-02-01");
  s.baseline = { date: "2024-09-01", total: 100, own: 90 };
  s.history = [
    record("expired", "2024-01-01", 40),
    record("active", "2024-08-02", 60),
  ];
  assert.deepEqual(ranges(summarize(s)), [60, 60, 50, 60]);
  s.baseline.own = null;
  assert.deepEqual(ranges(summarize(s)), [60, 60, 0, 60]);
});

test("低於自營門檻不能達標；只有上限可達標時必須保留不確定", () => {
  const s = emptyState("2025-01-01");
  s.baseline = { date: s.asOf, total: 1450, own: 699 };
  assert.equal(summarize(s).possibleQualified, false);
  s.baseline.own = null;
  assert.equal(summarize(s).possibleQualified, true);
  assert.equal(summarize(s).qualified, false);
  s.baseline.own = 700;
  assert.equal(summarize(s).qualified, true);
});

test("當期會籍起日必須限制有日期及未知日期的積分", () => {
  const s = emptyState("2025-01-01");
  s.baseline = { date: s.asOf, total: 500, own: 500 };
  s.memberStart = "2024-07-01";
  s.history = [
    record("before", "2024-06-30", 100, 100),
    record("start", "2024-07-01", 120, 120),
  ];
  assert.deepEqual(ranges(summarize(s)), [120, 400, 120, 400]);
  s.asOf = "2024-05-01";
  assert.deepEqual(ranges(summarize(s)), [0, 0, 0, 0]);
});

test("去回程各按日期，規劃與已入帳分開，已入帳與基準核銷", () => {
  const s = emptyState("2025-04-01");
  s.baseline = { date: "2025-03-31", total: 35, own: 35 };
  s.trips = [
    trip("posted", "2025-03-31", "2025-04-01", "posted"),
    trip("booked", "2025-04-01", "2025-04-07", "ticketed"),
    trip("missing", "2025-04-02", ""),
  ];
  assert.deepEqual(ranges(summarize(s)), [105, 105, 105, 105]);
  assert.equal(summarize(s).posted, 70);
  assert.equal(summarize(s).planned, 35);
  assert.equal(summarize(s).undatedReturn, 35);
  s.simulatePendingReturns = true;
  assert.equal(summarize(s).simulatedReturn, 0);
  s.asOf = "2025-04-02";
  assert.equal(summarize(s).simulatedReturn, 35);
  assert.deepEqual(ranges(summarize(s)), [175, 175, 175, 175]);
});

test("補分方案預設關閉，可選一個或兩個", () => {
  const s = emptyState("2025-05-15");
  s.trips = [
    trip("A", "2025-05-05", "2025-05-10", "option"),
    trip("B", "2025-05-06", "2025-05-14", "option"),
  ];
  assert.equal(summarize(s).totalMin, 0);
  s.includedOptions = ["B"];
  assert.equal(summarize(s).totalMin, 70);
  s.includedOptions = ["A", "B"];
  assert.equal(summarize(s).totalMin, 140);
});

test("資料校驗會拒絕無效日期、重複、超出餘額及矛盾的自營拆分", () => {
  const s = emptyState("2025-05-15");
  s.history = [record("a", "2025-02-29", 20, 15)];
  assert.throws(() => validateState(s), /日期/);
  s.history[0].date = s.asOf;
  s.trips = [trip("a", s.asOf, "")];
  assert.throws(() => validateState(s), /重複/);
  s.trips = [];
  s.baseline.total = 15;
  assert.throws(() => validateState(s), /超過/);
  s.baseline.total = 30;
  s.baseline.own = 10;
  assert.throws(() => validateState(s), /不一致/);
  s.baseline.own = 26;
  assert.throws(() => validateState(s), /不一致/);
  s.baseline.own = 25;
  assert.equal(validateState(s), s);
});

test("未定回程試算只對視窗內的去程生效，明確回程日仍可單獨列入", () => {
  const s = emptyState("2025-05-15");
  s.simulatePendingReturns = true;
  s.trips = [trip("old", "2024-05-15", ""), trip("recent", "2024-05-16", "")];
  assert.equal(summarize(s).simulatedReturn, 35);
  assert.equal(summarize(s).planned, 70);
  s.memberStart = "2025-01-01";
  assert.equal(summarize(s).planned, 0);
  s.trips[0].inDate = "2025-05-15";
  assert.equal(summarize(s).planned, 35);
  s.asOf = "2029-01-01";
  assert.equal(summarize(s).planned, 0);
});

test("航段分別入帳，去程核抵基準餘額，只有尚未入帳的回程列為預估", () => {
  const s = emptyState("2025-05-20");
  s.baseline = { date: "2025-05-15", total: 35, own: 35 };
  const t = trip("partial", "2025-05-10", "2025-05-20", "ticketed");
  t.outPosted = true;
  s.trips = [t];
  let r = summarize(s);
  assert.deepEqual(
    [r.totalMin, r.totalMax, r.posted, r.planned],
    [70, 70, 35, 35],
  );
  t.inPosted = true;
  r = summarize(s);
  assert.deepEqual([r.totalMin, r.posted, r.planned], [70, 70, 0]);
  t.inDate = "";
  t.inPosted = false;
  s.simulatePendingReturns = true;
  r = summarize(s);
  assert.deepEqual(
    [r.totalMin, r.posted, r.planned, r.simulatedReturn],
    [70, 35, 35, 35],
  );
  t.status = "posted";
  r = summarize(s);
  assert.deepEqual([r.totalMin, r.planned, r.simulatedReturn], [35, 0, 0]);
});

test("排除備選已入帳、未知回程日期與錯誤布林值的矛盾輸入", () => {
  const s = emptyState("2025-05-20");
  const t = trip("choice", "2025-05-10", "", "option");
  s.trips = [t];
  t.outPosted = true;
  assert.throws(() => validateState(s), /備選/);
  t.status = "ticketed";
  t.inPosted = true;
  assert.throws(() => validateState(s), /日期/);
  t.inPosted = "true";
  assert.throws(() => validateState(s), /狀態/);
});
