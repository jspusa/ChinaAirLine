const numbers = new Intl.NumberFormat("zh-TW");
const charts = new WeakMap();
const svgNamespace = "http://www.w3.org/2000/svg";

function monthLabel(month) {
  const [year, count] = month.split("-");
  return year + " 年 " + Number(count) + " 月";
}

function shape(tag, attributes, content) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  if (content !== undefined) node.textContent = content;
  return node;
}

function scaleTop(peak, target) {
  // A remote target would flatten small changes in earned points.
  const range = target <= peak * 1.3 ? Math.max(target, peak) : peak;
  if (!range) return 1;
  const unit = 10 ** Math.floor(Math.log10(range));
  const increment = unit / 2;
  return Math.ceil(range / increment) * increment;
}

function draw(chart) {
  const { plot, series, target, selected } = chart;
  const { width, height } = plot.getBoundingClientRect();
  if (!width || !height || !series?.length) return;
  const peak = Math.max(...series.map((row) => row.total));
  const topValue = scaleTop(peak, target);
  const left = Math.max(30, numbers.format(topValue).length * 7 + 8);
  const right = width - 7;
  const bottom = height - 26;
  const top = 15;
  const x = (index) =>
    series.length === 1
      ? (left + right) / 2
      : left + ((right - left) * index) / (series.length - 1);
  const y = (total) => bottom - ((bottom - top) * total) / topValue;
  chart.firstX = x(0);
  chart.lastX = x(series.length - 1);

  const scene = document.createDocumentFragment();
  const line = (x1, y1, x2, y2, name) =>
    shape("line", { x1, y1, x2, y2, class: name });
  const label = (x, y, text, anchor, name) =>
    shape("text", { x, y, "text-anchor": anchor, class: name }, text);
  scene.append(
    line(left, bottom, right, bottom, "chart-grid"),
    label(left - 8, bottom + 4, "0", "end", "chart-tick"),
  );
  if (peak) {
    scene.append(
      line(left, top, right, top, "chart-grid"),
      label(left - 8, top + 4, numbers.format(topValue), "end", "chart-tick"),
    );
    if (topValue >= 2 && Number.isInteger(topValue / 2)) {
      scene.append(
        line(left, y(topValue / 2), right, y(topValue / 2), "chart-grid"),
        label(
          left - 8,
          y(topValue / 2) + 4,
          numbers.format(topValue / 2),
          "end",
          "chart-tick",
        ),
      );
    }
    if (target > 0 && target <= topValue) {
      const goalY = y(target);
      scene.append(
        line(left, goalY, right, goalY, "chart-target"),
        label(
          right,
          goalY - 5,
          "目標 " + numbers.format(target),
          "end",
          "chart-target-label",
        ),
      );
    }
  }

  let path = "M " + x(0) + " " + y(series[0].total);
  for (let i = 1; i < series.length; i++)
    path += " H " + x(i) + " V " + y(series[i].total);
  scene.append(
    shape("path", {
      d: path + " V " + bottom + " H " + x(0) + " Z",
      class: "chart-area",
    }),
  );
  scene.append(line(x(selected), top, x(selected), bottom, "chart-guide"));
  scene.append(shape("path", { d: path, class: "chart-line" }));

  for (const [index, row] of series.entries()) {
    if (
      index === 0 ||
      row.total !== series[index - 1].total ||
      index === series.length - 1
    )
      scene.append(
        shape("circle", {
          cx: x(index),
          cy: y(row.total),
          r: 2.7,
          class: "chart-dot",
        }),
      );
  }
  scene.append(
    shape("circle", {
      cx: x(selected),
      cy: y(series[selected].total),
      r: 4.1,
      class: "chart-selected",
    }),
  );

  const last = series.length - 1;
  const intervals = Math.min(
    4,
    last,
    Math.max(1, Math.floor((right - left) / 73)),
  );
  for (let tick = 0; tick <= intervals; tick++) {
    const index = intervals ? Math.round((tick * last) / intervals) : 0;
    const [year, month] = series[index].month.split("-");
    const endLabel = index === 0 || index === last;
    const text = endLabel ? year + "/" + month : Number(month) + "月";
    const anchor =
      last === 0
        ? "middle"
        : index === 0
          ? "start"
          : index === last
            ? "end"
            : "middle";
    scene.append(label(x(index), height - 5, text, anchor, "chart-tick"));
  }
  plot.setAttribute("viewBox", "0 0 " + width + " " + height);
  plot.replaceChildren(scene);
}

function selectMonth(chart, index) {
  chart.selected = index;
  const { month, total } = chart.series[index];
  chart.select.value = month;
  const score = document.createElement("strong");
  score.textContent = numbers.format(total) + " 分";
  const gap = chart.target - total;
  chart.value.replaceChildren(
    score,
    gap > 0 ? " · 差 " + numbers.format(gap) + " 分" : " · 已達標",
  );
  chart.plot.setAttribute("aria-valuenow", index + 1);
  chart.plot.setAttribute(
    "aria-valuetext",
    monthLabel(month) + "，" + chart.value.textContent,
  );
  draw(chart);
}

function setup(root) {
  const chart = {
    plot: root.querySelector("[data-chart-plot]"),
    select: root.querySelector("[data-chart-month]"),
    value: root.querySelector("[data-chart-value]"),
  };
  chart.select.onchange = () => selectMonth(chart, chart.select.selectedIndex);
  chart.plot.onclick = (event) => {
    const { firstX, lastX, plot, series } = chart;
    const x = event.clientX - plot.getBoundingClientRect().left;
    const fraction =
      lastX === firstX
        ? 0
        : Math.max(0, Math.min(1, (x - firstX) / (lastX - firstX)));
    selectMonth(chart, Math.round(fraction * (series.length - 1)));
  };
  chart.plot.onkeydown = (event) => {
    const last = chart.series.length - 1;
    let next;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        next = Math.max(chart.selected - 1, 0);
        break;
      case "ArrowRight":
      case "ArrowUp":
        next = Math.min(chart.selected + 1, last);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    selectMonth(chart, next);
  };
  const observer = new ResizeObserver(() => draw(chart));
  observer.observe(chart.plot);
  charts.set(root, chart);
  return chart;
}

export function renderForecastChart(root, projection, hasRecords) {
  root.hidden = !hasRecords || !projection.trajectory.length;
  if (root.hidden) return;
  const chart = charts.get(root) ?? setup(root);
  const previous = chart.select.value;
  chart.target = projection.target;
  chart.series = projection.trajectory;
  chart.plot.setAttribute("aria-valuemax", chart.series.length);
  chart.select.replaceChildren(
    ...chart.series.map(({ month }) => new Option(monthLabel(month), month)),
  );
  const index = chart.series.findIndex(({ month }) => month === previous);
  selectMonth(chart, index >= 0 ? index : 0);
}
