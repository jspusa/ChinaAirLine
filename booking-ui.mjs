import {
  automaticOptions,
  chineseFareLabel,
  fareFamilies,
  groupOptions,
  isGroupFare,
  mixedOptions,
  oneWayOptions,
  routes,
} from "./fare-candidates.mjs?v=5";

const sessions = new WeakMap();
const number = (value) => value.toLocaleString("zh-TW");
const monthText = (m) => m.slice(0, 4) + " 年 " + Number(m.slice(5)) + " 月";

function monthChoices(start, existing) {
  const [year, month] = start.split("-").map(Number);
  const months = Array.from({ length: 13 }, (_, i) =>
    new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 7),
  );
  if (existing && !months.includes(existing)) months.push(existing);
  return months.sort();
}

function node(tag, cls, text) {
  const result = document.createElement(tag);
  if (cls) result.className = cls;
  if (text !== undefined) result.textContent = text;
  return result;
}

function button(text, cls, click, id) {
  const b = node("button", cls, text);
  b.type = "button";
  if (id) b.id = id;
  b.addEventListener("click", click);
  return b;
}

function field(label, input) {
  const wrap = node("label", "bp-field");
  wrap.append(node("span", "", label), input);
  return wrap;
}

function input(id, type, value, change) {
  const i = node("input");
  if (id) i.id = id;
  i.type = type;
  i.value = value ?? "";
  if (type === "number") {
    i.min = "0";
    i.step = "1";
    i.inputMode = "numeric";
  }
  i.addEventListener("input", () => change(i.value));
  return i;
}

function select(id, options, value, changed) {
  const el = node("select");
  if (id) el.id = id;
  for (const item of options) el.add(new Option(item.label, item.id));
  el.value = value;
  el.onchange = () => changed(el.value);
  return el;
}

function offerDraft(offer = {}) {
  return {
    id: offer.id ?? crypto.randomUUID(),
    label: offer.label ?? "",
    points: String(offer.points ?? ""),
    price: String(offer.price ?? ""),
  };
}

function draftFrom(plan, now) {
  const cabinMode = plan?.cabinMode ?? (plan ? "manual" : "auto");
  const options = plan?.options.map(offerDraft) ?? [];
  const legSelection = plan?.legSelection ?? { outbound: "", inbound: "" };
  const draft = {
    id: plan?.id ?? crypto.randomUUID(),
    month: plan?.month ?? now,
    name: plan?.name ?? "",
    required: plan?.required ?? true,
    destination: plan?.destination ?? "",
    mode:
      cabinMode === "auto" && plan && !plan.legSelection ? "same" : cabinMode,
    legsByRoute: new Map(),
    manual: cabinMode === "manual" ? options : [],
    auto: new Map(),
    retained: new Set(options.map((offer) => offer.id)),
  };
  if (plan?.destination && cabinMode === "auto") {
    draft.legsByRoute.set(plan.destination, { ...legSelection });
    const selection = draft.mode === "same" ? null : legSelection;
    draft.auto.set(scopeKey(plan.destination, selection), {
      destination: plan.destination,
      selection,
      options,
    });
  }
  return draft;
}

function legSelection(draft) {
  if (!draft.legsByRoute.has(draft.destination)) {
    draft.legsByRoute.set(draft.destination, { outbound: "", inbound: "" });
  }
  return draft.legsByRoute.get(draft.destination);
}

function scopeKey(destination, selection) {
  return JSON.stringify([destination, selection?.outbound, selection?.inbound]);
}

function includesSelection(wider, narrower) {
  if (!wider)
    return (
      !narrower || (narrower.outbound && narrower.outbound === narrower.inbound)
    );
  if (!narrower) return !wider.outbound && !wider.inbound;
  return ["outbound", "inbound"].every((leg) => {
    const accepted = wider[leg],
      chosen = narrower[leg];
    return (
      !accepted ||
      (chosen && [...chosen].every((code) => accepted.includes(code)))
    );
  });
}

function autoDrafts(draft) {
  const destination = draft.destination;
  const selection = draft.mode === "same" ? null : { ...legSelection(draft) };
  const key = scopeKey(destination, selection);
  const related = [...draft.auto.values()].filter(
    (scope) => scope.destination === destination,
  );
  let scope = draft.auto.get(key);
  if (!scope) {
    const known = new Map(
      related.flatMap(({ options }) =>
        options.map((offer) => [chineseFareLabel(offer.label), offer]),
      ),
    );
    const catalog = selection
      ? mixedOptions(destination, selection.outbound, selection.inbound)
      : automaticOptions(destination);
    scope = {
      destination,
      selection,
      options: catalog.map(
        (offer) => known.get(offer.label) ?? offerDraft(offer),
      ),
    };
    draft.auto.set(key, scope);
  }
  // A broader search can choose another example at the same score. Retain
  // previously saved or edited quotes with their original itinerary and ID.
  const present = new Set(scope.options.map((o) => o.id));
  for (const other of related) {
    if (other === scope || !includesSelection(selection, other.selection))
      continue;
    for (const offer of other.options) {
      if (!draft.retained.has(offer.id) || present.has(offer.id)) continue;
      scope.options.push(offer);
      present.add(offer.id);
    }
  }
  return scope.options;
}

function advice(rec, plans) {
  if (!plans.length || !rec) return "";
  const reasons = {
    "missing-prices": "填入票價後可比較總價。",
    "too-complex": "請減少候選票種後再比較。",
    "membership-dates": "選好會籍起訖月份即可推薦艙等。",
    "membership-ended": "本期會籍已到期，請更新會籍月份。",
    "membership-range": "請核對會籍月份。",
    unsupported: "請選擇適用的卡等與目標。",
    "no-plans": "預估期間內沒有規劃。",
    "no-options": "請編輯舊規劃，加入可比較的票種。",
  };
  if (rec.reason) return reasons[rec.reason] || "請核對會籍設定。";
  if (rec.reached && !rec.picks.length) return "已入帳與已訂積分足以達標。";
  const outcome = rec.reached
    ? monthText(rec.earliest) + " 可達標"
    : "距目標 " + number(rec.gap) + " 分";
  if (rec.basis === "points" || rec.cost == null)
    return "★ 依積分建議 · " + outcome + "，票價待比較";
  const prefix = rec.incomplete ? "★ 已報價組合" : "★ 最省組合";
  return prefix + " " + number(rec.cost) + " 元 · " + outcome;
}

function optionalQuotes(options, draft, route) {
  const details = node("details", "bp-quotes");
  details.open = !!draft.showQuotes;
  const summary = node("summary", "", "補票價或校正積分");
  details.append(summary);
  details.ontoggle = () => {
    draft.showQuotes = details.open;
  };
  const table = node("table", "bp-table bp-quote-table");
  table.setAttribute("aria-label", "來回票價與積分");
  addHeader(table, ["艙等", "來回積分", "票價（元）"]);
  const tbody = table.createTBody();
  for (const option of options) {
    const row = tbody.insertRow();
    const label = chineseFareLabel(option.label);
    row.insertCell().textContent = label;
    const points = input(null, "number", option.points, (v) => {
      option.points = v;
      draft.retained.add(option.id);
    });
    points.className = "offerPoints";
    points.required = true;
    points.setAttribute("aria-label", label + " 來回積分");
    const price = input(null, "number", option.price, (v) => {
      option.price = v;
      draft.retained.add(option.id);
    });
    price.className = "offerPrice";
    price.placeholder = "選填";
    price.setAttribute("aria-label", label + " 來回含稅票價");
    row.insertCell().append(points);
    row.insertCell().append(price);
  }
  details.append(table);
  if (route?.sourceUrl) {
    const source = node("a", "bp-source", route.sourceLabel);
    source.href = route.sourceUrl;
    source.target = "_blank";
    source.rel = "noopener";
    details.append(source);
  }
  return details;
}

function manualEditor(draft, redraw) {
  const section = node("div", "bp-manual");
  const familyChoices = fareFamilies.map((f) => ({ id: f.id, label: f.label }));
  const custom = { id: "custom", label: "自訂票種" };
  if (!draft.manual.length) {
    const business = familyChoices.find((f) => /商務艙.*基本/.test(f.label));
    draft.manual.push(
      offerDraft({ label: (business ?? familyChoices[0]).label }),
    );
  }
  for (const [index, offer] of draft.manual.entries()) {
    const group = node("fieldset", "bp-offer");
    group.dataset.offerId = offer.id;
    group.append(node("legend", "", "票種 " + (index + 1)));
    const fields = node("div", "bp-offer-fields");
    const label = isGroupFare(offer.label)
      ? "已存票種"
      : chineseFareLabel(offer.label);
    const exactFamily = fareFamilies.find((f) =>
      [...f.id].some((code) => label === f.name + " " + code),
    );
    const choices = [...familyChoices];
    if (exactFamily && label !== exactFamily.label) {
      choices.push({ id: "saved", label });
    }
    const selected = choices.find((f) => f.label === label);
    const customInput = input(null, "text", selected ? "" : label, (v) => {
      offer.label = v.trim();
    });
    customInput.className = "offerCustom";
    customInput.placeholder = "例如：去程基本／回程標準";
    const customField = field("票種名稱", customInput);
    customField.hidden = !!selected;
    customInput.required = !selected;
    const fareSelect = select(
      null,
      [...choices, custom],
      selected?.id ?? "custom",
      (id) => {
        const family = choices.find((f) => f.id === id);
        offer.label = family?.label ?? customInput.value.trim();
        customField.hidden = !!family;
        customInput.required = !family;
        if (!family) customInput.focus();
      },
    );
    fareSelect.className = "offerSelect";
    fields.append(field("艙等", fareSelect), customField);
    const points = input(null, "number", offer.points, (v) => {
      offer.points = v;
    });
    points.className = "offerPoints";
    points.required = true;
    points.placeholder = "來回合計";
    const price = input(null, "number", offer.price, (v) => {
      offer.price = v;
    });
    price.className = "offerPrice";
    price.placeholder = "選填含稅總價";
    fields.append(field("來回積分", points), field("票價（元）", price));
    group.append(fields);
    if (draft.manual.length > 1)
      group.append(
        button("移除", "bp-link bp-remove", () => {
          draft.manual.splice(index, 1);
          redraw();
        }),
      );
    section.append(group);
  }
  section.append(
    button(
      "＋ 加入另一個票種",
      "bp-link",
      () => {
        draft.manual.push(offerDraft({ label: familyChoices[0].label }));
        redraw();
      },
      "addOffer",
    ),
  );
  return section;
}

function planForm(draft, redraw, onSubmit, onCancel) {
  const form = node("form", "bp-form");
  form.id = "bookingForm";
  const fields = node("div", "bp-fields");
  const month = select(
    "planMonth",
    monthChoices(draft.now, draft.month).map((m) => ({
      id: m,
      label: monthText(m),
    })),
    draft.month,
    (v) => {
      draft.month = v;
    },
  );
  const mode = select(
    "planCabinMode",
    [
      { id: "auto", label: "去回程分開選" },
      { id: "same", label: "來回同艙" },
      { id: "manual", label: "自行輸入票種" },
    ],
    draft.mode,
    (v) => {
      draft.mode = v;
      redraw("planCabinMode");
    },
  );
  fields.append(field("月份", month));
  let offers;
  if (draft.mode !== "manual") {
    const dest = select(
      "planDestination",
      [{ id: "", label: "選擇目的地" }, ...routes],
      draft.destination,
      (v) => {
        draft.destination = v;
        draft.showQuotes = false;
        redraw("planDestination");
      },
    );
    dest.required = true;
    fields.append(field("台北往返", dest));
    offers = draft.destination ? autoDrafts(draft) : [];
  } else {
    const name = input("planName", "text", draft.name, (v) => {
      draft.name = v;
    });
    name.placeholder = "選填";
    fields.append(field("行程名稱", name));
    offers = draft.manual;
  }
  fields.append(field("艙等規劃", mode));
  form.append(fields);
  if (draft.mode !== "manual" && draft.destination) {
    const route = routes.find((r) => r.id === draft.destination);
    if (draft.mode === "auto") {
      const legs = legSelection(draft);
      const choices = oneWayOptions(draft.destination);
      const fields = node("div", "bp-leg-fields");
      for (const [key, caption, id] of [
        ["outbound", "去程艙等", "planOutbound"],
        ["inbound", "回程艙等", "planInbound"],
      ]) {
        const current = legs[key];
        const options = [{ id: "", label: "艙等未定" }, ...choices];
        // An imported plan may pin one particular code within a fare family.
        if (current && !choices.some((f) => f.id === current)) {
          const family = fareFamilies.find((f) => f.id.includes(current));
          if (family)
            options.push({
              id: current,
              label:
                family.id === current
                  ? family.label
                  : chineseFareLabel(current),
            });
        }
        const selected = choices.find(
          (f) => f.id === current || (current && f.id.includes(current)),
        );
        const control = select(id, options, current, (value) => {
          legs[key] = value;
          redraw(id);
        });
        fields.append(
          field(
            caption + (selected ? " · " + number(selected.points) + " 分" : ""),
            control,
          ),
        );
      }
      form.append(fields);
    }
    const hint = node("p", "hint bp-estimate");
    function updateEstimate() {
      const scores = offers
        .filter((o) => o.points !== "")
        .map((o) => Number(o.points));
      let text = "計入所選月份";
      if (scores.length) {
        const low = Math.min(...scores),
          high = Math.max(...scores);
        const range =
          low === high ? number(low) : number(low) + "～" + number(high);
        text = "來回 " + range + " 分，" + text;
      }
      hint.textContent = text + (route ? " · " + route.sourceLabel : "");
    }
    updateEstimate();
    const quotes = optionalQuotes(offers, draft, route);
    quotes.addEventListener("input", (e) => {
      if (e.target.classList.contains("offerPoints")) updateEstimate();
    });
    form.append(hint, quotes);
  }
  if (draft.mode === "manual") form.append(manualEditor(draft, redraw));
  const footer = node("div", "bp-form-footer");
  const actions = node("div", "bp-actions");
  const save = node("button", "primary", "儲存規劃");
  save.type = "submit";
  save.id = "savePlan";
  actions.append(save, button("取消", "subtle", onCancel, "cancelPlan"));
  const required = node("input");
  required.id = "planRequired";
  required.type = "checkbox";
  required.checked = draft.required;
  required.onchange = () => {
    draft.required = required.checked;
  };
  const include = node("label", "bp-required");
  include.append(required, "這趟一定會去");
  footer.append(include, actions);
  form.append(footer);
  form.onsubmit = (event) => {
    event.preventDefault();
    if (form.reportValidity()) onSubmit(offers);
  };
  return form;
}

function addHeader(table, labels) {
  const row = table.createTHead().insertRow();
  for (const label of labels) {
    const heading = node("th", "", label);
    heading.scope = "col";
    if (!label) heading.setAttribute("aria-label", "操作");
    row.append(heading);
  }
}

function optionTable(plan, options, pickedId, book) {
  const table = node("table", "bp-table bp-comparison");
  table.setAttribute("aria-label", plan.name + " 的票種比較");
  const priced = plan.options.some((o) => o.price != null);
  const labels = ["艙等", "來回積分"];
  if (priced) labels.push("票價（元）");
  addHeader(table, [...labels, ""]);
  const tbody = table.createTBody();
  for (const o of options) {
    const tr = tbody.insertRow();
    const title = tr.insertCell();
    if (o.ids.includes(pickedId)) {
      tr.className = "recommendedOption";
      const star = node("span", "bp-star", "★ ");
      star.setAttribute("aria-label", "建議選擇");
      title.append(star);
    }
    title.append(document.createTextNode(o.label));
    tr.insertCell().textContent = number(o.points);
    if (priced) {
      const cell = tr.insertCell();
      cell.textContent = o.price == null ? "待查" : number(o.price);
      // The cheapest quote for a shared score applies to its own fare.
      const members = plan.options.filter((offer) => o.ids.includes(offer.id));
      if (o.price != null && members.some((offer) => offer.price !== o.price)) {
        if (members.some((offer) => offer.price > o.price)) cell.append(" 起");
        const source = members.find((offer) => offer.id === o.id);
        if (o.labels.length > 1)
          cell.append(
            node("small", "bp-price-source", chineseFareLabel(source.label)),
          );
      }
    }
    tr.insertCell().append(
      button("轉已訂", "record-edit optionBook", () => book(o)),
    );
  }
  return table;
}

function planCard(plan, recommendation, alternate, edit, remove, book) {
  const section = node(
    "section",
    "bp-plan" + (alternate ? " month-alternate" : ""),
  );
  section.dataset.planId = plan.id;
  const header = node("div", "bp-plan-head");
  const desc = node("div", "bp-desc");
  const route =
    plan.cabinMode === "auto"
      ? routes.find((r) => r.id === plan.destination)
      : null;
  const status = [
    monthText(plan.month),
    plan.cabinMode === "auto"
      ? plan.legSelection?.outbound || plan.legSelection?.inbound
        ? "去回程分開選"
        : "艙等未定"
      : "",
    route?.sourceLabel === "舊版航線估值" ? route.sourceLabel : "",
    plan.required ? "" : "可跳過",
  ].filter(Boolean);
  desc.append(
    node("div", "bp-month", status.join(" · ")),
    node("h3", "", plan.name),
  );
  const actions = node("div", "bp-plan-actions");
  actions.append(
    button("編輯", "record-edit planEdit", edit),
    button("刪除", "record-edit planDelete", remove),
  );
  header.append(desc, actions);
  section.append(header);
  const options = groupOptions(plan.options);
  const pick = recommendation?.picks?.find((p) => p.planId === plan.id);
  const suggested = options.find((o) => o.ids.includes(pick?.optionId));
  const main = suggested ?? (options.length === 1 ? options[0] : null);
  if (main) section.append(optionTable(plan, [main], pick?.optionId, book));
  const others = options.filter((o) => o !== main);
  if (others.length) {
    const details = node("details", "bp-alternatives");
    details.append(
      node(
        "summary",
        "",
        (main ? "其他票種" : "查看票種") + "（" + others.length + "）",
      ),
    );
    details.append(optionTable(plan, others, pick?.optionId, book));
    section.append(details);
  }
  return section;
}

function drawSession(root, session) {
  const { state, nowMonth, onSave, onBook, recommendation } = session.context;
  const plans = state.plans || [];
  root.replaceChildren();
  function redraw(focusId) {
    drawSession(root, session);
    if (focusId) root.querySelector("#" + focusId)?.focus();
  }
  function start(plan) {
    session.draft = draftFrom(plan, nowMonth);
    session.original = plan ? JSON.stringify(plan) : null;
    session.error = "";
    redraw("planMonth");
  }
  function close() {
    session.draft = null;
    session.original = null;
    session.error = "";
  }
  function error(message) {
    session.error = message;
    root.querySelector("#bookingError").textContent = message;
  }
  const head = node("div", "bp-head");
  head.append(node("h2", "", "訂票建議"));
  if (!session.draft)
    head.append(
      button("＋ 新增規劃", "subtle", () => start(null), "bookingAdd"),
    );
  root.append(head);
  const line = node("p", "bp-advice", advice(recommendation, plans));
  line.id = "bookingAdvice";
  line.setAttribute("role", "status");
  if (line.textContent) root.append(line);
  const draft = session.draft;
  if (draft) {
    draft.now = nowMonth;
    root.append(
      planForm(
        draft,
        redraw,
        (offers) => {
          const latest = session.context.state.plans;
          const prior = latest.find((p) => p.id === draft.id);
          if (
            session.original !== null &&
            JSON.stringify(prior) !== session.original
          ) {
            error("這筆規劃已在其他分頁修改，請取消後重新編輯。");
            return;
          }
          const auto = draft.mode !== "manual";
          if (!offers.length) {
            error("請選擇有積分參考的目的地，或自行輸入票種。");
            return;
          }
          const plan = {
            id: draft.id,
            month: draft.month,
            cabinMode: auto ? "auto" : "manual",
            name:
              (auto
                ? routes.find((r) => r.id === draft.destination)?.label
                : draft.name.trim()) || monthText(draft.month) + " 行程",
            required: draft.required,
            options: offers.map((o) => ({
              id: o.id,
              label: o.label.trim(),
              points: Number(o.points),
              price: o.price === "" ? null : Number(o.price),
            })),
          };
          if (auto) {
            plan.destination = draft.destination;
            if (draft.mode === "auto")
              plan.legSelection = { ...legSelection(draft) };
          }
          const original = session.original;
          close();
          try {
            onSave(
              prior
                ? latest.map((p) => (p.id === plan.id ? plan : p))
                : [...latest, plan],
            );
            redraw();
          } catch (err) {
            session.draft = draft;
            session.original = original;
            session.error = err.message;
            redraw();
          }
        },
        () => {
          close();
          redraw();
        },
      ),
    );
  }
  const feedback = node("p", "error", session.error);
  feedback.id = "bookingError";
  feedback.setAttribute("role", "alert");
  root.append(feedback);
  let previousMonth = "",
    alternate = true;
  for (const plan of [...plans].sort((a, b) =>
    a.month.localeCompare(b.month),
  )) {
    if (plan.month !== previousMonth) {
      alternate = !alternate;
      previousMonth = plan.month;
    }
    root.append(
      planCard(
        plan,
        recommendation,
        alternate,
        () => start(plan),
        () => {
          if (!confirm("刪除「" + plan.name + "」及其票種？")) return;
          try {
            onSave(session.context.state.plans.filter((p) => p.id !== plan.id));
            if (session.draft?.id === plan.id) close();
            redraw();
          } catch (err) {
            error(err.message);
          }
        },
        (o) => {
          if (
            !confirm(
              "將「" + plan.name + "」轉為已訂 " + number(o.points) + " 分？",
            )
          )
            return;
          try {
            onBook(plan.id, o.id);
            if (session.draft?.id === plan.id) close();
            redraw();
          } catch (err) {
            error(err.message);
          }
        },
      ),
    );
  }
  if (!plans.length && !draft)
    root.append(node("p", "hint", "選擇月份和目的地，即可取得艙等建議。"));
}

export function renderBooking(root, context) {
  if (!sessions.has(root))
    sessions.set(root, {
      draft: context.state.plans?.length
        ? null
        : draftFrom(null, context.nowMonth),
      original: null,
      error: "",
    });
  const session = sessions.get(root);
  session.context = context;
  drawSession(root, session);
}
