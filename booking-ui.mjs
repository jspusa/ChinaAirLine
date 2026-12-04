import { recommendPlanning } from "./total-plan.mjs?v=15";
import {
  automaticOptions,
  chineseFareLabel,
  fareFamilies,
  countries,
  defaultFarePreferences,
  eligibleOptions,
  visibleFareFamilies,
  strategyOptions,
  groupOptions,
  mixedCatalogOptions,
  oneWayOptions,
  routes,
  routesForCountry,
} from "./fare-candidates.mjs?v=15";

const sessions = new WeakMap();
const allFareCodes = fareFamilies.map(({ id }) => id).join("");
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

const splitMonths = (plan) =>
  !!plan.returnMonth && plan.returnMonth !== plan.month;
const shortMonth = (month) => month.replace("-", "/");
function splitSummary(plan, outboundPoints, returnPoints) {
  return (
    shortMonth(plan.month) +
    " " +
    outboundPoints +
    " 分 · " +
    shortMonth(plan.returnMonth) +
    " " +
    returnPoints +
    " 分"
  );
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

function updateChoices(control, choices, selected) {
  if (
    control.options.length !== choices.length ||
    choices.some(
      (choice, i) =>
        control.options[i].value !== choice.id ||
        control.options[i].text !== choice.label,
    )
  ) {
    control.replaceChildren(...choices.map((o) => new Option(o.label, o.id)));
  }
  if (control.value !== selected) control.value = selected;
}

function offerDraft(offer = {}) {
  return {
    id: offer.id ?? crypto.randomUUID(),
    label: offer.label ?? "",
    points: String(offer.points ?? ""),
    outbound: String(offer.outboundPoints ?? ""),
    inbound:
      offer.outboundPoints == null
        ? ""
        : String(offer.points - offer.outboundPoints),
    price: String(offer.price ?? ""),
  };
}

function draftFrom(plan, now) {
  const cabinMode = plan?.cabinMode ?? (plan ? "manual" : "auto");
  const options = plan?.options.map(offerDraft) ?? [];
  const legSelection = plan?.legSelection ?? { outbound: "", inbound: "" };
  const same =
    !plan?.legSelection ||
    (legSelection.outbound && legSelection.outbound === legSelection.inbound);
  const draft = {
    id: plan?.id ?? crypto.randomUUID(),
    month: plan?.month ?? now,
    returnMonth: plan?.returnMonth ?? plan?.month ?? now,
    name: plan?.name ?? "",
    required: plan?.required ?? true,
    destination: plan?.destination ?? "",
    savedDestination: plan?.destination,
    country:
      routes.find((route) => route.id === plan?.destination)?.countryCode ?? "",
    returnCustomized: !!plan && (splitMonths(plan) || !same),
    mode: cabinMode === "auto" && same ? "same" : cabinMode,
    legsByRoute: new Map(),
    manual: cabinMode === "manual" ? options : [],
    auto: new Map(),
    retained: new Set(options.map((offer) => offer.id)),
  };
  if (plan?.destination && cabinMode === "auto") {
    draft.legsByRoute.set(plan.destination, { ...legSelection });
    const selection = selectionForDraft(draft);
    draft.auto.set(scopeKey(plan.destination, selection, splitMonths(plan)), {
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

function selectionForDraft(draft) {
  const legs = legSelection(draft);
  if (draft.mode !== "same") return { ...legs };
  return legs.outbound
    ? { outbound: legs.outbound, inbound: legs.outbound }
    : null;
}

function scopeKey(destination, selection, cross) {
  return JSON.stringify([
    destination,
    selection?.outbound,
    selection?.inbound,
    cross,
  ]);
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
  const selection = selectionForDraft(draft);
  const cross = splitMonths(draft);
  const key = scopeKey(destination, selection, cross);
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
      ? mixedCatalogOptions(
          destination,
          selection.outbound,
          selection.inbound,
          cross,
        )
      : automaticOptions(destination, cross);
    scope = {
      destination,
      selection,
      options: catalog.map((fare) => {
        const saved = known.get(fare.label);
        if (!saved) return offerDraft(fare);
        // An edited round-trip total doesn't identify how the correction is split.
        if (
          cross &&
          saved.outbound === "" &&
          saved.inbound === "" &&
          Number(saved.points) === fare.points &&
          saved.points !== ""
        ) {
          saved.outbound = String(fare.outboundPoints);
          saved.inbound = String(fare.points - fare.outboundPoints);
        }
        return saved;
      }),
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
    "too-complex": "請減少候選票種後再比較。",
    "membership-dates": "選好會籍起訖月份即可推薦艙等。",
    "membership-ended": "本期會籍已到期，請更新會籍月份。",
    "membership-range": "請核對會籍月份。",
    unsupported: "請選擇適用的卡等與目標。",
    "no-plans": "預估期間內沒有規劃。",
    "no-options": "目前沒有可推薦的票種，可調整艙等設定或編輯規劃。",
  };
  if (rec.reason) return reasons[rec.reason] || "請核對會籍設定。";
  if (rec.reached && !rec.picks.length) return "已入帳與已訂積分足以達標。";
  if (!rec.reached) return "尚差 " + number(rec.gap) + " 分。";
  const margin =
    rec.fitExcess === 0
      ? "剛好達標"
      : "可達標 · 超出 " + number(rec.fitExcess) + " 分";
  return "★ " + monthText(rec.earliest) + " " + margin;
}

function pointInputs(offer, cross, changed, label = offer.label) {
  const make = (key, cls, caption, update) => {
    const control = input(null, "number", offer[key], update);
    control.required = true;
    control.className = cls;
    control.setAttribute("aria-label", chineseFareLabel(label) + " " + caption);
    return [caption, control];
  };
  if (!cross)
    return [
      make("points", "offerPoints", "來回積分", (value) => {
        if (value !== offer.points) offer.outbound = offer.inbound = "";
        offer.points = value;
        changed();
      }),
    ];
  return [
    ["outbound", "offerOutboundPoints", "去程積分"],
    ["inbound", "offerReturnPoints", "回程積分"],
  ].map(([key, cls, caption]) =>
    make(key, cls, caption, (value) => {
      offer[key] = value;
      if (offer.outbound !== "" && offer.inbound !== "")
        offer.points = String(Number(offer.outbound) + Number(offer.inbound));
      changed();
    }),
  );
}

// Collapsed comparisons can contain dozens of fares and hundreds of inputs.
function fillOnOpen(details, fill) {
  function opened() {
    if (!details.open) return;
    details.removeEventListener("toggle", opened);
    fill();
  }
  details.addEventListener("toggle", opened);
  opened();
}

function optionalQuotes(options, draft, route, labels) {
  const cross = splitMonths(draft);
  const details = node("details", "bp-quotes");
  const validAmount = (v) =>
    v !== "" && Number.isSafeInteger(Number(v)) && Number(v) >= 0;
  const needsInput = options.some((o) => {
    const points = cross ? [o.outbound, o.inbound] : [o.points];
    return (
      !points.every(validAmount) || (o.price !== "" && !validAmount(o.price))
    );
  });
  details.open = !!draft.showQuotes || needsInput;
  details.append(node("summary", "", "校正積分與票價備註"));
  details.ontoggle = () => {
    if (details.isConnected) draft.showQuotes = details.open;
  };
  fillOnOpen(details, () => {
    const table = node(
      "table",
      "bp-table bp-quote-table" + (cross ? " bp-split-quotes" : ""),
    );
    table.setAttribute("aria-label", "來回票價與積分");
    addHeader(table, [
      "艙等",
      ...(cross ? ["去程積分", "回程積分"] : ["來回積分"]),
      "票價（元）",
    ]);
    const tbody = table.createTBody();
    for (const option of options) {
      const row = tbody.insertRow();
      const label = chineseFareLabel(labels.get(option.id) ?? option.label);
      const title = row.insertCell();
      title.textContent = label;
      if (
        cross &&
        option.points !== "" &&
        (option.outbound === "" || option.inbound === "")
      )
        title.append(
          node(
            "small",
            "bp-score-split",
            "原合計 " + number(Number(option.points)) + " 分，請分填兩段。",
          ),
        );
      const changed = () => draft.retained.add(option.id);
      for (const [, control] of pointInputs(option, cross, changed, label))
        row.insertCell().append(control);
      const price = input(null, "number", option.price, (v) => {
        option.price = v;
        changed();
      });
      price.className = "offerPrice";
      price.placeholder = "選填";
      price.setAttribute("aria-label", label + " 來回含稅票價");
      row.insertCell().append(price);
    }
    details.append(table);
    if (route?.sourceUrl) {
      const source = node("a", "bp-source", route.sourceLabel);
      source.href = route.sourceUrl;
      source.target = "_blank";
      source.rel = "noopener";
      details.append(source);
      if (route.id === "SIN")
        details.append(
          node("p", "hint", "新加坡航班的豪華經濟艙依實際班次販售。"),
        );
    }
  });
  return details;
}

function manualEditor(draft, redraw, preferences, strategy) {
  const section = node("div", "bp-manual");
  const familyChoices = visibleFareFamilies(preferences);
  const custom = { id: "custom", label: "自訂票種" };
  if (!draft.manual.length) {
    const first = familyChoices.find(
      (f) => f.id === (strategy === "economy" ? "RQHN" : "D"),
    );
    draft.manual.push(offerDraft({ label: (first ?? familyChoices[0]).label }));
  }
  const visible = new Map(
    eligibleOptions(draft.manual, preferences).map((o) => [o.id, o.label]),
  );
  if (visible.size < draft.manual.length)
    section.append(node("p", "hint", "已保留設定中隱藏的票種與報價。"));
  for (const [index, offer] of draft.manual.entries()) {
    if (!visible.has(offer.id)) continue;
    const group = node("fieldset", "bp-offer");
    group.dataset.offerId = offer.id;
    group.append(node("legend", "", "票種 " + (index + 1)));
    const fields = node("div", "bp-offer-fields");
    const label = chineseFareLabel(visible.get(offer.id));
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
    function markManualCabin() {
      const fixed = draft.manual.length === 1 && !!knownManualCabin(offer);
      fareSelect.classList.toggle(
        "bp-fixed-cabin",
        fixed && customField.hidden,
      );
      customInput.classList.toggle(
        "bp-fixed-cabin",
        fixed && !customField.hidden,
      );
    }
    markManualCabin();
    fareSelect.addEventListener("change", markManualCabin);
    customInput.addEventListener("input", markManualCabin);
    fields.append(field("艙等", fareSelect), customField);
    const cross = splitMonths(draft);
    for (const [caption, control] of pointInputs(offer, cross, () => {}))
      fields.append(field(caption, control));
    const price = input(null, "number", offer.price, (v) => {
      offer.price = v;
    });
    price.className = "offerPrice";
    price.placeholder = "選填含稅總價";
    fields.append(field("票價（元）", price));
    if (
      cross &&
      (offer.outbound === "" || offer.inbound === "") &&
      offer.points !== ""
    )
      group.append(
        node(
          "p",
          "hint bp-score-split",
          "原合計 " + number(Number(offer.points)) + " 分，請分填兩段。",
        ),
      );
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

function planningOptions(visible, strategy, selection, manualSingle) {
  const matching = strategyOptions(visible, strategy, selection);
  return !matching.length && manualSingle ? visible : matching;
}

function storedOption(offer) {
  return {
    id: offer.id,
    label: offer.label,
    points: Number(offer.points),
    ...(offer.outbound !== "" && offer.inbound !== ""
      ? { outboundPoints: Number(offer.outbound) }
      : {}),
    price: offer.price === "" ? null : Number(offer.price),
  };
}

function cabinLabel(code) {
  return (
    fareFamilies.find((fare) => fare.id === code)?.label ??
    chineseFareLabel(code)
  );
}

function knownManualCabin(offer) {
  const label = chineseFareLabel(offer.label);
  if (/／(?!\s*回程)/.test(label)) return "";
  const known = strategyOptions([offer], "custom", {
    outbound: allFareCodes,
    inbound: allFareCodes,
  });
  return known.length ? label : "";
}

function fixedCabin(plan) {
  if (plan.cabinMode !== "auto")
    return plan.options.length === 1 ? knownManualCabin(plan.options[0]) : "";
  const { outbound, inbound } = plan.legSelection ?? {};
  if (!outbound || !inbound) return "";
  return outbound === inbound
    ? cabinLabel(outbound)
    : "去程" + cabinLabel(outbound) + "、回程" + cabinLabel(inbound);
}

function markCabin(control, code) {
  control.classList.toggle("bp-fixed-cabin", !!code);
  control.classList.toggle("bp-auto-cabin", !code);
}

function undecidedCabin(selection) {
  if (!selection?.outbound && !selection?.inbound) return "艙等尚未決定";
  if (!selection.outbound) return "去程尚未決定";
  if (!selection.inbound) return "回程尚未決定";
  return "";
}

function pendingCabinStatus(plan) {
  if (plan.cabinMode !== "auto") return null;
  const pending = undecidedCabin(plan.legSelection);
  if (!pending) return null;
  const { outbound, inbound } = plan.legSelection ?? {};
  const line = node("div", "bp-cabin-status");
  if (outbound)
    line.append(
      node("span", "bp-fixed-cabin", "去程已指定 " + cabinLabel(outbound)),
    );
  line.append(node("span", "bp-undecided", pending));
  if (inbound)
    line.append(
      node("span", "bp-fixed-cabin", "回程已指定 " + cabinLabel(inbound)),
    );
  return line;
}

function pointEntered(value) {
  return (
    value.trim() !== "" &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) >= 0
  );
}

function provisionalAdvice(draft, offers, state, preferences) {
  const split = splitMonths(draft);
  if (
    offers.some(
      (o) =>
        !pointEntered(o.points) ||
        (split &&
          (!pointEntered(o.outbound) ||
            !pointEntered(o.inbound) ||
            Number(o.outbound) + Number(o.inbound) !== Number(o.points))),
    )
  )
    return "請補齊有效積分後查看建議";
  const plan = {
    id: draft.id,
    month: draft.month,
    returnMonth: draft.returnMonth,
    required: draft.required,
    cabinMode: "auto",
    legSelection: selectionForDraft(draft),
    // Quotes may still be mid-edit. Only points affect the cabin recommendation.
    options: offers.map((o) => ({ ...storedOption(o), price: null })),
  };
  const plans = state.plans.some((p) => p.id === draft.id)
    ? state.plans.map((saved) => (saved.id === draft.id ? plan : saved))
    : [...state.plans, plan];
  const result = recommendPlanning({ ...state, plans }, draft.now, preferences);
  const pick = result.picks.find((candidate) => candidate.planId === draft.id);
  if (pick) return "目前建議 " + chineseFareLabel(pick.label);
  return !draft.required && !result.reason ? "目前組合可略過這趟" : "";
}

function planForm(
  draft,
  state,
  preferences,
  strategy,
  redraw,
  onSubmit,
  onCancel,
) {
  const form = node("form", "bp-form");
  form.id = "bookingForm";
  const fields = node("div", "bp-fields");
  const manual = draft.mode === "manual";
  const months = (start, current) =>
    monthChoices(start, current).map((m) => ({ id: m, label: monthText(m) }));
  const month = select(
    "planMonth",
    months(draft.now, draft.month),
    draft.month,
    (v) => {
      if (
        !draft.returnCustomized ||
        draft.returnMonth === draft.month ||
        draft.returnMonth < v
      )
        draft.returnMonth = v;
      draft.month = v;
      refresh();
    },
  );
  fields.append(field("去程月份", month));

  let city, outbound, returnMonth, inbound;
  const cabinChoices = (current, isReturn) => {
    const routeFares = oneWayOptions(draft.destination, preferences);
    const choices = [{ id: "", label: "尚未決定（自動建議）" }, ...routeFares];
    if (isReturn)
      choices.unshift({
        id: "same",
        label: legSelection(draft).outbound
          ? "沿用去程"
          : "沿用去程（尚未決定）",
      });
    if (current && !choices.some((o) => o.id === current)) {
      const family = fareFamilies.find((f) => f.id.includes(current));
      const visible = routeFares.some((o) => o.id.includes(current));
      choices.push({
        id: current,
        label:
          (family?.id === current ? family.label : chineseFareLabel(current)) +
          (visible ? "" : "（已存，設定隱藏）"),
      });
    }
    return choices;
  };
  if (manual) {
    const name = input("planName", "text", draft.name, (v) => {
      draft.name = v;
    });
    name.placeholder = "選填";
    fields.append(field("行程名稱", name));
  } else {
    const country = select(
      "planCountry",
      [{ id: "", label: "選擇國家／地區" }, ...countries],
      draft.country,
      (v) => {
        draft.country = v;
        draft.destination = "";
        draft.showQuotes = false;
        refresh();
      },
    );
    country.required = true;
    city = select("planDestination", [], "", (v) => {
      draft.destination = v;
      draft.showQuotes = false;
      refresh();
    });
    city.required = true;
    outbound = select("planOutbound", [], "", (v) => {
      const legs = legSelection(draft);
      legs.outbound = v;
      if (draft.mode === "same") legs.inbound = v;
      refresh();
    });
    fields.append(
      field("台北往返 · 國家／地區", country),
      field("城市", city),
      field(draft.returnCustomized ? "去程艙等" : "來回艙等", outbound),
    );
  }
  form.append(fields);
  const switches = node("div", "bp-return-actions");
  const customize = button(
    draft.returnCustomized
      ? manual
        ? "沿用去程月份"
        : "沿用去程設定"
      : manual
        ? "調整回程月份"
        : "調整回程月份或艙等",
    "bp-link bp-return-toggle",
    () => {
      draft.returnCustomized = !draft.returnCustomized;
      draft.animateReturn = draft.returnCustomized;
      if (!draft.returnCustomized) {
        draft.returnMonth = draft.month;
        if (!manual) draft.mode = "same";
        const legs = legSelection(draft);
        legs.inbound = legs.outbound;
      }
      redraw("customizeReturn");
    },
    "customizeReturn",
  );
  customize.setAttribute("aria-expanded", String(draft.returnCustomized));
  switches.append(customize);
  switches.append(
    button(
      manual ? "改用航點估算" : "自行輸入票種",
      "bp-link bp-entry-mode",
      () => {
        draft.mode = manual ? "same" : "manual";
        redraw("planCabinMode");
      },
      "planCabinMode",
    ),
  );
  form.append(switches);
  if (draft.returnCustomized) {
    const extra = node("div", "bp-return-fields");
    extra.id = "planReturnFields";
    customize.setAttribute("aria-controls", extra.id);
    if (draft.animateReturn) extra.classList.add("bp-reveal-return");
    draft.animateReturn = false;
    returnMonth = select("planReturnMonth", [], "", (v) => {
      draft.returnMonth = v;
      refresh();
    });
    extra.append(field("回程月份", returnMonth));
    if (!manual) {
      inbound = select("planInbound", [], "", (v) => {
        const legs = legSelection(draft);
        draft.mode = v === "same" ? "same" : "auto";
        legs.inbound = v === "same" ? legs.outbound : v;
        refresh();
      });
      extra.append(field("回程艙等", inbound));
    }
    form.append(extra);
  }

  const manualFields = node("div");
  if (manual) form.append(manualFields);
  const details = node("div");
  form.append(details);
  let allOffers = [],
    estimateOffers = [],
    hint,
    manualSplit;
  function range(values) {
    if (!values.length || !values.every(pointEntered)) return "待填";
    const low = Math.min(...values),
      high = Math.max(...values);
    return low === high ? number(low) : number(low) + "～" + number(high);
  }
  function updateEstimate() {
    if (!hint) return;
    const estimate = splitMonths(draft)
      ? splitSummary(
          draft,
          range(estimateOffers.map((o) => o.outbound)),
          range(estimateOffers.map((o) => o.inbound)),
        )
      : shortMonth(draft.month) + " 入帳";
    const caption =
      "來回 " +
      range(estimateOffers.map((o) => o.points)) +
      " 分 · " +
      estimate;
    hint.replaceChildren();
    if (!manual && undecidedCabin(selectionForDraft(draft))) {
      const suggested = provisionalAdvice(draft, allOffers, state, preferences);
      if (suggested) hint.append(node("strong", "bp-draft-pick", suggested));
    }
    hint.append(caption);
  }

  // Native pickers can commit a change while the next field is opening.
  // Keep every select and its unchanged option nodes mounted throughout.
  function refresh() {
    if (!manual) {
      const legs = legSelection(draft);
      updateChoices(
        city,
        [
          { id: "", label: draft.country ? "選擇城市" : "請先選國家／地區" },
          ...routesForCountry(draft.country, draft.savedDestination),
        ],
        draft.destination,
      );
      city.disabled = !draft.country;
      updateChoices(
        outbound,
        cabinChoices(legs.outbound, false),
        legs.outbound,
      );
      outbound.disabled = !draft.destination;
      markCabin(outbound, legs.outbound);
      if (inbound) {
        const current = draft.mode === "same" ? "same" : legs.inbound;
        updateChoices(inbound, cabinChoices(current, true), current);
        inbound.disabled = !draft.destination;
        markCabin(inbound, current === "same" ? legs.outbound : current);
      }
    }
    if (returnMonth)
      updateChoices(
        returnMonth,
        months(draft.month, draft.returnMonth),
        draft.returnMonth,
      );
    if (manual && manualSplit !== splitMonths(draft)) {
      manualFields.replaceChildren(
        manualEditor(draft, redraw, preferences, strategy),
      );
      manualSplit = splitMonths(draft);
    }
    const route = routes.find((r) => r.id === draft.destination);
    allOffers = manual ? draft.manual : route ? autoDrafts(draft) : [];
    const visible = eligibleOptions(allOffers, preferences);
    const matching = planningOptions(
      visible,
      strategy,
      manual ? undefined : selectionForDraft(draft),
      manual && allOffers.length === 1,
    );
    const labels = new Map(matching.map((o) => [o.id, o.label]));
    estimateOffers = allOffers.filter((o) => labels.has(o.id));
    hint = null;
    details.replaceChildren();
    if (estimateOffers.length) {
      hint = node("p", "hint bp-estimate");
      hint.setAttribute("aria-live", "polite");
      updateEstimate();
      details.append(hint);
    } else if (allOffers.length) {
      details.append(
        node(
          "p",
          "hint",
          visible.length
            ? "目前的規劃方式沒有適用票種。"
            : "原有艙等已保留，可在右上角設定顯示。",
        ),
      );
    }
    if (route && !manual) {
      // Include a prior corrected total if its cross-month allocation needs input,
      // even when that alternative belongs to a different planning strategy.
      const toEdit = new Set(estimateOffers);
      for (const o of visible) {
        if (splitMonths(draft) && (o.outbound === "" || o.inbound === "")) {
          const original = allOffers.find((offer) => offer.id === o.id);
          toEdit.add(original);
          labels.set(o.id, o.label);
        }
      }
      if (toEdit.size)
        details.append(optionalQuotes([...toEdit], draft, route, labels));
    }
  }
  refresh();
  form.addEventListener("input", (event) => {
    if (
      event.target.matches(
        ".offerPoints, .offerOutboundPoints, .offerReturnPoints",
      )
    )
      updateEstimate();
  });
  manualFields.addEventListener("change", (event) => {
    if (event.target.matches(".offerSelect, .offerCustom")) refresh();
  });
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
    updateEstimate();
  };
  const include = node("label", "bp-required");
  include.append(required, "這趟一定會去");
  footer.append(include, actions);
  form.append(footer);
  form.onsubmit = (event) => {
    event.preventDefault();
    if (form.reportValidity()) onSubmit(allOffers);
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

function optionTable(
  plan,
  options,
  pickedId,
  book,
  fixedLabel = "",
  pendingStatus = null,
) {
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
    if (pendingStatus) title.append(pendingStatus);
    if (o.ids.includes(pickedId)) {
      tr.className = "recommendedOption";
      if (!fixedLabel) {
        const star = node("span", "bp-star", pendingStatus ? "★ 建議 " : "★ ");
        star.setAttribute("aria-label", "建議選擇");
        title.append(star);
      }
    }
    if (fixedLabel) {
      const confirmed = node("span", "bp-fixed-cabin", fixedLabel);
      confirmed.title = "已指定艙等";
      const check = node("span", "", "✓ ");
      check.setAttribute("aria-hidden", "true");
      confirmed.prepend(check);
      title.append(confirmed);
    } else title.append(document.createTextNode(o.label));
    const pointCell = tr.insertCell();
    pointCell.textContent = number(o.points);
    if (splitMonths(plan))
      pointCell.append(
        node(
          "small",
          "bp-score-split",
          splitSummary(
            plan,
            number(o.outboundPoints),
            number(o.points - o.outboundPoints),
          ),
        ),
      );
    if (priced) {
      const cell = tr.insertCell();
      cell.textContent = o.price == null ? "待查" : number(o.price);
      // The cheapest quote for a shared score applies to its own fare.
      const members = plan.options.filter((offer) => o.ids.includes(offer.id));
      if (
        !o.ids.includes(pickedId) &&
        o.price != null &&
        members.some((offer) => offer.price !== o.price)
      ) {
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

function planCard(
  plan,
  recommendation,
  preferences,
  alternate,
  edit,
  remove,
  book,
) {
  const section = node(
    "section",
    "bp-plan" + (alternate ? " month-alternate" : ""),
  );
  section.dataset.planId = plan.id;
  const header = node("div", "bp-plan-head");
  const desc = node("div", "bp-desc");
  const status = [
    splitMonths(plan)
      ? shortMonth(plan.month) + " → " + shortMonth(plan.returnMonth)
      : monthText(plan.month),
    plan.required ? "" : "可跳過",
  ].filter(Boolean);
  const meta = node("div", "bp-month", status.join(" · "));
  const fixed = fixedCabin(plan);
  const pendingStatus = pendingCabinStatus(plan);
  desc.append(meta, node("h3", "trip-title", plan.name));
  const actions = node("div", "bp-plan-actions");
  actions.append(
    button("編輯", "record-edit planEdit", edit),
    button("刪除", "record-edit planDelete", remove),
  );
  header.append(desc, actions);
  section.append(header);
  const visiblePlan = {
    ...plan,
    options: planningOptions(
      eligibleOptions(plan.options, preferences),
      recommendation?.effectiveStrategy ?? preferences.strategy,
      plan.legSelection,
      plan.cabinMode !== "auto" && plan.options.length === 1,
    ),
  };
  const options = groupOptions(visiblePlan.options, splitMonths(plan));
  if (!options.length)
    section.append(node("p", "hint", "目前規劃方式與艙等設定沒有適用票種。"));
  const pick = recommendation?.picks?.find((p) => p.planId === plan.id);
  const suggested = options.find((o) => o.ids.includes(pick?.optionId));
  const chosen = visiblePlan.options.find((o) => o.id === pick?.optionId);
  const main =
    suggested && chosen
      ? {
          ...suggested,
          ...chosen,
          label: chineseFareLabel(pick.label ?? chosen.label),
        }
      : options.length === 1
        ? options[0]
        : null;
  if (main)
    section.append(
      optionTable(
        visiblePlan,
        [main],
        pick?.optionId,
        book,
        fixed,
        pendingStatus,
      ),
    );
  else if (pendingStatus || fixed) {
    const line = node("div", "bp-cabin-field");
    line.append(
      node("span", "", "艙等"),
      pendingStatus ?? node("span", "bp-fixed-cabin", fixed),
    );
    section.append(line);
  }
  const others = options.filter((o) => o !== (suggested ?? main));
  if (others.length) {
    const details = node("details", "bp-alternatives");
    details.append(
      node(
        "summary",
        "",
        (main ? "其他票種" : "查看票種") + "（" + others.length + "）",
      ),
    );
    fillOnOpen(details, () =>
      details.append(optionTable(visiblePlan, others, pick?.optionId, book)),
    );
    section.append(details);
  }
  return section;
}

function drawSession(root, session) {
  const { state, nowMonth, onSave, onBook, recommendation } = session.context;
  const plans = state.plans || [];
  const preferences = session.context.preferences ?? {
    strategy: "custom",
    ...defaultFarePreferences,
  };
  const strategy = recommendation?.effectiveStrategy ?? preferences.strategy;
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
  const choices = node("fieldset", "bp-strategy");
  choices.id = "bookingStrategy";
  choices.append(node("legend", "", "規劃方式"));
  const group = node("div", "bp-strategy-options");
  for (const [value, title] of [
    ["custom", "自訂"],
    ["business", "全商務"],
    ["economy", "全經濟"],
    ["mixed", "混合"],
  ]) {
    const label = node("label");
    const radio = node("input");
    radio.type = "radio";
    radio.name = "planningStrategy";
    radio.id = "strategy-" + value;
    radio.value = value;
    radio.checked = value === strategy;
    radio.disabled = value === "mixed" && !recommendation?.mixedAvailable;
    if (radio.disabled)
      radio.setAttribute("aria-describedby", "mixedAvailability");
    radio.onchange = () => {
      if (!radio.checked) return;
      session.context.onStrategyChange?.(value);
      root.querySelector("#" + radio.id)?.focus({ preventScroll: true });
    };
    label.append(radio, node("span", "", title));
    group.append(label);
  }
  choices.append(group);
  if (strategy === "custom") {
    choices.append(
      node("p", "hint", "可逐段選艙等，尚未決定的航段會自動建議。"),
    );
  }
  if (!recommendation?.mixedAvailable) {
    const hint = node("p", "hint", "全商務可達標後，即可使用混合。");
    hint.id = "mixedAvailability";
    hint.hidden = strategy === "custom";
    choices.append(hint);
  }
  root.append(choices);
  const line = node("p", "bp-advice", advice(recommendation, plans));
  line.id = "bookingAdvice";
  line.setAttribute("role", "status");
  if (line.textContent) root.append(line);
  const draft = session.draft;
  if (draft) {
    draft.now = nowMonth;
    const form = planForm(
      draft,
      state,
      preferences,
      strategy,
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
        if (
          splitMonths(draft) &&
          offers.some((o) => o.outbound === "" || o.inbound === "")
        ) {
          error(
            "請補上原有票種的去回程積分。若票種已隱藏，可先至右上角設定顯示。",
          );
          return;
        }
        const plan = {
          id: draft.id,
          month: draft.month,
          ...(splitMonths(draft) ? { returnMonth: draft.returnMonth } : {}),
          ...(auto
            ? { cabinMode: "auto" }
            : prior && prior.cabinMode === undefined
              ? {}
              : { cabinMode: "manual" }),
          ...(!auto && prior?.cabinMode !== "auto" && prior?.destination
            ? { destination: prior.destination }
            : {}),
          name:
            (auto
              ? prior?.destination === draft.destination
                ? prior.name
                : routes.find((r) => r.id === draft.destination)?.label
              : draft.name.trim()) || monthText(draft.month) + " 行程",
          required: draft.required,
          options: offers.map(storedOption),
        };
        if (auto) {
          plan.destination = draft.destination;
          const selection = selectionForDraft(draft);
          if (selection) plan.legSelection = selection;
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
    );
    const editing = session.original !== null;
    const formHeading = node(
      "h3",
      "bp-draft-title",
      editing ? "編輯規劃" : "新增規劃",
    );
    formHeading.id = "bookingFormTitle";
    const header = node("header", "bp-draft-heading");
    header.append(formHeading);
    if (editing) header.append(node("span", "bp-editing-name", draft.name));
    form.prepend(header);
    form.setAttribute("aria-labelledby", formHeading.id);
    root.append(form);
  }
  const feedback = node("p", "error", session.error);
  feedback.id = "bookingError";
  feedback.setAttribute("role", "alert");
  root.append(feedback);
  const saved = node("section", "bp-saved");
  const savedHeading = node("div", "bp-saved-heading");
  const savedTitle = node("h2", "", "已規劃行程");
  savedTitle.id = "savedPlansTitle";
  saved.setAttribute("aria-labelledby", savedTitle.id);
  savedHeading.append(savedTitle);
  if (plans.length)
    savedHeading.append(node("span", "bp-plan-count", plans.length + " 趟"));
  saved.append(savedHeading);
  root.append(saved);
  let previousMonth = "",
    alternate = true;
  for (const plan of [...plans].sort((a, b) =>
    a.month.localeCompare(b.month),
  )) {
    if (plan.month !== previousMonth) {
      alternate = !alternate;
      previousMonth = plan.month;
    }
    saved.append(
      planCard(
        plan,
        recommendation,
        preferences,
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
              "將「" +
                plan.name +
                "」轉為已訂？" +
                (splitMonths(plan)
                  ? "\n" +
                    splitSummary(
                      plan,
                      number(o.outboundPoints),
                      number(o.points - o.outboundPoints),
                    )
                  : " " + number(o.points) + " 分"),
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
  if (!plans.length) saved.append(node("p", "hint", "尚無已規劃行程。"));
}

export function renderBooking(root, context) {
  if (!sessions.has(root))
    sessions.set(root, {
      draft: null,
      original: null,
      error: "",
    });
  const session = sessions.get(root);
  session.context = context;
  drawSession(root, session);
}
