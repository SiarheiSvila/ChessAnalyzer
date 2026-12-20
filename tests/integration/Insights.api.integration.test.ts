import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';

import request from 'supertest';

import { createApp } from '../../src/app/createApp';
import { AnalysisJobManager } from '../../src/jobs/AnalysisJobManager';
import { LocalAnalysisResultStore } from '../../src/storage/LocalAnalysisResultStore';

describe('Insights API', () => {
  it('returns an empty report with a need-more-games hint when nothing is stored', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'chessnpm-insights-'));
    try {
      const store = new LocalAnalysisResultStore(dir);
      const app = createApp(new AnalysisJobManager(async () => { throw new Error('unused'); }), store);

      const response = await request(app).get('/api/insights?player=someone');
      assert.equal(response.status, 200);
      assert.equal(response.body.gamesConsidered, 0);
      assert.deepEqual(response.body.needMoreGames, { have: 0, need: 3 });
      assert.deepEqual(response.body.insights, []);
      assert.equal(response.body.player.source, 'query');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
