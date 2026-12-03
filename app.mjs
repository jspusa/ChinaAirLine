import { emptyState, summarize, validateState, expiryDate } from "./model.mjs";
import { cities, fares, suggestedPoints } from "./fare.mjs";

const $ = (id) => document.getElementById(id);
const KEY = "ci-flight-journal.v1";
const fmt = (n) => n.toLocaleString("zh-TW");
const localDay = () => {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
};
const cityName = (id) => cities.find((c) => c.id === id)?.label || id;
const fareName = (code) => fares.find((f) => f.code === code)?.label || code;
const statusNames = {
  planned: "規劃中",
  ticketed: "已開票",
  posted: "已入帳",
  option: "補分備選",
};
const purposeNames = {
  company: "公司出差",
  personal: "個人行程",
  pending: "用途待確認",
};
let state = emptyState(localDay()),
  tab = "trip",
  editing,
  editId,
  timer,
  loadFailed = false;
const saved = () => localStorage.getItem(KEY);
try {
  const raw = saved();
  if (raw) {
    const stored = JSON.parse(raw);
    summarize(stored);
    state = stored;
  }
} catch {
  loadFailed = true;
  $("storageError").hidden = false;
  $("storageError").textContent =
    "瀏覽器儲存無法讀取。請先匯出原始備份，或匯入有效的計畫檔再繼續。";
}
function notify(message) {
  $("toast").textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => ($("toast").textContent = ""), 3000);
}
function commit(next, importing = false) {
  summarize(next);
  if (loadFailed && !importing)
    throw Error("請先匯入有效的計畫檔，避免覆蓋原始資料。");
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    throw Error("瀏覽器儲存空間不足或已關閉。請在允許儲存的瀏覽器中使用。");
  }
  state = next;
  loadFailed = false;
  $("storageError").hidden = true;
  render();
}
function mutate(fn) {
  const copy = structuredClone(state);
  fn(copy);
  commit(copy);
}
function element(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function actionButton(cls, text, cb, label) {
  const el = element("button", cls, text);
  el.type = "button";
  if (label) el.setAttribute("aria-label", label);
  el.onclick = cb;
  return el;
}
function score(id, min, max, target) {
  const range = min === max ? fmt(min) : fmt(min) + "–" + fmt(max);
  $(id).textContent = range;
  const track = $(id + "Track");
  track.replaceChildren();
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-label", id === "own" ? "自營積分" : "總積分");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", String(target));
  track.setAttribute("aria-valuenow", String(Math.min(target, min)));
  track.setAttribute("aria-valuetext", range + " 分，目標 " + target + " 分");
  for (const [val, cls] of [
    [max, "possible"],
    [min, ""],
  ]) {
    const bar = element("i", cls);
    bar.style.width = Math.min(100, (val / target) * 100) + "%";
    track.append(bar);
  }
  $(id + "Hint").textContent =
    min >= target
      ? "已達門檻 · 多出 " + fmt(min - target) + " 分"
      : min === max
        ? "距門檻 " + fmt(target - min) + " 分"
        : "尚差 " +
          fmt(Math.max(0, target - max)) +
          "–" +
          fmt(target - min) +
          " 分";
}
function render() {
  const s = summarize(state);
  $("asOf").value = state.asOf;
  $("window").textContent =
    s.start > s.end
      ? "本期會籍尚未開始"
      : s.start.replaceAll("-", "/") + " – " + s.end.replaceAll("-", "/");
  score("total", s.totalMin, s.totalMax, 1400);
  score("own", s.ownMin, s.ownMax, 700);
  $("verdict").textContent = s.qualified
    ? s.planned
      ? "依行程預估可達兩項門檻"
      : "已輸入的積分達兩項門檻"
    : s.possibleQualified
      ? "達標與否待核對"
      : "晉升進行中";
  $("breakdown").textContent =
    "已知有效 " + fmt(s.posted) + " 分 · 預估行程 +" + fmt(s.planned) + " 分";
  const notes = [];
  if (s.totalMin !== s.totalMax || s.ownMin !== s.ownMax)
    notes.push("斜紋是待核對的可能積分。補登舊分日期和自營分數，可縮小區間。");
  if (s.unknownHistory > 0)
    notes.push("帳面餘額中有 " + fmt(s.unknownHistory) + " 分尚未填入日期。");
  if (s.expired > 0) notes.push("已移出視窗的明細 " + fmt(s.expired) + " 分。");
  if (s.undatedReturn > 0)
    notes.push(
      s.simulatedReturn
        ? "含假設已回程的 " + fmt(s.simulatedReturn) + " 分。"
        : "回程日期待填，尚有 " + fmt(s.undatedReturn) + " 分未列入。",
    );
  $("forecastNote").textContent = notes.join(" ");
  $("forecastNote").hidden = !notes.length;
  const trips = tab === "trip";
  $("tripTab").setAttribute("aria-pressed", String(trips));
  $("historyTab").setAttribute("aria-pressed", String(!trips));
  $("listTitle").textContent = trips ? "我的行程" : "我的積分明細";
  $("listSub").textContent = trips
    ? "依出發月份排列，去回程分開計分。"
    : "照華航 APP 輸入每筆日期與分數，舊分到期時自動扣除。";
  $("add").textContent = trips ? "＋ 新增行程" : "＋ 新增明細";
  $("historyTools").hidden = trips;
  $("balanceText").textContent =
    state.baseline.total == null
      ? "可先輸入目前餘額，再逐筆補上日期。"
      : state.baseline.date +
        " · " +
        fmt(state.baseline.total) +
        " 分 · 自營 " +
        (state.baseline.own == null
          ? "待核對"
          : fmt(state.baseline.own) + " 分");
  $("scenarioTools").hidden =
    !trips ||
    !state.trips.some(
      (t) => !t.inDate && t.inPoints > 0 && t.status !== "posted",
    );
  $("assumeReturn").checked = !!state.simulatePendingReturns;
  renderList(trips);
  renderComparison(trips);
}
function renderComparison(showTrips) {
  const options = state.trips.filter((t) => t.status === "option");
  const panel = $("compare");
  panel.hidden = !showTrips || !options.length;
  if (panel.hidden || !panel.open) return;
  const rows = $("compareRows");
  rows.replaceChildren();
  const cases = [
    ["原行程", []],
    ...options.map((t) => [
      t.note.match(/^方案 [A-Z]/)?.[0] || cityName(t.city),
      [t.id],
    ]),
  ];
  if (options.length > 1) cases.push(["全部補分", options.map((t) => t.id)]);
  for (const [name, ids] of cases) {
    const s = summarize({ ...state, includedOptions: ids });
    const range = (low, high) =>
      low === high ? fmt(low) : fmt(low) + "–" + fmt(high);
    const row = element("tr");
    for (const v of [
      name,
      range(s.totalMin, s.totalMax),
      range(s.ownMin, s.ownMax),
      s.qualified ? "★★" : s.possibleQualified ? "★" : "☆",
    ])
      row.append(element("td", "", v));
    rows.append(row);
  }
}
$("compare").ontoggle = () => renderComparison(tab === "trip");
const palette = [
  ["#277382", "#e5f2f3"],
  ["#93628c", "#f3eaf4"],
  ["#467757", "#e9f1e8"],
  ["#a36c37", "#f7eedf"],
  ["#526e9b", "#e9edf7"],
  ["#9b555e", "#f7e9ec"],
  ["#39766c", "#e6f1ec"],
  ["#846540", "#f2ebdf"],
  ["#6366a0", "#e9e9f7"],
  ["#697741", "#eef0df"],
  ["#966565", "#f6e9e8"],
  ["#466f8e", "#e7eff6"],
];
function renderList(isTrip) {
  const root = $("list");
  root.replaceChildren();
  const dateKey = isTrip ? "outDate" : "date";
  const records = [...(isTrip ? state.trips : state.history)].sort((a, b) =>
    a[dateKey].localeCompare(b[dateKey]),
  );
  if (!records.length) {
    const blank = element("div", "empty");
    blank.append(
      element(
        "p",
        "",
        isTrip
          ? "尚未加入行程。先新增下一趟出發，或輸入目前積分。"
          : "有飛行或其他積分入帳時，再新增該筆明細。",
      ),
    );
    if (isTrip)
      blank.append(
        actionButton("text-btn", "輸入目前積分 →", () => {
          switchTab("history");
          openForm("balance");
        }),
      );
    if (isTrip)
      blank.append(
        actionButton("quiet", "匯入我的計畫", () => $("file").click()),
      );
    root.append(blank);
    return;
  }
  let current = "",
    section;
  for (const r of records) {
    const date = r[dateKey],
      month = date.slice(0, 7);
    if (month !== current) {
      current = month;
      section = element("section", "month");
      const n = Number(month.slice(5)),
        [accent, wash] = palette[(n - 1) % palette.length];
      section.style.setProperty("--accent", accent);
      section.style.setProperty("--wash", wash);
      section.append(element("h3", "", month.slice(0, 4) + " 年 " + n + " 月"));
      root.append(section);
    }
    const row = element("article", "entry"),
      info = element("div", "entry-main"),
      right = element("div", "entry-right");
    if (isTrip) {
      info.append(
        element(
          "strong",
          "",
          date.slice(5).replace("-", "/") + "　台北 ⇄ " + cityName(r.city),
        ),
      );
      info.append(
        element(
          "p",
          "",
          (r.status !== "posted" && (r.outPosted || r.inPosted)
            ? r.outPosted && r.inPosted
              ? "已入帳"
              : r.outPosted
                ? "去程已入帳"
                : "回程已入帳"
            : statusNames[r.status]) +
            " · " +
            (purposeNames[r.purpose] || r.purpose) +
            " · " +
            (r.inDate
              ? "回程 " + r.inDate.slice(5).replace("-", "/")
              : "回程日待填"),
        ),
      );
      info.append(
        element(
          "p",
          "",
          "去 " +
            fareName(r.outCode) +
            (r.inCode === r.outCode
              ? " ／ 回同艙"
              : " ／ 回 " + fareName(r.inCode)),
        ),
      );
      if (r.status === "option") {
        const label = element("label", "check"),
          input = element("input");
        input.type = "checkbox";
        input.checked = (state.includedOptions || []).includes(r.id);
        input.onchange = () => {
          change(() =>
            mutate((copy) => {
              copy.includedOptions = (copy.includedOptions || []).filter(
                (id) => id !== r.id,
              );
              if (input.checked) copy.includedOptions.push(r.id);
            }),
          );
        };
        label.append(
          input,
          (r.note?.match(/^方案 [A-Z]/)?.[0] || "此方案") + " 列入試算",
        );
        info.append(label);
      }
      if (r.note) {
        const details = element("details", "entry-note");
        details.append(
          element("summary", "", "備註"),
          element("p", "note", r.note),
        );
        info.append(details);
      }
      right.append(
        element("b", "", "+" + fmt(r.outPoints + r.inPoints) + " 分"),
      );
      const jump = r.inDate || r.outDate;
      right.append(
        actionButton(
          "edit",
          "試算此日",
          () =>
            change(() =>
              mutate((c) => {
                c.asOf = jump;
              }),
            ),
          "試算至 " + jump,
        ),
      );
    } else {
      info.append(
        element(
          "strong",
          "",
          date.slice(5).replace("-", "/") + "　" + (r.note || "積分入帳"),
        ),
      );
      info.append(
        element(
          "p",
          "",
          "自營 " +
            (r.own == null ? "待核對" : fmt(r.own) + " 分") +
            " · " +
            expiryDate(r.date) +
            " 移出",
        ),
      );
      right.append(element("b", "", "+" + fmt(r.points) + " 分"));
    }
    right.append(
      actionButton(
        "edit",
        "編輯",
        () => openForm(isTrip ? "trip" : "history", r.id),
        "編輯 " +
          date +
          " " +
          (isTrip ? cityName(r.city) : r.note || "積分明細"),
      ),
    );
    row.append(info, right);
    section.append(row);
  }
}
function switchTab(next) {
  tab = next;
  render();
}
function change(fn) {
  try {
    fn();
  } catch (e) {
    notify(e.message);
    render();
  }
}
$("tripTab").onclick = () => switchTab("trip");
$("historyTab").onclick = () => switchTab("history");
$("asOf").onchange = (e) =>
  change(() =>
    mutate((c) => {
      c.asOf = e.target.value;
    }),
  );
$("today").onclick = () =>
  change(() =>
    mutate((c) => {
      c.asOf = localDay();
    }),
  );
function shiftMonth(delta) {
  const [y, m, d] = state.asOf.split("-").map(Number),
    last = new Date(Date.UTC(y, m + delta, 0)),
    v = new Date(Date.UTC(y, m - 1 + delta, Math.min(d, last.getUTCDate())));
  change(() =>
    mutate((c) => {
      c.asOf = v.toISOString().slice(0, 10);
    }),
  );
}
$("prev").onclick = () => shiftMonth(-1);
$("next").onclick = () => shiftMonth(1);
$("add").onclick = () => openForm(tab === "trip" ? "trip" : "history");
$("editBalance").onclick = () => openForm("balance");
$("paste").onclick = () => openForm("paste");
$("assumeReturn").onchange = (e) =>
  change(() =>
    mutate((c) => {
      c.simulatePendingReturns = e.target.checked;
    }),
  );
const form = $("form"),
  fields = $("fields");
function field(parent, name, label, type, value, options = {}) {
  const wrap = element("label", "field" + (options.full ? " full" : ""));
  wrap.append(document.createTextNode(label));
  const el = element(
    type === "select" ? "select" : type === "textarea" ? "textarea" : "input",
  );
  if (type === "select") {
    for (const [v, t] of options.choices) el.add(new Option(t, v));
  } else if (type === "textarea") {
    el.rows = options.rows || 3;
  } else {
    el.type = type;
    if (type === "number") {
      el.min = "0";
      el.step = "1";
    }
  }
  el.name = name;
  el.value = value ?? "";
  el.required = !!options.required;
  if (options.placeholder) el.placeholder = options.placeholder;
  wrap.append(el);
  parent.append(wrap);
  return el;
}
function grid(parent = fields) {
  const g = element("div", "grid");
  parent.append(g);
  return g;
}
function note(text) {
  fields.append(element("p", "form-note", text));
}
const V = (n) => form.elements.namedItem(n).value;
const num = (n) => (V(n) === "" ? null : Number(V(n)));
function openForm(mode, id = null, seed = null) {
  editing = mode;
  editId = id;
  $("formError").textContent = "";
  fields.replaceChildren();
  $("remove").hidden = !id;
  $("again").hidden = mode !== "history" || !!id;
  $("formTitle").textContent =
    mode === "balance"
      ? "目前積分餘額"
      : mode === "paste"
        ? "貼上積分明細"
        : (id ? "編輯" : "新增") + (mode === "trip" ? "行程" : "積分明細");
  if (mode === "balance") {
    const b = state.baseline,
      g = grid();
    field(g, "date", "餘額查詢日", "date", b.date || localDay(), {
      required: true,
    });
    field(g, "total", "帳面總積分", "number", b.total, {
      placeholder: "依 APP 顯示填入",
    });
    field(g, "own", "其中自營積分（選填）", "number", b.own, {
      placeholder: "不確定可留白",
    });
    field(
      g,
      "memberStart",
      "本期翡翠卡起日（選填）",
      "date",
      state.memberStart,
    );
    note(
      "餘額包含查詢日前 12 個月的明細。補登這些明細只會補齊日期，不會重複加分。",
    );
  } else if (mode === "history") {
    const r = state.history.find((r) => r.id === id) || seed || {},
      g = grid();
    field(
      g,
      "date",
      "積分日期",
      "date",
      r.date || state.baseline.date || state.asOf,
      { required: true },
    );
    field(g, "points", "總積分", "number", r.points, { required: true });
    const own = field(g, "own", "其中自營積分（選填）", "number", r.own, {
      placeholder: "不確定可留白",
    });
    field(g, "note", "備註（選填）", "text", r.note, {
      placeholder: "例如 台北－東京",
    });
    fields.append(
      actionButton("text-btn", "這筆全數為自營積分", () => {
        own.value = V("points");
      }),
    );
  } else if (mode === "paste") {
    note(
      "每行一筆，依序貼上「日期、總積分、自營積分、備註」。可用 Tab 或逗號分隔，自營未知可留白。",
    );
    field(grid(), "rows", "積分明細", "textarea", "", {
      full: true,
      required: true,
      rows: 7,
      placeholder: "2026/02/15,32,32,東京\n2026/03/20,18,,其他積分",
    });
  } else {
    const r = state.trips.find((t) => t.id === id) || {},
      g = grid();
    const city = field(
      g,
      "city",
      "目的地（台北往返）",
      "select",
      cities.some((c) => c.id === r.city) ? r.city : r.city ? "OTHER" : "HAN",
      {
        choices: [
          ...cities.filter((c) => c.id !== "OTHER").map((c) => [c.id, c.label]),
          ["OTHER", "其他航點（自行輸入）"],
        ],
        required: true,
      },
    );
    const custom = field(
      g,
      "customCity",
      "其他目的地",
      "text",
      r.city && !cities.some((c) => c.id === r.city) ? r.city : "",
      { full: true },
    );
    custom.parentElement.hidden = city.value !== "OTHER";
    custom.required = city.value === "OTHER";
    const purpose = field(
      g,
      "purpose",
      "行程用途",
      "select",
      r.purpose || "company",
      { choices: Object.entries(purposeNames) },
    );
    field(g, "status", "行程狀態", "select", r.status || "planned", {
      choices: Object.entries(statusNames),
    });
    field(
      g,
      "carrier",
      "積分來源",
      "select",
      r.own === false ? "other" : "own",
      {
        choices: [
          ["own", "華航／華信實際執飛"],
          ["other", "其他／非自營"],
        ],
      },
    );
    const inputs = {};
    for (const [p, title] of [
      ["out", "去程"],
      ["in", "回程"],
    ]) {
      const box = element("fieldset");
      box.append(element("legend", "", title));
      fields.append(box);
      const group = grid(box);
      const date = field(
        group,
        p + "Date",
        title + "日期" + (p === "in" ? "（可後補）" : ""),
        "date",
        r[p + "Date"] ?? (p === "out" ? state.asOf : ""),
        { required: p === "out" },
      );
      const pts = field(
        group,
        p + "Points",
        title + "積分",
        "number",
        r[p + "Points"],
        { required: true },
      );
      const code = field(
        group,
        p + "Code",
        "原購票艙等與訂位代碼",
        "select",
        r[p + "Code"] || "D",
        {
          choices: fares.map((f) => [f.code, f.label]),
          required: true,
          full: true,
        },
      );
      const hint = element(
        "p",
        "field-hint",
        id ? "已儲存的分數，可修改。" : "",
      );
      pts.parentElement.append(hint);
      const mark = element("label", "check full"),
        posted = element("input");
      posted.type = "checkbox";
      posted.name = p + "Posted";
      posted.checked = r.status === "posted" || !!r[p + "Posted"];
      mark.append(posted, title + "已入帳");
      group.append(mark);
      inputs[p] = { code, pts, date, hint, posted, mark };
      code.onchange = () => suggest(p);
    }
    function suggest(p) {
      const { code, pts, hint } = inputs[p];
      let a =
        p === "out" && city.value !== "OTHER"
          ? suggestedPoints(city.value, code.value)
          : null;
      hint.textContent =
        a == null ? "請依票券或華航試算填入。" : "華航試算參考值，可修改。";
      if (a == null && city.value !== "OTHER") {
        const previous = [...state.trips]
          .filter(
            (t) =>
              t.city === city.value &&
              t.id !== id &&
              t.own === (V("carrier") === "own"),
          )
          .sort((a, b) => b.outDate.localeCompare(a.outDate));
        for (const trip of previous) {
          const leg = [p, p === "out" ? "in" : "out"].find(
            (k) => trip[k + "Code"] === code.value,
          );
          if (leg) {
            a = trip[leg + "Points"];
            hint.textContent = "沿用此航點同艙等的個人紀錄，可修改。";
            break;
          }
        }
      }
      if (V("carrier") === "other") {
        a = null;
        hint.textContent = "請依實際入帳規則填入。";
      }
      pts.value = a ?? "";
      pts.placeholder = a == null ? "手動輸入" : "";
    }
    city.onchange = () => {
      custom.parentElement.hidden = city.value !== "OTHER";
      custom.required = city.value === "OTHER";
      suggest("out");
      suggest("in");
    };
    purpose.onchange = () => {
      for (const p of ["out", "in"]) {
        inputs[p].code.value = purpose.value === "company" ? "D" : "R";
        suggest(p);
      }
    };
    const status = form.elements.namedItem("status");
    const syncPosted = () => {
      for (const { posted, mark } of Object.values(inputs)) {
        mark.hidden = status.value === "option" || status.value === "posted";
        if (status.value === "posted" || status.value === "option")
          posted.checked = status.value === "posted";
      }
    };
    status.onchange = syncPosted;
    syncPosted();
    form.elements.namedItem("carrier").onchange = () => {
      suggest("out");
      suggest("in");
    };
    if (!id) {
      suggest("out");
      suggest("in");
    }
    note(
      "建議分數可修改。座艙升等後請保留原購票艙等。回程日未知可留白，預設只在已填日期計分。",
    );
    field(grid(), "note", "行程備註（選填）", "textarea", r.note, {
      full: true,
      rows: 2,
    });
  }
  if (!$("editor").open) $("editor").showModal();
}
function apply() {
  const c = structuredClone(state);
  if (editing === "balance") {
    c.baseline = { date: V("date"), total: num("total"), own: num("own") };
    c.memberStart = V("memberStart");
  }
  if (editing === "history") {
    put(c.history, {
      id: editId || crypto.randomUUID(),
      date: V("date"),
      points: num("points"),
      own: num("own"),
      note: V("note").trim(),
    });
  }
  if (editing === "paste") {
    const rows = V("rows")
      .trim()
      .split(/\r?\n/)
      .filter((s) => s.trim());
    rows.forEach((raw, i) => {
      const row = raw
        .split(raw.includes("\t") ? "\t" : ",")
        .map((s) => s.trim());
      const [date, points, own = "", ...memo] = row;
      const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(date);
      if (!m || !/^\d+$/.test(points || "") || (own && !/^\d+$/.test(own)))
        throw Error("第 " + (i + 1) + " 行的日期或分數無法辨識。");
      const r = {
        id: crypto.randomUUID(),
        date: [m[1], m[2].padStart(2, "0"), m[3].padStart(2, "0")].join("-"),
        points: Number(points),
        own: own === "" ? null : Number(own),
        note: memo.join(","),
      };
      c.history.push(r);
      try {
        validateState(c);
      } catch (e) {
        throw Error("第 " + (i + 1) + " 行：" + e.message);
      }
    });
  }
  if (editing === "trip") {
    const r = {
      id: editId || crypto.randomUUID(),
      city: V("city") === "OTHER" ? V("customCity").trim() : V("city"),
      purpose: V("purpose"),
      status: V("status"),
      own: V("carrier") === "own",
      note: V("note").trim(),
    };
    for (const p of ["out", "in"]) {
      r[p + "Date"] = V(p + "Date");
      r[p + "Code"] = V(p + "Code");
      r[p + "Points"] = num(p + "Points");
      if (
        r.status !== "option" &&
        r.status !== "posted" &&
        form.elements.namedItem(p + "Posted").checked
      )
        r[p + "Posted"] = true;
    }
    if (r.status === "posted" && !r.inDate && r.inPoints > 0)
      throw Error(
        "已入帳的來回行程請填回程日期。單程已入帳時，選「已開票」並勾選該段已入帳。",
      );
    put(c.trips, r);
    if (r.status !== "option")
      c.includedOptions = (c.includedOptions || []).filter((id) => id !== r.id);
  }
  commit(c);
}
function put(rows, r) {
  const i = rows.findIndex((x) => x.id === r.id);
  if (i === -1) rows.push(r);
  else rows[i] = r;
}
function save(again = false) {
  if (!form.reportValidity()) return;
  try {
    const last = editing === "history" ? V("date") : null;
    apply();
    if (again) {
      openForm("history", null, { date: last });
    } else $("editor").close();
    notify("已儲存");
  } catch (e) {
    $("formError").textContent = e.message;
  }
}
form.onsubmit = (e) => {
  e.preventDefault();
  save();
};
$("again").onclick = () => save(true);
$("close").onclick = () => $("editor").close();
$("remove").onclick = () => {
  if (!confirm("刪除這筆紀錄？")) return;
  try {
    mutate((c) => {
      const k = editing === "history" ? "history" : "trips";
      c[k] = c[k].filter((r) => r.id !== editId);
      c.includedOptions = (c.includedOptions || []).filter(
        (id) => id !== editId,
      );
    });
    $("editor").close();
    notify("已刪除");
  } catch (e) {
    $("formError").textContent = e.message;
  }
};
$("export").onclick = () => {
  const data = loadFailed ? saved() : JSON.stringify(state, null, 2);
  const url = URL.createObjectURL(
      new Blob([data || ""], { type: "application/json" }),
    ),
    link = element("a");
  link.href = url;
  link.download = "華航飛行計畫-" + localDay() + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$("import").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 2000000) throw Error("檔案超過 2 MB。");
    const next = JSON.parse(await file.text());
    validateState(next);
    if (
      (state.trips.length ||
        state.history.length ||
        state.baseline.total != null ||
        loadFailed) &&
      !confirm("匯入會取代此瀏覽器的計畫。要繼續嗎？")
    )
      return;
    commit(next, true);
    switchTab("trip");
    notify("已匯入飛行計畫");
  } catch (e) {
    notify("無法匯入：" + e.message);
  } finally {
    $("file").value = "";
  }
};
window.addEventListener("storage", (e) => {
  if (e.key === KEY && e.newValue) {
    try {
      const latest = JSON.parse(e.newValue);
      validateState(latest);
      state = latest;
      if ($("editor").open) $("editor").close();
      render();
      notify("已同步其他分頁的修改");
    } catch {
      notify("其他分頁的資料無法讀取");
    }
  }
});
render();
