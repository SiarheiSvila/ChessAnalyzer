(function () {

  function normalizeColor(color) {
    return color === 'w' || color === 'b' ? color : null;
  }

  function normalizeScoreForPerspective(score, perspectiveColor, moverColor) {
    if (!score) {
      return score;
    }

    const perspective = normalizeColor(perspectiveColor);
    const mover = normalizeColor(moverColor);
    if (!perspective || !mover || perspective === mover) {
      return score;
    }

    return {
      kind: score.kind,
      value: -score.value,
    };
  }

  // "Mate 0" is a checkmate just delivered. Flipping it to the other side's view gives -0, which `value < 0` cannot see,
  // so the sign of a mate score has to be read with this instead.
  function isLosingMate(value) {
    return value < 0 || Object.is(value, -0);
  }

  function decodeLegacyMate(score) {
    if (score.kind !== 'cp' || Math.abs(score.value) < 90000) {
      return score;
    }
    const sign = score.value > 0 ? 1 : -1;
    const moves = Math.round((100000 - Math.abs(score.value)) / 1000);
    return { kind: 'mate', value: sign * moves };
  }

  function formatEval(score) {
    if (!score) {
      return '0.00';
    }

    const s = decodeLegacyMate(score);

    if (s.kind === 'mate') {
      return isLosingMate(s.value) ? `M-${Math.abs(s.value)}` : `M${s.value}`;
    }

    const value = s.value / 100;
    const sign = value > 0 ? '+' : '';
    return `${sign}${value.toFixed(2)}`;
  }

  function evalToNumber(score) {
    if (!score) {
      return 0;
    }

    const s = decodeLegacyMate(score);

    if (s.kind === 'mate') {
      return isLosingMate(s.value)
        ? -10000 + Math.min(Math.abs(s.value), 99) * 100
        : 10000 - Math.min(s.value, 99) * 100;
    }

    return s.value;
  }

  function evalToNumberForPerspective(score, perspectiveColor, moverColor) {
    return evalToNumber(normalizeScoreForPerspective(score, perspectiveColor, moverColor));
  }

  function whiteSharePercent(score, moverColor, maxAbs = 1000) {
    const rawEval = evalToNumberForPerspective(score, 'w', moverColor);
    const bounded = Math.max(-maxAbs, Math.min(maxAbs, rawEval));
    return ((maxAbs + bounded) / (2 * maxAbs)) * 100;
  }

  function boardFromFen(fen) {
    const [piecePlacement] = fen.split(' ');
    const rows = piecePlacement.split('/');
    const squares = [];

    for (const row of rows) {
      for (const token of row) {
        if (/\d/.test(token)) {
          const emptyCount = Number.parseInt(token, 10);
          for (let index = 0; index < emptyCount; index += 1) {
            squares.push('');
          }
        } else {
          squares.push(token);
        }
      }
    }

    return squares;
  }

  function buildMoveRows(moves, perspectiveColor) {
    const rows = [];
    for (let i = 0; i < moves.length; i += 2) {
      const whiteMove = moves[i];
      const blackMove = moves[i + 1];
      const moveNumber = Math.floor(i / 2) + 1;
      
      const whiteEval = formatEval(normalizeScoreForPerspective(whiteMove.evalAfter, perspectiveColor, whiteMove.color));
      const whiteData = {
        index: i,
        moveNumber,
        color: whiteMove.color,
        san: whiteMove.san,
        label: whiteMove.label,
        cpl: whiteMove.cpl,
        evalText: whiteEval,
        rowText: `${whiteMove.san} | ${whiteEval} | ${whiteMove.label}`,
      };
      
      let blackData = null;
      if (blackMove) {
        const blackEval = formatEval(normalizeScoreForPerspective(blackMove.evalAfter, perspectiveColor, blackMove.color));
        blackData = {
          index: i + 1,
          moveNumber,
          color: blackMove.color,
          san: blackMove.san,
          label: blackMove.label,
          cpl: blackMove.cpl,
          evalText: blackEval,
          rowText: `${blackMove.san} | ${blackEval} | ${blackMove.label}`,
        };
      }
      
      rows.push({
        moveNumber,
        white: whiteData,
        black: blackData,
      });
    }
    return rows;
  }

  function stepView(move, index, total, perspectiveColor) {
    return {
      stepText: `Step: ${index + 1}/${total}`,
      evalDisplay: `Eval: ${formatEval(normalizeScoreForPerspective(move.evalAfter, perspectiveColor, move.color))}`,
      details: {
        san: move.san,
        label: move.label,
        cpl: move.cpl,
        bestMove: move.bestMove,
        evalBefore: formatEval(normalizeScoreForPerspective(move.evalBefore, perspectiveColor, move.color)),
        evalAfter: formatEval(normalizeScoreForPerspective(move.evalAfter, perspectiveColor, move.color)),
      },
    };
  }

  const TARGET_NAMES = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn', k: 'king' };

  /** One line for the coaching panel, for example "Missed: mate in 1. Best was Rd7#." Empty when nothing was missed. */
  function describeMissedTactic(missed) {
    if (!missed || typeof missed.kind !== 'string') {
      return '';
    }

    const target = TARGET_NAMES[missed.target] || 'piece';
    const what = {
      mate: `mate in ${missed.mateIn || 1}`,
      free_piece: `a free ${target}`,
      fork: `a fork${missed.target === 'k' ? ' with check' : ''}, winning ${missed.gain} pawns of material`,
      material: `a forced win of ${missed.gain} pawns of material`,
    }[missed.kind];

    if (!what) {
      return '';
    }

    return `Missed: ${what}.${missed.bestSan ? ` Best was ${missed.bestSan}.` : ''}`;
  }

  const api = {
    describeMissedTactic,
    formatEval,
    evalToNumber,
    evalToNumberForPerspective,
    whiteSharePercent,
    normalizeScoreForPerspective,
    boardFromFen,
    buildMoveRows,
    stepView,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window !== 'undefined') {
    window.UiHelpers = api;
  }
})();