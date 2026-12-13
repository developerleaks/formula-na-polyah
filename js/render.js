(function(){ "use strict";
const FNP = window.FNP = window.FNP || {};
const C = FNP.COL;

// ---------------------------------------------------------------------------
// Stable pseudo-random numbers for hand-drawn jitter (no Math.random: strokes never shimmer)
// ---------------------------------------------------------------------------
function rr(seed, i) {
  let h = Math.imul((seed ^ Math.imul(i + 1, 0x9E3779B1)) >>> 0, 0x85EBCA6B);
  h ^= h >>> 13; h = Math.imul(h, 0xC2B2AE35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const TAU = Math.PI * 2;

const R = FNP.Render = {
  boil: 0,          // 0..2, changes ~5 times a second ("boiling" line art)
  boilSeed: 0,
  rr: rr,
  caches: {},
  fontReady: false
};

function boilSeed(o) { return (o && o.still) ? 0 : R.boilSeed; }

R.update = function(time) {
  const b = Math.floor(time * 5) % 3;
  R.boil = b;
  R.boilSeed = Math.imul(b + 1, 0x27d4eb2d) >>> 0;
};

// ---------------------------------------------------------------------------
// Hand-drawn primitives
// ---------------------------------------------------------------------------
// o: {c: colour, w: width, amp: jitter px, passes, alpha, still}
R.line = function(ctx, x1, y1, x2, y2, seed, o) {
  o = o || {};
  const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  const amp = o.amp != null ? o.amp : Math.min(2.2, 0.7 + L * 0.008);
  const passes = o.passes || 2, w = o.w || 2.2, bs = boilSeed(o);
  ctx.strokeStyle = o.c || C.pencil;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const a0 = o.alpha != null ? o.alpha : 1;
  for (let p = 0; p < passes; p++) {
    const s = (seed + p * 7919 + bs) >>> 0;
    const ov1 = (rr(s, 1) - 0.25) * amp * 1.6, ov2 = (rr(s, 2) - 0.25) * amp * 1.6;
    const ax = x1 - ux * ov1 + (rr(s, 3) - 0.5) * amp, ay = y1 - uy * ov1 + (rr(s, 4) - 0.5) * amp;
    const bx = x2 + ux * ov2 + (rr(s, 5) - 0.5) * amp, by = y2 + uy * ov2 + (rr(s, 6) - 0.5) * amp;
    const bend = (rr(s, 7) - 0.5) * amp * 2.2 * Math.min(1, L / 60);
    const t = 0.35 + rr(s, 8) * 0.3;
    const mx = x1 + dx * t + nx * bend, my = y1 + dy * t + ny * bend;
    ctx.globalAlpha = a0 * (p === 0 ? 0.95 : 0.5);
    ctx.lineWidth = p === 0 ? w : w * 0.7;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); ctx.stroke();
  }
  ctx.globalAlpha = 1;
};

// polyline / polygon drawn as one continuous wobbly path per pass
R.poly = function(ctx, pts, closed, seed, o) {
  o = o || {};
  if (!pts || pts.length < 2) return;
  const passes = o.passes || 2, w = o.w || 2.4, bs = boilSeed(o);
  const amp = o.amp != null ? o.amp : 1.6;
  ctx.strokeStyle = o.c || C.pencil;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const a0 = o.alpha != null ? o.alpha : 1;
  const n = pts.length, segs = closed ? n : n - 1;
  for (let p = 0; p < passes; p++) {
    const s = (seed + p * 7919 + bs) >>> 0;
    const jx = i => (rr(s, 100 + (i % n) * 2) - 0.5) * amp * 1.4;
    const jy = i => (rr(s, 101 + (i % n) * 2) - 0.5) * amp * 1.4;
    ctx.globalAlpha = a0 * (p === 0 ? 0.95 : 0.5);
    ctx.lineWidth = p === 0 ? w : w * 0.7;
    ctx.beginPath();
    ctx.moveTo(pts[0][0] + jx(0), pts[0][1] + jy(0));
    for (let i = 0; i < segs; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const k = Math.max(1, Math.ceil(L / 120));
      const nx = -dy / L, ny = dx / L;
      for (let j = 0; j < k; j++) {
        const t1 = (j + 1) / k, tm = (j + 0.5) / k;
        const end = j === k - 1;
        const ex = end ? b[0] + jx(i + 1) : a[0] + dx * t1 + (rr(s, 400 + i * 13 + j) - 0.5) * amp;
        const ey = end ? b[1] + jy(i + 1) : a[1] + dy * t1 + (rr(s, 401 + i * 13 + j) - 0.5) * amp;
        const bend = (rr(s, 500 + i * 17 + j) - 0.5) * amp * 2.4 * Math.min(1, L / (60 * k));
        ctx.quadraticCurveTo(a[0] + dx * tm + nx * bend, a[1] + dy * tm + ny * bend, ex, ey);
      }
    }
    if (closed) ctx.closePath();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
};

R.circlePath = function(ctx, x, y, r, seed, overshoot) {
  const s = seed >>> 0;
  const a1 = rr(s, 1) * 0.06 * r / 20, a2 = rr(s, 2) * 0.05, p1 = rr(s, 3) * TAU, p2 = rr(s, 4) * TAU;
  const start = rr(s, 5) * TAU, sweep = TAU + (overshoot ? 0.25 + rr(s, 6) * 0.3 : 0);
  const steps = Math.max(14, Math.min(48, Math.round(r * 1.2)));
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const th = start + sweep * i / steps;
    const k = 1 + Math.min(0.08, a1) * Math.sin(2 * th + p1) + a2 * Math.sin(3 * th + p2) * 0.5;
    const rx = r * k * (overshoot ? (1 + 0.04 * i / steps) : 1);
    const px = x + Math.cos(th) * rx, py = y + Math.sin(th) * rx;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
};

R.circle = function(ctx, x, y, r, seed, o) {
  o = o || {};
  const bs = boilSeed(o), passes = o.passes || 2;
  if (o.fill) {
    ctx.fillStyle = o.fill; ctx.globalAlpha = o.fillAlpha != null ? o.fillAlpha : 1;
    R.circlePath(ctx, x, y, r, seed + 77, false); ctx.fill(); ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = o.c || C.pencil; ctx.lineCap = "round"; ctx.lineJoin = "round";
  const a0 = o.alpha != null ? o.alpha : 1;
  for (let p = 0; p < passes; p++) {
    ctx.globalAlpha = a0 * (p === 0 ? 0.95 : 0.45);
    ctx.lineWidth = (o.w || 2.2) * (p === 0 ? 1 : 0.7);
    R.circlePath(ctx, x, y, r + (p ? 0.8 : 0), (seed + p * 7919 + bs) >>> 0, true);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
};

R.rect = function(ctx, x, y, w, h, seed, o) {
  R.poly(ctx, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true, seed, o);
};

R.arrow = function(ctx, x1, y1, x2, y2, seed, o) {
  o = o || {};
  const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
  if (L < 2) return;
  const ux = dx / L, uy = dy / L;
  R.line(ctx, x1, y1, x2, y2, seed, o);
  const hl = o.head || Math.min(14, 5 + L * 0.25), sp = 0.48;
  const ca = Math.cos(sp), sa = Math.sin(sp);
  const lx = -(ux * ca - uy * sa) * hl, ly = -(uy * ca + ux * sa) * hl;
  const rx = -(ux * ca + uy * sa) * hl, ry = -(uy * ca - ux * sa) * hl;
  const ho = Object.assign({}, o, { amp: 0.6, passes: 1 });
  R.line(ctx, x2, y2, x2 + lx, y2 + ly, seed + 11, ho);
  R.line(ctx, x2, y2, x2 + rx, y2 + ry, seed + 13, ho);
};

// handwriting text. o: {size, c, align, base, rot, weight, font, alpha, maxW}
R.font = function(size, weight, family) {
  return (weight ? weight + " " : "") + Math.round(size) + "px " + (family || FNP.HAND);
};
R.text = function(ctx, s, x, y, o) {
  o = o || {};
  ctx.save();
  ctx.font = R.font(o.size || 22, o.weight, o.font);
  ctx.fillStyle = o.c || C.pencil;
  ctx.textAlign = o.align || "left";
  ctx.textBaseline = o.base || "alphabetic";
  if (o.alpha != null) ctx.globalAlpha = o.alpha;
  ctx.translate(x, y);
  if (o.rot) ctx.rotate(o.rot);
  if (o.maxW) {
    const w = ctx.measureText(s.replace(/\u20D7/g, "")).width;
    if (w > o.maxW) ctx.scale(o.maxW / w, o.maxW / w);
  }
  if (s.indexOf("\u20D7") < 0) ctx.fillText(s, 0, 0);
  else {
    // combining arrow above (U+20D7) is missing in handwriting fonts: draw it by hand
    const plain = s.replace(/\u20D7/g, "");
    const tw = ctx.measureText(plain).width;
    let x = ctx.textAlign === "center" ? -tw / 2 : ctx.textAlign === "right" ? -tw : 0;
    ctx.textAlign = "left";
    const size = o.size || 22;
    const parts = s.split("\u20D7");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) continue;
      ctx.fillText(p, x, 0);
      const w = ctx.measureText(p).width;
      if (i < parts.length - 1) {
        const cw = ctx.measureText(p[p.length - 1]).width;
        const ax0 = x + w - cw + 1, ax1 = x + w + 1, ay = -size * 0.86;
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = Math.max(1, size / 16); ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(ax0, ay); ctx.lineTo(ax1, ay); ctx.moveTo(ax1 - size * 0.14, ay - size * 0.09); ctx.lineTo(ax1, ay); ctx.lineTo(ax1 - size * 0.14, ay + size * 0.09); ctx.stroke();
      }
      x += w;
    }
  }
  ctx.restore();
};
R.measure = function(ctx, s, size, weight, family) {
  ctx.font = R.font(size, weight, family);
  return ctx.measureText(String(s).replace(/\u20D7/g, "")).width;
};

// diagonal hatch inside the current clip, over a box
R.hatch = function(ctx, x, y, w, h, seed, o) {
  o = o || {};
  const gap = o.gap || 10, ang = o.ang != null ? o.ang : -0.8;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const cx = x + w / 2, cy = y + h / 2, rad = Math.hypot(w, h) / 2 + 4;
  ctx.strokeStyle = o.c || C.pencil; ctx.lineWidth = o.w || 1.2; ctx.lineCap = "round";
  ctx.globalAlpha = o.alpha != null ? o.alpha : 0.3;
  ctx.beginPath();
  let i = 0;
  for (let d = -rad; d <= rad; d += gap, i++) {
    const j = (rr(seed, i) - 0.5) * gap * 0.35, j2 = (rr(seed, i + 999) - 0.5) * 3;
    const px = cx - sa * (d + j), py = cy + ca * (d + j);
    ctx.moveTo(px - ca * rad, py - sa * rad + j2);
    ctx.lineTo(px + ca * rad, py + sa * rad - j2);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
};

// ---------------------------------------------------------------------------
// Paper (cached): off-white, 5 mm grid, red margin line, paper noise
// ---------------------------------------------------------------------------
R.GRID = 24;
R.MARGIN_X = 58;

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
R.makeCanvas = makeCanvas;

R.pixelK = function() {
  const A = FNP.App;
  return Math.max(1, Math.min(1.6, A.scale * A.dpr));
};

R.gen = 0;   // bumped on resize: cached layers built for another pixel density are rebuilt
R.onResize = function() { R.caches = {}; R.levelLayer = null; R.gen++; };

R.paper = function(ctx, opt) {
  const key = "paper" + (opt && opt.noMargin ? "n" : "");
  let c = R.caches[key];
  if (!c) {
    const k = R.pixelK();
    c = R.caches[key] = makeCanvas(FNP.W * k, FNP.H * k);
    const g = c.getContext("2d");
    g.scale(k, k);
    g.fillStyle = C.paper; g.fillRect(0, 0, FNP.W, FNP.H);
    // paper noise
    const rnd = FNP.util.rng(12345);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = rnd() < 0.5 ? "rgba(120,110,90,0.05)" : "rgba(255,255,255,0.35)";
      const s = 0.6 + rnd() * 1.6;
      g.fillRect(rnd() * FNP.W, rnd() * FNP.H, s, s);
    }
    // fibres
    g.strokeStyle = "rgba(140,130,110,0.05)"; g.lineWidth = 0.8;
    for (let i = 0; i < 90; i++) {
      const x = rnd() * FNP.W, y = rnd() * FNP.H, a = rnd() * TAU, l = 6 + rnd() * 18;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 0.5) * l * 0.5, y + Math.sin(a + 0.5) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    // grid
    g.strokeStyle = C.grid; g.lineWidth = 1;
    g.beginPath();
    for (let x = R.GRID; x < FNP.W; x += R.GRID) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, FNP.H); }
    for (let y = R.GRID; y < FNP.H; y += R.GRID) { g.moveTo(0, y + 0.5); g.lineTo(FNP.W, y + 0.5); }
    g.globalAlpha = 0.85; g.stroke(); g.globalAlpha = 1;
    // margin line
    if (!(opt && opt.noMargin)) {
      g.strokeStyle = C.margin; g.lineWidth = 1.6; g.globalAlpha = 0.8;
      g.beginPath(); g.moveTo(R.MARGIN_X, 0); g.lineTo(R.MARGIN_X + 0.6, FNP.H); g.stroke();
      g.globalAlpha = 1;
    }
    // soft vignette
    const vg = g.createRadialGradient(FNP.W / 2, FNP.H / 2, FNP.H * 0.45, FNP.W / 2, FNP.H / 2, FNP.W * 0.75);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(90,70,30,0.10)");
    g.fillStyle = vg; g.fillRect(0, 0, FNP.W, FNP.H);
  }
  ctx.drawImage(c, 0, 0, FNP.W, FNP.H);
};

// ---------------------------------------------------------------------------
// Page turn transition: the old page (snapshot) is lifted from the right edge
// ---------------------------------------------------------------------------
R.pageTurn = function(ctx, snap, p) {
  if (!snap) return;
  const A = FNP.App, W = FNP.W, H = FNP.H, d = A.dpr;
  const X = (W + 260) * (1 - p) - 130;          // fold line (top)
  const slant = 110 * (1 - p) + 20;
  const xt = X, xb = X - slant;
  ctx.save();
  ctx.beginPath(); ctx.moveTo(-2, -2); ctx.lineTo(xt, -2); ctx.lineTo(xb, H + 2); ctx.lineTo(-2, H + 2); ctx.closePath();
  ctx.clip();
  try { ctx.drawImage(snap, A.ox * d, A.oy * d, W * A.scale * d, H * A.scale * d, 0, 0, W, H); } catch (e) {}
  ctx.restore();
  // curled back of the page
  const cw = 90 * Math.sin(Math.PI * Math.min(1, p * 1.1)) + 10;
  ctx.save();
  const g = ctx.createLinearGradient(xb, 0, xb + cw, 0);
  g.addColorStop(0, "#e9e6dc"); g.addColorStop(0.6, "#fbfaf5"); g.addColorStop(1, "#dedad0");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(xt, -2); ctx.lineTo(xt + cw, -2); ctx.lineTo(xb + cw * 0.85, H + 2); ctx.lineTo(xb, H + 2); ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(43,43,51,0.35)"; ctx.lineWidth = 1.2; ctx.stroke();
  // shadow on the new page
  const sg = ctx.createLinearGradient(xb + cw * 0.85, 0, xb + cw * 0.85 + 50, 0);
  sg.addColorStop(0, "rgba(40,30,20,0.25)"); sg.addColorStop(1, "rgba(40,30,20,0)");
  ctx.fillStyle = sg;
  ctx.beginPath(); ctx.moveTo(xt + cw, -2); ctx.lineTo(xt + cw + 50, -2); ctx.lineTo(xb + cw * 0.85 + 50, H + 2); ctx.lineTo(xb + cw * 0.85, H + 2); ctx.closePath();
  ctx.fill();
  ctx.restore();
};

// ---------------------------------------------------------------------------
// Particles: pencil dust, splashes, sparks, eraser crumbs, ink, floating text
// ---------------------------------------------------------------------------
const P = R.fx = {
  list: [], max: 500,
  clear() { this.list.length = 0; },
  add(p) {
    if (this.list.length >= this.max) this.list.shift();
    p.t = 0; this.list.push(p); return p;
  },
  burst(type, x, y, n, o) {
    o = o || {};
    const rnd = Math.random;
    for (let i = 0; i < n; i++) {
      const a = o.dir != null ? o.dir + (rnd() - 0.5) * (o.spread || 1.6) : rnd() * TAU;
      const sp = (o.speed || 120) * (0.35 + rnd() * 0.9);
      this.add({
        type, x: x + (rnd() - 0.5) * (o.jit || 4), y: y + (rnd() - 0.5) * (o.jit || 4),
        vx: Math.cos(a) * sp + (o.vx || 0), vy: Math.sin(a) * sp + (o.vy || 0),
        life: (o.life || 0.7) * (0.6 + rnd() * 0.7), size: (o.size || 2) * (0.6 + rnd() * 0.8),
        rot: rnd() * TAU, vr: (rnd() - 0.5) * 12, c: o.colors ? o.colors[(rnd() * o.colors.length) | 0] : (o.c || C.pencil),
        g: o.g != null ? o.g : 0, drag: o.drag != null ? o.drag : 2, seed: (rnd() * 1e9) | 0
      });
    }
  },
  text(s, x, y, c, size) { this.add({ type: "text", s, x, y, vx: 0, vy: -50, life: 1.0, size: size || 24, c: c || C.red, g: 0, drag: 1.5, rot: 0, vr: 0 }); },
  ring(x, y, c, r) { this.add({ type: "ring", x, y, vx: 0, vy: 0, life: 0.45, size: r || 30, c: c || C.red, g: 0, drag: 0, rot: 0, vr: 0, seed: (Math.random() * 1e9) | 0 }); },
  update(dt) {
    const L = this.list;
    let w = 0;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      p.t += dt;
      if (p.t >= p.life) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy = p.vy * k + p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      L[w++] = p;
    }
    L.length = w;
  },
  draw(ctx) {
    const L = this.list;
    for (let i = 0; i < L.length; i++) {
      const p = L[i], f = 1 - p.t / p.life;
      switch (p.type) {
        case "dust":
          ctx.globalAlpha = 0.55 * f; ctx.fillStyle = p.c;
          ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
          break;
        case "drop":
          ctx.globalAlpha = 0.8 * Math.min(1, f * 2); ctx.fillStyle = p.c;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
          break;
        case "spark": {
          ctx.globalAlpha = f; ctx.strokeStyle = p.c; ctx.lineWidth = 1.6; ctx.lineCap = "round";
          const l = 3 + p.size * 2;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.02 - Math.cos(p.rot) * l * 0.3, p.y - p.vy * 0.02 - Math.sin(p.rot) * l * 0.3); ctx.stroke();
          break;
        }
        case "crumb": {
          ctx.globalAlpha = Math.min(1, f * 3); ctx.fillStyle = p.c;
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          const s = p.size;
          ctx.beginPath(); ctx.moveTo(-s, -s * 0.6); ctx.lineTo(s * 0.8, -s * 0.8); ctx.lineTo(s, s * 0.5); ctx.lineTo(-s * 0.6, s * 0.9); ctx.closePath(); ctx.fill();
          ctx.restore();
          break;
        }
        case "ink": {
          ctx.globalAlpha = Math.min(1, f * 4) * 0.9; ctx.fillStyle = p.c;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1 + (1 - f) * 0.3), 0, TAU); ctx.fill();
          break;
        }
        case "bubble":
          ctx.globalAlpha = 0.7 * f; ctx.strokeStyle = p.c; ctx.lineWidth = 1.1;
          ctx.beginPath(); ctx.arc(p.x + Math.sin(p.t * 9 + p.rot) * 2, p.y, p.size, 0, TAU); ctx.stroke();
          break;
        case "text":
          R.text(ctx, p.s, p.x, p.y, { size: p.size, c: p.c, align: "center", alpha: Math.min(1, f * 2), weight: "bold" });
          break;
        case "ring":
          ctx.globalAlpha = f;
          R.circle(ctx, p.x, p.y, p.size * (0.4 + (1 - f) * 0.9), p.seed, { c: p.c, w: 2, passes: 1, still: true });
          break;
      }
    }
    ctx.globalAlpha = 1;
  }
};

// ---------------------------------------------------------------------------
// Level layer cache (static geometry), 3 boil variants
// ---------------------------------------------------------------------------
function pointInPoly(x, y, pts) {
  let ins = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) ins = !ins;
  }
  return ins;
}
R.pointInPoly = pointInPoly;

function wallStyle(w) {
  if (w.ink) return "ink";
  if (w.bouncy) return "bouncy";
  if (w.ice) return "ice";
  return "wall";
}

R.drawWall = function(ctx, w, seed, level) {
  const pts = w.pts; if (!pts || pts.length < 2) return;
  const st = wallStyle(w);
  const closed = !!w.closed;
  const hero = level && level.hero;
  const solid = closed && pts.length >= 3 && !(hero && pointInPoly(hero.x, hero.y, pts));
  if (solid) {
    // solid block: light fill + pencil hatching
    ctx.save();
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); ctx.closePath();
    let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
    pts.forEach(p => { minx = Math.min(minx, p[0]); miny = Math.min(miny, p[1]); maxx = Math.max(maxx, p[0]); maxy = Math.max(maxy, p[1]); });
    if (st === "ink") { ctx.fillStyle = "rgba(210,52,44,0.16)"; ctx.fill(); }
    else if (st === "ice") { ctx.fillStyle = "rgba(160,215,245,0.45)"; ctx.fill(); }
    else if (st === "bouncy") { ctx.fillStyle = "rgba(31,154,91,0.12)"; ctx.fill(); }
    else { ctx.fillStyle = "rgba(43,43,51,0.06)"; ctx.fill(); }
    ctx.clip();
    R.hatch(ctx, minx, miny, maxx - minx, maxy - miny, seed, {
      c: st === "ink" ? C.red : st === "ice" ? "#5aa9d6" : st === "bouncy" ? "#1f9a5b" : C.pencil,
      alpha: st === "wall" ? 0.28 : 0.4, gap: st === "ice" ? 16 : 9, w: 1.2, ang: st === "ice" ? -0.5 : -0.8
    });
    ctx.restore();
  }
  if (st === "ink") {
    R.poly(ctx, pts, closed, seed, { c: C.red, w: 4.2, amp: 2.4 });
    R.poly(ctx, pts, closed, seed + 5, { c: "#b8231c", w: 2, amp: 3.5, passes: 1, alpha: 0.7 });
    // blots along the line
    const n = closed ? pts.length : pts.length - 1;
    ctx.fillStyle = C.red;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.floor(L / 70));
      for (let j = 0; j < k; j++) {
        const t = (j + 0.3 + rr(seed, i * 31 + j) * 0.4) / k;
        const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, r = 3 + rr(seed, i * 37 + j) * 4;
        ctx.globalAlpha = 0.85;
        R.circlePath(ctx, x, y, r, seed + i * 7 + j, false); ctx.fill();
        // tiny satellite drops
        ctx.beginPath(); ctx.arc(x + (rr(seed, j + 5) - 0.5) * 18, y + (rr(seed, j + 9) - 0.5) * 18, 1.2 + rr(seed, j) * 1.8, 0, TAU); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  } else if (st === "bouncy") {
    // spring: green zigzag next to a solid line
    R.poly(ctx, pts, closed, seed, { c: "#1f9a5b", w: 3.4, amp: 1.2 });
    const n = closed ? pts.length : pts.length - 1;
    ctx.strokeStyle = "#1f9a5b"; ctx.lineWidth = 1.6; ctx.globalAlpha = 0.8;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
      const k = Math.max(2, Math.floor(L / 12));
      ctx.beginPath();
      for (let j = 0; j <= k; j++) {
        const t = j / k, off = (j % 2 ? 5 : -5) + (rr(seed + R.boil, j) - 0.5) * 1.5;
        const x = a[0] + dx * t + nx * off, y = a[1] + dy * t + ny * off;
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (st === "ice") {
    R.poly(ctx, pts, closed, seed, { c: "#3b8fc4", w: 3.2, amp: 1.0 });
    // shine ticks
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const k = Math.floor(L / 60);
      for (let j = 0; j < k; j++) {
        const t = (j + 0.5) / k, x = a[0] + dx * t, y = a[1] + dy * t;
        R.line(ctx, x - 6, y - 9, x + 6, y - 15, seed + i * 50 + j, { c: "#7cc3ea", w: 1.6, amp: 0.5, passes: 1 });
      }
    }
  } else {
    R.poly(ctx, pts, closed, seed, { c: C.pencil, w: 3.2, amp: 1.5 });
  }
};

R.drawFluidBody = function(ctx, f, seed) {
  ctx.save();
  ctx.fillStyle = "rgba(61,143,214,0.13)";
  ctx.fillRect(f.x, f.y, f.w, f.h);
  ctx.beginPath(); ctx.rect(f.x, f.y, f.w, f.h); ctx.clip();
  R.hatch(ctx, f.x, f.y, f.w, f.h, seed, { c: C.water, alpha: 0.32, gap: 11, w: 1.3, ang: -0.35 });
  ctx.restore();
  // sides and bottom in pen
  R.poly(ctx, [[f.x, f.y], [f.x, f.y + f.h], [f.x + f.w, f.y + f.h], [f.x + f.w, f.y]], false, seed + 3, { c: C.water, w: 1.6, amp: 1, alpha: 0.6 });
};

R.drawCharge = function(ctx, c, seed) {
  const pos = c.q > 0;
  const col = pos ? C.red : C.pen;
  const r = (c.r || 14) + 3;
  // faint field hints: radial ticks with arrowheads
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU + rr(seed, i) * 0.2;
    const r1 = r + 12, r2 = r + 30 + Math.abs(c.q) * 6;
    const x1 = c.x + Math.cos(a) * (pos ? r1 : r2), y1 = c.y + Math.sin(a) * (pos ? r1 : r2);
    const x2 = c.x + Math.cos(a) * (pos ? r2 : r1), y2 = c.y + Math.sin(a) * (pos ? r2 : r1);
    R.arrow(ctx, x1, y1, x2, y2, seed + i * 3, { c: col, w: 1.1, alpha: 0.28, amp: 0.8, passes: 1, head: 5 });
  }
  R.circle(ctx, c.x, c.y, r, seed, { c: col, w: 2.6, fill: pos ? "rgba(210,52,44,0.08)" : "rgba(42,79,176,0.08)" });
  const s = r * 0.5;
  R.line(ctx, c.x - s, c.y, c.x + s, c.y, seed + 1, { c: col, w: 3, amp: 0.8 });
  if (pos) R.line(ctx, c.x, c.y - s, c.x, c.y + s, seed + 2, { c: col, w: 3, amp: 0.8 });
  if (Math.abs(c.q) > 1) R.text(ctx, String(Math.abs(c.q)), c.x + r * 0.75, c.y - r * 0.55, { size: 14, c: col, align: "left" });
};

R.drawInkBlob = function(ctx, b, seed) {
  const r = b.r || 20, n = 7;
  ctx.fillStyle = C.red; ctx.globalAlpha = 0.88;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i + rr(seed, i + 20) * 0.4) / n * TAU, k = 0.82 + rr(seed, i) * 0.3;
    pts.push([b.x + Math.cos(a) * r * k, b.y + Math.sin(a) * r * k]);
  }
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const p = pts[i % n], q = pts[(i + 1) % n];
    const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
    if (i === 0) ctx.moveTo(mx, my); else ctx.quadraticCurveTo(p[0], p[1], mx, my);
  }
  ctx.closePath(); ctx.fill();
  // drips and splashes
  for (let i = 0; i < 6; i++) {
    const a = rr(seed, i + 40) * TAU, d = r * (1.15 + rr(seed, i + 50) * 0.45);
    ctx.beginPath(); ctx.arc(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d, 1.4 + rr(seed, i + 60) * r * 0.08, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath(); ctx.ellipse(b.x - r * 0.3, b.y - r * 0.35, r * 0.18, r * 0.1, -0.6, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
};

R.drawExitBox = function(ctx, e, seed, grade, t) {
  const pad = 2;
  R.rect(ctx, e.x + pad, e.y + pad, e.w - pad * 2, e.h - pad * 2, seed, { c: C.pen, w: 2.6, amp: 1.4 });
  R.rect(ctx, e.x + pad + 4, e.y + pad + 4, e.w - pad * 2 - 8, e.h - pad * 2 - 8, seed + 9, { c: C.pen, w: 1.2, amp: 1.2, passes: 1, alpha: 0.5 });
  const size = Math.min(e.w, e.h) * 0.42;
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  if (grade) {
    R.text(ctx, "=", cx - size * 0.45, cy + size * 0.35, { size, c: C.pen, align: "center" });
    R.text(ctx, String(grade), cx + size * 0.4, cy + size * 0.38, { size: size * 1.25, c: C.red, align: "center", weight: "bold" });
  } else {
    const bob = Math.sin((t || 0) * 3) * 2;
    R.text(ctx, "= ?", cx, cy + size * 0.35 + bob, { size, c: C.pen, align: "center" });
  }
};

// level layer: walls (except dynamic ones), fluids, charges — drawn in world coordinates
R.buildLevelLayer = function(level) {
  const ww = (level.size && level.size.w) || FNP.W, wh = (level.size && level.size.h) || FNP.H;
  const k = Math.min(R.pixelK(), 4096 / Math.max(ww, wh));
  const seedBase = FNP.util.hash(level.id || "lvl");
  const layers = [];
  for (let b = 0; b < 3; b++) {
    const c = makeCanvas(ww * k, wh * k), g = c.getContext("2d");
    g.scale(k, k);
    const save = R.boilSeed;
    R.boilSeed = Math.imul(b + 1, 0x27d4eb2d) >>> 0;
    (level.fluids || []).forEach((f, i) => R.drawFluidBody(g, f, seedBase + 300 + i));
    (level.walls || []).forEach((w, i) => R.drawWall(g, w, seedBase + i * 101, level));
    (level.charges || []).forEach((ch, i) => R.drawCharge(g, ch, seedBase + 700 + i * 31));
    (level.inks || []).forEach((b, i) => R.drawInkBlob(g, b, seedBase + 900 + i * 17));
    R.boilSeed = save;
    layers.push(c);
  }
  return { w: ww, h: wh, layers, id: level.id, gen: R.gen };
};

// ---------------------------------------------------------------------------
// Hero: Дельта
// ---------------------------------------------------------------------------
R.drawHero = function(ctx, h, fx, t) {
  const r = h.r || 18;
  ctx.save();
  ctx.translate(h.x, h.y);
  const sp = Math.hypot(h.vx || 0, h.vy || 0);
  // squash along the last impact normal, stretch along velocity
  if (fx.squash > 0.01) {
    const a = Math.atan2(fx.ny, fx.nx);
    ctx.rotate(a); ctx.scale(1 - fx.squash, 1 + fx.squash * 0.6); ctx.rotate(-a);
  } else if (sp > 250) {
    const a = Math.atan2(h.vy, h.vx), s = Math.min(0.14, (sp - 250) / 5000);
    ctx.rotate(a); ctx.scale(1 + s, 1 - s * 0.7); ctx.rotate(-a);
  }
  // body
  ctx.fillStyle = "#fffdf6";
  R.circlePath(ctx, 0, 0, r, 4242, false); ctx.fill();
  // pencil shading on the lower-right side (light from the top-left)
  ctx.save();
  R.circlePath(ctx, 0, 0, r - 1, 4242, false); ctx.clip();
  ctx.strokeStyle = C.pencil; ctx.globalAlpha = 0.16; ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let i = -3; i <= 4; i++) {
    const o = i * 5;
    ctx.moveTo(r * 0.25 + o, r * 1.2); ctx.lineTo(r * 1.2 + o, r * 0.1 - 6);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  // rotating Δ mark (shows rolling)
  ctx.rotate(h.angle || 0);
  const dr = r * 0.62;
  ctx.translate(0, dr);
  ctx.strokeStyle = C.pen; ctx.lineWidth = 1.8; ctx.globalAlpha = 0.85;
  ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(5, 4); ctx.lineTo(-5, 4); ctx.closePath(); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.restore();
  R.circle(ctx, 0, 0, r, 4242, { c: C.pencil, w: 2.6 });

  // face (does not rotate; looks where Дельта is going)
  const lx = sp > 20 ? (h.vx / sp) * 3 : 0, ly = sp > 20 ? (h.vy / sp) * 2.5 : 0;
  const ex = r * 0.3, ey = -r * 0.18;
  ctx.fillStyle = C.pencil; ctx.strokeStyle = C.pencil; ctx.lineCap = "round";
  const mood = fx.mood;
  if (mood === "dead") {
    ctx.lineWidth = 2;
    [-1, 1].forEach(sgn => {
      const x = sgn * ex, y = ey;
      ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3); ctx.stroke();
    });
  } else if (fx.blink > 0 || mood === "happy") {
    ctx.lineWidth = 2;
    [-1, 1].forEach(sgn => {
      ctx.beginPath();
      if (mood === "happy") ctx.arc(sgn * ex + lx, ey + ly + 1.5, 3, Math.PI * 1.1, Math.PI * 1.9);
      else { ctx.moveTo(sgn * ex - 3 + lx, ey + ly); ctx.lineTo(sgn * ex + 3 + lx, ey + ly); }
      ctx.stroke();
    });
  } else {
    const er = mood === "scared" || mood === "fast" ? 2.9 : 2.3;
    ctx.beginPath(); ctx.arc(-ex + lx, ey + ly, er, 0, TAU); ctx.arc(ex + lx, ey + ly, er, 0, TAU); ctx.fill();
    if (mood === "scared") { // raised brows
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-ex - 4, ey - 7); ctx.lineTo(-ex + 3, ey - 9); ctx.moveTo(ex + 4, ey - 7); ctx.lineTo(ex - 3, ey - 9); ctx.stroke();
    }
  }
  // mouth
  ctx.lineWidth = 1.9;
  const my = r * 0.32 + ly * 0.5, mx = lx * 0.6;
  ctx.beginPath();
  if (mood === "fast") { ctx.ellipse(mx, my + 1, 3.6, 4.6, 0, 0, TAU); ctx.stroke(); }
  else if (mood === "scared" || mood === "dead") {
    ctx.moveTo(mx - 6, my + 1);
    for (let i = 1; i <= 6; i++) ctx.lineTo(mx - 6 + i * 2, my + 1 + (i % 2 ? -2 : 1.5));
    ctx.stroke();
  } else if (mood === "happy") { ctx.arc(mx, my - 3, 6, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke(); }
  else if (mood === "float") { ctx.moveTo(mx - 4, my + 1); ctx.lineTo(mx + 4, my + 1); ctx.stroke(); }
  else { ctx.arc(mx, my - 2.5, 5, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke(); }
  // blush
  ctx.fillStyle = "rgba(210,52,44,0.18)";
  ctx.beginPath(); ctx.ellipse(-r * 0.58, r * 0.16, 3.2, 2, 0, 0, TAU); ctx.ellipse(r * 0.58, r * 0.16, 3.2, 2, 0, 0, TAU); ctx.fill();
  ctx.restore();
};

// ---------------------------------------------------------------------------
// Force arrows (length ∝ force with a soft cap)
// ---------------------------------------------------------------------------
R.FORCE_REF = 1400;   // force that gives ~76% of the max length
R.FORCE_MAX = 72;
R.labelBox = null;    // {x0,y0,x1,y1} in world coordinates: labels are kept inside it
R.forceLen = function(F) { return R.FORCE_MAX * Math.tanh(F / R.FORCE_REF); };

R.drawForces = function(ctx, h, forces) {
  if (!forces || !forces.length) return;
  const r = h.r || 18;
  const labels = [];
  for (let i = 0; i < forces.length; i++) {
    const f = forces[i];
    const F = Math.hypot(f.x, f.y);
    if (!(F > 8)) continue;
    const L = R.forceLen(F);
    if (L < 6) continue;
    const ux = f.x / F, uy = f.y / F;
    const col = C[f.id] || C.pencil;
    const x1 = h.x + ux * (r * 0.35), y1 = h.y + uy * (r * 0.35);
    const x2 = h.x + ux * (r + L), y2 = h.y + uy * (r + L);
    R.arrow(ctx, x1, y1, x2, y2, 9000 + i * 17, { c: col, w: 2.6, amp: 0.9, head: 11 });
    labels.push({ id: f.id, x: x2 + ux * 13, y: y2 + uy * 13, col });
  }
  // labels, nudged apart and kept on the page
  const B = R.labelBox;
  if (B) labels.forEach(l => { l.x = Math.max(B.x0, Math.min(B.x1, l.x)); l.y = Math.max(B.y0, Math.min(B.y1, l.y)); });
  for (let i = 0; i < labels.length; i++) for (let j = 0; j < i; j++) {
    const a = labels[i], b = labels[j], d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d < 24) { a.y += (a.y >= b.y ? 1 : -1) * (24 - d); }
  }
  ctx.save();
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    const w = R.subText(ctx, R.forceLabel(l.id), l.x, l.y + 6, { size: 16, c: l.col, align: "center", halo: true, weight: "bold" });
    // vector arrow over the label
    ctx.strokeStyle = l.col; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(l.x - w / 2, l.y - 11); ctx.lineTo(l.x + w / 2, l.y - 11); ctx.lineTo(l.x + w / 2 - 3, l.y - 13.5); ctx.stroke();
  }
  ctx.restore();
};

// force id -> label ("F_A" style, "_" starts a subscript). Wind inside water is a current.
R.labelMap = null;
R.forceLabel = function(id) {
  if (R.labelMap && R.labelMap[id]) id = R.labelMap[id];
  return FNP.t("force." + id);
};

// text with an optional subscript after "_" (e.g. "F_эл"); returns the total width
R.subText = function(ctx, s, x, y, o) {
  o = o || {};
  const size = o.size || 16, i = s.indexOf("_");
  const base = i < 0 ? s : s.slice(0, i), sub = i < 0 ? "" : s.slice(i + 1);
  ctx.save();
  ctx.font = R.font(size, o.weight);
  const bw = ctx.measureText(base).width;
  ctx.font = R.font(size * 0.65, o.weight);
  const sw = sub ? ctx.measureText(sub).width + 1 : 0;
  const W = bw + sw;
  let x0 = o.align === "center" ? x - W / 2 : o.align === "right" ? x - W : x;
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round";
  if (o.alpha != null) ctx.globalAlpha = o.alpha;
  const draw = (t, px, py, sz) => {
    ctx.font = R.font(sz, o.weight);
    if (o.halo) { ctx.strokeStyle = "rgba(251,250,245,0.92)"; ctx.lineWidth = 4; ctx.strokeText(t, px, py); }
    ctx.fillStyle = o.c || C.pencil; ctx.fillText(t, px, py);
  };
  draw(base, x0, y, size);
  if (sub) draw(sub, x0 + bw + 1, y + size * 0.28, size * 0.65);
  ctx.restore();
  return W;
};

// ---------------------------------------------------------------------------
// Small objects
// ---------------------------------------------------------------------------
R.drawPickup = function(ctx, p, i, t) {
  const bob = Math.sin(t * 2.6 + i * 1.7) * 3;
  const x = p.x, y = p.y + bob;
  R.circle(ctx, x, y, 14, 3100 + i * 7, { c: C.red, w: 1.6, alpha: 0.7, passes: 1 });
  R.text(ctx, "5", x + 0.5, y + 8, { size: 23, c: C.red, align: "center", weight: "bold" });
  // little sparkle
  const s = 0.5 + 0.5 * Math.sin(t * 4 + i);
  ctx.strokeStyle = C.red; ctx.globalAlpha = 0.5 * s; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(x + 13, y - 16); ctx.lineTo(x + 13, y - 22); ctx.moveTo(x + 10, y - 19); ctx.lineTo(x + 16, y - 19); ctx.stroke();
  ctx.globalAlpha = 1;
};

R.drawWind = function(ctx, z, seed, t) {
  const col = C.Fwind;
  R.rect(ctx, z.x, z.y, z.w, z.h, seed, { c: col, w: 1.2, amp: 1, alpha: 0.4, passes: 1 });
  const F = Math.hypot(z.fx || 0, z.fy || 0) || 1;
  const ux = (z.fx || 0) / F, uy = (z.fy || 0) / F;
  ctx.save();
  ctx.beginPath(); ctx.rect(z.x, z.y, z.w, z.h); ctx.clip();
  ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.lineCap = "round";
  const n = Math.max(3, Math.round((z.w * z.h) / 9000));
  const speed = 60 + Math.min(240, F * 0.12);
  for (let i = 0; i < n; i++) {
    const off = t * speed + rr(seed, i + 90) * 1000;
    const xx = z.x + (((rr(seed, i) * z.w + ux * off) % (z.w + 40)) + z.w + 40) % (z.w + 40) - 20;
    const yy = z.y + (((rr(seed, i + 50) * z.h + uy * off) % (z.h + 40)) + z.h + 40) % (z.h + 40) - 20;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    const len = 34, nx = -uy, ny = ux;
    for (let k = 0; k <= 8; k++) {
      const q = k / 8, w = Math.sin(q * Math.PI * 2 + t * 6 + i) * 3;
      const X = xx - ux * len * q + nx * w, Y = yy - uy * len * q + ny * w;
      if (k === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
  // direction arrow + label in the corner
  const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
  R.arrow(ctx, cx - ux * 22, cy - uy * 22, cx + ux * 22, cy + uy * 22, seed + 5, { c: col, w: 2.4, alpha: 0.7, head: 9 });
};

R.drawFluidSurface = function(ctx, f, seed, t) {
  ctx.strokeStyle = C.water; ctx.lineWidth = 2.4; ctx.lineCap = "round";
  for (let p = 0; p < 2; p++) {
    ctx.globalAlpha = p ? 0.45 : 0.9;
    ctx.beginPath();
    const n = Math.max(6, Math.round(f.w / 14));
    for (let i = 0; i <= n; i++) {
      const x = f.x + f.w * i / n;
      const y = f.y + Math.sin(x * 0.045 + t * 2.4 + p) * 2.2 + Math.sin(x * 0.11 - t * 3.1) * 1.2 + (f._wave ? f._wave(x) : 0) + p * 1.5;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
};

R.drawButton = function(ctx, b, pressed, seed) {
  const w = b.w || 50, h = b.h || 12;
  const x = b.x - (b.w ? 0 : w / 2), y = b.y - (b.h ? 0 : h);
  const depth = pressed ? h * 0.35 : h;
  const col = pressed ? "#1f9a5b" : C.red;
  // base plate
  R.line(ctx, x - 8, y + h, x + w + 8, y + h, seed, { c: C.pencil, w: 3 });
  // cap
  ctx.fillStyle = pressed ? "rgba(31,154,91,0.25)" : "rgba(210,52,44,0.22)";
  ctx.fillRect(x + 4, y + h - depth, w - 8, depth);
  R.rect(ctx, x + 4, y + h - depth, w - 8, depth, seed + 3, { c: col, w: 2.2, amp: 0.8 });
};

R.drawDoor = function(ctx, d, open01, seed) {
  // a gate: two rails with crossbars and a padlock; it slides into its first end when opening
  const pts = d.pts || (d.x != null ? [[d.x, d.y], [d.x + (d.w || 0), d.y + (d.h || 0)]] : null);
  if (!pts) return;
  const a = pts[0], b = pts[pts.length - 1];
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * 6, ny = dx / L * 6;
  if (open01 >= 0.99) {
    ctx.setLineDash([6, 8]);
    R.line(ctx, a[0], a[1], b[0], b[1], seed, { c: "#c98a3c", w: 1.6, passes: 1, alpha: 0.7 });
    ctx.setLineDash([]);
    return;
  }
  const k = 1 - open01, bx = a[0] + dx * k, by = a[1] + dy * k;
  ctx.fillStyle = "rgba(201,138,60,0.22)";
  ctx.beginPath(); ctx.moveTo(a[0] + nx, a[1] + ny); ctx.lineTo(bx + nx, by + ny); ctx.lineTo(bx - nx, by - ny); ctx.lineTo(a[0] - nx, a[1] - ny); ctx.closePath(); ctx.fill();
  R.line(ctx, a[0] + nx, a[1] + ny, bx + nx, by + ny, seed, { c: "#7a4b1f", w: 2.6, amp: 0.8 });
  R.line(ctx, a[0] - nx, a[1] - ny, bx - nx, by - ny, seed + 1, { c: "#7a4b1f", w: 2.6, amp: 0.8 });
  const n = Math.max(2, Math.floor(L * k / 26));
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = a[0] + (bx - a[0]) * t, y = a[1] + (by - a[1]) * t;
    R.line(ctx, x + nx, y + ny, x - nx, y - ny, seed + 10 + i, { c: "#7a4b1f", w: 2, amp: 0.4, passes: 1 });
  }
  // padlock in the middle
  const mx = (a[0] + bx) / 2, my = (a[1] + by) / 2;
  ctx.fillStyle = C.paper; ctx.fillRect(mx - 8, my - 4, 16, 13);
  ctx.strokeStyle = "#7a4b1f"; ctx.lineWidth = 2; ctx.strokeRect(mx - 8, my - 4, 16, 13);
  ctx.beginPath(); ctx.arc(mx, my - 5, 5.5, Math.PI, 0); ctx.stroke();
  ctx.fillStyle = "#7a4b1f"; ctx.fillRect(mx - 1, my + 1, 2, 5);
};

// dashed wire from a button to the door it opens
R.drawLink = function(ctx, x1, y1, x2, y2, on, t) {
  ctx.save();
  ctx.setLineDash([5, 7]); ctx.lineDashOffset = on ? -t * 30 : 0;
  ctx.strokeStyle = on ? "#1f9a5b" : "#c98a3c"; ctx.lineWidth = 1.6; ctx.globalAlpha = 0.75;
  ctx.beginPath(); ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo((x1 + x2) / 2, Math.min(y1, y2) - 40, x2, y2); ctx.stroke();
  ctx.restore();
};

R.drawCrate = function(ctx, c, seed) {
  const r = c.r || 20;
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.angle || 0);
  const s = r * 0.86;
  ctx.fillStyle = "rgba(201,138,60,0.28)"; ctx.fillRect(-s, -s, s * 2, s * 2);
  R.rect(ctx, -s, -s, s * 2, s * 2, seed, { c: "#7a4b1f", w: 2.6, amp: 1.2 });
  R.line(ctx, -s, -s, s, s, seed + 1, { c: "#7a4b1f", w: 1.8, amp: 0.8, passes: 1 });
  R.line(ctx, -s, s, s, -s, seed + 2, { c: "#7a4b1f", w: 1.8, amp: 0.8, passes: 1 });
  ctx.restore();
};

R.drawMover = function(ctx, m, seed, path) {
  // path hint (dotted) then the platform itself
  if (path && path.length >= 2) {
    ctx.setLineDash([3, 7]);
    ctx.strokeStyle = C.faint; ctx.lineWidth = 1.4; ctx.globalAlpha = 0.8;
    ctx.beginPath(); ctx.moveTo(path[0][0], path[0][1]); for (let i = 1; i < path.length; i++) ctx.lineTo(path[i][0], path[i][1]); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  if (m.pts) {
    // a plank: thick violet stroke, light core and little rivets at the ends
    R.poly(ctx, m.pts, !!m.closed, seed, { c: "#5b4a8a", w: 7, amp: 1 });
    R.poly(ctx, m.pts, !!m.closed, seed + 1, { c: "#c9b8f0", w: 2.4, amp: 0.6, passes: 1 });
    const a = m.pts[0], b = m.pts[m.pts.length - 1];
    ctx.fillStyle = "#5b4a8a";
    ctx.beginPath(); ctx.arc(a[0], a[1], 4.5, 0, TAU); ctx.arc(b[0], b[1], 4.5, 0, TAU); ctx.fill();
    return;
  }
  const w = m.w || 120, h = m.h || 14;
  const x = m.x - w / 2, y = m.y - h / 2;
  ctx.fillStyle = "rgba(91,74,138,0.15)"; ctx.fillRect(x, y, w, h);
  R.rect(ctx, x, y, w, h, seed, { c: "#5b4a8a", w: 2.6, amp: 1.1 });
  // wheel doodles
  R.circle(ctx, x + 12, y + h / 2, 3, seed + 3, { c: "#5b4a8a", w: 1.4, passes: 1 });
  R.circle(ctx, x + w - 12, y + h / 2, 3, seed + 4, { c: "#5b4a8a", w: 1.4, passes: 1 });
};

R.drawTrajectory = function(ctx, pts, color) {
  if (!pts || pts.length < 2) return;
  ctx.fillStyle = color || C.pen;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const x = p.x != null ? p.x : p[0], y = p.y != null ? p.y : p[1];
    ctx.globalAlpha = 0.55 * (1 - i / pts.length) + 0.1;
    ctx.beginPath(); ctx.arc(x, y, 2.1, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
};

// pencil scribble (used for "locked" etc.)
R.scribble = function(ctx, x, y, w, h, seed, o) {
  o = o || {};
  ctx.strokeStyle = o.c || C.pencil; ctx.lineWidth = o.w || 1.4; ctx.globalAlpha = o.alpha != null ? o.alpha : 0.5;
  ctx.beginPath();
  const n = o.n || 8;
  for (let i = 0; i <= n; i++) {
    const px = x + w * i / n + (rr(seed, i) - 0.5) * 4, py = i % 2 ? y : y + h;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py + (rr(seed, i + 40) - 0.5) * 3);
  }
  ctx.stroke(); ctx.globalAlpha = 1;
};

R.init = function() {
  R.update(0);
};
})();
