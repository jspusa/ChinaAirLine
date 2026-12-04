// Keep the existing storage key so open tabs see newer writes. The version in
// each document prevents older clients from discarding per-leg allocations.
import {
  freshState as freshV2,
  parseImport as readLegacy,
  V1_KEY,
  V2_KEY,
} from "./month-storage.mjs";

import {
  additionalStrategyFares,
  automaticOptions,
  chineseFareLabel,
  defaultFarePreferences,
  fareFamilies,
  mixedCatalogOptions,
  oneWayOptions,
} from "./fare-candidates.mjs?v=15";

export const KEY = "ci-flight-journal.v3";
const currentVersion = 8;
const supportedVersions = [3, 4, 5, 6, 7, currentVersion];
const tiers = new Set(["dynasty", "gold", "emerald", "paragon"]);
const modes = new Set(["upgrade", "renew"]);
const kinds = new Set(["past", "booked"]);
function fail(message) {
  throw new Error(message);
}
function json(input) {
  if (typeof input !== "string") return input;
  try {
    return JSON.parse(input);
  } catch {
    fail("資料格式無法讀取，請核對備份檔。");
  }
}
function isMonth(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(value) &&
    value >= "1001-01" &&
    value <= "9998-12"
  );
}
function boundary(value, atEnd) {
  if (value === "") return "";
  if (typeof value !== "string") fail("請選擇有效的會籍月份。");
  const month = value.slice(0, 7);
  if (!isMonth(month)) fail("請選擇有效的會籍月份。");
  if (value !== month) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail("會籍月份格式不正確。");
    const date = new Date(value + "T00:00:00Z");
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    )
      fail("會籍月份格式不正確。");
  }
  if (!atEnd) return month + "-01";
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}
function amount(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) fail(label + "須為非負整數。");
  return value;
}
function name(value, label) {
  if (typeof value !== "string" || !value.trim()) fail("請填寫" + label + "。");
  return value;
}
function uniqueId(value, seen) {
  name(value, "紀錄編號");
  if (seen.has(value)) fail("紀錄編號重複。");
  seen.add(value);
  return value;
}
function readLegSelection(plan) {
  if (plan.legSelection === undefined) return undefined;
  const selection = plan.legSelection;
  const parsed = {};
  if (plan.cabinMode !== "auto" || !selection || typeof selection !== "object")
    fail("去回程艙等設定有誤。");
  for (const leg of ["outbound", "inbound"]) {
    const code = selection[leg];
    if (typeof code !== "string") fail("去回程艙等設定有誤。");
    const id = code.replaceAll("/", "");
    if (
      code !== "" &&
      !fareFamilies.some(
        (fare) => fare.id === id || (id.length === 1 && fare.id.includes(id)),
      )
    )
      fail("請選擇有效的去回程艙等代號。");
    parsed[leg] = id;
  }
  return parsed;
}
function readPreferences(value = {}, version) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("規劃偏好設定格式有誤。");
  const {
    hideBusinessExceptD = defaultFarePreferences.hideBusinessExceptD,
    hideEconomyL = defaultFarePreferences.hideEconomyL,
    strategy: storedStrategy = "custom",
  } = value;
  // Earlier clients wrote "business" even when no strategy was selected.
  // Move that old default once and retain every explicit choice made in v7.
  const strategy =
    (version < 7 && storedStrategy === "business") ||
    (version < 6 && ["fit", "price"].includes(storedStrategy))
      ? "custom"
      : storedStrategy;
  if (
    typeof hideBusinessExceptD !== "boolean" ||
    typeof hideEconomyL !== "boolean" ||
    !["custom", "business", "economy", "mixed"].includes(strategy)
  )
    fail("艙等顯示或訂票建議設定有誤。");
  return { hideBusinessExceptD, hideEconomyL, strategy };
}

// Only these one-way estimates differed in the last published catalog.
const oldWest = { J: 140 };
const v7Fares = {
  YVR: oldWest,
  LAX: oldWest,
  ONT: oldWest,
  SEA: oldWest,
  SFO: oldWest,
  PHX: oldWest,
  JFK: { J: 145 },
  SIN: { L: null, E: null, A: null, UW: null },
  SGN: { L: null },
  LHR: { L: null },
  MEL: { L: null },
};
function previousFares(destination, preferences) {
  const changes = v7Fares[destination];
  return oneWayOptions(destination, preferences).flatMap((fare) => {
    if (!changes || !Object.hasOwn(changes, fare.id)) return [fare];
    const points = changes[fare.id];
    return points === null ? [] : [{ ...fare, points }];
  });
}
function catalogFor(plan, lookup) {
  const cross = !!plan.returnMonth && plan.returnMonth !== plan.month;
  const legs = plan.legSelection;
  return legs
    ? mixedCatalogOptions(
        plan.destination,
        legs.outbound,
        legs.inbound,
        cross,
        undefined,
        lookup,
      )
    : automaticOptions(plan.destination, cross, undefined, lookup);
}

function nextFareId(plan, version, label, ids) {
  let id = plan.id + "/" + version + "/" + label;
  while (ids.has(id)) id += "+";
  ids.add(id);
  return id;
}

function refreshCatalog(plan, ids) {
  if (plan.cabinMode !== "auto" || !Object.hasOwn(v7Fares, plan.destination))
    return;
  const previous = catalogFor(plan, previousFares);
  const byLabel = new Map(previous.map((fare) => [fare.label, fare]));
  const savedLabels = new Set();
  const duplicates = new Set();
  for (const fare of plan.options) {
    const label = fare.label;
    if (savedLabels.has(label)) duplicates.add(label);
    savedLabels.add(label);
  }
  // Partial catalogs and imported hand-picked lists do not establish provenance.
  if (
    !previous.length ||
    !previous.every((fare) => savedLabels.has(fare.label))
  )
    return;

  const preserved = [];
  const personalLabels = new Set();
  const oldIds = new Map();
  for (const offer of plan.options) {
    const label = offer.label;
    const old = byLabel.get(label);
    if (
      old &&
      !duplicates.has(label) &&
      offer.price === null &&
      old.points === offer.points &&
      old.outboundPoints === offer.outboundPoints
    ) {
      for (const alternative of label.split("／"))
        oldIds.set(alternative, offer.id);
    } else {
      preserved.push(offer);
      for (const alternative of chineseFareLabel(label).split("／"))
        personalLabels.add(alternative);
    }
  }
  const reusedIds = new Set();
  for (const fare of catalogFor(plan, oneWayOptions)) {
    // When the new chart groups an extra cabin at the same score, a saved
    // personal quote still applies only to the specific cabins that it named.
    const alternatives = fare.label
      .split("／")
      .filter((label) => !personalLabels.has(label));
    if (!alternatives.length) continue;
    const label = alternatives.join("／");
    const oldId = alternatives
      .map((part) => oldIds.get(part))
      .find((id) => id && !reusedIds.has(id));
    const id = oldId ?? nextFareId(plan, "v8", label, ids);
    reusedIds.add(id);
    preserved.push({
      id,
      label,
      ...(fare.outboundPoints === undefined
        ? {}
        : { outboundPoints: fare.outboundPoints }),
      points: fare.points,
      price: null,
    });
  }
  plan.options = preserved;
}

function validate(data) {
  if (
    !data ||
    !supportedVersions.includes(data.version) ||
    !tiers.has(data.tier) ||
    !modes.has(data.mode) ||
    !Array.isArray(data.records) ||
    !Array.isArray(data.plans)
  )
    fail("卡等、目標或積分資料格式有誤。");
  const memberStart = boundary(data.memberStart, false),
    memberEnd = boundary(data.memberEnd, true);
  if (memberStart && memberEnd && memberStart > memberEnd)
    fail("會籍到期月份不可早於開始月份。");
  const notice = data.migrationNotice ?? "";
  if (typeof notice !== "string") fail("資料提示格式有誤。");
  const ids = new Set(),
    months = new Set();
  let total = 0,
    cost = 0;
  const records = data.records.map((row) => {
    if (!row || !kinds.has(row.kind) || !isMonth(row.month))
      fail("紀錄的分類或月份有誤。");
    const ref = row.kind + "/" + row.month;
    if (row.kind === "past" || data.version < 6) {
      if (months.has(ref)) fail("同一分類的月份總分重複。");
      months.add(ref);
    }
    if (
      row.kind === "booked" &&
      row.name !== undefined &&
      typeof row.name !== "string"
    )
      fail("已訂行程名稱格式有誤。");
    if (
      row.leg !== undefined &&
      (row.kind !== "booked" || !["outbound", "inbound"].includes(row.leg))
    )
      fail("已訂行程的去回程標記有誤。");
    const points = amount(row.points, "積分");
    total += points;
    return {
      id: uniqueId(row.id, ids),
      kind: row.kind,
      month: row.month,
      points,
      ...(row.kind === "booked" && row.name?.trim()
        ? { name: row.name.trim() }
        : {}),
      ...(row.leg ? { leg: row.leg } : {}),
    };
  });
  const plans = data.plans.map((plan) => {
    if (
      !plan ||
      !isMonth(plan.month) ||
      typeof plan.required !== "boolean" ||
      !Array.isArray(plan.options) ||
      !plan.options.length
    )
      fail("規劃中的月份、必飛設定或票種有誤。");
    if (
      plan.cabinMode !== undefined &&
      !["auto", "manual"].includes(plan.cabinMode)
    )
      fail("規劃的艙等設定有誤。");
    if (plan.destination !== undefined || plan.cabinMode === "auto")
      name(plan.destination, "目的地");
    const returnMonth = plan.returnMonth ?? plan.month;
    if (
      (plan.returnMonth !== undefined && !isMonth(plan.returnMonth)) ||
      returnMonth < plan.month
    )
      fail("回程月份不可早於去程月份，請重新選擇。");
    const legSelection = readLegSelection(plan);
    const id = uniqueId(plan.id, ids);
    const options = plan.options.map((option) => {
      if (!option) fail("票種資料缺漏。");
      const points = amount(option.points, "票種積分");
      const outboundPoints = option.outboundPoints;
      if (returnMonth !== plan.month || outboundPoints !== undefined) {
        amount(outboundPoints, "去程積分");
        if (outboundPoints > points) fail("去程積分不可超過來回合計。");
      }
      const price = option.price === null ? null : amount(option.price, "票價");
      return {
        id: uniqueId(option.id, ids),
        label: name(option.label, "票種名稱"),
        ...(outboundPoints === undefined ? {} : { outboundPoints }),
        points,
        price,
      };
    });
    return {
      id,
      month: plan.month,
      ...(returnMonth === plan.month ? {} : { returnMonth }),
      name: name(plan.name, "行程名稱"),
      ...(plan.cabinMode === undefined ? {} : { cabinMode: plan.cabinMode }),
      ...(legSelection === undefined ? {} : { legSelection }),
      ...(plan.destination === undefined
        ? {}
        : { destination: plan.destination }),
      required: plan.required,
      options,
    };
  });
  for (const plan of plans) {
    if (data.version < 6) {
      for (const fare of additionalStrategyFares(plan, previousFares)) {
        // Decoding the same backup must yield the same IDs for multi-tab saves.
        const id = nextFareId(plan, "v6", fare.label, ids);
        plan.options.push({
          id,
          label: fare.label,
          ...(fare.outboundPoints === undefined
            ? {}
            : { outboundPoints: fare.outboundPoints }),
          points: fare.points,
          price: fare.price,
        });
      }
    }
    if (data.version < 8) refreshCatalog(plan, ids);
    let maxPoints = 0,
      maxCost = 0;
    for (const offer of plan.options) {
      maxPoints = Math.max(maxPoints, offer.points);
      maxCost = Math.max(maxCost, offer.price ?? 0);
    }
    total += maxPoints;
    cost += maxCost;
  }
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(cost))
    fail("合計超過可計算範圍。");
  return {
    version: currentVersion,
    preferences: readPreferences(data.preferences, data.version),
    tier: data.tier,
    mode: data.mode,
    memberStart,
    memberEnd,
    records,
    plans,
    migrationNotice: notice,
  };
}
export function fresh() {
  const defaults = freshV2();
  return validate({ ...defaults, version: currentVersion, plans: [] });
}
function migrate(data) {
  const legacy = readLegacy(data);
  // readLegacy owns the posted/booked classification and skips undated legs.
  // Only attach itinerary metadata to credits it actually returned.
  const bookingDetails = new Map();
  if (data.baseline) {
    for (const trip of data.trips)
      for (const [leg, direction] of [
        ["out", "outbound"],
        ["in", "inbound"],
      ])
        bookingDetails.set("trip:" + leg + ":" + trip.id, {
          tripId: trip.id,
          name: trip.city,
          leg: direction,
        });
  } else {
    for (const row of data.records)
      if (row.kind === "booked" && typeof row.name === "string")
        bookingDetails.set(row.id, { name: row.name });
  }
  const records = new Map();
  for (const row of legacy.records) {
    const detail =
      row.kind === "booked" ? bookingDetails.get(row.id) : undefined;
    // V2's monthly entries are separate transactions. V1's two ticketed legs
    // can share one entry only when both belong to the same trip and month.
    const id =
      row.kind === "past"
        ? "month/past/" + row.month
        : detail?.tripId
          ? "booked/" + detail.tripId + "/" + row.month
          : "booked/" + row.id;
    const previous = records.get(id);
    if (previous) {
      previous.points += row.points;
      delete previous.leg;
    } else {
      records.set(id, {
        id,
        kind: row.kind,
        month: row.month,
        points: row.points,
        ...(detail?.name ? { name: detail.name } : {}),
        ...(detail?.leg ? { leg: detail.leg } : {}),
      });
    }
  }
  const plans = [];
  let missingPlanMonth = 0;
  if (data.baseline) {
    for (const trip of data.trips) {
      if (trip.status !== "planned" && trip.status !== "option") continue;
      const unposted = [];
      for (const leg of ["out", "in"]) {
        if (trip[leg + "Posted"]) continue;
        const date = trip[leg + "Date"],
          points = trip[leg + "Points"];
        if (!date) {
          if (points) missingPlanMonth++;
          continue;
        }
        unposted.push({
          code: trip[leg + "Code"],
          month: date.slice(0, 7),
          points,
          leg,
        });
      }
      if (!unposted.length) continue;
      // Preserve independently dated entries if an old backup lists the return first.
      const groups =
        unposted.length === 2 && unposted[0].month > unposted[1].month
          ? unposted.map((leg) => [leg])
          : [unposted];
      for (const legs of groups) {
        const month = legs[0].month;
        const split = legs.length === 2 && month !== legs[1].month;
        const id = "plan/" + trip.id + "/" + month;
        const label = legs
          .map(
            (l) =>
              (l.leg === "out" ? "去程" : "回程") +
              (l.code ? " " + l.code : ""),
          )
          .join("／");
        plans.push({
          id,
          month,
          ...(split ? { returnMonth: legs[1].month } : {}),
          name: trip.city,
          required: trip.status === "planned",
          options: [
            {
              id: "fare/" + trip.id + "/" + month,
              label,
              points: legs.reduce((sum, l) => sum + l.points, 0),
              ...(split ? { outboundPoints: legs[0].points } : {}),
              price: null,
            },
          ],
        });
      }
    }
  }
  let notice = legacy.migrationNotice.replaceAll("缺少日期", "缺少月份");
  if (!data.baseline) {
    notice = notice.replace(
      "規劃中及備選航段可在訂票後填入。",
      "未訂的行程可加入「未來規劃中」。",
    );
  }
  if (data.baseline) {
    notice = notice
      .replace("規劃中及備選航段可在訂票後填入。", "")
      .replace("缺少日期", "缺少月份")
      .trim();
    if (missingPlanMonth)
      notice +=
        (notice ? " " : "") +
        "另有 " +
        missingPlanMonth +
        " 個規劃航段缺少月份，可在「未來規劃中」補入。";
  }
  return validate({
    ...legacy,
    version: currentVersion,
    records: [...records.values()],
    plans,
    migrationNotice: notice,
  });
}
export function decodeImport(raw) {
  const data = json(raw);
  return supportedVersions.includes(data?.version)
    ? validate(data)
    : migrate(data);
}
function read(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    fail("瀏覽器無法讀取紀錄，請檢查儲存權限。");
  }
}
function write(storage, key, raw) {
  try {
    storage.setItem(key, raw);
  } catch {
    fail("瀏覽器無法儲存，請檢查可用空間與權限。");
  }
}
function source(storage) {
  for (const key of [KEY, V2_KEY, V1_KEY]) {
    const raw = read(storage, key);
    if (raw !== null) return { key, raw };
  }
  return { key: null, raw: null };
}
function parseSource(row) {
  if (row.key === null) return fresh();
  const data = json(row.raw);
  if (row.key === KEY) return validate(data);
  if (
    !data ||
    (row.key === V1_KEY
      ? !data.baseline
      : data.baseline || (data.version !== undefined && data.version !== 2))
  )
    fail("舊版資料格式有誤。");
  return migrate(data);
}
function ensureSame(storage, previous) {
  const current = source(storage);
  if (previous.key !== current.key || previous.raw !== current.raw)
    fail("另一個分頁已更新紀錄，請重新整理後再試。");
}
export function load(storage) {
  const row = source(storage),
    state = parseSource(row);
  if (row.key !== null && row.key !== KEY) {
    ensureSame(storage, row);
    write(storage, KEY, JSON.stringify(state));
  }
  return state;
}
export function save(storage, next, previous) {
  const checked = validate(next),
    row = source(storage),
    current = parseSource(row);
  if (
    previous !== undefined &&
    JSON.stringify(validate(previous)) !== JSON.stringify(current)
  )
    fail("另一個分頁已更新紀錄，請重新整理後再試。");
  ensureSame(storage, row);
  write(storage, KEY, JSON.stringify(checked));
  return checked;
}
function preserve(storage, raw) {
  for (let n = 0; ; n++) {
    const key = KEY + ".recovery" + (n ? "." + n : "");
    const value = read(storage, key);
    if (value === raw) return;
    if (value === null) {
      write(storage, key, raw);
      if (read(storage, key) !== raw) fail("原始紀錄備份不完整。");
      return;
    }
  }
}
// Called only after the user confirms a valid backup may replace unreadable data.
export function recover(storage, next) {
  const checked = validate(next),
    row = source(storage);
  if (row.key === null) fail("目前沒有損壞資料，請重新整理。");
  let damaged = false;
  try {
    parseSource(row);
  } catch {
    damaged = true;
  }
  if (!damaged) fail("現有資料已可讀取，請重新整理後再匯入。");
  if (row.key === KEY) preserve(storage, row.raw);
  ensureSame(storage, row);
  write(storage, KEY, JSON.stringify(checked));
  return checked;
}
