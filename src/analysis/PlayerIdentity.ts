export type PlayerSide = 'white' | 'black' | 'unknown';

export type PlayerSideReason = 'white_match' | 'black_match' | 'both_match' | 'no_match' | 'no_config';

export interface PlayerSideResolution {
  side: PlayerSide;
  reason: PlayerSideReason;
  matchedName?: string;
}

export interface PlayerGameNames {
  white?: string;
  black?: string;
  headers?: Record<string, string>;
}

function splitNames(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0);
}

/**
 * Names that identify the owner, lowercased and de-duplicated.
 * `override` (for example the `?player=` query) replaces the environment; otherwise `PLAYER_NAMES`
 * (comma-separated aliases) and the legacy single `ADMIN_PLAYER_NAME` are combined.
 */
export function configuredPlayerNames(override?: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const overridden = splitNames(override);
  if (overridden.length > 0) {
    return [...new Set(overridden)];
  }

  return [...new Set([...splitNames(env.PLAYER_NAMES), ...splitNames(env.ADMIN_PLAYER_NAME)])];
}

export function gameNames(game: PlayerGameNames): { white: string; black: string } {
  return {
    white: (game.headers?.White ?? game.white ?? '').trim(),
    black: (game.headers?.Black ?? game.black ?? '').trim(),
  };
}

/**
 * Decide which side the owner played. Never guesses: a game where neither or both sides match is `unknown`,
 * and aggregates about "my" moves must skip it.
 */
export function resolvePlayerSide(game: PlayerGameNames, aliases: string[]): PlayerSideResolution {
  if (aliases.length === 0) {
    return { side: 'unknown', reason: 'no_config' };
  }

  const names = gameNames(game);
  const whiteMatch = aliases.includes(names.white.toLowerCase());
  const blackMatch = aliases.includes(names.black.toLowerCase());

  if (whiteMatch && blackMatch) {
    return { side: 'unknown', reason: 'both_match' };
  }

  if (whiteMatch) {
    return { side: 'white', reason: 'white_match', matchedName: names.white };
  }

  if (blackMatch) {
    return { side: 'black', reason: 'black_match', matchedName: names.black };
  }

  return { side: 'unknown', reason: 'no_match' };
}

/** Display-only fallback when nothing is configured: the name that appears in the most games. Not for aggregates. */
export function inferMostFrequentPlayer(games: PlayerGameNames[]): string[] {
  const counts = new Map<string, number>();
  for (const game of games) {
    const names = gameNames(game);
    for (const name of new Set([names.white.toLowerCase(), names.black.toLowerCase()])) {
      if (name.length > 0) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
  }

  let best = '';
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }

  return best.length > 0 ? [best] : [];
}
