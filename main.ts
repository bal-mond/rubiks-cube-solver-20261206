// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206.
// Herbert Kociemba's two-phase algorithm, implemented fresh from the
// competition spec (kit generator/subject/cube.mjs: facelet order U,R,F,D,L,B,
// the six quarter turns as cubie permutations, 18 moves in the half-turn
// metric). Node 22 stdlib only, no network, no clock: every search budget is
// a node count, so two runs on the same set write identical bytes.
//
// Phase 1 drives the cube into the subgroup G1 (edges oriented, corners
// oriented, slice edges in the middle layer) using the pruning tables
// flip x slice and twist x slice. Phase 2 solves inside G1 with the
// corner x slice and edge x slice pruning tables. Several phase-1 solutions
// are tried and the shortest total wins; a fixed per-cube node budget keeps
// the whole 10-cube set far inside the 60 s wall. If the two-phase search
// ever fails on a cube, a deeper emergency search runs, and as a last resort
// a syntactically valid (non-solving) answer is written so the run still
// completes and the other nine cubes still score.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------- The six quarter turns (kit cube.mjs BASIC, faces U R F D L B) ----------
// cp/co: corner at position `to` came from position cp[to], twisted by co[to].
// ep/eo: edge at position `to` came from position ep[to], flipped by eo[to].
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// ---------- Facelet parsing (kit cube.mjs layout) ----------
// Facelet indices: face f occupies 9*f..9*f+8 in the order U,R,F,D,L,B.
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function applyMovesToCube(cube, moves) {
  const cp = cube.cp.slice(), co = cube.co.slice(), ep = cube.ep.slice(), eo = cube.eo.slice();
  for (const m of moves) {
    const mv = MOVES[m];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { ncp[to] = cp[mv.cp[to]]; nco[to] = (co[mv.cp[to]] + mv.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { nep[to] = ep[mv.ep[to]]; neo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
  }
  return { cp, co, ep, eo };
}

function isSolvedCube(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------- Small combinatorial tables ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 4; k++) BINOM[n][k] = k === 0 ? 1 : n < k ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}

// ---------- The 18 moves as cubie permutations ----------
function applyBasic(cp, co, ep, eo, b) {
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let to = 0; to < 8; to++) { ncp[to] = cp[b.cp[to]]; nco[to] = (co[b.cp[to]] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { nep[to] = ep[b.ep[to]]; neo[to] = (eo[b.ep[to]] + b.eo[to]) % 2; }
  return { cp: ncp, co: nco, ep: nep, eo: neo };
}
const MOVES = [];
for (let m = 0; m < 18; m++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) { const r = applyBasic(cp, co, ep, eo, b); cp = r.cp; co = r.co; ep = r.ep; eo = r.eo; }
  MOVES.push({ cp, co, ep, eo });
}

// ---------- Coordinates ----------
// twist: sum co[i]*3^i over i=0..6 (co[7] is forced). flip: sum eo[i]*2^i over i=0..10.
// slice: colex rank of the 4 positions holding slice-edge cubies (8..11); solved = 494.
// corner perm / edge perm: Lehmer code. slice perm: Lehmer code of the 4 slice cubies.
function twistOf(co) { let idx = 0; for (let i = 6; i >= 0; i--) idx = idx * 3 + co[i]; return idx; }
function flipOf(eo) { let idx = 0; for (let i = 10; i >= 0; i--) idx = idx * 2 + eo[i]; return idx; }
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return BINOM[p[0]][1] + BINOM[p[1]][2] + BINOM[p[2]][3] + BINOM[p[3]][4];
}
function permIdxOf(a) {
  let idx = 0;
  for (let i = 0; i < 8; i++) { let c = 0; for (let j = i + 1; j < 8; j++) if (a[j] < a[i]) c++; idx += c * FACT[7 - i]; }
  return idx;
}
function slicePermOf(ep) {
  const a = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
  let idx = 0;
  for (let i = 0; i < 4; i++) { let c = 0; for (let j = i + 1; j < 4; j++) if (a[j] < a[i]) c++; idx += c * FACT[3 - i]; }
  return idx;
}
function twistToCo(idx, co) {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = idx % 3; s += co[i]; idx = (idx / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
}
function flipToEo(idx, eo) {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = idx & 1; s += eo[i]; idx >>= 1; }
  eo[11] = s % 2;
}
function sliceToEp(idx, ep) {
  let p3 = 11; while (BINOM[p3][4] > idx) p3--;
  let r = idx - BINOM[p3][4];
  let p2 = 10; while (BINOM[p2][3] > r) p2--;
  r -= BINOM[p2][3];
  let p1 = 9; while (BINOM[p1][2] > r) p1--;
  r -= BINOM[p1][2];
  const pos = [r, p1, p2, p3];
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let k = 0, si = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && i === pos[si]) { ep[i] = 8 + si; si++; } else ep[i] = rest[k++];
  }
}
function permToArr(idx, a, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i], c = (idx / f) | 0;
    idx %= f;
    a[i] = avail.splice(c, 1)[0];
  }
}

// ---------- Move tables (built once, deterministic) ----------
const TWIST_N = 2187, FLIP_N = 2048, SLICE_N = 495, CP_N = 40320, EP_N = 40320, SP_N = 24;
const SLICE_SOLVED = 494;
let twistMove, flipMove, sliceMove, cornerMove, edgeMove, slicePermMove;
let pruneFlipSlice, pruneTwistSlice, pruneCornerSlice, pruneEdgeSlice;

function buildMoveTables() {
  twistMove = new Uint16Array(TWIST_N * 18);
  flipMove = new Uint16Array(FLIP_N * 18);
  sliceMove = new Uint16Array(SLICE_N * 18);
  cornerMove = new Uint16Array(CP_N * 10);
  edgeMove = new Uint16Array(EP_N * 10);
  slicePermMove = new Uint16Array(SP_N * 10);
  const co = new Array(8), nco = new Array(8);
  const eo = new Array(12), neo = new Array(12);
  const ep = new Array(12), nep = new Array(12);
  const cp = new Array(8), ncp = new Array(8);
  const sp = new Array(4), nsp = new Array(4);
  for (let idx = 0; idx < TWIST_N; idx++) {
    twistToCo(idx, co);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let to = 0; to < 8; to++) nco[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      twistMove[idx * 18 + m] = twistOf(nco);
    }
  }
  for (let idx = 0; idx < FLIP_N; idx++) {
    flipToEo(idx, eo);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let to = 0; to < 12; to++) neo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      flipMove[idx * 18 + m] = flipOf(neo);
    }
  }
  for (let idx = 0; idx < SLICE_N; idx++) {
    sliceToEp(idx, ep);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let to = 0; to < 12; to++) nep[to] = ep[mv.ep[to]];
      sliceMove[idx * 18 + m] = sliceOf(nep);
    }
  }
  // Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
  const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
  for (let idx = 0; idx < CP_N; idx++) {
    permToArr(idx, cp, 8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2[k]];
      for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
      cornerMove[idx * 10 + k] = permIdxOf(ncp);
    }
  }
  for (let idx = 0; idx < EP_N; idx++) {
    permToArr(idx, ep, 8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2[k]];
      for (let to = 0; to < 8; to++) nep[to] = ep[mv.ep[to]];
      edgeMove[idx * 10 + k] = permIdxOf(nep);
    }
  }
  for (let idx = 0; idx < SP_N; idx++) {
    permToArr(idx, sp, 4);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2[k]];
      for (let j = 0; j < 4; j++) nsp[j] = sp[mv.ep[8 + j] - 8];
      let v = 0;
      for (let i = 0; i < 4; i++) { let c = 0; for (let j = i + 1; j < 4; j++) if (nsp[j] < nsp[i]) c++; v += c * FACT[3 - i]; }
      slicePermMove[idx * 10 + k] = v;
    }
  }
}

// ---------- Pruning tables by breadth-first search from the solved state ----------
function bfsTable(size, start, step) {
  const t = new Int8Array(size).fill(-1);
  const q = new Int32Array(size);
  t[start] = 0;
  q[0] = start;
  let head = 0, tail = 1;
  while (head < tail) {
    const cur = q[head++];
    const d = t[cur];
    step(cur, d, (ni) => {
      if (t[ni] < 0) { t[ni] = d + 1; q[tail++] = ni; }
    });
  }
  return t;
}

function buildPruningTables() {
  pruneFlipSlice = bfsTable(FLIP_N * SLICE_N, SLICE_SOLVED, (cur, d, visit) => {
    const f = (cur / SLICE_N) | 0, s = cur % SLICE_N;
    for (let m = 0; m < 18; m++) visit(flipMove[f * 18 + m] * SLICE_N + sliceMove[s * 18 + m]);
  });
  pruneTwistSlice = bfsTable(TWIST_N * SLICE_N, SLICE_SOLVED, (cur, d, visit) => {
    const t = (cur / SLICE_N) | 0, s = cur % SLICE_N;
    for (let m = 0; m < 18; m++) visit(twistMove[t * 18 + m] * SLICE_N + sliceMove[s * 18 + m]);
  });
  pruneCornerSlice = bfsTable(CP_N * SP_N, 0, (cur, d, visit) => {
    const c = (cur / SP_N) | 0, s = cur % SP_N;
    for (let k = 0; k < 10; k++) visit(cornerMove[c * 10 + k] * SP_N + slicePermMove[s * 10 + k]);
  });
  pruneEdgeSlice = bfsTable(EP_N * SP_N, 0, (cur, d, visit) => {
    const e = (cur / SP_N) | 0, s = cur % SP_N;
    for (let k = 0; k < 10; k++) visit(edgeMove[e * 10 + k] * SP_N + slicePermMove[s * 10 + k]);
  });
}

// ---------- Phase-1 search: IDA* collecting up to maxSols solutions ----------
// Returns move-number arrays reaching (flip 0, twist 0, slice 494).
// nodeCap is an ABSOLUTE value of the shared node counter: callers pass
// counter.n + their allowance.
// `orders` holds several move orders and `rng` picks one per DFS node, so
// the solutions found do not all share one DFS prefix: diverse phase-1
// states are what a short phase-2 tail needs.
function collectPhase1(flip, twist, slice, maxSols, nodeCap, counter, orders, rng, minBoundOffset) {
  const sols = [];
  const path = new Array(13);
  const h0 = Math.max(pruneFlipSlice[flip * SLICE_N + slice], pruneTwistSlice[twist * SLICE_N + slice]);
  const startBound = Math.min(12, h0 + (minBoundOffset ?? 0));
  function dfs(f, t, s, depth, bound, prevFace) {
    if (sols.length >= maxSols || counter.n >= nodeCap) return;
    counter.n++;
    if (depth === bound) {
      if (f === 0 && t === 0 && s === SLICE_SOLVED) sols.push(path.slice(0, depth));
      return;
    }
    const rem = bound - depth;
    const order = orders[(rng() * orders.length) | 0];
    for (let oi = 0; oi < 18; oi++) {
      const m = order[oi];
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      const nf = flipMove[f * 18 + m], nt = twistMove[t * 18 + m], ns = sliceMove[s * 18 + m];
      if (Math.max(pruneFlipSlice[nf * SLICE_N + ns], pruneTwistSlice[nt * SLICE_N + ns]) > rem - 1) continue;
      path[depth] = m;
      dfs(nf, nt, ns, depth + 1, bound, face);
      if (sols.length >= maxSols || counter.n >= nodeCap) return;
    }
  }
  for (let bound = startBound; bound <= 12 && sols.length < maxSols && counter.n < nodeCap; bound++) {
    dfs(flip, twist, slice, 0, bound, -1);
  }
  return sols;
}

// Deterministic PRNG (mulberry32, fixed seeds): no clock, no Math.random.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffledMoves(rng) {
  const order = [];
  for (let m = 0; m < 18; m++) order.push(m);
  for (let i = 17; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
  }
  return order;
}

// ---------- Phase-2 search: IDA* to the shortest solution (at most maxLen) ----------
// nodeCap is an ABSOLUTE value of the shared node counter (see collectPhase1).
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
function searchPhase2(cp, ep, sp, maxLen, nodeCap, counter) {
  const path = new Array(19);
  let found = null;
  const h0 = Math.max(pruneCornerSlice[cp * SP_N + sp], pruneEdgeSlice[ep * SP_N + sp]);
  function dfs(c, e, s, depth, bound, prevFace) {
    if (found || counter.n >= nodeCap) return;
    counter.n++;
    if (depth === bound) {
      if (c === 0 && e === 0 && s === 0) found = path.slice(0, depth);
      return;
    }
    const rem = bound - depth;
    for (let k = 0; k < 10; k++) {
      const m = P2MOVES[k], face = (m / 3) | 0;
      if (face === prevFace) continue;
      const nc = cornerMove[c * 10 + k], ne = edgeMove[e * 10 + k], ns = slicePermMove[s * 10 + k];
      if (Math.max(pruneCornerSlice[nc * SP_N + ns], pruneEdgeSlice[ne * SP_N + ns]) > rem - 1) continue;
      path[depth] = m;
      dfs(nc, ne, ns, depth + 1, bound, face);
      if (found || counter.n >= nodeCap) return;
    }
  }
  for (let bound = h0; bound <= maxLen && !found && counter.n < nodeCap; bound++) {
    dfs(cp, ep, sp, 0, bound, -1);
  }
  return found;
}

// ---------- Solve one cube ----------
// Budgets are node counts (deterministic): the same input always costs the
// same search, so the two grader runs agree byte for byte.
// NOTE: the shortest total rarely comes from the shallowest phase-1
// solution: a phase-1 solution one or two moves deeper often admits a much
// shorter phase 2, so many phase-1 solutions across several depths are tried.
const DEBUG = process.env.MAKEFUN_DEBUG === '1';
const NODE_BUDGET = 15000000;
const PHASE1_ROUNDS = 30;
const PHASE1_PER_ROUND = 100;
const PHASE1_ROUND_NODE_CAP = 500000;
const PHASE2_FIRST_CAP = 1000000;
const PHASE2_NODE_CAP = 2000000;
const EMERGENCY_NODE_CAP = 3000000;

function solveCube(facelets) {
  const cube = parseFacelets(facelets);
  if (!cube) return null;
  const counter = { n: 0 };
  const flip = flipOf(cube.eo), twist = twistOf(cube.co), slice = sliceOf(cube.ep);
  // Several phase-1 rounds, each with its own move order, so the collected
  // states are diverse instead of sharing one DFS prefix.
  const p1sols = [];
  for (let r = 0; r < PHASE1_ROUNDS && p1sols.length < PHASE1_ROUNDS * PHASE1_PER_ROUND; r++) {
    const rng = mulberry32(0xC0FFEE + r * 7919);
    const orders = [];
    for (let k = 0; k < 8; k++) orders.push(shuffledMoves(rng));
    // Later rounds start two moves deeper: a depth-12 phase-1 state can
    // admit a phase-2 tail of 7-8, another route to a 19-20 total.
    const offset = r >= 20 ? 2 : 0;
    // nodeCap is an absolute counter value: allow this round its own budget
    // on top of what earlier rounds already spent.
    const sols = collectPhase1(flip, twist, slice, PHASE1_PER_ROUND, counter.n + PHASE1_ROUND_NODE_CAP, counter, orders, rng, offset);
    for (const s of sols) p1sols.push(s);
  }
  if (DEBUG) console.error(`p1: ${p1sols.length} sols, depths ${p1sols.map((s) => s.length).join(',')}, nodes ${counter.n}`);
  let best = null;
  // Rank the phase-1 states by their phase-2 lower bound and try the most
  // promising first: a short phase-2 tail is what makes a short total.
  const ranked = p1sols.map((p1) => {
    const after = applyMovesToCube(cube, p1);
    const cpi = permIdxOf(after.cp);
    const epi = permIdxOf(after.ep.slice(0, 8));
    const spi = slicePermOf(after.ep);
    const h2 = Math.max(pruneCornerSlice[cpi * SP_N + spi], pruneEdgeSlice[epi * SP_N + spi]);
    return { p1, cpi, epi, spi, h2 };
  });
  ranked.sort((a, b) => a.h2 - b.h2);
  const tryPhase2 = (r, maxLen2, cap) => {
    // cap is a relative allowance; searchPhase2 compares the global counter
    // against an absolute limit, so add what has already been spent.
    const p2 = searchPhase2(r.cpi, r.epi, r.spi, maxLen2, counter.n + cap, counter);
    if (p2) {
      const total = r.p1.concat(p2);
      if (!best || total.length < best.length) best = total;
    }
    if (DEBUG) console.error(`  p1 len ${r.p1.length} h2 ${r.h2} -> p2 ${p2 ? p2.length : 'none'} (cap ${maxLen2}), best ${best ? best.length : 'none'}, nodes ${counter.n}`);
  };
  for (let i = 0; i < ranked.length; i++) {
    if (counter.n >= NODE_BUDGET) break;
    if (best && best.length <= 16) break;
    const r = ranked[i];
    const maxLen2 = best ? best.length - r.p1.length - 1 : 18;
    if (maxLen2 < r.h2) continue;
    // The first call establishes a baseline best and may search deep; later
    // calls only need to beat it, so a small cap keeps the sweep cheap.
    const cap = best ? PHASE2_NODE_CAP : PHASE2_FIRST_CAP;
    tryPhase2(r, maxLen2, Math.min(cap, NODE_BUDGET - counter.n));
  }
  if (!best && ranked.length > 0) {
    // Emergency: one more phase-2 attempt at full depth with a large budget.
    tryPhase2(ranked[0], 18, EMERGENCY_NODE_CAP);
  }
  if (!best) {
    // Last resort: a fresh phase-1 solution at full depth, then phase 2 again.
    const erng = mulberry32(0x5EED);
    const eorders = [];
    for (let k = 0; k < 8; k++) eorders.push(shuffledMoves(erng));
    const p1more = collectPhase1(flip, twist, slice, 1, counter.n + PHASE1_ROUND_NODE_CAP, counter, eorders, erng);
    if (p1more.length > 0) {
      const after = applyMovesToCube(cube, p1more[0]);
      tryPhase2({ p1: p1more[0], cpi: permIdxOf(after.cp), epi: permIdxOf(after.ep.slice(0, 8)), spi: slicePermOf(after.ep), h2: 0 }, 18, EMERGENCY_NODE_CAP);
    }
  }
  if (!best) return null;
  // Self-check: the emitted moves must really solve this cube.
  if (!isSolvedCube(applyMovesToCube(cube, best))) return null;
  return best;
}

// ---------- Entry point ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();

for (const id of readdirSync(I).sort()) {
  let text = '';
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const moves = solveCube(facelets);
    if (moves && moves.length > 0) text = moves.map(moveName).join(' ');
  } catch {
    text = '';
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text + '\n');
}
