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
  if (!chart.cursor) return;
  const { x, y } = chart.positions[chart.selected];
  chart.cursor.style.transform = "translateX(" + x + "px)";
  chart.marker.setAttribute("cy", y);
}

function draw(chart) {
  const { plot, series, target } = chart;
  const { width, height } = plot.getBoundingClientRect();
  if (chart.root.hidden || !width || !height || !series?.length) return;
  chart.width = width;
  chart.height = height;

  const goalLabel = "目標 " + numbers.format(target);
  const left = 42 + numbers.format(target).length * 5.5;
  const right = width - 6;
  const top = 8;
  const bottom = height - 21;
  const last = series.length - 1;
  const max = Math.max(target, ...series.map((row) => row.total));
  const y = (points) => bottom - (points / max) * (bottom - top);
  const step = (right - left) / Math.max(last, 1);
  const positions = series.map((row, i) => ({
    x: last ? left + i * step : (left + right) / 2,
    y: y(row.total),
  }));
  chart.positions = positions;
  chart.step = step;

  const scene = document.createDocumentFragment();
  const text = (x, y, value, anchor, cls) =>
    shape("text", { x, y, "text-anchor": anchor, class: cls }, value);
  const line = (x1, y1, x2, y2, cls) =>
    shape("line", { x1, y1, x2, y2, class: cls });
  const goalY = y(target);
  scene.append(
    line(left, bottom, right, bottom, "chart-grid"),
    line(left, goalY, right, goalY, "chart-target"),
    text(left - 6, goalY + 4, goalLabel, "end", "chart-target-label"),
  );
  if (bottom - goalY > 16)
    scene.append(text(left - 6, bottom + 3, "0", "end", "chart-tick"));

  // Label the ends and only as many intermediate months as the viewport fits.
  const intervals = Math.min(
    last,
    Math.max(1, Math.floor((right - left) / 82)),
  );
  for (let tick = 0; tick <= intervals; tick++) {
    const i = intervals ? Math.round((tick * last) / intervals) : 0;
    const [year, month] = series[i].month.split("-");
    const edge = i === 0 || i === last;
    const anchor = !last
      ? "middle"
      : i === 0
        ? "start"
        : i === last
          ? "end"
          : "middle";
    scene.append(
      text(
        positions[i].x,
        height - 4,
        edge ? year + "/" + month : Number(month) + "月",
        anchor,
        "chart-tick chart-month-tick",
      ),
    );
  }

  chart.cursor = null;
  if (chart.hasRecords) {
    const points = positions.map(({ x, y }) => x + "," + y).join(" ");
    scene.append(shape("polyline", { points, class: "chart-trend" }));
    for (const point of positions) {
      scene.append(
        shape("circle", {
          cx: point.x,
          cy: point.y,
          r: 2.25,
          class: "chart-point",
        }),
      );
    }
    chart.cursor = shape("g", { class: "chart-cursor" });
    chart.marker = shape("circle", { cx: 0, r: 4.5, class: "chart-marker" });
    chart.cursor.append(line(0, top, 0, bottom, "chart-guide"), chart.marker);
    positionCursor(chart);
    scene.append(chart.cursor);
  } else {
    scene.append(
      text(
        (left + right) / 2,
        (top + bottom) / 2 + 4,
        "尚未加入積分",
        "middle",
        "chart-empty",
      ),
    );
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

function showMonth(chart, index, redraw = false) {
  chart.selected = index;
  const row = chart.series[index];
  chart.month.textContent = monthLabel(row.month);
  chart.month.dataset.month = row.month;
  chart.previous.disabled = index === 0;
  chart.next.disabled = index === chart.series.length - 1;
  const gap = chart.target - row.total;
  const distance =
    gap > 0
      ? "差 " + numbers.format(gap) + " 分"
      : gap === 0
        ? "已達標"
        : "超出 " + numbers.format(-gap) + " 分";
  const score = document.createElement("strong");
  score.textContent = numbers.format(row.total) + " 分";
  chart.value.replaceChildren(score, " · " + distance);
  const breakdown = parts.map(
    ([kind, name]) => name + " " + numbers.format(row[kind] ?? 0) + " 分",
  );
  chart.plot.setAttribute("aria-valuenow", index + 1);
  chart.plot.setAttribute(
    "aria-valuetext",
    [chart.month.textContent, chart.value.textContent, ...breakdown].join("，"),
  );
  if (redraw) draw(chart);
  else positionCursor(chart);
}

function setup(root) {
  const chart = {
    root,
    plot: root.querySelector("[data-chart-plot]"),
    previous: root.querySelector("[data-chart-prev]"),
    next: root.querySelector("[data-chart-next]"),
    month: root.querySelector("[data-chart-month]"),
    value: root.querySelector("[data-chart-value]"),
  };
  const choose = (index) => {
    const next = Math.max(0, Math.min(index, chart.series.length - 1));
    if (next === chart.selected) return;
    showMonth(chart, next);
    chart.onSelect?.(chart.series[next]);
  };
  chart.previous.onclick = () => choose(chart.selected - 1);
  chart.next.onclick = () => choose(chart.selected + 1);
  chart.plot.onclick = (event) => {
    if (!chart.positions?.length) return;
    const x = event.clientX - chart.plot.getBoundingClientRect().left;
    choose(Math.round((x - chart.positions[0].x) / chart.step));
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
  root.hidden = !projection.trajectory.length || !(projection.target > 0);
  if (root.hidden) return;
  const chart = charts.get(root) ?? setup(root);
  const month = selectedMonth ?? chart.series?.[chart.selected]?.month;
  const redraw =
    chart.series !== projection.trajectory ||
    chart.target !== projection.target ||
    chart.hasRecords !== hasRecords;
  chart.target = projection.target;
  chart.series = projection.trajectory;
  chart.hasRecords = hasRecords;
  chart.onSelect = onSelect;
  chart.plot.setAttribute("aria-valuemax", chart.series.length);
  const i = chart.series.findIndex((row) => row.month === month);
  showMonth(chart, Math.max(0, i), redraw);
}
