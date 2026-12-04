import { cities, fares } from "./fare.mjs?v=7";

// Booking codes identify fare families; the class names and labels are shared
// with older saved forms. https://www.china-airlines.com/tw/zh/member/miles/earning/flight
export const fareFamilies = [
  ["L", "經濟艙特惠"],
  ["RQHN", "經濟艙基本"],
  ["KVT", "經濟艙標準"],
  ["YBM", "經濟艙靈活"],
  ["E", "豪華經濟艙基本"],
  ["A", "豪華經濟艙標準"],
  ["UW", "豪華經濟艙靈活"],
  ["D", "商務艙基本"],
  ["C", "商務艙標準"],
  ["J", "商務艙靈活"],
].map(([id, name]) => ({ id, name, label: name + " " + [...id].join("/") }));

export const defaultFarePreferences = Object.freeze({
  hideBusinessExceptD: true,
  hideEconomyL: true,
});

function hiddenFamily(id, preferences) {
  return (
    (preferences?.hideBusinessExceptD && (id === "C" || id === "J")) ||
    (preferences?.hideEconomyL && id === "L")
  );
}

export function visibleFareFamilies(preferences) {
  return fareFamilies.filter(({ id }) => !hiddenFamily(id, preferences));
}

const oldLabels = new Map(
  fareFamilies.map((family) => [family.name, family.label]),
);
for (const fare of fares) {
  const family = fareFamilies.find((entry) => entry.id.includes(fare.code));
  if (!family) continue;
  for (const label of [fare.code, fare.label, fare.short])
    oldLabels.set(label, family.name + " " + fare.code);
}
const oldGroup = fares.find((fare) => fare.code === "G");
const groupLabels = new Set([
  "G",
  "團體",
  "經濟艙團體",
  oldGroup.label,
  oldGroup.short,
]);
// v1 migrations used a distinct label per direction (for example, 去程 A／回程 U).
// Match whole directional segments, leaving personal descriptions unchanged.
const savedLeg = /^(去程|回程)\s*([A-Z])(?:\s*艙)?$/;
export function isGroupFare(label) {
  return (
    groupLabels.has(label.trim()) ||
    label.split(/[／/]/).some((leg) => savedLeg.exec(leg.trim())?.[2] === "G")
  );
}

export function chineseFareLabel(label) {
  if (isGroupFare(label)) return "已存票種";
  const known = oldLabels.get(label.trim());
  if (known) return known;
  // Older automatic plans can contain multiple families at a single score.
  const parts = label.split("／").map((part) => part.trim());
  if (parts.length > 1 && parts.every((part) => oldLabels.has(part)))
    return parts.map((part) => oldLabels.get(part)).join("／");
  const segments = label
    .split(/[／/](?=\s*(?:去程|回程))/)
    .map((leg) => savedLeg.exec(leg.trim()));
  if (segments.every((match) => match && oldLabels.has(match[2])))
    return segments
      .map(([, direction, code]) => direction + oldLabels.get(code))
      .join("、");
  return label;
}

// Match whole, known booking labels only. A personal quote can contain an
// airport code or a letter such as C without being a business-class fare.
const codesByLabel = new Map();
for (const family of fareFamilies) {
  for (const label of [family.id, family.name, family.label])
    codesByLabel.set(label, family.id);
  for (const code of family.id) {
    codesByLabel.set(code, code);
    codesByLabel.set(family.name + " " + code, code);
  }
}

function bookingCodes(leg) {
  const name = leg.trim().replace(/^(去程|回程)\s*/, "");
  if (groupLabels.has(name)) return "G";
  const label = oldLabels.get(name) ?? name;
  const known = codesByLabel.get(label);
  if (known) return known;
  // Old backups may use "商務艙 D", an exact "H 艙", or a subset such as
  // "經濟艙基本 Q/H". Accept complete, consistent fare labels only.
  const match =
    /^(?:(商務艙|豪華經濟艙|經濟艙)(特惠|基本|標準|靈活|團體)?\s*)?([A-Z](?:\/[A-Z])*)(?:\s*艙)?$/.exec(
      label,
    );
  if (!match) return null;
  const [, cabin, familyName, tokens] = match;
  const codes = tokens.replaceAll("/", "");
  if (codes === "G" && (!cabin || cabin === "經濟艙")) return "G";
  const family = fareFamilies.find((f) =>
    [...codes].every((c) => f.id.includes(c)),
  );
  if (
    !family ||
    (cabin && !family.name.startsWith(cabin)) ||
    (familyName && family.name !== cabin + familyName)
  )
    return null;
  return codes;
}

function filterAlternatives(options, matches) {
  return options.flatMap((offer) => {
    if (isGroupFare(offer.label)) return [];
    const label = chineseFareLabel(offer.label);
    const alternatives = label.split(/／(?!\s*回程)/);
    const allowed = alternatives.filter((choice) => {
      const [outbound, inbound = outbound] =
        choice.split(/(?:、|／|\/)\s*(?=回程)/);
      return matches(bookingCodes(outbound), bookingCodes(inbound));
    });
    if (!allowed.length) return [];
    return allowed.length === alternatives.length
      ? [offer]
      : [{ ...offer, label: allowed.join("／") }];
  });
}

export function eligibleOptions(options, preferences) {
  const allowed = (codes) => codes !== "G" && !hiddenFamily(codes, preferences);
  return filterAlternatives(
    options,
    (out, back) => allowed(out) && allowed(back),
  );
}

const economyCodes = "LRQHNKVTYBM";

function matchesStrategy(codes, strategy, pinned) {
  if (codes === "G") return false;
  if (pinned)
    return !!codes && [...codes].some((code) => pinned.includes(code));
  if (strategy === "mixed" || strategy === "custom") return true;
  if (!codes) return false;
  return strategy === "business"
    ? codes === "D"
    : [...codes].every((code) => economyCodes.includes(code));
}

// One offer can name several cabins worth identical points. Return the actual
// matching alternatives and retain its ID and both leg credits for booking.
export function strategyOptions(options, strategy, legSelection = {}) {
  return filterAlternatives(
    options,
    (out, back) =>
      matchesStrategy(out, strategy, legSelection?.outbound) &&
      matchesStrategy(back, strategy, legSelection?.inbound),
  );
}

// Multiple real quotes may use different codes in the same fare family.
function compactLabels(labels) {
  const grouped = new Map();
  for (const label of labels) {
    const family = fareFamilies.find((f) => label.startsWith(f.name + " "));
    const codes = family && label.slice(family.name.length + 1).split("/");
    if (
      !codes ||
      !codes.every((code) => code.length === 1 && family.id.includes(code))
    ) {
      grouped.set(label, label);
      continue;
    }
    const combined = grouped.get(family) ?? new Set();
    for (const code of codes) combined.add(code);
    grouped.set(family, combined);
  }
  return [...grouped]
    .map(([family, combined]) =>
      typeof family === "string"
        ? family
        : family.name +
          " " +
          [...family.id].filter((code) => combined.has(code)).join("/"),
    )
    .join("／");
}

// Keep each original offer intact. A displayed group points to the cheapest
// actual quote for its score; absent prices cannot undercut a genuine quote.
export function groupOptions(options, splitMonths = false) {
  const groups = new Map();
  for (const offer of options) {
    if (isGroupFare(offer.label)) continue;
    const label = chineseFareLabel(offer.label);
    const key = splitMonths
      ? offer.points + ":" + offer.outboundPoints
      : offer.points;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        id: offer.id,
        labels: [label],
        ids: [offer.id],
        points: offer.points,
        ...(splitMonths ? { outboundPoints: offer.outboundPoints } : {}),
        price: offer.price,
      });
      continue;
    }
    group.ids.push(offer.id);
    if (!group.labels.includes(label)) group.labels.push(label);
    if (
      offer.price !== null &&
      (group.price === null || offer.price < group.price)
    ) {
      group.id = offer.id;
      group.price = offer.price;
    }
  }
  return Array.from(groups.values(), (group) => ({
    ...group,
    label: compactLabels(group.labels),
  })).sort(
    (a, b) =>
      a.points - b.points || (a.outboundPoints ?? 0) - (b.outboundPoints ?? 0),
  );
}

// Estimated one-way points for each fareFamilies column, in order. The June
// 2026 observations are route-specific calculator readings published by the
// person who queried them. North America uses the published route table below.
// Remaining rows retain the site's older estimates (classic.html). A null
// means the source has no usable estimate for that cabin.
const observed =
  "https://littlex.org/services/china-airlines-consulting-22routes-20260616/";
const legacy = "./classic.html";
const routeTable =
  "https://jazztalk.tw/china-airlines-dynasty-member-new-system-guide/";
// The published table explicitly lists these airports together. These are
// planning estimates; an actual passenger's posted points take precedence.
const northAmericaWest = [33, 40, 60, 85, 85, 90, 100, 105, 125, 140];
const tokyo = [12, 16, 18, 24, 24, 26, 30, 32, 39, 43];
const legacyEurope = [null, 40, 60, 85, 85, 90, 100, 105, 125, 150];
const longPacific = [null, 25, 40, 55, 55, 60, 65, 75, 85, 100];
const routeData = {
  HAN: [observed, [6, 8, 10, 16, 16, 18, 22, 24, 30, 32]],
  YVR: [routeTable, northAmericaWest],
  LAX: [routeTable, northAmericaWest],
  TYO: [observed, tokyo],
  NRT: [observed, tokyo],
  HND: [observed, tokyo],
  FUK: [observed, [10, 14, 16, 22, 22, 24, 28, 30, 36, 40]],
  // Only the economy and business cabins are considered for this route.
  SIN: [legacy, [null, 16, 18, 24, null, null, null, 32, 39, 43]],
  KIX: [observed, tokyo],
  CTS: [observed, [14, 18, 20, 26, 26, 28, 32, 34, 40, 45]],
  ICN: [observed, [8, 10, 12, 18, 18, 20, 24, 26, 32, 34]],
  SGN: [observed, [null, 8, 10, 16, 16, 18, 22, 24, 30, 32]],
  ONT: [routeTable, northAmericaWest],
  SEA: [routeTable, northAmericaWest],
  SFO: [routeTable, northAmericaWest],
  PHX: [routeTable, northAmericaWest],
  JFK: [routeTable, [38, 45, 65, 90, 90, 95, 105, 110, 130, 145]],
  FRA: [observed, [33, 40, 60, 85, 85, 90, 100, 105, 125, 150]],
  LHR: [legacy, legacyEurope],
  MEL: [legacy, longPacific],
  BNE: [observed, [18, 25, 40, 55, 55, 60, 65, 75, 85, 100]],
};

export const countries = [
  ["US", "美國"],
  ["JP", "日本"],
  ["CA", "加拿大"],
  ["VN", "越南"],
  ["SG", "新加坡"],
  ["KR", "韓國"],
  ["AU", "澳洲"],
  ["DE", "德國"],
  ["GB", "英國"],
].map(([id, label]) => ({ id, label }));

const sourceLabels = new Map([
  [observed, "積分查詢紀錄"],
  [routeTable, "航線對照表估值"],
  [legacy, "舊版航線估值"],
]);

export const routes = cities.map((city) => {
  const [sourceUrl] = routeData[city.id];
  return {
    id: city.id,
    label: city.label,
    short: city.short,
    countryCode: city.countryCode,
    country: countries.find(({ id }) => id === city.countryCode).label,
    sourceLabel: sourceLabels.get(sourceUrl),
    sourceUrl,
  };
});

// Keep the full catalog for historical fares and only limit new selections.
export function routesForCountry(countryCode, savedDestination) {
  return routes.filter(
    ({ id, countryCode: country }) =>
      country === countryCode &&
      (id === savedDestination || (id !== "HND" && id !== "TYO")),
  );
}

export function oneWayOptions(routeId, preferences) {
  const row = Object.hasOwn(routeData, routeId) ? routeData[routeId][1] : null;
  if (!row) return [];
  return fareFamilies.flatMap(({ id, label }, i) =>
    row[i] === null || hiddenFamily(id, preferences)
      ? []
      : [{ id, label, points: row[i] }],
  );
}

export function automaticOptions(routeId, splitMonths = false, preferences) {
  const roundTrips = oneWayOptions(routeId, preferences).map((fare) => ({
    id: fare.id,
    label: fare.label,
    points: fare.points * 2,
    outboundPoints: fare.points,
    price: null,
  }));
  return groupOptions(roundTrips, splitMonths).map(
    ({ label, points, outboundPoints, price }) => ({
      label,
      points,
      ...(splitMonths ? { outboundPoints } : {}),
      price,
    }),
  );
}

function legChoices(fares, selection) {
  if (selection === "") return fares;
  if (typeof selection !== "string") return [];
  const id = selection.replaceAll("/", "");
  const family = fares.find((fare) => fare.id === id);
  if (family) return [family];
  if (id.length !== 1) return [];
  const exact = fares.find((fare) => fare.id.includes(id));
  return exact ? [{ ...exact, label: oldLabels.get(id) }] : [];
}

// Rank only equivalent totals, favoring the smallest difference between
// outgoing and return fare families. Points, never a guessed price, drive
// the subsequent portfolio recommendation.
export function mixedOptions(
  routeId,
  outbound = "",
  inbound = "",
  splitMonths = false,
  preferences,
  strategy = "mixed",
) {
  const fares = oneWayOptions(routeId, preferences);
  const choices = (pinned) =>
    legChoices(fares, pinned).filter((fare) =>
      matchesStrategy(fare.id, strategy, pinned),
    );
  const returnChoices = choices(inbound);
  const rank = new Map(fares.map((fare, i) => [fare.id, i]));
  const totals = new Map();
  for (const out of choices(outbound)) {
    for (const back of returnChoices) {
      const points = out.points + back.points;
      const difference = Math.abs(rank.get(out.id) - rank.get(back.id));
      const key = splitMonths ? out.points + ":" + back.points : points;
      const existing = totals.get(key);
      if (existing && existing.difference <= difference) continue;
      const label =
        out.label === back.label
          ? out.label
          : "去程" + out.label + "、回程" + back.label;
      totals.set(key, {
        label,
        points,
        outboundPoints: out.points,
        difference,
      });
    }
  }
  return [...totals.values()]
    .sort((a, b) => a.points - b.points || a.outboundPoints - b.outboundPoints)
    .map(({ label, points, outboundPoints }) => ({
      label,
      points,
      ...(splitMonths ? { outboundPoints } : {}),
      price: null,
    }));
}

// Keep the representatives each strategy can actually sell, even when an
// economy and a premium economy fare earn exactly the same points.
export function mixedCatalogOptions(
  routeId,
  outbound = "",
  inbound = "",
  splitMonths = false,
  strategies = ["mixed", "business", "economy"],
) {
  const catalog = new Map();
  for (const hideBusinessExceptD of [false, true]) {
    for (const hideEconomyL of [false, true]) {
      for (const strategy of strategies) {
        const options = mixedOptions(
          routeId,
          outbound,
          inbound,
          splitMonths,
          { hideBusinessExceptD, hideEconomyL },
          strategy,
        );
        for (const option of options) catalog.set(option.label, option);
      }
    }
  }
  return [...catalog.values()].sort(
    (a, b) =>
      a.points - b.points || (a.outboundPoints ?? 0) - (b.outboundPoints ?? 0),
  );
}

// Older automatic catalogs represented each score using the unrestricted
// strategy. Expand only a complete, recognizable catalog. Custom or pinned
// quotes keep the options the traveler saved.
export function additionalStrategyFares(plan) {
  const legs = plan.legSelection;
  if (plan.cabinMode !== "auto" || !legs || (legs.outbound && legs.inbound))
    return [];
  const args = [
    plan.destination,
    legs.outbound,
    legs.inbound,
    !!plan.returnMonth && plan.returnMonth !== plan.month,
  ];
  const savedLabels = new Set(
    plan.options.map((o) => chineseFareLabel(o.label)),
  );
  const old = mixedCatalogOptions(...args, ["mixed"]);
  if (!old.length || !old.every((o) => savedLabels.has(o.label))) return [];
  return mixedCatalogOptions(...args, ["business", "economy"]).filter(
    (o) => !savedLabels.has(o.label),
  );
}
