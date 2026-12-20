# Learning 03 — Insights feature (aggregated mistakes and weaknesses across games)

Workstream: learning layer. Depends on `01-data-quality.md` and `02-better-coaching.md`; degrades gracefully without them.

## 1. Goal & motivation
Per-game analysis already says what went wrong in one game. A learner at about 700 Elo gains more from patterns: "you allow forks about once per 10 moves", "your endgame is your weakest phase", "your accuracy is flat over the last 9 games". This feature aggregates the owner's moves across all stored analyses into a short, ranked list of insights. Each insight links to concrete positions in the owner's own games. A later phase turns the owner's blunders into puzzles ("find the move you missed").

Success means that after analysing a game, the owner opens `/insights` and sees 3-5 specific, evidence-backed things to work on, and can click through to the exact ply in the game viewer.

## 2. Scope / non-goals
In scope:
- Insights computed only for the configured player ("me") over all stored analyses.
- Insight types: recurring mistake pattern (reason code / tactical theme), phase weakness, accuracy trend, per-opening (ECO) weakness, colour split, result-vs-accuracy (e.g. won despite a low-accuracy endgame).
- Insights page `/insights` plus a link from the admin page.
- Example positions per insight, deep-linked to `/analysis/:jobId?ply=N`.
- Phase 3: puzzle mode from the owner's own blunders.

Non-goals:
- Opponent profiling, multi-user accounts, authentication.
- Engine re-analysis, or changing how moves are classified. That belongs to workstreams 01 and 02.
- Importing games from chess.com.
- Spaced repetition or puzzle rating.
- A database migration. SQLite is evaluated and deferred (see 4.2).

## 3. Current state
- Storage: `src/storage/AnalysisResultStore.ts` (`save`, `getByJobId`, optional `listAll`, `deleteByJobId`) and `src/storage/LocalAnalysisResultStore.ts`. It writes one `<jobId>.json` file per analysis. `listAll()` reads and parses every file and silently skips corrupt files. 9 files, 876 KB in total.
- Types: `src/analysis/dto/AnalysisResult.ts` (`AnalyzedMove`, `RawAnalysisResult`) and `src/analysis/dto/CoachingExplanation.ts` (`CoachingReasonCode`, `TacticalTheme`). `analysisVersion` lives on `PersistedAnalysisRecord`.
- Player identity: `ADMIN_PLAYER_NAME` env var (and `?player=` query on `/api/admin/games`). It is resolved in `src/app/controllers/analyze.controller.ts` by two private helpers, `resolveViewerPreference()` and the inline `inferredPlayer` logic in `getAdminGames`. The second falls back to the most frequent name. Workstream 01 makes this configurable and shared.
- Existing per-game aggregates the insights can reuse: `summary.accuracyWhite/Black`, `summary.counts`, `summary.phases`, and `accuracyToEstimatedElo()` (in the controller, duplicated in `public/admin.js`).
- Routes (`src/app/routes/analyze.routes.ts`, mounted at `/api`): `POST /analyze`, `GET /analysis/:jobId`, `GET /admin/games`, `DELETE /admin/games/:jobId`, `GET /analyze/:jobId/status|result`. Pages are served in `src/app/createApp.ts` (`/analysis/:jobId` -> `public/index.html`, `/admin` -> `public/admin.html`).
- Frontend: vanilla JS, no build step. `public/app.js` is the viewer (1408 lines, IIFE). It reads the jobId from the path in `getJobIdFromPath()` and always starts at `state.selectedIndex = 0` in `applyAnalysisResult()`. There is no way to open a game at a given ply yet. `public/admin.js` and `public/admin-chart.js` hold the games list and the Elo/accuracy chart. `public/ui-helpers.js` is a UMD-style helper module with unit tests in `tests/unit/UiHelpers.test.ts`.
- Tests: `node:test` through `tsx --test`. Integration tests use `supertest` with a temp-dir `LocalAnalysisResultStore` (see `tests/integration/Admin.games.integration.test.ts`).
- Observed data (the owner's own 119 inaccuracy/mistake/blunder moves): `weakens_position` 92, `allows_fork` 41, `loses_to_mate` 21, `allows_discovery` 12, `allows_pin` 12, `allows_checkmate` 8, `loses_material` 6, `allows_skewer` 2. By phase: middlegame 58, endgame 34, opening 15, none 12. Per-game endgame accuracy ranges from 48.9 to 90.3.

## 4. Proposed design

### 4.1 Insight model
New module `src/insights/` (pure TypeScript, no Express and no fs, so it is trivially testable).

```ts
type InsightKind = 'mistake_pattern' | 'phase_weakness' | 'trend' | 'opening' | 'colour' | 'result_vs_accuracy';
type Confidence = 'low' | 'medium' | 'high';      // from sample size, see 4.5

interface InsightExample {
  jobId: string; ply: number;            // 1-based, equals AnalyzedMove.ply
  san: string; bestMove: string;         // bestMove is UCI
  label: string; cpl: number;
  fenBefore: string;
  opponent?: string; date?: string;
  reasonCodes: string[];
}

interface Insight {
  id: string;                  // stable, e.g. "pattern:allows_fork", "phase:endgame"
  kind: InsightKind;
  title: string;               // "You allow forks"
  summary: string;             // one sentence with the numbers
  metric: { name: string; value: number; unit: string; baseline?: number };
  sample: { games: number; moves: number; occurrences: number };
  confidence: Confidence;
  score: number;               // ranking key, see 4.6
  examples: InsightExample[];  // up to 5, worst CPL first, then most recent
  advice?: string;             // static text per pattern, from a lookup table
}

interface InsightsReport {
  player: { name: string; source: 'configured' | 'query' | 'inferred' };
  generatedAt: string;
  gamesConsidered: number;
  gamesSkipped: { jobId: string; reason: 'player_not_found' | 'no_moves' | 'old_schema' }[];
  dataQuality: { withPhase: number; withCoaching: number; withElo: number; withEco: number };
  insights: Insight[];
  trend: { points: { jobId: string; date: string; accuracy: number; estElo: number; endgameAcc?: number }[] };
}
```

A per-game extraction step turns each record into a `PlayerGameFacts` object: my colour, my moves only, outcome, accuracy, ECO and opening name, per-phase stats, Elo difference. All aggregators run on `PlayerGameFacts[]`. This is the single place that handles old and partial data.

### 4.2 Aggregation approach: options and recommendation
| Option | Pros | Cons |
|---|---|---|
| A. Compute on read from `listAll()` | Zero new state, always consistent with storage, nothing to migrate or invalidate, and workstream 01's migration automatically applies. | Re-parses all JSON per request. |
| B. Precomputed sidecar (`insights-index.json`) | Fast. | Needs invalidation on save/delete/migration, a second source of truth, and drift bugs. |
| C. SQLite | Ad-hoc queries, scales to thousands of games. | New dependency and schema, a dual-write problem, overkill for a single-user local tool. |

Recommendation: A, plus an in-process memo. Cost today: 876 KB parsed, about 10-30 ms. Cache the final `InsightsReport` keyed by `playerName + sorted(jobId:completedAt:analysisVersion)` and rebuild on any change. `listAll()` still reads the files, so measure; the memo only saves the aggregation. If a measurement on a synthetic 300-game set exceeds about 300 ms, add an optional `listFacts()` to the store backed by a per-file mtime cache. That upgrade stays inside `LocalAnalysisResultStore` and does not change the API. Revisit SQLite only if puzzle history or spaced repetition (a non-goal now) needs mutable per-user state. Mutable state such as puzzle attempts goes into its own small file `storage/local/puzzle-progress.json`, never into the analysis files.

### 4.3 Which moves count
- My moves only (`move.color === myColor`).
- Mistake moves = label in {Inaccuracy, Mistake, Blunder}; use the `MoveLabel` values from `src/analysis/Scoring.ts` rather than hard-coded strings.
- Pattern attribution: one move can carry several `reasonCodes`. Count every code, but ignore `weakens_position` when a more specific code is present (after workstream 02 it should be rare). Tactical themes (`coaching.tacticalTheme.theme`) are used as a fallback when `reasonCodes` lacks the `allows_*` code.
- Rates are per 100 of my moves, and for forks also "once per N moves" (N = my moves / occurrences), rounded to a whole number.
- Game phase comes from `move.gamePhase`. Moves with no phase go to an "unknown" bucket that is excluded from phase insights but counted in `dataQuality`.

### 4.4 Insight generators (each is a pure function `PlayerGameFacts[] -> Insight[]`)
1. `mistakePatterns`: one insight per reason code or theme with at least the minimum occurrences. Metric: occurrences per 100 own moves, plus the share of all my mistakes. Example wording: "You allowed a fork about once every 10 moves (41 times in 9 games; 14 involved your queen or rook)."
2. `phaseWeakness`: mean accuracy and mistake rate per phase. It flags the phase whose mean accuracy is lowest and at least 8 points below the mean of my other phases. A per-game range ("48.9 to 90.3") is shown to explain the variance. Prefer recomputing from `moves` over `summary.phases`, because the summary can be missing.
3. `trend`: a rolling comparison of the last 5 games vs. the previous 5 (accuracy, estimated Elo, blunders per game). Report "improving", "flat" or "declining" only when the difference exceeds both 3 accuracy points and the game-to-game standard deviation; otherwise say "no clear trend yet".
4. `opening`: group by ECO (3-character code, e.g. `C50`) and, when available, the opening name from the `ECOUrl` or `Opening` header. Compare the group's mean accuracy and opening-phase CPL with my overall values. Needs at least 3 games per group.
5. `colour`: blunders per 100 moves and accuracy as White vs. Black, only when each side has at least 4 games. The owner is nearly always White, so this will be suppressed in practice. That is correct behaviour.
6. `resultVsAccuracy`: games won with accuracy below the player's median, or lost with a high-accuracy start, as a "you won despite..." note. Optional, last to ship.

Static advice lives in `src/insights/advice.ts` (a `Record<reasonCode|theme, string>`) and is not generated.

### 4.5 Minimum sample sizes and confidence
Insights must never overstate. Rules, defined as constants in `src/insights/thresholds.ts` so tests and wording share them:
- Global: no insights at all with fewer than 3 games; the page shows "Analyse N more games to unlock insights", plus the per-game stats it can still show.
- Mistake pattern: at least 5 occurrences and at least 3 distinct games. Confidence high if at least 15 occurrences in at least 5 games, medium if at least 8 occurrences in at least 3 games, otherwise low.
- Phase weakness: at least 5 games each with at least 8 of my moves in that phase. Compare phases only when every compared phase meets that.
- Trend: at least 6 games (3 vs 3), confidence capped at medium until 10 games.
- Opening: at least 3 games in the ECO group, confidence capped at medium.
- Colour: at least 4 games per colour.
- Low-confidence insights are shown in a collapsed "Early signals" section with the phrase "based on only N games", never in the headline list.

### 4.6 Ranking and wording
`score = impact * confidenceWeight`. Impact is the estimated share of my total centipawn loss attributable to the insight (sum of `cpl` of the example moves divided by my total CPL, capped to avoid mate-score outliers; see dependency on 01). Use confidence weights of 1.0, 0.6 and 0.3. Phase weakness and mistake patterns overlap; de-duplicate so a pattern whose occurrences are more than 70% in one phase mentions that phase in its summary instead of producing a second insight. The headline list is the top 5 by score with at most 2 of the same `kind`. Wording rules: always show the count and the number of games; use "about once per N moves" only when N is at least 3; never present a trend or ratio without its sample size; the tone is coaching ("work on...") rather than judgmental.

### 4.7 Graceful degradation matrix
| Missing | Examples | Behaviour |
|---|---|---|
| `gamePhase` on moves, `summary.phases` | `dbcb61fe-...` | Game is excluded from phase and opening-phase insights; still used for patterns, trend and colour. Counted in `dataQuality.withPhase`; the page shows "1 of 9 games has no phase data (re-analyse to include it)". |
| `coaching` or `reasonCodes` | very old games | Excluded from pattern insights only. |
| Elo, ECO, Termination headers | `57a91598-...` | Elo difference and ECO grouping skip it. Estimated Elo comes from accuracy so the trend still works. Date falls back to `completedAt` (same as `parseDateToIso` in the controller). |
| Player not in the game | other people's PGN | Skipped with reason `player_not_found`, listed in `gamesSkipped`. |
| `analysisVersion` older than the minimum | pre-migration records | If workstream 01 migrates them on read, they are used. Otherwise they are used only for fields whose semantics are unchanged (see 5), and the rest is skipped with `old_schema`. |
Every generator must treat a missing field as "not contributing", never as 0.

### 4.8 API
- `GET /api/insights?player=<name>&minConfidence=low|medium|high&since=YYYY-MM-DD` -> `InsightsReport`. The player defaults to the configured identity from workstream 01 (today: `ADMIN_PLAYER_NAME`, then inference). Never returns 500 for a single bad record; those go into `gamesSkipped`. Returns 200 with an empty `insights` array and a `reason` when under the minimum sample.
- `GET /api/insights/:insightId/examples?limit=20` -> full example list (the report keeps only 5 per insight). The insight id is URL-encoded (`pattern%3Aallows_fork`).
- Phase 3: `GET /api/puzzles?limit=10&theme=allows_fork` and `POST /api/puzzles/:id/attempt` (body `{ move: "e2e4" }`, response `{ correct, best, line }`).
- Wiring: new `src/app/controllers/insights.controller.ts` and `src/app/routes/insights.routes.ts`, mounted in `createApp.ts` under `/api`. The controller receives the `AnalysisResultStore` like `AnalyzeController` does, and returns an empty report when the store lacks `listAll`.

### 4.9 Frontend
- New page `public/insights.html` plus `public/insights.js` and `public/insights.css`, served at `/insights` from `createApp.ts` (same no-store headers as `/admin`). Vanilla JS, matching the admin page.
- Components (plain functions in `insights.js`): header with the data-quality line, headline insight cards (title, one-sentence summary, confidence chip, "N games" tag, advice, expandable examples), an "Early signals" collapsible, a trend sparkline reusing `public/admin-chart.js` helpers where possible (keep chart code in one place; do not copy it), and per-phase and per-opening bar tables.
- Each example row shows a mini-board from `fenBefore` (reuse the piece rendering from the viewer if it can be extracted into `ui-helpers.js`; otherwise show SAN, best move and CPL as text for the MVP), the opponent and date, and a link `Open in viewer`.
- Navigation: add an "Insights" link to `public/admin.html` header and a "Back to insights" link in the viewer when it was opened with `?from=insights`.

### 4.10 Linking examples to a ply
- Link format: `/analysis/<jobId>?ply=<n>` where `ply` is the 1-based `AnalyzedMove.ply`. Today `state.selectedIndex` is 0-based, so `index = ply - 1`.
- Change `applyAnalysisResult()` in `public/app.js` to read `new URLSearchParams(location.search).get('ply')`, validate it as an integer in `[1, moves.length]`, and fall back to `0` otherwise. `getJobIdFromPath()` already ignores the query string because it matches `pathname`. Optionally keep the URL in sync with `history.replaceState` when the user steps, so the link can be shared.
- Add a pure helper `parsePlyParam(search, movesLength)` to `public/ui-helpers.js` and unit-test it in `tests/unit/UiHelpers.test.ts`.
- No server change is needed: `GET /analysis/:jobId` in `createApp.ts` already serves `index.html` regardless of the query string.

### 4.11 Puzzles (Phase 3)
- Source: my moves with label Blunder or Mistake and `cpl >= 200`. Exclude positions where the best move is not clearly best (needs `bestLine` and `scoreGapCp >= 150`) and positions already decided (`|evalBefore| > 600cp` in either direction).
- A puzzle is `{ id: "<jobId>:<ply>", fen: fenBefore, sideToMove, solution: bestMove, line: coaching.bestLine, theme, sourceGame link }`. Generated on read from the same `PlayerGameFacts`; no stored puzzles.
- Accepting an answer: exact match to `bestMove`, or any move whose evaluation is within 30cp of best. The second rule needs the engine and is out of scope for the first cut (exact match plus a "show line" option).
- UI: `/puzzles` page with a board, drag or click input, then reveal of the best line and a link back to the source game. Attempt history in `storage/local/puzzle-progress.json`.

## 5. Dependencies on parallel workstreams

### From 01-data-quality (needed before the insights are trustworthy)
1. Mate-score CPL normalisation. Without it a single mate-related blunder inflates `cpl` and every CPL-weighted ranking (4.6) and per-phase mean. Until it lands, impact uses `min(cpl, 500)` and the page footnote reads "mate positions are capped".
2. Critical-moment threshold fix. Used only for example selection (prefer `isCritical` moves). Not blocking.
3. `analysisVersion` bump and migration. Needed: a documented `MIN_INSIGHTS_ANALYSIS_VERSION` constant and a migration that backfills missing `gamePhase`, `summary.phases` and `coaching` where derivable from stored fields. Without it old games are skipped per 4.7.
4. Configurable player identity. Needed: one shared function `resolvePlayerIdentity(record, config)` exported from a non-controller module (e.g. `src/shared/playerIdentity.ts`) that returns `{ colour, name } | undefined`, with aliases (the owner may have several usernames). The insights code calls it; this plan also moves the duplicated logic in `analyze.controller.ts` onto it. If 01 is late, MVP ships a thin local version with `ADMIN_PLAYER_NAME` and the same behaviour as `resolveViewerPreference`, behind the same function name, so the swap is a one-line import.

### From 02-better-coaching
1. Splitting `weakens_position` into concrete reason codes. `weakens_position` is 92 of 119 mistakes (77%), so pattern insights are weak without it: the top insight would be the uninformative "weakens position". Needed: new codes added to `CoachingReasonCode`, a stable list in `src/insights/advice.ts` keyed on them, and `weakens_position` retained only as a residual. Until then the MVP shows `weakens_position` last under "Other positional errors" and leads with the tactical patterns.
2. Missed-tactic detection (a codes such as `misses_fork` or `misses_mate` on the player's own move). Enables a "tactics you missed" insight and better puzzles. Not blocking MVP; the generator reads codes by a prefix table so new codes need only an advice entry.
3. Opening feedback. Needed for the opening insight wording; until then it uses only ECO grouping and opening-phase accuracy.
4. Clock and time-management data. Optional; when `%clk` data is present, add a `time_pressure` insight (mistake rate for moves with under 10% of the clock left). Absent data simply produces no insight.
5. Better phase detection. Changes `gamePhase` values, so phase insights compare only games with the same `analysisVersion` family, or are recomputed after migration. Until the migration lands a footnote shows the "phase = heuristic" caveat.

Contract to agree with both streams: reason codes and `gamePhase` must stay a closed string union in `CoachingExplanation.ts` / `AnalysisResult.ts`; the insights generators must ignore unknown codes safely (log at debug level, do not throw).

## 6. Work items

### WI-1 Player identity and facts extraction
- Description: extract `PlayerGameFacts` from a `PersistedAnalysisRecord`; use or create the shared identity resolver.
- Files: create `src/insights/types.ts`, `src/insights/extractFacts.ts`, `src/shared/playerIdentity.ts` (or reuse 01's). Change `src/app/controllers/analyze.controller.ts` to import the resolver (behaviour-preserving).
- Acceptance: for the 9 stored games, the owner's colour, accuracy and own-move count are correct; an unrelated PGN yields `player_not_found`; a record with no `gamePhase` yields facts with `phase: undefined`.
- Tests: `tests/unit/insights/extractFacts.test.ts` with small hand-built records, including a record modelled on `dbcb61fe` (no phases) and `57a91598` (no Elo/ECO/Termination); regression for admin controller identity via the existing `Admin.games.integration.test.ts`.

### WI-2 Mistake-pattern and phase-weakness generators
- Description: 4.3, 4.4 items 1 and 2, thresholds from 4.5.
- Files: create `src/insights/generators/mistakePatterns.ts`, `phaseWeakness.ts`, `src/insights/thresholds.ts`, `src/insights/advice.ts`.
- Acceptance: with fixtures matching the observed distribution, the fork insight reports occurrences, games and "once per N moves"; `weakens_position` is demoted when a specific code exists on the same move; below the thresholds no insight is emitted (only an early-signal one when it applies); a phase with fewer than 8 own moves in a game is not counted for that game.
- Tests: unit tests per generator, with boundary cases at threshold-1, threshold and threshold+1.

### WI-3 Report builder, ranking, memoisation
- Description: `buildInsightsReport(records, identity, options)` composes the generators, applies ranking and de-duplication (4.6), fills `dataQuality` and `gamesSkipped`, and memoises by record signature.
- Files: create `src/insights/buildReport.ts`, `src/insights/ranking.ts`.
- Acceptance: deterministic output for the same input; at most 5 headline insights with at most 2 per kind; a corrupt record does not break the report; the cache is invalidated when a record is added or deleted.
- Tests: unit tests for ranking and de-duplication; a cache test using two successive store states.

### WI-4 API endpoints
- Description: 4.8 (`/api/insights`, `/api/insights/:id/examples`).
- Files: create `src/app/controllers/insights.controller.ts`, `src/app/routes/insights.routes.ts`; change `src/app/createApp.ts` (route mount, `/insights` page route).
- Acceptance: 200 with an empty list and a reason below the minimum games; `player` and `since` filters work; the store without `listAll` returns an empty report; the unknown insight id returns 404 with the `AppError` shape used elsewhere.
- Tests: `tests/integration/Insights.api.integration.test.ts` using `supertest` and a temp-dir `LocalAnalysisResultStore` (pattern from `Admin.games.integration.test.ts`), seeded with 3+ synthetic records.

### WI-5 Insights page (MVP UI) and ply deep link
- Description: 4.9 and 4.10.
- Files: create `public/insights.html`, `public/insights.js`, `public/insights.css`; change `public/app.js` (`applyAnalysisResult` reads `?ply`), `public/ui-helpers.js` (`parsePlyParam`), `public/admin.html` (link).
- Acceptance: the page lists headline insights with counts, confidence and examples; each example link opens the viewer on the right ply with that move selected (`/analysis/<id>?ply=17` selects `moves[16]`); an invalid `ply` falls back to the first move; a below-minimum state and a data-quality line render without errors.
- Tests: `UiHelpers.test.ts` cases for `parsePlyParam` (missing, non-numeric, 0, beyond length, valid); extend `Phase5.ui.integration.test.ts`-style check that `/insights` serves HTML; manual check via the `run` skill or `run.sh`.

### WI-6 Trend and colour insights (Phase 2)
- Files: create `src/insights/generators/trend.ts`, `colour.ts`; extend the page with a sparkline. Reuse `public/admin-chart.js`; move `accuracyToEstimatedElo` into `src/shared/elo.ts` and make the controller use it (the frontend copy stays, with a comment pointing to it).
- Acceptance: per 4.4 items 3 and 5; "no clear trend yet" is shown for noisy data; the colour insight is suppressed when one colour has fewer than 4 games.
- Tests: unit tests with monotonic, flat and noisy series.

### WI-7 Opening insights (Phase 2)
- Files: create `src/insights/generators/opening.ts`; page table.
- Acceptance: grouped by ECO; games without ECO are listed as "unknown" and not compared; at least 3 games per group.
- Tests: unit tests, including headers with and without `ECO`.

### WI-8 Result-vs-accuracy and time pressure (Phase 2, optional)
- Files: `generators/resultVsAccuracy.ts`, `generators/timePressure.ts` (the latter only when 02 delivers clock data).
- Acceptance: no output without the required data.
- Tests: unit tests.

### WI-9 Puzzles (Phase 3)
- Description: 4.11.
- Files: create `src/insights/puzzles.ts`, `src/app/controllers/puzzles.controller.ts`, `src/app/routes/puzzles.routes.ts`, `src/storage/PuzzleProgressStore.ts`, `public/puzzles.html`, `public/puzzles.js`.
- Acceptance: puzzles come only from my own moves meeting the criteria in 4.11; a correct answer is marked correct and the source game links to the ply; attempts persist across restarts; with no eligible blunders the page says so.
- Tests: unit tests for puzzle eligibility; integration test for the attempt endpoint with a temp-dir progress file.

### WI-10 Documentation
- Update `README.md` (new routes, `/insights` page, player-name config), `docs/functional-requirements.md`, and `docs/project-spec-for-ai.md`.

## 7. Phasing
- Phase 1 (MVP, WI-1 to WI-5, WI-10): top recurring mistake patterns, phase weakness, early-signals section, example deep links. This already answers "what do I keep doing wrong" and "which phase is weakest". Can start before 01 and 02 land, with the fallbacks above.
- Phase 2 (WI-6 to WI-8): trend, colour, openings, result-vs-accuracy, time pressure. Best started after 01 (mate CPL, migration) so the numbers are comparable across games.
- Phase 3 (WI-9): puzzles from the owner's blunders.

## 8. Ordering & dependencies
1. WI-1 first (needs a player identity function; coordinate with 01).
2. WI-2 and WI-5's deep-link part (`?ply`) can run in parallel, because they touch different files.
3. WI-3 after WI-2; WI-4 after WI-3; WI-5's page after WI-4.
4. Phase 2 items are independent of each other once WI-3 exists.
5. Re-run the insights against real data when 02's `weakens_position` split and 01's migration land. No code change is expected, only advice-table entries and threshold tuning.
6. WI-9 requires 02's missed-tactic codes for good puzzle themes, but works without them.

## 9. Risks & open questions
- Low sample size: 9 games and 119 mistakes; the thresholds in 4.5 are judgement calls. The mitigation is the confidence labels and the Early signals section. Revisit the numbers after 20+ games.
- `weakens_position` dominates (77%) until 02 lands; the first demo may look generic. Do not ship the page as "done" without the fallback ordering in 5.
- CPL outliers from mate scores distort impact and phase means until 01 lands (capped as a stopgap).
- Selection bias: 8 of 9 games are wins and nearly all are as White, so colour and "when losing" insights are uninformative. Suppression rules matter more than the generators.
- Identity ambiguity: a user with multiple chess.com names or a PGN where the name differs by case. Aliases come from 01; case-insensitive matching is the minimum.
- Phase definition may change in 02, which would shift phase numbers after re-analysis. The page footnotes the phase source.
- The estimated Elo formula is a rough fit anchored at two points (77% = 1250, 83% = 1400), so trend labels should use accuracy, not Elo, as the primary measure. Open question: show estimated Elo at all on the insights page?
- Open question: should re-analysing a game replace the old record or keep both? Duplicates of the same game would double-count; dedupe by `headers.Link` or by PGN hash in `extractFacts`.
- Open question: is the in-memory memo sufficient for the target of 300+ games, or should the sidecar mtime cache (4.2) be built from the start?
- Open question: should advice text be static (the plan) or LLM-generated? Static is chosen to keep the app offline and deterministic.

## 10. Definition of done
- `GET /api/insights` and `/insights` work against the real `storage/local/analyses` set and against a mixed fixture set (full, no-phase, no-header, other-player records) without errors, with every skipped record explained.
- Every insight shows its sample size and confidence, and obeys the 4.5 thresholds (verified by boundary tests).
- Every example links to `/analysis/:jobId?ply=N` and the viewer opens on that move.
- The MVP shows tactical patterns above `weakens_position`, and phase weakness with per-game range.
- `npm run typecheck` and `npm test` pass; new unit and integration tests cover each generator, ranking, the API and `parsePlyParam`.
- No analysis files are modified or rewritten by the feature.
- README and docs updated; the 01/02 dependency list in section 5 is acknowledged by those workstreams, or the fallbacks are documented in the code.

## 12. Refinements from the 66-game corpus (2026-12-20)

Corpus: 66 games (47 wins, 18 losses, 1 draw), 5,214 plies, 2,611 own moves, owner White in 25 and Black in 41, dates 2025-11 to 2026-12. All stored files are v2. This is enough data for the sample-size rules below; the "Early signals" bucket will be mostly empty for common patterns.

### 12.1 Corrections and gates
- **Do not rank by `weakens_position` counts.** It is a secondary code on every tactical result (see 02 section 11), so its frequency is an artefact.
- **Count only confirmed tactics.** Forks, pins and discoveries are weakly confirmed today (13-36%, see 02 section 11.2). Insights on themes must wait for `tacticConfirmed` (02 W0) or use a stricter gate, otherwise the headline "you allow forks" would be mostly noise.
- **Rank by impact, not frequency.** Score = total CPL of the pattern's occurrences, damped by context (02 W9: errors at >= +6 or <= -6 count less). Frequency alone puts small, frequent inaccuracies on top.
- **Exclude low-quality games.** Use the `analysisQuality` helper (01 DQ-7): 6 games are at depth 6/12 and are excluded from aggregates by default.
- Sample-size rules stay as planned (pattern >= 5 occurrences in >= 3 games; trend >= 6 games), but raise the headline threshold to >= 8 occurrences in >= 4 games now that the data allows it.

### 12.2 Insights the data already supports (stored evals only, no further engine work)
| Insight | Data | Value on the corpus |
|---|---|---|
| Weakest phase | errors per 100 own moves by phase | middlegame 26.0, opening 21.7, endgame 13.6 |
| Early errors | ply of first inaccuracy or worse | median ply 12; 58% of games by ply 12 |
| Advantage conversion | games with eval >= +3 vs outcome | 45 of 53 won; 8 thrown, each with a turning move |
| Errors from a good position | position context of errors | 63% of errors at better or clearly winning |
| Result and accuracy | summary and headers | 47 W / 18 L / 1 D; accuracy about 82 (White 82.8, Black 80.7) |
| Plateau | accuracy over time | 81.2 (first half) vs 81.9 (second half): flat; show only if change exceeds a set threshold |
| Blunder rate | blunders per 100 own moves | 5.2 (errors 22.3 per 100) |

Colour split (82.8 vs 80.7) is below any sensible threshold: do not surface it as an insight.

### 12.3 Re-ordered MVP
1. **MVP-1 (can start after DQ-5 and DQ-7):** weakest phase, first-error timing, advantage conversion with turning-move examples, accuracy and result summary, blunder rate. All use stored data and do not depend on tactical labels.
2. **MVP-2 (after 02 W0 precision gate and W9):** top recurring tactical patterns, impact-ranked, confirmed only.
3. **MVP-3 (after 02 W3):** openings (needs the ECO table, since 51 of 66 games have no header), trends, and puzzles from confirmed missed tactics.

### 12.4 New items for this plan
- **I-1 Turning-point finder:** per game, the own move with the largest eval drop while ahead; link to `/analysis/:jobId?ply=N`.
- **I-2 "Where you give it away" insight:** share of errors made when ahead and their CPL cost, with the top examples.
- **I-3 Confidence labels:** show the sample size on each insight and downgrade wording when n is small; hide insights below thresholds instead of showing weak ones.
- **I-4 Insight regression test:** compute insights over fixtures (01 DQ-1) and pin the output, so rule changes show up as reviewed diffs.

## 13. Weakness lifecycle and progression (implemented 2026-12-20)

Idea from the owner: a weakness (for example "you allow forks") should appear when the games show it and disappear once recent games no longer do, so the list reacts as new games are uploaded. Implemented as a stateless recomputation, not a stored lifecycle.

- **No stored state.** `computeInsights` re-evaluates every pattern from the stored analyses on each request. Nothing needs invalidating when games are added, deleted or re-analysed.
- **Three windows per pattern:** all games (strict sample-size rules, defines whether a weakness exists), the last N games (default 5, `?recent=` clamps to 3-20) and the games before those (the baseline). Order is played date, then upload time (most games have no clock time, so same-day order is the upload order).
- **Statuses** on each weakness (`progress`): `recovered`, `improving`, `persistent`, `worsening`, `not_enough_data`, plus `emerging` for weaknesses only the recent games show. The response lists `insights` (still active), `recovered` and `emerging` separately, so a fix is shown rather than silently dropped.
- **Hysteresis against small samples.** A weakness is `recovered` only when it is clearly gone (`released`: for example the phase rate is below the other phases, the first-error share is at most half the trigger, no thrown games, no confirmed tactics), not merely under the trigger line; borderline cases show as `improving`. A 5-game window flipped the middlegame to "recovered" with a plain threshold while 10 games showed it persisting, which is what this guards against.
- **Rare tactics need expected events.** A tactic is only called recovered when the recent window should have shown at least 3 at the old rate; otherwise `not_enough_data`. Zero discovered attacks in 200 moves at 0.5 per 100 moves proves nothing.
- **Tactic vulnerabilities count confirmed tactics only.** `isTacticConfirmed` replays the stored `threatLine` (4 plies) from the position after the move and requires a loss of at least 2 pawns of material. This is engine-free and matches the precision proxy used in 02 section 11.2. On the owner's 66 games: 99 confirmed forks, about 3.8 per 100 moves.
- **Also returned:** summaries for all, recent and baseline games, and a per-game timeline (accuracy, errors and blunders per 100 moves, outcome, `recent` flag) for charting progression.

Known limits: windows of 5 games are noisy by nature and are labelled as such in each `progress.note`; the owner's idea of dropping a weakness after exactly n clean games is approximated by `recovered`, which is evidence-based rather than a fixed count. Not done: UI page, opening insights (needs an ECO table), puzzles.

### 13.1 Insights page (implemented 2026-12-20)
`/insights` (linked from the admin page) shows: an overview table (overall, before, last N, with the change from before), a per-game timeline chart with a measure toggle (errors, blunders, accuracy; one axis, one measure at a time), overall insight cards with status badges, a last-N-games table with every weakness side by side, the weaknesses that are new in the recent window, and the recovered list. `?recent=` and `?metric=` are kept in the address so a view can be linked. Example links open the game at the move (`/analysis/:jobId?ply=N`, supported by the viewer). The chart has a crosshair tooltip, keyboard-focusable dots and a table view. Files: `public/insights.html|css|js`, `insights-chart.js`, `insights-helpers.js` (unit-tested).

### 13.2 More insights (implemented 2026-12-20)
- **Missed tactics** (`missed:tactics`, `missed:mate`): share of tactic chances missed, with the engine's move and the tactic named in each example.
- **Piece that goes wrong** (`piece:*`): error rate per piece type against the other pieces pooled.
- **Where losses are decided** (`loss:*`): the first own move that took a lost game from level to clearly lost, by phase.
- **Breakdowns** (not weaknesses): results by opponent strength, bots versus people (the `Event` header decides, the name is only a fallback) and colour.
- **Game table:** one line per game with worst move, decisive mistake and tactics found and missed.
- Per-game facts are cached (the first request after a restart takes about 2.6 s for 66 games, later ones a few milliseconds); the key covers re-analysis, migration and player names.
