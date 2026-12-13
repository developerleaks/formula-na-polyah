// Development-only mock of FNP.Physics + FNP.LEVELS (SPEC sections 4 and 5).
// Loaded by index.html only when the real js/physics.js / js/levels.js are absent, or with ?mock=1.
(function(){ "use strict";
const FNP = window.FNP = window.FNP || {};

function createWorld(level) {
  const L = JSON.parse(JSON.stringify(level));
  const vars = { gAngle: 90, gMag: 9.8, e: 0.5, mu: 0.3, rho: 1, q: 0, m: 1 };
  Object.assign(vars, L.fixed || {});
  const ranges = {};
  (L.vars || []).forEach(v => { vars[v.name] = v.value; ranges[v.name] = v; });
  const segs = [];
  (L.walls || []).forEach((w, wi) => {
    const p = w.pts, n = w.closed ? p.length : p.length - 1;
    for (let i = 0; i < n; i++) { const a = p[i], b = p[(i + 1) % p.length]; segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], w }); }
  });
  const st = {
    t: 0, hero: { x: L.hero.x, y: L.hero.y, vx: 0, vy: 0, r: L.hero.r || 18, angle: 0, omega: 0, alive: true, inFluid: 0, onGround: false, contactNormal: null },
    vars, forces: [], bodies: [], pickups: (L.pickups || []).map(p => ({ x: p.x, y: p.y, taken: false })),
    exit: L.exit, won: false, dead: false, deathCause: null, events: []
  };
  return {
    level: L, state: st,
    setVar(name, v) {
      const r = ranges[name]; if (!r) return;
      if (r.wrap) v = ((v - r.min) % (r.max - r.min) + (r.max - r.min)) % (r.max - r.min) + r.min;
      vars[name] = Math.max(r.min, Math.min(r.max, v));
    },
    step(dt) {
      const h = st.hero; if (st.won || st.dead) return;
      st.t += dt;
      const a = vars.gAngle * Math.PI / 180, g = vars.gMag * 100, m = vars.m;
      let fx = Math.cos(a) * g * m, fy = Math.sin(a) * g * m;
      st.forces = [{ id: "mg", x: fx, y: fy }];
      let sub = 0;
      (L.fluids || []).forEach(f => {
        const top = f.y, d = Math.max(0, Math.min(2 * h.r, h.y + h.r - top)) / (2 * h.r);
        if (h.x > f.x && h.x < f.x + f.w && h.y - h.r < f.y + f.h && d > 0) sub = Math.max(sub, d);
      });
      h.inFluid = sub;
      if (sub > 0) {
        const fa = { id: "FA", x: -Math.cos(a) * g * m / vars.rho * sub, y: -Math.sin(a) * g * m / vars.rho * sub };
        st.forces.push(fa); fx += fa.x; fy += fa.y;
        const dr = { id: "Fdrag", x: -h.vx * 2 * sub, y: -h.vy * 2 * sub };
        st.forces.push(dr); fx += dr.x; fy += dr.y;
      }
      (L.charges || []).forEach(c => {
        const dx = h.x - c.x, dy = h.y - c.y, r2 = dx * dx + dy * dy + 900, r = Math.sqrt(r2);
        const F = Math.min(4000, 3e7 * vars.q * c.q / r2);
        if (F) { st.forces.push({ id: "Fel", x: F * dx / r, y: F * dy / r }); fx += F * dx / r; fy += F * dy / r; }
      });
      h.vx += fx / m * dt; h.vy += fy / m * dt;
      h.x += h.vx * dt; h.y += h.vy * dt;
      h.onGround = false; h.contactNormal = null;
      for (const s of segs) {
        const ex = s.bx - s.ax, ey = s.by - s.ay, l2 = ex * ex + ey * ey;
        let t = ((h.x - s.ax) * ex + (h.y - s.ay) * ey) / l2; t = Math.max(0, Math.min(1, t));
        const px = s.ax + ex * t, py = s.ay + ey * t, dx = h.x - px, dy = h.y - py, d = Math.hypot(dx, dy);
        if (d < h.r && d > 1e-6) {
          if (s.w.ink) { st.dead = true; st.deathCause = "ink"; st.events.push({ type: "die", strength: 1, x: h.x, y: h.y }); return; }
          const nx = dx / d, ny = dy / d; h.x += nx * (h.r - d); h.y += ny * (h.r - d);
          const vn = h.vx * nx + h.vy * ny;
          if (vn < 0) {
            const e = s.w.bouncy ? Math.max(vars.e, 0.9) : vars.e, mu = s.w.ice ? 0.02 : vars.mu;
            const tx = -ny, ty = nx, vt = h.vx * tx + h.vy * ty;
            const jn = -(1 + (Math.abs(vn) < 40 ? 0 : e)) * vn;
            const jt = Math.max(-mu * jn, Math.min(mu * jn, -vt));
            h.vx += jn * nx + jt * tx; h.vy += jn * ny + jt * ty;
            if (Math.abs(vn) > 120) st.events.push({ type: "bounce", strength: Math.min(1, Math.abs(vn) / 1200), x: px, y: py });
            st.forces.push({ id: "N", x: nx * jn / dt * 0.02 * m, y: ny * jn / dt * 0.02 * m });
            if (Math.abs(jt) > 0.01) st.forces.push({ id: "Ftr", x: tx * jt / dt * 0.02 * m, y: ty * jt / dt * 0.02 * m });
          }
          h.onGround = true; h.contactNormal = { x: nx, y: ny };
          h.omega = (h.vx * -ny + h.vy * nx) / h.r * -1;
        }
      }
      h.angle += h.omega * dt;
      st.pickups.forEach(p => { if (!p.taken && Math.hypot(p.x - h.x, p.y - h.y) < h.r + 14) { p.taken = true; st.events.push({ type: "pickup", strength: 1, x: p.x, y: p.y }); } });
      const E = L.exit;
      if (h.x > E.x && h.x < E.x + E.w && h.y > E.y && h.y < E.y + E.h) { st.won = true; st.events.push({ type: "win", strength: 1, x: h.x, y: h.y }); }
      if (h.x < -200 || h.x > 1480 || h.y < -200 || h.y > 920) { st.dead = true; st.deathCause = "out"; st.events.push({ type: "die", strength: 1, x: h.x, y: h.y }); }
    }
  };
}

const box = [[40, 120], [1240, 120], [1240, 690], [40, 690]];
FNP.Physics = { createWorld, mock: true };
FNP.LEVELS = { chapters: [
  { id: "gravity", titleKey: "ch.gravity", formula: "F = m·g⃗", levels: [
    { id: "g1", nameKey: "lv.g1.name", hintKey: "lv.g1.hint", formula: "F = m · g⃗",
      vars: [{ name: "gAngle", min: 0, max: 360, step: 15, value: 90, wrap: true }], fixed: { e: 0.2, mu: 0.5 },
      hero: { x: 200, y: 600, r: 18 }, exit: { x: 1100, y: 150, w: 100, h: 90 },
      pickups: [{ x: 640, y: 640 }, { x: 1190, y: 420 }, { x: 640, y: 170 }],
      walls: [{ pts: box, closed: true }, { pts: [[400, 690], [400, 520]] }, { pts: [[800, 120], [800, 300]] }, { pts: [[520, 400], [760, 400]], ink: true }],
      par: { time: 20 } },
    { id: "g2", nameKey: "lv.g2.name", hintKey: "lv.g2.hint", formula: "a = g",
      vars: [{ name: "gAngle", min: 0, max: 360, step: 15, value: 90, wrap: true }, { name: "gMag", min: 0, max: 20, value: 9.8 }], fixed: { e: 0.3, mu: 0.4 },
      hero: { x: 150, y: 600, r: 18 }, exit: { x: 1120, y: 580, w: 100, h: 100 }, pickups: [{ x: 640, y: 300 }],
      walls: [{ pts: box, closed: true }, { pts: [[600, 690], [640, 640], [680, 690]], ink: true }, { pts: [[300, 400], [500, 400]], bouncy: true }],
      fluids: [{ x: 820, y: 560, w: 200, h: 130, density: 1 }], charges: [{ x: 900, y: 300, q: 2 }, { x: 420, y: 250, q: -1 }],
      par: { time: 25 } }
  ] },
  { id: "elastic", titleKey: "ch.elastic", formula: "v′ = k·v", levels: [
    { id: "e1", nameKey: "lv.e1.name", hintKey: "lv.e1.hint", formula: "v′ = k · v",
      vars: [{ name: "e", min: 0, max: 0.95, value: 0.5 }, { name: "mu", min: 0, max: 1, value: 0.3 }, { name: "q", min: -3, max: 3, step: 1, value: 0 }], fixed: {},
      hero: { x: 150, y: 200, r: 18 }, exit: { x: 1100, y: 580, w: 100, h: 100 }, pickups: [],
      walls: [{ pts: box, closed: true }, { pts: [[500, 690], [500, 450]] }], par: { time: 20 } }
  ] }
] };
})();
