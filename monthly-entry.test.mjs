import assert from "node:assert/strict";
import { test } from "node:test";
import { saveEntry } from "./monthly-entry.mjs";
const month = "2026-10";
const row = (id, points, own = points, date = "", kind = "past") => ({
  id,
  month,
  kind,
  points,
  own,
  date,
});
const day = month + "-12";
test("a whole-month correction subtracts dated rows and preserves non-own shares and kind", () => {
  const history = [
    row("a", 20, 15, day),
    row("m", 70, 50),
    row("f", 30, 20, "", "booked"),
  ];
  const next = saveEntry(history, row("new", 100));
  assert.deepEqual(next, [history[0], history[2], row("m", 80, 60)]);
  assert.deepEqual(history[1], row("m", 70, 50));
  assert.throws(() => saveEntry(history, row("new", 17)));
  assert.throws(() => saveEntry(history, row("new", 21)));
});
test("zero uncovered points remove prior undated amount, preserving explicitly entered zero month", () => {
  const dated = row("d", 20, 20, day);
  assert.deepEqual(saveEntry([dated, row("m", 40)], row("n", 20)), [dated]);
  assert.deepEqual(saveEntry([], row("zero", 0)), [row("zero", 0)]);
});
test("unknown dated self remains unknown; undated unknown is never promoted to self on correction", () => {
  const dated = row("a", 30, null, day);
  assert.deepEqual(saveEntry([dated], row("m", 100)), [dated, row("m", 70)]);
  assert.throws(() =>
    saveEntry([dated], row("m", 100, 60), { nonOwnExplicit: true }),
  );
  assert.deepEqual(saveEntry([row("a", 60, null)], row("m", 90)), [
    row("a", 90, null),
  ]);
});
test("explicit monthly non-own subtotal reconciles with dated breakdown or fails", () => {
  const dated = row("a", 65, 15, day);
  assert.deepEqual(
    saveEntry([dated], row("m", 100, 50), { nonOwnExplicit: true }),
    [dated, row("m", 35, 35)],
  );
  assert.throws(() =>
    saveEntry([dated], row("m", 100, 55), { nonOwnExplicit: true }),
  );
  assert.throws(() =>
    saveEntry([dated], row("m", 100, 10), { nonOwnExplicit: true }),
  );
});
test("dated row can be an additional earning or a split conserving total and self", () => {
  const monthly = row("m", 100, 70),
    dated = row("d", 40, 20, day);
  assert.deepEqual(saveEntry([monthly], dated), [monthly, dated]);
  assert.deepEqual(
    saveEntry([monthly], dated, { splitExisting: true, nonOwnExplicit: true }),
    [row("m", 60, 50), dated],
  );
  assert.throws(() =>
    saveEntry([monthly], row("d", 75, 75, day), {
      splitExisting: true,
      nonOwnExplicit: true,
    }),
  );
  assert.deepEqual(
    saveEntry([monthly], row("d", 100, 100, day), { splitExisting: true }),
    [row("d", 100, 70, day)],
  );
  assert.throws(() =>
    saveEntry([monthly], row("d", 101, 70, day), { splitExisting: true }),
  );
});
test("splitting unknown month retains uncertainty until explicitly resolved", () => {
  const monthly = row("m", 100, null);
  assert.deepEqual(
    saveEntry([monthly], row("d", 20, 20, day), { splitExisting: true }),
    [row("m", 80, null), row("d", 20, null, day)],
  );
  assert.deepEqual(
    saveEntry([monthly], row("d", 100, 85, day), {
      splitExisting: true,
      nonOwnExplicit: true,
    }),
    [row("d", 100, 85, day)],
  );
});
test("edit changes exactly one existing record; changing month or clearing date cannot create duplicate undated totals", () => {
  const rows = [
    row("a", 20, 15, day),
    row("m", 70, 65),
    { ...row("t", 30), month: "2026-11" },
  ];
  assert.deepEqual(
    saveEntry(rows, row("newid", 15, 15, day), { editingId: "a" }),
    [row("a", 15, 10, day), ...rows.slice(1)],
  );
  assert.throws(() => saveEntry(rows, row("a", 20), { editingId: "a" }));
  assert.throws(() =>
    saveEntry(rows, { ...row("m", 10), month: "2026-11" }, { editingId: "m" }),
  );
});
