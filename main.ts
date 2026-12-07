// Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026".
//
// Herbert Kociemba's two-phase algorithm, implemented from scratch here: the cube model, the
// coordinates, the move and pruning tables and the search are all written for this entry. The
// search looks for the SHORTEST solution it can find inside a fixed node budget (deterministic:
// it counts nodes, never the clock), over the cube and its inverse, so it beats a first-solution
// two-phase run. One run answers every cube in the input directory within 60 seconds.
//
// Entry point: node main.ts (node 22). Reads $MAKEFUN_INPUT_DIR/<id>/cube.txt (54 facelet letters,
// Kociemba order U R F D L B) and writes $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (moves separated by
// single spaces, half-turn metric: U, U2 and U' each count one move).
//
// No dependencies, no network, no randomness, no wall-clock decisions: two runs on the same input
// write the same bytes.

import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---------------------------------------------------------------- cube model
//
// A cube as cubies: cp/co (8 corners), ep/eo (12 edges). Corner slots URF, UFL, ULB, UBR, DFR,
// DLF, DBL, DRB; edge slots UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR. A move number is
// face * 3 + power: power 0 a clockwise quarter turn, 1 a half turn, 2 a counter-clockwise quarter
// turn (as seen looking at the face). The six basic turns below are the cube's definition: for each
// face, where every cubie goes (cp/ep) and how its orientation changes (co/eo).

const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet positions of each cubie (Kociemba's net): CORNER_FACELET[i][n] is the facelet holding the
// n-th colour of the corner in slot i (n = 0 is the U/D colour), EDGE_FACELET likewise.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const inverseMove = (m) => (m / 3 | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1);

/** A fresh solved cube as plain arrays. */
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Scratch arrays so turnFace allocates nothing (table building calls it millions of times).
const _cp = new Array(8), _co = new Array(8), _ep = new Array(12), _eo = new Array(12);

/** Applies one basic face turn (0..5) to a cube, in place. */
function turnFace(c, face) {
  const m = BASIC[face];
  for (let i = 0; i < 8; i++) { _cp[i] = c.cp[m.cp[i]]; _co[i] = (c.co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { _ep[i] = c.ep[m.ep[i]]; _eo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2; }
  for (let i = 0; i < 8; i++) { c.cp[i] = _cp[i]; c.co[i] = _co[i]; }
  for (let i = 0; i < 12; i++) { c.ep[i] = _ep[i]; c.eo[i] = _eo[i]; }
}

/** Applies move number m (0..17) to a cube, in place. */
function turn(c, m) {
  const face = (m / 3) | 0;
  for (let k = 0; k <= m % 3; k++) turnFace(c, face);
}

function applyMoves(c, moves) {
  for (const m of moves) turn(c, m);
  return c;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** The inverse cube: the moves that undo this cube, as a cube. */
function inverseCube(c) {
  const inv = solvedCube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}

/** Inverts a move sequence: reverse order, invert each move. */
function inverseMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = inverseMove(moves[moves.length - 1 - i]);
  return out;
}

/** The cube a 54-letter facelet string names, or null when it names none a cube can be in. */
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates
//
// Phase 1 tracks (twist, flip, slice): corner orientation (3^7 = 2187), edge orientation (2^11 =
// 2048) and the positions of the four middle-slice edges FR, FL, BL, BR (C(12,4) = 495). Phase 1
// ends when twist = 0, flip = 0 and the slice edges sit in the slice. Phase 2 tracks the corner
// permutation (8! = 40320), the permutation of the eight U/D edges (8! = 40320) and the permutation
// of the four slice edges (4! = 24); phase-2 moves are U, U2, U', R2, F2, D, D2, D', L2, B2.

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FRTBR = 11880, N_CP = 40320, N_EPUD = 40320;
const SLICE_SOLVED = 494; // colex rank of the slice edges sitting at positions 8, 9, 10, 11
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U U2 U' R2 F2 D D2 D' L2 B2

function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function twistOf(co) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + co[i]; return v; }
function flipOf(eo) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + eo[i]; return v; }

function setTwist(c, t) {
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
}
function setFlip(c, f) {
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = f % 2; s += c.eo[i]; f = (f / 2) | 0; }
  c.eo[11] = (2 - (s % 2)) % 2;
}

/** Colex rank of four sorted positions p0 < p1 < p2 < p3 (0..11). */
function sliceRank(p) { return cnk(p[0], 1) + cnk(p[1], 2) + cnk(p[2], 3) + cnk(p[3], 4); }
/** Inverse: the four sorted positions of rank s. */
function sliceUnrank(s) {
  const p = [0, 0, 0, 0];
  let rem = s;
  for (let k = 4; k >= 1; k--) {
    let v = k - 1;
    while (cnk(v + 1, k) <= rem) v++;
    p[k - 1] = v;
    rem -= cnk(v, k);
  }
  return p;
}

/** The slice coordinate of a cube: where its four slice edges (8..11) sit. */
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return sliceRank(p);
}

/** Lehmer code of a permutation (array of distinct 0..n-1). */
function lehmer(a) {
  let v = 0;
  for (let i = 0; i < a.length; i++) {
    let c = 0;
    for (let j = i + 1; j < a.length; j++) if (a[j] < a[i]) c++;
    v += c * FACT[a.length - 1 - i];
  }
  return v;
}
/** Inverse Lehmer code: the permutation of 0..n-1 with code v. */
function unlehmer(v, n, out) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (v / f) | 0;
    v %= f;
    out[i] = pool.splice(d, 1)[0];
  }
  return out;
}

function cpIndexOf(cp) { return lehmer(cp); }
function epUDIndexOf(ep) { return lehmer(ep.slice(0, 8)); }

/** FRtoBR coordinate: slice rank * 24 + Lehmer code of the slice edges' order. */
function frtbrOf(ep) {
  const pos = [], order = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { pos.push(i); order.push(ep[i] - 8); }
  return sliceRank(pos) * 24 + lehmer(order);
}

function setSlice(c, s) {
  const p = sliceUnrank(s);
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let r = 0;
  for (let i = 0; i < 12; i++) {
    if (p.includes(i)) c.ep[i] = 8 + p.indexOf(i);
    else c.ep[i] = rest[r++];
    c.eo[i] = 0;
  }
}
function setFRtoBR(c, v) {
  const s = (v / 24) | 0, perm = v % 24;
  const p = sliceUnrank(s);
  const order = unlehmer(perm, 4, [0, 0, 0, 0]);
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let r = 0;
  for (let i = 0; i < 12; i++) {
    if (p.includes(i)) c.ep[i] = 8 + order[p.indexOf(i)];
    else c.ep[i] = rest[r++];
    c.eo[i] = 0;
  }
}
function setCp(c, v) { unlehmer(v, 8, c.cp); for (let i = 0; i < 8; i++) c.co[i] = 0; }
function setEpUD(c, v) {
  unlehmer(v, 8, c.ep);
  for (let i = 8; i < 12; i++) c.ep[i] = i;
  for (let i = 0; i < 12; i++) c.eo[i] = 0;
}

/** Move table for a coordinate: table[i * 18 + m] is the coordinate after move m. */
function buildMoveTable(size, setFn, getFn) {
  const table = new Int32Array(size * 18);
  const c = solvedCube();
  for (let i = 0; i < size; i++) {
    setFn(c, i);
    for (let face = 0; face < 6; face++) {
      for (let k = 0; k < 3; k++) { turnFace(c, face); table[i * 18 + face * 3 + k] = getFn(c); }
      turnFace(c, face); // fourth quarter turn restores the cube
    }
  }
  return table;
}

const cornerParity = (cp) => {
  let s = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cp[i] > cp[j]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
//
// Move tables (coordinate after each of the 18 moves) and pruning tables (a lower bound on the
// moves still needed, from a breadth-first search). Built once at startup; the search then runs on
// table lookups alone.

const T = {};

// Phase-2 move restriction: after a move of face f, the next face is neither f nor (for opposite
// faces) the one that would undo it; opposite faces only in the order U D, R L, F B.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++)
    if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));

function buildPrune(size, moves, next, root) {
  const table = new Uint8Array(size).fill(255);
  table[root] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = root;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i];
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) { table[j] = d + 1; queue[tail++] = j; }
    }
  }
  return table;
}

const ALL18 = Array.from({ length: 18 }, (_, m) => m);

function initTables() {
  if (T.ready) return;
  T.twistMove = buildMoveTable(N_TWIST, (c, i) => setTwist(c, i), (c) => twistOf(c.co));
  T.flipMove = buildMoveTable(N_FLIP, (c, i) => setFlip(c, i), (c) => flipOf(c.eo));
  T.frtbrMove = buildMoveTable(N_FRTBR, (c, i) => setFRtoBR(c, i), (c) => frtbrOf(c.ep));
  T.cpMove = buildMoveTable(N_CP, (c, i) => setCp(c, i), (c) => cpIndexOf(c.cp));
  T.epUDMove = buildMoveTable(N_EPUD, (c, i) => setEpUD(c, i), (c) => epUDIndexOf(c.ep));
  // Slice coordinate after a move (depends only on the slice part of FRtoBR).
  T.sliceMove = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++)
    for (let m = 0; m < 18; m++) T.sliceMove[s * 18 + m] = (T.frtbrMove[s * 24 * 18 + m] / 24) | 0;
  // Slice-edge permutation after a phase-2 move (the slice stays put, so the slice is SLICE_SOLVED).
  T.spMove = new Int32Array(24 * 18);
  for (let sp = 0; sp < 24; sp++)
    for (let m = 0; m < 18; m++) T.spMove[sp * 18 + m] = T.frtbrMove[(SLICE_SOLVED * 24 + sp) * 18 + m] % 24;

  T.p1twist = buildPrune(N_SLICE * N_TWIST, ALL18, (i, m) => {
    const slice = (i / N_TWIST) | 0, twist = i % N_TWIST;
    return T.sliceMove[slice * 18 + m] * N_TWIST + T.twistMove[twist * 18 + m];
  }, SLICE_SOLVED * N_TWIST);
  T.p1flip = buildPrune(N_SLICE * N_FLIP, ALL18, (i, m) => {
    const slice = (i / N_FLIP) | 0, flip = i % N_FLIP;
    return T.sliceMove[slice * 18 + m] * N_FLIP + T.flipMove[flip * 18 + m];
  }, SLICE_SOLVED * N_FLIP);
  T.p2cp = buildPrune(N_CP * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2, sp = ((i / 2) | 0) % 24, cp = ((i / 2 / 24) | 0);
    const np = parity ^ (m % 3 === 1 ? 0 : 1);
    return (T.cpMove[cp * 18 + m] * 24 + T.spMove[sp * 18 + m]) * 2 + np;
  }, 0);
  T.p2ep = buildPrune(N_EPUD * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2, sp = ((i / 2) | 0) % 24, ep = ((i / 2 / 24) | 0);
    const np = parity ^ (m % 3 === 1 ? 0 : 1);
    return (T.epUDMove[ep * 18 + m] * 24 + T.spMove[sp * 18 + m]) * 2 + np;
  }, 0);
  T.ready = true;
}

// ---------------------------------------------------------------- the search
//
// Iterative deepening over phase 1 (into the subgroup <U, D, R2, F2, L2, B2>), then an optimal
// phase-2 search inside it for every phase-1 prefix found, keeping the shortest total. The search
// spends a fixed number of nodes, never wall-clock time, so it is deterministic.

const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

function solveCube(cube, nodeBudget, maxLength = 22) {
  const flip0 = flipOf(cube.eo);
  const twist0 = twistOf(cube.co);
  const slice0 = sliceOf(cube.ep);
  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.p1flip[slice * N_FLIP + flip], T.p1twist[slice * N_TWIST + twist]);
  const dist2 = (cp, ep, sp, parity) =>
    Math.max(T.p2cp[(cp * 24 + sp) * 2 + parity], T.p2ep[(ep * 24 + sp) * 2 + parity]);

  function phase2(depth, togo, cp, ep, sp, parity, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(cp, ep, sp, parity) === 0;
    if (dist2(cp, ep, sp, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.cpMove[cp * 18 + m], T.epUDMove[ep * 18 + m],
        T.spMove[sp * 18 + m], parity ^ (m % 3 === 1 ? 0 : 1), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // The cube the phase-1 prefix reaches: rebuild it by replaying the prefix.
    const g = cloneCube(cube);
    for (let i = 0; i < d1; i++) turn(g, path[i]);
    const cp = cpIndexOf(g.cp);
    const ep = epUDIndexOf(g.ep);
    const sp = frtbrOf(g.ep) % 24;
    const parity = cornerParity(g.cp);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(cp, ep, sp, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, cp, ep, sp, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flipMove[flip * 18 + m], T.twistMove[twist * 18 + m],
        T.sliceMove[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// ---------------------------------------------------------------- driver
//
// Node budget per view (the cube and its inverse). Fixed, so the run is deterministic and its
// length depends only on the input. Tuned so the whole set stays well inside 60 seconds.

const NODES_PER_VIEW = Number(process.env.NODES_PER_VIEW ?? 10000000);

function solveOne(cube) {
  let best = null;
  let bestNodes = 0;
  for (const [view, invert] of [[cube, false], [inverseCube(cube), true]]) {
    const r = solveCube(view, NODES_PER_VIEW);
    bestNodes += r.nodes;
    if (process.env.DEBUG) console.error(`  view ${invert ? 'inverse' : 'direct'}: ${r.moves === null ? 'none' : r.moves.length + ' moves'} (${r.nodes} nodes)`);
    if (r.moves) {
      const moves = invert ? inverseMoves(r.moves) : r.moves;
      if (!best || moves.length < best.length) best = moves;
    }
  }
  if (best === null) {
    // No solution inside the budget: spend twice as much once, rather than answer nothing.
    const r = solveCube(cube, NODES_PER_VIEW * 2);
    bestNodes += r.nodes;
    if (r.moves) best = r.moves;
  }
  return { moves: best, nodes: bestNodes };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const { moves, nodes } = solveOne(cube);
  console.error(`${id}: ${moves === null ? 'no solution' : moves.length + ' moves'} (${nodes} nodes)`);
  mkdirSync(join(O, id), { recursive: true });
  chmodSync(join(O, id), 0o755); // the grader reads /output as another user: directories must be 0755
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
  chmodSync(join(O, id, 'solution.txt'), 0o644); // ...and files 0644, whatever the umask is
}
