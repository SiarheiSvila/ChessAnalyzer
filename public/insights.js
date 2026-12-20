(function () {
  const H = window.InsightsHelpers;
  const $ = (id) => document.getElementById(id);

  const state = { report: null, metric: 'errors' };

  /** Builds DOM without ever interpreting data as HTML. */
  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([key, value]) => {
      if (value === null || value === undefined || value === false) return;
      if (key === 'class') node.className = value;
      else node.setAttribute(key, value === true ? '' : String(value));
    });
    children.flat().forEach((child) => {
      if (child === null || child === undefined || child === false) return;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    });
    return node;
  }

  function badge(status) {
    const meta = H.statusMeta(status);
    return h('span', { class: `ins-badge tone-${meta.tone}` }, h('span', { 'aria-hidden': 'true' }, meta.icon), meta.label);
  }

  function delta(recent, before, lowerIsBetter) {
    const change = H.describeChange(recent, before, lowerIsBetter);
    return change.text ? h('span', { class: `ins-delta tone-${change.tone}` }, change.text) : null;
  }

  function showMessage(text) {
    const box = $('message');
    box.textContent = text;
    box.hidden = text === '';
  }

  function playerLine(report) {
    const names = report.player.names.join(', ') || 'unknown';
    const how = {
      configured: 'from your settings',
      query: 'from the address',
      inferred: 'guessed as the most frequent name in your games; set PLAYER_NAMES to be exact',
    }[report.player.source];
    return `Insights for ${names} (${how}).`;
  }

  function overview(report) {
    const w = report.window;
    const columns = [{ title: 'Overall', summary: report.summary }];
    if (w.progressAvailable) {
      columns.push({ title: 'Before', summary: report.baselineSummary });
      columns.push({ title: `Last ${w.recentGames}`, summary: report.recentSummary });
    }

    const rows = [
      { label: 'Games', value: (s) => String(s.games) },
      { label: 'Record', value: (s) => `${s.wins}W ${s.losses}L ${s.draws}D` },
      { label: 'Accuracy', value: (s) => `${s.meanAccuracy}%`, num: 'meanAccuracy', lowerIsBetter: false },
      { label: 'Errors per 100 moves', value: (s) => String(s.errorsPer100Moves), num: 'errorsPer100Moves', lowerIsBetter: true },
      { label: 'Blunders per 100 moves', value: (s) => String(s.blundersPer100Moves), num: 'blundersPer100Moves', lowerIsBetter: true },
    ];

    const table = h('table', { class: 'ins-table' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, ''), columns.map((c) => h('th', { scope: 'col' }, c.title)))),
      h('tbody', null, rows.map((row) => h('tr', null,
        h('th', { scope: 'row' }, row.label),
        columns.map((column, index) => h('td', null,
          row.value(column.summary),
          index === 2 && row.num ? delta(report.recentSummary[row.num], report.baselineSummary[row.num], row.lowerIsBetter) : null,
        )),
      ))),
    );
    const note = w.progressAvailable
      ? 'The change next to a last-games value compares it with the games before them.'
      : `Comparing recent games with earlier ones needs at least ${w.recentGames || 'the window size'} + 3 analyzed games.`;
    $('overview').replaceChildren(h('div', { class: 'ins-table-scroll' }, table), h('p', { class: 'ins-hint', style: 'margin-top:8px' }, note));
  }

  function timeline(report) {
    const w = report.window;
    const metric = H.TIMELINE_METRICS[state.metric];
    const lowerIsBetter = metric.lowerIsBetter;
    $('timelineNote').textContent = `${metric.label} for each game, oldest to newest. ${lowerIsBetter ? 'Lower is better.' : 'Higher is better.'} Click a dot to open the game.`;

    const key = [
      h('span', null, h('i', { class: 'dot', style: 'background:var(--muted-mark)' }), 'Game'),
      w.progressAvailable ? h('span', null, h('i', { class: 'dot', style: 'background:var(--accent)' }), `Last ${w.recentGames} games`) : null,
      h('span', null, h('i', { class: 'line', style: 'background:var(--accent)' }), '5-game average'),
      w.progressAvailable ? h('span', null, h('i', { class: 'line', style: 'background:var(--text-2)' }), 'Average of each group') : null,
    ];
    $('timelineKey').replaceChildren(...key.filter(Boolean));
    drawChart();

    const rows = [...report.timeline].reverse();
    const table = h('table', { class: 'ins-table' },
      h('thead', null, h('tr', null,
        ['Date', 'Result', 'Errors per 100', 'Blunders per 100', 'Accuracy', 'Window'].map((title) => h('th', { scope: 'col' }, title)))),
      h('tbody', null, rows.map((p) => h('tr', null,
        h('td', null, h('a', { href: `/analysis/${p.jobId}` }, H.dateLabel(p.date))),
        h('td', null, H.outcomeLabel(p.outcome)),
        h('td', null, String(p.errorsPer100Moves)),
        h('td', null, String(p.blundersPer100Moves)),
        h('td', null, `${p.accuracy}%`),
        h('td', null, p.recent ? 'Recent' : ''),
      ))),
    );
    $('timelineTable').replaceChildren(h('div', { class: 'ins-table-scroll' }, table));
  }

  function drawChart() {
    if (!state.report) return;
    window.InsightsChart.render($('timelineChart'), state.report.timeline, {
      metric: state.metric,
      onOpen: (jobId) => window.location.assign(`/analysis/${jobId}`),
    });
  }

  function metricBlock(insight) {
    const p = insight.progress;
    const unit = insight.metric.unit;
    const cell = (label, value) => h('div', null, h('dt', null, label), h('dd', null, H.formatValue(value, unit)));
    const lowerIsBetter = p ? p.direction === 'lower_is_better' : true;
    return [
      h('dl', { class: 'ins-metrics' },
        cell('Overall', p ? p.overall.value : insight.metric.value),
        p ? cell('Before', p.baseline.value) : null,
        p ? h('div', null, h('dt', null, `Last ${p.recent.games}`), h('dd', null, H.formatValue(p.recent.value, unit), delta(p.recent.value, p.baseline.value, lowerIsBetter))) : null,
      ),
      h('p', { class: 'ins-conf' }, insight.metric.name),
    ];
  }

  function card(insight, compact) {
    const p = insight.progress;
    const sample = insight.sample;
    return h('article', { class: 'ins-card' },
      h('div', { class: 'ins-card-head' }, h('h3', null, insight.title), p ? badge(p.status) : null),
      compact ? null : h('p', { class: 'ins-summary' }, insight.summary),
      metricBlock(insight),
      p ? h('p', { class: 'ins-note' }, p.note) : null,
      compact ? null : h('p', { class: 'ins-conf' }, `${H.CONFIDENCE_LABEL[insight.confidence]} · ${sample.occurrences} occurrences in ${sample.games} games`),
      compact || insight.examples.length === 0 ? null : h('details', { class: 'ins-examples' },
        h('summary', null, `Examples (${insight.examples.length})`),
        h('ul', null, insight.examples.map((example) => h('li', null,
          h('a', { href: H.exampleHref(example) }, H.moveLabel(example)),
          ` — ${H.exampleDetail(example)}`,
        ))),
      ),
      compact || !insight.advice ? null : h('p', { class: 'ins-advice' }, `What to try: ${insight.advice}`),
    );
  }

  function overall(report) {
    const skipped = report.gamesSkipped.length;
    const skipText = skipped > 0
      ? ` ${skipped} game${skipped === 1 ? ' was' : 's were'} left out (not your game, or analyzed below depth 10).`
      : '';
    $('overallHint').textContent = `Weaknesses that show up across all ${report.gamesConsidered} games, biggest impact first.${skipText}`;

    const list = $('overallList');
    if (report.insights.length === 0) {
      list.replaceChildren(h('p', { class: 'ins-hint' }, report.needMoreGames
        ? 'Analyze a few more games to unlock insights.'
        : 'No clear weakness stands out across your games right now.'));
      return;
    }

    list.replaceChildren(...report.insights.map((insight) => card(insight, false)));
  }

  function recent(report) {
    const w = report.window;
    $('recentTitle').textContent = w.progressAvailable ? `Last ${w.recentGames} games` : 'Last games';

    if (!w.progressAvailable) {
      $('recentHint').textContent = 'There are not enough games yet to compare your latest ones with earlier games.';
      $('recentTable').replaceChildren();
      $('emergingList').replaceChildren();
      return;
    }

    const s = report.recentSummary;
    $('recentHint').textContent = `Since ${H.dateLabel(w.recentFrom)}: ${s.wins}W ${s.losses}L ${s.draws}D, ${s.meanAccuracy}% accuracy. Five games is a small sample, so read these as hints; try a larger window to be sure.`;

    const rows = H.patternRows(report);
    if (rows.length === 0) {
      $('recentTable').replaceChildren(h('p', { class: 'ins-hint' }, 'No weaknesses to track yet.'));
    } else {
      const table = h('table', { class: 'ins-table' },
        h('thead', null, h('tr', null,
          ['Weakness', 'Overall', 'Before', `Last ${w.recentGames}`, 'Status'].map((title) => h('th', { scope: 'col' }, title)))),
        h('tbody', null, rows.map((row) => h('tr', null,
          h('td', null, row.title),
          h('td', null, H.formatValue(row.overall, row.unit)),
          h('td', null, H.formatValue(row.before, row.unit)),
          h('td', null, H.formatValue(row.recent, row.unit), delta(row.recent, row.before, row.lowerIsBetter)),
          h('td', null, badge(row.status)),
        ))),
      );
      $('recentTable').replaceChildren(h('div', { class: 'ins-table-scroll' }, table));
    }

    const emerging = $('emergingList');
    emerging.replaceChildren(...(report.emerging.length > 0
      ? [h('h3', { style: 'margin:14px 0 0;font-size:1rem' }, `New in your last ${w.recentGames} games`), ...report.emerging.map((insight) => card(insight, false))]
      : []));
  }

  function recovered(report) {
    const w = report.window;
    const list = $('recoveredList');
    $('recoveredHint').textContent = w.progressAvailable
      ? `Weaknesses seen across all games that your last ${w.recentGames} games no longer show. They stay here so you can see the fix hold; if one comes back it moves to Overall insights.`
      : 'Once there are enough games, weaknesses that your recent games no longer show will be listed here.';
    list.replaceChildren(...(report.recovered.length > 0
      ? report.recovered.map((insight) => card(insight, true))
      : [h('p', { class: 'ins-hint' }, w.progressAvailable ? 'Nothing has recovered yet.' : '')]));
  }

  function breakdowns(report) {
    const groups = [
      ['By opponent strength', report.breakdowns.opponentStrength],
      ['Bots and people', report.breakdowns.opponentType],
      ['By colour', report.breakdowns.color],
    ];

    $('breakdowns').replaceChildren(...groups.map(([title, rows]) => h('div', null,
      h('h3', null, title),
      h('div', { class: 'ins-table-scroll' }, h('table', { class: 'ins-table' },
        h('thead', null, h('tr', null, ['', 'Games', 'Win rate', 'Accuracy', 'Errors per 100'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, rows.map((row) => h('tr', null,
          h('td', null, row.label),
          h('td', null, `${row.games} (${row.wins}W ${row.losses}L ${row.draws}D)`),
          h('td', null, `${row.winRate}%`),
          h('td', null, `${row.accuracy}%`),
          h('td', null, String(row.errorsPer100Moves)),
        ))),
      )),
    )));
  }

  function gamesTable(report) {
    const phaseText = (decisive) => (decisive ? `${decisive.phase || 'game'}, ${H.moveLabel(decisive)}` : '');
    const table = h('table', { class: 'ins-table ins-games-table' },
      h('thead', null, h('tr', null,
        ['Date', 'Opponent', 'Colour', 'Result', 'Accuracy', 'Errors per 100', 'Worst move', 'Decided at', 'Tactics found / missed']
          .map((title) => h('th', { scope: 'col' }, title)))),
      h('tbody', null, report.games.map((game) => h('tr', { class: game.recent ? 'is-recent' : '' },
        h('td', null, h('a', { href: `/analysis/${game.jobId}` }, H.dateLabel(game.date))),
        h('td', null, game.opponent, game.opponentElo ? h('span', { class: 'ins-sub-line' }, `${game.opponentElo}${game.opponentType === 'bot' ? ' · bot' : ''}`) : null),
        h('td', null, game.color === 'white' ? 'White' : 'Black'),
        h('td', null, H.outcomeLabel(game.outcome)),
        h('td', null, `${game.accuracy}%`),
        h('td', null, String(game.errorsPer100Moves)),
        h('td', null, game.worst
          ? [h('a', { href: H.exampleHref({ jobId: game.jobId, ply: game.worst.ply }) }, H.moveLabel(game.worst)), h('span', { class: 'ins-sub-line' }, `lost ${game.worst.cpl} cp${game.worst.bestSan ? `, best ${game.worst.bestSan}` : ''}`)]
          : '–'),
        h('td', null, game.decisive ? h('a', { href: H.exampleHref({ jobId: game.jobId, ply: game.decisive.ply }) }, phaseText(game.decisive)) : ''),
        h('td', null, `${game.tacticsFound} / ${game.tacticsMissed}`),
      ))),
    );
    $('gamesTable').replaceChildren(h('div', { class: 'ins-table-scroll ins-games-scroll' }, table));
  }

  function render(report) {
    state.report = report;
    $('playerLine').textContent = playerLine(report);
    if (report.needMoreGames) {
      showMessage(`Only ${report.needMoreGames.have} of your games ${report.needMoreGames.have === 1 ? 'is' : 'are'} analyzed. Insights need at least ${report.needMoreGames.need}.`);
    } else {
      showMessage('');
    }

    overview(report);
    timeline(report);
    overall(report);
    recent(report);
    recovered(report);
    breakdowns(report);
    gamesTable(report);
    $('content').hidden = false;
  }

  function currentParams() {
    const params = new URLSearchParams(window.location.search);
    return { recent: Number.parseInt(params.get('recent') || '5', 10) || 5, player: params.get('player') };
  }

  async function load() {
    const { recent: recentGames, player } = currentParams();
    const query = new URLSearchParams({ recent: String(recentGames) });
    if (player) query.set('player', player);

    const content = $('content');
    content.classList.add('is-refreshing');
    $('updating').hidden = false;
    try {
      const response = await fetch(`/api/insights?${query.toString()}`);
      if (!response.ok) {
        throw new Error(`The server answered ${response.status}.`);
      }
      render(await response.json());
    } catch (error) {
      showMessage(`Could not load insights. ${error instanceof Error ? error.message : ''}`);
      if (!state.report) content.hidden = true;
    } finally {
      content.classList.remove('is-refreshing');
      $('updating').hidden = true;
    }
  }

  function init() {
    const select = $('recentSelect');
    const { recent: recentGames } = currentParams();
    if ([...select.options].some((option) => option.value === String(recentGames))) {
      select.value = String(recentGames);
    }

    select.addEventListener('change', () => {
      const params = new URLSearchParams(window.location.search);
      params.set('recent', select.value);
      window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
      load();
    });

    const requestedMetric = new URLSearchParams(window.location.search).get('metric');
    if (requestedMetric && H.TIMELINE_METRICS[requestedMetric]) {
      state.metric = requestedMetric;
      const radio = document.querySelector(`input[name="metric"][value="${requestedMetric}"]`);
      if (radio) radio.checked = true;
    }

    document.querySelectorAll('input[name="metric"]').forEach((input) => {
      input.addEventListener('change', () => {
        state.metric = input.value;
        const params = new URLSearchParams(window.location.search);
        params.set('metric', input.value);
        window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
        if (state.report) timeline(state.report);
      });
    });

    let frame = 0;
    new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(drawChart);
    }).observe($('timelineChart'));

    load();
  }

  init();
})();
