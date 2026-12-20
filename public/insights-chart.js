(function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const HEIGHT = 300;
  const MARGIN = { top: 22, right: 92, bottom: 32, left: 44 };
  const DOT_RADIUS = 4;
  const HIT_RADIUS = 14;
  const AVERAGE_WINDOW = 5;
  const MAX_X_TICKS = 6;

  function svgEl(name, attrs) {
    const node = document.createElementNS(SVG_NS, name);
    Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  }

  function text(attrs, content) {
    const node = svgEl('text', attrs);
    node.textContent = content;
    return node;
  }

  function shortDate(isoDate, includeYear) {
    const parsed = new Date(`${isoDate}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) {
      return isoDate;
    }

    return includeYear
      ? `${parsed.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })} '${parsed.toLocaleDateString(undefined, { year: '2-digit', timeZone: 'UTC' })}`
      : parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  /**
   * Per-game timeline for one measure. Older games are muted dots, the recent window is emphasised, a trailing average
   * shows the trend, and two labelled mean lines compare "before" with "last N games".
   */
  function render(container, timeline, options) {
    const helpers = window.InsightsHelpers;
    const metric = helpers.TIMELINE_METRICS[options.metric] || helpers.TIMELINE_METRICS.errors;
    container.replaceChildren();

    if (timeline.length === 0) {
      return;
    }

    const width = Math.max(320, container.clientWidth || 720);
    const plotWidth = width - MARGIN.left - MARGIN.right;
    const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
    const values = timeline.map((point) => point[metric.key]);
    const average = helpers.movingAverage(values, AVERAGE_WINDOW);
    const recentStart = timeline.findIndex((point) => point.recent);
    const hasWindow = recentStart > 0;
    const baselineValues = hasWindow ? values.slice(0, recentStart) : [];
    const recentValues = hasWindow ? values.slice(recentStart) : [];

    const dataMin = Math.min(...values);
    const dataMax = Math.max(...values);
    const scale = metric.lowerIsBetter
      ? helpers.niceScale(0, dataMax, 4)
      : helpers.niceScale(Math.min(dataMin, ...average) - 2, Math.min(100, dataMax + 2), 4);
    const x = (index) => MARGIN.left + (timeline.length === 1 ? plotWidth / 2 : (index / (timeline.length - 1)) * plotWidth);
    const y = (value) => MARGIN.top + plotHeight - ((value - scale.lo) / (scale.hi - scale.lo)) * plotHeight;
    const step = timeline.length > 1 ? plotWidth / (timeline.length - 1) : plotWidth;

    const svg = svgEl('svg', { class: 'ic-svg', width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, role: 'img' });
    const recentNote = hasWindow ? `, the last ${recentValues.length} highlighted` : '';
    svg.setAttribute('aria-label', `${metric.label} for each of ${timeline.length} games, oldest to newest${recentNote}. A table with the same data follows.`);

    for (let value = scale.lo; value <= scale.hi + scale.step / 2; value += scale.step) {
      svg.appendChild(svgEl('line', { class: 'ic-grid', x1: MARGIN.left, x2: width - MARGIN.right, y1: y(value), y2: y(value) }));
      svg.appendChild(text({ class: 'ic-tick', x: MARGIN.left - 8, y: y(value) + 4, 'text-anchor': 'end' }, `${Math.round(value * 10) / 10}`));
    }

    if (hasWindow) {
      const bandX = Math.max(MARGIN.left, x(recentStart) - step / 2);
      svg.appendChild(svgEl('rect', { class: 'ic-band', x: bandX, y: MARGIN.top, width: width - MARGIN.right - bandX, height: plotHeight }));
    }

    const range = (new Date(timeline[timeline.length - 1].date) - new Date(timeline[0].date)) / 86400000;
    const tickCount = Math.min(MAX_X_TICKS, timeline.length);
    const seen = new Set();
    for (let tick = 0; tick < tickCount; tick += 1) {
      const index = tickCount === 1 ? 0 : Math.round((tick / (tickCount - 1)) * (timeline.length - 1));
      if (seen.has(index)) continue;
      seen.add(index);
      svg.appendChild(text({ class: 'ic-tick', x: x(index), y: HEIGHT - 10, 'text-anchor': tick === 0 ? 'start' : tick === tickCount - 1 ? 'end' : 'middle' }, shortDate(timeline[index].date, range > 180)));
    }

    const addMean = (from, to, vals, label, labelSide) => {
      if (vals.length === 0) return;
      const mean = helpers.mean(vals);
      const x1 = from === 0 ? MARGIN.left : x(from) - step / 2;
      const x2 = to === timeline.length - 1 ? width - MARGIN.right : x(to) + step / 2;
      svg.appendChild(svgEl('line', { class: 'ic-mean', x1, x2, y1: y(mean), y2: y(mean) }));
      const anchorEnd = labelSide === 'end';
      svg.appendChild(text(
        { class: 'ic-mean-label', x: anchorEnd ? width - MARGIN.right + 8 : x1 + 6, y: anchorEnd ? y(mean) + 4 : y(mean) - 6, 'text-anchor': 'start' },
        `${label} ${Math.round(mean * 10) / 10}${metric.unit}`,
      ));
    };

    if (hasWindow) {
      addMean(0, recentStart - 1, baselineValues, 'Before', 'start');
      addMean(recentStart, timeline.length - 1, recentValues, `Last ${recentValues.length}`, 'end');
    }

    if (timeline.length > 1) {
      const path = average.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(' ');
      svg.appendChild(svgEl('path', { class: 'ic-average', d: path }));
    }

    const crosshair = svgEl('line', { class: 'ic-crosshair', y1: MARGIN.top, y2: MARGIN.top + plotHeight, visibility: 'hidden' });
    svg.appendChild(crosshair);

    const tooltip = document.createElement('div');
    tooltip.className = 'ic-tooltip';
    tooltip.hidden = true;
    const dots = [];

    const showTooltip = (index) => {
      const point = timeline[index];
      tooltip.replaceChildren();
      const head = document.createElement('div');
      head.className = 'ic-tip-head';
      head.textContent = `${helpers.dateLabel(point.date)} · ${helpers.outcomeLabel(point.outcome)}`;
      const value = document.createElement('div');
      value.className = 'ic-tip-value';
      const key = document.createElement('span');
      key.className = 'ic-tip-key';
      const strong = document.createElement('strong');
      strong.textContent = `${values[index]}${metric.unit}`;
      const label = document.createElement('span');
      label.className = 'ic-tip-label';
      label.textContent = ` ${metric.label.toLowerCase()}`;
      value.append(key, strong, label);
      const trend = document.createElement('div');
      trend.className = 'ic-tip-sub';
      trend.textContent = `${AVERAGE_WINDOW}-game average ${Math.round(average[index] * 10) / 10}${metric.unit}${point.recent ? ' · in the recent window' : ''}`;
      const hint = document.createElement('div');
      hint.className = 'ic-tip-sub';
      hint.textContent = 'Click to open this game';
      tooltip.append(head, value, trend, hint);
      tooltip.hidden = false;

      const cx = x(index);
      const left = cx > width / 2 ? cx - tooltip.offsetWidth - 14 : cx + 14;
      tooltip.style.left = `${Math.max(4, left)}px`;
      tooltip.style.top = `${Math.max(4, y(values[index]) - tooltip.offsetHeight / 2)}px`;
      crosshair.setAttribute('x1', cx);
      crosshair.setAttribute('x2', cx);
      crosshair.setAttribute('visibility', 'visible');
      dots.forEach((dot, dotIndex) => dot.classList.toggle('is-active', dotIndex === index));
    };

    const hideTooltip = () => {
      tooltip.hidden = true;
      crosshair.setAttribute('visibility', 'hidden');
      dots.forEach((dot) => dot.classList.remove('is-active'));
    };

    timeline.forEach((point, index) => {
      const group = svgEl('g', {
        class: `ic-point ${point.recent ? 'is-recent' : ''}`,
        tabindex: 0,
        role: 'link',
        'aria-label': `${helpers.dateLabel(point.date)}, ${helpers.outcomeLabel(point.outcome)}, ${metric.label} ${values[index]}${metric.unit}. Open game.`,
      });
      group.appendChild(svgEl('circle', { class: 'ic-hit', cx: x(index), cy: y(values[index]), r: HIT_RADIUS }));
      const dot = svgEl('circle', { class: 'ic-dot', cx: x(index), cy: y(values[index]), r: DOT_RADIUS });
      group.appendChild(dot);
      dots.push(dot);
      group.addEventListener('focus', () => showTooltip(index));
      group.addEventListener('pointerenter', () => showTooltip(index));
      group.addEventListener('pointerleave', hideTooltip);
      group.addEventListener('blur', hideTooltip);
      group.addEventListener('click', () => options.onOpen(point.jobId));
      group.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          options.onOpen(point.jobId);
        }
      });
      svg.appendChild(group);
    });

    const surface = svgEl('rect', { class: 'ic-surface', x: MARGIN.left, y: MARGIN.top, width: plotWidth, height: plotHeight });
    svg.insertBefore(surface, crosshair);
    const nearest = (event) => {
      const box = svg.getBoundingClientRect();
      const px = event.clientX - box.left;
      return Math.max(0, Math.min(timeline.length - 1, Math.round(((px - MARGIN.left) / plotWidth) * (timeline.length - 1))));
    };
    surface.addEventListener('pointermove', (event) => showTooltip(nearest(event)));
    surface.addEventListener('pointerleave', hideTooltip);
    surface.addEventListener('click', (event) => options.onOpen(timeline[nearest(event)].jobId));

    container.append(svg, tooltip);
  }

  window.InsightsChart = { render };
})();
