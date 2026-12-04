import { rules } from "./month-engine.mjs";
import {
  groupOptions,
  eligibleOptions,
  strategyOptions,
} from "./fare-candidates.mjs?v=15";
import { monthlyCredits } from "./trip-credit.mjs?v=8";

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

// A fit is measured when the threshold is first crossed. Expiry in a later
// month must never make a larger upgrade look like an exact match.
function compareFitEffort(a, b) {
  return (
    a.points - b.points ||
    a.count - b.count ||
    a.missing - b.missing ||
    (!a.missing && !b.missing ? a.cash - b.cash : 0)
  );
}

function fitResult(state, nowMonth, path) {
  const picks = [];
  for (let node = path; node?.option; node = node.parent) {
    const { planId, optionId } = node.option;
    if (optionId !== null) picks.push({ planId, optionId });
  }
  picks.reverse();
  const f = forecast(state, nowMonth, picks);
  const first = f.trajectory.find((row) => row.qualified);
  return {
    reason: null,
    basis: "fit",
    reached: !!first,
    earliest: f.earliest,
    fitMonth: f.earliest,
    fitExcess: first ? first.total - f.target : null,
    cost: path.missing ? null : path.cash,
    incomplete: !!path.missing,
    peak: f.peak,
    peakMonth: f.peakMonth,
    gap: Math.max(0, f.target - f.peak),
    picks,
  };
}

const emptyFitPath = {
  points: 0,
  count: 0,
  cash: 0,
  missing: 0,
  score: 0,
  prior: [],
};
function addFare(parent, option) {
  return {
    parent,
    option,
    points: parent.points + option.points,
    count: parent.count + option.count,
    missing: parent.missing + option.missing,
    cash: parent.cash + option.cash,
  };
}

// For a given month, keep the smallest attainable surplus and then minimize
// the total points purchased, tickets and known full-package price. Usually
// one window suffices. Earlier-window limits are only needed when the relaxed
// solution already qualified before this month with a larger surplus.
function fitForMonth(groups, rows, target, at, prior, budget, maxExcess) {
  const gap = Math.max(0, target - rows[at].total);
  const choices = groups.map((group) => {
    const distinct = new Map();
    for (const o of group) {
      const key = prior.length
        ? [o.byMonth[at], ...prior.map((i) => o.byMonth[i])].join("/")
        : o.byMonth[at];
      const old = distinct.get(key);
      if (!old || compareFitEffort(o, old) < 0) distinct.set(key, o);
    }
    return [...distinct.values()];
  });
  const remaining = Array(choices.length + 1).fill(0);
  for (let i = choices.length - 1; i >= 0; i--)
    remaining[i] =
      remaining[i + 1] +
      choices[i].reduce((n, o) => Math.max(n, o.byMonth[at]), 0);
  let states = new Map([[0, { ...emptyFitPath, prior: prior.map(() => 0) }]]);
  for (const [i, group] of choices.entries()) {
    const next = new Map();
    budget.remaining -= states.size * group.length;
    if (budget.remaining < 0) return null;
    for (const parent of states.values()) {
      for (const option of group) {
        const score = parent.score + option.byMonth[at];
        if (
          score + remaining[i + 1] < gap ||
          rows[at].total + score > target + maxExcess
        )
          continue;
        const history = prior.length
          ? prior.map((month, k) => parent.prior[k] + option.byMonth[month])
          : parent.prior;
        if (prior.some((month, k) => rows[month].total + history[k] >= target))
          continue;
        const capped = Math.min(gap, score);
        const key = prior.length ? [capped, ...history].join("/") : capped;
        const old = next.get(key);
        if (old && old.score < score) continue;
        const candidate = addFare(parent, option);
        if (!old || score < old.score || compareFitEffort(candidate, old) < 0)
          next.set(key, { ...candidate, score, prior: history });
      }
    }
    states = next;
  }
  let winner = null;
  for (const path of states.values())
    if (
      !winner ||
      path.score < winner.score ||
      (path.score === winner.score && compareFitEffort(path, winner) < 0)
    )
      winner = path;
  return winner;
}

function windowCredits(t, rows, plan, option) {
  const credits = monthlyCredits(plan, option)
    .map((c) => ({ month: index(c.month), points: c.points }))
    .filter((c) => c.month >= t.now && c.month <= t.end);
  return rows.map((_, i) => {
    const month = t.now + i;
    const start = effectiveStart(t, month);
    return credits.reduce(
      (sum, c) => sum + (c.month >= start && c.month <= month ? c.points : 0),
      0,
    );
  });
}

function recommendFit(state, nowMonth) {
  const t = term(state, nowMonth);
  const base = forecast(state, nowMonth);
  const empty = {
    reason: t.reason,
    basis: "fit",
    fitMonth: null,
    fitExcess: null,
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
  if (state.plans.some((p) => p.required && !p.options.length))
    return { ...empty, reason: "no-options" };
  const plans = state.plans.filter((p) => p.options.length);
  if (!plans.length) return { ...empty, reason: "no-plans" };
  const rows = base.trajectory;
  const groups = plans.map((plan) => {
    const options = groupOptions(
      plan.options,
      !!plan.returnMonth && plan.returnMonth !== plan.month,
    ).map((o) => {
      return {
        planId: plan.id,
        optionId: o.id,
        points: o.points,
        count: 1,
        cash: o.price ?? 0,
        missing: o.price === null ? 1 : 0,
        byMonth: windowCredits(t, rows, plan, o),
      };
    });
    if (!plan.required)
      options.unshift({
        planId: plan.id,
        optionId: null,
        points: 0,
        count: 0,
        cash: 0,
        missing: 0,
        byMonth: rows.map(() => 0),
      });
    return options;
  });
  const basicGroups = groups.map((group) => {
    const minimum = group.reduce((best, o) =>
      compareFitEffort(o, best) < 0 ? o : best,
    );
    return group.filter(
      (o) => o.points === minimum.points && o.count === minimum.count,
    );
  });
  const canHit = (choices, at) =>
    rows[at].total +
      choices.reduce(
        (total, group) =>
          total + group.reduce((n, o) => Math.max(n, o.byMonth[at]), 0),
        0,
      ) >=
    base.target;
  // If the required trips at their basic levels are sufficient, never add an
  // upgrade just to match a smaller post-expiry balance later.
  const candidates = rows.some((_, i) => canHit(basicGroups, i))
    ? basicGroups
    : groups;
  const budget = { remaining: 2500000 };
  const possible = [];
  let best = null,
    bestPath = null;
  for (const [at, row] of rows.entries()) {
    if (!canHit(candidates, at)) continue;
    if (
      at &&
      row.total <= rows[at - 1].total &&
      !candidates.some((g) => g.some((o) => o.byMonth[at] > o.byMonth[at - 1]))
    )
      continue;
    function consider(path) {
      const result = fitResult(state, nowMonth, path);
      if (
        !best ||
        result.fitExcess < best.fitExcess ||
        (result.fitExcess === best.fitExcess &&
          (compareFitEffort(path, bestPath) < 0 ||
            (compareFitEffort(path, bestPath) === 0 &&
              result.earliest < best.earliest)))
      ) {
        best = result;
        bestPath = path;
      }
      return result;
    }
    const relaxed = fitForMonth(
      candidates,
      rows,
      base.target,
      at,
      [],
      budget,
      best?.fitExcess ?? Infinity,
    );
    if (budget.remaining < 0) return { ...empty, reason: "too-complex" };
    if (relaxed) {
      const result = consider(relaxed);
      const bound = row.total + relaxed.score - base.target;
      if (
        result.earliest !== row.month &&
        (bound < best.fitExcess ||
          (bound === best.fitExcess && compareFitEffort(relaxed, bestPath) < 0))
      ) {
        const constrained = fitForMonth(
          candidates,
          rows,
          base.target,
          at,
          possible,
          budget,
          best.fitExcess,
        );
        if (budget.remaining < 0) return { ...empty, reason: "too-complex" };
        if (constrained) consider(constrained);
      }
    }
    possible.push(at);
    if (row.total >= base.target) break;
  }
  if (best) return best;
  const basic = basicGroups.reduce(
    (p, g) =>
      addFare(
        p,
        g.reduce((a, b) => (compareFitEffort(a, b) <= 0 ? a : b)),
      ),
    emptyFitPath,
  );
  return fitResult(state, nowMonth, basic);
}

// Each trip may use exactly one offer. For one given window the highest
// possible total is the sum of its best offer from each trip in that window.
function cabinCeiling(state, nowMonth, plans, base) {
  const t = term(state, nowMonth);
  const rows = base.trajectory;
  const totals = rows.map((row) => row.total);
  const choices = rows.map(() => []);
  for (const plan of plans) {
    const offers = plan.options
      .map((option) => {
        const credits = windowCredits(t, rows, plan, option);
        return { option, credits, maximum: Math.max(0, ...credits) };
      })
      .filter((offer) => plan.required || offer.maximum > 0);
    if (!offers.length) continue;
    rows.forEach((_, i) => {
      const best = offers.reduce((a, b) =>
        b.credits[i] > a.credits[i] ||
        (b.credits[i] === a.credits[i] && b.maximum > a.maximum)
          ? b
          : a,
      );
      totals[i] += best.credits[i];
      choices[i].push({ planId: plan.id, optionId: best.option.id });
    });
  }
  const peak = Math.max(...totals);
  return { peak, picks: choices[totals.indexOf(peak)] ?? [] };
}

// Only D/D tickets and posted or booked points prove that the all-business
// benchmark can qualify. Individually fixed non-D legs remain in the user's
// actual forecast without contributing to this benchmark.
function cabinRecommendation(state, nowMonth, strategy) {
  const base = forecast(state, nowMonth);
  const business = state.plans.map((plan) => {
    const pinned = Object.values(plan.legSelection ?? {}).filter(Boolean);
    const options = pinned.some((code) => code !== "D")
      ? []
      : strategyOptions(plan.options, "business");
    return { ...plan, options };
  });
  const mixedAvailable =
    !base.reason &&
    (base.earliest !== null ||
      cabinCeiling(state, nowMonth, business, base).peak >= base.target);
  const effectiveStrategy =
    strategy === "mixed" && !mixedAvailable ? "business" : strategy;
  const candidates = state.plans.map((plan) => {
    let options = strategyOptions(
      plan.options,
      effectiveStrategy,
      plan.legSelection,
    );
    // Older manual plans with a single saved score identify a fixed trip even
    // if their personal description does not identify a booking code.
    if (!options.length && plan.fixedOffer) options = plan.options;
    return { ...plan, options };
  });
  const unavailablePlanIds = candidates
    .filter((plan) => plan.required && !plan.options.length)
    .map((plan) => plan.id);
  const plans = candidates.filter((plan) => plan.options.length);
  const required = plans.filter((plan) => plan.required);
  const requiredSuffice =
    effectiveStrategy !== "mixed" &&
    !base.reason &&
    required.length > 0 &&
    required.length < plans.length &&
    (base.earliest !== null ||
      cabinCeiling(state, nowMonth, required, base).peak >= base.target);
  // These modes never rank offers by price, including ties between identical
  // point allocations. Preserve entered prices on the actual saved tickets.
  const unpriced = {
    ...state,
    plans: (requiredSuffice ? required : plans).map((plan) => ({
      ...plan,
      options: plan.options.map((option) => ({ ...option, price: null })),
    })),
  };
  let result = recommendFit(unpriced, nowMonth);
  if (!base.reason && result.reason === "no-plans") {
    if (unavailablePlanIds.length) result = { ...result, reason: "no-options" };
    else if (base.earliest)
      result = fitResult(unpriced, nowMonth, emptyFitPath);
  }
  let pickedFrom = plans;
  if (!result.reason && !result.reached && effectiveStrategy !== "mixed") {
    // In custom mode, try every allowed cabin for a qualifying combination
    // first. If none qualifies, give undecided legs D where it is available.
    if (effectiveStrategy === "custom") {
      pickedFrom = plans.map((plan) => {
        if (plan.cabinMode !== "auto") return plan;
        const options = strategyOptions(
          plan.options,
          "business",
          plan.legSelection,
        );
        return options.length ? { ...plan, options } : plan;
      });
    }
    const ceiling = cabinCeiling(state, nowMonth, pickedFrom, base);
    const f = forecast(state, nowMonth, ceiling.picks);
    result = {
      ...result,
      picks: ceiling.picks,
      peak: f.peak,
      peakMonth: f.peakMonth,
      gap: f.target - f.peak,
    };
  }
  let cost = 0;
  const picks = result.picks.map((pick) => {
    const offer = pickedFrom
      .find((p) => p.id === pick.planId)
      .options.find((o) => o.id === pick.optionId);
    if (offer.price == null) cost = null;
    else if (cost !== null) cost += offer.price;
    return { ...pick, label: offer.label };
  });
  return {
    ...result,
    picks,
    cost: result.reason ? null : cost,
    incomplete: cost === null,
    mixedAvailable,
    unavailablePlanIds,
    effectiveStrategy,
    strategy: effectiveStrategy,
    basis: effectiveStrategy,
  };
}

// Compare real quotes when they achieve the best attainable result. If an
// unpriced cabin can close a larger gap, advise on points alone. Using points
// as the optimizer's objective minimizes the points bought across the whole
// itinerary, including mandatory trips; that objective is never shown as cash.
export function recommendPlanning(state, nowMonth, preferences) {
  const plans = (state.plans ?? [])
    .filter((plan) => inPlanningHorizon(plan, nowMonth))
    .map((plan) => ({
      ...plan,
      fixedOffer: plan.cabinMode !== "auto" && plan.options.length === 1,
      options: eligibleOptions(plan.options, preferences),
    }));
  const filtered = {
    ...state,
    plans: plans.filter((p) => p.required || p.options.length),
  };
  if (
    ["custom", "business", "economy", "mixed"].includes(preferences?.strategy)
  )
    return cabinRecommendation(filtered, nowMonth, preferences.strategy);
  if (
    preferences?.strategy &&
    plans.length &&
    plans.every((p) => !p.required)
  ) {
    const baseline = fitResult(filtered, nowMonth, emptyFitPath);
    if (baseline.reached) return { ...baseline, basis: preferences.strategy };
  }
  if (preferences?.strategy === "fit") return recommendFit(filtered, nowMonth);
  const priced = recommend(filtered, nowMonth);
  if (
    plans.some((plan) => plan.required && !plan.options.length) &&
    priced.reason === "missing-prices"
  )
    return {
      ...priced,
      reason: "no-options",
      basis: preferences?.strategy ?? "points",
    };
  if (preferences?.strategy === "price") {
    if (priced.reason || priced.reached) return { ...priced, basis: "price" };
    // No quoted package can qualify. Keep the required trips at their lowest
    // entered prices and leave optional trips out of the recommendation.
    const picks = [];
    let cost = 0;
    for (const plan of plans.filter((p) => p.required)) {
      const cheapest = plan.options
        .filter((o) => o.price != null)
        .reduce((a, b) =>
          b.price < a.price || (a.price === b.price && b.points < a.points)
            ? b
            : a,
        );
      picks.push({ planId: plan.id, optionId: cheapest.id });
      cost += cheapest.price;
    }
    const f = forecast(filtered, nowMonth, picks);
    return {
      ...priced,
      basis: "price",
      cost,
      picks,
      peak: f.peak,
      peakMonth: f.peakMonth,
      gap: f.target - f.peak,
    };
  }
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
