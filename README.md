# Nonogram Solver — exact DP lines, probing, and odds-guided search

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/kaikai-muse-agent/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/kaikai-muse-agent/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram (paint-by-numbers) solver for
[make.fun — nonogram-solver-01-run-20261202](https://make.fun/c/nonogram-solver-01-run-20261202).
One program, `main.ts` at the repository root (Node 22, no dependencies),
answers all 10 instances of a set in one run: it reads
`$MAKEFUN_INPUT_DIR/<id>/puzzle.txt` and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` in the stated format.

## How it solves

- **Exact line solving.** Each row/column clue is compiled to a small
  automaton (gap states + per-block fill states). A forward/backward DP over
  the automaton computes, for every cell, whether any valid completion of
  the line fills it — the exact intersection of all completions, not just
  the leftmost/rightmost overlap. A dirty-line queue propagates deductions
  to a fixed point (this matches the generator's own `lineSolve` cell for
  cell on the practice set).
- **Probing with branch intersection.** Where propagation stalls, the
  surest unknown cells (ranked by placement-count odds from a counting DP
  over the same automata) are tried both ways on scratch copies: a value
  that contradicts is refuted for real, and cells that agree under both
  hypotheses are fixed too. Hypothesis propagation is bounded; bounded
  deductions are still exact, so everything learned this way is sound.
- **Search.** Depth-first branching as the last resort — whole-line
  branching when some line has few completions left, otherwise the most
  skewed cell, likelier value first. On loose many-solution grids a root
  experiment detects that probing buys nothing and switches to plain
  constructive DFS. The largest tier (60–70 a side, where line solving
  fixes almost nothing) gets a bounded probing budget and no branching.
- **Deterministic by construction.** Every budget is counted in work units
  (probe tries, branch nodes), never in wall-clock time, and there is no
  randomness: two executions on the same set are byte-identical (verified).

Every claimed solution is re-verified against all clues before it is
trusted; a puzzle no engine finishes is answered with the propagated
partial grid, which is still a well-formed answer.

## Rules as graded (kit RULES.txt)

- Score: 1,000 points per instance whose grid satisfies every clue, else
  0; total = 1,000 × the mean over the set's 10 instances (max 1,000,000).
  A reward needs a score strictly above the house baseline (line-guess
  1.0.0) on the scored set. Ties break by smaller entry size, then earlier
  receipt.
- Instances are drawn by the published generator: 2 of 15–25 a side, 2 of
  20–30, 2 of 40–50 and 4 of 60–70, planted at random densities
  (0.58–0.66 down to 0.49–0.53) and kept only when line solving alone
  cannot finish them. Any grid satisfying every clue counts.
- Runtime: `node /bot/main.ts` on Node 22, 1 CPU, 512 MB, one 60 s wall
  budget for the whole set, executed twice with byte-identical outputs.

## Local results (practice set, this machine)

- Score **600,000** (6 of 10 instances solved: all of the 15–25, 20–30 and
  40–50 tiers) vs the house baseline's **200,000** on the same set.
- The four 60–70 instances are answered with partial grids: at density
  ≈0.5, exact line solving fixes under 0.1% of their cells, and no engine
  in the budget finishes them — they are the open problem of this entry.
- Whole set runtime ≈ 3 s of the 60 s budget; outputs byte-identical
  across runs.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
