(function(){ "use strict";
const FNP = window.FNP = window.FNP || {};
const C = FNP.COL, U = FNP.util;
const R = () => FNP.Render;
const t = (k, v) => FNP.t(k, v);

const UI = FNP.UI = {
  list: [], building: [], focusId: null, hoverId: null, pressId: null,
  modal: null,          // {type: "pause" | "settings", back}
  pulse: {}, lastVal: {}, confirmReset: 0
};

// ---------------------------------------------------------------------------
// Numbers: comma decimals for ru/kk
// ---------------------------------------------------------------------------
UI.num = function(v, dec, signed) {
  let s = U.fmt(v, dec);
  if (signed && v > 0) s = "+" + s;
  if (FNP.i18n.lang !== "en") s = s.replace(".", ",");
  return s.replace("-", "−");
};

// ---------------------------------------------------------------------------
// Settings that affect audio
// ---------------------------------------------------------------------------
UI.applyAudio = function() {
  const s = FNP.Store.data;
  FNP.audio("setMuted", !s.sound);
  FNP.audio("setVolume", { master: 0.9, sfx: 1, music: s.music ? 0.55 : 0 });
};
UI.toggleSound = function() {
  const s = FNP.Store.data;
  s.sound = !s.sound; FNP.Store.save(); UI.applyAudio();
  if (s.sound) FNP.audio("sfx", "click");
};
UI.toggleMusic = function() {
  const s = FNP.Store.data; s.music = !s.music; FNP.Store.save(); UI.applyAudio(); FNP.audio("sfx", "click");
};
UI.toggleArrows = function() {
  const s = FNP.Store.data; s.arrows = !s.arrows; FNP.Store.save(); FNP.audio("sfx", "click");
};
UI.setLang = function(l) {
  FNP.i18n.setLang(l); FNP.Store.data.lang = l; FNP.Store.save(); FNP.audio("sfx", "click");
};
UI.cycleLang = function() {
  const L = FNP.i18n.langs, i = L.indexOf(FNP.i18n.lang);
  UI.setLang(L[(i + 1) % L.length]);
};

// ---------------------------------------------------------------------------
// Immediate-mode buttons (drawn every frame, hit-tested against the last frame's list)
// ---------------------------------------------------------------------------
UI.begin = function() { this.building = []; };
UI.end = function() {
  this.list = this.building;
  if (this.focusId && !this.list.some(b => b.id === this.focusId && !b.disabled)) this.focusId = null;
  if (!this.focusId) {
    const d = this.list.find(b => b.def && !b.disabled) || this.list.find(b => !b.disabled && !b.noNav);
    if (d) this.focusId = d.id;
  }
};
UI.hit = function(x, y) {
  for (let i = this.list.length - 1; i >= 0; i--) {
    const b = this.list[i];
    if (!b.disabled && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b;
  }
  return null;
};
UI.activate = function(b) {
  if (!b || b.disabled) return;
  if (!b.silent) FNP.audio("sfx", "click");
  if (b.action) b.action();
};
UI.pointer = function(type, x, y) {
  const b = this.hit(x, y);
  if (type === "move") { this.hoverId = b ? b.id : null; return !!b; }
  if (type === "down") { this.pressId = b ? b.id : null; if (b && !b.noNav) this.focusId = b.id; return !!b; }
  if (type === "up") {
    const was = this.pressId; this.pressId = null;
    if (b && b.id === was) { this.activate(b); return true; }
    return !!b;
  }
  return false;
};
// keyboard navigation in menus; returns true if handled
UI.navKey = function(code) {
  const nav = this.list.filter(b => !b.disabled && !b.noNav);
  if (!nav.length) return false;
  let i = nav.findIndex(b => b.id === this.focusId);
  const prev = ["ArrowUp", "ArrowLeft", "KeyW", "KeyA"], next = ["ArrowDown", "ArrowRight", "KeyS", "KeyD", "Tab"];
  if (prev.indexOf(code) >= 0 || next.indexOf(code) >= 0) {
    const d = prev.indexOf(code) >= 0 ? -1 : 1;
    i = i < 0 ? 0 : (i + d + nav.length) % nav.length;
    this.focusId = nav[i].id;
    FNP.Input.usingKeyboard = true;
    FNP.audio("sfx", "click", { strength: 0.25, pitch: 1.4 });
    return true;
  }
  if (code === "Enter" || code === "Space" || code === "NumpadEnter") {
    const b = nav[i < 0 ? 0 : i];
    this.activate(b);
    return true;
  }
  return false;
};

// b: {id, x, y, w, h, label, kind:"main"|"small"|"link"|"icon"|"tab", action, def, selected, disabled, size}
UI.btn = function(ctx, b) {
  this.building.push(b);
  const hot = !b.disabled && (this.hoverId === b.id || (FNP.Input.usingKeyboard && this.focusId === b.id));
  const down = this.pressId === b.id;
  const r = R(), seed = U.hash(b.id);
  const kind = b.kind || "main";
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2 + (down ? 2 : 0);
  ctx.save();
  if (kind === "main" || kind === "small" || kind === "tab") {
    if (hot || b.selected) {
      // yellow highlighter swipe
      ctx.fillStyle = b.selected && !hot ? "rgba(255,226,80,0.35)" : "rgba(255,221,60,0.6)";
      ctx.beginPath();
      ctx.moveTo(b.x + 6, b.y + 8 + (down ? 2 : 0)); ctx.lineTo(b.x + b.w - 2, b.y + 5 + (down ? 2 : 0));
      ctx.lineTo(b.x + b.w - 6, b.y + b.h - 5 + (down ? 2 : 0)); ctx.lineTo(b.x + 3, b.y + b.h - 7 + (down ? 2 : 0));
      ctx.closePath(); ctx.fill();
    }
    const col = b.dark ? "#fbfaf5" : (b.c || C.pen);
    if (kind !== "tab" || b.selected) r.rect(ctx, b.x, b.y + (down ? 2 : 0), b.w, b.h, seed, { c: col, w: kind === "main" ? 2.6 : 2, amp: 1.4, still: !hot });
    const size = b.size || (kind === "main" ? 30 : 22);
    r.text(ctx, b.label, cx, cy + size * 0.34, { size, c: b.disabled ? C.faint : (b.dark && !hot ? "#fbfaf5" : (b.dark ? C.pencil : (b.tc || C.pencil))), align: "center", maxW: b.w - 16 });
  } else if (kind === "icon") {
    if (hot) { ctx.fillStyle = "rgba(255,221,60,0.6)"; ctx.fillRect(b.x + 2, b.y + 2, b.w - 4, b.h - 4); }
    r.rect(ctx, b.x, b.y + (down ? 1 : 0), b.w, b.h, seed, { c: b.off ? C.faint : C.pencil, w: 1.6, amp: 1, passes: 1, still: true });
    if (b.draw) b.draw(ctx, cx, cy, b.off ? C.faint : C.pencil);
    else r.text(ctx, b.label, cx, cy + 7, { size: 20, c: b.off ? C.faint : C.pencil, align: "center" });
  } else if (kind === "link") {
    if (hot) {
      ctx.fillStyle = "rgba(255,221,60,0.5)";
      ctx.fillRect(b.x - 4, b.y + 4, b.w + 8, b.h - 6);
    }
    if (b.draw) b.draw(ctx, b, hot);
  }
  ctx.restore();
  return b;
};

// ---------------------------------------------------------------------------
// Small hand-drawn icons
// ---------------------------------------------------------------------------
UI.icon = {
  pause(ctx, x, y, c) { R().line(ctx, x - 5, y - 8, x - 5, y + 8, 11, { c, w: 3, passes: 1, still: true }); R().line(ctx, x + 5, y - 8, x + 5, y + 8, 12, { c, w: 3, passes: 1, still: true }); },
  restart(ctx, x, y, c) {
    ctx.strokeStyle = c; ctx.lineWidth = 2.4; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(x, y, 8, -0.3, Math.PI * 1.55); ctx.stroke();
    const a = -0.3, px = x + Math.cos(a) * 8, py = y + Math.sin(a) * 8;
    ctx.beginPath(); ctx.moveTo(px - 6, py - 3); ctx.lineTo(px, py); ctx.lineTo(px + 1, py - 7); ctx.stroke();
  },
  vectors(ctx, x, y, c, off) {
    R().arrow(ctx, x - 9, y + 6, x + 9, y - 6, 21, { c: off ? C.faint : C.Fel, w: 2.2, passes: 1, head: 7, still: true });
    R().arrow(ctx, x - 9, y + 6, x - 9, y - 9, 22, { c: off ? C.faint : C.N, w: 2.2, passes: 1, head: 6, still: true });
    if (off) R().line(ctx, x - 11, y - 11, x + 11, y + 11, 23, { c: C.red, w: 2, passes: 1, still: true });
  },
  speaker(ctx, x, y, c, off) {
    ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = 2; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(x - 10, y - 4); ctx.lineTo(x - 5, y - 4); ctx.lineTo(x + 1, y - 10); ctx.lineTo(x + 1, y + 10); ctx.lineTo(x - 5, y + 4); ctx.lineTo(x - 10, y + 4); ctx.closePath(); ctx.stroke();
    if (off) { ctx.beginPath(); ctx.moveTo(x + 5, y - 5); ctx.lineTo(x + 12, y + 5); ctx.moveTo(x + 12, y - 5); ctx.lineTo(x + 5, y + 5); ctx.stroke(); }
    else { ctx.beginPath(); ctx.arc(x + 2, y, 6, -0.8, 0.8); ctx.stroke(); ctx.beginPath(); ctx.arc(x + 2, y, 11, -0.8, 0.8); ctx.stroke(); }
  },
  lock(ctx, x, y, c) {
    ctx.strokeStyle = c; ctx.lineWidth = 1.6;
    ctx.strokeRect(x - 6, y - 2, 12, 9);
    ctx.beginPath(); ctx.arc(x, y - 3, 4.5, Math.PI, 0); ctx.stroke();
  }
};

// keycap with a letter
UI.keycap = function(ctx, x, y, label, col) {
  ctx.save();
  ctx.font = R().font(12, "bold", FNP.SANS);
  const w = Math.max(18, ctx.measureText(label).width + 8);
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillRect(x - w / 2, y - 9, w, 17);
  ctx.strokeStyle = col || C.faint; ctx.lineWidth = 1.2;
  ctx.strokeRect(x - w / 2 + 0.5, y - 8.5, w - 1, 16);
  ctx.beginPath(); ctx.moveTo(x - w / 2 + 1, y + 9); ctx.lineTo(x + w / 2, y + 9); ctx.stroke();
  ctx.fillStyle = C.pencil; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(label, x, y + 0.5);
  ctx.restore();
  return w;
};

// ---------------------------------------------------------------------------
// Formula: tokenizer + highlighting
// ---------------------------------------------------------------------------
const VEC = "⃗";
const isLetter = ch => /\p{L}/u.test(ch);
const isCyr = ch => /[а-яёәғқңөұүһі]/.test(ch);
UI.tokenize = function(str) {
  const out = []; let i = 0, txt = "";
  const flush = () => { if (txt) { out.push({ type: "txt", s: txt }); txt = ""; } };
  while (i < str.length) {
    const ch = str[i];
    if (isLetter(ch)) {
      flush();
      const tok = { type: "id", base: ch, vec: false, sub: "" };
      i++;
      if (str[i] === VEC) { tok.vec = true; i++; }
      if (str[i] === "_") {
        i++;
        while (i < str.length && (isLetter(str[i]) || /\d/.test(str[i]))) tok.sub += str[i++];
      } else if (!isCyr(ch)) {
        while (i < str.length && isCyr(str[i])) tok.sub += str[i++];
      }
      if (str[i] === VEC) { tok.vec = true; i++; }
      out.push(tok);
    } else if (ch === ";") {
      // two formulas side by side: "F_A = ρж·g·V;  m·g = ρ·g·V"
      txt = txt.replace(/\s+$/, ""); flush();
      out.push({ type: "sep" });
      i++;
      while (str[i] === " ") i++;
    } else { txt += ch; i++; }
  }
  flush();
  return out;
};
// displayed subscript: the fluid density ρж is written per language (ρж / ρс / ρ_w)
function subOf(tk) { return tk.base === "ρ" && tk.sub === "ж" ? FNP.t("sub.fluid") : tk.sub; }
UI.subOf = subOf;
// value as shown to the player; g's direction is shown as a math angle (counter-clockwise from +x)
UI.dispVal = function(name, v) { return name === "gAngle" ? (360 - Math.round(v) % 360) % 360 : v; };
UI.assignVars = function(tokens, vars) {
  vars.forEach(v => {
    const meta = FNP.VAR_META[v.name]; if (!meta) return;
    const cands = meta.syms.map(s => ({ base: s[0], vec: s.indexOf(VEC) >= 0 }));
    let found = null;
    for (const c of cands) {
      found = tokens.find(tk => tk.type === "id" && !tk.var && tk.base === c.base && tk.vec === c.vec && !tk.sub);
      if (found) break;
    }
    if (!found) for (const c of cands) {
      found = tokens.find(tk => tk.type === "id" && !tk.var && tk.base === c.base && !tk.sub);
      if (found) break;
    }
    if (found) found.var = v.name;
  });
  return tokens;
};

function measureTokens(ctx, tokens, fs) {
  let w = 0;
  const r = R();
  tokens.forEach(tk => {
    if (tk.type === "txt") { tk.w = r.measure(ctx, tk.s, fs); }
    else if (tk.type === "sep") { tk.w = fs * 1.1; }
    else {
      tk.bw = r.measure(ctx, tk.base, fs, tk.var ? "bold" : "");
      tk.sw = tk.sub ? r.measure(ctx, subOf(tk), fs * 0.55) : 0;
      tk.w = tk.bw + tk.sw + (tk.var ? 4 : 0);
    }
    w += tk.w;
  });
  return w;
}

// draws a variable symbol like "g⃗", "μ" (used by the formula and by the controls)
UI.drawSymbol = function(ctx, sym, x, y, size, col) {
  const base = sym[0], vec = sym.indexOf(VEC) >= 0;
  R().text(ctx, base, x, y, { size, c: col, weight: "bold" });
  const w = R().measure(ctx, base, size, "bold");
  if (vec) R().arrow(ctx, x + 1, y - size * 0.82, x + w + 2, y - size * 0.82, 77, { c: col, w: 1.6, head: 5, passes: 1, still: true });
  return w;
};

UI.drawFormula = function(ctx, F, x0, x1, base, vals, maxFs) {
  const r = R();
  let fs = maxFs || 46;
  let w = measureTokens(ctx, F.tokens, fs);
  if (w > x1 - x0) { fs = Math.max(20, fs * (x1 - x0) / w); w = measureTokens(ctx, F.tokens, fs); }
  let x = x0;
  F.tokens.forEach(tk => {
    if (tk.type === "txt") {
      r.text(ctx, tk.s, x, base, { size: fs, c: C.pencil });
      x += tk.w; return;
    }
    if (tk.type === "sep") {
      r.line(ctx, x + tk.w / 2, base - fs * 0.85, x + tk.w / 2 - 2, base + fs * 0.25, 88, { c: C.pencil, w: 1.6, alpha: 0.45, passes: 1, still: true });
      x += tk.w; return;
    }
    if (tk.var) {
      const meta = FNP.VAR_META[tk.var], col = meta.color;
      const p = UI.pulse[tk.var] || 0;
      const sc = 1 + 0.28 * p;
      // marker glow behind the symbol
      ctx.fillStyle = col; ctx.globalAlpha = 0.12 + 0.2 * p;
      ctx.beginPath(); ctx.ellipse(x + tk.w / 2, base - fs * 0.3, tk.w * 0.7 + 4, fs * 0.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.save();
      ctx.translate(x + 2 + tk.bw / 2, base - fs * 0.3); ctx.scale(sc, sc); ctx.translate(-(x + 2 + tk.bw / 2), -(base - fs * 0.3));
      r.text(ctx, tk.base, x + 2, base, { size: fs, c: col, weight: "bold" });
      if (tk.vec) r.arrow(ctx, x + 3, base - fs * 0.85, x + tk.bw + 3, base - fs * 0.85, 78, { c: col, w: 2, head: 6, passes: 1, still: true });
      if (tk.sub) r.text(ctx, subOf(tk), x + 2 + tk.bw, base + fs * 0.18, { size: fs * 0.55, c: col });
      ctx.restore();
      // wavy underline
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.globalAlpha = 0.85; ctx.beginPath();
      for (let i = 0; i <= 10; i++) {
        const px = x + tk.w * i / 10, py = base + 7 + Math.sin(i * 1.6 + FNP.App.time * 3 * (p > 0.05 ? 3 : 0.4)) * 1.6;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke(); ctx.globalAlpha = 1;
      // current value under the symbol
      const v = vals[tk.var];
      if (v != null) {
        const s = UI.num(UI.dispVal(tk.var, v), meta.dec, meta.signed) + (tk.var === "gAngle" ? "°" : "");
        r.text(ctx, s, x + tk.w / 2, base + 23 + (p > 0.3 ? -2 * p : 0), { size: 14 + 3 * p, c: col, align: "center", weight: "bold" });
      }
    } else {
      r.text(ctx, tk.base, x, base, { size: fs, c: C.pencil });
      if (tk.vec) r.arrow(ctx, x + 1, base - fs * 0.85, x + tk.bw + 1, base - fs * 0.85, 79 + tk.base.charCodeAt(0), { c: C.pencil, w: 1.6, head: 6, passes: 1, still: true });
      if (tk.sub) r.text(ctx, subOf(tk), x + tk.bw, base + fs * 0.18, { size: fs * 0.55, c: C.pencil });
    }
    x += tk.w;
  });
  return x;
};

// a small formula (no variables), right-aligned at xr
const fcache = {};
UI.formulaSmall = function(ctx, str, xr, base, size, alpha) {
  const F = fcache[str] || (fcache[str] = { tokens: UI.tokenize(str) });
  const w = measureTokens(ctx, F.tokens, size);
  ctx.save(); if (alpha != null) ctx.globalAlpha = alpha;
  UI.drawFormula(ctx, F, xr - w, xr + 1, base, {}, size);
  ctx.restore();
};

// ---------------------------------------------------------------------------
// Formula panel layout and controls
// ---------------------------------------------------------------------------
const KEYS = [
  { dec: ["KeyA", "ArrowLeft"], inc: ["KeyD", "ArrowRight"], capDec: "A", capInc: "D" },
  { dec: ["KeyS", "ArrowDown"], inc: ["KeyW", "ArrowUp"], capDec: "S", capInc: "W" },
  { dec: ["KeyQ"], inc: ["KeyE"], capDec: "Q", capInc: "E" }
];
UI.KEYS = KEYS;
const CTRL_W = 236, HUD_X = 1092;

UI.layoutPanel = function(level) {
  const vars = level.vars || [];
  const n = vars.length;
  const x1 = HUD_X - 10;
  const x0 = x1 - n * CTRL_W;
  const ctrls = vars.map((v, i) => {
    const x = x0 + i * CTRL_W;
    const c = { i, name: v.name, v, x, w: CTRL_W - 12, kind: v.name === "gAngle" ? "dial" : "slider" };
    if (c.kind === "dial") {
      c.cx = x + 46; c.cy = 56; c.r = 36;
      c.bDec = { x: x + 106, y: 80 }; c.bInc = { x: x + c.w - 18, y: 80 };
    } else {
      c.tx0 = x + 40; c.tx1 = x + c.w - 40; c.ty = 66;
      c.bDec = { x: x + 15, y: 66 }; c.bInc = { x: x + c.w - 15, y: 66 };
    }
    return c;
  });
  const tokens = UI.assignVars(UI.tokenize(level.formula || ""), vars);
  return { ctrls, fx0: 70, fx1: x0 - 18, tokens };
};

function varRange(v) {
  const P = FNP.Physics && FNP.Physics.VARS && FNP.Physics.VARS[v.name] || {};
  return { min: v.min != null ? v.min : P.min, max: v.max != null ? v.max : P.max, step: v.step != null ? v.step : P.step };
}
UI.varRange = varRange;

UI.drawControl = function(ctx, c, val, G) {
  const r = R(), meta = FNP.VAR_META[c.name] || { color: C.pen, dec: 2, syms: [c.name] }, col = meta.color;
  const rg = varRange(c.v), p = UI.pulse[c.name] || 0;
  const k = KEYS[c.i] || KEYS[0];
  const unit = meta.unit ? t(meta.unit) : "";
  const holdDec = G.hold[c.i] < 0 || FNP.Input.any(k.dec), holdInc = G.hold[c.i] > 0 || FNP.Input.any(k.inc);
  // label: symbol = value unit
  const lx = c.kind === "dial" ? c.x + 92 : c.x + 8, ly = c.kind === "dial" ? 38 : 34;
  let x = lx;
  x += UI.drawSymbol(ctx, meta.syms[0], x, ly, 26, col) + 4;
  r.text(ctx, "=", x, ly, { size: 22, c: C.pencil }); x += r.measure(ctx, "=", 22) + 6;
  const vs = UI.num(UI.dispVal(c.name, val), meta.dec, meta.signed);
  ctx.save();
  const vw = r.measure(ctx, vs, 26, "bold");
  ctx.translate(x + vw / 2, ly - 8); ctx.scale(1 + 0.22 * p, 1 + 0.22 * p); ctx.translate(-(x + vw / 2), -(ly - 8));
  r.text(ctx, vs, x, ly + (p > 0.5 ? -1 : 0), { size: 26, c: col, weight: "bold" });
  ctx.restore();
  if (unit === "°") r.text(ctx, unit, x + vw + 1, ly - 2, { size: 22, c: col, weight: "bold" });
  else if (unit) r.text(ctx, unit, x + vw + 5, ly, { size: 15, c: C.pencil, alpha: 0.75 });

  const roundBtn = (b, sym, held, seed) => {
    if (held) { ctx.fillStyle = col; ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(b.x, b.y, 14, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
    r.circle(ctx, b.x, b.y, 13, seed, { c: col, w: 1.8, passes: 1, still: true, fill: "rgba(255,255,255,0.7)" });
    if (sym === "-" || sym === "+") {
      r.line(ctx, b.x - 6, b.y, b.x + 6, b.y, seed + 1, { c: col, w: 2.4, passes: 1, still: true });
      if (sym === "+") r.line(ctx, b.x, b.y - 6, b.x, b.y + 6, seed + 2, { c: col, w: 2.4, passes: 1, still: true });
    } else {
      // rotation arrows: "cw" or "ccw"
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(b.x, b.y, 6.5, Math.PI * 0.15, Math.PI * 1.6); ctx.stroke();
      const a = sym === "cw" ? Math.PI * 1.6 : Math.PI * 0.15;
      const px = b.x + Math.cos(a) * 6.5, py = b.y + Math.sin(a) * 6.5;
      ctx.beginPath();
      if (sym === "cw") { ctx.moveTo(px - 4, py - 3); ctx.lineTo(px + 1, py); ctx.lineTo(px - 2, py + 5); }
      else { ctx.moveTo(px - 4, py - 3); ctx.lineTo(px + 1, py + 1); ctx.lineTo(px + 4, py - 4); }
      ctx.stroke();
    }
  };

  if (c.kind === "dial") {
    const cx = c.cx, cy = c.cy, rr = c.r;
    ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fill();
    r.circle(ctx, cx, cy, rr, 5150, { c: col, w: 2.2, still: true });
    ctx.strokeStyle = C.pencil; ctx.lineCap = "round";
    for (let a = 0; a < 360; a += 15) {
      const big = a % 90 === 0, rad = a * Math.PI / 180;
      ctx.globalAlpha = big ? 0.8 : 0.35; ctx.lineWidth = big ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(rad) * (rr - (big ? 8 : 5)), cy + Math.sin(rad) * (rr - (big ? 8 : 5))); ctx.lineTo(cx + Math.cos(rad) * (rr - 2), cy + Math.sin(rad) * (rr - 2)); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const ang = val * Math.PI / 180;
    const L = rr - 10 + 3 * p;
    r.arrow(ctx, cx - Math.cos(ang) * 6, cy - Math.sin(ang) * 6, cx + Math.cos(ang) * L, cy + Math.sin(ang) * L, 5151, { c: col, w: 3.2, head: 10, passes: 2, still: true });
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2); ctx.fill();
    if (G.drag && G.drag.i === c.i) r.circle(ctx, cx, cy, rr + 5, 5152, { c: col, w: 1.2, passes: 1, alpha: 0.5 });
    roundBtn(c.bDec, "cw", holdDec, 5160);
    roundBtn(c.bInc, "ccw", holdInc, 5170);
    // keycaps between the two buttons
    const mid = (c.bDec.x + c.bInc.x) / 2;
    if (!FNP.touchOnly) {
      UI.keycap(ctx, c.bDec.x + 30, c.bDec.y, k.capDec, col);
      UI.keycap(ctx, c.bInc.x - 30, c.bInc.y, k.capInc, col);
    }
    r.text(ctx, "·", mid, c.bDec.y + 5, { size: 16, c: C.faint, align: "center" });
  } else {
    const x0 = c.tx0, x1 = c.tx1, y = c.ty;
    const f = U.clamp((val - rg.min) / (rg.max - rg.min), 0, 1);
    const kx = x0 + (x1 - x0) * f;
    // ticks
    const nt = rg.step && (rg.max - rg.min) / rg.step <= 12 ? Math.round((rg.max - rg.min) / rg.step) : 10;
    ctx.strokeStyle = C.pencil; ctx.lineWidth = 1; ctx.globalAlpha = 0.45;
    ctx.beginPath();
    for (let i = 0; i <= nt; i++) { const tx = x0 + (x1 - x0) * i / nt, big = i === 0 || i === nt || i * 2 === nt; ctx.moveTo(tx, y - (big ? 7 : 4)); ctx.lineTo(tx, y + (big ? 7 : 4)); }
    ctx.stroke(); ctx.globalAlpha = 1;
    r.line(ctx, x0, y, x1, y, 5200 + c.i, { c: C.pencil, w: 1.8, still: true });
    // filled part (marker)
    if (meta.signed) {
      const zx = x0 + (x1 - x0) * U.clamp((0 - rg.min) / (rg.max - rg.min), 0, 1);
      ctx.strokeStyle = col; ctx.globalAlpha = 0.45; ctx.lineWidth = 7; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(zx, y); ctx.lineTo(kx, y); ctx.stroke(); ctx.globalAlpha = 1;
      r.text(ctx, "0", zx, y + 22, { size: 11, c: C.faint, align: "center", font: FNP.SANS });
    } else {
      ctx.strokeStyle = col; ctx.globalAlpha = 0.45; ctx.lineWidth = 7; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(kx, y); ctx.stroke(); ctx.globalAlpha = 1;
    }
    // min / max labels
    r.text(ctx, UI.num(rg.min, meta.signed ? 0 : (rg.min % 1 ? 1 : 0), meta.signed), x0, y + 22, { size: 11, c: C.faint, align: "center", font: FNP.SANS });
    r.text(ctx, UI.num(rg.max, meta.signed ? 0 : (rg.max % 1 ? 2 : 0), meta.signed), x1, y + 22, { size: 11, c: C.faint, align: "center", font: FNP.SANS });
    // knob
    const dragging = G.drag && G.drag.i === c.i;
    const kr = dragging ? 12 : 10 + 2 * p;
    r.circle(ctx, kx, y, kr, 5300 + c.i, { c: col, w: 2.4, fill: "#fffdf6", passes: 2, still: !dragging });
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(kx, y, 3.2, 0, Math.PI * 2); ctx.fill();
    roundBtn(c.bDec, "-", holdDec, 5400 + c.i * 10);
    roundBtn(c.bInc, "+", holdInc, 5500 + c.i * 10);
    if (!FNP.touchOnly) {
      UI.keycap(ctx, c.bDec.x, 96, k.capDec, col);
      UI.keycap(ctx, c.bInc.x, 96, k.capInc, col);
    }
  }
};

UI.drawPanel = function(ctx, G) {
  const r = R(), lv = G.level, st = G.world.state, P = G.panel;
  // page strip: the panel hides the world under it but keeps the paper look
  const paper = r.caches.paper;
  if (paper) ctx.drawImage(paper, 0, 0, paper.width, paper.height * FNP.PANEL_H / FNP.H, 0, 0, FNP.W, FNP.PANEL_H);
  else { ctx.fillStyle = C.paper; ctx.fillRect(0, 0, FNP.W, FNP.PANEL_H); }
  // header rule (double pen line)
  r.line(ctx, 0, FNP.PANEL_H - 3, FNP.W, FNP.PANEL_H - 2, 6001, { c: C.pen, w: 1.8, amp: 1.2, still: true });
  r.line(ctx, 0, FNP.PANEL_H + 1, FNP.W, FNP.PANEL_H + 2, 6002, { c: C.pen, w: 1, amp: 1, passes: 1, alpha: 0.6, still: true });

  // a short shake when the player tries to move Дельта directly
  const shake = G.shake > 0 ? Math.sin(FNP.App.time * 70) * 7 * G.shake : 0;
  ctx.save(); ctx.translate(shake, 0);
  // level line: «Задача 1.1 · Name    дано: ...»
  const head = t("hud.level", { id: G.entry.num }) + " · " + G.levelName();
  r.text(ctx, head, P.fx0, 20, { size: 15, c: C.pencil, alpha: 0.8, maxW: P.fx1 - P.fx0 });
  const hw = Math.min(P.fx1 - P.fx0, r.measure(ctx, head, 15));
  const fixedNames = Object.keys(lv.fixed || {}).filter(n => FNP.VAR_META[n] && n !== "gMag" && n !== "gAngle" || (n === "gMag" && lv.fixed.gMag !== 9.8));
  if (fixedNames.length && hw + 200 < P.fx1 - P.fx0) {
    const given = t("hud.fixed") + ": " + fixedNames.map(n => {
      const m = FNP.VAR_META[n];
      return m.syms[0] + " = " + UI.num(st.vars[n], m.dec, m.signed);
    }).join("; ");
    r.text(ctx, given, P.fx0 + hw + 22, 20, { size: 14, c: C.faint, maxW: P.fx1 - P.fx0 - hw - 22 });
  }
  // formula
  UI.drawFormula(ctx, P, P.fx0, P.fx1, 60, st.vars, P.tokens && P.tokens.some(tk => tk.vec) ? 36 : 42);   // vector arrows must clear the head line
  // live force values in newtons (value / 100), only the forces this level is about
  UI.drawForceReadout(ctx, G, P.fx0, P.fx1, 104);
  ctx.restore();
  // vertical separator before controls
  if (P.ctrls.length) r.line(ctx, P.ctrls[0].x - 10, 12, P.ctrls[0].x - 12, FNP.PANEL_H - 14, 6003, { c: C.pencil, w: 1, alpha: 0.3, passes: 1, still: true });
  P.ctrls.forEach(c => UI.drawControl(ctx, c, st.vars[c.name], G));

  // HUD: timer, pickups, buttons
  const hx = HUD_X + 6;
  r.line(ctx, HUD_X - 4, 12, HUD_X - 6, FNP.PANEL_H - 14, 6004, { c: C.pencil, w: 1, alpha: 0.3, passes: 1, still: true });
  const par = (lv.par && lv.par.time) || 0;
  const over = par && G.time > par;
  r.text(ctx, U.fmtTime(G.time), hx, 28, { size: 22, c: over ? C.faint : C.pencil, weight: "bold" });
  if (par) r.text(ctx, "/ " + U.fmtTime(par).replace(/\.0$/, ""), hx + 84, 28, { size: 13, c: over ? C.red : C.faint });
  const total = st.pickups.length;
  for (let i = 0; i < Math.max(total, 0); i++) {
    const px = hx + 12 + i * 30, py = 50, got = st.pickups[i].taken;
    if (got) r.circle(ctx, px, py, 10, 6100 + i, { c: C.red, w: 1.4, passes: 1, still: true });
    r.text(ctx, "5", px, py + 6, { size: 17, c: got ? C.red : "rgba(210,52,44,0.25)", align: "center", weight: "bold" });
  }
  const by = 70, bs = 34;
  UI.btn(ctx, { id: "hud.pause", kind: "icon", x: hx, y: by, w: bs, h: 30, noNav: true, action: () => G.pause(), draw: UI.icon.pause });
  if (G.stuck) {
    const k = 0.5 + 0.5 * Math.sin(FNP.App.time * 7);
    ctx.fillStyle = "rgba(210,52,44," + (0.15 + 0.25 * k) + ")";
    ctx.beginPath(); ctx.arc(hx + 42 + bs / 2, by + 15, 22 + 4 * k, 0, Math.PI * 2); ctx.fill();
  }
  UI.btn(ctx, { id: "hud.restart", kind: "icon", x: hx + 42, y: by, w: bs, h: 30, noNav: true, action: () => G.restartRequest(), draw: UI.icon.restart });
  const off = !FNP.Store.data.arrows;
  UI.btn(ctx, { id: "hud.vec", kind: "icon", x: hx + 84, y: by, w: bs, h: 30, noNav: true, off, action: () => UI.toggleArrows(), draw: (c2, x, y, col) => UI.icon.vectors(c2, x, y, col, off) });
  UI.btn(ctx, { id: "hud.snd", kind: "icon", x: hx + 126, y: by, w: bs, h: 30, noNav: true, off: !FNP.Store.data.sound, action: () => UI.toggleSound(), draw: (c2, x, y, col) => UI.icon.speaker(c2, x, y, col, !FNP.Store.data.sound) });
};

UI.drawForceReadout = function(ctx, G, x0, x1, y) {
  const st = G.world.state, ids = G.forceIds || [];
  if (!ids.length) return;
  const sum = {};
  (st.forces || []).forEach(f => { sum[f.id] = sum[f.id] || { x: 0, y: 0 }; sum[f.id].x += f.x; sum[f.id].y += f.y; });
  const r = R(), size = 13, unit = " " + t("unit.N");
  const parts = ids.map(id => {
    let v = sum[id] ? Math.hypot(sum[id].x, sum[id].y) / 100 : null;
    if (v == null && id === "mg" && !(st.forces || []).length) v = (st.heroMass || st.vars.m || 1) * st.vars.gMag;   // before the first step
    return { id, s: " = " + (v == null ? "0" : UI.num(v, 1)) + unit };
  });
  // measure, then shrink to fit
  let w = 0;
  parts.forEach(p => { p.lw = r.measure(ctx, R().forceLabel(p.id).replace("_", ""), size, "bold"); p.vw = r.measure(ctx, p.s, size); w += p.lw + p.vw + 18; });
  const k = Math.min(1, (x1 - x0) / Math.max(1, w));
  ctx.save();
  ctx.translate(x0, y); ctx.scale(k, k);
  let x = 0;
  parts.forEach(p => {
    const lw = r.subText(ctx, R().forceLabel(p.id), x, 0, { size, c: C[p.id] || C.pencil, weight: "bold" });
    r.text(ctx, p.s, x + lw, 0, { size, c: C.pencil, alpha: 0.85 });
    x += lw + r.measure(ctx, p.s, size) + 18;
  });
  ctx.restore();
};

// pointer on the panel controls; returns true if consumed
UI.panelPointer = function(type, x, y, G) {
  const P = G.panel; if (!P) return false;
  if (type === "down") {
    for (const c of P.ctrls) {
      for (const [b, d] of [[c.bDec, -1], [c.bInc, 1]]) {
        if (Math.hypot(x - b.x, y - b.y) < Math.max(19, 22 / FNP.App.scale)) { G.hold[c.i] = d; G.tap[c.i] = d; G.holdPtr = true; return true; }
      }
      if (c.kind === "dial") {
        if (Math.hypot(x - c.cx, y - c.cy) < c.r + 12) { G.drag = { i: c.i }; UI.dragTo(c, x, y, G); return true; }
      } else if (Math.abs(y - c.ty) < 20 && x > c.tx0 - 16 && x < c.tx1 + 16) {
        G.drag = { i: c.i }; UI.dragTo(c, x, y, G); return true;
      }
    }
    return false;
  }
  if (type === "move") {
    if (G.drag) { UI.dragTo(P.ctrls[G.drag.i], x, y, G); return true; }
    return false;
  }
  if (type === "up") {
    let used = false;
    if (G.drag) { G.drag = null; used = true; }
    if (G.holdPtr) { G.hold = [0, 0, 0]; G.holdPtr = false; used = true; }
    return used;
  }
  return false;
};
UI.dragTo = function(c, x, y, G) {
  const rg = varRange(c.v);
  let v;
  if (c.kind === "dial") {
    let a = Math.atan2(y - c.cy, x - c.cx) * 180 / Math.PI;
    if (a < 0) a += 360;
    v = a;
  } else {
    v = rg.min + U.clamp((x - c.tx0) / (c.tx1 - c.tx0), 0, 1) * (rg.max - rg.min);
  }
  if (rg.step) v = Math.round((v - rg.min) / rg.step) * rg.step + rg.min;
  if (c.kind === "dial" && v >= 360) v -= 360;
  G.setVar(c.name, v, true);
};

// pulse animation when a value changes
UI.trackValues = function(vars, names, dt) {
  names.forEach(n => {
    const v = vars[n];
    if (UI.lastVal[n] !== undefined && UI.lastVal[n] !== v) UI.pulse[n] = 1;
    UI.lastVal[n] = v;
  });
  for (const k in UI.pulse) UI.pulse[k] = Math.max(0, UI.pulse[k] - dt * 3.2);
};
UI.resetValues = function() { UI.lastVal = {}; UI.pulse = {}; };

// ---------------------------------------------------------------------------
// Shared card (pause, settings)
// ---------------------------------------------------------------------------
UI.card = function(ctx, x, y, w, h, title, seed) {
  const r = R();
  ctx.save();
  ctx.fillStyle = "rgba(43,43,51,0.25)"; ctx.fillRect(0, 0, FNP.W, FNP.H);
  ctx.translate(x + w / 2, y + h / 2); ctx.rotate(-0.012); ctx.translate(-(x + w / 2), -(y + h / 2));
  ctx.fillStyle = "rgba(0,0,0,0.18)"; ctx.fillRect(x + 8, y + 10, w, h);
  ctx.fillStyle = C.paper; ctx.fillRect(x, y, w, h);
  // ruled lines
  ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
  ctx.beginPath(); for (let yy = y + 24; yy < y + h; yy += 24) { ctx.moveTo(x, yy + 0.5); ctx.lineTo(x + w, yy + 0.5); } ctx.stroke();
  ctx.strokeStyle = C.margin; ctx.globalAlpha = 0.7; ctx.beginPath(); ctx.moveTo(x + 40, y); ctx.lineTo(x + 40, y + h); ctx.stroke(); ctx.globalAlpha = 1;
  r.rect(ctx, x, y, w, h, seed, { c: C.pencil, w: 1.4, amp: 1, passes: 1, still: true, alpha: 0.6 });
  // tape
  ctx.fillStyle = "rgba(240,225,170,0.75)";
  ctx.save(); ctx.translate(x + w / 2, y); ctx.rotate(0.04); ctx.fillRect(-55, -12, 110, 24); ctx.restore();
  r.text(ctx, title, x + w / 2, y + 70, { size: 38, c: C.pen, align: "center" });
  ctx.restore();
};

UI.drawPause = function(ctx, G) {
  const x = 430, y = 120, w = 420, h = 500;
  UI.card(ctx, x, y, w, h, t("pause.title"), 7001);
  const bx = x + 70, bw = w - 120;
  UI.btn(ctx, { id: "p.resume", x: bx, y: y + 110, w: bw, h: 58, label: t("btn.resume"), def: true, action: () => G.resume() });
  UI.btn(ctx, { id: "p.restart", x: bx, y: y + 185, w: bw, h: 52, label: t("btn.restart"), size: 24, kind: "small", action: () => { G.resume(); G.restart(true); } });
  UI.btn(ctx, { id: "p.contents", x: bx, y: y + 252, w: bw, h: 52, label: t("btn.contents"), size: 24, kind: "small", action: () => { UI.modal = null; FNP.App.go("contents"); } });
  UI.btn(ctx, { id: "p.settings", x: bx, y: y + 319, w: bw, h: 52, label: t("btn.settings"), size: 24, kind: "small", action: () => { UI.modal = { type: "settings", back: "pause" }; UI.focusId = null; } });
  const keys = [t("keys.vars"), t("keys.r") + "   ·   " + t("keys.v"), t("keys.m") + "   ·   " + t("keys.esc")];
  keys.forEach((l, i) => R().text(ctx, l, x + w / 2, y + h - 62 + i * 19, { size: 14, c: C.pencil, alpha: 0.7, align: "center", font: FNP.SANS, maxW: w - 60 }));
};

UI.drawSettings = function(ctx, onBack) {
  const x = 390, y = 90, w = 500, h = 560;
  UI.card(ctx, x, y, w, h, t("settings.title"), 7002);
  const s = FNP.Store.data, r = R();
  const row = (i, label) => { r.text(ctx, label, x + 64, y + 150 + i * 70, { size: 22, c: C.pencil, maxW: 180 }); return y + 150 + i * 70 - 30; };
  // language
  let yy = row(0, t("btn.lang"));
  FNP.i18n.langs.forEach((l, i) => {
    UI.btn(ctx, { id: "s.lang." + l, kind: "tab", x: x + 250 + i * 72, y: yy, w: 64, h: 42, label: FNP.i18n.strings[l]["lang.name"], size: 20, selected: FNP.i18n.lang === l, action: () => UI.setLang(l), silent: true });
  });
  const toggle = (i, id, label, on, act) => {
    const ty = row(i, label);
    UI.btn(ctx, { id, kind: "small", x: x + 250, y: ty, w: 200, h: 42, label: on ? "✓ " + t("on") : "✗ " + t("off"), size: 20, tc: on ? C.N : C.faint, action: act, silent: true });
  };
  toggle(1, "s.sound", t("btn.sound"), s.sound, UI.toggleSound);
  toggle(2, "s.music", t("btn.music"), s.music, UI.toggleMusic);
  toggle(3, "s.arrows", t("btn.arrows"), s.arrows, UI.toggleArrows);
  const ry = row(4, "");
  const sure = UI.confirmReset > FNP.App.time;
  UI.btn(ctx, { id: "s.reset", kind: "small", x: x + 64, y: ry, w: w - 128, h: 42, label: sure ? t("btn.resetSure") : t("btn.reset"), size: 18, tc: C.red, c: sure ? C.red : C.faint,
    action: () => {
      if (sure) { s.levels = {}; s.howto = false; FNP.Store.save(); UI.confirmReset = 0; FNP.audio("sfx", "die", { strength: 0.3 }); }
      else UI.confirmReset = FNP.App.time + 3;
    } });
  UI.btn(ctx, { id: "s.back", x: x + w / 2 - 110, y: y + h - 82, w: 220, h: 54, label: t("btn.back"), def: true, action: onBack });
};

// ---------------------------------------------------------------------------
// Title page: notebook cover
// ---------------------------------------------------------------------------
function coverCache() {
  const r = R();
  let c = r.caches.cover;
  if (c) return c;
  const k = r.pixelK();
  c = r.caches.cover = r.makeCanvas(FNP.W * k, FNP.H * k);
  const g = c.getContext("2d"); g.scale(k, k);
  const gr = g.createLinearGradient(0, 0, FNP.W, FNP.H);
  gr.addColorStop(0, "#2f6a8f"); gr.addColorStop(1, "#24506f");
  g.fillStyle = gr; g.fillRect(0, 0, FNP.W, FNP.H);
  const rnd = U.rng(777);
  // cloth texture
  g.globalAlpha = 0.06; g.strokeStyle = "#ffffff"; g.lineWidth = 1;
  for (let y = 0; y < FNP.H; y += 3) { g.beginPath(); g.moveTo(0, y + rnd()); g.lineTo(FNP.W, y + rnd()); g.stroke(); }
  g.globalAlpha = 0.05; g.strokeStyle = "#000000";
  for (let x = 0; x < FNP.W; x += 3) { g.beginPath(); g.moveTo(x + rnd(), 0); g.lineTo(x + rnd(), FNP.H); g.stroke(); }
  g.globalAlpha = 1;
  for (let i = 0; i < 1800; i++) { g.fillStyle = rnd() < 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.07)"; g.fillRect(rnd() * FNP.W, rnd() * FNP.H, 1.5, 1.5); }
  // spine with stitches
  g.fillStyle = "rgba(0,0,0,0.22)"; g.fillRect(0, 0, 54, FNP.H);
  g.fillStyle = "rgba(255,255,255,0.07)"; g.fillRect(54, 0, 3, FNP.H);
  g.strokeStyle = "rgba(240,235,220,0.55)"; g.lineWidth = 2; g.setLineDash([12, 10]);
  g.beginPath(); g.moveTo(27, 0); g.lineTo(27, FNP.H); g.stroke(); g.setLineDash([]);
  // worn corners
  const vg = g.createRadialGradient(FNP.W / 2, FNP.H / 2, FNP.H * 0.3, FNP.W / 2, FNP.H / 2, FNP.W * 0.7);
  vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,0.3)");
  g.fillStyle = vg; g.fillRect(0, 0, FNP.W, FNP.H);
  return c;
}

UI.title = {
  music: "title",
  t: 0,
  ball: null,
  enter() { this.t = 0; UI.modal = null; UI.focusId = null; this.ball = { x: 160, y: 120, vx: 210, vy: 0, r: 22, angle: 0 }; this.fx = { squash: 0, nx: 0, ny: -1, blink: 0, mood: "" }; },
  update(dt) {
    this.t += dt; R().update(FNP.App.time); R().fx.update(dt);
    // Дельта bounces along the top of the title
    const b = this.ball, fx = this.fx;
    b.vy += 1400 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.angle += b.vx / b.r * dt;
    const floor = 196;
    if (b.y > floor - b.r && b.vy > 0) { b.y = floor - b.r; b.vy = -620; fx.squash = 0.28; fx.nx = 0; fx.ny = -1; FNP.audio("sfx", "bounce", { strength: 0.15, pan: (b.x / 640 - 1) * 0.6 }); R().fx.burst("dust", b.x, floor, 5, { c: "#fbfaf5", speed: 60, life: 0.5, size: 2.2 }); }
    if (b.x > 640 || b.x < 120) b.vx = -b.vx;
    fx.squash = Math.max(0, fx.squash - dt * 1.6);
    fx.blink = (this.t % 3.3) < 0.12 ? 1 : 0;
    fx.mood = b.vy < -400 ? "fast" : "";
  },
  draw(ctx) {
    const r = R(), s = FNP.Store.data;
    UI.begin();
    ctx.drawImage(coverCache(), 0, 0, FNP.W, FNP.H);
    // title
    const tl = t("game.title");
    r.text(ctx, tl, 110, 280, { size: 76, c: "#fbfaf5", maxW: 580, rot: -0.03 });
    // chalk underline
    r.line(ctx, 112, 302, 600, 296, 8101, { c: "#f4d35e", w: 4, amp: 2.5 });
    r.text(ctx, t("cover.tagline"), 114, 350, { size: 24, c: "rgba(251,250,245,0.85)", maxW: 560 });
    // Дельта on the title with force arrows
    const b = this.ball;
    r.drawHero(ctx, b, this.fx, this.t);
    r.drawForces(ctx, b, [{ id: "mg", x: 0, y: 1400 }]);
    r.fx.draw(ctx);
    // label sticker
    const lx = 730, ly = 120, lw = 450, lh = 310;
    ctx.save();
    ctx.translate(lx + lw / 2, ly + lh / 2); ctx.rotate(-0.025); ctx.translate(-(lx + lw / 2), -(ly + lh / 2));
    ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(lx + 6, ly + 8, lw, lh);
    ctx.fillStyle = "#fbfaf5"; ctx.fillRect(lx, ly, lw, lh);
    ctx.strokeStyle = "#2f6a8f"; ctx.lineWidth = 3; ctx.strokeRect(lx + 12, ly + 12, lw - 24, lh - 24);
    ctx.lineWidth = 1; ctx.strokeRect(lx + 18, ly + 18, lw - 36, lh - 36);
    ctx.font = "600 40px Georgia,'Times New Roman',serif"; ctx.fillStyle = "#24506f"; ctx.textAlign = "center";
    ctx.fillText(t("cover.notebook").toUpperCase(), lx + lw / 2, ly + 78);
    ctx.font = "20px Georgia,'Times New Roman',serif";
    ctx.fillText(t("cover.l1"), lx + lw / 2, ly + 118);
    // lines with handwriting
    ctx.strokeStyle = "#24506f"; ctx.lineWidth = 1;
    [176, 236].forEach(yy => { ctx.beginPath(); ctx.moveTo(lx + 50, ly + yy); ctx.lineTo(lx + lw - 50, ly + yy); ctx.stroke(); });
    r.text(ctx, t("cover.subj"), lx + lw / 2, ly + 168, { size: 38, c: C.pen, align: "center" });
    ctx.font = "15px Georgia,'Times New Roman',serif"; ctx.fillStyle = "#24506f";
    ctx.fillText(t("cover.l3"), lx + lw / 2, ly + 258);
    r.text(ctx, "Δ", lx + lw / 2 + 2, ly + 228, { size: 34, c: C.pen, align: "center" });
    ctx.restore();
    // buttons
    UI.btn(ctx, { id: "t.play", x: 110, y: 420, w: 320, h: 82, label: t("btn.play"), size: 40, dark: true, c: "#fbfaf5", def: true, action: () => FNP.App.go("contents") });
    UI.btn(ctx, { id: "t.settings", x: 110, y: 524, w: 320, h: 56, label: t("btn.settings"), size: 24, kind: "small", dark: true, c: "rgba(251,250,245,0.8)", action: () => { UI.modal = { type: "settings", back: null }; UI.focusId = null; } });
    // language tabs + sound
    FNP.i18n.langs.forEach((l, i) => {
      UI.btn(ctx, { id: "t.lang." + l, kind: "tab", x: 820 + i * 86, y: 560, w: 76, h: 46, label: FNP.i18n.strings[l]["lang.name"], size: 22, selected: FNP.i18n.lang === l, dark: true, c: "#fbfaf5", action: () => UI.setLang(l), silent: true });
    });
    UI.btn(ctx, { id: "t.sound", kind: "icon", x: 1090, y: 562, w: 52, h: 42, dark: true, action: () => UI.toggleSound(), draw: (c2, x, y) => UI.icon.speaker(c2, x, y, "#fbfaf5", !s.sound) });
    r.text(ctx, "NIS GameJam 2026", 1170, 690, { size: 14, c: "rgba(251,250,245,0.5)", align: "right", font: FNP.SANS });
    if (UI.modal && UI.modal.type === "settings") { UI.building = []; UI.drawSettings(ctx, () => { UI.modal = null; UI.focusId = null; }); }
    UI.end();
  },
  onKey(code) {
    if (UI.modal) {
      if (code === "Escape") { UI.modal = null; UI.focusId = null; return; }
      UI.navKey(code); return;
    }
    if (code === "KeyL") { UI.cycleLang(); return; }
    UI.navKey(code);
  },
  onPointer(type, x, y) { UI.pointer(type, x, y); }
};

// ---------------------------------------------------------------------------
// Contents page: table of contents with grades
// ---------------------------------------------------------------------------
UI.contents = {
  music: "title",
  enter(p) { UI.modal = null; UI.focusId = null; this.t = 0; if (p && p.focus) UI.focusId = "c.lv." + p.focus; },
  update(dt) { this.t += dt; R().update(FNP.App.time); },
  draw(ctx) {
    const r = R(), G = FNP.Game;
    UI.begin();
    r.paper(ctx);
    r.text(ctx, t("contents.title"), 640, 70, { size: 46, c: C.pen, align: "center" });
    const tw = r.measure(ctx, t("contents.title"), 46);
    r.line(ctx, 640 - tw / 2 - 10, 84, 640 + tw / 2 + 10, 82, 8201, { c: C.pen, w: 2, still: true });
    const chs = G.chapters;
    const half = Math.ceil(chs.length / 2);
    const colX = [110, 690], colW = 500;
    let firstFree = null;
    chs.forEach((ch, ci) => {
      const col = ci < half ? 0 : 1;
      const x = colX[col];
      let y = 140 + (col === 0 ? ci : ci - half) * 0;   // filled below
      // stack: compute start y from previous chapters in the same column
      y = 140;
      for (let k = (col === 0 ? 0 : half); k < ci; k++) y += 58 + chs[k].levels.length * 36;
      // chapter header
      r.text(ctx, t("contents.ch", { n: ci + 1 }) + ". " + t(ch.titleKey), x, y, { size: 24, c: C.pencil, weight: "bold", maxW: 330 });
      if (ch.formula) UI.formulaSmall(ctx, ch.formula, x + colW - 52, y, 18, 0.7);
      // chapter (term) grade
      const avg = G.chapterGrade(ci);
      if (avg) {
        r.circle(ctx, x + colW - 22, y - 8, 17, 8300 + ci, { c: C.red, w: 1.8, passes: 1, still: true });
        r.text(ctx, String(avg.grade), x + colW - 22, y + 2, { size: 26, c: C.red, align: "center", weight: "bold", alpha: avg.complete ? 1 : 0.55 });
      }
      ch.levels.forEach((lv, li) => {
        const e = G.entryById(lv.id), ry = y + 16 + li * 36;
        const unlocked = G.isUnlocked(e.index), rec = FNP.Store.data.levels[lv.id];
        if (unlocked && !rec && !firstFree) firstFree = "c.lv." + lv.id;
        UI.btn(ctx, { id: "c.lv." + lv.id, kind: "link", x: x + 20, y: ry, w: colW - 30, h: 34, disabled: !unlocked,
          action: () => G.start(e.index),
          draw: (c2, b, hot) => {
            const tc = unlocked ? C.pencil : C.faint;
            r.text(c2, e.num, b.x, b.y + 25, { size: 19, c: tc, font: FNP.HAND });
            const name = G.levelName(lv);
            r.text(c2, name, b.x + 46, b.y + 25, { size: 20, c: tc, maxW: b.w - 140 });
            const nw = Math.min(b.w - 140, r.measure(c2, name, 20));
            // leader dots
            c2.fillStyle = tc; c2.globalAlpha = 0.5;
            for (let dx = b.x + 56 + nw; dx < b.x + b.w - 50; dx += 9) { c2.beginPath(); c2.arc(dx, b.y + 23, 1.1, 0, Math.PI * 2); c2.fill(); }
            c2.globalAlpha = 1;
            if (!unlocked) UI.icon.lock(c2, b.x + b.w - 24, b.y + 18, C.faint);
            else if (rec && rec.grade) {
              r.text(c2, String(rec.grade), b.x + b.w - 24, b.y + 28, { size: 28, c: C.red, align: "center", weight: "bold", rot: -0.08 });
            } else r.text(c2, "—", b.x + b.w - 24, b.y + 24, { size: 18, c: C.pen, align: "center", alpha: hot ? 1 : 0.5 });
          } });
      });
    });
    if (firstFree && !UI.focusId) UI.focusId = firstFree;
    // legend for the circled chapter grade
    r.circle(ctx, 540, 632, 11, 8399, { c: C.red, w: 1.4, passes: 1, still: true });
    r.text(ctx, "4", 540, 639, { size: 17, c: C.red, align: "center", weight: "bold" });
    r.text(ctx, "— " + t("contents.quarter"), 558, 638, { size: 16, c: C.pencil, alpha: 0.8, maxW: 200 });
    r.text(ctx, t("contents.hint"), 640, 676, { size: 16, c: C.faint, align: "center", maxW: 560 });
    if (G.allDone()) UI.btn(ctx, { id: "c.report", kind: "small", x: 880, y: 640, w: 160, h: 46, label: t("btn.report"), size: 20, tc: C.red, c: C.red, action: () => FNP.App.go("report") });
    UI.btn(ctx, { id: "c.back", kind: "small", x: 80, y: 640, w: 150, h: 46, label: "← " + t("btn.back"), size: 20, action: () => FNP.App.go("title") });
    UI.btn(ctx, { id: "c.settings", kind: "small", x: 1060, y: 640, w: 160, h: 46, label: t("btn.settings"), size: 18, action: () => { UI.modal = { type: "settings" }; UI.focusId = null; } });
    if (UI.modal && UI.modal.type === "settings") { UI.building = []; UI.drawSettings(ctx, () => { UI.modal = null; UI.focusId = null; }); }
    UI.end();
  },
  onKey(code) {
    if (UI.modal) { if (code === "Escape") { UI.modal = null; UI.focusId = null; } else UI.navKey(code); return; }
    if (code === "Escape" || code === "Backspace") { FNP.App.go("title"); return; }
    UI.navKey(code);
  },
  onPointer(type, x, y) { UI.pointer(type, x, y); }
};

// ---------------------------------------------------------------------------
// Result page: the grade stamped in red pen
// ---------------------------------------------------------------------------
UI.result = {
  music: "result",
  enter(p) {
    this.p = p; this.t = 0; this.stamped = false; UI.modal = null; UI.focusId = null;
    R().fx.clear();
  },
  update(dt) {
    this.t += dt; R().update(FNP.App.time); R().fx.update(dt);
    if (!this.stamped && this.t > 0.75) {
      this.stamped = true;
      FNP.audio("sfx", "grade", { strength: 1, pitch: this.p.grade === 5 ? 1.2 : this.p.grade === 4 ? 1 : 0.85 });
      R().fx.burst("crumb", 330, 350, 26, { colors: ["#f2a7b6", "#e98aa0", "#c9c9c9", "#f4d35e"], speed: 320, life: 1.4, size: 4, g: 600, drag: 1.2 });
      if (this.p.grade === 5) R().fx.burst("crumb", 330, 350, 30, { colors: ["#d2342c", "#2a4fb0", "#1f9a5b", "#f4d35e"], speed: 460, life: 1.8, size: 3.5, g: 500, drag: 1 });
    }
  },
  draw(ctx) {
    const r = R(), p = this.p, G = FNP.Game;
    UI.begin();
    r.paper(ctx);
    // stamp
    const k = this.t < 0.45 ? 0 : Math.min(1, (this.t - 0.45) / 0.3);
    if (k > 0) {
      const sc = 1 + (1 - U.easeOut(k)) * 1.6;
      ctx.save();
      ctx.translate(330, 340); ctx.rotate(-0.14); ctx.scale(sc, sc);
      ctx.globalAlpha = Math.min(1, k * 1.5);
      r.circle(ctx, 0, 0, 128, 8401, { c: C.red, w: 5, still: true });
      r.circle(ctx, 0, 0, 112, 8402, { c: C.red, w: 1.6, passes: 1, still: true });
      r.text(ctx, String(p.grade), 4, 78, { size: 220, c: C.red, align: "center", weight: "bold" });
      ctx.restore();
      ctx.globalAlpha = 1;
      if (k >= 1) r.text(ctx, t("result.g" + p.grade), 330, 530, { size: 30, c: C.red, align: "center", rot: -0.05 });
    }
    r.fx.draw(ctx);
    // details
    const x = 640;
    r.text(ctx, t("result.title"), x, 150, { size: 52, c: C.pen });
    r.text(ctx, t("hud.level", { id: p.entry.num }) + " · " + G.levelName(p.entry.level), x, 196, { size: 22, c: C.pencil, maxW: 560 });
    r.line(ctx, x, 214, x + 520, 212, 8403, { c: C.pen, w: 1.4, passes: 1, still: true });
    const par = p.par;
    r.text(ctx, t("result.time") + ":", x, 270, { size: 26, c: C.pencil });
    r.text(ctx, U.fmtTime(p.time), x + 200, 270, { size: 30, c: p.underPar ? C.N : C.pencil, weight: "bold" });
    if (par) r.text(ctx, "(" + t("result.par", { t: U.fmtTime(par).replace(/\.0$/, "") }) + ")", x + 330, 270, { size: 18, c: C.faint });
    if (p.underPar) r.text(ctx, "✓", x + 470, 272, { size: 28, c: C.N });
    r.text(ctx, t("result.pickups") + ":", x, 330, { size: 26, c: C.pencil });
    for (let i = 0; i < p.total; i++) {
      const got = i < p.got, px = x + 214 + i * 44;
      if (got) r.circle(ctx, px, 320, 17, 8500 + i, { c: C.red, w: 1.6, passes: 1, still: true });
      r.text(ctx, "5", px, 330, { size: 28, c: got ? C.red : "rgba(210,52,44,0.25)", align: "center", weight: "bold" });
    }
    if (p.total === 0) r.text(ctx, "—", x + 214, 330, { size: 26, c: C.faint });
    if (p.best) r.text(ctx, t("result.best") + ": " + p.best, x, 385, { size: 20, c: C.faint });
    if (p.grade < 5) r.text(ctx, t("result.need5"), x, 425, { size: 17, c: C.pencil, alpha: 0.75, maxW: 580 });
    if (!p.next) r.text(ctx, t("result.last"), x, 465, { size: 20, c: C.pen, maxW: 580 });
    let bx = x;
    if (p.next) { UI.btn(ctx, { id: "r.next", x: bx, y: 540, w: 220, h: 70, label: t("btn.next") + " →", size: 32, def: true, action: () => G.start(p.next.index) }); bx += 240; }
    else if (G.allDone()) { UI.btn(ctx, { id: "r.report", x: bx, y: 540, w: 220, h: 70, label: t("result.toReport"), size: 28, def: true, c: C.red, action: () => FNP.App.go("report") }); bx += 240; }
    UI.btn(ctx, { id: "r.retry", kind: "small", x: bx, y: 550, w: 170, h: 54, label: t("btn.retry"), size: 22, def: !p.next && !G.allDone(), action: () => G.start(p.entry.index) }); bx += 190;
    UI.btn(ctx, { id: "r.contents", kind: "small", x: bx, y: 550, w: 180, h: 54, label: t("btn.contents"), size: 22, action: () => FNP.App.go("contents", { focus: p.next ? p.next.level.id : p.entry.level.id }) });
    UI.end();
  },
  onKey(code) {
    if (code === "KeyR") { FNP.Game.start(this.p.entry.index, true); return; }
    if (code === "Escape") { FNP.App.go("contents"); return; }
    UI.navKey(code);
  },
  onPointer(type, x, y) { UI.pointer(type, x, y); }
};

// ---------------------------------------------------------------------------
// Level card: hint, title and controls on a sticky note while the world waits
// ---------------------------------------------------------------------------
function wrap(ctx, s, size, maxW) {
  ctx.font = R().font(size);
  const words = s.split(" "), lines = []; let cur = "";
  words.forEach(w => { const tt = cur ? cur + " " + w : w; if (ctx.measureText(tt.replace(/\u20D7/g, "")).width > maxW && cur) { lines.push(cur); cur = w; } else cur = tt; });
  if (cur) lines.push(cur);
  return lines;
}
UI.wrap = wrap;
UI.drawLevelCard = function(ctx, G, alpha) {
  const r = R(), lv = G.level, W = 760, x = (FNP.W - W) / 2;
  const hintKey = lv.hintKey, hint = hintKey && FNP.t(hintKey) !== hintKey ? FNP.t(hintKey) : "";
  const lines = hint ? wrap(ctx, hint, 23, W - 80).slice(0, 4) : [];
  const vars = lv.vars || [];
  const goal = G.entry.li === 0;
  const H = 96 + lines.length * 32 + (goal ? 30 : 0) + 22 + vars.length * 38 + 56;
  const y = Math.max(FNP.PANEL_H + 14, (FNP.PANEL_H + FNP.H) / 2 - H / 2 - 10);
  G.cardRect = { x, y, w: W, h: H };
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x + W / 2, y + H / 2); ctx.rotate(-0.008); ctx.translate(-(x + W / 2), -(y + H / 2));
  ctx.fillStyle = "rgba(0,0,0,0.14)"; ctx.fillRect(x + 7, y + 9, W, H);
  ctx.fillStyle = "#fff6b8"; ctx.fillRect(x, y, W, H);
  ctx.fillStyle = "rgba(0,0,0,0.04)"; ctx.fillRect(x, y, W, 22);
  // tape
  ctx.fillStyle = "rgba(240,225,170,0.85)";
  ctx.save(); ctx.translate(x + W / 2, y); ctx.rotate(-0.03); ctx.fillRect(-60, -12, 120, 24); ctx.restore();
  let yy = y + 58;
  r.text(ctx, t("hud.level", { id: G.entry.num }) + " · " + G.levelName(), x + 40, yy, { size: 32, c: C.pen, maxW: W - 80 });
  yy += 14;
  r.line(ctx, x + 40, yy, x + W - 40, yy - 1, 9301, { c: C.pen, w: 1.4, passes: 1, still: true, alpha: 0.6 });
  yy += 36;
  lines.forEach(l => { r.text(ctx, l, x + 40, yy, { size: 23, c: C.pencil }); yy += 32; });
  if (goal) { r.text(ctx, t("card.goal"), x + 40, yy, { size: 18, c: C.red, maxW: W - 80 }); yy += 30; }
  yy += 8;
  r.text(ctx, t("card.controls"), x + 40, yy, { size: 17, c: C.pencil, alpha: 0.7 });
  yy += 32;
  vars.forEach((v, i) => {
    const meta = FNP.VAR_META[v.name] || { color: C.pen, syms: [v.name] }, k = UI.KEYS[i];
    let xx = x + 60;
    xx += UI.drawSymbol(ctx, meta.syms[0], xx, yy, 28, meta.color) + 14;
    r.text(ctx, "— " + t("var." + v.name), xx, yy, { size: 20, c: C.pencil, maxW: 360 });
    if (!FNP.touchOnly && k) {
      const kx = x + W - 170;
      UI.keycap(ctx, kx, yy - 7, k.capDec, meta.color);
      UI.keycap(ctx, kx + 30, yy - 7, k.capInc, meta.color);
      if (i < 2) UI.keycap(ctx, kx + 80, yy - 7, i === 0 ? "← →" : "↑ ↓", meta.color);
    }
    yy += 38;
  });
  const k2 = 0.6 + 0.4 * Math.sin(FNP.App.time * 4);
  r.text(ctx, t("card.start"), x + W / 2, y + H - 24, { size: 20, c: C.pen, align: "center", alpha: alpha * k2, maxW: W - 60 });
  ctx.restore();
};

// ---------------------------------------------------------------------------
// Intro: a teacher's note before the very first problem
// ---------------------------------------------------------------------------
UI.intro = {
  music: "title",
  enter(p) { this.p = p || {}; this.t = 0; UI.modal = null; this.ball = { x: 150, y: 470, vx: 0, vy: 0, r: 26, angle: 0 }; this.fx = { squash: 0, nx: 0, ny: -1, blink: 0, mood: "happy" }; },
  update(dt) {
    this.t += dt; R().update(FNP.App.time);
    const b = this.ball; b.y = 470 + Math.sin(this.t * 3) * 6; b.angle = Math.sin(this.t * 2) * 0.3;
    this.fx.blink = (this.t % 3.1) < 0.12 ? 1 : 0;
  },
  done() {
    if (this.t < 0.4) return;
    FNP.Store.data.intro = true; FNP.Store.save();
    FNP.Game.start(this.p.index || 0);
  },
  draw(ctx) {
    const r = R();
    UI.begin();
    r.paper(ctx);
    // doodle in the margin
    r.drawHero(ctx, this.ball, this.fx, this.t);
    r.text(ctx, "Δ", 150, 540, { size: 26, c: C.pen, align: "center", alpha: 0.6 });
    const lines = [t("intro.1"), t("intro.2"), t("intro.3")];
    const k = Math.min(1, this.t / 0.6);
    lines.forEach((l, i) => {
      const a = U.clamp((this.t - 0.2 - i * 0.45) / 0.4, 0, 1);
      r.text(ctx, l, 290, 230 + i * 86, { size: 34, c: C.red, alpha: a, maxW: 920, rot: -0.01 });
    });
    const as = U.clamp((this.t - 1.6) / 0.4, 0, 1);
    r.text(ctx, t("intro.sign"), 1180, 520, { size: 26, c: C.red, align: "right", alpha: as });
    r.line(ctx, 900, 532, 1180, 528, 9401, { c: C.red, w: 1.6, passes: 1, still: true, alpha: as });
    r.text(ctx, t("intro.skip"), 640, 650, { size: 18, c: C.faint, align: "center", alpha: k * (0.6 + 0.4 * Math.sin(this.t * 3)) });
    UI.end();
  },
  onKey() { this.done(); },
  onPointer(type) { if (type === "up") this.done(); }
};

// ---------------------------------------------------------------------------
// Report card («Табель») after the final problem
// ---------------------------------------------------------------------------
UI.report = {
  music: "result",
  enter() {
    this.t = 0; UI.modal = null; UI.focusId = null; R().fx.clear();
    this.ball = { x: 1040, y: 560, vx: 0, vy: -500, r: 30, angle: 0 };
    this.fx = { squash: 0, nx: 0, ny: -1, blink: 0, mood: "happy" };
    FNP.audio("sfx", "win", { strength: 1 });
  },
  update(dt) {
    this.t += dt; R().update(FNP.App.time); R().fx.update(dt);
    const b = this.ball;
    b.vy += 1500 * dt; b.y += b.vy * dt; b.angle += dt * 3;
    if (b.y > 600 - b.r) { b.y = 600 - b.r; b.vy = -620; this.fx.squash = 0.3; R().fx.burst("crumb", b.x, 600, 10, { colors: ["#f2a7b6", "#f4d35e", "#9ad0f5", "#d2342c"], speed: 260, life: 1.2, size: 3.2, g: 600, drag: 1.2 }); }
    this.fx.squash = Math.max(0, this.fx.squash - dt * 1.6);
    if (Math.random() < dt * 4) R().fx.burst("crumb", 300 + Math.random() * 700, 120, 3, { colors: ["#f2a7b6", "#f4d35e", "#9ad0f5", "#d2342c", "#1f9a5b"], speed: 80, life: 2.4, size: 3, g: 160, drag: 0.6 });
  },
  draw(ctx) {
    const r = R(), G = FNP.Game, sum = G.summary();
    UI.begin();
    r.paper(ctx);
    r.text(ctx, t("report.title"), 640, 74, { size: 50, c: C.pen, align: "center" });
    r.text(ctx, t("report.subject") + " · " + t("game.title"), 640, 108, { size: 18, c: C.pencil, align: "center", alpha: 0.7 });
    // table
    const x0 = 110, x1 = 760, y0 = 140, rh = 44;
    ctx.strokeStyle = C.pen; ctx.lineWidth = 1.2; ctx.globalAlpha = 0.7;
    for (let i = 0; i <= G.chapters.length; i++) { ctx.beginPath(); ctx.moveTo(x0, y0 + i * rh); ctx.lineTo(x1, y0 + i * rh); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(x1 - 90, y0); ctx.lineTo(x1 - 90, y0 + G.chapters.length * rh); ctx.stroke();
    ctx.globalAlpha = 1;
    G.chapters.forEach((ch, i) => {
      const y = y0 + i * rh + 31;
      r.text(ctx, (i + 1) + ". " + t(ch.titleKey), x0 + 10, y, { size: 23, c: C.pencil, maxW: x1 - x0 - 120 });
      const cg = G.chapterGrade(i);
      r.text(ctx, cg ? String(cg.grade) : "—", x1 - 45, y + 3, { size: 32, c: C.red, align: "center", weight: "bold", rot: -0.06 });
    });
    const yb = y0 + G.chapters.length * rh + 52;
    r.text(ctx, t("report.quarter") + ":", x0 + 10, yb, { size: 28, c: C.pencil, weight: "bold" });
    if (sum.grade) {
      r.circle(ctx, x1 - 45, yb - 12, 30, 9501, { c: C.red, w: 2.6, still: true });
      r.text(ctx, String(sum.grade), x1 - 45, yb + 4, { size: 44, c: C.red, align: "center", weight: "bold" });
    }
    r.text(ctx, t("report.time") + ": " + U.fmtTime(sum.time), x0 + 10, yb + 50, { size: 21, c: C.pencil });
    r.text(ctx, t("report.pickups") + ": " + sum.pickups + " / " + sum.total, x0 + 10, yb + 84, { size: 21, c: C.pencil });
    wrap(ctx, t("report.congrats"), 28, 380).slice(0, 4).forEach((l, i) => r.text(ctx, l, 830, 220 + i * 38, { size: 28, c: C.red, rot: -0.03 }));
    r.drawHero(ctx, this.ball, this.fx, this.t);
    r.fx.draw(ctx);
    r.text(ctx, t("game.title") + " · NIS GameJam 2026 · " + t("credits.team"), 640, 706, { size: 15, c: C.faint, align: "center", maxW: 1100 });
    UI.btn(ctx, { id: "rep.contents", kind: "small", x: 110, y: 630, w: 220, h: 50, label: t("btn.contents"), size: 22, def: true, action: () => FNP.App.go("contents") });
    UI.btn(ctx, { id: "rep.improve", kind: "small", x: 350, y: 630, w: 260, h: 50, label: t("report.improve"), size: 22, action: () => {
      const e = G.flat.find(f => { const rec = FNP.Store.data.levels[f.level.id]; return !rec || rec.grade < 5; });
      FNP.App.go("contents", { focus: e ? e.level.id : null });
    } });
    UI.end();
  },
  onKey(code) { if (code === "Escape") { FNP.App.go("contents"); return; } UI.navKey(code); },
  onPointer(type, x, y) { UI.pointer(type, x, y); }
};

UI.init = function() {
  FNP.App.register("intro", UI.intro);
  FNP.App.register("report", UI.report);
  FNP.App.register("title", UI.title);
  FNP.App.register("contents", UI.contents);
  FNP.App.register("result", UI.result);
  UI.applyAudio();
};
})();
