# Learning 02 - Better coaching

**Status:** Plan (not started)
**Workstream:** Learning / "Better coaching"
**Siblings:** `01-data-quality.md` (prerequisite for parts of this plan), `03-insights-feature` (consumer of this plan's output)

## 1. Goal & motivation

Today coaching labels moves ("Weakens the position", "Allows a fork") but rarely tells the player what to do differently. Across the 9 stored analyses (837 plies, owner sergei1506, about 700 Elo), 92 of the owner's 119 inaccuracies, mistakes and blunders (77%) carry the reason `weakens_position`, which says nothing. Missed tactics, opening knowledge and clock use are not covered at all.

Goal: every flagged move gets a concrete, short, trustworthy explanation (what happened, which piece or square, what to do instead), and the stored data carries the structured fields (reason codes, themes, phase, ECO/book, clock) that `03-insights-feature` needs to aggregate habits across games.

Principles:
- Precision over coverage. A wrong explanation teaches the wrong lesson; fall back to a generic label rather than guess.
- Prefer board-state heuristics (chess.js, already a dependency, v1.4.0 with `attackers()`) validated against engine lines we already store (`bestLine`, `threatLine`). Avoid extra Stockfish calls.
- All new data is optional and additive.

## 2. Scope / non-goals

In scope: items W0-W7 below (classifier correctness, `weakens_position` split, missed tactics, opening feedback, clock parsing and time-management coaching, phase detection, frontend display).

Non-goals: cross-game aggregation or dashboards (03); LLM-written explanations; new engine settings or deeper default depth; Elo estimation changes; rewriting the mate-score normalisation in `Scoring.ts` (owned by 01); multi-user support or auto-fetching from chess.com.

## 3. Current state (verified against code and data)

Code:
- `src/analysis/CoachingClassifier.ts` (489 lines). `classifyMove(move, bestLine, playedLine)` computes `scoreGapCp = scoreToCP(evalBestAfter) - scoreToCP(evalAfter)`, `detectTacticalTheme(move)`, `classifyType(gap, mateInMoves, theme)` (stages: mate, theme if gap >= 60, then gap bands 200/100/60/30/10/-10/-30/-60/-100), and `generatePrimaryReason()` with a `Record<CoachingReasonCode, string>` hint table.
- `src/analysis/dto/CoachingExplanation.ts`. `CoachingReasonCode` already declares codes that are never emitted (`hangs_piece`, `loses_piece`, `creates_*`, `checks_opponent`, `forces_favorable_trade`, `natural_move`). `TacticalTheme = {theme, attackedPiece?}`.
- `src/analysis/GameAnalyzer.ts`. `analyzePly()` runs 3 evals per ply (`fenBefore` and `fenAfter` with MultiPV, plus `fenAfter(best move)`), attaches `coaching` plus `threatLine` (engine PV from `fenAfter`). `detectGamePhase(fenBefore, ply)` (line ~251) and `summarizePhaseAccuracy()` (line ~226).
- `src/chess/PgnParser.ts` returns only `{headers, sanMoves, pgn}`; `src/chess/ReplayService.ts` returns `{ply, san, uciMove, fenBefore, fenAfter, color}`. Comments are dropped.
- `src/jobs/AnalysisJobManager.ts:132` hard-codes `analysisVersion: 1` (the spec says it should come from `package.json`). `RawAnalysisResult` (`src/analysis/dto/AnalysisResult.ts`) has `pgn?`, `game.headers`, `settings`, `moves`, `summary.phases`.
- Frontend: `public/app.js` (`readSelectedMoveCoaching`, `updateCoachingPanel`, `getCoachingStepState`, ~lines 58-430), `public/index.html` lines 34-58 (panel markup), `public/ui-helpers.js`. The panel prints `Reason`, `Score Gap`, `Sequence`, and `Tags` (raw snake_case codes joined by commas).
- Existing tests: `tests/unit/CoachingClassifier.test.ts`, `tests/integration/CoachingClassifier.fixture.test.ts` (Stockfish-gated), `GameAnalyzer.threatLine.test.ts`, `Phase5.ui.integration.test.ts`, `UiHelpers.test.ts`.

### Findings verified, with contradictions and additional bugs found

The analysis findings were checked against the code and the stored JSON. Most hold; the checks also turned up bugs that change the plan.

1. **Mate stage is inverted (new, high priority).** `evalBestAfter` is always `{kind:'cp'}` produced by `Scoring.scoreToCp` (mate maps to `100000 - |n|*1000`), but `CoachingClassifier.scoreToCP` maps mate to `50000 + n*1000`. The two scales are mixed in `computeScoreGap`. Result in the stored data: 44 of 56 `loses_to_mate` moves are positions where the mover HAS the mate (`evalAfter` mate value > 0), and 73 of 84 `wins_mate` moves are positions where the mover is being mated. So `wins_mate 84`, `loses_to_mate 56` and the owner's "loses_to_mate 21" are unreliable. The unit tests (`CoachingClassifier.test.ts` "loses_to_mate when mate score is positive...", "wins_mate when mate score is negative...") encode this behaviour and must be rewritten.
2. **`checkFork` does not verify the fork** (`CoachingClassifier.ts` ~148-170). For each attacker piece it counts valuable enemy pieces attacked by ANY piece of that colour (`isAttacked(target.square, attackingColor)`), ignoring defenders and the forking piece itself. Any position where two enemy pieces are attacked counts as a fork. This explains fork at 266 of 837 plies (32%) and the "fork by rook/queen" skew.
3. **`allows_*` is not tied to the engine's punishment.** `detectTacticalTheme` accepts the first opponent reply (any legal reply) that creates a fork/pin/skewer; it never checks that this reply is what the engine plays (`threatLine[0]`). `checkPin` does not check for pieces between the pinner and the king. `checkDiscovery` flags the PLAYER's own move when any enemy piece becomes newly attacked (not necessarily by a discovered line), and it is reported as `allows_discovery` for a bad move. Theme detection also runs on every move, not only bad ones.
4. **`weakens_position` is the generic fallback** for gap >= 60 with no theme and gap <= 100, and is appended as a second code to every themed bad move. That is why it appears 204 times overall and in 92 of the owner's 119 errors.
5. **Phase definition (`GameAnalyzer.detectGamePhase`).** Opening = `ply <= 20` regardless of position. Endgame = non-pawn material of BOTH sides combined <= 14 (Q9/R5/B3/N3). The code comment says "roughly rook + minor piece each", but R+N each is 16 > 14, so a rook-and-minor ending is still "middlegame"; R+R vs R is 15 > 14. `summarizePhaseAccuracy()` returns `0` when a side has no plies in a phase, so "no data" is indistinguishable from 0% accuracy (two of the 7 new-format analyses have `endgame: 0`). Sample sizes per phase in the owner's games are as low as 1 ply (endgame 100%) to 32 plies. The 48.9-90.3 endgame swing is mostly small samples plus the mate-CPL distortion (01), not necessarily a wrong boundary; the boundary still needs the fix above. Two of the 9 stored analyses are older and have no `summary.phases` at all; consumers must tolerate that.
6. **No clock data exists in the stored corpus.** None of the 9 analyses nor `pgns/*.pgn` contain `[%clk`. Some PGNs also lack `TimeControl`. Only chess.com's full export has clocks, so clock features need new fixtures and must degrade gracefully. The "won on time" game is only visible through the `Termination` header.
7. **ECO:** present in 7 of 9 analyses as a header (`ECO`), but no opening name (`ECOUrl`/`Opening` absent in these exports). The owner plays both colours (`pgns/black_lose.pgn`), so any per-player logic needs the player's colour (header match on configured username); coaching itself stays colour-agnostic.
8. The counts in the task brief (reason codes, themes by piece, phase split of owner errors) were not recomputed in full; treat them as the baseline to re-measure after W0 because W0 changes `loses_to_mate`/`wins_mate`/fork/discovery numbers.

## 4. Data shape and backward compatibility

Rule: only ADD optional fields; never change meaning of an existing field without a version bump.

```ts
// CoachingExplanation (all new fields optional)
explanation?: string;            // one sentence, <= 110 chars, templated, see W6
reasonCodes: CoachingReasonCode[]; // existing field; new codes added to the union
missedTactic?: {                 // W2: tactic in the best line that the player did not play
  theme: TacticalThemeType | 'mate' | 'winning_capture';
  bestMove: string;              // UCI
  bestMoveSan?: string;
  attackedPiece?: string;
  gainCp?: number;               // scoreGapCp restated, for sorting
};
cause?: {                        // W1: structured detail behind a weakens_* code
  kind: WeaknessKind;
  piece?: string;                // 'bishop'
  square?: string;               // 'c4'
};
// TacticalTheme gains no new semantics: it keeps meaning "tactic ALLOWED by the played move".

// AnalyzedMove (optional)
timeSpentMs?: number; clockAfterMs?: number;   // W4
inBook?: boolean;                               // W3

// RawAnalysisResult.summary (optional)
opening?: { eco?: string; name?: string; bookPlies: number;
            deviation?: { ply: number; color: 'w'|'b'; san: string; evalDropCp?: number } };   // W3
timeManagement?: { ... };                                                                          // W4
phases: existing shape unchanged, plus phasePlies?: {white:{opening,middlegame,endgame}, black:{...}}; // W5
// RawAnalysisResult.settings
coachingVersion?: number;        // starts at 2 with this workstream; missing = legacy (1)
```

- **Versioning:** `analysisVersion` is bumped by 01 (it also fixes the hard-coded `1` in `AnalysisJobManager.ts:132` to read `package.json`/a constant). This workstream adds `settings.coachingVersion` so the coaching schema can evolve without touching storage versioning. If 01 and this plan ship in the same release, use ONE bump of `analysisVersion` (declared in 01) and set `coachingVersion = 2` here. Readers (frontend, 03) must treat missing fields and `coachingVersion < 2` as "legacy": show old text, skip aggregation of new codes.
- Old analyses stay valid. New codes are additive, so old frontends print unknown tags as raw text (acceptable) and `hints[...] || 'Good move'` must be replaced by a safe default (see W6).
- **Engine-free recompute:** W0-W3 and W5 only need stored data (`fenBefore/After`, evals, `bestLine`, `threatLine`, headers, `pgn`). Add `src/scripts/recoach.ts` (offline, no Stockfish) that re-runs the classifier over stored analyses and writes updated records, so the owner's 9 games get the new coaching without re-analysis. Caveat: MultiPV candidates are not stored, so W2 uses `bestLine` only. W4 needs `result.pgn` (stored since `pgn?` was added; verify per file).

## 5. Work items

### W0 - Classifier correctness (prerequisite for everything else)

Depends on 01 for the shared mate-score normalisation; W0 must not wait on it for the classifier logic itself.

- **Description:** Fix the inverted mate stage; make theme detection precise and engine-confirmed.
- **Approach:**
  1. In `classifyType`, decide mate outcome by the SIGN of `evalAfter` (mover perspective): negative mate = `loses_to_mate`, positive mate = `wins_mate`; keep `scoreGapCp` only for "missed a faster mate / allowed a mate when a better move existed". Use the single normalised conversion from 01 (`Scoring.scoreToCp`) instead of the private `scoreToCP`; if 01 is late, delete the private copy and import the `Scoring` one anyway.
  2. Add `loses_to_mate` only when the best move did NOT also lose to mate (otherwise "already lost": emit `equal`-style neutral text, see W1 `already_lost`).
  3. Rewrite `checkFork` to be per forking piece: for the engine's reply (`threatLine[0]`), find the moved piece at `to`, list enemy pieces it attacks (`attackers()` or generated moves from that square), count targets that are undefended or worth more than the forker, require >= 2 and a king/queen/rook among them or two undefended pieces.
  4. Confirm every `allows_*` theme against `threatLine`: the themed reply must be `threatLine[0]` (or `[1]` after a check) and a material or mate gain must follow within the first 4 plies of `threatLine`. Otherwise drop the theme (fall through to W1).
  5. `checkPin`: require clear squares between pinner and pinned piece, and that the piece behind is the king or a more valuable piece. `checkDiscovery`: compare attack sets of the player's non-moved pieces before/after; emit `allows_discovery` only for the OPPONENT's discovered attack (threatLine[0] moves a piece that unblocks a line), and `creates_discovery` for the player's own.
  6. Run theme detection only when `gap >= 60` (performance and fewer false labels).
- **Acceptance criteria:** On the 9-game corpus, no `loses_to_mate` where the mover's own mate score is positive and no `wins_mate` where it is negative (scripted check). Every `allows_fork|pin|skewer|discovery` has a `threatLine` prefix proving it (scripted check). Fork share of plies drops substantially from 32% (record before/after numbers in the PR).
- **Tests:** rewrite the two mate unit tests; add unit tests with hand-made FENs for fork (true fork, two attacked but defended and cheaper pieces = no fork), pin with intervening piece, discovery by opponent vs by player, back-rank; recompute-script test over a trimmed stored analysis.
- **Files:** `CoachingClassifier.ts`, `Scoring.ts` (import only), `tests/unit/CoachingClassifier.test.ts` (+ new `CoachingClassifier.tactics.test.ts`).

### W1 - Split `weakens_position` into concrete causes

- **Description:** For `bad_move` results (gap >= 60) with no confirmed tactic, find the concrete cause. `weakens_position` stays only as the last-resort fallback.
- **New reason codes** (add to `CoachingReasonCode` and the hint table): `hangs_piece` (existing), `leaves_piece_undefended`, `ignores_threat`, `exposes_king`, `loses_castling_rights`, `damages_pawn_structure`, `passive_piece`, `wastes_tempo` (opening), `loses_advantage`, `already_lost` (neutral note, no blame), `weakens_position` (fallback). Detail goes in `coaching.cause = {kind, piece?, square?}`.
- **Detection (ordered; first match is primary, one optional secondary; all board facts from chess.js on `fenBefore`/`fenAfter`, confirmed by `threatLine` where stated):**
  1. `hangs_piece`: the moved piece, or a captured-into square, is attacked by the opponent and (undefended or attacked by a cheaper piece), AND `threatLine` captures it within its first 2 plies. Use a small static-exchange helper (`attackers()` both colours, ordered by value).
  2. `ignores_threat`: flip side to move in `fenBefore` (swap the turn field, clear en passant; skip if in check) and find the opponent's best capture/check/mate threat; if the player's move does not parry it and `threatLine` executes it, emit with the threatened piece and square.
  3. `leaves_piece_undefended`: a non-moved player piece lost its last defender (defender count before > 0, after = 0) and `threatLine` captures it.
  4. `exposes_king`: the mover's castled-king shield pawn (f/g/h or a/b/c) advanced, or king file/diagonal opened, and `threatLine` gives check or the eval falls through king attack within 4 plies.
  5. `loses_castling_rights`: castling right for the mover present in `fenBefore`, absent in `fenAfter`, move is not castling, king still on its start file. Only emitted with gap >= 60 (otherwise noise).
  6. `damages_pawn_structure`: count of doubled plus isolated pawns for the mover increases by this move.
  7. `wastes_tempo` (ply <= 20 only): same piece moved twice with no capture/threat, early queen sortie, or edge-knight move; `passive_piece`: moved piece lands on a square with lower mobility than before and `bestMove` is a development/centralising move of that piece type.
  8. `loses_advantage`: mover eval before >= +150 and after < +50 (with mate-aware conversion). `already_lost`: eval before <= -400, tell the user it is a defensive position rather than blaming the move.
  9. else `weakens_position`.
- **Files:** `CoachingClassifier.ts` (extract into new `src/analysis/coaching/WeaknessDetector.ts` and `BoardFacts.ts` helpers: `staticExchange`, `defenders`, `pawnStructure`, `kingShield`), `dto/CoachingExplanation.ts`, hint/explanation table (W6).
- **Acceptance criteria:** Recomputed corpus: `weakens_position` falls from 92/119 (77%) of the owner's errors to <= 30%; every `bad_move` has a code from the new list or the explicit fallback; manual review of 30 random flagged owner moves by the owner rates >= 80% of explanations as correct and useful (record in PR).
- **Tests:** one unit test per detector with FEN fixtures (positive and near-miss negative); ordering test (a move that both hangs a piece and loses castling reports `hangs_piece` first); regression test that classifier never throws on illegal or terminal FENs (existing try/catch pattern).

### W2 - Missed tactics

- **Description:** When the player's move is clearly worse than the best move AND the best move was tactical, say so: "Missed a fork: Nd5 attacks the queen and rook" (ply and square included).
- **Detection (no extra engine calls):** play `bestLine[0..3]` on `fenBefore` with chess.js. Emit `missedTactic` when the player's gap >= 100 (or the best line wins a mate) and one of: best move delivers mate within `bestLine` (`missed_mate`), best move wins a piece by capture where the target was undefended or cheaper (`missed_capture`/`missed_free_piece`), best move forks (reuse W0 per-piece fork on the moved piece), pins/skewers (reuse W0 checkers applied to `bestLine[0]` instead of an opponent reply), or `bestLine[1]` is the opponent's forced reply followed by a capture (`missed_combination`).
- **New reason codes:** `missed_mate`, `missed_fork`, `missed_pin`, `missed_skewer`, `missed_discovery`, `missed_winning_capture`. They are secondary codes appended after the primary one so the existing primary reason keeps its meaning; `missedTactic.theme` carries the theme. `tacticalTheme` is unchanged (still "allowed by the played move") so old aggregations stay valid; do not overload it.
- **Also:** emit for `neutral_move` when the best move wins >= 150 cp tactically (gap > 100 by construction normally makes this `bad_move`; if the player's move was merely `Good`, no missed-tactic text, to avoid nagging).
- **Files:** `CoachingClassifier.ts` (wire), new `src/analysis/coaching/TacticFinder.ts` (shared by W0 and W2), DTO.
- **Acceptance criteria:** On corpus, every `missed_*` has an engine-verified gain >= 100 cp (or mate) in `bestLine`; `missed_fork` count is reported and spot-checked on 10 cases; no `missed_*` on moves labelled Best/Excellent.
- **Tests:** FEN fixtures for each missed theme; "best move is a quiet move" negative; mate-in-N missed vs played slower mate (gap small, no `missed_mate`).

### W3 - Opening feedback

- **Description:** Opening name, book deviation point, and opening performance per game.
- **ECO table decision:** needed. The header ECO is present in most games but names are not, and "left book" cannot be derived from a code alone. Vendor a compact JSON built from lichess-org/chess-openings (CC0): `data/openings.json` mapping position EPD to `{eco, name}`; loaded lazily, about 3.5k entries, no runtime network. Add `src/chess/OpeningBook.ts` with `lookup(epd)` and `analyzeOpening(plies, headers)`. Header ECO is used as fallback when a PGN position is not found; header `ECOUrl`/`Opening` (chess.com) are used if present.
- **Output:** `summary.opening = {eco, name, bookPlies, deviation?}` where `bookPlies` = last ply whose resulting EPD is in the table; `deviation` = first non-book move by each side, with `evalDropCp` (max cpl over the next 3 plies of that side) so insights can say "left book on ply 7 and lost 80 cp". `AnalyzedMove.inBook` set for plies inside the book (so coaching can say "Book move" and skip lecturing about early inaccuracies that are theory). Per-opening performance is NOT computed here (03 groups by `eco`/`name`).
- **Coaching:** for the owner's non-book moves with gap >= 60 in opening phase, `explanation` appends "Left the usual line here; the common move is <san>" using the book successor moves (store at most 2 SAN). Do not claim a book move is "best" when the engine disagrees; a book move with high gap gets a neutral note.
- **Files:** `src/chess/OpeningBook.ts` (new), `data/openings.json` (generated by a script `src/scripts/build-openings.ts`, committed), `GameAnalyzer.ts` (call after `buildPlies`), DTOs.
- **Acceptance criteria:** All 9 stored games get a name or at least their header ECO; `bookPlies` is non-negative and monotonic (no gaps); known sequences (1.e4 e5 2.Nf3 Nc6 3.Bc4 = Italian, C50-C54) resolve correctly; missing table file does not fail analysis (field omitted, warning logged).
- **Tests:** unit tests for lookup, transposition (same EPD via different move order), deviation detection, header fallback; legacy PGN without ECO.

### W4 - Time management

- **Parsing (`src/chess/PgnParser.ts`, `ReplayService.ts`):** chess.js `getComments()` is keyed by FEN, which is ambiguous for repeated positions, so extract clocks with a small movetext tokenizer on the raw PGN: strip headers, walk tokens, attach each `{...}` comment containing `[%clk h:mm:ss(.d)]` to the preceding move; ignore bot-chat comments and `$n` NAGs. Return `clocksMs?: number[]` aligned with `plies`. `TimeControl` header parsed to `{baseSec, incSec}` (`600`, `180+2`, daily `1/86400` => no time features).
- **Per move:** `timeSpentMs = prevOwnClockMs - clockMs + incrementMs` (first own move uses base time); store `clockAfterMs` and `timeSpentMs` on `AnalyzedMove` (omit if no clock).
- **Coaching flags (secondary codes, emitted at most one per move):** `blunder_in_time_trouble` (own clock < max(10% of base, 30 s) and label Mistake/Blunder), `rushed_move` (< 2 s on a move with gap >= 100 when eval before was not trivially winning), `slow_simple_move` (> 30% of the clock-remaining budget or > 60 s while eval spread between best and played < 20 cp and position has few legal moves or is a recapture). Thresholds as named constants in a new `src/analysis/TimeManagement.ts`, tuned on real clocked PGNs.
- **Game-level:** `summary.timeManagement = {timeControl, avgSpentMsBySide, timeTroublePlies, flaggedBy?: 'w'|'b', endedOnTime: boolean}`; `endedOnTime` and the winner from `Termination` ("won on time") and `Result`. Coaching text for a lost-on-time or won-on-time game goes in the summary, not per move.
- **Acceptance criteria:** PGN with clocks produces `timeSpentMs` that sums to elapsed per side within the increment tolerance; PGN without clocks produces none of the new fields and identical output to today; the "won on time" game is flagged from headers alone.
- **Tests:** parser tests with chess.com-style clocked fixtures (new `pgns/clocked_*.pgn`; none exist today), fractional seconds, increments, bot comments with `$2` and braces, missing clocks mid-game, Black-first-to-move edge (set-up positions are out of scope).
- **Open dependency:** the owner must export full chess.com PGNs (with `[%clk]`) for this to matter (see section 8).

### W5 - Phase detection quality

- **Description:** Fix the definition, stop reporting `0` for "no data", expose sample size.
- **Approach:**
  1. Replace `ply <= 20` with a position-based rule: opening while ply <= 24 (hard cap) AND queens on board AND non-pawn material per side >= 28 (so early mass trades end the opening); never return to opening. Middlegame by default. Endgame when queens are off and total non-pawn material <= 26, or total non-pawn material <= 14 (existing bound, now documented correctly), whichever comes first; phase is monotonic (never moves backwards, except promotion edge cases are ignored). Keep thresholds as named constants in a new `src/analysis/GamePhase.ts` (moved out of `GameAnalyzer`), unit-tested.
  2. `summarizePhaseAccuracy`: return `null` (not `0`) when a side has no plies in a phase; add `summary.phasePlies` counts. Type change: `phases` values become `number | null` (optional-compatible for old files: readers treat `0` from `coachingVersion < 2` as unknown).
  3. Frontend and 03 must show/consider sample size; suppress comparisons when plies < 8.
  4. Because `gamePhase` is derived only from `fenBefore` and `ply`, it can be recomputed offline by the recoach script (no engine).
- **Acceptance criteria:** Boundary unit tests (K+R vs K+R endgame, R+minor each with queens off = endgame, queens on at ply 18 stays opening/middlegame per rule); monotonic phase per game on the corpus; no `0` for empty phases; re-measured per-game endgame accuracy documented, with a note on how much of the 48.9-90.3 spread remains after 01's mate-CPL fix.
- **Open question:** whether the tuned boundaries disagree with chess.com/lichess conventions is acceptable; they only need to be consistent and explainable.

### W6 - Reason/explanation consistency (shared text layer)

- Single source of truth `src/analysis/coaching/CoachingText.ts`: for each reason code a short label (<= 30 chars, used by `primaryReason` and as a UI tag label) and a template for `explanation` using params `{piece, square, san, theme}`. Replace the inline `hints` record in `generatePrimaryReason` (keep the exhaustive `Record<CoachingReasonCode, ...>` so the compiler forces text for every new code; replace the `|| 'Good move'` fallback with a neutral label).
- Style rules (enforced by a unit test over all templates): <= 110 characters, one sentence, imperative or past tense, no jargon (no "centipawn", "PV"), plain piece names, include a square when known, hedge only where the engine confirms nothing ("may"). Example outputs: "Your bishop on c4 was left undefended and was captured.", "You missed Nd5, a fork of the queen and rook.", "Moving the f-pawn opened lines to your king."
- Priority when several codes apply: mate, hangs/ignores threat, allowed tactic, missed tactic, king/castling, structure/placement, time flag. `primaryReason` uses the first; `explanation` may add one clause for a missed tactic. At most 3 codes per move are stored.

### W7 - Frontend display (`public/`)

- **Move details panel** (`public/index.html` 41-58, `public/app.js` `updateCoachingPanel`): replace raw `Tags: a, b, c` with human labels from the shared text (client table mirrored in `public/ui-helpers.js`, unit-tested in `UiHelpers.test.ts` for every code); show `explanation` as the main line under the move label; keep `Score Gap` but render as pawns ("-1.6") rather than centipawns; keep best/threat arrows. For `missedTactic`, add a "Show missed move" action that reuses the existing best-line overlay at step 1 (no new overlay machinery). Unknown code => show the raw code, never crash.
- Time and book: a one-line chip row under the label: "Book move" / "Left book" / "Spent 1:12, 2:40 left" (only when fields exist).
- Legacy analyses (no `explanation`, `coachingVersion` missing): render the old `primaryReason`, hide new chips; no console errors.
- Bump the `?v=` query on `app.js` and `ui-helpers.js` in `index.html` (current `20260320-coaching`) so cached assets refresh.
- **Acceptance criteria:** selected move shows one short explanation with no code strings visible; legacy analysis renders without errors; Phase5 UI integration test updated and passing.

## 6. Ordering & dependencies

1. **W0** first (blocks W1, W2; its mate part depends on 01's normalised `scoreToCp` and `analysisVersion` bump; coordinate the shared PR/release with 01).
2. **W5** (small, independent; needs 01 only for the cleaned accuracy re-measurement) and **W6** (text layer) can run in parallel with W0.
3. **W1** after W0 (needs the reliable theme confirmation and `TacticFinder`/board-fact helpers).
4. **W2** after W0/W1 (shares `TacticFinder`).
5. **W3** and **W4** are independent of W0-W2 and of each other; W4 is gated on getting clocked PGN fixtures.
6. **W7** frontend iterates alongside each item; finish after W1/W2 land.
7. `recoach.ts` script after W0+W1 so the owner's 9 games can be re-coached, then re-run after each later item.

Dependency on 01-data-quality: (a) mate-score CPL normalisation (W0 mate stage, W5 re-measurement, thresholds in W1 `loses_advantage`/`already_lost`); (b) `analysisVersion` bump and constant/`package.json` source; (c) critical-moment over-flagging fix (`CriticalMoments.ts`) because the deep pass re-analyses critical plies and our `missedTactic`/`threatLine` quality improves with the deeper evaluation. Everything else is independent. If 01 slips, W0 can ship with a local sign-based mate fix and be reconciled later.

What 03-insights needs from this workstream (the contract, stable once `coachingVersion = 2`):
- `moves[].coaching.reasonCodes` (new codes above; the first is the primary), `coaching.cause`, `coaching.missedTactic.theme`, `coaching.tacticalTheme` (allowed tactics, now engine-confirmed so counts are comparable across games after re-coaching).
- `moves[].gamePhase` plus `summary.phasePlies` and `null`-for-no-data phase accuracy.
- `summary.opening` (`eco`, `name`, `bookPlies`, `deviation`), `moves[].inBook`.
- `moves[].timeSpentMs`, `clockAfterMs`, `summary.timeManagement`, plus time-trouble reason codes.
- `settings.coachingVersion` to filter or down-weight legacy data. Player identity (which colour is the owner) is 03's job via headers; coaching stays colour-agnostic.

## 7. Risks & open questions

- **Heuristic false positives** can mislead a learner. Mitigation: engine confirmation via `threatLine`/`bestLine`, ordered fallbacks, manual 30-move review gate per item, opt to omit rather than guess.
- **Stored data only has `bestLine` (rank 1) and `threatLine`**; no MultiPV candidates. Some W2 cases (second-best tactic) are unreachable offline. Option: store top-2 candidate first moves in `coaching` (small) in the same change; decide before W2.
- **Depth is 10 for the stored games.** Shallow depth makes `bestLine`/`threatLine` noisy beyond 3-4 plies; heuristics only trust the first 4 plies, and the deep pass re-analyses only critical plies (01 changes which).
- **Performance:** W0-W2 add chess.js work per bad move (pins/forks over legal replies is already O(replies x board)); restrict to gap >= 60 and `bestLine[0..3]`. Measure on a 140-ply game; budget: < 5% added wall time over engine time.
- **ECO table licence/size:** CC0 lichess data, about 300 KB JSON; vendoring versus lazy download is an open decision (recommend vendoring).
- **Clock availability:** no clocked PGN exists in the repo or in storage; the owner needs to supply chess.com exports (or add the chess.com archive API later, a non-goal here). Decision needed: accept PGNs pasted without clocks silently (current behaviour).
- **Phase boundary choice** is a judgment call; confirm thresholds in W5 against a handful of positions the owner agrees are "endgame".
- **Wording locale and tone:** English only; templates must stay <= 110 chars. Decide whether to show the centipawn Score Gap at all for a 700 Elo audience.
- **Re-coaching rewrites stored files.** `recoach.ts` must write a backup (or a new version of the record) and be idempotent; confirm the owner is fine with in-place updates of `storage/local/analyses/*.json`.
- **Contradiction to resolve with 01:** who owns the `loses_to_mate`/`wins_mate` semantics. Proposed: 01 fixes numeric conversion; this plan (W0) fixes the classifier's use of it.

## 8. Definition of done

- W0-W7 acceptance criteria met on the 9-game corpus (plus new clocked fixtures for W4), with before/after counts of reason codes recorded in the PR description.
- `npm test` passes (unit, integration; Stockfish-gated tests pass where `STOCKFISH_PATH` is set); old unit tests that encoded the mate inversion are rewritten, not deleted.
- New fields are optional; legacy analysis files (including the 2 without `summary.phases`) load and render without errors in the frontend; `settings.coachingVersion` is written; `analysisVersion` handled as agreed with 01.
- `weakens_position` <= 30% of the owner's inaccuracies/mistakes/blunders; every explanation passes the length/style test; the manual 30-move review hits >= 80% correct.
- Re-coached stored analyses regenerated via `recoach.ts`; no engine required for that run.
- README and `docs/project-spec-for-ai.md` updated with the new fields (data shape section) and the `ai/implementation/learning/03-insights-feature` author confirms the contract in section 6 is sufficient.

## 11. Refinements from the 66-game corpus (2026-12-20)

Status: the mate stage of W0 is done (sign-based mate decision, `already_lost` reason code, `CoachingClassifier.recoach()` used by the upgrade path). Everything else below is still open. Numbers are the owner's own 582 inaccuracies, mistakes and blunders (2,611 own moves).

### 11.1 Corrections to earlier assumptions
- **`weakens_position` is over-counted.** The classifier appends it as a secondary code to every `allows_*` result, so it appeared in 566 of the errors (the "77%" figure was an artefact). As the primary or only reason it covers 95 errors (16%).
- **Endgame is not the weak phase.** Own errors per 100 moves: middlegame 26.0, opening 21.7, endgame 13.6. The earlier endgame swings came from the Black `evalBefore` bug. W5 (phase detection) drops to low priority.
- **Most errors happen from a good position:** 39% when better (+1.5 to +6), 24% when clearly winning (>= +6), 20% when equal, 13% when worse, 5% when already lost. See W8.

### 11.2 W0 theme precision is the top priority (bigger than W1)
Tactical themes drive 47% of errors by count (`allows_fork` 275, `allows_pin` 94, `allows_discovery` 91, `allows_skewer` 11) and about 70% of CPL cost (fork alone 57k of about 109k total CPL), yet they are weakly confirmed. Proxy test (replay `threatLine[0..3]` from `fenAfter`, count a confirmation when the mover nets >= 2 pawns of material loss within 4 plies): fork 33%, pin 14%, discovery 13%, skewer 36%. Meaning: about two thirds of "allows a fork" labels are a theme present in the position, not a tactic that actually hurt.
- Change W0 steps 3-5 acceptance to a measurable gate: confirmed share (same proxy) of at least 60% for every `allows_*` code. Unconfirmed themes are downgraded to the generic bucket instead of emitted.
- Keep `tacticalTheme` as a position tag and add `tacticConfirmed: boolean` (set from the threatLine replay) so aggregation can count only confirmed tactics.

### 11.3 W1 re-sized: `weakens_position` as the only reason (95 errors)
From stored lines only: 73% are small losses (CPL below 150, mostly inaccuracies), 8% lose material within 4 plies (detectable by replaying `threatLine`, engine-free), 19% are large losses with no material found (king safety, tempo, structure).
- W1a (cheap): material replay from `threatLine` yields `loses_material`/`hangs_piece`. No engine needed, works on stored games via `recoach`.
- W1b: small losses are not "weakening": render them as "Slight inaccuracy" and exclude them from pattern counts (they inflate noise).
- W1c: board-fact heuristics (king exposure, undefended piece, pawn structure) only for the 19% large-loss bucket. Smaller than originally thought; do it after W0 and W8.

### 11.4 Other items re-scoped
- **W3 openings:** 51 of 66 games have no ECO header, so a move-based opening detector with a bundled ECO table is required, not optional. Also add "first error ply" and "left theory" (median first error is ply 12; 58% of games have their first error by ply 12).
- **W4 clock:** blocked. No stored PGN has clock data. Keep as optional until the owner supplies full Chess.com exports or enables an import that keeps `[%clk]`.
- **W2 missed tactics:** keep, but only after W0 so `TacticFinder` is shared and precise.

### 11.5 New items
- **W8 Advantage conversion and turning point** (stored evals only). 53 of 66 games reached +3 or better at some point for the owner; 45 were won and 8 were not. Mark per game the turning move (largest drop while ahead) and tag errors made when ahead. This is the cheapest high-value lesson in the data.
- **W9 Context damping.** Tag each error with its position context (`ahead`, `equal`, `behind`, `decided`). Errors at >= +6 or <= -6 should not weigh like errors in equal positions. Needed by 03 for fair ranking.
- **W10 Replace jargon with causes in the UI text** only after W0/W1 are measured; avoid new wording on unconfirmed labels.

## 12. Missed tactics implemented (2026-12-20)

W2 is done in an engine-free form. `src/analysis/MissedTactics.ts` replays the engine's stored best line from `fenBefore` and reports a tactic a ~700 player could find: a mate within three moves, a capture of a piece that cannot be recaptured, a fork that wins material, or a forced material win of three pawns or more. Simple recaptures are ignored, a capture that promotes is not called a fork, and a tactic found earlier in the same combination is not counted again.

- **Coaching:** when a move is more than 100 cp worse than the best move and the best line starts a tactic, `coaching.missedTactic` is stored and its reason (`missed_mate`, `missed_free_piece`, `missed_fork`, `missed_material`) becomes the headline reason and the move a bad move. The viewer shows "Missed: mate in 1. Best was Rd7#." in the coaching panel.
- **Stored games:** `settings.coachingVersion` (2) marks coaching that carries `missedTactic`. Older games are upgraded in memory when read (`upgradeRecord`, coaching stage) with no engine and no change to `analysisVersion`; `npm run analyses:migrate -- --write` persists it, backing up to `.backup-v2-coaching1` and never overwriting an existing backup.
- **Measured on the owner's 66 games:** 216 tactic chances; found 145 (67%), missed 41 (19%): 25 forced material wins, 9 free pieces, 4 forks, 3 mates. Not yet done: pins and skewers as missed tactics, and a precision study of the detector against a deeper engine run.
