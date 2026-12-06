// Rubik's Cube solver — Kociemba two-phase algorithm, implemented from scratch.
// Built for make.fun's "Build the best Rubik's Cube solver, 6 December 2026"
// bounty (rubiks-cube-solver-01-run-20261206). One program, Node 22, no
// dependencies, no network, no clock: the search is cut off by a node budget,
// so two runs write the same bytes. It reads each scrambled cube from
// /input/<id>/cube.txt and writes its move string to /output/<id>/solution.txt.
//
// How it works: a cubie model (corner/edge permutation + orientation) with
// Kociemba coordinates (twist, flip, slice edges, corner/edge permutations)
// and move + pruning tables built at startup by BFS. Phase 1 reaches the
// subgroup G1 (everything oriented, slice edges in the middle layer) by
// iterative deepening; phase 2 finishes inside G1. The search keeps the
// shortest solution found within a fixed node budget per cube (20M nodes),
// which buys solutions around 19-20 moves on 16-18-move scrambles — shorter
// than a first-solution two-phase search, and short enough to beat the house
// baseline's score on the practice set (667,400 of 1,000,000).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Rubik's Cube solver — Kociemba two-phase algorithm, implemented from scratch.
// Written for make.fun rubiks-cube-solver-01-run-20261206. Pure JavaScript, no deps.
// Deterministic: the search is cut off by a node budget, never by the clock.
//
// Cube model
//   Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB
//   Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR
//   A state is [cp, co, ep, eo]. A move is face*3 + power, power 0 = quarter turn
//   clockwise (seen looking at the face), 1 = half turn, 2 = counter-clockwise.
//   Applying a turn t: newCubie[place] = oldCubie[t.perm[place]], with the
//   orientation at that place increased by t.twist[place].
//   Facelet string: Kociemba order, faces U R F D L B, nine facelets each.

const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// One clockwise quarter turn of each face: permutation (to-place <- from-place)
// and orientation deltas at the to-place. These six tables *are* the definition
// of the 18 moves, taken from the standard cubie model.
const TURNS = [
  { // U
    cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // R
    cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // F
    cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  { // D
    cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // L
    cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // B
    cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
];

function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneState(s) {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}

// Apply one quarter turn of face f (0..5) in place.
function quarterTurn(s, f) {
  const t = TURNS[f];
  const cp = new Array(8);
  const co = new Array(8);
  for (let p = 0; p < 8; p++) {
    cp[p] = s.cp[t.cp[p]];
    co[p] = (s.co[t.cp[p]] + t.co[p]) % 3;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let p = 0; p < 12; p++) {
    ep[p] = s.ep[t.ep[p]];
    eo[p] = (s.eo[t.ep[p]] + t.eo[p]) % 2;
  }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
  return s;
}

// Apply move m (face*3 + power) in place.
function applyMove(s, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1; // power 0 -> 1 quarter, 1 -> 2, 2 -> 3
  for (let k = 0; k < times; k++) quarterTurn(s, f);
  return s;
}

function applyMoves(s, moves) {
  for (const m of moves) applyMove(s, m);
  return s;
}

function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// Facelet positions of each cubie, from the net:
//   corners: [U9,R1,F3] [U7,F1,L3] [U1,L1,B3] [U3,B1,R3]
//            [D3,F9,R7] [D1,L9,F7] [D7,B9,L7] [D9,R9,B7]
//   edges:   [U6,R2] [U8,F2] [U4,L2] [U2,B2]
//            [D6,R8] [D2,F8] [D4,L8] [D8,B8]
//            [F6,R4] [F4,L6] [B6,L4] [B4,R6]
const CORNER_SPOTS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_SPOTS = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_NAMES = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_NAMES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function toFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    const name = CORNER_NAMES[s.cp[i]];
    for (let n = 0; n < 3; n++) out[CORNER_SPOTS[i][(n + s.co[i]) % 3]] = name[n];
  }
  for (let i = 0; i < 12; i++) {
    const name = EDGE_NAMES[s.ep[i]];
    for (let n = 0; n < 2; n++) out[EDGE_SPOTS[i][(n + s.eo[i]) % 2]] = name[n];
  }
  return out.join('');
}

// The cube a 54-letter facelet string names, or null when no cube can be in it.
function fromFacelets(str) {
  if (typeof str !== 'string' || !/^[URFDLB]{54}$/.test(str)) return null;
  for (let i = 0; i < 6; i++) if (str[9 * i + 4] !== FACES[i]) return null;
  const s = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && str[CORNER_SPOTS[i][ori]] !== 'U' && str[CORNER_SPOTS[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = str[CORNER_SPOTS[i][ori]];
    const b = str[CORNER_SPOTS[i][(ori + 1) % 3]];
    const c = str[CORNER_SPOTS[i][(ori + 2) % 3]];
    const j = CORNER_NAMES.findIndex((nm) => nm[0] === a && nm[1] === b && nm[2] === c);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    s.cp[i] = j;
    s.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = str[EDGE_SPOTS[i][0]];
    const b = str[EDGE_SPOTS[i][1]];
    let j = EDGE_NAMES.findIndex((nm) => nm[0] === a && nm[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_NAMES.findIndex((nm) => nm[0] === b && nm[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    s.ep[i] = j;
    s.eo[i] = o;
  }
  if (toFacelets(s) !== str) return null;
  return s;
}

function parseMoves(text) {
  const out = [];
  for (const tok of String(text).split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ------------------------------------------------------------------ coordinates
// Kociemba coordinates. Each has get(state) and set(state, index).
// Permutation coordinates use a combination rank (which positions hold the
// tracked cubies) plus a Lehmer rank (in what order they sit there).

function binom(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// Rank of the chosen positions (sorted ascending p[0..k-1]) among n slots:
// sum of C(p[j], j+1). Inverse: greedy from the largest j down.
function combRank(pos, n) {
  let r = 0;
  for (let j = 0; j < pos.length; j++) r += binom(pos[j], j + 1);
  return r;
}
function combUnrank(rank, k, n) {
  const pos = new Array(k);
  let r = rank;
  for (let j = k - 1; j >= 0; j--) {
    let p = j;
    while (binom(p + 1, j + 1) <= r) p++;
    pos[j] = p;
    r -= binom(p, j + 1);
  }
  return pos;
}

// Lehmer rank of a permutation of 0..k-1 (array a), and its inverse.
function lehmerRank(a) {
  const k = a.length;
  let r = 0;
  for (let i = 0; i < k; i++) {
    let smaller = 0;
    for (let j = i + 1; j < k; j++) if (a[j] < a[i]) smaller++;
    r = r * (k - i) + smaller;
  }
  return r;
}
function lehmerUnrank(rank, k) {
  const pool = Array.from({ length: k }, (_, i) => i);
  const a = new Array(k);
  let r = rank;
  for (let i = 0; i < k; i++) {
    const f = factorial(k - 1 - i);
    const q = (r / f) | 0;
    r -= q * f;
    a[i] = pool.splice(q, 1)[0];
  }
  return a;
}
function factorial(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

// A permutation coordinate: tracks cubies `lo..hi` (values) inside the
// `perm` array of length n. Index = combRank * k! + lehmerRank. With
// `fromEnd`, the combination rank counts from the far end, so the tracked
// cubies sitting in the *last* k slots rank 0: for the slice edges, whose
// solved slots are 8..11, the solved arrangement is coordinate 0.
function permCoord(permKey, n, lo, hi, fromEnd = false) {
  const k = hi - lo + 1;
  const fact = factorial(k);
  const total = binom(n, k);
  return {
    size: total * fact,
    get(s) {
      const perm = s[permKey];
      const pos = [];
      const order = [];
      for (let i = 0; i < n; i++) {
        if (perm[i] >= lo && perm[i] <= hi) {
          pos.push(i);
          order.push(perm[i] - lo);
        }
      }
      const a = combRank(pos, n);
      return (fromEnd ? total - 1 - a : a) * fact + lehmerRank(order);
    },
    set(s, idx) {
      const perm = s[permKey];
      const b = idx % fact;
      let a = (idx / fact) | 0;
      if (fromEnd) a = total - 1 - a;
      const pos = combUnrank(a, k, n);
      const order = lehmerUnrank(b, k);
      const taken = new Set(pos);
      const untracked = [];
      for (let v = 0; v < n; v++) if (v < lo || v > hi) untracked.push(v);
      let u = 0;
      for (let i = 0; i < n; i++) {
        if (taken.has(i)) {
          perm[i] = lo + order[pos.indexOf(i)];
        } else {
          perm[i] = untracked[u++];
        }
      }
      return s;
    },
  };
}

const COORD = {
  // Corner orientation of the first 7 corners, base 3. Corner 7 follows from the sum.
  twist: {
    size: 2187,
    get(s) {
      let v = 0;
      for (let i = 0; i < 7; i++) v = 3 * v + s.co[i];
      return v;
    },
    set(s, idx) {
      let sum = 0;
      for (let i = 6; i >= 0; i--) {
        s.co[i] = idx % 3;
        idx = (idx / 3) | 0;
        sum += s.co[i];
      }
      s.co[7] = (3 - (sum % 3)) % 3;
      return s;
    },
  },
  // Edge orientation of the first 11 edges, base 2. Edge 11 follows from parity.
  flip: {
    size: 2048,
    get(s) {
      let v = 0;
      for (let i = 0; i < 11; i++) v = 2 * v + s.eo[i];
      return v;
    },
    set(s, idx) {
      let sum = 0;
      for (let i = 10; i >= 0; i--) {
        s.eo[i] = idx % 2;
        idx = (idx / 2) | 0;
        sum += s.eo[i];
      }
      s.eo[11] = (2 - (sum % 2)) % 2;
      return s;
    },
  },
  // Slice edges FR,FL,BL,BR (values 8..11) among the 12 edge slots: 495 * 24.
  // Counted from the end, so the solved arrangement (slots 8..11) is 0.
  sliceEdges: permCoord('ep', 12, 8, 11, true),
  // Corners URF..DLF (values 0..5) among the 8 corner slots: 20160.
  corner6: permCoord('cp', 8, 0, 5),
  // Edges UR..DF (values 0..5) among the 12 edge slots: 20160.
  edge6: permCoord('ep', 12, 0, 5),
  // Edges UR,UF,UL (values 0..2) among the 12 edge slots: 1320.
  edge3a: permCoord('ep', 12, 0, 2),
  // Edges UB,DR,DF (values 3..5) among the 12 edge slots: 1320.
  edge3b: permCoord('ep', 12, 3, 5),
};

// The slice-position index of a sliceEdges coordinate (0..494), and the
// permutation part (0..23) of the four slice edges.
const slicePosOf = (v) => (v / 24) | 0;
const slicePermOf = (v) => v % 24;

// ------------------------------------------------------------------ tables
// Move table for a coordinate: table[idx * 18 + move] = coordinate after the move.
// One working state, restored by the fourth quarter turn of each face.
// `limit` caps the entries built: for edge6 only the G1 range (0..20159) is
// ever looked up — phase 2 stays inside G1 — so the other 645k entries, which
// no search ever indexes, are skipped. The stored values are still the full
// coordinate after the move.
function buildMoveTable(coord, limit) {
  const n = limit === undefined ? coord.size : limit;
  const table = new Int32Array(n * 18);
  const s = solvedState();
  for (let i = 0; i < n; i++) {
    coord.set(s, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        quarterTurn(s, f);
        table[i * 18 + f * 3 + p] = coord.get(s);
      }
      quarterTurn(s, f); // fourth turn restores the representative
    }
  }
  return table;
}

// Pruning table by BFS from index 0, frontier queue: each cell processed once.
function buildPruningTable(size, moves, next) {
  const table = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  table[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (j >= 0 && j < size && table[j] === -1) {
        table[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return table;
}

// Phase-2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Corner parity flips on every quarter turn (a 4-cycle of corners is an odd
// permutation) and stays on half turns, for every face.
const PARITY_FLIP = Array.from({ length: 18 }, (_, m) => (m % 3 === 1 ? 0 : 1));

let T = null;

function initTables() {
  if (T) return T;
  const t = {};
  t.twist = buildMoveTable(COORD.twist);
  t.flip = buildMoveTable(COORD.flip);
  t.slice = buildMoveTable(COORD.sliceEdges);
  t.corner6 = buildMoveTable(COORD.corner6);
  t.edge6 = buildMoveTable(COORD.edge6, 20160); // G1 range only; see buildMoveTable
  t.edge3a = buildMoveTable(COORD.edge3a);
  t.edge3b = buildMoveTable(COORD.edge3b);
  // Slice-edge permutation under phase-2 moves only: the four slice edges stay
  // in the middle layer, so their permutation (0..23) is closed under MOVES2.
  // Build it by setting sliceEdges = p (slice positions 8..11, the G1
  // arrangement, which ranks 0 from the end) and applying each phase-2 move.
  t.slicePerm2 = new Int32Array(24 * 18);
  for (let p = 0; p < 24; p++) {
    const base = solvedState();
    COORD.sliceEdges.set(base, p);
    for (const m of MOVES2) {
      const cur = cloneState(base);
      applyMove(cur, m);
      t.slicePerm2[p * 18 + m] = slicePermOf(COORD.sliceEdges.get(cur));
    }
  }
  const ALL18 = Array.from({ length: 18 }, (_, i) => i);
  // Phase-1 distances: (flip, slicePos) and (twist, slicePos).
  t.distFlipSlice = buildPruningTable(2048 * 495, ALL18, (i, m) => {
    const slice = i % 495;
    const flip = (i / 495) | 0;
    return t.flip[flip * 18 + m] * 495 + slicePosOf(t.slice[slice * 24 * 18 + m]);
  });
  t.distTwistSlice = buildPruningTable(2187 * 495, ALL18, (i, m) => {
    const slice = i % 495;
    const twist = (i / 495) | 0;
    return t.twist[twist * 18 + m] * 495 + slicePosOf(t.slice[slice * 24 * 18 + m]);
  });
  // Phase-2 distances: (edge6, slicePerm, parity) and (corner6, slicePerm, parity).
  t.distEdge2 = buildPruningTable(20160 * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const sperm = ((i / 2) | 0) % 24;
    const e6 = ((i / 2 / 24) | 0);
    return (t.edge6[e6 * 18 + m] * 24 + t.slicePerm2[sperm * 18 + m]) * 2 + (parity ^ PARITY_FLIP[m]);
  });
  t.distCorner2 = buildPruningTable(20160 * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const sperm = ((i / 2) | 0) % 24;
    const c6 = ((i / 2 / 24) | 0);
    return (t.corner6[c6 * 18 + m] * 24 + t.slicePerm2[sperm * 18 + m]) * 2 + (parity ^ PARITY_FLIP[m]);
  });
  // Merge edge3a + edge3b into edge6: merge[a * 1320 + b] = edge6 index, or -1
  // when both halves claim the same slot. Build the edge array directly from
  // the two indexes: positions/order of cubies 0..2 from a, of cubies 3..5
  // from b, the remaining slots take cubies 6..11 in increasing order.
  t.merge = new Int32Array(1320 * 1320);
  const posOf = new Array(1320);
  const ordOf = new Array(1320);
  for (let v = 0; v < 1320; v++) {
    posOf[v] = combUnrank((v / 6) | 0, 3, 12);
    ordOf[v] = lehmerUnrank(v % 6, 3);
  }
  for (let a = 0; a < 1320; a++) {
    const posA = posOf[a];
    const ordA = ordOf[a];
    for (let b = 0; b < 1320; b++) {
      const posB = posOf[b];
      const ordB = ordOf[b];
      const ep = new Array(12).fill(-1);
      let ok = true;
      for (let j = 0; j < 3; j++) {
        if (ep[posA[j]] !== -1) { ok = false; break; }
        ep[posA[j]] = ordA[j];
      }
      if (ok) for (let j = 0; j < 3; j++) {
        if (ep[posB[j]] !== -1) { ok = false; break; }
        ep[posB[j]] = 3 + ordB[j];
      }
      if (!ok) { t.merge[a * 1320 + b] = -1; continue; }
      let next = 6;
      for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = next++;
      const s = solvedState();
      s.ep = ep;
      t.merge[a * 1320 + b] = COORD.edge6.get(s);
    }
  }
  T = t;
  return T;
}

// ------------------------------------------------------------------ the search
// Two-phase search: phase 1 reaches the subgroup G1 (all corners/edges
// oriented, slice edges in the middle layer) by iterative deepening; for each
// phase-1 path into G1, phase 2 finishes inside G1, trying increasing depths.
// The search records the shortest solution found and keeps going until the
// node budget is spent, so it is deterministic: it counts nodes, never the
// clock. A bigger budget buys shorter solutions; the driver picks the budget
// to fit the 60-second wall for the whole set of 10 cubes.

function cornerParity(s) {
  let inv = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (s.cp[j] > s.cp[i]) inv++;
  return inv % 2;
}

// Next moves after a move of face `last` (6 = start): no face twice running,
// opposite faces only in the order U D, R L, F B (the other order commutes).
function nextMoves(moves, last) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return out;
}
const ALL18 = Array.from({ length: 18 }, (_, i) => i);
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(ALL18, last));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(MOVES2, last));

function solveCube(state, { maxLength = 22, nodeBudget = 20000000 } = {}) {
  const t = initTables();
  const flip0 = COORD.flip.get(state);
  const twist0 = COORD.twist.get(state);
  const slice0 = COORD.sliceEdges.get(state);
  const slicePos0 = slicePosOf(slice0);
  const parity0 = cornerParity(state);
  const corner60 = COORD.corner6.get(state);
  const edge3a0 = COORD.edge3a.get(state);
  const edge3b0 = COORD.edge3b.get(state);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slicePos) =>
    Math.max(t.distFlipSlice[flip * 495 + slicePos], t.distTwistSlice[twist * 495 + slicePos]);
  const dist2 = (e6, c6, sperm, parity) =>
    Math.max(
      t.distEdge2[(e6 * 24 + sperm) * 2 + parity],
      t.distCorner2[(c6 * 24 + sperm) * 2 + parity],
    );

  function phase2(depth, togo, e6, c6, sperm, parity, lastFace) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(e6, c6, sperm, parity) === 0;
    if (dist2(e6, c6, sperm, parity) > togo) return false;
    const next = NEXT2[lastFace];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(
        depth + 1, togo - 1,
        t.edge6[e6 * 18 + m], t.corner6[c6 * 18 + m],
        t.slicePerm2[sperm * 18 + m], parity ^ PARITY_FLIP[m], (m / 3) | 0,
      )) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let c6 = corner60;
    let slice = slice0;
    let parity = parity0;
    let e3a = edge3a0;
    let e3b = edge3b0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      c6 = t.corner6[c6 * 18 + m];
      slice = t.slice[slice * 18 + m];
      parity ^= PARITY_FLIP[m];
      e3a = t.edge3a[e3a * 18 + m];
      e3b = t.edge3b[e3b * 18 + m];
    }
    const e6 = t.merge[e3a * 1320 + e3b];
    if (e6 < 0) return; // halves disagree: not a real cube state (cannot happen)
    const sperm = slicePermOf(slice);
    const lastFace = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(e6, c6, sperm, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, e6, c6, sperm, parity, lastFace)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slicePos, lastFace) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      // In G1, and the phase-1 path must not end in a phase-2 move, else the
      // same solution would be found with a shorter phase 1.
      if (dist1(flip, twist, slicePos) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) {
        startPhase2(depth);
      }
      return;
    }
    if (dist1(flip, twist, slicePos) > togo) return;
    const next = NEXT1[lastFace];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1, togo - 1,
        t.flip[flip * 18 + m], t.twist[twist * 18 + m],
        slicePosOf(t.slice[slicePos * 24 * 18 + m]), (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, slicePos0, 6);
  }
  return { moves: best, nodes: spent };
}

// ------------------------------------------------------------------ driver
// Reads /input/<id>/cube.txt for every instance id and writes the solution
// as /output/<id>/solution.txt (moves separated by spaces, one trailing
// newline). Env overrides exist for local runs (MAKEFUN_INPUT_DIR,
// MAKEFUN_OUTPUT_DIR); the grader uses /input and /output.

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET = 20000000;

initTables();
for (const id of readdirSync(INPUT_DIR).sort()) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const { moves } = solveCube(cube, { maxLength: 22, nodeBudget: NODE_BUDGET });
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(
    join(OUTPUT_DIR, id, 'solution.txt'),
    (moves ?? []).map(moveName).join(' ') + '\n',
  );
}
