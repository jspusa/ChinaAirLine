// All windows use calendar dates, so device time zones and daylight saving do not affect sums.
const statuses = new Set(["planned", "ticketed", "posted", "option"]);
const invalid = (message) => {
  throw new Error(message);
};

function checkDate(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    invalid(`請填寫有效的${label}。`);
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(+date) ||
    date.toISOString().slice(0, 10) !== value ||
    value < "1001-01-01"
  )
    invalid(`請填寫有效的${label}。`);
}

function checkPoints(value, label) {
  if (!Number.isSafeInteger(value) || value < 0)
    invalid(`${label}必須是零或正整數。`);
}

function checkOwn(own, points, label) {
  if (own === null) return;
  checkPoints(own, label);
  if (own > points) invalid(`${label}不能超過該筆總積分。`);
}

function checkText(value, label) {
  if (typeof value !== "string") invalid(`請填寫有效的${label}。`);
}

export function windowStart(end) {
  checkDate(end, "查詢日期");
  const [year, month, day] = end.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year - 1, month, 0)).getUTCDate();
  return new Date(Date.UTC(year - 1, month - 1, Math.min(day, lastDay) + 1))
    .toISOString()
    .slice(0, 10);
}

// A leap-day entry drops out March 1 in a non-leap following year.
export function expiryDate(date) {
  checkDate(date, "積分日期");
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year + 1, month - 1, day))
    .toISOString()
    .split("T")[0];
}

export function emptyState(today) {
  checkDate(today, "今天日期");
  return {
    asOf: today,
    memberStart: "",
    baseline: { date: today, total: null, own: null },
    history: [],
    trips: [],
  };
}

const directions = ["out", "in"];

function isPosted(trip, direction) {
  return trip.status === "posted" || trip[direction + "Posted"] === true;
}

function legRecord(trip, direction) {
  const points = trip[direction + "Points"];
  return { date: trip[direction + "Date"], points, own: trip.own ? points : 0 };
}

function* postedRecords(state) {
  yield* state.history;
  for (const trip of state.trips) {
    for (const direction of directions) {
      if (isPosted(trip, direction) && trip[direction + "Date"])
        yield legRecord(trip, direction);
    }
  }
}

function inWindow(date, start, end) {
  return date >= start && date <= end;
}

function amounts() {
  return { points: 0, fixedOwn: 0, unknownOwn: 0 };
}

function add(record, totals) {
  totals.points += record.points;
  if (!Number.isSafeInteger(totals.points)) invalid("積分總額超過支援範圍。");
  if (record.own === null) totals.unknownOwn += record.points;
  else totals.fixedOwn += record.own;
}

function snapshotBreakdown(state, records, start, end) {
  const baseline = state.baseline;
  const first = windowStart(baseline.date);
  const inside = amounts(),
    outside = amounts();
  for (const record of records) {
    if (!inWindow(record.date, first, baseline.date)) continue;
    add(record, inWindow(record.date, start, end) ? inside : outside);
  }
  const residual = baseline.total - inside.points - outside.points;
  if (residual < 0)
    invalid("基準日前 12 個月的已入帳明細超過基準總分，請核對重複紀錄或總分。");
  const fixedOwn = inside.fixedOwn + outside.fixedOwn;
  const ownCapacity = inside.unknownOwn + outside.unknownOwn + residual;
  if (
    baseline.own !== null &&
    (baseline.own < fixedOwn || baseline.own > fixedOwn + ownCapacity)
  ) {
    invalid("基準自營積分和已入帳明細不一致，請核對各筆自營分數。");
  }
  const fullyIncluded = start <= first && end >= baseline.date;
  const overlaps = start <= end && first <= end && start <= baseline.date;
  const guaranteedResidual = fullyIncluded ? residual : 0;
  const possibleResidual = overlaps ? residual : 0;
  const minOwn =
    baseline.own === null
      ? inside.fixedOwn
      : Math.max(
          inside.fixedOwn,
          baseline.own -
            outside.fixedOwn -
            outside.unknownOwn -
            (fullyIncluded ? 0 : residual),
        );
  const maxOwn = Math.min(
    inside.fixedOwn + inside.unknownOwn + possibleResidual,
    baseline.own === null ? Infinity : baseline.own - outside.fixedOwn,
  );
  return {
    inside,
    first,
    residual,
    guaranteedResidual,
    possibleResidual,
    minOwn,
    maxOwn,
  };
}

export function validateState(state) {
  if (
    !state ||
    typeof state !== "object" ||
    !state.baseline ||
    !Array.isArray(state.trips) ||
    !Array.isArray(state.history)
  )
    invalid("規劃資料格式不完整。");
  checkDate(state.asOf, "查詢日期");
  if (state.memberStart != null && state.memberStart !== "")
    checkDate(state.memberStart, "當期會籍起日");
  const baseline = state.baseline;
  checkDate(baseline.date, "基準日期");
  if (baseline.total !== null) checkPoints(baseline.total, "基準總分");
  if (baseline.total === null && baseline.own !== null)
    invalid("請先填寫基準總分，再填寫基準自營積分。");
  checkOwn(baseline.own, baseline.total, "基準自營積分");
  const ids = new Set();
  for (const record of [...state.trips, ...state.history]) {
    if (
      !record ||
      typeof record.id !== "string" ||
      !record.id.trim() ||
      ids.has(record.id)
    )
      invalid("紀錄編號缺少或重複。");
    ids.add(record.id);
    checkText(record.note, "備註");
  }
  for (const row of state.history) {
    checkDate(row.date, "舊積分日期");
    checkPoints(row.points, "明細積分");
    checkOwn(row.own, row.points, "明細自營積分");
  }
  for (const trip of state.trips) {
    if (!statuses.has(trip.status)) invalid("行程狀態無效。");
    if (typeof trip.own !== "boolean") invalid("請確認是否為自營航班。");
    for (const key of ["city", "purpose", "outCode", "inCode"])
      checkText(trip[key], "行程資料");
    if (!trip.city.trim()) invalid("請填寫航點。");
    checkDate(trip.outDate, "去程日期");
    if (trip.inDate !== "") {
      checkDate(trip.inDate, "回程日期");
      if (trip.inDate < trip.outDate) invalid("回程不能早於去程。");
    }
    for (const direction of directions) {
      const posted = trip[direction + "Posted"];
      if (posted !== undefined && typeof posted !== "boolean")
        invalid("航段入帳狀態無效。");
      if (posted && trip.status === "option")
        invalid("補分備選不能標記已入帳，請先改為已開票或已入帳。");
    }
    if (trip.inPosted && !trip.inDate) invalid("已入帳的回程請填寫實際日期。");
    checkPoints(trip.outPoints, "去程積分");
    checkPoints(trip.inPoints, "回程積分");
  }
  if (state.includedOptions !== undefined) {
    if (!Array.isArray(state.includedOptions))
      invalid("補分方案選取資料無效。");
    const options = new Set(
      state.trips
        .filter((trip) => trip.status === "option")
        .map((trip) => trip.id),
    );
    if (
      new Set(state.includedOptions).size !== state.includedOptions.length ||
      !state.includedOptions.every((id) => options.has(id))
    )
      invalid("補分方案不存在或重複。");
  }
  if (
    state.simulatePendingReturns !== undefined &&
    typeof state.simulatePendingReturns !== "boolean"
  )
    invalid("未定回程試算設定無效。");
  if (baseline.total !== null)
    snapshotBreakdown(
      state,
      postedRecords(state),
      baseline.date,
      baseline.date,
    );
  return state;
}

export function summarize(state) {
  validateState(state);
  const end = state.asOf;
  const first = windowStart(end);
  const start =
    state.memberStart && state.memberStart > first ? state.memberStart : first;
  const baseline = state.baseline;
  const records = [...postedRecords(state)];
  const snap =
    baseline.total === null
      ? null
      : snapshotBreakdown(state, records, start, end);
  const postedOther = amounts(),
    plans = amounts();
  const options = new Set(state.includedOptions ?? []);
  let expired = 0,
    undatedReturn = 0,
    simulatedReturn = 0;
  for (const record of records) {
    if (
      record.date < first &&
      (!state.memberStart || record.date >= state.memberStart)
    )
      expired += record.points;
    if (!inWindow(record.date, start, end)) continue;
    if (snap && inWindow(record.date, snap.first, baseline.date)) continue;
    add(record, postedOther);
  }
  if (
    snap &&
    baseline.date < first &&
    (!state.memberStart || state.memberStart <= snap.first)
  )
    expired += snap.residual;
  for (const trip of state.trips) {
    if (trip.status === "option" && !options.has(trip.id)) continue;
    if (!trip.inDate) undatedReturn += trip.inPoints;
    if (
      state.simulatePendingReturns &&
      !isPosted(trip, "in") &&
      !trip.inDate &&
      inWindow(trip.outDate, start, end)
    ) {
      simulatedReturn += trip.inPoints;
      add({ points: trip.inPoints, own: trip.own ? trip.inPoints : 0 }, plans);
    }
    for (const direction of directions) {
      if (isPosted(trip, direction)) continue;
      const record = legRecord(trip, direction);
      if (record.date && inWindow(record.date, start, end)) add(record, plans);
    }
  }
  const postedKnown = postedOther.points + (snap?.inside.points ?? 0);
  const posted = postedKnown + (snap?.guaranteedResidual ?? 0);
  const totalMin = posted + plans.points;
  const totalMax = postedKnown + (snap?.possibleResidual ?? 0) + plans.points;
  const ownMin = postedOther.fixedOwn + plans.fixedOwn + (snap?.minOwn ?? 0);
  const ownMax =
    postedOther.fixedOwn +
    postedOther.unknownOwn +
    plans.fixedOwn +
    (snap?.maxOwn ?? 0);
  if (![totalMax, expired, undatedReturn].every(Number.isSafeInteger))
    invalid("積分總額超過支援範圍。");
  return {
    start,
    end,
    totalMin,
    totalMax,
    ownMin,
    ownMax,
    unknownHistory: snap?.residual ?? 0,
    planned: plans.points,
    posted,
    expired,
    undatedReturn,
    simulatedReturn,
    qualified: totalMin >= 1400 && ownMin >= 700,
    possibleQualified: totalMax >= 1400 && ownMax >= 700,
  };
}
