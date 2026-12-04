import { cities, fares } from "./fare.mjs";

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
// person who queried them. Other rows retain the site's own older estimates
// (classic.html). Null means this source has no usable estimate for that cabin.
const observed =
  "https://littlex.org/services/china-airlines-consulting-22routes-20260616/";
const legacy = "./classic.html";
const tokyo = [12, 16, 18, 24, 24, 26, 30, 32, 39, 43];
const west = [null, 40, 60, 85, 85, 90, 100, 105, 125, 150];
const longPacific = [null, 25, 40, 55, 55, 60, 65, 75, 85, 100];
const routeData = {
  HAN: [observed, [6, 8, 10, 16, 16, 18, 22, 24, 30, 32]],
  YVR: [legacy, west],
  LAX: [legacy, west],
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
  ONT: [legacy, west],
  JFK: [legacy, [null, 45, 65, 90, 90, 95, 105, 110, 130, 180]],
  FRA: [observed, [33, 40, 60, 85, 85, 90, 100, 105, 125, 150]],
  LHR: [legacy, west],
  MEL: [legacy, longPacific],
  BNE: [observed, [18, 25, 40, 55, 55, 60, 65, 75, 85, 100]],
};

export const routes = cities.map((city) => {
  const [sourceUrl] = routeData[city.id];
  return {
    id: city.id,
    label: city.short,
    sourceLabel: sourceUrl === observed ? "積分查詢紀錄" : "舊版航線估值",
    sourceUrl,
  };
});

export function oneWayOptions(routeId) {
  const row = Object.hasOwn(routeData, routeId) ? routeData[routeId][1] : null;
  if (!row) return [];
  return fareFamilies.flatMap(({ id, label }, i) =>
    row[i] === null ? [] : [{ id, label, points: row[i] }],
  );
}

export function automaticOptions(routeId, splitMonths = false) {
  const roundTrips = oneWayOptions(routeId).map((fare) => ({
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
) {
  const fares = oneWayOptions(routeId);
  const returnChoices = legChoices(fares, inbound);
  const rank = new Map(fares.map((fare, i) => [fare.id, i]));
  const totals = new Map();
  for (const out of legChoices(fares, outbound)) {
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
