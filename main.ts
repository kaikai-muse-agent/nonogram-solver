// Nonogram solver: exact DP line solving + constraint propagation, then
// probing with branch-intersection, then depth-first search guided by
// placement-count odds. Deterministic by construction: every budget is
// counted in work units (line solves, probe tries, branch nodes), never in
// wall-clock time, and no randomness is used, so two executions on the same
// set produce byte-identical output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Cell values: 0 unknown, 1 filled, 2 empty.

// ---------------------------------------------------------------------------
// Line automaton. For a clue (block lengths b0..b{k-1}) the states are:
//   gap states 0..k  (state j: blocks before j placed, separator before block j
//                     already consumed; state k: all blocks placed)
//   fill states for each block j and offset r=1..bj, laid out after the gaps.
// nextF/nextE give the state after reading a filled/empty cell, -1 if impossible.
// ---------------------------------------------------------------------------
function buildAutomaton(clue) {
  const k = clue.length;
  const prefix = [0];
  for (let j = 0; j < k; j++) prefix.push(prefix[j] + clue[j]);
  const S = k + 1 + prefix[k];
  const nF = new Int32Array(S).fill(-1);
  const nE = new Int32Array(S).fill(-1);
  for (let j = 0; j <= k; j++) {
    nE[j] = j;
    if (j < k) nF[j] = k + 1 + prefix[j];
  }
  for (let j = 0; j < k; j++) {
    for (let r = 1; r <= clue[j]; r++) {
      const s = k + 1 + prefix[j] + (r - 1);
      if (r < clue[j]) nF[s] = s + 1;
      else nE[s] = j + 1;
    }
  }
  const accept = new Uint8Array(S);
  accept[k] = 1;
  if (k > 0) accept[k + prefix[k]] = 1; // line may end right at the last block's end
  return { S, nF, nE, accept };
}

const autCache = new Map();
function automaton(clue) {
  const key = clue.join(',');
  let a = autCache.get(key);
  if (!a) {
    a = buildAutomaton(clue);
    autCache.set(key, a);
  }
  return a;
}

// ---------------------------------------------------------------------------
// Exact line deduction. F and B are flat scratch buffers of (n+1)*S entries.
// Forward pass: F[i*S+s] = state s reachable after i cells.
// Backward pass: B[i*S+s] = the rest of the line can be completed from s at i.
// A cell is forced when every surviving path agrees on it. Returns the number
// of newly fixed cells, or -1 on contradiction. `cells` is updated in place.
// ---------------------------------------------------------------------------
function lineDeduce(cells, n, aut, F, B) {
  const { S, nF, nE, accept } = aut;
  F.fill(0, 0, (n + 1) * S);
  B.fill(0, 0, (n + 1) * S);
  F[0] = 1;
  for (let i = 0; i < n; i++) {
    const v = cells[i];
    const fi = i * S, fj = fi + S;
    for (let s = 0; s < S; s++) {
      if (!F[fi + s]) continue;
      if (v !== 2 && nF[s] >= 0) F[fj + nF[s]] = 1;
      if (v !== 1 && nE[s] >= 0) F[fj + nE[s]] = 1;
    }
  }
  for (let s = 0; s < S; s++) B[n * S + s] = accept[s];
  for (let i = n - 1; i >= 0; i--) {
    const v = cells[i];
    const bi = i * S, bj = bi + S;
    for (let s = 0; s < S; s++) {
      let ok = 0;
      if (v !== 2 && nF[s] >= 0 && B[bj + nF[s]]) ok = 1;
      if (!ok && v !== 1 && nE[s] >= 0 && B[bj + nE[s]]) ok = 1;
      B[bi + s] = ok;
    }
  }
  if (!B[0]) return -1;
  let changed = 0;
  for (let i = 0; i < n; i++) {
    if (cells[i] !== 0) continue;
    const fi = i * S, fj = fi + S;
    let canF = 0, canE = 0;
    for (let s = 0; s < S; s++) {
      if (!F[fi + s]) continue;
      if (nF[s] >= 0 && B[fj + nF[s]]) canF = 1;
      if (nE[s] >= 0 && B[fj + nE[s]]) canE = 1;
      if (canF && canE) break;
    }
    if (canF && !canE) { cells[i] = 1; changed++; }
    else if (canE && !canF) { cells[i] = 2; changed++; }
    else if (!canF && !canE) return -1;
  }
  return changed;
}

// Placement counting over the same automaton: fills[i] becomes the number of
// valid completions of this line in which cell i is filled, and the return is
// the total number of completions (0 = contradiction). Counts are plain
// doubles; only their ratios are used, as branching odds.
function lineCounts(cells, n, aut, F, B, fills) {
  const { S, nF, nE, accept } = aut;
  F.fill(0, 0, (n + 1) * S);
  B.fill(0, 0, (n + 1) * S);
  F[0] = 1;
  for (let i = 0; i < n; i++) {
    const v = cells[i];
    const fi = i * S, fj = fi + S;
    for (let s = 0; s < S; s++) {
      const w = F[fi + s];
      if (!w) continue;
      if (v !== 2 && nF[s] >= 0) F[fj + nF[s]] += w;
      if (v !== 1 && nE[s] >= 0) F[fj + nE[s]] += w;
    }
  }
  for (let s = 0; s < S; s++) B[n * S + s] = accept[s];
  for (let i = n - 1; i >= 0; i--) {
    const v = cells[i];
    const bi = i * S, bj = bi + S;
    for (let s = 0; s < S; s++) {
      let sum = 0;
      if (v !== 2 && nF[s] >= 0) sum += B[bj + nF[s]];
      if (v !== 1 && nE[s] >= 0) sum += B[bj + nE[s]];
      B[bi + s] = sum;
    }
  }
  const total = B[0];
  for (let i = 0; i < n; i++) {
    const fi = i * S, fj = fi + S;
    let f = 0;
    for (let s = 0; s < S; s++) {
      const w = F[fi + s];
      if (w && nF[s] >= 0) f += w * B[fj + nF[s]];
    }
    fills[i] = f;
  }
  return total;
}

// ---------------------------------------------------------------------------
// A puzzle: dimensions, row/column clues, per-line automata, scratch buffers.
// ---------------------------------------------------------------------------
function makePuzzle(W, H, rowClues, colClues) {
  const rowAut = rowClues.map(automaton);
  const colAut = colClues.map(automaton);
  let maxS = 0;
  const maxN = Math.max(W, H);
  for (const a of rowAut.concat(colAut)) maxS = Math.max(maxS, a.S);
  return {
    W, H, rowClues, colClues, rowAut, colAut,
    FB: new Uint8Array((maxN + 1) * maxS),
    BB: new Uint8Array((maxN + 1) * maxS),
    FC: new Float64Array((maxN + 1) * maxS),
    BC: new Float64Array((maxN + 1) * maxS),
    line: new Int8Array(maxN),
    fills: new Float64Array(maxN),
  };
}

// Extract line `li` (rows 0..H-1, then columns) of `grid` into P.line.
function extractLine(P, grid, li) {
  const { W, H, line } = P;
  if (li < H) {
    const base = li * W;
    for (let x = 0; x < W; x++) line[x] = grid[base + x];
    return W;
  }
  const c = li - H;
  for (let y = 0; y < H; y++) line[y] = grid[y * W + c];
  return H;
}

// Write P.line back into `grid`; returns the flat indices of cells that changed.
function depositLine(P, grid, li, n, changedOut) {
  const { W, H, line } = P;
  changedOut.length = 0;
  if (li < H) {
    const base = li * W;
    for (let x = 0; x < W; x++) {
      const idx = base + x;
      if (grid[idx] !== line[x]) { grid[idx] = line[x]; changedOut.push(idx); }
    }
  } else {
    const c = li - H;
    for (let y = 0; y < H; y++) {
      const idx = y * W + c;
      if (grid[idx] !== line[y]) { grid[idx] = line[y]; changedOut.push(idx); }
    }
  }
  return changedOut;
}

// Constraint propagation with a dirty-line queue. `seed` lists lines to start
// with (null = every line). Returns -1 on contradiction, else the number of
// cells this call fixed. `maxPops` bounds how many lines get deduced; a
// bounded run is incomplete but every deduction it makes is still exact, so
// contradictions and forced cells found under it are sound — probing uses
// bounded runs on its hypotheses, the real grid always gets full runs.
function propagate(P, grid, seed, maxPops) {
  const { W, H } = P;
  const total = H + W;
  const inQ = new Uint8Array(total);
  const queue = [];
  const changed = [];
  const push = (li) => { if (!inQ[li]) { inQ[li] = 1; queue.push(li); } };
  if (seed === null) { for (let li = 0; li < total; li++) push(li); }
  else for (const li of seed) push(li);
  let head = 0, fixed = 0;
  const cap = maxPops === undefined ? Infinity : maxPops;
  while (head < queue.length && head < cap) {
    const li = queue[head++];
    inQ[li] = 0;
    const isRow = li < H;
    const aut = isRow ? P.rowAut[li] : P.colAut[li - H];
    const n = extractLine(P, grid, li);
    const got = lineDeduce(P.line, n, aut, P.FB, P.BB);
    if (got < 0) return -1;
    if (got > 0) {
      depositLine(P, grid, li, n, changed);
      fixed += changed.length;
      for (const idx of changed) {
        const y = (idx / W) | 0, x = idx % W;
        push(isRow ? H + x : y);
      }
    }
  }
  return fixed;
}

function countUnknown(grid) {
  let u = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === 0) u++;
  return u;
}

// Per-cell filled odds on a stalled grid, from placement counts of both lines
// through the cell. Returns an array of {idx, p} for unknown cells, most
// skewed (surest) first; ties break by index so the order is deterministic.
function cellOdds(P, grid) {
  const { W, H } = P;
  const rowFill = new Float64Array(grid.length);
  const rowTot = new Float64Array(grid.length);
  const colFill = new Float64Array(grid.length);
  const colTot = new Float64Array(grid.length);
  for (let li = 0; li < H + W; li++) {
    const isRow = li < H;
    const aut = isRow ? P.rowAut[li] : P.colAut[li - H];
    const n = extractLine(P, grid, li);
    const tot = lineCounts(P.line, n, aut, P.FC, P.BC, P.fills);
    for (let t = 0; t < n; t++) {
      const idx = isRow ? li * W + t : t * W + (li - H);
      if (isRow) { rowFill[idx] = P.fills[t]; rowTot[idx] = tot; }
      else { colFill[idx] = P.fills[t]; colTot[idx] = tot; }
    }
  }
  const out = [];
  for (let idx = 0; idx < grid.length; idx++) {
    if (grid[idx] !== 0) continue;
    const pr = rowTot[idx] > 0 ? rowFill[idx] / rowTot[idx] : 0.5;
    const pc = colTot[idx] > 0 ? colFill[idx] / colTot[idx] : 0.5;
    out.push({ idx, p: (pr + pc) / 2 });
  }
  out.sort((a, b) => (Math.abs(b.p - 0.5) - Math.abs(a.p - 0.5)) || (a.idx - b.idx));
  return out;
}

// Enumerate up to `cap` completions of one line consistent with its current
// cells, as full assignment arrays, by walking the automaton.
function enumPlacements(cells, n, aut, cap) {
  const out = [];
  const assign = new Int8Array(n);
  const rec = (i, s) => {
    if (out.length >= cap) return;
    if (i === n) {
      if (aut.accept[s]) out.push(Int8Array.from(assign));
      return;
    }
    const v = cells[i];
    if (v !== 2 && aut.nF[s] >= 0) { assign[i] = 1; rec(i + 1, aut.nF[s]); }
    if (v !== 1 && aut.nE[s] >= 0) { assign[i] = 2; rec(i + 1, aut.nE[s]); }
  };
  rec(0, 0);
  return out;
}

// The line (row or column index) with the fewest completions left, and that
// count, over all lines that still have unknown cells.
function tightestLine(P, grid) {
  const { W, H } = P;
  let best = -1, bestCount = Infinity;
  for (let li = 0; li < H + W; li++) {
    const isRow = li < H;
    const aut = isRow ? P.rowAut[li] : P.colAut[li - H];
    const n = extractLine(P, grid, li);
    let hasUnknown = false;
    for (let t = 0; t < n; t++) if (P.line[t] === 0) { hasUnknown = true; break; }
    if (!hasUnknown) continue;
    const tot = lineCounts(P.line, n, aut, P.FC, P.BC, P.fills);
    if (tot > 0 && tot < bestCount) { bestCount = tot; best = li; }
  }
  return { li: best, count: bestCount };
}

// ---------------------------------------------------------------------------
// Search. Budgets live in one shared counter object per puzzle, in work units.
// ---------------------------------------------------------------------------

// One probing pass over the surest unknown cells, odds computed once up
// front: try both values of a cell on scratch copies (hypothesis propagation
// bounded to `hypCap` line deductions — sound, as bounded deductions are
// exact). A value that contradicts fixes the other value for real; cells
// that end up equal under both hypotheses are fixed too (branch
// intersection). Gains are applied and propagated as they come, and the pass
// keeps going until its try budget or the candidate list runs out. Returns
// the number of cells gained, or -1 if the real grid turned out
// contradictory.
function probePass(P, grid, budget, maxTries, hypCap) {
  const odds = cellOdds(P, grid);
  let gained = 0, tries = 0;
  for (const { idx, p } of odds) {
    if (tries >= maxTries || budget.probeTries <= 0) break;
    if (grid[idx] !== 0) continue;
    const y = (idx / P.W) | 0, x = idx % P.W;
    const first = p >= 0.5 ? 1 : 2;
    const second = first === 1 ? 2 : 1;
    const gA = Int8Array.from(grid);
    gA[idx] = first;
    budget.probeTries--; tries++;
    if (propagate(P, gA, [y, P.H + x], hypCap) < 0) {
      grid[idx] = second;
      if (propagate(P, grid, [y, P.H + x]) < 0) return -1;
      gained++;
      continue;
    }
    const gB = Int8Array.from(grid);
    gB[idx] = second;
    budget.probeTries--; tries++;
    if (propagate(P, gB, [y, P.H + x], hypCap) < 0) {
      grid[idx] = first;
      if (propagate(P, grid, [y, P.H + x]) < 0) return -1;
      gained++;
      continue;
    }
    let hit = false;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === 0 && gA[i] !== 0 && gA[i] === gB[i]) { grid[i] = gA[i]; gained++; hit = true; }
    }
    if (hit && propagate(P, grid, null) < 0) return -1;
  }
  return gained;
}

// Depth-first search over copies; `grid` arrives propagated and stalled.
// Two engines, chosen by a root experiment: on constrained puzzles probing
// (with its budget tiers by depth — generous at the root, lighter below) is
// the primary engine and branching is the last resort; on loose,
// many-solution puzzles almost nothing is ever forced, probing buys
// nothing, and the solver switches to plain constructive DFS — first
// unknown cell in row-major order, likelier value first, exact propagation
// after every step. Returns a fully fixed grid, or null when this branch
// (or the budget) dies.
function search(P, grid, budget, depth) {
  if (depth === 0 && !budget.modeDecided) {
    budget.modeDecided = true;
    const before = budget.probeTries;
    const g = probePass(P, grid, budget, 240, undefined);
    if (g < 0) return null;
    if (countUnknown(grid) === 0) return grid;
    const used = before - budget.probeTries;
    if (g * 16 < used) {
      budget.plain = true;
      budget.probeTries = 0;
      budget.oddsP = new Float64Array(grid.length).fill(0.5);
      for (const { idx, p } of cellOdds(P, grid)) budget.oddsP[idx] = p;
    }
  }
  if (budget.plain) {
    let idx = -1;
    for (let i = 0; i < grid.length; i++) if (grid[i] === 0) { idx = i; break; }
    if (idx < 0) return grid;
    const y = (idx / P.W) | 0, x = idx % P.W;
    const order = budget.oddsP[idx] >= 0.5 ? [1, 2] : [2, 1];
    for (const v of order) {
      if (budget.nodes <= 0) return null;
      budget.nodes--;
      const child = Int8Array.from(grid);
      child[idx] = v;
      if (propagate(P, child, [y, P.H + x]) < 0) continue;
      if (countUnknown(child) === 0) return child;
      const res = search(P, child, budget, depth + 1);
      if (res) return res;
    }
    return null;
  }
  const probeCap = depth === 0 ? 512 : depth <= 2 ? 192 : 64;
  while (budget.probeTries > 0) {
    if (budget.nodes <= 0) return null;
    const g = probePass(P, grid, budget, probeCap, undefined);
    if (g < 0) return null;
    if (countUnknown(grid) === 0) return grid;
    if (g === 0) break;
  }
  // Whole-line branching: if some line has few completions left, branch over
  // them — one placement fixes a whole line at once and cascades hard
  // through the crossing lines, which single-cell branching on a mushy grid
  // cannot match. Only when no line is that tight do we branch on a cell.
  const tight = tightestLine(P, grid);
  if (tight.li >= 0 && tight.count <= 48) {
    const isRow = tight.li < P.H;
    const aut = isRow ? P.rowAut[tight.li] : P.colAut[tight.li - P.H];
    const n = extractLine(P, grid, tight.li);
    const placements = enumPlacements(P.line, n, aut, 49);
    if (placements.length > 0 && placements.length <= 48) {
      for (const pl of placements) {
        if (budget.nodes <= 0) return null;
        budget.nodes--;
        const child = Int8Array.from(grid);
        for (let t = 0; t < n; t++) {
          const idx = isRow ? tight.li * P.W + t : t * P.W + (tight.li - P.H);
          child[idx] = pl[t];
        }
        if (propagate(P, child, null) < 0) continue;
        if (countUnknown(child) === 0) return child;
        const res = search(P, child, budget, depth + 1);
        if (res) return res;
      }
      return null;
    }
  }
  const odds = cellOdds(P, grid);
  if (odds.length === 0) return grid;
  const { idx, p } = odds[0];
  const y = (idx / P.W) | 0, x = idx % P.W;
  const order = p >= 0.5 ? [1, 2] : [2, 1];
  for (const v of order) {
    if (budget.nodes <= 0) return null;
    budget.nodes--;
    const child = Int8Array.from(grid);
    child[idx] = v;
    if (propagate(P, child, [y, P.H + x]) < 0) continue;
    if (countUnknown(child) === 0) return child;
    const res = search(P, child, budget, depth + 1);
    if (res) return res;
  }
  return null;
}

// Probing alone, for the largest grids: no branching, a bounded number of
// tries with bounded hypothesis propagation. If the snowball of forced
// cells completes the grid we win; if it stalls we stop on budget and the
// caller falls back to the partial grid — the work budget, not the clock,
// decides, so the run stays deterministic and inside the wall.
function probeOnly(P, grid, budget) {
  while (budget.probeTries > 0) {
    const g = probePass(P, grid, budget, 384, 160);
    if (g < 0) return null;
    if (countUnknown(grid) === 0) return grid;
    if (g === 0) break;
  }
  return countUnknown(grid) === 0 ? grid : null;
}

// Full check that a completely fixed grid satisfies every clue, by direct
// run-profile comparison. Cheap insurance run on every engine's result.
function verify(P, grid) {
  const { W, H, rowClues, colClues } = P;
  const prof = [];
  for (let y = 0; y < H; y++) {
    prof.length = 0;
    let run = 0;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === 1) run++;
      else if (run > 0) { prof.push(run); run = 0; }
    }
    if (run > 0) prof.push(run);
    const c = rowClues[y];
    if (prof.length !== c.length || prof.some((v, i) => v !== c[i])) return false;
  }
  for (let x = 0; x < W; x++) {
    prof.length = 0;
    let run = 0;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === 1) run++;
      else if (run > 0) { prof.push(run); run = 0; }
    }
    if (run > 0) prof.push(run);
    const c = colClues[x];
    if (prof.length !== c.length || prof.some((v, i) => v !== c[i])) return false;
  }
  return true;
}

function solvePuzzle(P) {
  const grid = new Int8Array(P.W * P.H);
  if (propagate(P, grid, null) < 0) return grid;
  if (countUnknown(grid) === 0) return grid;
  if (P.W * P.H > 2500) {
    // Largest tier: bounded probing only (see probeOnly).
    const budget = { probeTries: 14000 };
    const solved = probeOnly(P, grid, budget);
    if (solved && verify(P, solved)) return solved;
    return grid;
  }
  const budget = { nodes: 60000, probeTries: 90000 };
  const solved = search(P, grid, budget, 0);
  if (solved && verify(P, solved)) return solved;
  return grid; // best effort: the propagated partial grid, unknowns read as '.'
}

// ---------------------------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [W, H] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  const rows = lines.slice(1, 1 + H).map(clue);
  const cols = lines.slice(1 + H, 1 + H + W).map(clue);
  return makePuzzle(W, H, rows, cols);
}

for (const id of readdirSync(IN).sort()) {
  const P = parsePuzzle(readFileSync(join(IN, id, 'puzzle.txt'), 'utf8'));
  const grid = solvePuzzle(P);
  const rows = [];
  for (let y = 0; y < P.H; y++) {
    let s = '';
    for (let x = 0; x < P.W; x++) s += grid[y * P.W + x] === 1 ? '#' : '.';
    rows.push(s);
  }
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), rows.join('\n') + '\n');
}
