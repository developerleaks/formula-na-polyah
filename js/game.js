(function(){ "use strict";
const FNP = window.FNP = window.FNP || {};
const C = FNP.COL, U = FNP.util;

const G = FNP.Game = {
  chapters: [], flat: [], params: {},
  entry: null, level: null, world: null, layer: null, panel: null,
  time: 0, paused: false, deadT: -1, winT: -1, grade: 0,
  hold: [0, 0, 0], holdPtr: false, drag: null, inp: [], tap: [0, 0, 0],
  hfx: { squash: 0, nx: 0, ny: -1, blink: 0, mood: "", blinkT: 2 },
  traj: null, trajT: 0, splat: null, cam: { x: 0, y: 0 }, howtoT: 0, changedT: -1,
  inkSegs: [], noteRect: null,
  phase: "card",          // "card" (level start, big hint card) | "ready" (after a restart) | "run"
  clock: 0, lastChange: 0, stillT: 0, stuck: false, shake: 0, nudgeT: -9, nudgeShow: 0,
  toast: null, rhoSide: 0, forceIds: [], cardA: 1
};

// ---------------------------------------------------------------------------
// Level list, progress, grades
// ---------------------------------------------------------------------------
G.init = function() {
  try {
    const q = new URLSearchParams(location.search);
    q.forEach((v, k) => { G.params[k] = v; });
  } catch (e) {}
  const L = FNP.LEVELS || { chapters: [] };
  G.chapters = L.chapters || [];
  G.flat = [];
  G.chapters.forEach((ch, ci) => (ch.levels || []).forEach((lv, li) => {
    G.flat.push({ index: G.flat.length, chapter: ch, ci, li, level: lv, num: (ci + 1) + "." + (li + 1) });
  }));
  FNP.App.register("play", playState);
  if (G.params.level) {
    const e = G.entryById(G.params.level);
    if (e) setTimeout(() => G.start(e.index), 0);
  }
};
G.entryById = function(id) { return G.flat.find(e => e.level.id === id) || null; };
G.levelName = function(lv) {
  lv = lv || G.level;
  const k = lv.nameKey;
  const s = k ? FNP.t(k) : null;
  return s && s !== k ? s : (lv.id || "?");
};
G.isUnlocked = function(i) {
  if (G.params.unlock) return true;
  const L = FNP.Store.data.levels;
  if (i <= 0) return true;
  const e = G.flat[i];
  if (!e) return false;
  if (L[e.level.id]) return true;
  return !!L[G.flat[i - 1].level.id];
};
G.allDone = function() { return G.flat.length > 0 && G.flat.every(e => FNP.Store.data.levels[e.level.id]); };
G.summary = function() {
  const L = FNP.Store.data.levels;
  let sum = 0, n = 0, time = 0, pickups = 0, total = 0;
  G.flat.forEach(e => {
    total += (e.level.pickups || []).length;
    const r = L[e.level.id];
    if (r) { sum += r.grade; n++; time += r.time || 0; pickups += r.pickups || 0; }
  });
  return { grade: n ? Math.round(sum / n) : 0, time, pickups, total };
};
G.chapterGrade = function(ci) {
  const ch = G.chapters[ci], L = FNP.Store.data.levels;
  let sum = 0, n = 0;
  ch.levels.forEach(lv => { const r = L[lv.id]; if (r && r.grade) { sum += r.grade; n++; } });
  if (!n) return null;
  return { grade: Math.round(sum / n), complete: n === ch.levels.length };
};

// ---------------------------------------------------------------------------
// Start / restart
// ---------------------------------------------------------------------------
G.start = function(index) {
  const e = G.flat[index];
  if (!e) return;
  G.entry = e;
  // a new save sees the teacher's note once, before the very first problem
  if (index === 0 && !FNP.Store.data.intro && !G.params.level && FNP.App.stateName !== "intro") { FNP.App.go("intro", { index }); return; }
  FNP.App.go("play", { index });
};

G.load = function(full) {
  const e = G.entry, lv = e.level;
  G.level = lv;
  G.world = FNP.Physics.createWorld(lv);
  G.time = 0; G.deadT = -1; G.winT = -1; G.grade = 0; G.splat = null;
  G.hold = [0, 0, 0]; G.holdPtr = false; G.drag = null; G.tap = [0, 0, 0];
  G.inp = (lv.vars || []).map(() => ({ dir: 0, t: 0, next: 0, acc: null, tick: 0 }));
  G.hfx = { squash: 0, nx: 0, ny: -1, blink: 0, mood: "", blinkT: 2 };
  G.traj = null; G.trajT = 0;
  G.phase = full ? "card" : "ready"; G.cardA = 1;
  G.clock = 0; G.lastChange = 0; G.stillT = 0; G.stuck = false; G.nudgeT = -9;
  G.rhoSide = 0;
  FNP.UI.resetValues();
  FNP.Render.fx.clear();
  if (full) {
    G.layer = FNP.Render.buildLevelLayer(lv);
    G.panel = FNP.UI.layoutPanel(lv);
    G.howtoT = 0; G.changedT = -1;
    G.inkSegs = [];
    (lv.walls || []).forEach(w => {
      if (!w.ink || !w.pts) return;
      const n = w.closed ? w.pts.length : w.pts.length - 1;
      for (let i = 0; i < n; i++) { const a = w.pts[i], b = w.pts[(i + 1) % w.pts.length]; G.inkSegs.push([a[0], a[1], b[0], b[1]]); }
    });
    G.noteRect = G.findNoteSpot(lv);
    G.view = G.computeView(lv);
    G.preview = !!FNP.Physics.predict && e.li === 0 && e.chapter.id !== "test";
    // forces shown in newtons under the formula: the ones this chapter is about
    const ch = e.chapter.id, ids = ["mg"];
    if (ch === "elastic" || ch === "friction") ids.push("N");
    if (ch === "friction") ids.push("Ftr");
    if ((lv.fluids || []).length) ids.push("FA");
    if ((lv.charges || []).length) ids.push("Fel");
    G.forceIds = ids;
    FNP.Render.labelMap = (lv.fluids || []).length ? { Fwind: "Fcur" } : null;
    G.fluidRho = (lv.fluids || []).length ? (lv.fluids[0].density != null ? lv.fluids[0].density : 1) : null;
  }
  const sz = lv.size || { w: FNP.W, h: FNP.H };
  G.cam.x = U.clamp(G.world.state.hero.x - FNP.W / 2, 0, Math.max(0, sz.w - FNP.W));
  G.cam.y = U.clamp(G.world.state.hero.y - FNP.H / 2, 0, Math.max(0, sz.h - FNP.H));
};

G.restart = function(manual) {
  G.load(false);
  if (manual) FNP.audio("sfx", "page", { strength: 0.4 });
};
// R key / restart button: ignored while the win animation runs
G.restartRequest = function() {
  if (G.winT >= 0 || (G.world && G.world.state.won)) return;
  G.restart(true);
};
// physics and the timer start on the first input
G.begin = function() {
  if (G.phase === "run" || G.paused) return;
  G.phase = "run";
  G.lastChange = G.clock;
};
G.heroScreen = function() { const h = G.world.state.hero; const p = G.toScreen(h.x, h.y); p.r = (h.r || 18) * G.view.s; return p; };
// the player tried to move Дельта directly
G.nudge = function() {
  if (G.clock - G.nudgeT < 1.2) return;
  G.nudgeT = G.clock; G.nudgeShow = 1.8; G.shake = 1;
  FNP.audio("sfx", "click", { strength: 0.4, pitch: 0.7 });
};

G.pause = function() {
  if (G.winT >= 0) return;
  G.paused = true; FNP.UI.modal = { type: "pause" }; FNP.UI.focusId = null;
  G.hold = [0, 0, 0]; G.drag = null;
};
G.resume = function() { G.paused = false; FNP.UI.modal = null; FNP.UI.focusId = null; };

// world -> screen: fit the level frame under the formula panel, leaving room at the bottom
// so force arrows and their labels on a hero lying on the floor stay on the page
G.computeView = function(lv) {
  const sz = lv.size;
  if (sz && (sz.w > FNP.W || sz.h > FNP.H)) return { s: 1, ox: 0, oy: 0 };
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  (lv.walls || []).forEach(w => (w.pts || []).forEach(p => add(p[0], p[1])));
  if (lv.exit) { add(lv.exit.x, lv.exit.y); add(lv.exit.x + lv.exit.w, lv.exit.y + lv.exit.h); }
  if (x0 > x1) return { s: 1, ox: 0, oy: 0 };
  const tx0 = 66, tx1 = FNP.W - 6, ty0 = FNP.PANEL_H + 8, ty1 = FNP.H - 52;
  const s = Math.min(1, (tx1 - tx0) / (x1 - x0), (ty1 - ty0) / (y1 - y0));
  return { s, ox: (tx0 + tx1) / 2 - (x0 + x1) / 2 * s, oy: ty0 - y0 * s };
};
G.toScreen = function(x, y) { const v = G.view; return { x: v.ox + (x - G.cam.x) * v.s, y: v.oy + (y - G.cam.y) * v.s }; };

// a place for the "how to play" sticky note: inside a solid block if one is big enough
G.findNoteSpot = function(lv) {
  const W = 420, H = 128;
  for (const w of (lv.walls || [])) {
    if (!w.closed || !w.pts || w.pts.length < 3 || w.ink) continue;
    if (FNP.Render.pointInPoly(lv.hero.x, lv.hero.y, w.pts)) continue;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    w.pts.forEach(p => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
    if (x1 - x0 >= W + 20 && y1 - y0 >= H + 20) return { x: (x0 + x1) / 2 - W / 2, y: (y0 + y1) / 2 - H / 2, w: W, h: H, solid: true };
  }
  return { x: 84, y: FNP.PANEL_H + 20, w: W, h: H, solid: false };
};

// ---------------------------------------------------------------------------
// Variables: keyboard repeat, on-screen buttons, sliders
// ---------------------------------------------------------------------------
function isStepped(v, rg) { return v.name === "gAngle" || (rg.step && (rg.max - rg.min) / rg.step <= 12); }

G.setVar = function(name, v, fromPointer) {
  const st = G.world.state, old = st.vars[name];
  G.world.setVar(name, v);
  const nv = st.vars[name];
  if (nv !== old) {
    const lv = (G.level.vars || []).find(x => x.name === name);
    const rg = FNP.UI.varRange(lv || { name });
    const v01 = (nv - rg.min) / ((rg.max - rg.min) || 1);
    let up = nv > old;
    if (name === "gAngle") { const d = ((nv - old + 540) % 360) - 180; up = d > 0; }
    FNP.audio("sfx", up ? "varUp" : "varDown", { strength: 0.5, pitch: 0.8 + 0.6 * v01 });
    FNP.audio("setVarTone", name, v01);
    if (G.changedT < 0) G.changedT = G.howtoT;
    G.lastChange = G.clock; G.stuck = false; G.stillT = 0;
    if (G.phase !== "run") G.begin();
  }
};

function keyDir(i) {
  const k = FNP.UI.KEYS[i]; if (!k) return 0;
  return (FNP.Input.any(k.inc) ? 1 : 0) - (FNP.Input.any(k.dec) ? 1 : 0);
}

G.updateInput = function(dt) {
  const vars = G.level.vars || [];
  const st = G.world.state;
  for (let i = 0; i < vars.length && i < 3; i++) {
    const v = vars[i], s = G.inp[i], rg = FNP.UI.varRange(v);
    let dir = keyDir(i) + G.hold[i];
    dir = dir > 0 ? 1 : dir < 0 ? -1 : 0;
    const sign = v.name === "gAngle" ? -1 : 1;     // A/← turns g clockwise on screen (the arrow tip moves left)
    const step = rg.step || (rg.max - rg.min) / 40;
    const stepped = isStepped(v, rg);
    if (dir === 0 && G.tap[i]) { G.setVar(v.name, st.vars[v.name] + G.tap[i] * sign * step); G.tap[i] = 0; s.dir = 0; continue; }
    G.tap[i] = 0;
    if (dir !== s.dir) {
      s.dir = dir; s.t = 0;
      if (dir !== 0) {
        G.setVar(v.name, st.vars[v.name] + dir * sign * step);
        s.next = 0.3; s.acc = st.vars[v.name];
      }
      continue;
    }
    if (dir === 0) continue;
    s.t += dt;
    if (stepped) {
      const rep = v.name === "gAngle" ? 0.075 : 0.12;
      while (s.t >= s.next) { G.setVar(v.name, st.vars[v.name] + dir * sign * step); s.next += rep; }
    } else if (s.t > 0.22) {
      const rate = (rg.max - rg.min) / 2.2 * Math.min(1, 0.3 + (s.t - 0.22) * 1.2);
      s.acc = U.clamp(s.acc + dir * sign * rate * dt, rg.min, rg.max);
      const snapped = rg.step ? Math.round((s.acc - rg.min) / rg.step) * rg.step + rg.min : s.acc;
      if (Math.abs(snapped - st.vars[v.name]) > 1e-9) G.setVar(v.name, +snapped.toFixed(6));
      else FNP.audio("setVarTone", v.name, (st.vars[v.name] - rg.min) / (rg.max - rg.min));
    }
  }
};

// ---------------------------------------------------------------------------
// Physics events -> sound + particles
// ---------------------------------------------------------------------------
G.handleEvents = function() {
  const st = G.world.state, ev = st.events, fx = FNP.Render.fx, h = st.hero;
  const gx = Math.cos(st.vars.gAngle * Math.PI / 180), gy = Math.sin(st.vars.gAngle * Math.PI / 180);
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i], s = e.strength || 0;
    const pan = U.clamp(((e.x != null ? e.x - G.cam.x : 640) / 640) - 1, -1, 1) * 0.7;
    FNP.audio("sfx", e.type, { strength: s, pan });
    switch (e.type) {
      case "bounce":
        fx.burst("dust", e.x, e.y, 3 + Math.round(s * 12), { c: C.pencil, speed: 60 + 180 * s, life: 0.6, size: 2.2 });
        if (e.src !== "crate") {
          const n = h.contactNormal || { x: (h.x - e.x) / (h.r || 18), y: (h.y - e.y) / (h.r || 18) };
          G.hfx.squash = Math.max(G.hfx.squash, Math.min(0.34, 0.08 + s * 0.45));
          G.hfx.nx = n.x; G.hfx.ny = n.y;
        }
        break;
      case "roll":
        if (Math.random() < 0.5) fx.burst("dust", e.x, e.y, 1, { c: C.pencil, speed: 30, life: 0.5, size: 1.8 });
        break;
      case "pickup":
        fx.burst("crumb", e.x, e.y, 12, { colors: [C.red, "#f2a7b6"], speed: 160, life: 0.7, size: 2.6, g: 200 });
        fx.ring(e.x, e.y, C.red, 26);
        fx.text("+5", e.x, e.y - 18, C.red, 26);
        break;
      case "splash":
        fx.burst("drop", e.x, e.y, 8 + Math.round(s * 14), { c: C.water, speed: 120 + 220 * s, life: 0.8, size: 2.6, g: 900 * gy, vx: 0, dir: Math.atan2(-gy, -gx), spread: 1.6 });
        break;
      case "zap":
        fx.burst("spark", e.x, e.y, 6 + Math.round(s * 10), { colors: [C.Fel, "#f4d35e"], speed: 200, life: 0.35, size: 2 });
        break;
      case "switch":
        fx.ring(e.x, e.y, C.N, 30);
        fx.burst("dust", e.x, e.y, 8, { c: C.N, speed: 90, life: 0.5, size: 2 });
        break;
      case "die":
        G.splat = { x: h.x, y: h.y, seed: (Math.random() * 1e9) | 0, cause: e.cause || st.deathCause };
        fx.burst("ink", h.x, h.y, 18, { c: C.red, speed: 260, life: 0.9, size: 5, drag: 6 });
        break;
      case "win":
        fx.burst("crumb", h.x, h.y, 40, { colors: ["#f2a7b6", "#e98aa0", "#d9d9d9", "#f4d35e", "#9ad0f5"], speed: 380, life: 1.5, size: 3.6, g: 600, drag: 1.4 });
        break;
    }
  }
  ev.length = 0;
};

// ---------------------------------------------------------------------------
// Win / grading
// ---------------------------------------------------------------------------
G.computeResult = function() {
  const st = G.world.state, lv = G.level;
  const total = st.pickups.length, got = st.pickups.filter(p => p.taken).length;
  const par = (lv.par && lv.par.time) || 0;
  const allPick = got >= total, under = !par || G.time <= par;
  const grade = allPick && under ? 5 : (allPick || under) ? 4 : 3;
  return { grade, total, got, par, underPar: under, time: G.time };
};

G.onWin = function() {
  const r = G.computeResult();
  G.grade = r.grade;
  const S = FNP.Store.data, id = G.level.id, old = S.levels[id];
  S.levels[id] = {
    grade: Math.max(r.grade, old && old.grade || 0),
    time: old && old.time ? Math.min(old.time, +r.time.toFixed(2)) : +r.time.toFixed(2),
    pickups: Math.max(r.got, old && old.pickups || 0)
  };
  if (G.entry.index === 0) S.howto = true;
  FNP.Store.save();
  r.best = S.levels[id].grade;
  r.entry = G.entry;
  r.next = G.flat[G.entry.index + 1] || null;
  G.result = r;
};

// ---------------------------------------------------------------------------
// Play state
// ---------------------------------------------------------------------------
const playState = {
  music: "play",
  enter(p) {
    if (p && p.index != null) G.entry = G.flat[p.index];
    G.paused = false; FNP.UI.modal = null; FNP.UI.focusId = null;
    G.load(true);
  },
  exit() { G.paused = false; FNP.UI.modal = null; },
  fixed(dt) {
    if (G.paused || !G.world || G.phase !== "run") return;
    const st = G.world.state;
    if (st.won || st.dead) return;
    G.world.step(dt);
    G.time += dt;
  },
  update(dt) {
    const R = FNP.Render;
    R.update(FNP.App.time);
    if (!G.world) return;
    const st = G.world.state, h = st.hero;
    if (!G.paused) {
      G.howtoT += dt; G.clock += dt;
      G.shake = Math.max(0, G.shake - dt * 2.4);
      G.nudgeShow = Math.max(0, G.nudgeShow - dt);
      if (G.toast) { G.toast.t -= dt; if (G.toast.t <= 0) G.toast = null; }
      G.cardA = G.phase === "card" ? 1 : Math.max(0, G.cardA - dt * 4);
      // stuck: running, nearly still and nothing changed for 2.5 s
      if (G.phase === "run" && !st.won && !st.dead) {
        if (Math.hypot(h.vx, h.vy) < 5) G.stillT += dt; else { G.stillT = 0; G.stuck = false; }
        if (G.stillT > 2.5 && G.clock - G.lastChange > 2.5) G.stuck = true;
      } else { G.stillT = 0; G.stuck = false; }
      // density threshold in water: «тонет» / «всплывает»
      if (G.fluidRho != null && st.vars.rho != null && (G.level.vars || []).some(v => v.name === "rho")) {
        const side = st.vars.rho > G.fluidRho + 1e-9 ? 1 : st.vars.rho < G.fluidRho - 1e-9 ? -1 : 0;
        if (side && G.rhoSide && side !== G.rhoSide) {
          R.fx.text(FNP.t(side > 0 ? "thr.sink" : "thr.float"), h.x, h.y - 40, side > 0 ? C.pen : C.FA, 24);
          R.fx.ring(h.x, h.y, side > 0 ? C.pen : C.FA, 34);
          FNP.audio("sfx", "switch", { strength: 0.5, pitch: side > 0 ? 0.8 : 1.3 });
        }
        if (side) G.rhoSide = side;
      }
      if (!st.won && !st.dead) G.updateInput(dt);
      G.handleEvents();
      R.fx.update(dt);
      // hero face / squash
      const f = G.hfx;
      f.squash = Math.max(0, f.squash - dt * 1.8);
      f.blinkT -= dt;
      if (f.blinkT < 0) { f.blink = 0.12; f.blinkT = 2 + Math.random() * 3; }
      f.blink = Math.max(0, f.blink - dt);
      const sp = Math.hypot(h.vx, h.vy);
      let mood = "";
      if (st.dead) mood = "dead";
      else if (st.won) mood = "happy";
      else {
        let near = 1e9;
        for (const s of G.inkSegs) {
          const dx = s[2] - s[0], dy = s[3] - s[1], l2 = dx * dx + dy * dy || 1;
          const tt = U.clamp(((h.x - s[0]) * dx + (h.y - s[1]) * dy) / l2, 0, 1);
          near = Math.min(near, Math.hypot(h.x - s[0] - dx * tt, h.y - s[1] - dy * tt));
        }
        (G.level.inks || []).forEach(b => { near = Math.min(near, Math.hypot(h.x - b.x, h.y - b.y) - (b.r || 20)); });
        if (near < 70) mood = "scared";
        else if (sp > 800) mood = "fast";
        else if (h.inFluid > 0.5) mood = "float";
      }
      f.mood = mood;
      // pencil dust trail and bubbles
      if (!st.dead && sp > 350 && Math.random() < Math.min(1, sp / 1400)) R.fx.burst("dust", h.x - h.vx * 0.02, h.y - h.vy * 0.02, 1, { c: C.pencil, speed: 15, life: 0.45, size: 1.8 });
      if (h.inFluid > 0.4 && Math.random() < 0.06) R.fx.add({ type: "bubble", x: h.x + (Math.random() - 0.5) * 14, y: h.y - 6, vx: 0, vy: -50, life: 0.9, size: 2 + Math.random() * 2, c: C.water, g: 0, drag: 0.5, rot: Math.random() * 6, vr: 0 });
      // sparks near charges when Дельта is charged
      if (st.vars.q && (G.level.charges || []).length && Math.random() < 0.25) {
        const ch = G.level.charges[(Math.random() * G.level.charges.length) | 0];
        const a = Math.random() * Math.PI * 2;
        R.fx.burst("spark", ch.x + Math.cos(a) * 22, ch.y + Math.sin(a) * 22, 1, { colors: [ch.q * st.vars.q > 0 ? C.red : C.Fel], speed: 60, life: 0.3, size: 1.5, dir: a, spread: 0.6 });
      }
      // death -> automatic restart; win -> result page
      if (st.dead) {
        if (G.deadT < 0) {
          G.deadT = 0;
          if (!FNP.Store.data.seenR) { FNP.Store.data.seenR = true; FNP.Store.save(); G.toast = { key: "death.rhint", t: 4 }; }
        }
        G.deadT += dt;
        if (G.deadT > 0.85) G.restart(false);
      }
      if (st.won) {
        if (G.winT < 0) { G.winT = 0; G.onWin(); }
        G.winT += dt;
        if (G.winT > 1.35 && FNP.App.stateName === "play") FNP.App.go("result", G.result);
      }
      // trajectory preview (tutorials)
      if (G.preview && !st.dead && !st.won) {
        G.trajT -= dt;
        if (G.trajT <= 0) { G.trajT = 0.12; try { G.traj = FNP.Physics.predict(G.world, 1.4, 6); } catch (e) { G.traj = null; G.preview = false; } }
      } else G.traj = null;
      // camera (only for levels larger than the page)
      const sz = G.level.size;
      if (sz && (sz.w > FNP.W || sz.h > FNP.H)) {
        const tx = U.clamp(h.x - FNP.W / 2, 0, sz.w - FNP.W), ty = U.clamp(h.y - FNP.H / 2, 0, sz.h - FNP.H);
        G.cam.x += (tx - G.cam.x) * Math.min(1, dt * 5); G.cam.y += (ty - G.cam.y) * Math.min(1, dt * 5);
      }
    }
    FNP.UI.trackValues(st.vars, (G.level.vars || []).map(v => v.name), dt);
  },
  draw(ctx) {
    const R = FNP.Render, UI = FNP.UI, st = G.world.state, lv = G.level, t = FNP.App.time;
    UI.begin();
    R.paper(ctx);
    if (!G.layer || G.layer.gen !== R.gen) G.layer = R.buildLevelLayer(lv);   // pixel density changed
    if (G.phase !== "card") drawHintLine(ctx);
    ctx.save();
    const V = G.view;
    ctx.translate(V.ox, V.oy); ctx.scale(V.s, V.s);
    ctx.translate(-G.cam.x, -G.cam.y);
    R.labelBox = { x0: (14 - V.ox) / V.s + G.cam.x, x1: (FNP.W - 14 - V.ox) / V.s + G.cam.x, y0: (FNP.PANEL_H + 16 - V.oy) / V.s + G.cam.y, y1: (FNP.H - 10 - V.oy) / V.s + G.cam.y };
    // static layer
    const L = G.layer;
    if (L) ctx.drawImage(L.layers[R.boil], 0, 0, L.w, L.h);
    // dynamic objects
    (lv.fluids || []).forEach((f, i) => R.drawFluidSurface(ctx, f, 300 + i, t));
    (lv.winds || []).forEach((w, i) => R.drawWind(ctx, w, 4100 + i * 13, t));
    // dashed wires from buttons to the doors they open
    (lv.buttons || []).forEach((b, i) => {
      const ids = b.doors || (b.door != null ? [b.door] : []), sb = (st.buttons || [])[i];
      ids.forEach(id => {
        const di = (lv.doors || []).findIndex(d => d.id === id), d = (st.doors || [])[di];
        if (!d || !d.pts) return;
        const a = d.pts[0], c = d.pts[d.pts.length - 1];
        R.drawLink(ctx, b.x + (b.w || 50) / 2, b.y, (a[0] + c[0]) / 2, (a[1] + c[1]) / 2, sb && sb.pressed, t);
      });
    });
    (st.buttons || []).forEach((b, i) => R.drawButton(ctx, b, b.pressed, 4300 + i * 7));
    (st.doors || []).forEach((d, i) => R.drawDoor(ctx, d, d.open, 4400 + i * 7));
    (st.movers || []).forEach((m, i) => {
      const src = (lv.movers || [])[i] || {};
      let path = null;
      if (src.path && src.pts && src.pts.length) {
        let cx = 0, cy = 0; src.pts.forEach(p => { cx += p[0]; cy += p[1]; }); cx /= src.pts.length; cy /= src.pts.length;
        path = src.path.map(p => [p[0] + cx, p[1] + cy]);
      }
      R.drawMover(ctx, { pts: m.pts, closed: src.closed }, 4500 + i * 7, path);
    });
    (st.bodies || []).forEach((b, i) => R.drawCrate(ctx, b, 4600 + i * 7));
    R.drawExitBox(ctx, st.exit, 4700, G.winT >= 0 ? G.grade : 0, t);
    st.pickups.forEach((p, i) => { if (!p.taken) R.drawPickup(ctx, p, i, t); });
    if (G.traj) R.drawTrajectory(ctx, G.traj, C.pen);
    // death splat
    if (G.splat) drawSplat(ctx, G.splat, G.deadT);
    // hero + forces
    if (!st.dead) {
      R.drawHero(ctx, st.hero, G.hfx, t);
      if (FNP.Store.data.arrows && !st.won) R.drawForces(ctx, st.hero, st.forces);
    }
    R.fx.draw(ctx);
    ctx.restore();
    R.labelBox = null;
    // how to play (first level)
    if (G.splat && G.deadT >= 0) {
      const k = Math.min(1, G.deadT * 5), sp = G.toScreen(G.splat.x, G.splat.y);
      R.text(ctx, FNP.t(G.splat.cause === "out" ? "death.out" : "death.ink"), U.clamp(sp.x, 120, FNP.W - 120), U.clamp(sp.y - 40, FNP.PANEL_H + 40, FNP.H - 20), { size: 30 + 8 * (1 - k), c: C.red, align: "center", weight: "bold", rot: -0.06, alpha: k });
    }
    // nudge note near Дельта, stuck note, toast, level card / ready line
    if (G.nudgeShow > 0 && !st.dead) {
      const hp = G.heroScreen();
      noteText(ctx, FNP.t("nudge"), U.clamp(hp.x, 230, FNP.W - 230), U.clamp(hp.y - hp.r - 34, FNP.PANEL_H + 34, FNP.H - 30), Math.min(1, G.nudgeShow * 3), C.red);
    }
    if (G.stuck) noteText(ctx, FNP.t("stuck"), FNP.W - 150, FNP.PANEL_H + 30, 0.75 + 0.25 * Math.sin(t * 6), C.red);
    if (G.toast) noteText(ctx, FNP.t(G.toast.key), FNP.W / 2, FNP.PANEL_H + 78, Math.min(1, G.toast.t * 2), C.pen);
    if (G.phase === "ready" && !st.dead) noteText(ctx, FNP.t("ready.hint"), FNP.W / 2, FNP.PANEL_H + 36, 0.7 + 0.3 * Math.sin(t * 4), C.pen);
    if (G.cardA > 0.01) {
      ctx.fillStyle = "rgba(251,250,245," + (0.35 * G.cardA) + ")"; ctx.fillRect(0, FNP.PANEL_H, FNP.W, FNP.H - FNP.PANEL_H);
      UI.drawLevelCard(ctx, G, G.cardA);
    }
    UI.drawPanel(ctx, G);
    if (UI.modal) {
      UI.building = [];
      if (UI.modal.type === "pause") UI.drawPause(ctx, G);
      else if (UI.modal.type === "settings") UI.drawSettings(ctx, () => { UI.modal = { type: "pause" }; UI.focusId = null; });
    }
    UI.end();
  },
  onKey(code) {
    const UI = FNP.UI;
    if (UI.modal) {
      if (code === "Escape" || code === "KeyP") {
        if (UI.modal.type === "settings") { UI.modal = { type: "pause" }; UI.focusId = null; }
        else G.resume();
        return;
      }
      UI.navKey(code); return;
    }
    if (code === "Escape" || code === "KeyP") { G.pause(); return; }
    if (code === "KeyR") { G.restartRequest(); return; }
    if (code === "KeyV") { UI.toggleArrows(); return; }
    if (code === "Enter" || code === "Space" || code === "NumpadEnter") { G.begin(); return; }
    // remember taps so a press shorter than one frame still changes the value
    const nv = (G.level.vars || []).length;
    let mapped = false, unmappedVarKey = false;
    UI.KEYS.forEach((k, i) => {
      const hit = k.dec.indexOf(code) >= 0 ? -1 : k.inc.indexOf(code) >= 0 ? 1 : 0;
      if (!hit) return;
      if (i < nv) { G.tap[i] = hit; mapped = true; } else unmappedVarKey = true;
    });
    // a key with no variable behind it: remind that Дельта cannot be moved directly
    if (!mapped && !G.world.state.won && (unmappedVarKey || /^(Key[A-Z]|Arrow)/.test(code))) G.nudge();
  },
  onPointer(type, x, y) {
    const UI = FNP.UI;
    if (UI.modal) { UI.pointer(type, x, y); return; }
    if (UI.panelPointer(type, x, y, G)) { if (type !== "move") UI.pressId = null; return; }
    if (UI.pointer(type, x, y)) return;
    if (type === "down" && y > FNP.PANEL_H && !G.world.state.won) {
      const cr = G.cardRect;
      if (G.phase === "card" && cr && x >= cr.x && x <= cr.x + cr.w && y >= cr.y && y <= cr.y + cr.h) { G.begin(); return; }
      const hp = G.heroScreen();
      if (Math.hypot(x - hp.x, y - hp.y) < hp.r + 26) { G.nudge(); return; }   // clicking / dragging Дельта
      if (G.phase !== "run") G.begin();
    }
  },
  onBlur() {
    G.hold = [0, 0, 0]; G.drag = null;
    if (G.world && !G.world.state.won && !G.world.state.dead && !G.paused) G.pause();
  }
};

// the level hint after the start: one short horizontal line under the level frame
function drawHintLine(ctx) {
  const R = FNP.Render, lv = G.level;
  const k = lv.hintKey; if (!k) return;
  const s = FNP.t(k); if (!s || s === k) return;
  // fade it while Дельта (and the force arrows/labels below him) are down at the floor
  const hp = G.heroScreen(), w = Math.min(FNP.W - 130, R.measure(ctx, s, 16));
  const near = hp.y > FNP.H - 130 && hp.x > 40 && hp.x < 96 + w + 60;
  G.hintA = U.lerp ? U.lerp(G.hintA == null ? 1 : G.hintA, near ? 0.12 : 1, 0.15) : (near ? 0.12 : 1);
  R.text(ctx, "✎", 76, FNP.H - 15, { size: 15, c: C.pen, alpha: 0.6 * G.hintA, font: FNP.SANS });
  R.text(ctx, s, 96, FNP.H - 15, { size: 16, c: C.pen, alpha: 0.7 * G.hintA, maxW: FNP.W - 130 });
}

// a short note on a paper patch (centred)
function noteText(ctx, s, x, y, a, col) {
  const R = FNP.Render;
  const w = Math.min(FNP.W - 40, R.measure(ctx, s, 20) + 28);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = "rgba(255,253,240,0.94)";
  ctx.fillRect(x - w / 2, y - 22, w, 32);
  ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.globalAlpha = a * 0.6;
  ctx.strokeRect(x - w / 2 + 0.5, y - 21.5, w - 1, 31);
  ctx.restore();
  R.text(ctx, s, x, y, { size: 20, c: col, align: "center", alpha: a, maxW: w - 20 });
}

function drawSplat(ctx, s, t) {
  const R = FNP.Render;
  const k = Math.min(1, t * 6 + 0.2);
  ctx.save();
  ctx.fillStyle = C.red; ctx.globalAlpha = 0.85;
  const n = 11;
  ctx.beginPath();
  for (let i = 0; i <= n * 2; i++) {
    const a = i / (n * 2) * Math.PI * 2;
    const rr = (i % 2 ? 16 : 26 + R.rr(s.seed, i) * 18) * k;
    const x = s.x + Math.cos(a) * rr, y = s.y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.fill();
  for (let i = 0; i < 7; i++) {
    const a = R.rr(s.seed, i + 50) * Math.PI * 2, d = (40 + R.rr(s.seed, i + 60) * 30) * k;
    ctx.beginPath(); ctx.arc(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, 2 + R.rr(s.seed, i + 70) * 4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
})();
