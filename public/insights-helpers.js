(function () {
  const STATUS_META = {
    recovered: { label: 'Recovered', icon: '✓', tone: 'good' },
    improving: { label: 'Improving', icon: '↗', tone: 'good' },
    persistent: { label: 'Still there', icon: '●', tone: 'warning' },
    worsening: { label: 'Getting worse', icon: '↘', tone: 'serious' },
    emerging: { label: 'New', icon: '◆', tone: 'warning' },
    not_enough_data: { label: 'Too early to tell', icon: '…', tone: 'muted' },
  };

  const TIMELINE_METRICS = {
    errors: { key: 'errorsPer100Moves', label: 'Errors per 100 moves', unit: '', lowerIsBetter: true },
    blunders: { key: 'blundersPer100Moves', label: 'Blunders per 100 moves', unit: '', lowerIsBetter: true },
    accuracy: { key: 'accuracy', label: 'Accuracy', unit: '%', lowerIsBetter: false },
  };

  const CONFIDENCE_LABEL = { high: 'High confidence', medium: 'Medium confidence', low: 'Early signal' };

  function statusMeta(status) {
    return STATUS_META[status] || STATUS_META.not_enough_data;
  }

  function formatValue(value, unit) {
    if (value === null || value === undefined || Number.isNaN(value)) {
      return '–';
    }

    const rounded = Math.round(value * 10) / 10;
    return unit === 'percent' ? `${rounded}%` : String(rounded);
  }

  /** A signed difference with a verdict on whether it is good, given which direction is better. */
  function describeChange(recent, before, lowerIsBetter) {
    if (recent === null || recent === undefined || before === null || before === undefined) {
      return { text: '', tone: 'muted' };
    }

    const diff = Math.round((recent - before) * 10) / 10;
    if (diff === 0) {
      return { text: 'no change', tone: 'muted' };
    }

    const better = lowerIsBetter ? diff < 0 : diff > 0;
    return { text: `${diff > 0 ? '+' : '−'}${Math.abs(diff)}`, tone: better ? 'good' : 'serious' };
  }

  /** Trailing moving average; the first points average over the games available so far. */
  function movingAverage(values, window) {
    return values.map((_, index) => {
      const slice = values.slice(Math.max(0, index - window + 1), index + 1);
      return slice.reduce((sum, value) => sum + value, 0) / slice.length;
    });
  }

  function mean(values) {
    return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  /** Round the axis outward to clean numbers; always includes zero for rate metrics. */
  function niceScale(min, max, ticks) {
    const intervals = ticks || 4;
    const span = Math.max(max - min, 1e-9);
    const rough = span / intervals;
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const normalized = rough / magnitude;
    const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    return { lo, hi: hi === lo ? lo + step : hi, step };
  }

  function exampleHref(example) {
    if (!example || !/^[a-zA-Z0-9-]+$/.test(String(example.jobId))) {
      return '#';
    }

    return `/analysis/${example.jobId}?ply=${Number(example.ply) || 1}`;
  }

  function moveLabel(example) {
    const number = Math.ceil(example.ply / 2);
    return `${number}${example.ply % 2 === 1 ? '.' : '...'} ${example.san}`;
  }

  /** The sentence that follows the move in an example, for example "Blunder against Bot, 19 Dec 2026 (best was Nf3) · Missed mate in 1". */
  function exampleDetail(example) {
    const best = example.bestSan ? ` (best was ${example.bestSan})` : '';
    const note = example.note ? ` · ${example.note}` : '';
    return `${example.label} against ${example.opponent}, ${dateLabel(example.date)}${best}${note}`;
  }

  /** Every weakness in one list, so the recent-games section can show them side by side. */
  function patternRows(report) {
    const rows = [];
    const add = (insight, group) => {
      const progress = insight.progress;
      rows.push({
        id: insight.id,
        title: insight.title,
        group,
        status: progress ? progress.status : null,
        unit: insight.metric.unit,
        overall: progress ? progress.overall.value : insight.metric.value,
        before: progress ? progress.baseline.value : null,
        recent: progress ? progress.recent.value : null,
        lowerIsBetter: progress ? progress.direction === 'lower_is_better' : true,
      });
    };

    report.insights.forEach((insight) => add(insight, 'active'));
    report.emerging.forEach((insight) => add(insight, 'emerging'));
    report.recovered.forEach((insight) => add(insight, 'recovered'));
    return rows;
  }

  function dateLabel(isoDate) {
    const parsed = new Date(`${isoDate}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) {
      return isoDate;
    }

    return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }

  function outcomeLabel(outcome) {
    return { win: 'Win', loss: 'Loss', draw: 'Draw' }[outcome] || 'Result unknown';
  }

  const api = {
    STATUS_META,
    TIMELINE_METRICS,
    CONFIDENCE_LABEL,
    statusMeta,
    formatValue,
    describeChange,
    movingAverage,
    mean,
    niceScale,
    exampleHref,
    moveLabel,
    exampleDetail,
    patternRows,
    dateLabel,
    outcomeLabel,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window !== 'undefined') {
    window.InsightsHelpers = api;
  }
})();
