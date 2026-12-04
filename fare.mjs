// China Airlines' bilingual booking class tables:
// https://www.china-airlines.com/tw/zh/member/miles/earning/flight
// https://www.china-airlines.com/tw/en/member/miles/earning/flight
const cabinGroups = [
  {
    name: "商務艙",
    english: "Business",
    families: [
      ["基本", "Basic", "D"],
      ["標準", "Standard", "C"],
      ["靈活", "Flex", "J"],
    ],
  },
  {
    name: "豪華經濟艙",
    english: "Premium Economy",
    families: [
      ["基本", "Basic", "E"],
      ["標準", "Standard", "A"],
      ["靈活", "Flex", "UW"],
    ],
  },
  {
    name: "經濟艙",
    english: "Economy",
    families: [
      ["基本", "Basic", "RQHN"],
      ["標準", "Standard", "KVT"],
      ["靈活", "Flex", "YBM"],
      ["特惠", "Discount", "L"],
      ["團體", "Group", "G"],
    ],
  },
];

export const fares = cabinGroups.flatMap((cabin) =>
  cabin.families.flatMap(([family, englishFamily, codes]) =>
    [...codes].map((code) => ({
      code,
      label: `${code} · ${cabin.name} ${family} / ${cabin.english} ${englishFamily}`,
      short: `${cabin.name} ${family} ${code} / ${cabin.english} ${englishFamily}`,
    })),
  ),
);

export const cities = [
  ["HAN", "河內", "VN"],
  ["YVR", "溫哥華", "CA"],
  ["LAX", "洛杉磯", "US"],
  ["TYO", "東京（機場待定）", "JP", "NRT / HND"],
  ["NRT", "東京成田", "JP"],
  ["HND", "東京羽田", "JP"],
  ["FUK", "福岡", "JP"],
  ["SIN", "新加坡", "SG"],
  ["KIX", "大阪關西", "JP"],
  ["CTS", "札幌新千歲", "JP"],
  ["ICN", "首爾仁川", "KR"],
  ["SGN", "胡志明市", "VN"],
  ["ONT", "加州安大略", "US"],
  ["SEA", "西雅圖", "US"],
  ["SFO", "舊金山", "US"],
  ["JFK", "紐約甘迺迪", "US"],
  ["PHX", "鳳凰城", "US"],
  ["FRA", "法蘭克福", "DE"],
  ["LHR", "倫敦希斯洛", "GB"],
  ["MEL", "墨爾本", "AU"],
  ["BNE", "布里斯本", "AU"],
].map(([id, short, countryCode, airport = id]) => ({
  id,
  short,
  countryCode,
  airport,
  label: `${short} · ${airport}`,
}));

// These examples are published by CI, specifically for Taipei departures:
// https://www.china-airlines.com/tw/zh/prepare-for-the-fly/support/faq/membership-related
// https://milesbringsmiles.china-airlines.com/membership-upgrade.html
// Other route/class pairs require a value from the member's calculator or statement.
// Neither a class name nor a distance alone establishes the payable status points.
const taipeiExamples = new Map([
  ["NRT:M", 24],
  ["FRA:C", 125],
]);

export function suggestedPoints(cityId, code) {
  return taipeiExamples.get(`${cityId}:${code}`) ?? null;
}
