import { analyze, rules, tierNames } from "./month-engine.mjs";
import { saveEntry } from "./monthly-entry.mjs";
import {
  freshState,
  loadState,
  saveState,
  recoverState,
  parseImport,
  V2_KEY,
  V1_KEY,
} from "./month-storage.mjs";

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString("zh-TW");
const displayMonth = (m) =>
  Number(m.slice(0, 4)) + " 年 " + Number(m.slice(5)) + " 月";
const displayDate = (d) => d.replaceAll("-", "/");
function today() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  return ["year", "month", "day"]
    .map((k) => parts.find((p) => p.type === k).value)
    .join("-");
}
function moveMonth(month, offset) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
}
function monthEnd(month) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function el(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.className = css;
  if (text !== undefined) node.textContent = text;
  return node;
}
let state = freshState(),
  kind = "past",
  editing = null,
  blocked = "",
  lastDay = today();
try {
  const candidate = loadState(localStorage);
  analyze(candidate, lastDay);
  state = candidate;
} catch (e) {
  blocked = e.message;
}
function notify(message) {
  $("notice").textContent = message;
}
function commit(next) {
  if (blocked) throw Error(blocked);
  analyze(next, today());
  state = saveState(localStorage, next, state);
  render();
}
function update(patch) {
  commit({ ...state, ...patch });
}
function effectiveRange() {
  const m = today().slice(0, 7);
  if (kind === "booked") return [m, moveMonth(m, 12)];
  const earliest = moveMonth(m, -12);
  return [
    state.mode === "renew"
      ? state.memberStart?.slice(0, 7) || moveMonth(m, -24)
      : earliest,
    m,
  ];
}
function clearEditor(month = today().slice(0, 7)) {
  editing = null;
  $("entryForm").reset();
  $("entryMore").open = false;
  $("entryError").textContent = "";
  $("entryMonth").value = month;
  $("deleteEdit").hidden = true;
  $("cancelEdit").hidden = true;
  $("entrySave").textContent = "加入積分";
  $("nonOwn").placeholder = "0";
  bounds();
}
function bounds() {
  const row = state.records.find((r) => r.id === editing);
  const [lo, hi] = effectiveRange();
  $("entryMonth").min = row && row.month < lo ? row.month : lo;
  $("entryMonth").max = row && row.month > hi ? row.month : hi;
  const m = $("entryMonth").value;
  if (m) {
    $("entryDate").min = m + "-01";
    $("entryDate").max = monthEnd(m);
    if (m === today().slice(0, 7)) {
      if (kind === "past") $("entryDate").max = today();
      else if (!row) $("entryDate").min = today();
    }
  }
  $("splitWrap").hidden =
    !!editing ||
    !$("entryDate").value ||
    !state.records.some(
      (r) => r.kind === kind && r.month === m && !r.date && r.points > 0,
    );
  $("entryPointsLabel").textContent =
    editing || $("entryDate").value ? "這筆積分" : "當月總積分";
  $("entryPoints").placeholder =
    editing || $("entryDate").value ? "輸入分數" : "輸入整月合計";
}
function setTab(next) {
  kind = next;
  clearEditor();
  render();
}
function editRecord(row) {
  kind = row.kind;
  clearEditor(row.month);
  editing = row.id;
  bounds();
  $("entryPoints").value = row.points;
  $("entryDate").value = row.date;
  $("nonOwn").value =
    row.own === null || row.own === row.points ? "" : row.points - row.own;
  $("nonOwn").placeholder =
    row.own === null ? "自營待確認，填 0 表示全數自營" : "0";
  $("entryMore").open = !!row.date || row.own !== row.points;
  $("cancelEdit").hidden = false;
  $("deleteEdit").hidden = false;
  $("entrySave").textContent = "儲存修改";
  bounds();
  $("entryError").textContent = "";
  $("entryPoints").focus();
  $("entryPoints").select();
}
function appendButton(parent, text, handler, aria) {
  const b = el("button", "record-edit", text);
  b.type = "button";
  b.onclick = handler;
  if (aria) b.setAttribute("aria-label", aria);
  parent.append(b);
}
function renderList() {
  const past = kind === "past";
  $("pastTab").setAttribute("aria-pressed", String(past));
  $("bookedTab").setAttribute("aria-pressed", String(!past));
  $("entryTitle").textContent = past ? "過去每月積分" : "未來已訂積分";
  $("entryHelp").textContent = past
    ? "填整月已入帳的總分，已填過的月份可直接更新。"
    : "填整月已訂的確定分數。也可展開日期，按筆填寫。";
  const rows = state.records
    .filter((r) => r.kind === kind)
    .sort((a, b) =>
      past
        ? b.month.localeCompare(a.month) || b.date.localeCompare(a.date)
        : a.month.localeCompare(b.month) || a.date.localeCompare(b.date),
    );
  const months = Map.groupBy
    ? Map.groupBy(rows, (r) => r.month)
    : rows.reduce((m, r) => {
        if (!m.has(r.month)) m.set(r.month, []);
        m.get(r.month).push(r);
        return m;
      }, new Map());
  const root = $("recordList");
  root.replaceChildren();
  $("empty").hidden = rows.length > 0;
  $("empty").textContent = past ? "尚未加入過去積分。" : "尚未加入已訂積分。";
  $("listSummary").textContent = months.size
    ? "已填 " + months.size + " 個月份"
    : "";
  for (const [month, entries] of months) {
    const section = el("section", "month-group");
    const hue = (Number(month.slice(5)) * 83) % 360;
    section.style.setProperty("--month-color", "hsl(" + hue + " 33% 36%)");
    section.style.setProperty("--month-bg", "hsl(" + hue + " 33% 93%)");
    const header = el("div", "month-head");
    header.append(
      el("h3", "", displayMonth(month)),
      el(
        "span",
        "month-sum",
        fmt(entries.reduce((n, r) => n + r.points, 0)) + " 分",
      ),
    );
    section.append(header);
    for (const r of entries) {
      const line = el("div", "record-row"),
        pieces = [
          r.date
            ? displayDate(r.date)
            : entries.length === 1
              ? "月份合計"
              : "按月登錄",
        ];
      if (r.own === null) pieces.push("自營待確認");
      else if (r.own < r.points) pieces.push("其中自營 " + fmt(r.own) + " 分");
      const due =
        kind === "booked" &&
        (r.date ? r.date <= today() : r.month <= today().slice(0, 7));
      if (due && (r.date ? r.date < today() : r.month < today().slice(0, 7)))
        pieces.push("日期已過，待確認入帳");
      line.append(el("span", "record-label", pieces.join(" · ")));
      if (entries.length > 1)
        line.append(el("b", "record-points", fmt(r.points) + " 分"));
      if (due)
        appendButton(line, "轉已入帳", () => {
          const previous = state.records
            .filter((x) => x.kind === "past" && x.month === r.month)
            .reduce((sum, x) => sum + x.points, 0);
          const message = previous
            ? "本月已登錄 " +
              fmt(previous) +
              " 分，加入此筆後是 " +
              fmt(previous + r.points) +
              " 分。確認新增？若本月總分已含此筆，請取消並移除這筆已訂紀錄。"
            : "這筆 " + fmt(r.points) + " 分已實際入帳？確認後將移到過去積分。";
          if (!confirm(message)) return;
          try {
            update({
              records: state.records.map((x) =>
                x.id === r.id ? { ...x, kind: "past" } : x,
              ),
            });
            if (editing === r.id) clearEditor();
            notify("已轉為過去積分。");
          } catch (e) {
            notify(e.message);
          }
        });
      appendButton(
        line,
        "編輯",
        () => editRecord(r),
        "編輯 " + month + " " + r.points + " 分",
      );
      section.append(line);
    }
    root.append(section);
  }
}
function meter(prefix, goal, value, min, max, unknown = 0) {
  $(prefix + "Value").textContent = value == null ? "—" : fmt(value);
  $(prefix + "Target").textContent = goal == null ? "—" : fmt(goal);
  const bar = $(prefix + "Bar");
  bar.max = goal || 1;
  bar.value = Math.min(value || 0, goal || 1);
  let hint = "";
  if (value != null) {
    if (min !== max)
      hint =
        "可能 " +
        fmt(min) +
        "–" +
        fmt(max) +
        " 分" +
        (unknown ? "，自營待核對" : "，日期待確認");
    else
      hint = value >= goal ? "已滿足門檻" : "還差 " + fmt(goal - value) + " 分";
  }
  $(prefix + "Hint").textContent = hint;
}
function render() {
  const day = today(),
    p = analyze(state, day),
    g = p.rule,
    current = p.current;
  $("tier").value = state.tier;
  $("mode").value = state.mode;
  for (const opt of $("mode").options) {
    opt.disabled = !rules[state.tier][opt.value];
    opt.textContent =
      opt.value === "upgrade"
        ? state.tier === "paragon"
          ? "晉級（已是最高卡等）"
          : "晉級"
        : state.tier === "dynasty"
          ? "續卡（無積分門檻）"
          : "續卡";
  }
  $("memberStart").value = state.memberStart;
  $("memberEnd").value = state.memberEnd;
  const renewing = state.mode === "renew";
  $("periodHint").textContent = renewing
    ? "依華航 APP 填本期會籍起訖日，整期已入帳的月份都可補填。"
    : "若目前卡等是近一年才生效，填會籍起日可排除升卡前的分數。";
  if (
    ["membership-dates", "membership-range", "membership-ended"].includes(
      p.reason,
    )
  )
    $("period").open = true;
  $("ruleLink").href =
    "https://www.china-airlines.com/tw/zh/member/planning/introduction/member-tiers" +
    (state.tier === "dynasty" ? "" : "?tab=" + state.tier);
  $("goalTitle").textContent = renewing
    ? tierNames[state.tier] + "續卡"
    : tierNames[state.tier] +
      " → " +
      (g ? tierNames[g.targetTier] : "最高卡等");
  $("periodText").textContent = renewing ? "當期會籍累計" : "滾動 12 個月";
  $("currentTitle").textContent = "截至 " + displayDate(day) + " 的已入帳進度";
  meter(
    "total",
    g?.total,
    current?.total,
    current?.totalMin,
    current?.totalMax,
  );
  meter(
    "own",
    g?.own,
    current?.own,
    current?.ownMin,
    current?.ownMax,
    current?.ownUnknown,
  );
  let title = "",
    hint = "";
  const when = (s) =>
    s.precision === "month" ? displayMonth(s.month) : displayDate(s.date);
  if (blocked) {
    title = "資料讀取未完成";
    hint = blocked;
  } else if (p.reason === "membership-dates") {
    title = "請填當期會籍期間";
    hint = "填好起日和到期日，即可預測續卡門檻達標時間。";
  } else if (p.reason === "membership-range") {
    title = "請核對本期會籍起訖日";
    hint = "續卡以單一期兩年會籍累計，請核對卡面上的起日與到期日。";
  } else if (p.reason === "membership-ended") {
    title = "本期會籍已到期";
    hint = "請更新為目前會籍的起日與到期日。";
  } else if (p.reason) {
    title = "此卡等沒有這項積分目標";
  } else if (!state.records.length) {
    title = "待輸入積分";
    hint = "先填過去已入帳，再加入未來已訂的分數。";
  } else if (current.guaranteed) {
    title = "目前已達門檻";
    hint = "依已填資料，總積分與自營積分都已足夠。";
  } else if (p.earliest) {
    const s = p.earliest;
    title = when(s) + (s.guaranteed ? "" : " 可能達標");
    hint = "預估累計 " + fmt(s.total) + " 分，其中自營 " + fmt(s.own) + " 分。";
    if (s.precision === "month")
      hint += " 僅填月份時按月底估算，月內先後會影響結果。";
    if (p.earliestPossible.month < s.month)
      hint +=
        " 月內順序或待核對積分若有利，最早可能在 " +
        displayMonth(p.earliestPossible.month) +
        "。";
  } else if (p.earliestPossible) {
    title = displayMonth(p.earliestPossible.month) + " 可能達標";
    hint = "取決於入帳、舊分到期的先後或自營分數。補上確切日期與分數可確認。";
  } else {
    title = renewing ? "預測期間內尚未達標" : "未來 12 個月內尚未達標";
    const peak = p.peak;
    hint =
      "截至 " + displayDate(p.end) + "，預估最高 " + fmt(peak.total) + " 分";
    const missing = [];
    if (peak.total < g.total)
      missing.push("總積分差 " + fmt(g.total - peak.total) + " 分");
    if (peak.own < g.own)
      missing.push("自營差 " + fmt(g.own - peak.own) + " 分");
    hint += missing.length ? "，該時點" + missing.join("、") + "。" : "。";
  }
  $("forecastTitle").textContent = title;
  $("forecastHint").textContent = hint;
  $("forecastDetail").hidden = !p.trajectory.length || !state.records.length;
  if ($("forecastDetail").open) {
    const body = $("forecastRows");
    body.replaceChildren();
    for (const s of p.trajectory) {
      const tr = el("tr", "");
      const diff = s.total - g.total;
      const label = s.guaranteed
        ? "★ " + (diff ? "多 " + fmt(diff) + " 分" : "達標")
        : s.possibleQualified
          ? "☆ 可能達標"
          : diff < 0
            ? "差 " + fmt(-diff) + " 分"
            : "自營差 " + fmt(Math.max(0, g.own - s.own)) + " 分";
      for (const v of [displayMonth(s.month), fmt(s.total), label])
        tr.append(el("td", "", v));
      body.append(tr);
    }
  }
  $("migrationNotice").hidden = !state.migrationNotice;
  $("migrationText").textContent = state.migrationNotice;
  renderList();
  bounds();
}
$("forecastDetail").ontoggle = render;
$("pastTab").onclick = () => setTab("past");
$("bookedTab").onclick = () => setTab("booked");
for (const id of ["tier", "mode", "memberStart", "memberEnd"])
  $(id).onchange = () => {
    const patch = { [id]: $(id).value };
    if (id === "tier" && !rules[patch.tier][state.mode])
      patch.mode = state.mode === "upgrade" ? "renew" : "upgrade";
    try {
      update(patch);
      notify("");
    } catch (e) {
      render();
      notify(e.message);
    }
  };
$("entryMonth").onchange = () => {
  const m = $("entryMonth").value;
  if ($("entryDate").value && !$("entryDate").value.startsWith(m + "-"))
    $("entryDate").value = "";
  bounds();
};
$("entryDate").onchange = bounds;
$("cancelEdit").onclick = () => clearEditor();
$("deleteEdit").onclick = () => {
  if (!editing || !confirm("刪除這筆積分？")) return;
  try {
    update({ records: state.records.filter((r) => r.id !== editing) });
    clearEditor();
    notify("已刪除。");
  } catch (e) {
    $("entryError").textContent = e.message;
  }
};
$("entryForm").onsubmit = (e) => {
  e.preventDefault();
  if (!$("entryForm").reportValidity()) return;
  try {
    const month = $("entryMonth").value,
      date = $("entryDate").value,
      points = $("entryPoints").valueAsNumber;
    const old = state.records.find((r) => r.id === editing);
    if (date && date.slice(0, 7) !== month)
      throw Error("確切日期須在所選月份內。");
    if (kind === "past" && date > today())
      throw Error("已入帳日期不能晚於今天。");
    const nonOwn = $("nonOwn").value;
    const own =
      nonOwn === ""
        ? old?.own === null
          ? null
          : points
        : points - Number(nonOwn);
    const row = {
      id: old?.id || crypto.randomUUID(),
      kind,
      month,
      date,
      points,
      own,
    };
    const next = saveEntry(state.records, row, {
      editingId: editing,
      splitExisting: !$("splitWrap").hidden && $("splitExisting").checked,
      nonOwnExplicit: nonOwn !== "",
    });
    update({ records: next });
    const [lo, hi] = effectiveRange();
    const advance = moveMonth(month, kind === "past" ? -1 : 1);
    clearEditor(old ? month : advance >= lo && advance <= hi ? advance : month);
    notify(displayMonth(month) + " 已儲存 " + fmt(points) + " 分。");
    $("entryPoints").focus();
  } catch (err) {
    $("entryError").textContent = err.message;
  }
};
$("dismissMigration").onclick = () => {
  try {
    update({ migrationNotice: "" });
  } catch (e) {
    notify(e.message);
  }
};
$("exportData").onclick = () => {
  try {
    const data = blocked
      ? localStorage.getItem(V2_KEY) || localStorage.getItem(V1_KEY)
      : JSON.stringify(state, null, 2);
    if (!data) throw Error("目前沒有可匯出的資料。");
    const url = URL.createObjectURL(
        new Blob([data], { type: "application/json" }),
      ),
      a = el("a", "");
    a.href = url;
    a.download = "華航每月積分-" + today() + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    notify(err.message);
  }
};
$("importData").onclick = () => $("importFile").click();
$("importFile").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    if (f.size > 2000000) throw Error("備份檔過大。");
    const next = parseImport(await f.text());
    if (blocked) {
      if (!confirm("原有資料讀取失敗。保存原始資料並用這個備份恢復嗎？"))
        return;
      analyze(next, today());
      state = recoverState(localStorage, next);
      blocked = "";
      setTab("past");
      notify("已從備份恢復。");
      return;
    }
    if (
      state.records.length &&
      !confirm("匯入後會取代此瀏覽器目前的積分紀錄，繼續嗎？")
    )
      return;
    commit(next);
    setTab("past");
    notify("積分已匯入。");
  } catch (err) {
    notify(err.message);
  } finally {
    $("importFile").value = "";
  }
};
window.addEventListener("storage", (event) => {
  if (event.key !== V2_KEY) return;
  try {
    const latest = loadState(localStorage);
    analyze(latest, today());
    state = latest;
    blocked = "";
    clearEditor();
    render();
    notify("已同步其他分頁的積分。");
  } catch (err) {
    blocked = err.message;
    notify(blocked);
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && lastDay !== today()) {
    lastDay = today();
    render();
  }
});
clearEditor();
render();
if (blocked) notify(blocked);
