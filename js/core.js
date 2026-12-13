(function(){ "use strict";
const FNP = window.FNP = window.FNP || {};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
FNP.W = 1280;
FNP.H = 720;
FNP.DT = 1 / 120;
FNP.MAX_STEPS = 8;
FNP.PANEL_H = 110;          // formula panel at the top of the page
FNP.SAVE_KEY = "fnp-save-v1";
FNP.HAND = '"Segoe Print","Comic Sans MS","Bradley Hand","Marker Felt",cursive';
FNP.SANS = 'system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif';

FNP.COL = {
  paper: "#fbfaf5", grid: "#cfe0f2", margin: "#e05a5a", pencil: "#2b2b33",
  pen: "#2a4fb0", red: "#d2342c", faint: "#9aa3b5", desk: "#3b3f4a",
  water: "#3d8fd6", ink: "#d2342c",
  // force arrows (SPEC section 6)
  mg: "#2a4fb0", N: "#1f9a5b", FA: "#14908f", Fel: "#8a3bc4", Ftr: "#e07b1a",
  Fdrag: "#6b7280", Fwind: "#3aa0c8"
};

// colour of each controllable variable (formula highlight, slider, key hints)
FNP.VAR_META = {
  gAngle: { color: "#2a4fb0", syms: ["g⃗", "g"], dec: 0, unit: "unit.deg" },
  gMag:   { color: "#2f7fd0", syms: ["g"],      dec: 1, unit: "unit.ms2" },
  e:      { color: "#1f9a5b", syms: ["e", "k"], dec: 2, unit: "" },
  mu:     { color: "#e07b1a", syms: ["μ"],      dec: 2, unit: "" },
  rho:    { color: "#14908f", syms: ["ρ"],      dec: 2, unit: "unit.rho" },
  q:      { color: "#8a3bc4", syms: ["q"],      dec: 0, unit: "unit.q", signed: true },
  m:      { color: "#b0306a", syms: ["m"],      dec: 1, unit: "unit.kg" }
};

// ---------------------------------------------------------------------------
// Utils
// ---------------------------------------------------------------------------
const U = FNP.util = {
  clamp: (v, a, b) => v < a ? a : v > b ? b : v,
  lerp: (a, b, t) => a + (b - a) * t,
  dist: (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay),
  easeOut: t => 1 - Math.pow(1 - t, 3),
  easeInOut: t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  // integer hash of anything stringy/numbery -> uint32
  hash(s) {
    s = String(s);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  },
  // seeded PRNG (mulberry32)
  rng(seed) {
    let a = seed >>> 0;
    return function() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  },
  fmt(v, dec) {
    const s = Number(v).toFixed(dec);
    return s === "-0" || /^-0\.0+$/.test(s) ? s.slice(1) : s;
  },
  fmtTime(t) {
    t = Math.max(0, t);
    const m = Math.floor(t / 60), s = t - m * 60;
    return m + ":" + (s < 10 ? "0" : "") + s.toFixed(1);
  }
};

// ---------------------------------------------------------------------------
// Guarded audio: the game must run if audio.js is missing or throws
// ---------------------------------------------------------------------------
FNP.audio = function(method) {
  try {
    const A = FNP.Audio;
    if (!A || typeof A[method] !== "function") return;
    const args = Array.prototype.slice.call(arguments, 1);
    return A[method].apply(A, args);
  } catch (e) { /* audio must never break the game */ }
};

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
const DEFAULT_SAVE = () => ({ v: 1, lang: "ru", sound: true, music: true, arrows: true, levels: {}, howto: false });
FNP.Store = {
  data: DEFAULT_SAVE(),
  load() {
    try {
      const raw = window.localStorage.getItem(FNP.SAVE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && typeof d === "object") this.data = Object.assign(DEFAULT_SAVE(), d);
        if (!this.data.levels || typeof this.data.levels !== "object" || Array.isArray(this.data.levels)) this.data.levels = {};
        // drop invalid records; grades are integers 3..5
        const L = this.data.levels;
        for (const id in L) {
          const r = L[id], g = r && Math.round(Number(r.grade));
          if (!r || typeof r !== "object" || !(g >= 3 && g <= 5)) { delete L[id]; continue; }
          r.grade = g;
          r.time = Number(r.time) > 0 && isFinite(r.time) ? Number(r.time) : 0;
          r.pickups = Math.max(0, Math.min(3, Math.round(Number(r.pickups)) || 0));
        }
        if (["ru", "kk", "en"].indexOf(this.data.lang) < 0) this.data.lang = "ru";
      }
    } catch (e) { /* no storage: play without saving */ }
    return this.data;
  },
  save() {
    try { window.localStorage.setItem(FNP.SAVE_KEY, JSON.stringify(this.data)); } catch (e) {}
  }
};

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
// touch-only device (no hover, coarse pointer): bigger hit areas, no keyboard hints
FNP.touchOnly = (function() {
  try { return window.matchMedia("(hover: none) and (pointer: coarse)").matches; } catch (e) { return false; }
})();
const Input = FNP.Input = {
  held: Object.create(null),
  pointer: { x: -1, y: -1, down: false, id: null, type: "mouse" },
  usingKeyboard: false,
  isDown(code) { return !!this.held[code]; },
  any(codes) { for (let i = 0; i < codes.length; i++) if (this.held[codes[i]]) return true; return false; },
  clear() { this.held = Object.create(null); }
};

let unlocked = false;
function gesture() {
  FNP.audio("init");
  FNP.audio("unlock");
  if (!unlocked) {
    unlocked = true;
    if (FNP.UI && FNP.UI.applyAudio) FNP.UI.applyAudio();
    if (App.state && App.state.music) FNP.audio("music", App.state.music);
  }
}

// ---------------------------------------------------------------------------
// App: canvas, scaling, main loop, state machine, transitions
// ---------------------------------------------------------------------------
const App = FNP.App = {
  canvas: null, ctx: null, dpr: 1, scale: 1, ox: 0, oy: 0, cssW: 0, cssH: 0,
  state: null, stateName: "", states: {}, time: 0, frame: 0, acc: 0,
  trans: null,      // page turn: {img, t, dur}
  perf: { frames: 0, sum: 0, worst: 0, samples: [] },
  portrait: false,

  register(name, st) { this.states[name] = st; },

  go(name, params, opts) {
    const next = this.states[name];
    if (!next) { console.warn("no state", name); return; }
    const turn = !(opts && opts.instant) && this.ctx && this.state;
    if (turn) this.snapshot();
    if (this.state && this.state.exit) this.state.exit(name);
    const prev = this.stateName;
    this.state = next; this.stateName = name;
    if (next.enter) next.enter(params || {}, prev);
    if (next.music) FNP.audio("music", next.music);
    if (turn) FNP.audio("sfx", "page", { strength: 0.6 });
  },

  snapshot() {
    try {
      if (!this.snap) this.snap = document.createElement("canvas");
      const c = this.canvas, s = this.snap;
      if (s.width !== c.width || s.height !== c.height) { s.width = c.width; s.height = c.height; }
      const sc = s.getContext("2d");
      sc.setTransform(1, 0, 0, 1, 0, 0);
      sc.clearRect(0, 0, s.width, s.height);
      sc.drawImage(c, 0, 0);
      this.trans = { t: 0, dur: 0.55 };
    } catch (e) { this.trans = null; }
  },

  init() {
    FNP.Store.load();
    if (FNP.i18n && FNP.i18n.setLang) FNP.i18n.setLang(FNP.Store.data.lang);
    const canvas = this.canvas = document.getElementById("game");
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.bindInput();
    FNP.audio("init");
    if (FNP.Render && FNP.Render.init) FNP.Render.init();
    if (FNP.UI && FNP.UI.init) FNP.UI.init();
    if (FNP.Game && FNP.Game.init) FNP.Game.init();
    this.go("title", {}, { instant: true });
    const boot = document.getElementById("boot");
    if (boot) boot.parentNode.removeChild(boot);
    this.last = performance.now();
    const loop = (now) => { this.tick(now); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  },

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = window.innerWidth, h = window.innerHeight;
    this.cssW = w; this.cssH = h; this.dpr = dpr;
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    const s = Math.min(w / FNP.W, h / FNP.H);
    this.scale = s;
    this.ox = (w - FNP.W * s) / 2;
    this.oy = (h - FNP.H * s) / 2;
    this.portrait = h > w * 1.1 && w < 900;
    document.body.classList.toggle("portrait", this.portrait);
    this.trans = null;
    if (FNP.Render && FNP.Render.onResize) FNP.Render.onResize();
  },

  // logical (1280x720) coordinates from a client point
  toLogical(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (cx - r.left - this.ox) / this.scale, y: (cy - r.top - this.oy) / this.scale };
  },

  bindInput() {
    const block = { ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Space: 1, Tab: 1 };
    window.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (block[e.code]) e.preventDefault();
      gesture();
      Input.usingKeyboard = true;
      const was = Input.held[e.code];
      Input.held[e.code] = true;
      if (e.repeat || was) { if (this.state && this.state.onKeyRepeat) this.state.onKeyRepeat(e.code); return; }
      if (this.trans && this.trans.t < 0.25) return;
      if (e.code === "KeyM") { FNP.UI && FNP.UI.toggleSound && FNP.UI.toggleSound(); return; }
      if (this.state && this.state.onKey) this.state.onKey(e.code, e);
    });
    window.addEventListener("keyup", (e) => { Input.held[e.code] = false; if (this.state && this.state.onKeyUp) this.state.onKeyUp(e.code); });
    window.addEventListener("blur", () => { Input.clear(); if (this.state && this.state.onBlur) this.state.onBlur(); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) { Input.clear(); if (this.state && this.state.onBlur) this.state.onBlur(); } });

    const c = this.canvas;
    const P = Input.pointer;
    const send = (type, e) => {
      const p = this.toLogical(e.clientX, e.clientY);
      P.x = p.x; P.y = p.y; P.type = e.pointerType || "mouse";
      if (this.state && this.state.onPointer) this.state.onPointer(type, p.x, p.y, e);
    };
    c.addEventListener("pointerdown", (e) => {
      gesture();
      Input.usingKeyboard = false;
      P.down = true; P.id = e.pointerId;
      try { c.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
      // preventDefault stops the browser from focusing an embedding iframe (itch.io), so keys would be dead
      try { window.focus(); } catch (_) {}
      send("down", e);
    });
    c.addEventListener("pointermove", (e) => { send("move", e); });
    const up = (e) => {
      if (!P.down) return;
      P.down = false;
      try { c.releasePointerCapture(e.pointerId); } catch (_) {}
      send("up", e);
    };
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
    c.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !P.down) { P.x = -1; P.y = -1; } });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("wheel", (e) => {
      if (this.state && this.state.onWheel) {
        const p = this.toLogical(e.clientX, e.clientY);
        this.state.onWheel(p.x, p.y, e.deltaY);
        e.preventDefault();
      }
    }, { passive: false });
  },

  tick(now) {
    let dt = (now - this.last) / 1000;
    this.last = now;
    const pf = this.perf;
    if (dt > 0 && dt < 1) { pf.frames++; pf.sum += dt; if (dt > pf.worst) pf.worst = dt; }
    if (dt > 0.1) dt = 0.1;
    if (dt < 0) dt = 0;
    this.time += dt;
    this.frame++;
    const st = this.state;
    if (st) {
      if (st.fixed) {
        this.acc += dt;
        let n = 0;
        while (this.acc >= FNP.DT && n < FNP.MAX_STEPS) { st.fixed(FNP.DT); this.acc -= FNP.DT; n++; }
        if (n >= FNP.MAX_STEPS) this.acc = 0;
      }
      if (st.update) st.update(dt);
    }
    this.draw(dt);
  },

  draw(dt) {
    const ctx = this.ctx, d = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = FNP.COL.desk;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.scale * d, 0, 0, this.scale * d, this.ox * d, this.oy * d);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, FNP.W, FNP.H); ctx.clip();
    if (this.state && this.state.draw) this.state.draw(ctx, dt);
    ctx.restore();
    if (this.trans) {
      this.trans.t += dt;
      const p = this.trans.t / this.trans.dur;
      if (p >= 1) this.trans = null;
      else if (FNP.Render && FNP.Render.pageTurn) FNP.Render.pageTurn(ctx, this.snap, U.easeInOut(p));
    }
  }
};

window.addEventListener("load", () => {
  try { App.init(); }
  catch (e) {
    console.error(e);
    const b = document.getElementById("boot");
    if (b) b.textContent = "Error: " + e.message;
  }
});
})();
