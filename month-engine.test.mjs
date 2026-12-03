import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, rules } from "./month-engine.mjs";

const today = "2026-12-03";
function row(kind, date, points, own = points) {
  return {
    id: kind + date,
    kind,
    month: date.slice(0, 7),
    date: date.length === 10 ? date : "",
    points,
    own,
  };
}
function plan(records, extra = {}) {
  return {
    tier: "emerald",
    mode: "upgrade",
    memberStart: "",
    memberEnd: "",
    records,
    ...extra,
  };
}
test("all six supported card goals have the official dual thresholds", () => {
  const expected = {
    dynasty: [[360, 180], null],
    gold: [
      [720, 360],
      [580, 290],
    ],
    emerald: [
      [1400, 700],
      [1150, 575],
    ],
    paragon: [null, [2240, 1120]],
  };
  for (const [tier, pair] of Object.entries(expected)) {
    assert.deepEqual(
      ["upgrade", "renew"].map((mode) =>
        rules[tier][mode]
          ? [rules[tier][mode].total, rules[tier][mode].own]
          : null,
      ),
      pair,
    );
  }
});
test("future booked points trigger exact date when history cannot change it", () => {
  const x = analyze(
    plan([
      row("past", "2026-07", 1100, 550),
      row("booked", "2027-01-13", 300, 150),
    ]),
    today,
  );
  assert.equal(x.current.total, 1100);
  assert.equal(x.current.booked, 0);
  assert.equal(x.earliest.date, "2027-01-13");
  assert.equal(x.earliest.precision, "day");
  assert.equal(x.earliest.own, 700);
});
test("unknown flight day gives a month result; crossing and loss within the month survive month-end sampling", () => {
  const x = analyze(
    plan([row("past", "2026-01-15", 1250), row("booked", "2027-01", 150)]),
    today,
  );
  assert.equal(x.earliest, null);
  assert.equal(x.earliestPossible.month, "2027-01");
  assert.equal(x.earliestPossible.precision, "month");
  assert.equal(x.earliestPossible.totalMax, 1400);
  const exact = analyze(
    plan([row("past", "2026-01-15", 1250), row("booked", "2027-01-10", 150)]),
    today,
  );
  assert.equal(exact.earliest.date, "2027-01-10");
  assert.equal(
    exact.trajectory.find((s) => s.month === "2027-01").qualified,
    false,
  );
});
test("monthly-only future and history are meaningful and do not imply a precise day", () => {
  const x = analyze(
    plan([row("past", "2026-07", 1200), row("booked", "2027-02", 250)]),
    today,
  );
  assert.equal(x.earliest.month, "2027-02");
  assert.equal(x.earliest.precision, "month");
  assert.equal(x.earliestPossible.date, "2027-02-01");
});
test("stale bookings are omitted, today's booking forecast remains distinct from actual", () => {
  const x = analyze(
    plan([
      row("past", "2026-12", 1300),
      row("booked", "2026-11", 600),
      row("booked", "2026-12-02", 500),
      row("booked", today, 100),
    ]),
    today,
  );
  assert.equal(x.current.total, 1300);
  assert.equal(x.earliest.date, today);
  assert.equal(x.earliest.booked, 100);
});
test("rolling anniversary removes old points before applying same-day new credits", () => {
  const x = analyze(
    plan([row("past", "2026-01-05", 900), row("booked", "2027-01-05", 500)]),
    today,
  );
  assert.equal(x.earliest, null);
  assert.equal(x.earliestPossible, null);
  assert.equal(x.peak.total, 900);
});
test("leap-day expiry and leap horizon use calendar dates", () => {
  const x = analyze(plan([row("past", "2024-02-29", 1400)]), "2025-02-28");
  assert.equal(x.current.qualified, true);
  assert.equal(x.trajectory.find((s) => s.month === "2025-03").total, 0);
  assert.equal(analyze(plan([]), "2024-02-29").end, "2025-02-28");
});
test("unknown CI share remains an uncertainty; booking cannot substitute for required CI totals", () => {
  const x = analyze(plan([row("past", "2026-07", 1400, null)]), today);
  assert.equal(x.current.ownUnknown, 1400);
  assert.equal(x.current.own, 0);
  assert.equal(x.current.ownMax, 1400);
  assert.equal(x.earliest, null);
  assert.equal(x.earliestPossible.date, today);
  assert.equal(
    analyze(plan([row("past", "2026-07", 1400, 699)]), today).earliestPossible,
    null,
  );
});
test("renewal takes points across the current two-year membership term and stops at its actual end", () => {
  const renewal = plan(
    [
      row("past", "2025-03-01", 800),
      row("booked", "2027-01-02", 350),
      row("booked", "2027-01-31", 900),
    ],
    { mode: "renew", memberStart: "2025-01-06", memberEnd: "2027-01-05" },
  );
  const x = analyze(renewal, today);
  assert.equal(x.current.total, 800);
  assert.equal(x.end, "2027-01-05");
  assert.equal(x.earliest.date, "2027-01-02");
  assert.equal(x.peak.total, 1150);
  assert.equal(
    analyze({ ...renewal, memberEnd: "" }, today).reason,
    "membership-dates",
  );
  assert.equal(
    analyze({ ...renewal, memberEnd: "2026-01-05" }, today).reason,
    "membership-ended",
  );
});
test("membership boundary and guessed month-end never guarantee a split-month earning", () => {
  const x = analyze(
    plan([row("past", "2026-05", 1400)], { memberStart: "2026-05-15" }),
    today,
  );
  assert.equal(x.current.totalMin, 0);
  assert.equal(x.current.totalMax, 1400);
  assert.equal(x.earliest.guaranteed, false);
  assert.equal(x.earliest.precision, "month");
});
test("excludes bookings beyond a year or the current card expiry; invalid goal does not score", () => {
  const x = analyze(plan([row("booked", "2027-12-04", 1500)]), today);
  assert.equal(x.earliest, null);
  const y = analyze(
    plan([row("booked", "2027-01-02", 1500)], { memberEnd: "2027-01-01" }),
    today,
  );
  assert.equal(y.earliestPossible, null);
  assert.equal(
    analyze(plan([], { tier: "dynasty", mode: "renew" }), today).reason,
    "unsupported",
  );
  assert.equal(
    analyze(plan([], { tier: "paragon" }), today).reason,
    "unsupported",
  );
});
test("rejects invalid dates, points, and reversed membership terms; omitted CI share follows the displayed input convention", () => {
  assert.throws(() => analyze(plan([row("past", "2026-02-31", 10)]), today));
  assert.throws(() => analyze(plan([row("past", "2026-02", 4, 9)]), today));
  assert.throws(() =>
    analyze(plan([], { memberStart: "2027-01-01", memberEnd: today }), today),
  );
  const r = row("past", "2026-06", 1450);
  delete r.own;
  assert.equal(analyze(plan([r]), today).current.own, 1450);
});

test("renewal accepts two-year anniversary month-end and flags pooled membership terms", () => {
  const state = plan([row("past", "2025-01-08", 1200)], {
    mode: "renew",
    memberStart: "2025-01-07",
    memberEnd: "2027-01-31",
  });
  assert.equal(analyze(state, today).current.total, 1200);
  assert.equal(
    analyze({ ...state, memberEnd: "2027-02-01" }, today).reason,
    "membership-range",
  );
  assert.equal(
    analyze({ ...state, memberEnd: "2027-02-01" }, today).earliest,
    null,
  );
});
