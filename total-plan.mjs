import { rules } from "./month-engine.mjs";
import { groupOptions, isGroupFare } from "./fare-candidates.mjs?v=6";
import { monthlyCredits } from "./trip-credit.mjs";

function index(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error("請選擇有效月份。");
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
}
function monthAt(number) {
  return (
    Math.floor(number / 12) + "-" + String((number % 12) + 1).padStart(2, "0")
  );
}

function term(state, nowMonth) {
  const rule = rules[state.tier]?.[state.mode];
  const now = index(nowMonth);
  const start = state.memberStart ? index(state.memberStart.slice(0, 7)) : null;
  const expiry = state.memberEnd ? index(state.memberEnd.slice(0, 7)) : null;
  const end = Math.min(now + 12, expiry ?? Infinity);
  const renew = rule?.period === "membership";
  let reason = null;
  if (!rule) reason = "unsupported";
  else if (renew && (start === null || expiry === null))
    reason = "membership-dates";
  else if (
    (start !== null && expiry !== null && start > expiry) ||
    (renew && expiry - start > 24)
  )
    reason = "membership-range";
  else if (end < now) reason = "membership-ended";
  return { rule, now, start, end, renew, reason };
}
function effectiveStart(t, end) {
  return Math.max(t.start ?? -Infinity, t.renew ? -Infinity : end - 11);
}

/** Each month includes only earned, booked and chosen plan points inside its window. */
export function forecast(state, nowMonth, picks = []) {
  const t = term(state, nowMonth);
  const result = {
    reason: t.reason,
    target: t.rule?.total ?? null,
    current: null,
    earliest: null,
    peak: null,
    peakMonth: null,
    end: t.reason ? null : monthAt(t.end),
    trajectory: [],
  };
  if (t.reason) return result;
  const earned = new Map(),
    booked = new Map(),
    planned = new Map();
  const pickedByPlan = new Map(picks.map((p) => [p.planId, p.optionId]));
  for (const plan of state.plans ?? []) {
    if (!pickedByPlan.has(plan.id)) continue;
    const offer = plan.options.find(
      (option) => option.id === pickedByPlan.get(plan.id),
    );
    if (!offer) continue;
    for (const credit of monthlyCredits(plan, offer)) {
      const m = index(credit.month);
      if (m >= t.now && m <= t.end)
        planned.set(m, (planned.get(m) ?? 0) + credit.points);
    }
  }
  for (const row of state.records) {
    const m = index(row.month);
    const sums =
      row.kind === "past" ? earned : row.kind === "booked" ? booked : null;
    if (!sums || (sums === earned ? m > t.now : m < t.now) || m > t.end)
      continue;
    sums.set(m, (sums.get(m) || 0) + row.points);
  }
  for (let end = t.now; end <= t.end; end++) {
    const start = effectiveStart(t, end);
    let actual = 0,
      scheduled = 0,
      proposed = 0;
    for (let m = start; m <= end; m++) {
      actual += earned.get(m) || 0;
      scheduled += booked.get(m) || 0;
      proposed += planned.get(m) || 0;
    }
    const total = actual + scheduled + proposed;
    const month = monthAt(end);
    result.trajectory.push({
      month,
      total,
      earned: actual,
      booked: scheduled,
      planned: proposed,
      qualified: total >= result.target,
    });
    if (end === t.now) result.current = actual;
    if (result.earliest === null && total >= result.target)
      result.earliest = month;
    if (result.peak === null || total > result.peak) {
      result.peak = total;
      result.peakMonth = month;
    }
  }
  return result;
}

function stateBetter(a, b) {
  if (a.cost !== b.cost) return a.cost < b.cost;
  if (a.count !== b.count) return a.count < b.count;
  return a.score > b.score;
}
function packageBetter(a, b) {
  if (a.reached !== b.reached) return a.reached;
  if (!a.reached && a.peak !== b.peak) return a.peak > b.peak;
  if (a.cost !== b.cost) return a.cost < b.cost;
  if (a.reached && a.earliest !== b.earliest) return a.earliest < b.earliest;
  if (a.picks.length !== b.picks.length) return a.picks.length < b.picks.length;
  if (a.peak !== b.peak) return a.peak > b.peak;
  return a.peakMonth < b.peakMonth;
}
function packageProjection(t, baseline, path) {
  const picks = [],
    increments = new Map();
  for (let node = path; node?.parent; node = node.parent) {
    if (!node.option) continue;
    const { plan, option } = node;
    picks.push({ planId: plan.id, optionId: option.id });
    for (const { month, points } of option.credits)
      increments.set(month, (increments.get(month) ?? 0) + points);
  }
  picks.reverse();
  let earliest = null,
    peak = -1,
    peakMonth = null;
  for (const row of baseline.trajectory) {
    const end = index(row.month),
      start = effectiveStart(t, end);
    let total = row.total;
    for (const [month, points] of increments)
      if (month >= start && month <= end) total += points;
    if (earliest === null && total >= baseline.target) earliest = row.month;
    if (total > peak) {
      peak = total;
      peakMonth = row.month;
    }
  }
  return {
    cost: path.cost,
    reached: earliest !== null,
    earliest,
    peak,
    peakMonth,
    gap: Math.max(0, baseline.target - peak),
    picks,
  };
}

// One multiple-choice knapsack per possible qualification month. The capped
// score is sufficient for deciding cheapest attainment in that particular window.
// Outside-window mandatory quotes still contribute their full cash price.
function cheapestForMonth(t, baseline, row, plans, budget) {
  const gap = Math.max(0, baseline.target - row.total);
  const end = index(row.month),
    start = effectiveStart(t, end);
  let states = new Map([[0, { cost: 0, score: 0, count: 0, parent: null }]]);
  for (const plan of plans) {
    // Multiple tickets with the same points in this window are equivalent for
    // this month's objective. Other months evaluate both orientations again.
    const choices = new Map();
    for (const option of plan.quotes) {
      let score = 0;
      if (gap > 0) {
        for (const { month, points } of option.credits)
          if (month >= start && month <= end) score += points;
      }
      const earlier = choices.get(score);
      if (
        !earlier ||
        option.price < earlier.price ||
        (option.price === earlier.price && option.points > earlier.points)
      )
        choices.set(score, option);
    }
    if (!plan.required) choices.set(0, null);
    const options = [...choices];
    budget.remaining -= states.size * options.length;
    if (budget.remaining < 0) return null;
    const next = new Map();
    for (const parent of states.values()) {
      for (const [additional, option] of options) {
        const score = parent.score + additional;
        const key = Math.min(gap, score);
        const candidate = {
          cost: parent.cost + (option?.price ?? 0),
          score,
          count: parent.count + (option ? 1 : 0),
          parent,
          plan,
          option,
        };
        const existing = next.get(key);
        if (!existing || stateBetter(candidate, existing))
          next.set(key, candidate);
      }
    }
    states = next;
  }
  let maximum = -1,
    winner = null;
  for (const [score, path] of states)
    if (score > maximum) {
      maximum = score;
      winner = path;
    }
  return packageProjection(t, baseline, winner);
}

function inPlanningHorizon(plan, nowMonth) {
  const last = monthAt(index(nowMonth) + 12);
  return [plan.month, plan.returnMonth ?? plan.month].some(
    (month) => month >= nowMonth && month <= last,
  );
}

export function recommend(state, nowMonth) {
  const t = term(state, nowMonth);
  const baseline = forecast(state, nowMonth);
  const empty = {
    reason: t.reason,
    reached: false,
    cost: null,
    earliest: null,
    peak: null,
    peakMonth: null,
    gap: null,
    picks: [],
    incomplete: false,
  };
  if (t.reason) return empty;
  const plans = [];
  let incomplete = false;
  for (const entry of state.plans ?? []) {
    if (!inPlanningHorizon(entry, nowMonth)) continue;
    const quotes = entry.options.filter((o) => o.price !== null);
    if (!quotes.length || quotes.length !== entry.options.length)
      incomplete = true;
    if (!quotes.length && entry.required)
      return { ...empty, reason: "missing-prices", incomplete: true };
    if (!quotes.length) continue;
    plans.push({
      id: entry.id,
      required: entry.required,
      quotes: quotes.map((option) => ({
        ...option,
        credits: monthlyCredits(entry, option)
          .map((credit) => ({
            month: index(credit.month),
            points: credit.points,
          }))
          .filter(({ month }) => month >= t.now && month <= t.end),
      })),
    });
  }
  if (!plans.length)
    return {
      ...empty,
      reason: incomplete ? "missing-prices" : "no-plans",
      incomplete,
    };
  const budget = { remaining: 2_500_000 };
  let best = null;
  for (const row of baseline.trajectory) {
    const choice = cheapestForMonth(t, baseline, row, plans, budget);
    if (!choice) return { ...empty, reason: "too-complex", incomplete };
    if (!best || packageBetter(choice, best)) best = choice;
  }
  return { ...best, reason: null, incomplete };
}

// Compare real quotes when they achieve the best attainable result. If an
// unpriced cabin can close a larger gap, advise on points alone. Using points
// as the optimizer's objective minimizes the points bought across the whole
// itinerary, including mandatory trips; that objective is never shown as cash.
export function recommendPlanning(state, nowMonth) {
  const plans = (state.plans ?? [])
    .filter((plan) => inPlanningHorizon(plan, nowMonth))
    .map((plan) => ({
      ...plan,
      options: plan.options.filter((option) => !isGroupFare(option.label)),
    }));
  const priced = recommend({ ...state, plans }, nowMonth);
  if (
    plans.some((plan) => plan.required && !plan.options.length) &&
    priced.reason === "missing-prices"
  )
    return { ...priced, reason: "no-options", basis: "points" };
  if (
    !priced.incomplete ||
    priced.reached ||
    (priced.reason !== null && priced.reason !== "missing-prices")
  )
    return { ...priced, basis: "price" };

  const pointPlans = plans
    .filter((plan) => plan.options.length)
    .map((plan) => ({
      ...plan,
      options: groupOptions(
        plan.options,
        !!plan.returnMonth && plan.returnMonth !== plan.month,
      ).map((option) => ({
        ...option,
        price: option.points,
      })),
    }));
  const byPoints = recommend({ ...state, plans: pointPlans }, nowMonth);
  if (
    !priced.reason &&
    !byPoints.reason &&
    !byPoints.reached &&
    priced.peak >= byPoints.peak
  )
    return { ...priced, basis: "price" };
  return { ...byPoints, cost: null, incomplete: true, basis: "points" };
}
