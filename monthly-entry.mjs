// Input and persisted records have already passed the storage schema checks.
// Preserve distinct dated earnings when correcting a whole month's total.
const sum = (rows) => rows.reduce((value, row) => value + row.points, 0);
const fail = (message) => {
  throw Error(message);
};
const sameMonth = (a, b) => a.kind === b.kind && a.month === b.month;
const nonOwn = (row) => row.points - row.own;
function validOwn(own, points, message) {
  if (own !== null && (own < 0 || own > points)) fail(message);
  return own;
}

function monthlyTotal(records, row, siblings, explicit) {
  const dated = siblings.filter((r) => r.date);
  const undated = siblings.filter((r) => !r.date);
  const datedPoints = sum(dated);
  const residual = row.points - datedPoints;
  if (residual < 0)
    fail(
      "月份總分不能小於已填日期的 " + datedPoints + " 分，請先核對日期明細。",
    );

  let remainderOwn;
  if (explicit) {
    if (row.own === null) fail("請填寫這個月份確定的非自營分數。");
    if (dated.some((r) => r.own === null && r.points > 0))
      fail("請先核對已填日期明細的自營分數，再設定整月的非自營分數。");
    const datedOwn = dated.reduce((total, r) => total + (r.own ?? 0), 0);
    remainderOwn = validOwn(
      row.own - datedOwn,
      residual,
      "月份自營分數與已填日期的明細不一致。",
    );
  } else if (undated.some((r) => r.own === null && r.points > 0)) {
    // One nullable field cannot represent a mixture of known and unknown shares.
    if (undated.some((r) => r.own !== null && r.points > 0) && residual > 0)
      fail("此月同時有已知與待核對的月分數，請個別編輯或填寫整月非自營分數。");
    remainderOwn = null;
  } else {
    const oldNonOwn = undated.reduce((total, r) => total + nonOwn(r), 0);
    remainderOwn = validOwn(
      residual - oldNonOwn,
      residual,
      "調整後的月分數低於原有非自營分數，請核對並填寫新的整月非自營分數。",
    );
  }
  const kept = records.filter((r) => !sameMonth(r, row) || r.date);
  if (residual > 0 || !dated.length)
    kept.push({
      ...row,
      id: undated[0]?.id ?? row.id,
      points: residual,
      own: residual === 0 ? 0 : remainderOwn,
    });
  return kept;
}

function carveDate(records, row, siblings, explicit) {
  const monthly = siblings.filter((r) => !r.date);
  if (monthly.length !== 1) fail("請先確認要從哪一筆按月登錄的積分拆出日期。");
  const from = monthly[0];
  const remaining = from.points - row.points;
  if (remaining < 0) fail("要拆出的分數超過該月尚未填日期的積分。");
  let datedOwn = row.own;
  if (!explicit) {
    if (from.own === null) datedOwn = null;
    else if (!remaining) datedOwn = from.own;
    else if (from.own === 0) datedOwn = 0;
    else if (row.points > from.own && from.own < from.points)
      fail("這筆日期明細包含非自營積分，請填寫其中的非自營分數。");
    else datedOwn = row.points;
  }
  if (from.own !== null && datedOwn === null)
    fail("請核對日期明細的非自營分數。");
  const remainingOwn =
    from.own === null
      ? null
      : validOwn(
          from.own - datedOwn,
          remaining,
          "日期明細的自營分數與原月份總額不一致。",
        );
  const output = records.filter((r) => r.id !== from.id);
  if (remaining > 0)
    output.push({ ...from, points: remaining, own: remainingOwn });
  output.push({ ...row, own: datedOwn });
  return output;
}

export function saveEntry(
  records,
  row,
  { editingId = null, splitExisting = false, nonOwnExplicit = false } = {},
) {
  const siblings = records.filter((r) => sameMonth(r, row));
  if (editingId !== null) {
    const prior = records.find((r) => r.id === editingId);
    if (!prior) fail("這筆積分已變更，請重新選取。");
    if (
      !row.date &&
      (prior.date || !sameMonth(prior, row)) &&
      siblings.some((r) => !r.date && r.id !== editingId)
    )
      fail("該月份已有按月登錄的積分，請編輯原紀錄或選其他月份。");
    const own = nonOwnExplicit
      ? row.own
      : prior.own === null
        ? null
        : validOwn(
            row.points - nonOwn(prior),
            row.points,
            "修改後的分數低於原非自營分數，請核對非自營分數。",
          );
    return records.map((r) =>
      r.id === editingId ? { ...row, id: editingId, own } : r,
    );
  }
  if (!row.date) return monthlyTotal(records, row, siblings, nonOwnExplicit);
  if (splitExisting) return carveDate(records, row, siblings, nonOwnExplicit);
  return [...records, { ...row }];
}
