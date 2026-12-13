// Headless level solver: searches for a sequence of setVar inputs that wins a level.
//   node tools/solve.js g1                 solve one level, print the input sequence
//   node tools/solve.js --all              solvable? time to exit, pickups, for every level
//   options: --seed N  --beam B  --kids K  --time S (sim seconds)  --tries T  --json
//            --hold A,B  input hold range in steps (default 30,60 = 0.25..0.5 s)
//            --human     also print, per level, the smallest gap between two input changes
//            --robust    human timing: casual winning solutions are replayed 200 times with every
//                        input change shifted by uniform ±0.20 s (order kept); prints the best
//                        win rate per level, that solution and where the failures end
//            --casual    play like a person: every input held >= 0.6 s, coarse values only
//                        (e.g. g in 45° steps, μ in quarters), one variable per change, at most
//                        8 changes on one-variable levels and 12 on multi-variable levels
// Method: beam search over piecewise-constant inputs (each held 0.1–0.25 s). Nodes are scored by
// pickups taken and the geodesic (wall-aware) distance to the next target (nearest untaken
// pickup, then the exit), computed once per level on a 10 px grid. Nodes are de-duplicated by
// (cell, velocity bucket, pickups, doors). Every reported solution is re-played on a fresh world.
"use strict";
const path = require("path");
require(path.join(__dirname, "..", "js", "physics.js"));
require(path.join(__dirname, "..", "js", "levels.js"));
const FNP = globalThis.FNP, P = FNP.Physics, STEP = P.STEP;

// ---------------------------------------------------------------- helpers
function rng(seed) {   // mulberry32
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0; let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function allLevels() { const out = []; for (const c of FNP.LEVELS.chapters) for (const l of c.levels) out.push(l); return out; }
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}

// ---------------------------------------------------------------- geodesic distance fields
const CELL = 10;
// Inputs are held for HOLD_MIN..HOLD_MAX steps (30..60 = 0.25..0.5 s), so a found solution never
// needs two input changes closer than 0.25 s — a human can play it (see --human).
let HOLD_MIN = 30, HOLD_MAX = 60;
function makeGrid(level) {
  const W = level.size ? level.size.w : 1280, H = level.size ? level.size.h : 720;
  const gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL);
  const r = (level.hero.r || 18) * 0.8;
  const blocked = new Uint8Array(gw * gh);
  const segs = [];
  const add = (list) => (list || []).forEach(w => { const p = w.pts, n = w.closed ? p.length : p.length - 1; for (let i = 0; i < n; i++) segs.push([p[i], p[(i + 1) % p.length], !!w.ink]); });
  add(level.walls);                      // doors are treated as passable (they open)
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const x = (gx + 0.5) * CELL, y = (gy + 0.5) * CELL;
    let b = false;
    for (const s of segs) { if (segDist(x, y, s[0][0], s[0][1], s[1][0], s[1][1]) < (s[2] ? r * 1.6 : r)) { b = true; break; } }
    if (!b) for (const k of (level.inks || [])) if (Math.hypot(x - k.x, y - k.y) < (k.r || 20) + r * 1.6) b = true;
    if (!b) for (const c of (level.charges || [])) if (Math.hypot(x - c.x, y - c.y) < (c.r || 14) + r) b = true;
    blocked[gy * gw + gx] = b ? 1 : 0;
  }
  return { gw, gh, blocked };
}
// Dijkstra (8-neighbour) from all cells for which isTarget(x, y) is true.
function field(grid, isTarget) {
  const { gw, gh, blocked } = grid, N = gw * gh;
  const d = new Float64Array(N).fill(1e9);
  const heap = [];
  const push = (i, v) => { heap.push([v, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  for (let i = 0; i < N; i++) { const x = (i % gw + 0.5) * CELL, y = (Math.floor(i / gw) + 0.5) * CELL; if (isTarget(x, y)) { d[i] = 0; push(i, 0); } }
  const nb = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
  while (heap.length) {
    const [v, i] = pop(); if (v > d[i]) continue;
    const x = i % gw, y = (i - x) / gw;
    for (const [dx, dy, c] of nb) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
      const j = ny * gw + nx; if (blocked[j]) continue;
      const nv = v + c * CELL; if (nv < d[j]) { d[j] = nv; push(j, nv); }
    }
  }
  return d;
}
function sample(grid, f, x, y) {
  const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL);
  if (gx < 0 || gy < 0 || gx >= grid.gw || gy >= grid.gh) return 1e6;
  let v = f[gy * grid.gw + gx];
  if (v >= 1e9) {           // inside a blocked cell (touching a wall): best neighbour
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = gx + dx, ny = gy + dy; if (nx < 0 || ny < 0 || nx >= grid.gw || ny >= grid.gh) continue;
      v = Math.min(v, f[ny * grid.gw + nx] + CELL * Math.hypot(dx, dy));
    }
  }
  return v >= 1e9 ? 1e6 : v;
}

// ---------------------------------------------------------------- search
function prepare(level) {
  const grid = makeGrid(level);
  const E = level.exit;
  const exitF = field(grid, (x, y) => x >= E.x && x <= E.x + E.w && y >= E.y && y <= E.y + E.h);
  const pickF = (level.pickups || []).map(p => field(grid, (x, y) => Math.hypot(x - p.x, y - p.y) < 20));
  return { grid, exitF, pickF };
}

function score(node, prep, wantPickups) {
  const st = node.w.state, h = st.hero;
  const taken = st.pickups.filter(p => p.taken).length;
  if (st.dead) return -1e12;
  if (st.won) return 1e10 + (wantPickups ? taken * 1e8 : 0) - st.t * 100;
  let dist;
  if (wantPickups && taken < st.pickups.length) {
    dist = 1e6;
    st.pickups.forEach((p, i) => { if (!p.taken) dist = Math.min(dist, sample(prep.grid, prep.pickF[i], h.x, h.y)); });
  } else dist = sample(prep.grid, prep.exitF, h.x, h.y);
  return (wantPickups ? taken * 1e5 : 0) - dist - st.t * 2;
}

// Coarse values a person would pick in --casual mode (clipped to the level's range).
const CASUAL_VALUES = {
  gAngle: [0, 45, 90, 135, 180, 225, 270, 315], gMag: [0, 2, 5, 9.8, 15, 20],
  e: [0, 0.25, 0.5, 0.75, 0.95], mu: [0, 0.25, 0.5, 0.75, 1], rho: [0.2, 0.5, 1, 1.5, 2, 3],
  q: [-3, -2, -1, 0, 1, 2, 3], m: [0.5, 1, 2, 4]
};
const CASUAL = { holdMin: 72, holdMax: 120 };      // 0.6 .. 1.0 s
function casualValues(v) {
  return (CASUAL_VALUES[v.name] || varValues(v)).filter(x => x >= v.min - 1e-9 && x <= v.max + 1e-9);
}
function countChanges(inputs) { let n = 0; for (const [, set] of inputs) n += Object.keys(set).length; return n; }

function varValues(v) {
  const step = v.step || (v.max - v.min) / 10, out = [];
  const max = v.wrap ? v.max - step * 0.5 : v.max + 1e-9;
  for (let x = v.min; x <= max; x += step) out.push(Math.round(x * 1000) / 1000);
  return out;
}

// One search run. Returns {won, t, taken, inputs:[[step, {var:value}]...]} for the best node.
function search(level, opts) {
  const R = rng(opts.seed || 1);
  const prep = opts.prep || prepare(level);
  const vars = level.vars || [];
  const casual = !!opts.casual;
  const values = vars.map(casual ? casualValues : varValues);
  const holdMin = opts.holdMin || (casual ? CASUAL.holdMin : HOLD_MIN), holdMax = opts.holdMax || (casual ? CASUAL.holdMax : HOLD_MAX);
  const maxChanges = casual ? (vars.length > 1 ? 12 : 8) : Infinity;
  const beam = opts.beam || 50, kids = opts.kids || 7, maxT = opts.time || 45;
  const want = !!opts.pickups;
  const w0 = P.createWorld(level);
  let nodes = [{ w: w0, inputs: [], changes: 0, cur: vars.map(v => w0.state.vars[v.name]) }];
  nodes[0].s = score(nodes[0], prep, want);
  let best = null;
  const better = (a, b) => !b || a.s > b.s;
  while (nodes.length) {
    const next = new Map();
    for (const nd of nodes) {
      for (let k = 0; k < kids; k++) {
        // k = 0 keeps the current inputs; others change 1..all variables at random.
        const cur = nd.cur.slice();
        if (k > 0 && nd.changes >= maxChanges) continue;          // out of input budget: keep only
        if (k > 0) {
          const which = casual || (R() < 0.7 && vars.length > 1) ? [Math.floor(R() * vars.length)] : vars.map((_, i) => i);
          for (const i of which) cur[i] = values[i][Math.floor(R() * values[i].length)];
        }
        const w = nd.w.clone();
        const stepIdx = w.state._.steps;
        const set = {}; let changed = false;
        vars.forEach((v, i) => { if (cur[i] !== w.state.vars[v.name]) { w.setVar(v.name, cur[i]); set[v.name] = cur[i]; changed = true; } });
        const hold = holdMin + Math.floor(R() * (holdMax - holdMin + 1));   // 0.25 .. 0.5 s (casual 0.6 .. 1 s)
        for (let s = 0; s < hold && !w.state.won && !w.state.dead; s++) { w.step(STEP); }
        w.state.events.length = 0;
        const child = { w, cur, inputs: changed ? nd.inputs.concat([[stepIdx, set]]) : nd.inputs, changes: nd.changes + Object.keys(set).length };
        child.s = score(child, prep, want);
        if (w.state.won) { if (better(child, best)) best = child; continue; }
        if (w.state.dead || w.state.t > maxT) continue;
        const h = w.state.hero;
        const key = [Math.floor(h.x / 25), Math.floor(h.y / 25), Math.round(h.vx / 120), Math.round(h.vy / 120),
          w.state.pickups.map(p => p.taken ? 1 : 0).join(""), w.state.doors.map(d => d.solid ? 1 : 0).join(""),
          w.state.bodies.map(b => Math.floor(b.x / 60) + ":" + Math.floor(b.y / 60)).join(",")].join("|");
        const old = next.get(key);
        if (!old || child.s > old.s) next.set(key, child);
      }
    }
    if (best && (!want || best.w.state.pickups.every(p => p.taken))) break;
    nodes = Array.from(next.values()).sort((a, b) => b.s - a.s).slice(0, beam);
  }
  if (!best) return { won: false };
  return { won: true, inputs: best.inputs, t: best.w.state.t, taken: best.w.state.pickups.filter(p => p.taken).length };
}

// Replays an input list on a fresh world; returns the outcome (proves the solution).
function replay(level, inputs, maxT) {
  const w = P.createWorld(level);
  let k = 0; const path = [];
  const n = Math.round((maxT || 60) / STEP);
  for (let i = 0; i < n; i++) {
    while (k < inputs.length && inputs[k][0] === w.state._.steps) { for (const name in inputs[k][1]) w.setVar(name, inputs[k][1][name]); k++; }
    w.step(STEP); w.state.events.length = 0;
    if (i % 4 === 0) path.push({ x: w.state.hero.x, y: w.state.hero.y });
    if (w.state.won || w.state.dead) break;
  }
  return { won: w.state.won, dead: w.state.dead, t: w.state.t, taken: w.state.pickups.filter(p => p.taken).length, path, world: w };
}

function solveLevel(level, o) {
  const prep = prepare(level);
  const tries = o.tries || 4;
  let fast = null, full = null;
  for (let t = 0; t < tries && !fast; t++) {
    const r = search(level, Object.assign({}, o, { prep, seed: (o.seed || 1) + t, pickups: false }));
    if (r.won) fast = r;
  }
  // Pickup runs: the normal search first, then (if not all pickups yet) the slower, coarser casual
  // search, whose solutions also satisfy the normal input-gap rule.
  const nP = (level.pickups || []).length;
  for (let t = 0; t < 2 * tries && !(full && full.taken === nP); t++) {
    const casual = o.casual || t >= tries;
    const r = search(level, Object.assign({}, o, { prep, seed: (o.seed || 1) + 100 + (t % tries), pickups: true, casual }));
    if (r.won && (!full || r.taken > full.taken || (r.taken === full.taken && r.t < full.t))) full = r;
  }
  const check = (r) => { if (!r) return null; const p = replay(level, r.inputs); return p.won ? Object.assign(r, { t: p.t, taken: p.taken, path: p.path }) : null; };
  fast = check(fast); full = check(full);
  if (!fast || (full && full.t < fast.t)) fast = full;   // a pickup run may also be the fastest found
  return { fast, full };
}

// Smallest time between two consecutive input changes (Infinity if fewer than two).
function minGap(inputs) {
  let g = Infinity;
  for (let i = 1; i < inputs.length; i++) g = Math.min(g, (inputs[i][0] - inputs[i - 1][0]) * STEP);
  return g;
}

function fmtInputs(inputs) {
  return inputs.map(([s, v]) => (s * STEP).toFixed(2) + "s " + Object.keys(v).map(k => k + "=" + v[k]).join(",")).join("; ");
}

// ---------------------------------------------------------------- robustness under human timing
const TUTORIALS = ["g1", "e1", "f1", "a1", "c1", "x1"];
const ROBUST_TARGET = (id) => TUTORIALS.indexOf(id) >= 0 ? 0.85 : 0.6;

// Shift every input change by uniform ±sec (independently), keeping their order. An input at step 0
// is the player's first move, which starts the clock in the game, so it is not shifted.
function jitter(inputs, R, sec) {
  const J = Math.round(sec / STEP); let prev = -1;
  return inputs.map(([s, set]) => {
    let t = s === 0 ? 0 : s + Math.round((R() * 2 - 1) * J);
    if (t <= prev) t = prev + 1;
    if (t < 0) t = 0;
    prev = t;
    return [t, set];
  });
}

// Win rate of `inputs` under timing jitter; failures are grouped by cause and place.
function robustRate(level, inputs, trials, seed, sec, maxT) {
  const R = rng(seed);
  let wins = 0; const fails = {};
  for (let i = 0; i < trials; i++) {
    const r = replay(level, jitter(inputs, R, sec), maxT);
    if (r.won) { wins++; continue; }
    const h = r.world.state.hero;
    const key = r.dead ? r.world.state.deathCause + " near (" + Math.round(h.x / 50) * 50 + "," + Math.round(h.y / 50) * 50 + ")"
      : "no win in " + maxT + " s, ends near (" + Math.round(h.x / 50) * 50 + "," + Math.round(h.y / 50) * 50 + ")";
    fails[key] = (fails[key] || 0) + 1;
  }
  return { rate: wins / trials, fails };
}

// Many casual winning candidates (different seeds), each screened under jitter; the best one is
// measured with the full number of trials.
function robustSolve(level, o) {
  const prep = prepare(level);
  const cands = [];
  const nSeeds = o.candidates || 12;
  for (let k = 0; k < nSeeds; k++) {
    // Candidates with three styles of waiting: 0.6–1 s, 1–1.5 s and 1.5–2.5 s between inputs
    // (long waits find "rest, then act" solutions, which are the forgiving ones).
    const hold = [[72, 120], [120, 180], [180, 300]][k % 3];
    const r = search(level, Object.assign({}, o, { prep, seed: 1000 + 7 * k + (o.seed || 1), pickups: false, casual: true, time: 60, holdMin: hold[0], holdMax: hold[1] }));
    if (r.won) cands.push(r);
  }
  // The level's own intended solution (optional data field `solution: [[seconds, {var: value}], ...]`)
  // is a candidate too, if it wins as written.
  if (level.solution) {
    const inputs = level.solution.map(([t, set]) => [Math.round(t / STEP), set]);
    const p = replay(level, inputs, 60);
    if (p.won) cands.push({ won: true, inputs, t: p.t, taken: p.taken, intended: true });
  }
  if (!cands.length) return null;
  const sec = o.jitter || 0.2, trials = o.trials || 200;
  let best = null;
  for (const c of cands) {
    const maxT = Math.ceil(c.t + 15);
    const sc = robustRate(level, c.inputs, Math.min(50, trials), 77, sec, maxT);
    if (!best || sc.rate > best.screen || (sc.rate === best.screen && c.t < best.t)) best = Object.assign({}, c, { screen: sc.rate, maxT });
  }
  const full = robustRate(level, best.inputs, trials, 4242, sec, best.maxT);
  return Object.assign(best, full, { candidates: cands.length });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name, def) => { const i = args.indexOf("--" + name); return i >= 0 ? Number(args[i + 1]) : def; };
  const o = { seed: opt("seed", 1), beam: opt("beam", 50), kids: opt("kids", 7), time: opt("time", 45), tries: opt("tries", 4) };
  const json = args.includes("--json");
  const human = args.includes("--human");
  o.casual = args.includes("--casual");
  const robust = args.includes("--robust");
  o.trials = opt("trials", 200); o.candidates = opt("candidates", 12); o.jitter = opt("jitter", 0.2);
  if (o.casual) o.time = opt("time", 60);
  const hi = args.indexOf("--hold");
  if (hi >= 0) { const [a, b] = args[hi + 1].split(",").map(Number); HOLD_MIN = a; HOLD_MAX = b; }
  const ids = args.includes("--all") ? allLevels().map(l => l.id) : args.filter((a, i) => !a.startsWith("--") && isNaN(Number(a)) && args[i - 1] !== "--hold");
  if (!ids.length) { console.log("usage: node tools/solve.js <levelId>|--all [--seed N --beam B --kids K --time S --tries T --json]"); process.exit(2); }
  let allOk = true;
  const rows = [];
  for (const id of ids) {
    const level = FNP.LEVELS.byId(id);
    if (!level) { console.log(id + ": no such level"); allOk = false; continue; }
    const t0 = Date.now();
    if (robust) {
      const b = robustSolve(level, o);
      const target = ROBUST_TARGET(id);
      const ok = !!b && b.rate >= target;
      if (!ok) allOk = false;
      const row = { id, robustRate: b ? b.rate : 0, target, ok, winTime: b ? +b.t.toFixed(2) : null, changes: b ? countChanges(b.inputs) : null,
        candidates: b ? b.candidates : 0, inputs: b ? fmtInputs(b.inputs) : null, fails: b ? b.fails : null, searchMs: Date.now() - t0 };
      rows.push(row);
      if (!json) {
        console.log(id + ": robust win rate " + (b ? (100 * b.rate).toFixed(0) + "%" : "-") + " (target " + (100 * target) + "%) " + (ok ? "OK" : "BELOW") +
          (b ? " | win " + row.winTime + " s, " + row.changes + " changes, " + (b.intended ? "the level's intended solution" : "best of " + row.candidates + " candidates") + " | " + row.inputs : " | no casual win") +
          " | " + (row.searchMs / 1000).toFixed(1) + " s");
        if (b && Object.keys(b.fails).length) console.log("    failures: " + Object.entries(b.fails).sort((x, y) => y[1] - x[1]).map(([k, v]) => v + "× " + k).join("; "));
      }
      continue;
    }
    const r = solveLevel(level, o);
    if (o.casual) {
      const ok = !!r.fast;
      if (!ok) allOk = false;
      const n = (level.pickups || []).length;
      const row = { id, casualWin: ok, t: r.fast ? +r.fast.t.toFixed(2) : null, changes: r.fast ? countChanges(r.fast.inputs) : null,
        minGap: r.fast ? minGap(r.fast.inputs) : null, pickups: r.full ? r.full.taken + "/" + n : "0/" + n, searchMs: Date.now() - t0,
        inputs: r.fast ? fmtInputs(r.fast.inputs) : null };
      rows.push(row);
      if (!json) console.log(id + ": casual win " + (ok ? "YES" : "NO") + (ok ? " | win " + row.t + " s | " + row.changes + " changes | min gap " +
        (isFinite(row.minGap) ? row.minGap.toFixed(2) + " s" : "-") + " | best casual pickups " + row.pickups + " | " + row.inputs : "") +
        " | search " + (row.searchMs / 1000).toFixed(1) + " s");
      continue;
    }
    const n = (level.pickups || []).length;
    const ok = !!r.fast || !!r.full;
    if (!ok) allOk = false;
    const row = {
      id, solvable: ok,
      fastest: r.fast ? +r.fast.t.toFixed(2) : null,
      pickups: r.full ? r.full.taken + "/" + n : "0/" + n,
      allPickupsTime: r.full && r.full.taken === n ? +r.full.t.toFixed(2) : null,
      searchMs: Date.now() - t0,
      minGap: r.full ? minGap(r.full.inputs) : null
    };
    rows.push(row);
    if (json) continue;
    console.log(id + ": solvable " + (ok ? "YES" : "NO") +
      (r.fast ? " | fastest win " + r.fast.t.toFixed(2) + " s" : "") +
      " | pickups in best found solution " + row.pickups + (row.allPickupsTime ? " (win at " + row.allPickupsTime + " s)" : "") +
      " | search " + (row.searchMs / 1000).toFixed(1) + " s" +
      (human && row.minGap != null ? " | min input gap " + row.minGap.toFixed(2) + " s" + (row.minGap >= 0.25 ? " (human OK)" : " (TOO FAST)") : ""));
    if (ids.length === 1) {
      if (r.fast) console.log("  fastest inputs:   " + fmtInputs(r.fast.inputs));
      if (r.full) console.log("  pickup inputs:    " + fmtInputs(r.full.inputs));
    }
  }
  if (json) console.log(JSON.stringify(rows, null, 1));
  process.exit(allOk ? 0 : 1);
}

module.exports = { search, replay, solveLevel, prepare, allLevels, minGap, countChanges, jitter, robustRate, robustSolve, ROBUST_TARGET };
