import { validateState as validateLegacy, windowStart } from "./model.mjs";

export const V1_KEY = "ci-flight-journal.v1";
export const V2_KEY = "ci-flight-journal.v2";

const tiers = new Set(["dynasty", "gold", "emerald", "paragon"]);
const modes = new Set(["upgrade", "renew"]);
const kinds = new Set(["past", "booked"]);

export function freshState() {
  return {
    version: 2,
    tier: "emerald",
    mode: "upgrade",
    memberStart: "",
    memberEnd: "",
    records: [],
    migrationNotice: "",
  };
}

function validDate(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "1001-01-01" ||
    value > "9998-12-31"
  )
    return false;
  const parsed = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function checkedPoints(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function decode(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("積分紀錄格式無法讀取，請核對原始資料。");
  }
}

// Build a canonical copy so validation and optimistic-save comparisons use the same representation.
export function parseState(value) {
  const state = decode(value);
  if (
    !state ||
    (state.version !== undefined && state.version !== 2) ||
    !tiers.has(state.tier) ||
    !modes.has(state.mode) ||
    !Array.isArray(state.records)
  )
    throw new Error("卡等、目標或積分資料格式有誤。");
  const { memberStart = "", memberEnd = "", migrationNotice = "" } = state;
  if (
    (memberStart !== "" && !validDate(memberStart)) ||
    (memberEnd !== "" && !validDate(memberEnd))
  )
    throw new Error("請填寫有效的會籍日期。");
  if (memberStart && memberEnd && memberEnd < memberStart)
    throw new Error("會籍截止日不能早於開始日。");
  if (typeof migrationNotice !== "string")
    throw new Error("舊版資料提示格式有誤。");
  const ids = new Set();
  let total = 0;
  const records = state.records.map((row) => {
    if (!row || typeof row.id !== "string" || !row.id.trim() || ids.has(row.id))
      throw new Error("積分記錄編號遺漏或重複。");
    ids.add(row.id);
    const { id, month, date = "", kind, points, own = points } = row;
    if (
      !kinds.has(kind) ||
      typeof month !== "string" ||
      !validDate(month + "-01")
    )
      throw new Error("請選擇有效的積分類別與月份。");
    if (date !== "" && (!validDate(date) || date.slice(0, 7) !== month))
      throw new Error("這筆日期與月份不一致。");
    if (
      !checkedPoints(points) ||
      (own !== null && (!checkedPoints(own) || own > points))
    )
      throw new Error("積分須為非負整數，自營積分不能超過總分。");
    total += points;
    if (!Number.isSafeInteger(total))
      throw new Error("累計積分超過可計算範圍。");
    return { id, month, date, kind, points, own };
  });
  return {
    version: 2,
    tier: state.tier,
    mode: state.mode,
    memberStart,
    memberEnd,
    records,
    migrationNotice,
  };
}

export function migrateV1(value) {
  const old = validateLegacy(decode(value));
  const state = freshState();
  state.memberStart = old.memberStart || "";
  const add = (id, date, kind, points, own) => {
    state.records.push({
      id,
      month: date.slice(0, 7),
      date,
      kind,
      points,
      own,
    });
  };
  for (const row of old.history)
    add("history:" + row.id, row.date, "past", row.points, row.own);
  let unconfirmed = 0;
  let withoutDate = 0;
  for (const trip of old.trips) {
    for (const leg of ["out", "in"]) {
      const posted = trip.status === "posted" || trip[leg + "Posted"] === true;
      const date = trip[leg + "Date"];
      const points = trip[leg + "Points"];
      if (!posted && trip.status !== "ticketed") {
        if (points > 0) unconfirmed++;
        continue;
      }
      if (!date) {
        if (points > 0) withoutDate++;
        continue;
      }
      add(
        "trip:" + leg + ":" + trip.id,
        date,
        posted ? "past" : "booked",
        points,
        trip.own ? points : 0,
      );
    }
  }

  const messages = [];
  if (old.baseline.total !== null) {
    const start = windowStart(old.baseline.date);
    const covered = state.records.filter(
      (row) =>
        row.kind === "past" &&
        row.date >= start &&
        row.date <= old.baseline.date,
    );
    const residual =
      old.baseline.total - covered.reduce((sum, row) => sum + row.points, 0);
    if (residual > 0)
      messages.push(
        "舊版有 " +
          residual.toLocaleString("zh-TW") +
          " 分缺少月份，請按月補入過去積分。",
      );

    // Only infer a self-operated split when the original snapshot forces a unique value.
    if (old.baseline.own !== null) {
      const unknown = covered.filter((row) => row.own === null);
      const unassigned =
        old.baseline.own -
        covered.reduce((sum, row) => sum + (row.own ?? 0), 0);
      const capacity = unknown.reduce((sum, row) => sum + row.points, residual);
      if (unassigned === 0 || capacity === unassigned) {
        for (const row of unknown) row.own = unassigned ? row.points : 0;
      } else if (residual === 0 && unknown.length === 1) {
        unknown[0].own = unassigned;
      }
    }
  }
  if (withoutDate > 0)
    messages.push(
      "另有 " + withoutDate + " 個已訂或已入帳航段缺少日期，請依實際月份補入。",
    );
  if (unconfirmed > 0) messages.push("規劃中及備選航段可在訂票後填入。");
  state.migrationNotice = messages.join(" ");
  return parseState(state);
}

export function parseImport(value) {
  const data = decode(value);
  return data && "baseline" in Object(data)
    ? migrateV1(data)
    : parseState(data);
}

function read(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    throw new Error("瀏覽器無法讀取積分，請檢查此網站的儲存權限。");
  }
}

function write(storage, state) {
  try {
    storage.setItem(V2_KEY, JSON.stringify(state));
  } catch {
    throw new Error("瀏覽器未能儲存變更，請檢查可用空間與儲存權限。");
  }
  return state;
}

export function loadState(storage) {
  const stored = read(storage, V2_KEY);
  if (stored !== null) return parseState(stored);
  const previous = read(storage, V1_KEY);
  if (previous === null) return freshState();
  const migrated = migrateV1(previous);
  const latest = read(storage, V2_KEY);
  return latest === null ? write(storage, migrated) : parseState(latest);
}

export function saveState(storage, value, expectedSnapshot) {
  const state = parseState(value);
  const stored = read(storage, V2_KEY);
  let current;
  if (stored === null) {
    if (read(storage, V1_KEY) !== null)
      throw new Error("請重新開啟頁面，先轉入原有積分。");
    current = freshState();
  } else current = parseState(stored);
  if (
    expectedSnapshot !== undefined &&
    JSON.stringify(parseState(expectedSnapshot)) !== JSON.stringify(current)
  )
    throw new Error("另一個分頁已更新積分。請重新整理後再編輯。");
  return write(storage, state);
}

// Used only after the user confirms replacing unreadable local data with an imported backup.
export const RECOVERY_KEY = V2_KEY + ".recovery";

function preserveUnreadable(storage, raw) {
  let suffix = 0;
  while (true) {
    const key = suffix ? RECOVERY_KEY + "." + suffix : RECOVERY_KEY;
    const prior = read(storage, key);
    if (prior === raw) return;
    if (prior === null) {
      try {
        storage.setItem(key, raw);
      } catch {
        throw new Error("空間或權限不足，無法先備份原資料。");
      }
      if (read(storage, key) !== raw)
        throw new Error("原始資料備份未完成，請重新整理後再試。");
      return;
    }
    suffix++;
  }
}

export function recoverState(storage, value) {
  const state = parseState(value);
  const damaged = read(storage, V2_KEY);
  const source = damaged !== null ? damaged : read(storage, V1_KEY);
  if (source === null) throw new Error("目前沒有損壞資料，請重新整理頁面。");
  let unreadable = false;
  try {
    if (damaged !== null) parseState(source);
    else migrateV1(source);
  } catch {
    unreadable = true;
  }
  if (!unreadable) throw new Error("目前的紀錄已能讀取，請重新整理後再匯入。");
  if (damaged !== null) preserveUnreadable(storage, damaged);
  if (
    read(storage, V2_KEY) !== damaged ||
    (damaged === null && read(storage, V1_KEY) !== source)
  )
    throw new Error("另一個分頁已更新紀錄，請重新整理後再匯入。");
  return write(storage, state);
}
