import { cities, fares } from "./fare.mjs";

// Families share a booking-class name in the airline's chart. Individual codes
// are only needed here to recognize saved selections made by older versions.
// https://www.china-airlines.com/tw/zh/member/miles/earning/flight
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
].map(([id, label]) => ({ id, label }));

const oldLabels = new Map();
for (const fare of fares) {
  const family = fareFamilies.find((entry) => entry.id.includes(fare.code));
  if (!family) continue;
  for (const label of [fare.code, fare.label, fare.short])
    oldLabels.set(label, family.label);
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
  const segments = label.split(/[／/]/).map((leg) => savedLeg.exec(leg.trim()));
  if (segments.every((match) => match && oldLabels.has(match[2]))) {
    const families = segments.map(([, , code]) => oldLabels.get(code));
    if (families.length === 2 && families[0] === families[1])
      return families[0];
    return segments
      .map(([, direction], i) => direction + families[i])
      .join("／");
  }
  return label;
}

// Keep each original offer intact. A displayed group points to the cheapest
// actual quote for its score; absent prices cannot undercut a genuine quote.
export function groupOptions(options) {
  const groups = new Map();
  for (const offer of options) {
    if (isGroupFare(offer.label)) continue;
    const label = chineseFareLabel(offer.label);
    const group = groups.get(offer.points);
    if (!group) {
      groups.set(offer.points, {
        id: offer.id,
        labels: [label],
        ids: [offer.id],
        points: offer.points,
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
    label: group.labels.join("／"),
  })).sort((a, b) => a.points - b.points);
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

export function automaticOptions(routeId) {
  const row = routeData[routeId]?.[1];
  if (!row) return [];
  const options = fareFamilies.flatMap((family, i) =>
    row[i] === null
      ? []
      : [
          {
            id: family.id,
            label: family.label,
            points: 2 * row[i],
            price: null,
          },
        ],
  );
  return groupOptions(options).map(({ label, points, price }) => ({
    label,
    points,
    price,
  }));
}
