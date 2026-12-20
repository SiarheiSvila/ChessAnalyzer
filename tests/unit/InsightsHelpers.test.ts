import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const helpers = require('../../public/insights-helpers.js');

describe('Insights page helpers', () => {
  it('formats values and describes changes by which direction is better', () => {
    assert.equal(helpers.formatValue(3.84, 'per100'), '3.8');
    assert.equal(helpers.formatValue(62, 'percent'), '62%');
    assert.equal(helpers.formatValue(null, 'percent'), '–');

    assert.deepEqual(helpers.describeChange(2.7, 5.4, true), { text: '−2.7', tone: 'good' });
    assert.deepEqual(helpers.describeChange(6, 5, true), { text: '+1', tone: 'serious' });
    assert.deepEqual(helpers.describeChange(85, 80, false), { text: '+5', tone: 'good' });
    assert.deepEqual(helpers.describeChange(80, 85, false), { text: '−5', tone: 'serious' });
    assert.deepEqual(helpers.describeChange(5, 5, true), { text: 'no change', tone: 'muted' });
    assert.deepEqual(helpers.describeChange(null, 5, true), { text: '', tone: 'muted' });
  });

  it('computes a trailing moving average that shrinks at the start', () => {
    assert.deepEqual(helpers.movingAverage([2, 4, 6, 8], 2), [2, 3, 5, 7]);
    assert.deepEqual(helpers.movingAverage([10], 5), [10]);
    assert.equal(helpers.mean([]), null);
    assert.equal(helpers.mean([1, 2, 3]), 2);
  });

  it('rounds the axis outward to clean numbers', () => {
    const scale = helpers.niceScale(0, 37, 4);
    assert.equal(scale.lo, 0);
    assert.ok(scale.hi >= 37);
    assert.ok([5, 10].includes(scale.step));
    assert.ok(helpers.niceScale(5, 5, 4).hi > 5);
  });

  it('builds safe example links and move labels', () => {
    assert.equal(helpers.exampleHref({ jobId: 'abc-123', ply: 27 }), '/analysis/abc-123?ply=27');
    assert.equal(helpers.exampleHref({ jobId: '../../etc', ply: 1 }), '#');
    assert.equal(helpers.moveLabel({ ply: 27, san: 'Qxd5' }), '14. Qxd5');
    assert.equal(helpers.moveLabel({ ply: 28, san: 'Nf6' }), '14... Nf6');
  });

  it('describes an example with the engine move and the tactic note when present', () => {
    const base = { label: 'Blunder', opponent: 'Bot', date: '2026-12-19' };
    const plain = helpers.exampleDetail(base);
    assert.match(plain, /^Blunder against Bot, /);
    assert.doesNotMatch(plain, /best was/);
    const full = helpers.exampleDetail({ ...base, bestSan: 'Rd7#', note: 'Missed mate in 1' });
    assert.match(full, /\(best was Rd7#\) · Missed mate in 1$/);
  });

  it('flattens every weakness into rows with the status and the three window values', () => {
    const insight = (id: string, status: string | null, overall: number, before: number | null, recent: number | null) => ({
      id,
      title: id,
      metric: { name: 'm', value: overall, unit: 'per100' },
      progress: status ? { status, direction: 'lower_is_better', overall: { value: overall }, baseline: { value: before }, recent: { value: recent } } : undefined,
    });
    const rows = helpers.patternRows({
      insights: [insight('a', 'persistent', 3.8, 3.9, 3.3)],
      emerging: [insight('b', 'emerging', 1, 0.2, 2)],
      recovered: [insight('c', 'recovered', 5, 6, 0)],
    });

    assert.deepEqual(rows.map((row: { id: string; group: string; status: string }) => [row.id, row.group, row.status]), [
      ['a', 'active', 'persistent'],
      ['b', 'emerging', 'emerging'],
      ['c', 'recovered', 'recovered'],
    ]);
    assert.equal(rows[2].recent, 0);
  });

  it('falls back safely for unknown statuses and outcomes', () => {
    assert.equal(helpers.statusMeta('recovered').icon, '✓');
    assert.equal(helpers.statusMeta('nonsense').tone, 'muted');
    assert.equal(helpers.outcomeLabel('win'), 'Win');
    assert.equal(helpers.outcomeLabel('unknown'), 'Result unknown');
  });
});
