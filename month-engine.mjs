// CI's current membership requirements are published on member-tiers and its
// Gold/Emerald/Paragon tabs. Targets refer to status points, not award miles.
export const tierNames = {
  dynasty: "華夏卡",
  gold: "金卡",
  emerald: "翡翠卡",
  paragon: "晶鑽卡",
};
function rule(tier, total, own, period) {
  return {
    title: (period === "rolling" ? "晉升" : "續") + tierNames[tier],
    targetTier: tier,
    total,
    own,
    period,
  };
}
export const rules = {
  dynasty: { upgrade: rule("gold", 360, 180, "rolling"), renew: null },
  gold: {
    upgrade: rule("emerald", 720, 360, "rolling"),
    renew: rule("gold", 580, 290, "membership"),
  },
  emerald: {
    upgrade: rule("paragon", 1400, 700, "rolling"),
    renew: rule("emerald", 1150, 575, "membership"),
  },
  paragon: { upgrade: null, renew: rule("paragon", 2240, 1120, "membership") },
};

const ISO = /^\d{4}-\d\d-\d\d$/;
const YEAR_MONTH = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/;
const earliest = (a, b) => (a < b ? a : b);
const latest = (a, b) => (a > b ? a : b);
const iso = (year, monthIndex, day) =>
  new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
function checkDate(value, label) {
  if (
    typeof value !== "string" ||
    !ISO.test(value) ||
    value < "1001-01-01" ||
    value > "9998-12-31"
  ) {
    throw Error("請填寫有效的" + label + "。");
  }
  const date = new Date(value + "T00:00:00Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw Error("請填寫有效的" + label + "。");
  }
}
function plusDays(value, days) {
  const [y, m, d] = value.split("-").map(Number);
  return iso(y, m - 1, d + days);
}
function shiftYear(value, years) {
  const [y, m, d] = value.split("-").map(Number);
  const maxDay = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return iso(y + years, m - 1, Math.min(d, maxDay));
}
function endOfMonth(month) {
  const [year, number] = month.split("-").map(Number);
  return iso(year, number, 0);
}

// Only the monthly total is known. The nominal projection credits it at month
// end; the low/high dates retain every possible intramonth order. For entered
// earnings in the current month, the last possible earning day is today.
function prepareRecords(records, today) {
  if (!Array.isArray(records)) throw Error("積分紀錄格式不正確。");
  const result = [];
  let allPoints = 0;
  for (const row of records) {
    if (
      !row ||
      !YEAR_MONTH.test(row.month) ||
      !["past", "booked"].includes(row.kind)
    )
      throw Error("請核對紀錄的月份與類別。");
    if (!Number.isSafeInteger(row.points) || row.points < 0)
      throw Error("積分必須是零或正整數。");
    allPoints += row.points;
    if (!Number.isSafeInteger(allPoints)) throw Error("積分合計超過支援範圍。");
    const own = row.own === undefined ? row.points : row.own;
    if (
      own !== null &&
      (!Number.isSafeInteger(own) || own < 0 || own > row.points)
    ) {
      throw Error("自營積分不能小於零或超過該筆總積分。");
    }
    if (row.date) {
      checkDate(row.date, "積分日期");
      if (row.date.slice(0, 7) !== row.month)
        throw Error("積分日期不在所選月份內。");
    }
    const booked = row.kind === "booked";
    let low = row.date || row.month + "-01";
    let high = row.date || endOfMonth(row.month);
    if (booked) low = latest(low, today);
    else high = earliest(high, today);
    // Past-dated bookings remain available for manual confirmation in the UI.
    if (low > high || row.points === 0) continue;
    result.push({
      low,
      high,
      booked,
      points: row.points,
      own: own ?? 0,
      unknown: own === null ? row.points : 0,
    });
  }
  return result;
}

function at(records, day, memberStart, goal, includeBookings) {
  const start =
    goal.period === "rolling"
      ? latest(memberStart, plusDays(shiftYear(day, -1), 1))
      : memberStart;
  const result = {
    date: day,
    month: day.slice(0, 7),
    start,
    total: 0,
    own: 0,
    earned: 0,
    booked: 0,
    totalMin: 0,
    totalMax: 0,
    ownMin: 0,
    ownMax: 0,
    ownUnknown: 0,
    precision: "day",
  };
  for (const record of records) {
    if (record.booked && !includeBookings) continue;
    if (start > day || record.low > day || record.high < start) continue;
    result.totalMax += record.points;
    result.ownMax += record.own + record.unknown;
    if (record.low >= start && record.high <= day) {
      result.totalMin += record.points;
      result.ownMin += record.own;
    }
    if (record.high <= day) {
      result.total += record.points;
      result.own += record.own;
      result.ownUnknown += record.unknown;
      if (record.booked) result.booked += record.points;
      else result.earned += record.points;
    }
  }
  result.qualified = result.total >= goal.total && result.own >= goal.own;
  result.guaranteed =
    result.totalMin >= goal.total && result.ownMin >= goal.own;
  result.possibleQualified =
    result.totalMax >= goal.total && result.ownMax >= goal.own;
  result.estimated =
    result.totalMin !== result.totalMax || result.ownMin !== result.ownMax;
  if (result.totalMin !== result.totalMax) result.precision = "month";
  return result;
}

export function analyze(state, today) {
  checkDate(today, "今天日期");
  const goal =
    Object.hasOwn(rules, state.tier) &&
    Object.hasOwn(rules[state.tier], state.mode)
      ? rules[state.tier][state.mode]
      : null;
  const start = state.memberStart || "";
  const expiry = state.memberEnd || "";
  if (start) checkDate(start, "會籍起日");
  if (expiry) checkDate(expiry, "會籍到期日");
  if (start && expiry && start > expiry)
    throw Error("會籍到期日不能早於起日。");
  const horizon = shiftYear(today, 1);
  const end = earliest(expiry || horizon, horizon);
  const projection = {
    rule: goal || null,
    current: null,
    earliest: null,
    earliestPossible: null,
    peak: null,
    trajectory: [],
    reason: null,
    end,
  };
  if (!goal) projection.reason = "unsupported";
  else if (goal.period === "membership" && (!start || !expiry))
    projection.reason = "membership-dates";
  // A promotion term can include the remaining days through month end,
  // beyond the second anniversary. Distinct terms must not be pooled.
  else if (
    goal.period === "membership" &&
    expiry > endOfMonth(shiftYear(start, 2).slice(0, 7))
  )
    projection.reason = "membership-range";
  else if (end < today) projection.reason = "membership-ended";
  if (projection.reason) return projection;

  const records = prepareRecords(state.records, today);
  projection.current = at(records, today, start, goal, false);
  const dates = new Set([today, end]);
  const monthEnds = new Set([end]);
  // Only accrual, expiry, term boundaries and month ends can change a result.
  for (const row of records) {
    dates.add(row.low);
    dates.add(row.high);
    if (goal.period === "rolling") {
      for (const date of [row.low, row.high]) {
        const [y, m, d] = date.split("-").map(Number);
        dates.add(iso(y + 1, m - 1, d)); // Leap-day earnings expire March 1 in a common year.
      }
    }
  }
  if (start) dates.add(start);
  for (
    let date = endOfMonth(today.slice(0, 7));
    date < end;
    date = endOfMonth(plusDays(date, 1).slice(0, 7))
  ) {
    monthEnds.add(date);
    dates.add(date);
  }
  for (const day of [...dates].filter((d) => d >= today && d <= end).sort()) {
    const snapshot = at(records, day, start, goal, true);
    if (!projection.earliestPossible && snapshot.possibleQualified)
      projection.earliestPossible = { ...snapshot };
    if (!projection.earliest && snapshot.qualified)
      projection.earliest = { ...snapshot };
    if (
      !projection.peak ||
      snapshot.total > projection.peak.total ||
      (snapshot.total === projection.peak.total &&
        snapshot.own > projection.peak.own)
    )
      projection.peak = snapshot;
    if (monthEnds.has(day)) projection.trajectory.push(snapshot);
  }
  if (
    projection.earliest &&
    (projection.earliest.date !== projection.earliestPossible.date ||
      !projection.earliest.guaranteed)
  )
    projection.earliest.precision = "month";
  return projection;
}
