import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { analysisQuality } from '../../src/analysis/AnalysisQuality';

const withDepth = (depth: number) => ({ settings: { depth, deepDepth: depth + 6, deepReanalyzedPlies: 0, cache: { hits: 0, misses: 0, size: 0 } } });

describe('analysisQuality', () => {
  it('treats depth 10 and above as ok and anything lower as low', () => {
    assert.equal(analysisQuality(withDepth(10)), 'ok');
    assert.equal(analysisQuality(withDepth(16)), 'ok');
    assert.equal(analysisQuality(withDepth(6)), 'low');
    assert.equal(analysisQuality(withDepth(9)), 'low');
  });
});
