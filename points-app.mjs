import { bookedCredits } from "./trip-credit.mjs?v=8";
import { rules, tierNames } from "./month-engine.mjs";
import { forecast, recommendPlanning } from "./total-plan.mjs?v=11";
import {
  formatGoalPercent,
  renderForecastChart,
} from "./forecast-chart.mjs?v=13";
import { renderBooking } from "./booking-ui.mjs?v=12";
import {
  KEY,
  fresh,
  load,
  save,
  decodeImport,
  recover,
} from "./planner-storage.mjs?v=11";
import { V1_KEY, V2_KEY } from "./month-storage.mjs";

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n).toLocaleString("zh-TW");
const label = (m) => m.slice(0, 4) + " 年 " + Number(m.slice(5)) + " 月";
function thisMonth() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    timeZone: "Asia/Taipei",
  }).formatToParts(new Date());
  return (
    parts.find((p) => p.type === "year").value +
    "-" +
    parts.find((p) => p.type === "month").value
  );
}
function shift(m, n) {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
}
function lastDate(m) {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
}
function monthList(first, last) {
  const months = [];
  for (let m = first; m <= last; m = shift(m, 1)) months.push(m);
  return months;
}
function selectMonths(select, months, value, placeholder) {
  const options = months.map((m) => new Option(label(m), m));
  if (placeholder) options.unshift(new Option("選擇月份", ""));
  select.replaceChildren(...options);
  select.value = value;
}
function element(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
const tierCard = (tier) => "./assets/tiers/" + tier + ".webp";
function tierMark(tier) {
  const mark = element("span", "tier-mark");
  mark.dataset.tier = tier;
  const card = element("img", "tier-image");
  card.alt = "";
  card.src = tierCard(tier);
  card.width = 48;
  card.height = 32;
  mark.append(card, tierNames[tier]);
  return mark;
}
function showTierGoal(tier, goal, renewal) {
  const title = $("goalTitle");
  const target = goal?.targetTier;
  const goalKey = tier + "-" + (renewal ? "renew" : target);
  if (title.dataset.goal === goalKey) return;
  title.dataset.goal = goalKey;
  $("tierPicker").dataset.tier = tier;
  $("tierPreview").src = tierCard(tier);
  title.replaceChildren(tierMark(tier));
  if (renewal) title.append(element("span", "tier-action", "續卡"));
  else if (target) {
    title.append(element("span", "tier-action", " → "), tierMark(target));
  } else title.append(element("span", "tier-action", "最高卡等"));
}
function button(text, onClick, accessible) {
  const node = element("button", "record-edit", text);
  node.type = "button";
  node.onclick = onClick;
  if (accessible) node.setAttribute("aria-label", accessible);
  return node;
}
let state = fresh(),
  tab = matchMedia("(max-width: 680px)").matches ? "booked" : "past",
  now = thisMonth(),
  selected = now,
  editingId = null,
  blocked = "";
try {
  state = load(localStorage);
} catch (e) {
  blocked = e.message;
}
const tabs = {
  past: $("pastTab"),
  booked: $("bookedTab"),
  planned: $("plannedTab"),
};
let noticeTimer;
function notify(text) {
  clearTimeout(noticeTimer);
  $("notice").textContent = text;
  if (text && !blocked)
    noticeTimer = setTimeout(() => ($("notice").textContent = ""), 4200);
}
function commit(next) {
  if (blocked) throw Error(blocked);
  // If a trip or balance no longer supports mixed cabins, save the fallback
  // too. Earning more points unlocks the choice for the traveler again.
  const recommendation = recommendPlanning(next, now, next.preferences);
  const strategy = recommendation.effectiveStrategy;
  if (strategy !== next.preferences.strategy)
    next = { ...next, preferences: { ...next.preferences, strategy } };
  state = save(localStorage, next, state);
  render(recommendation);
}
function update(patch) {
  commit({ ...state, ...patch });
}
function switchTab(value) {
  tab = value;
  selected = now;
  editingId = null;
  $("entryError").textContent = "";
  render();
  notify(blocked);
}
function currentRow() {
  return state.records.find(
    (r) =>
      r.kind === tab &&
      (tab === "booked" ? r.id === editingId : r.month === selected),
  );
}
function entryMonths() {
  const renewalFloor = shift(now, -24);
  const termStart = state.memberStart.slice(0, 7);
  const first =
    tab === "booked"
      ? now
      : state.mode === "renew"
        ? termStart > renewalFloor
          ? termStart
          : renewalFloor
        : shift(now, -11);
  const last = tab === "booked" ? shift(now, 12) : now;
  const months = new Set(monthList(first, last));
  for (const r of state.records) if (r.kind === tab) months.add(r.month);
  months.add(now);
  return [...months].sort((a, b) =>
    tab === "past" ? b.localeCompare(a) : a.localeCompare(b),
  );
}
function showEditor(refreshMonths = true) {
  if (tab === "planned") return;
  if (refreshMonths) {
    const allowed = entryMonths();
    if (!allowed.includes(selected)) selected = now;
    selectMonths($("entryMonth"), allowed, selected, false);
  }
  const row = currentRow();
  const booked = tab === "booked";
  $("entryNameField").hidden = !booked;
  $("entryName").value = row?.name ?? "";
  $("entryPointsLabel").textContent = booked ? "這筆積分" : "當月總積分";
  $("entryPoints").value = row ? row.points : "";
  $("entrySave").textContent = booked
    ? row
      ? "更新行程"
      : "新增行程"
    : row
      ? "更新積分"
      : "儲存積分";
  $("entryTitle").textContent = booked
    ? row
      ? "編輯行程"
      : "新增行程"
    : "過去每月積分";
  $("deleteEdit").hidden = !row;
  $("cancelEdit").hidden = !booked || !row;
}
function book(planId, optionId) {
  const plan = state.plans.find((p) => p.id === planId),
    offer = plan?.options.find((o) => o.id === optionId);
  if (!plan || !offer) throw Error("這個訂票方案已變更，請重新選取。");
  const credits = bookedCredits(plan, offer);
  update({
    plans: state.plans.filter((p) => p.id !== planId),
    records: [...state.records, ...credits],
  });
  notify(
    "已轉為已訂 · " +
      credits
        .map(({ month, points }) => label(month) + " +" + fmt(points) + " 分")
        .join("、"),
  );
}
function post(record) {
  const existing = state.records.find(
    (r) => r.kind === "past" && r.month === record.month,
  );
  const points = record.points + (existing?.points ?? 0);
  if (
    !confirm(
      "確認 " +
        (record.name ? "「" + record.name + "」" : "") +
        fmt(record.points) +
        " 分已實際入帳？" +
        label(record.month) +
        " 已入帳合計將為 " +
        fmt(points) +
        " 分。",
    )
  )
    return;
  try {
    const row = {
      id: existing?.id ?? record.id,
      kind: "past",
      month: record.month,
      points,
    };
    update({
      records: [
        ...state.records.filter((r) => r !== record && r !== existing),
        row,
      ],
    });
    notify("已轉入過去已入帳。");
  } catch (e) {
    notify(e.message);
  }
}
function ledger(recommendation) {
  document.querySelector(".ledger").dataset.tab = tab;
  for (const [key, b] of Object.entries(tabs))
    b.setAttribute("aria-pressed", String(key === tab));
  const planned = tab === "planned";
  $("monthlySection").hidden = planned;
  $("bookingRoot").hidden = !planned;
  if (planned) {
    renderBooking($("bookingRoot"), {
      state,
      nowMonth: now,
      recommendation,
      preferences: state.preferences,
      onStrategyChange: (strategy) => changePreferences({ strategy }),
      onSave: (plans) => update({ plans }),
      onBook: book,
    });
    return;
  }
  $("entryHelp").textContent =
    tab === "past" ? "選月份，填整月合計。" : "同月可分筆新增。";
  const rows = state.records
    .filter((r) => r.kind === tab)
    .sort((a, b) =>
      tab === "past"
        ? b.month.localeCompare(a.month)
        : a.month.localeCompare(b.month),
    );
  const list = $("recordList");
  list.replaceChildren();
  $("empty").hidden = !!rows.length;
  $("empty").textContent =
    tab === "past" ? "尚未加入已入帳月份。" : "尚未加入已訂行程。";
  $("listSummary").textContent = "";
  const months = new Map();
  for (const row of rows) {
    if (!months.has(row.month)) months.set(row.month, []);
    months.get(row.month).push(row);
  }
  for (const [index, [month, entries]] of [...months].entries()) {
    const item = element("section", "month-group");
    item.classList.toggle("month-alternate", index % 2 === 1);
    const head = element("div", "month-head");
    const sum = entries.reduce((n, row) => n + row.points, 0);
    head.append(
      element("h3", "", label(month)),
      element("b", "month-sum", fmt(sum) + " 分"),
    );
    item.append(head);
    for (const [number, row] of entries.entries()) {
      const booked = tab === "booked";
      const title =
        row.name ||
        (entries.length === 1 ? "已訂行程" : "已訂行程 " + (number + 1));
      const detail = booked ? element("div", "booked-record") : head;
      if (booked) {
        const summary = element("div", "booked-summary");
        const meta = element("div", "booked-meta");
        if (row.leg)
          meta.append(
            element(
              "span",
              "booked-leg",
              row.leg === "outbound" ? "去程" : "回程",
            ),
          );
        meta.append(element("span", "booked-points", fmt(row.points) + " 分"));
        summary.append(element("h4", "trip-title booked-name", title), meta);
        detail.append(summary);
      }
      const actions = element("div", "month-actions");
      if (booked && row.month <= now)
        actions.append(
          button("轉已入帳", () => post(row), "將" + title + "轉已入帳"),
        );
      actions.append(
        button(
          "編輯",
          () => {
            selected = row.month;
            editingId = row.id;
            $("entryError").textContent = "";
            showEditor();
            const field = booked ? $("entryName") : $("entryPoints");
            field.focus();
            field.select();
          },
          "編輯 " + label(month) + (booked ? " " + title : ""),
        ),
      );
      detail.append(actions);
      if (booked) item.append(detail);
    }
    list.append(item);
  }
  showEditor();
}
const contributionLabels = {
  earned: "已累積",
  booked: "已訂",
  planned: "規劃中",
};
let projectionCache;
let viewedMonth;
function showProgress(row, projection, peakRow, hasData) {
  const target = projection.target;
  const total = row?.total ?? 0;
  $("totalValue").textContent = row ? fmt(total) : "—";
  $("totalTarget").textContent = target ? fmt(target) : "—";
  $("progressMonth").textContent =
    row && hasData
      ? (row.month === peakRow.month ? "最高預估 · " : "所選月份 · ") +
        label(row.month)
      : "";
  const difference = total - target;
  const balance =
    difference > 0
      ? "超出 " + fmt(difference) + " 分"
      : difference === 0
        ? "達標"
        : "差 " + fmt(-difference) + " 分";
  $("progressBalance").hidden = !hasData || !row;
  $("progressPercent").textContent = row
    ? formatGoalPercent(total, target)
    : "";
  $("progressGap").textContent = row ? balance : "";
  const bar = $("totalBar");
  const scale = Math.max(target || 1, total);
  const values = [];
  for (const [kind, name] of Object.entries(contributionLabels)) {
    const value = row?.[kind] ?? 0;
    $(kind + "Value").textContent = row ? fmt(value) : "—";
    bar.querySelector('[data-segment="' + kind + '"]').style.width =
      (100 * value) / scale + "%";
    values.push(name + " " + fmt(value) + " 分");
  }
  bar.setAttribute("aria-valuemax", target || 1);
  bar.setAttribute("aria-valuenow", Math.min(total, target || 0));
  bar.setAttribute(
    "aria-valuetext",
    row
      ? values.join("，") +
          "，合計 " +
          fmt(total) +
          " 分，目標 " +
          fmt(target) +
          " 分"
      : "請先設定會籍期間",
  );
}

function render(updatedRecommendation) {
  if (projectionCache?.state !== state || projectionCache.now !== now) {
    const recommendation =
      updatedRecommendation ?? recommendPlanning(state, now, state.preferences);
    const projection = forecast(state, now, recommendation?.picks);
    // If peaks tie, show the one that includes the most future points.
    const peakRow = projection.trajectory.reduce(
      (best, row) =>
        !best ||
        row.total > best.total ||
        (row.total === best.total && row.earned < best.earned)
          ? row
          : best,
      null,
    );
    projectionCache = { state, now, recommendation, projection, peakRow };
    viewedMonth = peakRow?.month;
  }
  const { projection: p, peakRow, recommendation } = projectionCache;
  const hasData = state.records.length > 0 || state.plans.length > 0;
  for (const key of ["hideBusinessExceptD", "hideEconomyL"])
    $(key).checked = state.preferences[key];
  $("tier").value = state.tier;
  $("mode").value = state.mode;
  for (const opt of $("mode").options)
    opt.disabled = !rules[state.tier][opt.value];
  const termMonths = monthList(shift(now, -36), shift(now, 36));
  const start = state.memberStart.slice(0, 7),
    end = state.memberEnd.slice(0, 7);
  const choices = [
    ...new Set([...termMonths, start, end].filter(Boolean)),
  ].sort();
  selectMonths($("memberStart"), choices, start, true);
  selectMonths($("memberEnd"), choices, end, true);
  const renewal = state.mode === "renew";
  $("periodHint").textContent = renewal
    ? "依會員卡選擇本期起訖月份。"
    : "最近升卡可選當期會籍的開始月份。";
  if (renewal && p.reason) $("period").open = true;
  $("ruleLink").href =
    "https://www.china-airlines.com/tw/zh/member/planning/introduction/member-tiers" +
    (state.tier === "dynasty" ? "" : "?tab=" + state.tier);
  const goal = rules[state.tier][state.mode];
  showTierGoal(state.tier, goal, renewal);
  $("periodText").textContent = renewal ? "當期會籍" : "滾動 12 個月";
  const issues = {
    unsupported: "請選適用的目標",
    "membership-dates": "請選會籍月份",
    "membership-range": "請核對會籍月份",
    "membership-ended": "本期會籍已到期",
  };
  $("forecastSummary").hidden = !blocked && !p.reason && !p.earliest;
  $("forecastBasis").textContent =
    blocked || p.reason ? "會籍進度" : "預估最早達標";
  $("forecastTitle").textContent = blocked
    ? "資料讀取未完成"
    : issues[p.reason] || (p.earliest ? label(p.earliest) : "");
  const selectedRow =
    p.trajectory.find((r) => r.month === viewedMonth) ?? peakRow;
  showProgress(selectedRow, p, peakRow, hasData);
  renderForecastChart($("forecastChart"), p, hasData, {
    selectedMonth: selectedRow?.month,
    onSelect(row) {
      viewedMonth = row.month;
      showProgress(row, p, peakRow, hasData);
    },
  });
  $("migrationNotice").hidden = !state.migrationNotice;
  $("migrationText").textContent = state.migrationNotice;
  ledger(recommendation);
}
function changePreferences(patch) {
  const enteredPoints = $("entryPoints").value;
  const enteredName = $("entryName").value;
  try {
    update({ preferences: { ...state.preferences, ...patch } });
  } catch (error) {
    render();
    notify(error.message);
  }
  if (tab !== "planned") {
    $("entryPoints").value = enteredPoints;
    $("entryName").value = enteredName;
  }
}
for (const key of ["hideBusinessExceptD", "hideEconomyL"])
  $(key).onchange = () => changePreferences({ [key]: $(key).checked });
const settings = $("fareSettings");
const membershipToggle = $("membershipToggle");
membershipToggle.onclick = () => {
  membershipToggle.setAttribute(
    "aria-expanded",
    String(membershipToggle.getAttribute("aria-expanded") !== "true"),
  );
};
document.addEventListener("pointerdown", (event) => {
  if (settings.open && !settings.contains(event.target)) settings.open = false;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && settings.open) {
    settings.open = false;
    $("settingsToggle").focus();
  }
});

for (const [key, b] of Object.entries(tabs)) b.onclick = () => switchTab(key);
for (const id of ["tier", "mode", "memberStart", "memberEnd"])
  $(id).onchange = () => {
    const value = $(id).value;
    const patch = {
      [id]:
        id === "memberStart" && value
          ? value + "-01"
          : id === "memberEnd" && value
            ? lastDate(value)
            : value,
    };
    if (id === "tier" && !rules[value][state.mode])
      patch.mode = state.mode === "upgrade" ? "renew" : "upgrade";
    try {
      update(patch);
      notify("");
    } catch (e) {
      render();
      notify(e.message);
    }
  };
$("entryMonth").onchange = (e) => {
  selected = e.target.value;
  $("entryError").textContent = "";
  // Leave the active native picker in place. Booked drafts can move month
  // without clearing the name or points the user has already entered.
  if (tab === "past") showEditor(false);
};
$("cancelEdit").onclick = () => {
  editingId = null;
  $("entryError").textContent = "";
  showEditor();
};
$("entryForm").onsubmit = (e) => {
  e.preventDefault();
  if (tab === "planned" || !$("entryForm").reportValidity()) return;
  try {
    const old = currentRow(),
      points = $("entryPoints").valueAsNumber,
      month = selected;
    const tripName = $("entryName").value.trim();
    const row = {
      id: old?.id ?? crypto.randomUUID(),
      kind: tab,
      month,
      points,
      ...(tab === "booked" && tripName ? { name: tripName } : {}),
      ...(old?.leg ? { leg: old.leg } : {}),
    };
    commit({
      ...state,
      records: old
        ? state.records.map((r) => (r === old ? row : r))
        : [...state.records, row],
    });
    editingId = null;
    const next = shift(month, -1);
    if (tab === "past" && !old && entryMonths().includes(next)) selected = next;
    showEditor();
    $("entryError").textContent = "";
    $("entryPoints").focus();
    notify(label(month) + " 已儲存。");
  } catch (err) {
    $("entryError").textContent = err.message;
  }
};
$("deleteEdit").onclick = () => {
  const row = currentRow();
  if (
    !row ||
    !confirm(
      "刪除 " +
        label(row.month) +
        (row.name ? "「" + row.name + "」" : "") +
        " 的 " +
        fmt(row.points) +
        " 分？",
    )
  )
    return;
  try {
    update({ records: state.records.filter((r) => r !== row) });
    editingId = null;
    showEditor();
    notify("已刪除。");
  } catch (e) {
    notify(e.message);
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
      ? localStorage.getItem(KEY) ||
        localStorage.getItem(V2_KEY) ||
        localStorage.getItem(V1_KEY)
      : JSON.stringify(state, null, 2);
    if (!data) throw Error("目前沒有可匯出的資料。");
    const url = URL.createObjectURL(
        new Blob([data], { type: "application/json" }),
      ),
      a = element("a", "");
    a.href = url;
    a.download = "華航積分與訂票-" + now + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    notify(e.message);
  }
};
function resetPlanner() {
  const node = $("bookingRoot");
  node.replaceWith(node.cloneNode(false));
}
$("importData").onclick = () => $("importFile").click();
$("importFile").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    if (f.size > 2000000) throw Error("備份檔過大。");
    const next = decodeImport(await f.text());
    if (
      (blocked || state.records.length || state.plans.length) &&
      !confirm("匯入這份備份並取代目前顯示的紀錄？")
    )
      return;
    state = blocked
      ? recover(localStorage, next)
      : save(localStorage, next, state);
    blocked = "";
    resetPlanner();
    switchTab("past");
    notify("已匯入。");
  } catch (err) {
    notify(err.message);
  } finally {
    $("importFile").value = "";
  }
};
window.addEventListener("storage", (e) => {
  if (e.key !== KEY) return;
  try {
    state = load(localStorage);
    blocked = "";
    editingId = null;
    resetPlanner();
    render();
    notify("已同步其他分頁。");
  } catch (err) {
    blocked = err.message;
    notify(blocked);
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && thisMonth() !== now) {
    now = thisMonth();
    selected = now;
    render();
  }
});
render();
if (blocked) notify(blocked);
