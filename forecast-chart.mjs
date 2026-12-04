const numbers = new Intl.NumberFormat("zh-TW");
const charts = new WeakMap();
const parts = [
  ["earned", "已累積"],
  ["booked", "已訂"],
  ["planned", "規劃中"],
];

function monthLabel(month) {
  const [year, count] = month.split("-");
  return year + " 年 " + Number(count) + " 月";
}

function shape(tag, attributes, content) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  if (content !== undefined) node.textContent = content;
  return node;
}

function positionCursor(chart) {
  const x = chart.left + (chart.selected + 0.5) * chart.slot;
  chart.cursor.style.transform = "translateX(" + x + "px)";
}

function draw(chart) {
  const { plot, series, target } = chart;
  if (!chart.root.open || chart.root.hidden) return;
  const { width, height } = plot.getBoundingClientRect();
  if (!width || !height || !series?.length) return;

  const left = 37,
    right = width - 6,
    top = 31,
    bottom = height - 29;
  const slot = (right - left) / series.length;
  const barWidth = Math.min(28, slot * 0.62);
  const center = (index) => left + (index + 0.5) * slot;
  // Each column is a goal meter. Surplus points remain in the readout.
  const y = (points) => bottom - (bottom - top) * Math.min(points / target, 1);
  chart.width = width;
  chart.height = height;
  chart.left = left;
  chart.slot = slot;
  const scene = document.createDocumentFragment();
  const line = (x1, y1, x2, y2, name) =>
    shape("line", { x1, y1, x2, y2, class: name });
  const label = (x, y, text, anchor, name) =>
    shape("text", { x, y, "text-anchor": anchor, class: name }, text);

  scene.append(
    label(
      right,
      top - 9,
      "目標 " + numbers.format(target) + " 分",
      "end",
      "chart-target-label",
    ),
    label(left - 5, top + 4, "100%", "end", "chart-target-label"),
    label(left - 5, y(target / 2) + 4, "50%", "end", "chart-tick"),
    label(left - 5, bottom + 4, "0%", "end", "chart-tick"),
  );

  for (const [i, row] of series.entries()) {
    const x = center(i) - barWidth / 2;
    const rectangle = (from, to, name) =>
      shape("rect", {
        x,
        y: y(to),
        width: barWidth,
        height: y(from) - y(to),
        class: name,
      });
    scene.append(rectangle(0, target, "chart-track"));
    const stack = shape("g", {
      class: chart.changedMonths?.has(row.month)
        ? "chart-updated"
        : "chart-stack",
    });
    const fillRatio = target / Math.max(target, row.total);
    let cumulative = 0;
    for (const [kind] of parts) {
      const next = cumulative + (row[kind] ?? 0) * fillRatio;
      if (next > cumulative)
        stack.append(rectangle(cumulative, next, "chart-" + kind));
      cumulative = next;
    }
    scene.append(stack);
    if (row.total >= target)
      scene.append(label(center(i), top + 11, "★", "middle", "chart-hit"));
  }
  scene.append(
    line(left, top, right, top, "chart-target"),
    line(left, y(target / 2), right, y(target / 2), "chart-midline"),
    line(left, bottom, right, bottom, "chart-grid"),
  );
  chart.cursor = shape("g", { class: "chart-cursor" });
  chart.cursor.append(
    shape("rect", {
      class: "chart-cursor-frame",
      x: -barWidth / 2 - 1.5,
      y: top - 1.5,
      width: barWidth + 3,
      height: bottom - top + 3,
      rx: 2.5,
    }),
    line(
      -barWidth / 2,
      bottom + 3,
      barWidth / 2,
      bottom + 3,
      "chart-selection",
    ),
  );
  positionCursor(chart);
  scene.append(chart.cursor);
  chart.changedMonths = null;

  const last = series.length - 1;
  const intervals = Math.min(
    last,
    Math.max(1, Math.floor((right - left) / (slot < 46 ? 72 : 54))),
  );
  const edgeLabelWidth = 45; // Two year/month labels must remain readable at phone width.
  const lastLabelStart =
    slot < 46 ? right - edgeLabelWidth : center(last) - edgeLabelWidth / 2;
  let nextLabelStart = -Infinity;
  for (let tick = 0; tick <= intervals; tick++) {
    const i = intervals ? Math.round((tick * last) / intervals) : 0;
    const [year, month] = series[i].month.split("-");
    const endpoint = i === 0 || i === last;
    let pos = center(i),
      anchor = "middle";
    if (last && endpoint && slot < 46) {
      pos = i === 0 ? left : right;
      anchor = i === 0 ? "start" : "end";
    }
    const text = endpoint ? year + "/" + month : Number(month) + "月";
    const textWidth = endpoint ? edgeLabelWidth : 27;
    const start =
      anchor === "start"
        ? pos
        : anchor === "end"
          ? pos - textWidth
          : pos - textWidth / 2;
    const end = start + textWidth;
    if (!endpoint && (start < nextLabelStart || end + 6 > lastLabelStart))
      continue;
    scene.append(label(pos, height - 5, text, anchor, "chart-tick"));
    nextLabelStart = end + 6;
  }
  plot.setAttribute("viewBox", "0 0 " + width + " " + height);
  plot.replaceChildren(scene);
}

export function formatGoalPercent(total, target) {
  if (!(target > 0)) return "—";
  const rawPercent = (total / target) * 100;
  // Do not round a month that is still short of target up to 100%.
  const percent = rawPercent < 100 ? Math.min(99.9, rawPercent) : rawPercent;
  const percentLabel =
    percent > 0 && percent < 0.1
      ? "<0.1"
      : percent.toLocaleString("zh-TW", { maximumFractionDigits: 1 });
  return percentLabel + "%";
}

function showMonth(chart, index, reusePlot = false) {
  chart.selected = index;
  const row = chart.series[index];
  chart.month.textContent = monthLabel(row.month);
  chart.month.dataset.month = row.month;
  chart.previous.disabled = index === 0;
  chart.next.disabled = index === chart.series.length - 1;
  const score = document.createElement("strong");
  score.textContent = formatGoalPercent(row.total, chart.target);
  const gap = chart.target - row.total;
  const distance =
    gap > 0
      ? "差 " + numbers.format(gap) + " 分"
      : gap === 0
        ? "★ 已達標"
        : "★ 超出 " + numbers.format(-gap) + " 分";
  chart.value.replaceChildren(
    score,
    " · " + numbers.format(row.total) + " 分 · " + distance,
  );
  const breakdown = parts.map(([kind, name]) => {
    const value = numbers.format(row[kind] ?? 0);
    chart.counts[kind].textContent = value;
    return name + " " + value + " 分";
  });
  chart.plot.setAttribute("aria-valuenow", index + 1);
  chart.plot.setAttribute(
    "aria-valuetext",
    [chart.month.textContent, chart.value.textContent, ...breakdown].join("，"),
  );
  if (reusePlot && chart.cursor) positionCursor(chart);
  else draw(chart);
}

function setup(root) {
  const chart = {
    root,
    plot: root.querySelector("[data-chart-plot]"),
    previous: root.querySelector("[data-chart-prev]"),
    next: root.querySelector("[data-chart-next]"),
    month: root.querySelector("[data-chart-month]"),
    value: root.querySelector("[data-chart-value]"),
    counts: Object.fromEntries(
      parts.map(([kind]) => [
        kind,
        root.querySelector('[data-chart-count="' + kind + '"]'),
      ]),
    ),
  };
  // Returning to a screen size restores the choice made there during this visit.
  const narrow = window.matchMedia("(max-width: 680px)");
  const openBySize = new Map();
  const applySize = () => {
    root.open = openBySize.get(narrow.matches) ?? !narrow.matches;
  };
  root.querySelector("summary").addEventListener("click", () => {
    openBySize.set(narrow.matches, !root.open);
  });
  root.addEventListener("toggle", () => {
    if (root.open) draw(chart);
  });
  narrow.addEventListener("change", applySize);
  applySize();
  const choose = (index) => {
    const next = Math.max(0, Math.min(index, chart.series.length - 1));
    if (next === chart.selected) return;
    showMonth(chart, next, true);
    chart.onSelect?.(chart.series[next]);
  };
  chart.previous.onclick = () => choose(chart.selected - 1);
  chart.next.onclick = () => choose(chart.selected + 1);
  chart.plot.onclick = (event) => {
    if (!chart.slot) return;
    const x = event.clientX - chart.plot.getBoundingClientRect().left;
    choose(Math.floor((x - chart.left) / chart.slot));
  };
  chart.plot.onkeydown = (event) => {
    const keyIndex = {
      ArrowLeft: chart.selected - 1,
      ArrowDown: chart.selected - 1,
      ArrowRight: chart.selected + 1,
      ArrowUp: chart.selected + 1,
      Home: 0,
      End: chart.series.length - 1,
    };
    if (!Object.hasOwn(keyIndex, event.key)) return;
    event.preventDefault();
    choose(keyIndex[event.key]);
  };
  const observer = new ResizeObserver(() => {
    const { width, height } = chart.plot.getBoundingClientRect();
    if (width !== chart.width || height !== chart.height) draw(chart);
  });
  observer.observe(chart.plot);
  charts.set(root, chart);
  return chart;
}

export function renderForecastChart(
  root,
  projection,
  hasRecords,
  { selectedMonth, onSelect } = {},
) {
  root.hidden =
    !hasRecords || !projection.trajectory.length || !(projection.target > 0);
  if (root.hidden) return;
  const chart = charts.get(root) ?? setup(root);
  const month = selectedMonth ?? chart.series?.[chart.selected]?.month;
  const sameTarget = chart.target === projection.target;
  const changed = projection.trajectory.filter((row, index) => {
    const prior = chart.series?.[index];
    return (
      !sameTarget ||
      prior?.month !== row.month ||
      parts.some(([kind]) => prior[kind] !== row[kind])
    );
  });
  const reusePlot =
    !changed.length && projection.trajectory.length === chart.series?.length;
  chart.changedMonths = new Set(changed.map((row) => row.month));
  chart.target = projection.target;
  chart.series = projection.trajectory;
  chart.onSelect = onSelect;
  chart.plot.setAttribute("aria-valuemax", chart.series.length);
  const i = chart.series.findIndex((row) => row.month === month);
  showMonth(chart, Math.max(0, i), reusePlot);
}
