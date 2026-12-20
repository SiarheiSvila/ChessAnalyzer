(function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const HEIGHT = 300;
  const MARGIN = { top: 18, right: 56, bottom: 34, left: 56 };
  const PLOT_PAD = 40;
  const TICK_INTERVALS = 4;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const DODGE_STEP = 10;
  const DODGE_MAX_SPREAD = 60;
  const BAND_WIDTH = 5;
  const BAND_OFFSET = 3.5;
  const LOWEST_FLAG_GAP = 10;

  function svgEl(name, attrs) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attrs || {})) {
      node.setAttribute(key, String(value));
    }
    return node;
  }

  function niceStep(rawStep) {
    const magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const normalized = rawStep / magnitude;
    const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
    return factor * magnitude;
  }

  function niceScale(values, minSpan) {
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (max - min < minSpan) {
      const mid = (max + min) / 2;
      min = mid - minSpan / 2;
      max = mid + minSpan / 2;
    }

    let step = niceStep((max - min) / TICK_INTERVALS);
    let lo = Math.floor(min / step) * step;
    while (lo + step * TICK_INTERVALS < max) {
      step = niceStep(step * 1.01);
      lo = Math.floor(min / step) * step;
    }

    return { lo, hi: lo + step * TICK_INTERVALS, step };
  }

  function formatDay(timestamp) {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  function mean(values) {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function toGames(games) {
    return games
      .map((game) => ({
        jobId: game.jobId,
        time: Date.parse(game.sortDate),
        elo: typeof game.myEstimatedElo === 'number' ? game.myEstimatedElo : null,
        accuracy: typeof game.myAccuracy === 'number' ? game.myAccuracy : null,
        opponentName: game.opponentName,
        outcome: game.outcome,
      }))
      .filter((game) => Number.isFinite(game.time) && (game.elo !== null || game.accuracy !== null))
      .sort((left, right) => left.time - right.time);
  }

  function groupByDay(games) {
    const byDay = new Map();
    for (const game of games) {
      const dayKey = Math.floor(game.time / DAY_MS);
      if (!byDay.has(dayKey)) {
        byDay.set(dayKey, { center: dayKey * DAY_MS + DAY_MS / 2, games: [] });
      }
      byDay.get(dayKey).games.push(game);
    }

    return [...byDay.values()].map((day) => {
      const elos = day.games.filter((g) => g.elo !== null).map((g) => g.elo);
      const accuracies = day.games.filter((g) => g.accuracy !== null).map((g) => g.accuracy);
      return {
        ...day,
        eloStats: elos.length > 0 ? { mean: mean(elos), min: Math.min(...elos), max: Math.max(...elos) } : null,
        accuracyStats: accuracies.length > 0
          ? { mean: mean(accuracies), min: Math.min(...accuracies), max: Math.max(...accuracies) }
          : null,
      };
    });
  }

  function buildGameRow(game, isActive, isLowest) {
    const row = document.createElement('div');
    row.className = `chart-tooltip-row${isActive ? ' is-active' : ''}`;

    if (game.accuracy !== null) {
      const key = document.createElement('span');
      key.className = 'chart-key series-accuracy';
      const value = document.createElement('strong');
      value.textContent = `${game.accuracy.toFixed(1)}%`;
      row.append(key, value);
    }

    if (game.elo !== null) {
      const key = document.createElement('span');
      key.className = 'chart-key series-elo';
      const value = document.createElement('strong');
      value.textContent = String(game.elo);
      row.append(key, value);
    }

    const label = document.createElement('span');
    label.className = 'chart-tooltip-label';
    const outcome = game.outcome && game.outcome !== 'Unknown' ? `${game.outcome} ` : '';
    label.textContent = `${outcome}vs ${game.opponentName ?? 'unknown'}${isLowest ? ' ↓ lowest' : ''}`;
    row.appendChild(label);

    return row;
  }

  function render(container, rawGames) {
    container.replaceChildren();

    const games = toGames(rawGames);
    if (games.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No dated games with accuracy data to chart yet.';
      container.appendChild(empty);
      return;
    }

    const days = groupByDay(games);
    const width = Math.max(480, container.clientWidth);
    const plotWidth = width - MARGIN.left - MARGIN.right;
    const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;

    const eloValues = games.filter((g) => g.elo !== null).map((g) => g.elo);
    const accuracyValues = games.filter((g) => g.accuracy !== null).map((g) => g.accuracy);
    const eloScale = niceScale(eloValues.length > 0 ? eloValues : [0, 100], 40);
    const accuracyScale = niceScale(accuracyValues.length > 0 ? accuracyValues : [0, 100], 10);

    const timeMin = days[0].center;
    const timeMax = days[days.length - 1].center;
    const xOf = (time) => {
      const ratio = timeMax === timeMin ? 0.5 : (time - timeMin) / (timeMax - timeMin);
      return MARGIN.left + PLOT_PAD + ratio * (plotWidth - 2 * PLOT_PAD);
    };
    const yElo = (value) => MARGIN.top + (1 - (value - eloScale.lo) / (eloScale.hi - eloScale.lo)) * plotHeight;
    const yAcc = (value) => MARGIN.top + (1 - (value - accuracyScale.lo) / (accuracyScale.hi - accuracyScale.lo)) * plotHeight;

    for (const day of days) {
      day.x = xOf(day.center);
      const count = day.games.length;
      const step = count > 1 ? Math.min(DODGE_STEP, DODGE_MAX_SPREAD / (count - 1)) : 0;
      day.games.forEach((game, index) => {
        game.day = day;
        game.x = day.x + (index - (count - 1) / 2) * step;
      });
    }

    const svg = svgEl('svg', {
      class: 'chart-svg',
      width,
      height: HEIGHT,
      viewBox: `0 0 ${width} ${HEIGHT}`,
      role: 'img',
      'aria-label': 'Estimated Elo and accuracy by game date: daily average line, individual game dots, daily range bars',
    });

    for (let i = 0; i <= TICK_INTERVALS; i += 1) {
      const y = MARGIN.top + (plotHeight / TICK_INTERVALS) * i;
      svg.appendChild(svgEl('line', { class: 'chart-grid', x1: MARGIN.left, x2: width - MARGIN.right, y1: y, y2: y }));

      const eloLabel = svgEl('text', { class: 'chart-tick', x: MARGIN.left - 8, y: y + 4, 'text-anchor': 'end' });
      eloLabel.textContent = Math.round(eloScale.hi - eloScale.step * i).toLocaleString();
      svg.appendChild(eloLabel);

      const accLabel = svgEl('text', { class: 'chart-tick', x: width - MARGIN.right + 8, y: y + 4, 'text-anchor': 'start' });
      accLabel.textContent = `${Math.round(accuracyScale.hi - accuracyScale.step * i)}%`;
      svg.appendChild(accLabel);
    }

    const xTickCount = timeMax === timeMin ? 1 : Math.min(5, Math.max(2, Math.floor(plotWidth / 130)));
    for (let i = 0; i < xTickCount; i += 1) {
      const time = xTickCount === 1 ? timeMin : timeMin + ((timeMax - timeMin) / (xTickCount - 1)) * i;
      const label = svgEl('text', {
        class: 'chart-tick',
        x: xOf(time),
        y: HEIGHT - 10,
        'text-anchor': xTickCount === 1 || (i > 0 && i < xTickCount - 1) ? 'middle' : i === 0 ? 'start' : 'end',
      });
      label.textContent = formatDay(time);
      svg.appendChild(label);
    }

    const seriesConfigs = [
      { cls: 'series-elo', yOf: yElo, stats: (day) => day.eloStats, value: (game) => game.elo, bandOffset: -BAND_OFFSET },
      { cls: 'series-accuracy', yOf: yAcc, stats: (day) => day.accuracyStats, value: (game) => game.accuracy, bandOffset: BAND_OFFSET },
    ];

    for (const config of seriesConfigs) {
      for (const day of days) {
        const stats = config.stats(day);
        if (stats && day.games.length > 1) {
          const top = config.yOf(stats.max);
          const bottom = config.yOf(stats.min);
          svg.appendChild(svgEl('rect', {
            class: `chart-band ${config.cls}`,
            x: day.x + config.bandOffset - BAND_WIDTH / 2,
            y: top,
            width: BAND_WIDTH,
            height: Math.max(bottom - top, BAND_WIDTH),
            rx: BAND_WIDTH / 2,
          }));
        }
      }
    }

    for (const config of seriesConfigs) {
      const meanPoints = days.filter((day) => config.stats(day)).map((day) => ({ day, y: config.yOf(config.stats(day).mean) }));
      if (meanPoints.length > 1) {
        const path = meanPoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.day.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        svg.appendChild(svgEl('path', { class: `chart-line ${config.cls}`, d: path }));
      }

      for (const point of meanPoints) {
        if (point.day.games.length > 1) {
          svg.appendChild(svgEl('circle', { class: `chart-dot ${config.cls}`, cx: point.day.x, cy: point.y, r: 4 }));
        }
      }
    }

    for (const config of seriesConfigs) {
      for (const game of games) {
        const value = config.value(game);
        if (value === null) {
          continue;
        }

        svg.appendChild(svgEl('circle', {
          class: `chart-dot ${config.cls}${game.day.games.length > 1 ? ' is-faded' : ''}`,
          cx: game.x,
          cy: config.yOf(value),
          r: 4,
        }));
      }
    }

    const crosshair = svgEl('line', { class: 'chart-crosshair', y1: MARGIN.top, y2: MARGIN.top + plotHeight, visibility: 'hidden' });
    const highlight = svgEl('g');
    const overlay = svgEl('rect', {
      class: 'chart-overlay',
      x: MARGIN.left,
      y: MARGIN.top,
      width: plotWidth,
      height: plotHeight,
    });
    svg.append(crosshair, highlight, overlay);

    const tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.hidden = true;

    let hoveredGame = null;

    const hide = () => {
      hoveredGame = null;
      tooltip.hidden = true;
      crosshair.setAttribute('visibility', 'hidden');
      highlight.replaceChildren();
    };

    overlay.addEventListener('pointermove', (event) => {
      const bounds = svg.getBoundingClientRect();
      const pointerX = event.clientX - bounds.left;
      const pointerY = event.clientY - bounds.top;

      let nearest = null;
      let nearestDistance = Infinity;
      for (const game of games) {
        const ys = [];
        if (game.elo !== null) {
          ys.push(yElo(game.elo));
        }
        if (game.accuracy !== null) {
          ys.push(yAcc(game.accuracy));
        }
        for (const y of ys) {
          const distance = Math.hypot(game.x - pointerX, y - pointerY);
          if (distance < nearestDistance) {
            nearest = game;
            nearestDistance = distance;
          }
        }
      }

      if (!nearest) {
        return;
      }

      hoveredGame = nearest;
      const day = nearest.day;

      crosshair.setAttribute('x1', day.x);
      crosshair.setAttribute('x2', day.x);
      crosshair.setAttribute('visibility', 'visible');

      highlight.replaceChildren();
      for (const game of day.games) {
        const radius = game === nearest ? 6 : 5;
        if (game.elo !== null) {
          highlight.appendChild(svgEl('circle', { class: 'chart-dot series-elo', cx: game.x, cy: yElo(game.elo), r: radius }));
        }
        if (game.accuracy !== null) {
          highlight.appendChild(svgEl('circle', { class: 'chart-dot series-accuracy', cx: game.x, cy: yAcc(game.accuracy), r: radius }));
        }
      }

      const accuracies = day.games.filter((g) => g.accuracy !== null).map((g) => g.accuracy);
      const flagLowest = accuracies.length > 1 && Math.max(...accuracies) - Math.min(...accuracies) >= LOWEST_FLAG_GAP;
      const lowestAccuracy = Math.min(...accuracies);

      tooltip.replaceChildren();
      const heading = document.createElement('div');
      heading.className = 'chart-tooltip-date';
      const count = day.games.length;
      heading.textContent = `${formatDay(day.center)} · ${count} ${count === 1 ? 'game' : 'games'}`;
      tooltip.appendChild(heading);
      for (const game of day.games) {
        tooltip.appendChild(buildGameRow(game, count > 1 && game === nearest, flagLowest && game.accuracy === lowestAccuracy));
      }

      tooltip.hidden = false;
      const tooltipWidth = tooltip.offsetWidth;
      const left = day.x + 24 + tooltipWidth > width ? day.x - 24 - tooltipWidth : day.x + 24;
      tooltip.style.left = `${Math.max(0, left)}px`;
      tooltip.style.top = `${MARGIN.top}px`;
    });
    overlay.addEventListener('pointerleave', hide);
    overlay.addEventListener('click', () => {
      if (hoveredGame) {
        window.location.assign(`/analysis/${hoveredGame.jobId}`);
      }
    });

    container.append(svg, tooltip);
  }

  window.renderProgressChart = render;
})();
