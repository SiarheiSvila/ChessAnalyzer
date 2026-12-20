import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { configuredPlayerNames, inferMostFrequentPlayer, resolvePlayerSide } from '../../src/analysis/PlayerIdentity';

const game = (white: string, black: string) => ({ white, black, headers: { White: white, Black: black } });

describe('PlayerIdentity', () => {
  it('resolves white and black, case-insensitively and ignoring whitespace', () => {
    assert.deepEqual(resolvePlayerSide(game('Sergei1506', 'Bot'), ['sergei1506']), { side: 'white', reason: 'white_match', matchedName: 'Sergei1506' });
    assert.equal(resolvePlayerSide(game('Bot', ' sergei1506 '), ['sergei1506']).side, 'black');
  });

  it('supports several aliases', () => {
    const aliases = ['sergei1506', 'sergei_lichess'];
    assert.equal(resolvePlayerSide(game('Bot', 'sergei_lichess'), aliases).side, 'black');
    assert.equal(resolvePlayerSide(game('sergei1506', 'Bot'), aliases).side, 'white');
  });

  it('never guesses: both sides, neither side, or no config are unknown', () => {
    assert.deepEqual(resolvePlayerSide(game('sergei1506', 'sergei_lichess'), ['sergei1506', 'sergei_lichess']), { side: 'unknown', reason: 'both_match' });
    assert.deepEqual(resolvePlayerSide(game('a', 'b'), ['sergei1506']), { side: 'unknown', reason: 'no_match' });
    assert.deepEqual(resolvePlayerSide(game('sergei1506', 'b'), []), { side: 'unknown', reason: 'no_config' });
  });

  it('prefers headers over game fields and tolerates missing names', () => {
    assert.equal(resolvePlayerSide({ white: 'x', black: 'y', headers: { White: 'sergei1506', Black: 'y' } }, ['sergei1506']).side, 'white');
    assert.equal(resolvePlayerSide({}, ['sergei1506']).reason, 'no_match');
  });

  it('builds aliases from PLAYER_NAMES and ADMIN_PLAYER_NAME, with the override replacing both', () => {
    const env = { PLAYER_NAMES: 'Sergei1506, other ,', ADMIN_PLAYER_NAME: 'sergei1506' } as NodeJS.ProcessEnv;
    assert.deepEqual(configuredPlayerNames(undefined, env), ['sergei1506', 'other']);
    assert.deepEqual(configuredPlayerNames('Someone', env), ['someone']);
    assert.deepEqual(configuredPlayerNames('  ', env), ['sergei1506', 'other']);
    assert.deepEqual(configuredPlayerNames(undefined, {} as NodeJS.ProcessEnv), []);
  });

  it('infers the most frequent name for display only', () => {
    assert.deepEqual(inferMostFrequentPlayer([game('Me', 'A'), game('B', 'ME'), game('C', 'me')]), ['me']);
    assert.deepEqual(inferMostFrequentPlayer([]), []);
  });
});
