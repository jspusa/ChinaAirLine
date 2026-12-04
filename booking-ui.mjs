import { fares } from "./fare.mjs";

const sessions = new WeakMap();
const money = (n) => "NT$" + n.toLocaleString("zh-TW");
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
function offerDraft(label = fares.find((f) => f.code === "D").label) {
  return { id: crypto.randomUUID(), label, points: "", price: "" };
}
function draftFrom(plan, now) {
  return plan
    ? {
        id: plan.id,
        month: plan.month,
        name: plan.name,
        required: plan.required,
        options: plan.options.map((o) => ({
          ...o,
          points: String(o.points),
          price: o.price == null ? "" : String(o.price),
        })),
      }
    : {
        id: crypto.randomUUID(),
        month: now,
        name: "",
        required: true,
        options: [offerDraft()],
      };
}
function advice(rec, plans) {
  if (!plans.length) return "";
  const reasons = {
    "missing-prices": "補上票價後即可比較哪個組合划算。",
    "too-complex": "候選組合太多，請先刪除不考慮的票種。",
    "membership-dates": "選好會籍起訖月份即可比較票種。",
    "membership-ended": "本期會籍已到期，請更新會籍月份。",
    "membership-range": "請核對會籍月份。",
    unsupported: "請選擇適用的卡等與目標。",
    "no-plans": "目前沒有預測期間內的規劃。",
  };
  if (!rec) return "";
  if (rec.reason) return reasons[rec.reason] || "請核對會籍設定與票價。";
  let msg;
  if (rec.reached && !rec.picks.length)
    msg = "已入帳與已訂積分可達標，可跳過補分行程。";
  else if (rec.reached)
    msg =
      "★ 最省達標組合　" +
      money(rec.cost) +
      " · " +
      monthText(rec.earliest) +
      " 達總分門檻";
  else
    msg =
      "★ 最接近目標　" +
      (rec.picks.length ? money(rec.cost) + " · " : "") +
      "尚差 " +
      rec.gap.toLocaleString("zh-TW") +
      " 分";
  if (rec.incomplete) msg += "（僅比較已填票價）";
  return msg;
}
function drawSession(root, s) {
  const { state, nowMonth, onSave, onBook, recommendation } = s.context;
  const plans = state.plans || [];
  root.replaceChildren();
  const head = node("div", "bp-head");
  head.append(node("h2", "", "規劃與票價比較"));
  if (!s.draft)
    head.append(
      button("＋ 新增規劃", "subtle", () => start(null), "bookingAdd"),
    );
  root.append(head);
  const line = node("p", "bp-advice", advice(recommendation, plans));
  line.id = "bookingAdvice";
  line.setAttribute("role", "status");
  if (line.textContent) root.append(line);
  function start(plan) {
    s.draft = draftFrom(plan, nowMonth);
    s.original = plan ? JSON.stringify(plan) : null;
    s.error = "";
    drawSession(root, s);
    root.querySelector("#planMonth")?.focus();
  }
  function error(message) {
    s.error = message;
    const target = root.querySelector("#bookingError");
    if (target) target.textContent = message;
  }
  if (s.draft) {
    const draft = s.draft;
    const form = node("form", "bp-form");
    form.id = "bookingForm";
    const fields = node("div", "bp-fields");
    const month = node("select");
    month.id = "planMonth";
    for (const m of monthChoices(nowMonth, draft.month))
      month.add(new Option(monthText(m), m));
    month.value = draft.month;
    month.onchange = () => {
      draft.month = month.value;
    };
    const name = input("planName", "text", draft.name, (v) => {
      draft.name = v;
    });
    name.placeholder = "例如：新加坡（選填）";
    const required = input("planRequired", "checkbox", "", () => {});
    required.checked = draft.required;
    required.onchange = () => {
      draft.required = required.checked;
    };
    const include = node("label", "bp-required");
    include.append(required, "這趟一定會去");
    fields.append(field("月份", month), field("行程名稱", name), include);
    form.append(fields);
    draft.options.forEach((offer, index) => {
      const group = node("fieldset", "bp-offer");
      group.dataset.offerId = offer.id;
      group.append(node("legend", "", "候選票種 " + (index + 1)));
      const fareSelect = node("select", "offerSelect");
      for (const f of fares) fareSelect.add(new Option(f.label, f.code));
      fareSelect.add(new Option("自訂票種／去回程不同艙", "custom"));
      const selected = fares.find((f) => f.label === offer.label);
      fareSelect.value = selected?.code || "custom";
      const custom = input(null, "text", selected ? "" : offer.label, (v) => {
        offer.label = v.trim();
      });
      custom.className = "offerCustom";
      custom.placeholder = "例如：去程 A／回程 U";
      const customField = field("自訂名稱", custom);
      customField.hidden = !!selected;
      custom.required = !selected;
      fareSelect.onchange = () => {
        const f = fares.find((item) => item.code === fareSelect.value);
        customField.hidden = !!f;
        custom.required = !f;
        offer.label = f ? f.label : custom.value.trim();
        if (!f) custom.focus();
      };
      const fields = node("div", "bp-offer-fields");
      fields.append(field("購票艙等", fareSelect), customField);
      const pts = input(null, "number", offer.points, (v) => {
        offer.points = v;
      });
      pts.className = "offerPoints";
      pts.required = true;
      pts.placeholder = "來回合計";
      const price = input(null, "number", offer.price, (v) => {
        offer.price = v;
      });
      price.className = "offerPrice";
      price.placeholder = "含稅總價";
      fields.append(field("來回積分", pts), field("票價（NT$）", price));
      group.append(fields);
      if (draft.options.length > 1)
        group.append(
          button("移除票種", "bp-link bp-remove", () => {
            draft.options.splice(index, 1);
            drawSession(root, s);
          }),
        );
      form.append(group);
    });
    const add = button(
      "＋ 比較另一個票種",
      "bp-link",
      () => {
        draft.options.push(offerDraft(fares.find((f) => f.code === "R").label));
        drawSession(root, s);
        root.querySelector(".bp-offer:last-of-type .offerSelect")?.focus();
      },
      "addOffer",
    );
    const actions = node("div", "bp-actions"),
      save = node("button", "primary", "儲存規劃");
    save.type = "submit";
    save.id = "savePlan";
    actions.append(
      save,
      button(
        "取消",
        "subtle",
        () => {
          s.draft = null;
          s.original = null;
          s.error = "";
          drawSession(root, s);
        },
        "cancelPlan",
      ),
    );
    form.append(add, actions);
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const latest = s.context.state.plans || [];
      const prior = latest.find((p) => p.id === draft.id);
      if (s.original !== null && JSON.stringify(prior) !== s.original) {
        error("這筆規劃已在其他分頁修改，請取消後重新編輯。");
        return;
      }
      const plan = {
        id: draft.id,
        month: draft.month,
        name: draft.name.trim() || monthText(draft.month) + " 行程",
        required: draft.required,
        options: draft.options.map((o) => ({
          id: o.id,
          label: o.label.trim(),
          points: Number(o.points),
          price: o.price === "" ? null : Number(o.price),
        })),
      };
      if (
        plan.options.some(
          (o) =>
            !o.label ||
            !Number.isSafeInteger(o.points) ||
            o.points < 0 ||
            (o.price != null &&
              (!Number.isSafeInteger(o.price) || o.price < 0)),
        )
      ) {
        error("請核對票種名稱、積分與整數票價。");
        return;
      }
      const original = s.original;
      s.draft = null;
      s.original = null;
      s.error = "";
      try {
        onSave(
          prior
            ? latest.map((p) => (p.id === plan.id ? plan : p))
            : [...latest, plan],
        );
        drawSession(root, s);
      } catch (err) {
        s.draft = draft;
        s.original = original;
        s.error = err.message;
        drawSession(root, s);
      }
    };
    root.append(form);
  }
  const feedback = node("p", "error", s.error);
  feedback.id = "bookingError";
  feedback.setAttribute("role", "alert");
  root.append(feedback);
  const sorted = [...plans].sort((a, b) => a.month.localeCompare(b.month));
  for (const plan of sorted) {
    const section = node("section", "bp-plan");
    section.dataset.planId = plan.id;
    const header = node("div", "bp-plan-head"),
      desc = node("div", "bp-desc");
    desc.style.setProperty(
      "--bp-month",
      "hsl(" + ((Number(plan.month.slice(5)) * 89) % 360) + " 36% 40%)",
    );
    desc.append(
      node(
        "div",
        "bp-month",
        monthText(plan.month) + " · " + (plan.required ? "一定會去" : "可跳過"),
      ),
      node("h3", "", plan.name),
    );
    const buttons = node("div", "bp-plan-actions");
    buttons.append(
      button("編輯", "record-edit planEdit", () => start(plan)),
      button("刪除", "record-edit planDelete", () => {
        if (!confirm("刪除「" + plan.name + "」及其候選票種？")) return;
        try {
          onSave(s.context.state.plans.filter((p) => p.id !== plan.id));
          if (s.draft?.id === plan.id) {
            s.draft = null;
            s.original = null;
          }
          s.error = "";
          drawSession(root, s);
        } catch (err) {
          error(err.message);
        }
      }),
    );
    header.append(desc, buttons);
    section.append(header);
    const table = node("table", "bp-table");
    table.setAttribute("aria-label", plan.name + " 的候選票種比較");
    const thead = table.createTHead(),
      headRow = thead.insertRow();
    for (const val of ["票種", "積分", "票價（NT$）", ""]) {
      const th = node("th", "", val);
      th.scope = "col";
      if (!val) th.setAttribute("aria-label", "操作");
      headRow.append(th);
    }
    const tbody = table.createTBody();
    for (const o of plan.options) {
      const tr = tbody.insertRow();
      const picked = recommendation?.picks?.some(
        (p) => p.planId === plan.id && p.optionId === o.id,
      );
      if (picked) tr.className = "recommendedOption";
      const title = tr.insertCell();
      if (picked) {
        const star = node("span", "bp-star", "★ ");
        star.title = "建議選擇";
        star.setAttribute("aria-label", "建議選擇");
        title.append(star);
      }
      title.append(document.createTextNode(o.label));
      tr.insertCell().textContent = o.points.toLocaleString("zh-TW");
      const quoted = tr.insertCell();
      quoted.textContent =
        o.price == null ? "待填" : o.price.toLocaleString("zh-TW");
      if (o.price != null && o.points > 0)
        quoted.append(
          node(
            "small",
            "bp-unit",
            "每分 " +
              (o.price / o.points).toLocaleString("zh-TW", {
                maximumFractionDigits: 1,
              }) +
              " 元",
          ),
        );
      tr.insertCell().append(
        button("轉已訂", "record-edit optionBook", () => {
          if (
            !confirm(
              "將「" +
                plan.name +
                "」的「" +
                o.label +
                "」轉為已訂 " +
                o.points +
                " 分？",
            )
          )
            return;
          try {
            onBook(plan.id, o.id);
            if (s.draft?.id === plan.id) {
              s.draft = null;
              s.original = null;
            }
            s.error = "";
            drawSession(root, s);
          } catch (err) {
            error(err.message);
          }
        }),
      );
    }
    section.append(table);
    root.append(section);
  }
  if (!plans.length && !s.draft)
    root.append(
      node("p", "hint", "新增行程，輸入候選票種的來回積分與含稅票價。"),
    );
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
