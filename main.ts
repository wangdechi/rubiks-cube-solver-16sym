// Rubik's Cube solver, v10 — 16-symmetry phase-1 database + two-phase fallback.
// Design: a symmetry-reduced phase-1 distance table gives exact (to depth 9)
// phase-1 distances, which makes the phase-1 search far stronger than the
// usual (twist,flip) / (twist,slice) / (flip,slice) triple. On top of that,
// short "premove" prefixes are ranked by their exact phase-1 cost and tried
// in increasing total-cost order, so the search spends its node budget on the
// prefixes most likely to yield a short solution. A plain two-phase search
// (same tables, weak bound) is kept as a guaranteed fallback.
// Entry format: Node 22, no dependencies, reads /input/<id>/cube.txt
// (54 facelets, Kociemba order U R F D L B), writes /output/<id>/solution.txt.
// Deterministic: every budget is a node count, never a wall-clock time.
// Budgets chosen for the 60 s wall limit: 1M nodes per rotated view,
// 9M nodes total for the ranked-prefix search.
const { readFileSync, writeFileSync, readdirSync, mkdirSync } = require('node:fs');

const FACES = 'URFDLB';
const MOVE_NAMES = Array.from({ length: 18 }, (_, m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]);
// Corner / edge facelet positions (Kociemba numbering), and the face each belongs to.
const CORNER_POS = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_POS = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_FACES = CORNER_POS.map(a => a.map(i => (i / 9) | 0));
const EDGE_FACES = EDGE_POS.map(a => a.map(i => (i / 9) | 0));
const range = n => Array.from({ length: n }, (_, i) => i);
const zeros = n => Array(n).fill(0);
const solvedCube = () => ({ cp: range(8), co: zeros(8), ep: range(12), eo: zeros(12) });

// The six quarter-turns, as cubie permutations. Each entry is
// [corner perm, corner twist, edge perm, edge twist] for U, R, F, D, L, B.
const QUARTER_TURNS = [
  [[3, 0, 1, 2, 4, 5, 6, 7], zeros(8), [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], zeros(12)],
  [[4, 1, 2, 0, 7, 5, 6, 3], [2, 0, 0, 1, 1, 0, 0, 2], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], zeros(12)],
  [[1, 5, 2, 3, 0, 4, 6, 7], [1, 2, 0, 0, 2, 1, 0, 0], [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0]],
  [[0, 1, 2, 3, 5, 6, 7, 4], zeros(8), [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], zeros(12)],
  [[0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 2, 0, 0, 2, 1, 0], [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], zeros(12)],
  [[0, 1, 3, 7, 4, 5, 2, 6], [0, 0, 1, 2, 0, 0, 2, 1], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]],
].map(([cp, co, ep, eo]) => ({ cp, co, ep, eo }));

// Compose two cubie states: mul(a, b) applies b first, then a.
function compose(a, b) {
  return {
    cp: b.cp.map(i => a.cp[i]),
    co: b.cp.map((i, j) => (a.co[i] + b.co[j]) % 3),
    ep: b.ep.map(i => a.ep[i]),
    eo: b.ep.map((i, j) => a.eo[i] ^ b.eo[j]),
  };
}
const ALL_MOVES = QUARTER_TURNS.flatMap(t => [t, compose(t, t), compose(compose(t, t), t)]);
function invertCube(a) {
  const b = solvedCube();
  for (let i = 0; i < 8; i++) { b.cp[a.cp[i]] = i; b.co[a.cp[i]] = (3 - a.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { b.ep[a.ep[i]] = i; b.eo[a.ep[i]] = a.eo[i]; }
  return b;
}
function parseFacelets(s) {
  s = s.trim();
  if (s.length !== 54) throw Error('facelets length');
  const centers = range(6).map(i => s[i * 9 + 4]);
  const f = Array.from(s, x => centers.indexOf(x));
  const a = solvedCube();
  for (let i = 0; i < 8; i++) {
    let o = 0;
    while (o < 3 && f[CORNER_POS[i][o]] !== 0 && f[CORNER_POS[i][o]] !== 3) o++;
    if (o === 3) throw Error('corner');
    const p = CORNER_FACES.findIndex(c => c[1] === f[CORNER_POS[i][(o + 1) % 3]] && c[2] === f[CORNER_POS[i][(o + 2) % 3]]);
    if (p < 0) throw Error('corner colors');
    a.cp[i] = p; a.co[i] = o % 3;
  }
  for (let i = 0; i < 12; i++) {
    const x = f[EDGE_POS[i][0]], y = f[EDGE_POS[i][1]];
    const p = EDGE_FACES.findIndex(c => (c[0] === x && c[1] === y) || (c[0] === y && c[1] === x));
    if (p < 0) throw Error('edge');
    a.ep[i] = p; a.eo[i] = EDGE_FACES[p][0] === x ? 0 : 1;
  }
  return a;
}
function toFacelets(a) {
  const f = Array.from({ length: 54 }, (_, i) => (i / 9) | 0);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) f[CORNER_POS[i][(j + a.co[i]) % 3]] = CORNER_FACES[a.cp[i]][j];
  for (let i = 0; i < 12; i++) for (let j = 0; j < 2; j++) f[EDGE_POS[i][(j + a.eo[i]) % 2]] = EDGE_FACES[a.ep[i]][j];
  return f;
}
// A whole-cube rotation, given as a permutation of the six faces.
// Returns the facelet permutation plus the move remapping (forward / inverse).
function makeRotation(faceMap) {
  const p = range(54);
  for (const list of [CORNER_POS, EDGE_POS]) for (const a of list) {
    const b = list.find(b => a.every(i => b.some(j => faceMap[(i / 9) | 0] === ((j / 9) | 0))));
    if (!b) throw Error('rotation');
    for (const i of a) p[i] = b.find(j => ((j / 9) | 0) === faceMap[(i / 9) | 0]);
  }
  for (let i = 0; i < 6; i++) p[i * 9 + 4] = faceMap[i] * 9 + 4;
  return {
    map: faceMap, p,
    fwd: range(18).map(m => faceMap[(m / 3) | 0] * 3 + m % 3),
    inv: range(18).map(m => faceMap.indexOf((m / 3) | 0) * 3 + m % 3),
  };
}
// Four rotations used for the views: identity and the three that cycle the axes.
const VIEW_ROTATIONS = [
  makeRotation([0, 1, 2, 3, 4, 5]),
  makeRotation([1, 3, 2, 4, 0, 5]),
  makeRotation([2, 1, 3, 5, 4, 0]),
  makeRotation([3, 1, 5, 0, 4, 2]),
];
function rotateCube(a, r) {
  const f = toFacelets(a), g = zeros(54);
  for (let i = 0; i < 54; i++) g[r.p[i]] = r.map[f[i]];
  return parseFacelets(g.map(x => FACES[x]).join(''));
}
const OPPOSITE = [3, 4, 5, 0, 1, 2];
// Allowed next moves after a move whose face is `last` (6 = start).
// Forbids repeating the same face and forbids an opposite face after its
// partner when the partner's face index is smaller (canonical ordering).
const ALLOWED = Array.from({ length: 7 }, (_, last) => range(18).filter(m => {
  const f = (m / 3) | 0;
  return f !== last && !(last < 6 && OPPOSITE[last] === f && f < last);
}));
const PHASE2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const PHASE2_ALLOWED = ALLOWED.map(a => a.filter(m => PHASE2_MOVES.includes(m)));
function reverseMoves(p) {
  return p.slice().reverse().map(m => (m % 3 === 1 ? m : m % 3 === 0 ? m + 2 : m - 2));
}

// ---- Coordinates: permutation rank / orientation packing --------------------
// Lehmer-code rank of a permutation (first k entries of an n-permutation).
function permRank(p, n) {
  let r = 0, used = 0;
  for (let i = 0; i < p.length; i++) {
    const x = p[i];
    let b = used & ((1 << x) - 1);
    b = b - ((b >>> 1) & 0x5555); b = (b & 0x3333) + ((b >>> 2) & 0x3333);
    b = (b + (b >>> 4)) & 0x0f0f; b = (b + (b >>> 8)) & 31;
    r = r * (n - i) + x - b; used |= 1 << x;
  }
  return r;
}
function permUnrank(r, n, k) {
  const a = zeros(k), pool = range(n);
  for (let i = k - 1; i >= 0; i--) { a[i] = r % (n - i); r = (r / (n - i)) | 0; }
  for (let i = 0; i < k; i++) a[i] = pool.splice(a[i], 1)[0];
  return a;
}
// Pack k orientation values (base b) into one integer; the last one is implied
// by the parity / sum constraint when `parity` is set.
function packOri(a, b, k) {
  let x = 0;
  for (let i = 0; i < k; i++) x = x * b + a[i];
  return x;
}
function unpackOri(x, b, k, parity) {
  const a = zeros(k + (parity ? 1 : 0));
  let s = 0;
  for (let i = k - 1; i >= 0; i--) { a[i] = x % b; s += a[i]; x = (x / b) | 0; }
  if (parity) a[k] = (b - s % b) % b;
  return a;
}
// Transition table: for every coordinate value and every move, the new value.
function buildTable(n, fn, ms = range(18)) {
  const t = new Uint16Array(n * 18);
  for (let i = 0; i < n; i++) for (const m of ms) t[i * 18 + m] = fn(i, m);
  return t;
}
const TWIST_T = buildTable(2187, (i, m) => {
  const a = unpackOri(i, 3, 7, true), b = ALL_MOVES[m];
  return packOri(b.cp.map((p, j) => (a[p] + b.co[j]) % 3), 3, 7);
});
const FLIP_T = buildTable(2048, (i, m) => {
  const a = unpackOri(i, 2, 11, true), b = ALL_MOVES[m];
  return packOri(b.ep.map((p, j) => a[p] ^ b.eo[j]), 2, 11);
});
// Slice coordinate: which 4 of the 12 edges sit in the UD slice.
const SLICE_MASKS = range(4096).filter(x => { let n = 0; for (let y = x; y; y &= y - 1) n++; return n === 4; });
const SLICE_INDEX = new Int16Array(4096);
SLICE_MASKS.forEach((x, i) => { SLICE_INDEX[x] = i; });
const SLICE_SOLVED = SLICE_INDEX[3840];
const SLICE_T = buildTable(495, (i, m) => {
  let x = SLICE_MASKS[i], y = 0;
  for (let j = 0; j < 12; j++) if (x & (1 << ALL_MOVES[m].ep[j])) y |= 1 << j;
  return SLICE_INDEX[y];
});
const CORNER_PERM_T = buildTable(40320, (i, m) => {
  const a = permUnrank(i, 8, 8);
  return permRank(ALL_MOVES[m].cp.map(p => a[p]), 8);
}, PHASE2_MOVES);
const EDGE_PERM_T = buildTable(40320, (i, m) => {
  const a = permUnrank(i, 8, 8);
  return permRank(ALL_MOVES[m].ep.slice(0, 8).map(p => a[p]), 8);
}, PHASE2_MOVES);
const SLICE_PERM_T = buildTable(24, (i, m) => {
  const a = permUnrank(i, 4, 4);
  return permRank(ALL_MOVES[m].ep.slice(8).map(p => a[p - 8]), 4);
}, PHASE2_MOVES);
// Joint pruning table: BFS distances on the product of two coordinates.
function buildPairTable(A, B, na, nb, goalA, goalB, ms = range(18)) {
  const d = new Uint8Array(na * nb);
  d.fill(255);
  const q = new Uint32Array(d.length);
  let h = 0, t = 1;
  q[0] = goalA * nb + goalB; d[q[0]] = 0;
  while (h < t) {
    const x = q[h++], a = ((x / nb) | 0) * 18, b = (x % nb) * 18, v = d[x] + 1;
    for (let j = 0; j < ms.length; j++) {
      const m = ms[j], y = A[a + m] * nb + B[b + m];
      if (d[y] === 255) { d[y] = v; q[t++] = y; }
    }
  }
  return d;
}
const TWIST_SLICE = buildPairTable(TWIST_T, SLICE_T, 2187, 495, 0, SLICE_SOLVED);
const FLIP_SLICE = buildPairTable(FLIP_T, SLICE_T, 2048, 495, 0, SLICE_SOLVED);
const TWIST_FLIP = buildPairTable(TWIST_T, FLIP_T, 2187, 2048, 0, 0);
const CORNER_SLICE2 = buildPairTable(CORNER_PERM_T, SLICE_PERM_T, 40320, 24, 0, 0, PHASE2_MOVES);
const EDGE_SLICE2 = buildPairTable(EDGE_PERM_T, SLICE_PERM_T, 40320, 24, 0, 0, PHASE2_MOVES);
// Phase-1 coordinates of a cube: (twist, flip, slice).
function phase1Coords(a) {
  let s = 0;
  for (let i = 0; i < 12; i++) if (a.ep[i] >= 8) s |= 1 << i;
  return [packOri(a.co, 3, 7), packOri(a.eo, 2, 11), SLICE_INDEX[s]];
}

// ---- Symmetry-reduced phase-1 database -------------------------------------
// The joint phase-1 coordinate is (twist, flip, slice): 2187 x 2048 x 495.
// Sixteen cube symmetries that keep the UD axis fixed (8 rotations, each
// with and without a mirror) act on (slice, flip) and on twist. Quotienting
// by them shrinks the (slice, flip) space 16-fold, so a BFS to depth 9 over
// (canonical rep, twist) is feasible at startup and gives EXACT phase-1
// distances out to depth 9 (states beyond the ball report 10, still a valid
// lower bound). This is what makes the phase-1 search strong enough to find
// 17-move solutions instead of 19-move ones.
function buildPhase1DB(maxDepth) {
  // The 16 axis-preserving symmetries, as face permutations.
  const syms = [];
  let g = range(6);
  const quarter = [0, 2, 4, 3, 5, 1], flipFaces = [3, 1, 5, 0, 4, 2];
  for (let i = 0; i < 4; i++) { syms.push(g, g.map(x => flipFaces[x])); g = g.map(x => quarter[x]); }
  const mirror = [0, 4, 2, 3, 1, 5];
  syms.push(...syms.map(a => a.map(x => mirror[x])));
  // For each symmetry: how it permutes corners / edges, whether it flips an
  // edge, and the induced maps on the twist / flip / slice coordinates plus
  // the flip-mask it contributes to the (slice, flip) pair.
  const symTwist = [], symFlip = [], symSlice = [], symFlipMask = [];
  for (let si = 0; si < syms.length; si++) {
    const r = syms[si];
    const cornerPerm = CORNER_FACES.map(a => CORNER_FACES.findIndex(b => a.every(x => b.includes(r[x]))));
    const edgePerm = EDGE_FACES.map(a => EDGE_FACES.findIndex(b => a.every(x => b.includes(r[x]))));
    const edgeFlip = EDGE_FACES.map((a, i) => +(r[a[0]] !== EDGE_FACES[edgePerm[i]][0]));
    const ct = new Uint16Array(2187), et = new Uint16Array(2048), st = new Uint16Array(495), fs = new Uint16Array(495);
    for (let i = 0; i < 2187; i++) {
      const x = unpackOri(i, 3, 7, true), y = zeros(8);
      for (let j = 0; j < 8; j++) y[cornerPerm[j]] = si < 8 ? x[j] : (3 - x[j]) % 3;
      ct[i] = packOri(y, 3, 7);
    }
    for (let i = 0; i < 2048; i++) {
      const x = unpackOri(i, 2, 11, true), y = zeros(12);
      for (let j = 0; j < 12; j++) y[edgePerm[j]] = x[j];
      et[i] = packOri(y, 2, 11);
    }
    for (let i = 0; i < 495; i++) {
      const x = SLICE_MASKS[i];
      let y = 0;
      const z = zeros(12);
      for (let j = 0; j < 12; j++) {
        if (x & (1 << j)) y |= 1 << edgePerm[j];
        z[edgePerm[j]] = edgeFlip[j] ^ (x & (1 << j) ? edgeFlip[8] : edgeFlip[0]);
      }
      st[i] = SLICE_INDEX[y]; fs[i] = packOri(z, 2, 11);
    }
    symTwist.push(ct); symFlip.push(et); symSlice.push(st); symFlipMask.push(fs);
  }
  // Canonical form of a (slice, flip) pair: the lowest member of its orbit,
  // stored as repIndex * 16 + the symmetry that maps the rep back to it.
  function symImage(s, e, j) { return symSlice[j][s] * 2048 + (symFlip[j][e] ^ symFlipMask[j][s]); }
  const canon = new Int32Array(495 * 2048);
  canon.fill(-1);
  const reps = [], stabilizers = [];
  for (let x = 0; x < canon.length; x++) {
    if (canon[x] >= 0) continue;
    const s = x >>> 11, e = x & 2047, idx = reps.length;
    let stab = 0;
    reps.push(x);
    for (let j = 0; j < 16; j++) {
      const y = symImage(s, e, j);
      if (y === x) stab |= 1 << j;
      if (canon[y] < 0) {
        for (let k = 0; k < 16; k++) if (symImage(y >>> 11, y & 2047, k) === x) { canon[y] = idx * 16 + k; break; }
      }
    }
    stabilizers.push(stab);
  }
  // Transition table on canonical reps: rep + move -> canonical rep of the result.
  const repTrans = new Uint32Array(reps.length * 18);
  for (let i = 0; i < reps.length; i++) {
    const s = reps[i] >>> 11, e = reps[i] & 2047;
    for (let m = 0; m < 18; m++) repTrans[i * 18 + m] = canon[SLICE_T[s * 18 + m] * 2048 + FLIP_T[e * 18 + m]];
  }
  // BFS over (rep, twist). Distances are stored +1 in 4-bit nibbles so that
  // 0 means "outside the explored ball".
  const dist = new Uint8Array(Math.ceil(reps.length * 2187 / 2));
  const getDist = x => (dist[x >>> 1] >>> ((x & 1) * 4)) & 15;
  const putDist = (x, d) => { dist[x >>> 1] |= d << ((x & 1) * 4); };
  let frontier = new Uint32Array(1 << 23), next = new Uint32Array(1 << 23), len = 0, nlen = 0;
  function addState(rep, twist, d) {
    const x = rep * 2187 + twist;
    if (getDist(x)) return;
    putDist(x, d);
    if (d <= maxDepth) {
      if (nlen === next.length) throw Error('phase frontier overflow');
      next[nlen++] = x;
    }
    // The rep is canonical, so every symmetry image of this state has the
    // same rep and a twist given by the symmetry's twist map.
    let bits = stabilizers[rep] & ~1;
    while (bits) {
      const j = 31 - Math.clz32(bits & -bits);
      bits &= bits - 1;
      const y = rep * 2187 + symTwist[j][twist];
      if (!getDist(y)) {
        putDist(y, d);
        if (d <= maxDepth) {
          if (nlen === next.length) throw Error('phase frontier overflow');
          next[nlen++] = y;
        }
      }
    }
  }
  const startCanon = canon[SLICE_SOLVED * 2048];
  addState(startCanon >>> 4, 0, 1);
  [frontier, next] = [next, frontier]; len = nlen;
  for (let d = 1; d <= maxDepth; d++) {
    nlen = 0;
    for (let h = 0; h < len; h++) {
      const x = frontier[h], rep = (x / 2187) | 0, twist = x % 2187;
      const repOff = rep * 18, twistOff = twist * 18;
      for (let m = 0; m < 18; m++) {
        const y = repTrans[repOff + m];
        addState(y >>> 4, symTwist[y & 15][TWIST_T[twistOff + m]], d + 1);
      }
    }
    [frontier, next] = [next, frontier]; len = nlen;
  }
  // Exact phase-1 distance (0..9) for a (twist, flip, slice) triple, or 10
  // when the state lies outside the depth-9 ball (still an admissible bound).
  return function phase1Bound(twist, flip, slice) {
    const y = canon[slice * 2048 + flip];
    const x = (y >>> 4) * 2187 + symTwist[y & 15][twist];
    return (getDist(x) || maxDepth + 2) - 1;
  };
}
const PHASE1_BOUND = buildPhase1DB(9);
function strongBound(twist, flip, slice) { return PHASE1_BOUND(twist, flip, slice); }

// ---- Search: phase-1 DFS with the strong bound, phase-2 DFS ----------------
let nodeCount = 0, nodeCap = 0, bestPath = [], searchPath = new Int8Array(32), searchRoot;
function dfsPhase2(cornerPerm, edgePerm, slicePerm, depth, lastFace, k) {
  if (++nodeCount > nodeCap) return false;
  if (CORNER_SLICE2[cornerPerm * 24 + slicePerm] > depth || EDGE_SLICE2[edgePerm * 24 + slicePerm] > depth) return false;
  if (!depth) return cornerPerm === 0 && edgePerm === 0 && slicePerm === 0;
  for (const m of PHASE2_ALLOWED[lastFace]) {
    searchPath[k] = m;
    if (dfsPhase2(CORNER_PERM_T[cornerPerm * 18 + m], EDGE_PERM_T[edgePerm * 18 + m], SLICE_PERM_T[slicePerm * 18 + m], depth - 1, (m / 3) | 0, k + 1)) return true;
    if (nodeCount > nodeCap) return false;
  }
  return false;
}
function dfsPhase1(twist, flip, slice, depth, lastFace, k, totalLimit) {
  if (++nodeCount > nodeCap) return false;
  if (strongBound(twist, flip, slice) > depth) return false;
  if (depth === 0) {
    if (twist || flip || slice !== SLICE_SOLVED) return false;
    // In the subgroup: apply the phase-1 path to the root, then solve the
    // remaining permutation with phase-2, trying increasing depths.
    let a = searchRoot;
    for (let i = 0; i < k; i++) a = compose(a, ALL_MOVES[searchPath[i]]);
    const cp = permRank(a.cp, 8), ep = permRank(a.ep.slice(0, 8), 8), sp = permRank(a.ep.slice(8).map(v => v - 8), 4);
    const lo = Math.max(CORNER_SLICE2[cp * 24 + sp], EDGE_SLICE2[ep * 24 + sp]);
    for (let j = lo; j <= totalLimit - k; j++) {
      if (dfsPhase2(cp, ep, sp, j, lastFace, k)) { bestPath = Array.from(searchPath.slice(0, k + j)); return true; }
      if (nodeCount > nodeCap) break;
    }
    return false;
  }
  for (const m of ALLOWED[lastFace]) {
    searchPath[k] = m;
    if (dfsPhase1(TWIST_T[twist * 18 + m], FLIP_T[flip * 18 + m], SLICE_T[slice * 18 + m], depth - 1, (m / 3) | 0, k + 1, totalLimit)) return true;
    if (nodeCount > nodeCap) return false;
  }
  return false;
}
// Two-phase search on one cube, capped at `budget` nodes. Returns the move
// list (as indices) or null. Tries increasing phase-1 depths from the strong
// bound up to 15.
function twoPhase(a, totalLimit, budget) {
  searchRoot = a; nodeCount = 0; nodeCap = budget; bestPath = [];
  const [twist, flip, slice] = phase1Coords(a);
  for (let d = strongBound(twist, flip, slice); d <= Math.min(15, totalLimit); d++) {
    if (dfsPhase1(twist, flip, slice, d, 6, 0, totalLimit)) return bestPath;
    if (nodeCount > nodeCap) break;
  }
  return null;
}
function isSolvedAfter(a, p) {
  for (const m of p) a = compose(a, ALL_MOVES[m]);
  return a.cp.every((x, i) => x === i && !a.co[i]) && a.ep.every((x, i) => x === i && !a.eo[i]);
}
// Merge consecutive moves on the same face, and collapse f / opposite(f) / f.
function reduceMoves(p) {
  const a = [];
  for (const m of p) {
    const f = (m / 3) | 0, i = a.length - 1;
    if (i >= 0 && ((a[i] / 3) | 0) === f) {
      const t = (a[i] % 3 + 1 + m % 3 + 1) % 4;
      a.pop();
      if (t) a.push(f * 3 + t - 1);
    } else if (i >= 1 && ((a[i - 1] / 3) | 0) === f && ((a[i] / 3) | 0) === OPPOSITE[f]) {
      const z = a.pop(), t = (a.pop() % 3 + 1 + m % 3 + 1) % 4;
      if (t) a.push(f * 3 + t - 1);
      a.push(z);
    } else a.push(m);
  }
  return a;
}
function solveCube(a) {
  let incumbent = null;
  function accept(p) {
    if (p) {
      p = reduceMoves(p);
      if (!incumbent || p.length < incumbent.length) {
        if (!isSolvedAfter(a, p)) throw Error('invalid solution');
        incumbent = p;
      }
    }
  }
  accept(twoPhase(a, 30, 4_000_000));
  if (!incumbent) accept(twoPhase(a, 30, 10_000_000));
  if (!incumbent) throw Error('fallback failed');
  // Rotated views (3 rotations x the cube and its inverse), each given a
  // bounded two-phase search; a shorter solution in any view wins.
  const views = [];
  for (let pass = 0; pass < 2; pass++) for (let r = 0; r < 3; r++) {
    const v = rotateCube(pass ? invertCube(a) : a, VIEW_ROTATIONS[r]);
    views.push({ v, r, pass });
    const p = twoPhase(v, incumbent.length - 1, 1_000_000);
    if (p) {
      const mapped = p.map(m => VIEW_ROTATIONS[r].inv[m]);
      accept(pass ? reverseMoves(mapped) : mapped);
    }
  }
  // Ranked short prefixes ("premoves"): enumerate 1-3 move prefixes, score
  // each by prefix length + exact phase-1 distance of the resulting cube,
  // and search the cheapest ones first for a shorter total solution.
  const candidates = [];
  for (let vi = 0; vi < views.length; vi++) {
    const { v } = views[vi];
    const seq = [];
    (function gen(b, k, lastFace) {
      if (k) {
        const x = compose(b, v);
        const [c, e, s] = phase1Coords(x), h = strongBound(c, e, s);
        if (h + k <= 12) candidates.push({ vi, x, p: seq.slice(), h, k, cost: h + k });
      }
      if (k === 3) return;
      for (const m of ALLOWED[lastFace]) {
        if (k === 0 && PHASE2_MOVES.includes(m)) continue;
        seq.push(m);
        gen(compose(b, ALL_MOVES[m]), k + 1, (m / 3) | 0);
        seq.pop();
      }
    })(solvedCube(), 0, 6);
  }
  candidates.sort((x, y) => x.cost - y.cost || x.h - y.h || x.vi - y.vi);
  let spent = 0;
  for (let extra = 0; extra <= 3; extra++) {
    for (const c of candidates) {
      if (spent >= 9_000_000 || incumbent.length <= 14) break;
      if (c.cost + extra > incumbent.length - 7) break;
      const d = c.h + extra, lim = incumbent.length - 1 - c.k;
      if (d > lim) continue;
      searchRoot = c.x; nodeCount = 0; nodeCap = Math.min(100_000, 9_000_000 - spent); bestPath = [];
      const [co, eo, s] = phase1Coords(searchRoot);
      if (dfsPhase1(co, eo, s, d, 6, 0, lim)) {
        const v = views[c.vi];
        const p = bestPath.concat(c.p).map(m => VIEW_ROTATIONS[v.r].inv[m]);
        accept(v.pass ? reverseMoves(p) : p);
      }
      spent += nodeCount;
    }
    if (spent >= 9_000_000 || incumbent.length <= 14) break;
  }
  return incumbent;
}
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
function main() {
  for (const id of readdirSync(INPUT_DIR).sort()) {
    const a = parseFacelets(readFileSync(INPUT_DIR + '/' + id + '/cube.txt', 'utf8'));
    const p = solveCube(a);
    mkdirSync(OUTPUT_DIR + '/' + id, { recursive: true });
    writeFileSync(OUTPUT_DIR + '/' + id + '/solution.txt', p.map(m => MOVE_NAMES[m]).join(' ') + '\n');
  }
}
if (process.argv.includes('--test')) {
  let seed = 123456789;
  function rand() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; }
  for (let i = 0; i < 10; i++) {
    let a = solvedCube(), last = 6;
    const s = [];
    for (let j = 0; j < 16 + i % 3; j++) {
      const options = ALLOWED[last], m = options[rand() % options.length];
      s.push(m); a = compose(a, ALL_MOVES[m]); last = (m / 3) | 0;
    }
    const t = Date.now(), p = solveCube(a);
    console.log(i, s.length, p.length, Date.now() - t, isSolvedAfter(a, p));
  }
} else main();
