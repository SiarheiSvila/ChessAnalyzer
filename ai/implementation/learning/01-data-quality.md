# Learning 01 — Data quality

Date: 2026-12-20
Workstream: 01 of 03 (01-data-quality, 02-better-coaching, 03-insights-feature)

## 1. Goal & motivation

The planned "learning" layer (cross-game insights, recurring mistakes) aggregates per-move data across many saved analyses. Today that data is not trustworthy enough to aggregate:

- CPL (centipawn loss) is dominated by mate-score artefacts, so any average CPL or "worst moves" ranking is noise.
- About half of all plies are flagged critical, so "critical moment" carries no signal.
- All stored files claim `analysisVersion: 1` although their shapes differ, so readers cannot know what fields exist.
- Nothing durable says which side is the owner, and the logic that does exist is duplicated and has a silent fallback.
- Fast-pass vs deep-pass disagreement is unmeasured.
- No regression tests pin the scoring or classification output, so changing thresholds is blind.

Goal: after this workstream every stored analysis has a single, versioned, documented schema. Move-level metrics are bounded and comparable. "Critical" is selective. "Me vs opponent" is resolved in one place. Behaviour is pinned by fixture tests.

## 2. Scope / non-goals

In scope: `Scoring`, `CriticalMoments`, the deep-pass selection in `GameAnalyzer`, DTO/schema and versioning, a migration/re-analysis script, a shared player resolver, a fast-vs-deep study script, fixture tests.

Non-goals:
- New coaching reason codes or explanations (02-better-coaching).
- Any aggregation, insight endpoint or UI (03-insights-feature).
- Changing the Stockfish integration, MultiPV, or the Elo estimation curve (`accuracyToEstimatedElo` in `analyze.controller.ts`, `accuracyToElo` in `public/admin.js`).
- A database. Storage stays one JSON per jobId.

## 3. Current state (verified against code and the 9 stored files)

Facts below were checked by reading the source and by scripting over `storage/local/analyses/*.json` (837 plies).

### 3.1 Mate scores and CPL
- `src/analysis/Scoring.ts`: `mateToCp(value) = sign * (100_000 - min(99,|n|) * 1_000)`. Mate in 1 is 99,000, mate in 23 is 77,000. `calculateCpl = max(0, round(bestAfter - actualAfter))`. `classifyMove` thresholds: <=10 Best, <=30 Excellent, <=60 Good, <=100 Inaccuracy, <=250 Mistake, else Blunder. `cplToAccuracy = 100*exp(-cpl/170)`, averaged per ply in `summarizeBySide`.
- A second, different mate mapping exists in `CoachingClassifier.scoreToCP` (private; `+-(50000 + n*1000)`, sign inverted relative to distance-to-mate: slower mates score higher). Two mappings is a latent inconsistency that 02 will hit.
- Confirmed: 50/837 moves have cpl > 1000 (46 involve a mate score in evalBefore/evalAfter); median cpl is 15, p90 is 476.
- Extra finding: a mate-in-5 to mate-in-4 change is a 1,000 cp "swing" and a 1,000 cp "loss" even though the mover is still winning. Of 113 moves labelled Blunder, 23 leave the mover with a forced mate and 16 more leave them at >= +300 cp. A "blunder" that keeps a won position is a false positive.
- `GameAnalyzer.analyzePly` stores `evalBestAfter` as `{ kind: 'cp', value }` with the legacy mate-encoded number (130 of 837 are >= 90,000). The mate information in the best-line eval is lost on disk. `evalBefore` / `evalAfter` do keep `kind`.
- Accuracy is saturating (a 98,000 loss and a 600 loss both give about 0), so side accuracy barely moves under a cap. Averages of raw CPL, rankings and "worst move" lists are what break.

### 3.2 Critical moments
- `src/analysis/CriticalMoments.ts` (37 lines): critical if `|afterCp - beforeCp| >= 150` (`large_eval_swing`), or `cpl >= 200` (`high_centipawn_loss`), or either eval is a mate (`mate_score_transition`).
- Confirmed: 444/837 plies (53%) are critical; `summary.criticalMoments` per game ranges 12 to 83 (83 of 141 plies in the worst game).
- Finding correction: `mate_score_transition` fires on 156 plies, but only 3 of them have it as the sole reason. So over-triggering of this reason alone inflates the count little. The bulk is `large_eval_swing`: 288 of 681 plies with no mate score at all are critical.
- Root cause of the swing flag (hypothesis, to be confirmed in item 2): swing is `|abs|` of `evalAfter - evalBefore`, so it also fires when the mover improves, and when the two independent searches (`fenBefore`, `fenAfter`) disagree. 220 flagged-swing plies have cpl <= 30, i.e. the move was essentially best (84 of those involve a mate score, 136 do not).
- Deep pass: `GameAnalyzer.analyzePgn` re-analyses plies where `move.isCritical || move.cpl >= criticalCplThreshold` (default 120), at `deepDepth` (default `min(depth+6, 22)`). 455/837 plies (54%) are eligible, so the "deep" pass currently re-searches over half of the game. `settings.deepReanalyzedPlies` ranged 12 to 84 per game. Changing criticality directly changes runtime.
- The deep pass overwrites the fast-pass move in `moves[]`; the fast-pass values are not kept anywhere.

### 3.3 Schema and versioning
- `AnalysisJobManager.runJob` hard-codes `analysisVersion: 1` (also asserted in `tests/unit/AnalysisJobManager.test.ts:160`). `LocalAnalysisResultStore.isPersistedAnalysisRecord` only checks that `analysisVersion` is a number and `result` is an object, so any shape passes.
- Confirmed drift, all version 1: `dbcb61fe-...` has no `gamePhase` on moves and no `summary.phases`; `57a91598-...` has no `WhiteElo`/`BlackElo` (and no ECO/Termination) headers. `RawAnalysisResult` types `gamePhase` and `summary.phases` as required, so types and files disagree.
- Settings: stored `depth` 10 / `deepDepth` 16 on all files (UI default is 10 in `public/index.html`; `GameAnalyzer` default is 12). `settings` does not record thresholds, mate cap, or engine version.
- `pgn` is stored in every file (`result.pgn`), so full re-analysis from the file is possible.
- Existing DTOs: `src/analysis/dto/AnalysisResult.ts`, `src/analysis/dto/CoachingExplanation.ts`. Some files carry `coaching` on moves (`enableCoaching`), others do not; it is optional in the type.
- `detectGamePhase` and `summarizePhaseAccuracy` are private methods on `GameAnalyzer`, so a migration cannot reuse them.

### 3.4 Player identity (partly already implemented)
- Finding correction: identity is not entirely missing. `ADMIN_PLAYER_NAME` (single name, env or `?player=` query) is used in `analyze.controller.ts` by `resolveViewerPreference` (viewer/board orientation) and, as separate inline code, in `getAdminGames` (myColor, myAccuracy, estimated Elo).
- Gaps: only one username; two duplicated implementations; `getAdminGames` falls back to white when nothing matches and when both match; if the env is empty it infers "the most frequent name across all games"; nothing is persisted or exposed as a reusable function for the insights layer. The owner `sergei1506` is white in 8 of 9 games (black in `ee5f9e2a`), confirmed.

### 3.5 Tests
- Unit: `Scoring.test.ts`, `CriticalMoments.test.ts` (hand-built inputs, no real data), `GameAnalyzer.deepPass.test.ts` (stubbed evaluator), `LocalAnalysisResultStore.test.ts`. Integration: `CoachingClassifier.fixture.test.ts` uses `pgns/example1.pgn` with a live Stockfish and is skipped without `STOCKFISH_PATH`.
- No test reads a stored analysis, and none pins label/critical/summary output. `tests/` has no fixtures directory. Runner is `tsx --test` (node:test).

## 4. Work items

Numbering is the recommended implementation order within the workstream (see section 5).

### DQ-1 Fixture harness and golden regression tests (item 6)
Description: A deterministic, engine-free test harness that loads saved analyses and pins derived outputs (labels, cpl, critical flags, summary, phases). Must exist before DQ-2/DQ-3 change behaviour, so each change shows up as a reviewed fixture diff.

Files:
- New `tests/fixtures/analyses/<name>.json` (3 to 4 anonymised copies; see decisions below).
- New `tests/fixtures/golden/<name>.rescore.json` (expected derived output).
- New `tests/helpers/loadFixture.ts`.
- New `tests/unit/Analysis.fixture.test.ts`.
- New `src/analysis/Rescore.ts` (see DQ-2: a pure "recompute derived fields from stored evals" function; this is the thing being pinned).

Approach:
- Pick fixtures to cover shapes: `236c1184` (141 plies, 83 critical, heavy mate), `ee5f9e2a` (owner is black), `dbcb61fe` (legacy: no phases), `57a91598` (legacy: no Elo headers). Keep them small by dropping `pv`, `coaching`, and trimming `result.pgn` only if needed (decision: keep full moves, strip `pv`).
- Anonymise: replace White/Black/Site/Link/UTCDate-identifying headers with stable fake names, but keep a configurable "me" name in fixtures (e.g. `TestUser`) so DQ-4 tests can use them. Do not commit real opponent usernames or the owner's username.
- Golden files are produced by a script flag (`UPDATE_GOLDEN=1`) and reviewed in the diff; never auto-updated in the normal test run.
- The pinned function takes stored moves only (evalBefore, evalAfter, evalBestAfter, color, fens) and returns cpl, label, isCritical, reasons, per-side summary, phases. No Stockfish.

Acceptance criteria:
- `npm test` runs the fixture tests with no engine and no network.
- A deliberate change to a threshold in `Scoring.ts` or `CriticalMoments.ts` fails the fixture test with a readable diff.
- Fixtures contain no real third-party usernames.

Tests: the harness itself is the test; add one test asserting that every golden entry round-trips through the loader and that fixtures validate against the schema from DQ-3 (once available).

### DQ-2 Mate-score normalisation and re-based CPL (item 1)
Description: Make CPL bounded and meaningful across the cp/mate boundary, keep the raw mate data, and stop calling "still winning" moves blunders.

Files: `src/analysis/Scoring.ts`, `src/analysis/GameAnalyzer.ts` (`analyzePly`), `src/analysis/CoachingClassifier.ts` (`scoreToCP`, replace with shared function), `src/analysis/dto/AnalysisResult.ts`, `tests/unit/Scoring.test.ts`.

Approach:
1. Introduce one shared conversion in `Scoring.ts`, e.g. `scoreToBoundedCp(score, capCp = MATE_CAP_CP)`. Proposed: mate for the mover maps to `+-(MATE_CAP_CP - min(n, 20))` with `MATE_CAP_CP = 1000` (so the whole mate range is within about 980..999, i.e. "won/lost", distance information stays monotonic but tiny). Real cp scores are also clamped to +-`CP_CLAMP` (proposed 1000). Keep `scoreToCp` (unbounded, legacy mapping) exported but mark deprecated, since `Rescore` needs it to decode v1 data.
2. Win-probability-aware CPL (recommended, simple): compute CPL on a saturating scale so that going from +900 to +600 is not a blunder. Option A, plain clamp at 1000 (minimal change). Option B, convert both sides with a logistic win-percent (`wp = 50 + 50*(2/(1+exp(-0.00368208*cp)) - 1)`) and derive CPL = f(wp loss). B changes all thresholds; A keeps `classifyMove` thresholds valid. Decision proposed: A now, document B as a follow-up (see open questions). Under A, mate-in-5 to mate-in-4 gives cpl 1 to 20, not 1000, and the 23 "still winning by mate" blunders disappear.
3. Cap CPL itself at a ceiling (proposed 1000) as a defensive bound and store the raw bounded evals unchanged.
4. Stop discarding mate info: change `evalBestAfter` to preserve `kind` (store the engine's score for the best-line position from the mover's view, negated correctly for mates) instead of `{kind:'cp', legacyEncodedValue}`. This is a type-compatible change (`UciScore`).
5. Remove the duplicate mapping in `CoachingClassifier.scoreToCP` by calling the shared function. Tell 02 about it (do not change classifier logic here beyond the import; its fixture test must still pass).
6. Re-derive `classifyMove` thresholds only if the fixture diff from DQ-1 shows unintended label shifts; default is to leave 10/30/60/100/250 unchanged.

Acceptance criteria:
- On the 9 stored analyses re-scored with the new rules: no move has cpl > 1000; mean CPL per game is within the same order as median-driven expectation (record before/after in the PR description); no Blunder remains where `evalAfter` is a forced mate for the mover.
- Side accuracy changes by less than ~2 points per game on non-mate-heavy games (report the table; large changes must be explained).
- Raw mate info is available on disk for before, after and best-after.
- `Scoring.test.ts` gains cases: mate to mate same sign, mate to cp, cp to mate against mover, mate in 1 vs mate in 23, clamp boundaries, `calculateCpl` ceiling.

Tests: unit (Scoring), fixture golden update from DQ-1 reviewed by the owner.

### DQ-3 Critical-moment redefinition and deep-pass selection (item 2)
Description: Make "critical" rare and meaningful (target about 10 to 20% of plies, with a hard per-game top-N), and decouple "critical" (a user-facing concept) from "worth re-searching deeper" (a cost concept).

Files: `src/analysis/CriticalMoments.ts`, `src/analysis/GameAnalyzer.ts` (`analyzePgn` deep selection, `summary.criticalMoments`), `src/analysis/dto/AnalysisResult.ts`, `tests/unit/CriticalMoments.test.ts`, `tests/unit/GameAnalyzer.deepPass.test.ts`.

Approach:
1. First run a diagnosis script (offline, over stored files) that explains why 136 non-mate plies with cpl <= 30 are flagged `large_eval_swing`. Candidate causes: absolute value counting improvements; two independent searches disagreeing; fast depth 10 noise. Record findings in the PR.
2. Proposed new rules (computed on bounded cp from DQ-2):
   - Use signed deterioration for the mover (`before - after`), not `abs`.
   - `large_eval_swing`: deterioration >= 150 and the position is still decisive-relevant: not both before and after beyond +-600 cp or mate-for-same-side (a won game staying won, or a lost game staying lost, is not a moment).
   - `high_centipawn_loss`: cpl >= 200 (unchanged), but only after DQ-2 bounding.
   - `mate_score_transition`: only when the evaluation class changes (for example no-mate to mate against the mover, mate for the mover lost, or mate side flips). Not when mate stays on the same side. Not when `evalBefore` is already mate against the mover (already mated, 2 such plies in the data).
   - Optional new `swing_to_decisive` is out of scope.
3. Add a per-game ranking: `criticalRank` (1..N by severity = max(cpl, swing)) and mark only the top N (proposed `max(3, round(0.12 * plies))`, cap 12) as `isCritical`; keep the rule-based flag as `criticalReasons`, so readers can still see why. Open question O-2 covers whether `isCritical` should mean the ranked set.
4. Deep pass: introduce a separate predicate `shouldDeepReanalyse(move)` in `GameAnalyzer` = candidate set from fast pass (rule-flagged OR `cpl >= criticalCplThreshold`), then bounded by `maxDeepPlies` option (default proposed 25% of plies, sorted by severity). Record `settings.deepReanalyzedPlies` as today and add `settings.deepSelection` describing the rule. Expected effect: deep-pass work falls from 54% to <= 25% of plies; document the runtime delta (use `phase6` performance test numbers as baseline).
5. After deep re-analysis, recompute `isCritical`/rank over the final moves (criticality computed once from fast values would be stale). Keep this a final pass in `analyzePgn`, then `summary.criticalMoments` = count of final flags.

Acceptance criteria:
- On the 9 stored analyses re-scored: critical share per game between 8% and 25% of plies (report table); `mate_score_transition` no longer present when mate stays on the same side.
- Deep pass re-analyses <= `maxDeepPlies`; existing deep-pass unit test updated, plus a new test that deep selection respects the bound and re-derives criticality after deep results.
- Moves with true big errors (cpl >= 250) stay flagged in at least 95% of cases (check against the 113 current Blunders) except where the ranking bound removes lowest-severity ones; list any exceptions.

Tests: update/add cases in `CriticalMoments.test.ts` (same-side mate, already mated, improvement not flagged, decisive-to-decisive); fixture goldens; deep-pass stub test.

### DQ-4 Schema formalisation, version bump, tolerant readers, migration (item 3)
Description: One explicit schema, a real version number, readers that tolerate optional/old fields, and a script that upgrades or re-runs old files.

Files: `src/analysis/dto/AnalysisResult.ts` (types), new `src/analysis/dto/schema.ts` (`CURRENT_ANALYSIS_VERSION`, runtime validator, `normalizeRecord`), `src/storage/LocalAnalysisResultStore.ts` (validation and tolerant read), `src/storage/AnalysisResultStore.ts`, `src/jobs/AnalysisJobManager.ts` (use the constant), new `src/scripts/migrate-analyses.ts`, `package.json` (script `analyses:migrate`), `tests/unit/LocalAnalysisResultStore.test.ts`, new `tests/unit/Migration.test.ts`, `tests/unit/AnalysisJobManager.test.ts:160`.

Approach:
1. Version policy: `analysisVersion = 2` introduced with DQ-2/DQ-3 (scoring or criticality changed). Written by `AnalysisJobManager` from `CURRENT_ANALYSIS_VERSION`. Document in the types what v1 (legacy, heterogeneous) and v2 contain. Next bump rule: any change that alters derived fields (cpl/label/critical/summary) or required fields.
2. Types: add `result.settings.scoring` (`mateCapCp`, `cpClamp`, thresholds, critical rule id), `result.settings.engine?` (name/version if available), `criticalRank?`, preserved mate `evalBestAfter`. Optional fields in v1 (`gamePhase`, `summary.phases`, `WhiteElo`, ECO, Termination) are modelled as optional in a `LegacyAnalysisResultV1` type; `RawAnalysisResult` (v2) stays strict.
3. Validator: lightweight hand-written checks (no new dependency) for required v2 fields; `LocalAnalysisResultStore.getByJobId` returns raw record, and a new `readNormalized()` (or a pure `normalizeRecord(record)` used by controllers and the insights layer) upgrades v1 in memory: backfill `gamePhase` and `summary.phases` via a new exported `detectGamePhase` / `summarizePhaseAccuracy` extracted from `GameAnalyzer` into `src/analysis/GamePhase.ts`; leave missing headers undefined. Readers (`getAdminGames`, `resolveViewerPreference`, UI) must treat Elo/ECO/Termination as optional (check `normalizeElo` handles undefined; it is already called on possibly-missing headers).
4. Migration script `src/scripts/migrate-analyses.ts` with modes:
   - `--mode rescore` (default, no engine): for each file, decode legacy mate encoding of `evalBestAfter` (rule: `|value| >= 10000 && value % 1000 === 0` means mate in `(100000-|value|)/1000`; the data has real cp up to about 7,200 and mates up to 23, so this separation holds, and it is asserted by a test over the fixtures), recompute cpl/label/critical/summary/phases with the DQ-2/3 code, set `analysisVersion` 2, `migratedFrom: 1`, `migratedAt`. Deep-pass-dependent fields are not changed.
   - `--mode reanalyze` (needs `STOCKFISH_PATH`): re-run `GameAnalyzer.analyzePgn` from `result.pgn` with the settings stored in the file (depth, deepDepth), same jobId and timestamps preserved, `reanalyzedAt` set.
   - Flags: `--dir`, `--dry-run` (default on first run, prints diff summary), `--backup` (default: copy to `storage/local/analyses/.backup-v1/`), `--only <jobId>`.
   - Atomic writes reuse the store's temp-file + rename (use `LocalAnalysisResultStore.save`).
   - Idempotent: skips files already at the current version.
5. Never loses data: if a file fails validation, report and continue; never delete.

Acceptance criteria:
- After `--mode rescore` all 9 files are `analysisVersion: 2` and pass the v2 validator; the two legacy files have phases and gamePhase populated (identical to what `GameAnalyzer` would compute).
- Running twice changes nothing. `--dry-run` writes nothing.
- A v1 file is still readable by the API without migration (tolerant reader), and `GET /api/analyze/:jobId/result` returns the same shape as today for old files plus normalised optional fields.
- `AnalysisJobManager` test expects `CURRENT_ANALYSIS_VERSION`.

Tests: unit tests for decode rule, `normalizeRecord` on legacy fixtures (from DQ-1), idempotency using a temp dir; `LocalAnalysisResultStore` test for a corrupt/partial record; reanalyze mode is smoke-tested manually (needs Stockfish), documented in the PR.

### DQ-5 Shared player resolution (item 4)
Description: One function decides "which side is me" for a game, used by the viewer, admin list and the future insights layer.

Files: new `src/analysis/PlayerIdentity.ts`, `src/app/controllers/analyze.controller.ts` (replace `resolveViewerPreference` and the inline logic in `getAdminGames`; keep `?player=` override), `src/app/server.ts` or a small `src/shared/config.ts` (parse env), `README.md` and `docs/project-spec-for-ai.md` (env docs), new `tests/unit/PlayerIdentity.test.ts`.

Approach:
- Config: keep `ADMIN_PLAYER_NAME` (backward compatible) and add `PLAYER_NAMES` (comma-separated aliases, e.g. `sergei1506,sergei1506_lichess`). Parsed once; trimmed, lowercased for comparison, empty entries dropped.
- `resolvePlayerSide(headers, aliases): { side: 'white'|'black'|'unknown'; matchedName?: string; reason: 'white_match'|'black_match'|'both_match'|'no_match'|'no_config' }`. Case-insensitive, trims whitespace, uses `normalizeName` equivalent. `both_match` and `no_match` return `unknown` instead of defaulting to white.
- Fallback behaviour: callers choose. Admin list and viewer: `unknown` falls back to the existing white-perspective display (no behaviour change) but marks `identified: false`. Insights layer (03) must exclude `unknown` games from "my" aggregates rather than guess. The "most frequent name across games" inference in `getAdminGames` is kept only as an explicit, labelled fallback when no config is set (`reason: 'inferred'`), not for insights.
- Persisted vs derived: derive at read time (config can change; no migration needed). Open question O-3 covers whether to also snapshot it in `result.game`.

Acceptance criteria:
- Both controller code paths call the same function; no duplicated matching logic remains.
- Case-insensitivity, whitespace, multiple aliases, both-sides match, no match, and empty config are covered.
- Existing `Admin.games.integration.test.ts` and viewer tests pass unchanged; owner `sergei1506` resolves to white in 8 fixtures and black in 1.

Tests: unit tests for all reason codes; one integration assertion that `/admin` list marks `unknown` games.

### DQ-6 Fast-pass vs deep-pass accuracy study (item 5)
Description: Measure how much fast-pass results differ from deep results to decide whether depth 10/16 or thresholds need tuning. This is a study, not a behavioural change.

Files: new `src/scripts/depth-study.ts`, `package.json` (`study:depth`), output only to stdout and an optional `storage/local/studies/depth-study-<date>.json` (gitignored; check `.gitignore` covers `storage/local`).

Approach:
- For N stored games (default all 9), re-run each ply at depth 10 and 16 (and optionally 20 as a reference) via `PositionEvaluator`, with the post-DQ-2 scoring. Needs `STOCKFISH_PATH`.
- Metrics per game and total: label changes (confusion matrix 6x6 fast vs deep), count of changes across the Mistake/Blunder boundary, mean absolute CPL difference, critical flag agreement, share of changed labels among plies that the current rule would not deep-reanalyse (this is the false-negative risk: the current deep pass only re-checks plies flagged by the fast pass, so mislabelled-but-unflagged plies are never corrected), and wall time per depth.
- Recommend: keep, or raise fast depth, or lower the `criticalCplThreshold` (120) so more suspect plies get the deep pass.
- Because the deep pass overwrites fast results, this script is the only way to compare; as a cheap by-product DQ-4 may optionally store `fastCpl`/`fastLabel` on deep-reanalysed moves (open question O-4).

Acceptance criteria:
- Script runs end to end on the 9 games and prints the confusion matrix and the recommendation numbers; results summarised in the PR description (not a committed doc).
- Decision recorded: depths/thresholds unchanged or a follow-up change proposed.

Tests: unit test for the pure comparison/aggregation helper (confusion matrix) with synthetic inputs; the engine run itself is a manual script.

## 5. Ordering & dependencies

1. DQ-1 (fixtures and rescore harness) first, because it defines the pure rescore function and makes DQ-2/3 reviewable.
2. DQ-2 (mate normalisation) next; DQ-3 depends on it (bounded cp inputs).
3. DQ-3 (critical moments, deep selection).
4. DQ-4 (schema/version/migration) after DQ-2/3 so one version bump (v2) covers both and the migration applies the final rules. The type/validator part (`schema.ts`, tolerant reader, `GamePhase.ts` extraction) can start in parallel with DQ-2.
5. DQ-5 (player identity) is independent; can run in parallel with DQ-2/3. It needs DQ-1 fixtures only for tests.
6. DQ-6 (study) after DQ-2 (needs final scoring); can run alongside DQ-3/4. Its outcome may add one small follow-up change.

Blocking relationships:
- Blocks 02-better-coaching: DQ-2 (shared mate mapping, bounded CPL; coaching uses `scoreGapCp` and mate-in-N), DQ-3 (which plies are critical and therefore explained/shown), DQ-4 (schema/version for any new coaching fields, tolerant reads of old `coaching`).
- Blocks 03-insights-feature: DQ-2 (aggregable CPL), DQ-3 (selective critical moments), DQ-4 (versioned schema and normalised reader, otherwise aggregation needs per-file special cases), DQ-5 (reliable "me" side; `unknown` games excluded).
- Does not block either: DQ-1 (supporting, but 02/03 should reuse the fixtures), DQ-6 (informational unless it triggers a depth change, which would require a re-run before 03 relies on long-term comparisons).

## 6. Risks & open questions

Risks:
- Re-scoring changes historical numbers (accuracy, labels, critical counts) shown in the admin UI and the accuracy-to-Elo estimate. Mitigation: before/after tables in the PR, backups in the migration, golden diffs reviewed by the owner.
- Fast/deep mixing: stored evals come from different depths per ply (deep only on selected plies), so rescore mode cannot fix depth noise; only `reanalyze` can.
- Tightening critical moments reduces deep-pass coverage; if the fast pass misses a real error it is never rechecked (quantified by DQ-6).
- Inverting the legacy mate encoding for `evalBestAfter` is a heuristic. Guarded by the `>= 10000 && % 1000 === 0` rule and a fixture assertion, but a real cp of exactly 10,000+ multiple-of-1000 would be misread (not seen; max real cp in data is about 7,200).
- Fixtures: even anonymised, chess games are real; keep them few and strip identifying headers.

Open questions (owner decisions):
- O-1 CPL scale: plain clamp at 1000 cp with unchanged thresholds (proposed), or win-probability-based loss (more correct, retunes all labels and the Elo curve)?
- O-2 Meaning of `isCritical`: all rule-flagged plies, or only the top-N per game (proposed, with the rule flags retained in `criticalReasons`)? And what N / percentage?
- O-3 Persist the resolved side in the analysis (`result.game.me`) or derive at read time only (proposed)? Do other chess platform usernames (chess.com vs lichess) need to be supported via aliases (proposed: yes, `PLAYER_NAMES`)?
- O-4 Store fast-pass snapshot (`fastCpl`, `fastLabel`) on deep-reanalysed plies to allow permanent fast-vs-deep stats, at about 2 small fields per deep ply?
- O-5 Re-analyse the 9 existing games after DQ-2/3 (consistent depth, about the same runtime as the first run) or just rescore in place?
- O-6 Which 3 to 4 games become committed fixtures, and is it acceptable to commit anonymised versions of them?

## 7. Definition of done

- `Scoring` produces bounded CPL; no ply has cpl > 1000; raw mate scores preserved for before, after and best-after; one shared score conversion used by both Scoring and CoachingClassifier.
- Critical share per game is within the agreed target (8 to 25% unless the owner chooses otherwise); deep-pass selection is bounded and re-derives criticality after the deep pass.
- `analysisVersion` is 2 for new analyses, a documented schema and runtime validator exist, v1 files load through a tolerant reader, and `migrate-analyses` upgraded the 9 stored files (with backups, idempotent).
- A single `PlayerIdentity` resolver is used by all call sites, supports multiple aliases, reports `unknown` explicitly, and is documented in README and `docs/project-spec-for-ai.md`.
- Depth study run and its recommendation recorded in the PR.
- Fixture-based golden tests run in `npm test` without an engine; `npm run typecheck` and the full test suite are green.
- Handover note to 02 and 03 listing: the shared score function, the final critical semantics, the schema module and `normalizeRecord`, and the identity resolver API.

## 8. Status and refinements (2026-12-20, after DQ-0..4 and a 66-game corpus)

### 8.1 Done (branch `feature/learning-insights`)
- DQ-0 Black `evalBefore` sign fix. DQ-2 bounded mate/cp scoring (cp clamp 1000, mates 1000..1019, CPL ceiling 1000), shared with `CoachingClassifier`, `evalBestAfter` keeps its mate kind.
- DQ-3 critical rules (signed deterioration, decisive-stays-decisive ignored, mate only when the mate situation changes). Top-N ranking (O-2) was not needed: critical share is 11.4% of plies across 66 games (target 8-25%). Deep pass capped at 25% of plies (`maxDeepPlies`).
- DQ-4 `analysisVersion` 2, `settings.scoring`, tolerant reader (`upgradeRecord` applied in `LocalAnalysisResultStore` reads), `npm run analyses:migrate` (dry run by default, `--write` backs up to `.backup-v1/`). All 66 stored files are v2.
- Also: persist-before-complete race in `AnalysisJobManager` fixed. Rescore module and report script (`analyses:rescore-report`).
- Decisions taken: clamp not win-probability (O-1), rescore not re-analyse (O-5), derive the player side at read time (O-3), no fast-pass snapshot (O-4).

### 8.2 Corpus findings that change priorities
1. Data is clean: 66 games, 5,214 plies, no duplicate `Link`, no NaN, no missing coaching, no `0000` best moves.
2. **Depth is mixed**: 60 games at depth 10/16 and 6 at 6/12. An uncommitted working-tree edit changes the `GameAnalyzer` default depth from 12 to 6, so more depth-6 games will appear. Depth-6 labels are the least trustworthy data we have.
3. **ECO is absent in 51 of 66 games** (the header is not exported for bot games), so opening insights cannot rely on the header (see 02 W3).
4. No PGN carries `[%clk]` (0 of 66).

### 8.3 Remaining work, in priority order
- **DQ-5 Player identity** (unchanged, still required; the owner is in all 66 games, as White in 25 and Black in 41, so the resolver must be reliable for both colours).
- **DQ-7 Depth as a first-class attribute (new).** Store and expose `settings.depth`/`deepDepth` (already stored) and add a shared `analysisQuality(record)` helper: `ok` when depth >= 10, `low` otherwise. Insights exclude `low` games from aggregates by default and list them as "re-analyse at higher depth". Decide with the owner whether to restore the default depth to >= 10 (the uncommitted edit lowers it to 6; the UI default in `public/index.html` is 10). Add a `reanalyze` mode to the migration script so the 6 low-depth games can be re-run from their stored PGN with Stockfish.
- **DQ-6 Fast-vs-deep study** (unchanged; now also answers "how wrong is depth 6?").
- **DQ-8 Import hygiene (new, small).** De-duplicate by PGN `Link` (or a hash of the moves) when importing so a game analysed twice does not count twice in aggregates. No duplicates exist today.
- **DQ-1 Fixtures.** Pick fixtures from the 66-game corpus: one mate-heavy, one Black win, one loss, one depth-6, one legacy (migrated) file.
