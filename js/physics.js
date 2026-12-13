// «Формула на полях» — physics engine (SPEC section 4).
// No DOM, no canvas, no Math.random: runs in the browser (classic <script>) and in Node (require).
(function () {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const FNP = root.FNP = root.FNP || {};

  // ======================================================================================
  // 1. Constants
  // ======================================================================================
  const C = {
    STEP: 1 / 120,          // fixed physics step, s
    PX_PER_M: 100,          // 1 m = 100 px
    G_SCALE: 1,             // 9.8 m/s² -> 980 px/s²: the hero falls the 600 px play area in ~1.1 s
    MAX_SPEED: 3000,        // hard speed cap, px/s (numerical safety)
    SUBSTEP_FRAC: 0.35,     // max travel per substep as a fraction of the radius (no tunnelling)
    MAX_SUBSTEPS: 16,
    REST_V: 45,             // approach speeds below this do not bounce (kills resting jitter)
    BOUNCE_EVENT_V: 90,     // approach speed that emits a "bounce" event
    ROLL_RES: 0.12,         // rolling resistance = ROLL_RES · μ · N
    ICE_MU: 0.02,
    BOUNCY_E: 0.9,
    COULOMB_K: 2.4e7,       // F = K·q·Q·d/(d²+s²)^1.5 ; at d=200, q=Q=1 -> ≈600 px·mass/s²
    COULOMB_SOFT: 30,       // softening length s, px
    COULOMB_FMAX: 5000,     // cap per charge (≈5 g for m = 1)
    FLUID_K1: 2.0,          // linear water drag, 1/s (times submerged fraction)
    FLUID_K2: 0.002,        // quadratic water drag, 1/px
    FLUID_KS: 5,            // extra damping while crossing the surface (waves), 1/s, peak at half-submerged
    WIN_SPEED: 900,         // max speed to be caught by the exit box, px/s
    OUT_MARGIN: 200,        // leaving the level by this much kills
    PICKUP_R: 14,
    CHARGE_R: 14,           // fixed charges are solid little circles of this radius
    DOOR_TIME: 0.35,        // s for a door to open/close
    MAX_EVENTS: 64
  };

  // Variable table (SPEC section 4). def = default value.
  const VARS = {
    gAngle: { min: 0, max: 360, step: 15, def: 90, wrap: true },
    gMag:   { min: 0, max: 20, step: 0.5, def: 9.8 },
    e:      { min: 0, max: 0.95, step: 0.05, def: 0.5 },
    mu:     { min: 0, max: 1, step: 0.05, def: 0.3 },
    rho:    { min: 0.2, max: 3, step: 0.1, def: 1 },
    q:      { min: -3, max: 3, step: 1, def: 0 },
    m:      { min: 0.5, max: 4, step: 0.5, def: 1 }
  };

  // ======================================================================================
  // 2. Small helpers
  // ======================================================================================
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function copy(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }

  // Area fraction of a circle (radius r) lying below a horizontal line at depth `d` above the
  // centre... more precisely: s = height of the circle cap below the line, 0..2r.
  // Cap area = r²·acos((r−s)/r) − (r−s)·√(2rs − s²).
  function capFraction(s, r) {
    if (s <= 0) return 0;
    if (s >= 2 * r) return 1;
    const k = r - s;
    return (r * r * Math.acos(k / r) - k * Math.sqrt(2 * r * s - s * s)) / (Math.PI * r * r);
  }

  // Fraction of the circle inside a rectangle fluid: exact vertically (difference of two caps),
  // approximated horizontally by the overlap of the circle's width.
  function fluidFraction(x, y, r, f) {
    const vert = capFraction(y + r - f.y, r) - capFraction(y + r - (f.y + f.h), r);
    if (vert <= 0) return 0;
    const hor = clamp((Math.min(x + r, f.x + f.w) - Math.max(x - r, f.x)) / (2 * r), 0, 1);
    return vert * hor;
  }

  // Position of a mover's origin at time t along its path (piecewise linear, pingpong or loop).
  function moverPos(mv, t) {
    const P = mv.path;
    if (!P || P.length < 2) return P && P.length ? [P[0][0], P[0][1]] : [0, 0];
    const lens = []; let total = 0;
    const n = mv.mode === "loop" ? P.length : P.length - 1;
    for (let i = 0; i < n; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]); lens.push(l); total += l;
    }
    if (total <= 0) return [P[0][0], P[0][1]];
    let s = (mv.speed || 100) * t + (mv.phase || 0) * total;
    if (mv.mode === "loop") s = ((s % total) + total) % total;
    else { s = ((s % (2 * total)) + 2 * total) % (2 * total); if (s > total) s = 2 * total - s; }
    for (let i = 0; i < n; i++) {
      if (s <= lens[i] || i === n - 1) {
        const a = P[i], b = P[(i + 1) % P.length], u = lens[i] > 0 ? clamp(s / lens[i], 0, 1) : 0;
        return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      }
      s -= lens[i];
    }
    return [P[0][0], P[0][1]];
  }

  // Polyline -> list of segments with material flags and a bounding box.
  function compileSegs(list, out, extra) {
    (list || []).forEach(function (w, wi) {
      const p = w.pts || [];
      const n = w.closed ? p.length : p.length - 1;
      for (let i = 0; i < n; i++) {
        const a = p[i], b = p[(i + 1) % p.length];
        const s = {
          ax: a[0], ay: a[1], bx: b[0], by: b[1],
          e: w.e != null ? w.e : (w.bouncy ? C.BOUNCY_E : null),
          mu: w.mu != null ? w.mu : (w.ice ? C.ICE_MU : null),
          ink: !!w.ink, owner: wi
        };
        if (extra) extra(s, w, wi);
        bbox(s);
        out.push(s);
      }
    });
    return out;
  }
  function bbox(s) {
    s.minx = Math.min(s.ax, s.bx); s.maxx = Math.max(s.ax, s.bx);
    s.miny = Math.min(s.ay, s.by); s.maxy = Math.max(s.ay, s.by);
  }

  // ======================================================================================
  // 3. World creation
  // ======================================================================================
  function World(level, shared, state) {
    if (shared) { this.level = shared.level; this._s = shared; this.state = state; return; }
    const L = this.level = copy(level) || {};
    L.size = L.size || { w: 1280, h: 720 };
    // Immutable compiled data, shared between clones.
    const S = this._s = { level: L };
    S.walls = compileSegs(L.walls, []);
    S.buoyant = (L.fluids || []).length > 0 || (L.vars || []).some(function (v) { return v.name === "rho"; });
    S.doorSegs = (L.doors || []).map(function (d) { return compileSegs([d], []); });
    S.moverSegs = (L.movers || []).map(function (m) { return compileSegs([m], [], function (s) { s.mover = true; }); });
    S.btnTargets = (L.buttons || []).map(function (b) {
      const ids = b.doors || (b.door != null ? [b.door] : []);
      return ids.map(function (id) { return (L.doors || []).findIndex(function (d) { return d.id === id; }); })
        .filter(function (i) { return i >= 0; });
    });

    // Variables: table defaults <- level.fixed <- level.vars values.
    const vars = {};
    for (const k in VARS) vars[k] = VARS[k].def;
    Object.assign(vars, L.fixed || {});
    (L.vars || []).forEach(function (v) { if (v.value != null) vars[v.name] = v.value; });

    const H = L.hero || { x: 640, y: 360 };
    this.state = {
      t: 0,
      hero: {
        x: H.x, y: H.y, vx: H.vx || 0, vy: H.vy || 0, r: H.r || 18, angle: 0, omega: 0,
        alive: true, inFluid: 0, onGround: false, contactNormal: null
      },
      vars: vars,
      forces: [],
      heroMass: 1,                                   // effective mass used for state.forces (see _heroMass)
      bodies: (L.crates || []).map(function (c) {
        return {
          x: c.x, y: c.y, vx: c.vx || 0, vy: c.vy || 0, r: c.r || 18, angle: 0, omega: 0,
          mass: c.mass || 1, shared: !!c.shared, e: c.e != null ? c.e : 0.2, mu: c.mu != null ? c.mu : 0.6,
          rho: c.rho != null ? c.rho : 1.5, q: c.q || 0, inFluid: 0
        };
      }),
      movers: (L.movers || []).map(function (m) {
        const p = moverPos(m, 0);
        return { x: p[0], y: p[1], vx: 0, vy: 0, pts: (m.pts || []).map(function (q) { return [q[0] + p[0], q[1] + p[1]]; }) };
      }),
      doors: (L.doors || []).map(function (d) { return { id: d.id, pts: copy(d.pts), open: 0, solid: true }; }),
      buttons: (L.buttons || []).map(function (b) {
        return { id: b.id, x: b.x, y: b.y, w: b.w || 50, h: b.h || 10, pressed: false, latch: b.latch !== false };
      }),
      pickups: (L.pickups || []).map(function (p) { return { x: p.x, y: p.y, taken: false }; }),
      exit: copy(L.exit) || { x: -1e9, y: -1e9, w: 0, h: 0 },
      won: false, dead: false, deathCause: null,
      events: [],
      _: { steps: 0, rollT: 0, wasInFluid: false }   // internal bookkeeping (copied on clone)
    };
    this.state.heroMass = this._heroMass();
    this._contact = null;
  }

  // ======================================================================================
  // 4. Player input
  // ======================================================================================
  World.prototype.setVar = function (name, value) {
    const def = VARS[name];
    if (!def || typeof value !== "number" || !isFinite(value)) return;
    const lv = (this.level.vars || []).find(function (v) { return v.name === name; }) || {};
    const min = lv.min != null ? lv.min : def.min, max = lv.max != null ? lv.max : def.max;
    const wrap = lv.wrap != null ? lv.wrap : def.wrap;
    let v = value;
    if (wrap) { const span = max - min; v = ((v - min) % span + span) % span + min; }
    else v = clamp(v, min, max);
    const st = this.state, old = st.vars[name];
    st.vars[name] = v;
    if (name === "q" && v !== old && v !== 0 && (this.level.charges || []).length) {
      this._event("zap", Math.abs(v) / 3, st.hero.x, st.hero.y);
    }
  };
  World.prototype.getVar = function (name) { return this.state.vars[name]; };

  World.prototype._event = function (type, strength, x, y, extra) {
    const ev = this.state.events;
    const e = { type: type, strength: clamp(strength, 0, 1), x: x, y: y };
    if (extra) Object.assign(e, extra);
    ev.push(e);
    if (ev.length > C.MAX_EVENTS) ev.splice(0, ev.length - C.MAX_EVENTS);
  };

  // ======================================================================================
  // 5. Kinematic objects: movers and doors (updated once per step)
  // ======================================================================================
  World.prototype._kinematics = function (dt) {
    const st = this.state, L = this.level;
    (L.movers || []).forEach(function (m, i) {
      const p = moverPos(m, st.t), q = moverPos(m, st.t - dt), ms = st.movers[i];
      ms.x = p[0]; ms.y = p[1]; ms.vx = (p[0] - q[0]) / dt; ms.vy = (p[1] - q[1]) / dt;
      const src = m.pts || [];
      for (let k = 0; k < src.length; k++) { ms.pts[k][0] = src[k][0] + p[0]; ms.pts[k][1] = src[k][1] + p[1]; }
    });
    // Buttons: pressed while any body (hero or crate) overlaps the plate; latched ones stay down.
    const bodies = [st.hero].concat(st.bodies);
    const S = this._s, self = this;
    st.buttons.forEach(function (b, i) {
      let touch = false;
      for (const o of bodies) {
        const cx = clamp(o.x, b.x, b.x + b.w), cy = clamp(o.y, b.y, b.y + b.h);
        if ((o.x - cx) * (o.x - cx) + (o.y - cy) * (o.y - cy) < o.r * o.r) { touch = true; break; }
      }
      const now = touch || (b.latch && b.pressed);
      if (now && !b.pressed) self._event("switch", 1, b.x + b.w / 2, b.y);
      b.pressed = now;
    });
    st.doors.forEach(function (d, di) {
      let want = 0;
      st.buttons.forEach(function (b, bi) { if (b.pressed && S.btnTargets[bi].indexOf(di) >= 0) want = 1; });
      // A closing door waits while something is inside it.
      if (want === 0 && d.open > 0 && self._bodyNearSegs(S.doorSegs[di], bodies)) want = d.open;
      const sp = dt / C.DOOR_TIME;
      d.open = want > d.open ? Math.min(want, d.open + sp) : Math.max(want, d.open - sp);
      d.solid = d.open < 0.5;
    });
  };
  World.prototype._bodyNearSegs = function (segs, bodies) {
    for (const s of segs) for (const o of bodies) {
      if (segDist2(o.x, o.y, s.ax, s.ay, s.bx, s.by) < o.r * o.r) return true;
    }
    return false;
  };
  function segDist2(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
    const cx = ax + t * dx - px, cy = ay + t * dy - py;
    return cx * cx + cy * cy;
  }

  // ======================================================================================
  // 6. Forces (computed once per step, held constant over its substeps)
  // ======================================================================================
  // Material and inertial parameters of a body: the hero uses the variables, shared crates too.
  World.prototype._params = function (b, isHero) {
    const v = this.state.vars;
    if (isHero || b.shared) return { m: isHero ? v.m : (b.mass || 1) * v.m, e: v.e, mu: v.mu, rho: v.rho, q: v.q };
    return { m: b.mass, e: b.e, mu: b.mu, rho: b.rho, q: b.q };
  };

  // Mass used for the reported forces (not for the motion): in levels with water or a ρ control
  // the hero is a body of volume V = 1, so M = ρ·m; elsewhere M = m.
  World.prototype._heroMass = function () {
    const v = this.state.vars;
    return this._s.buoyant ? v.rho * v.m : v.m;
  };

  World.prototype._accel = function (b, p, g, isHero) {
    const L = this.level;
    let ax = g.x, ay = g.y;                      // free fall: independent of m (the lesson)
    // Buoyancy: F_A = ρ_fluid·g·V_sub, gravity m·g = ρ·g·V  =>  a_A = −g⃗·(ρ_fluid/ρ)·fraction.
    let frac = 0, fd = 0;
    const fl = L.fluids || [];
    for (let i = 0; i < fl.length; i++) {
      const f = fluidFraction(b.x, b.y, b.r, fl[i]);
      if (f > 0) { frac += f; fd += f * (fl[i].density != null ? fl[i].density : 1); }
    }
    frac = Math.min(1, frac);
    const kA = fd / p.rho;
    const FAx = -g.x * kA, FAy = -g.y * kA;
    ax += FAx; ay += FAy;
    // Coulomb from fixed charges, Plummer-softened and capped per charge.
    let Fex = 0, Fey = 0;
    if (p.q) {
      const ch = L.charges || [];
      for (let i = 0; i < ch.length; i++) {
        const dx = b.x - ch[i].x, dy = b.y - ch[i].y, d2 = dx * dx + dy * dy + C.COULOMB_SOFT * C.COULOMB_SOFT;
        const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
        let F = C.COULOMB_K * p.q * ch[i].q * d / (d2 * Math.sqrt(d2));   // > 0 => repulsive (like signs)
        F = clamp(F, -C.COULOMB_FMAX, C.COULOMB_FMAX);
        Fex += F * dx / d; Fey += F * dy / d;
      }
    }
    ax += Fex / p.m; ay += Fey / p.m;
    // Wind zones: constant force while the centre is inside, so a = F/m.
    let Fwx = 0, Fwy = 0;
    const wi = L.winds || [];
    for (let i = 0; i < wi.length; i++) {
      const w = wi[i];
      if (b.x >= w.x && b.x <= w.x + w.w && b.y >= w.y && b.y <= w.y + w.h) { Fwx += w.fx || 0; Fwy += w.fy || 0; }
    }
    ax += Fwx / p.m; ay += Fwy / p.m;
    b._ax = ax; b._ay = ay; b._frac = frac;
    if (isHero) {
      // Reported forces use the effective mass M (state.heroMass): every force = M · its acceleration,
      // so ΣF / M equals the hero's acceleration. With water, M = ρ·m (V = 1): m·g ∝ ρ, F_A independent of ρ.
      const M = this.state.heroMass, k = M / p.m, F = this.state.forces;
      F.push({ id: "mg", x: M * g.x, y: M * g.y });
      if (frac > 0 && (FAx || FAy)) F.push({ id: "FA", x: M * FAx, y: M * FAy });
      if (Fex || Fey) F.push({ id: "Fel", x: k * Fex, y: k * Fey });
      if (Fwx || Fwy) F.push({ id: "Fwind", x: k * Fwx, y: k * Fwy });
    }
    return frac;
  };

  // ======================================================================================
  // 7. Collisions
  // ======================================================================================
  // Circle vs segment (a point segment = a circle of radius `extra`). The segment may move with
  // velocity (svx, svy). Impulses are per unit mass. The ball is a uniform disc: I = ½ m r².
  World.prototype._collideSeg = function (b, p, isHero, ax, ay, bx, by, svx, svy, seg, extra) {
    const R = b.r + extra;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? clamp(((b.x - ax) * dx + (b.y - ay) * dy) / l2, 0, 1) : 0;
    const cx = ax + t * dx, cy = ay + t * dy;
    let nx = b.x - cx, ny = b.y - cy;
    const d2 = nx * nx + ny * ny;
    if (d2 >= R * R) return false;
    let d = Math.sqrt(d2);
    if (d < 1e-9) {                      // centre exactly on the segment: push against velocity
      if (l2 > 0) { nx = -dy; ny = dx; } else { nx = 0; ny = -1; }
      const l = Math.hypot(nx, ny); nx /= l; ny /= l;
      if (nx * (b.vx - svx) + ny * (b.vy - svy) > 0) { nx = -nx; ny = -ny; }
      d = 0;
    } else { nx /= d; ny /= d; }
    const pen = R - d;
    const e = seg && seg.e != null ? seg.e : p.e;
    const mu = seg && seg.mu != null ? seg.mu : p.mu;
    const rvx = b.vx - svx, rvy = b.vy - svy;
    const vn = rvx * nx + rvy * ny;
    const impact = vn < -C.REST_V;
    // Position: on an impact put the ball where an exact time-of-impact bounce would have left it
    // (penetration reflected and scaled by e) — keeps bounce heights ≈ e²·h; otherwise just push out.
    const push = impact ? pen * (1 + e) : pen;
    b.x += nx * push; b.y += ny * push;
    const acc = isHero ? this._contact : null;
    if (acc) {
      acc.n++; acc.nx += nx; acc.ny += ny;
      if (seg && seg.ink) acc.ink = true;
      if (seg && seg.charge) acc.charge = true;
    }
    if (vn >= 0) return true;
    // Normal impulse.
    const jn = (impact ? -(1 + e) : -1) * vn;
    b.vx += jn * nx; b.vy += jn * ny;
    // Friction impulse at the contact point, limited by μ·jn (Coulomb). Contact-point tangential
    // speed = v·t − ω·r ; an impulse jt changes it by 3·jt for a disc (jt + r²·jt·m/I).
    const tx = -ny, ty = nx;
    let jt = 0;
    if (mu > 0 && seg && seg.mover) {
      // Moving platforms grip the translation directly (a real disc would get only 1/3 of the
      // platform speed and roll off backwards — bad for play); the ball then rolls with it.
      const vt = (b.vx - svx) * tx + (b.vy - svy) * ty;
      jt = clamp(-vt, -mu * jn * 3, mu * jn * 3);
      b.vx += jt * tx; b.vy += jt * ty;
      b.omega = (vt + jt) / b.r;
    } else if (mu > 0) {
      const vt = (b.vx - svx) * tx + (b.vy - svy) * ty - b.omega * b.r;
      jt = clamp(-vt / 3, -mu * jn, mu * jn);
      b.vx += jt * tx; b.vy += jt * ty;
      b.omega -= 2 * jt / b.r;
      // Rolling resistance (only while rolling): slows the rolling speed by ROLL_RES·μ·jn.
      const vt2 = (b.vx - svx) * tx + (b.vy - svy) * ty;
      if (Math.abs(vt2 - b.omega * b.r) < 1e-6) {
        const dec = C.ROLL_RES * mu * jn;
        const s2 = Math.abs(vt2) <= dec ? 0 : vt2 - Math.sign(vt2) * dec;
        b.vx += (s2 - vt2) * tx; b.vy += (s2 - vt2) * ty;
        b.omega = s2 / b.r;
        jt += s2 - vt2;
      }
    }
    if (acc) {
      acc.Nx += jn * nx; acc.Ny += jn * ny; acc.Fx += jt * tx; acc.Fy += jt * ty;
      if (-vn > acc.impact) { acc.impact = -vn; acc.ix = b.x - nx * b.r; acc.iy = b.y - ny * b.r; }
    } else if (-vn > C.BOUNCE_EVENT_V * 2) {
      this._event("bounce", -vn / 2000, b.x - nx * b.r, b.y - ny * b.r, { src: "crate" });
    }
    return true;
  };

  World.prototype._collideStatic = function (b, p, isHero) {
    const S = this._s, st = this.state, r = b.r;
    const x0 = b.x - r, x1 = b.x + r, y0 = b.y - r, y1 = b.y + r;
    const W = S.walls;
    for (let i = 0; i < W.length; i++) {
      const s = W[i];
      if (x1 < s.minx || x0 > s.maxx || y1 < s.miny || y0 > s.maxy) continue;
      this._collideSeg(b, p, isHero, s.ax, s.ay, s.bx, s.by, 0, 0, s, 0);
    }
    for (let di = 0; di < st.doors.length; di++) {
      if (!st.doors[di].solid) continue;
      const D = S.doorSegs[di];
      for (let i = 0; i < D.length; i++) { const s = D[i]; this._collideSeg(b, p, isHero, s.ax, s.ay, s.bx, s.by, 0, 0, s, 0); }
    }
    for (let mi = 0; mi < st.movers.length; mi++) {
      const M = S.moverSegs[mi], ms = st.movers[mi];
      for (let i = 0; i < M.length; i++) {
        const s = M[i];
        this._collideSeg(b, p, isHero, s.ax + ms.x, s.ay + ms.y, s.bx + ms.x, s.by + ms.y, ms.vx, ms.vy, s, 0);
      }
    }
    const ch = this.level.charges || [];
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      this._collideSeg(b, p, isHero, c.x, c.y, c.x, c.y, 0, 0, CHARGE_MAT, c.r || C.CHARGE_R);
    }
  };
  const CHARGE_MAT = { e: null, mu: null, ink: false, charge: true };

  // Circle vs circle between two dynamic bodies (hero/crates). Real masses here.
  World.prototype._collidePair = function (a, pa, b, pb, aIsHero) {
    let nx = b.x - a.x, ny = b.y - a.y;
    const R = a.r + b.r, d2 = nx * nx + ny * ny;
    if (d2 >= R * R) return;
    let d = Math.sqrt(d2);
    if (d < 1e-9) { nx = 0; ny = 1; d = 0; } else { nx /= d; ny /= d; }
    const ia = 1 / pa.m, ib = 1 / pb.m, pen = R - d;
    a.x -= nx * pen * ia / (ia + ib); a.y -= ny * pen * ia / (ia + ib);
    b.x += nx * pen * ib / (ia + ib); b.y += ny * pen * ib / (ia + ib);
    const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (vn >= 0) return;
    const e = -vn > C.REST_V ? Math.min(pa.e, pb.e) : 0;
    const j = -(1 + e) * vn / (ia + ib);
    a.vx -= j * ia * nx; a.vy -= j * ia * ny; b.vx += j * ib * nx; b.vy += j * ib * ny;
    const tx = -ny, ty = nx, vt = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty;
    const mu = Math.sqrt(pa.mu * pb.mu);
    const jt = clamp(-vt / (ia + ib) / 1.5, -mu * j, mu * j);
    a.vx -= jt * ia * tx; a.vy -= jt * ia * ty; b.vx += jt * ib * tx; b.vy += jt * ib * ty;
    if (aIsHero && this._contact) {
      const acc = this._contact;     // reaction on the hero, stored per unit hero mass
      acc.n++; acc.nx -= nx; acc.ny -= ny;
      acc.Nx -= j * ia * nx; acc.Ny -= j * ia * ny; acc.Fx -= jt * ia * tx; acc.Fy -= jt * ia * ty;
      if (-vn > acc.impact) { acc.impact = -vn; acc.ix = a.x + nx * a.r; acc.iy = a.y + ny * a.r; }
    }
  };

  // ======================================================================================
  // 8. The step
  // ======================================================================================
  World.prototype.step = function (dt) {
    const st = this.state;
    if (st.won || st.dead) return;
    dt = dt || C.STEP;
    st.t += dt;
    st._.steps++;
    this._kinematics(dt);

    const v = st.vars, hero = st.hero;
    const ga = v.gAngle * Math.PI / 180, gm = v.gMag * C.PX_PER_M * C.G_SCALE;
    const g = { x: Math.cos(ga) * gm, y: Math.sin(ga) * gm };   // 90° = down (screen y grows down)
    if (Math.abs(g.x) < 1e-9) g.x = 0;
    if (Math.abs(g.y) < 1e-9) g.y = 0;

    // Forces -> constant accelerations for this step.
    st.forces = [];
    st.heroMass = this._heroMass();
    const bodies = [hero], params = [this._params(hero, true)];
    for (let i = 0; i < st.bodies.length; i++) { bodies.push(st.bodies[i]); params.push(this._params(st.bodies[i], false)); }
    let maxTravel = 0, minR = 1e9;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      b.inFluid = this._accel(b, params[i], g, i === 0);
      const sp = Math.hypot(b.vx, b.vy) + Math.hypot(b._ax, b._ay) * dt;
      maxTravel = Math.max(maxTravel, sp * dt / b.r);
      minR = Math.min(minR, b.r);
    }
    for (const ms of st.movers) maxTravel = Math.max(maxTravel, Math.hypot(ms.vx, ms.vy) * dt / minR);
    const n = clamp(Math.ceil(maxTravel / C.SUBSTEP_FRAC), 1, C.MAX_SUBSTEPS);
    const h = dt / n;

    const acc = this._contact = { n: 0, nx: 0, ny: 0, Nx: 0, Ny: 0, Fx: 0, Fy: 0, ink: false, charge: false, impact: 0, ix: 0, iy: 0 };
    let dragX = 0, dragY = 0;

    for (let k = 0; k < n; k++) {
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        b.vx += b._ax * h; b.vy += b._ay * h;
        if (b._frac > 0) {
          // Water drag, implicit so it can never reverse the velocity: v /= 1 + h·frac·(k1 + k2|v|),
          // plus surface damping 4·frac·(1−frac)·ks so a floating hero settles after a few bobs.
          const s = Math.hypot(b.vx, b.vy), fr = b._frac;
          const f = 1 / (1 + h * (fr * (C.FLUID_K1 + C.FLUID_K2 * s) + 4 * fr * (1 - fr) * C.FLUID_KS));
          if (i === 0) { dragX += b.vx * (f - 1); dragY += b.vy * (f - 1); }
          b.vx *= f; b.vy *= f; b.omega *= f;
        }
        const s2 = b.vx * b.vx + b.vy * b.vy;
        if (s2 > C.MAX_SPEED * C.MAX_SPEED) { const f = C.MAX_SPEED / Math.sqrt(s2); b.vx *= f; b.vy *= f; }
        // x += v·h − ½·a·h² with the already-updated v: exact for constant acceleration.
        b.x += (b.vx - 0.5 * b._ax * h) * h; b.y += (b.vy - 0.5 * b._ay * h) * h; b.angle += b.omega * h;
      }
      for (let i = 0; i < bodies.length; i++) this._collideStatic(bodies[i], params[i], i === 0);
      for (let i = 0; i < bodies.length; i++)
        for (let j = i + 1; j < bodies.length; j++) this._collidePair(bodies[i], params[i], bodies[j], params[j], i === 0);
    }
    hero.angle = hero.angle % (2 * Math.PI);

    // Contact forces on the hero, averaged over the step (impulse / dt).
    const m = st.heroMass;
    if (acc.Nx || acc.Ny) st.forces.push({ id: "N", x: m * acc.Nx / dt, y: m * acc.Ny / dt });
    if (acc.Fx || acc.Fy) st.forces.push({ id: "Ftr", x: m * acc.Fx / dt, y: m * acc.Fy / dt });
    if (dragX || dragY) st.forces.push({ id: "Fdrag", x: m * dragX / dt, y: m * dragY / dt });
    if (acc.n > 0) {
      const l = Math.hypot(acc.nx, acc.ny) || 1;
      hero.contactNormal = { x: acc.nx / l, y: acc.ny / l };
      const gl = Math.hypot(g.x, g.y);
      hero.onGround = gl > 0 ? -(hero.contactNormal.x * g.x + hero.contactNormal.y * g.y) / gl > 0.4 : true;
    } else { hero.contactNormal = null; hero.onGround = false; }

    this._post(acc, dt);
  };

  // Events, pickups, hazards, exit, bounds.
  World.prototype._post = function (acc, dt) {
    const st = this.state, hero = st.hero, L = this.level, I = st._;
    const speed = Math.hypot(hero.vx, hero.vy);
    if (acc.impact > C.BOUNCE_EVENT_V) this._event("bounce", acc.impact / 1500, acc.ix, acc.iy);
    if (acc.charge && acc.impact > 50) this._event("zap", acc.impact / 1000, hero.x, hero.y);
    // Rolling sound ticks.
    if (hero.onGround && speed > 40) {
      I.rollT += dt;
      if (I.rollT >= 0.15) { I.rollT = 0; this._event("roll", speed / 700, hero.x, hero.y + hero.r); }
    } else I.rollT = 0;
    // Splash when entering/leaving water.
    const inF = hero.inFluid > 0.02;
    if (inF !== I.wasInFluid && speed > 60) this._event("splash", speed / 900, hero.x, hero.y);
    I.wasInFluid = inF;
    // Pickups.
    for (const p of st.pickups) {
      if (p.taken) continue;
      const R = hero.r + C.PICKUP_R;
      if ((p.x - hero.x) * (p.x - hero.x) + (p.y - hero.y) * (p.y - hero.y) < R * R) {
        p.taken = true; this._event("pickup", 1, p.x, p.y);
      }
    }
    // Hazards.
    let cause = acc.ink ? "ink" : null;
    for (const b of (L.inks || [])) {
      const R = hero.r + (b.r || 20);
      if ((b.x - hero.x) * (b.x - hero.x) + (b.y - hero.y) * (b.y - hero.y) < R * R) cause = "ink";
    }
    const W = L.size.w, H = L.size.h, M = C.OUT_MARGIN;
    if (!cause && (hero.x < -M || hero.x > W + M || hero.y < -M || hero.y > H + M)) cause = "out";
    if (!isFinite(hero.x) || !isFinite(hero.y)) cause = "out";
    if (cause) {
      st.dead = true; st.deathCause = cause; hero.alive = false;
      this._event("die", 1, hero.x, hero.y, { cause: cause });
      return;
    }
    // Exit.
    const E = st.exit;
    const winSpeed = E.maxSpeed != null ? E.maxSpeed : C.WIN_SPEED;   // a level may demand a gentler arrival
    if (hero.x >= E.x && hero.x <= E.x + E.w && hero.y >= E.y && hero.y <= E.y + E.h && speed < winSpeed) {
      st.won = true; this._event("win", 1, hero.x, hero.y);
    }
  };

  // ======================================================================================
  // 9. Cloning, hashing, prediction
  // ======================================================================================
  World.prototype.clone = function () {
    return new World(null, this._s, copy(this.state));
  };

  // FNV-1a over the JSON of the state (events excluded): equal hashes <=> identical states.
  World.prototype.hash = function () {
    const ev = this.state.events; this.state.events = [];
    const s = JSON.stringify(this.state);
    this.state.events = ev;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16);
  };

  // Future hero positions under the current variables, every `stepStride` steps. Never mutates
  // `world` (works on a clone).
  function predict(world, seconds, stepStride) {
    const w = world.clone();
    w.state.events = [];
    const stride = Math.max(1, stepStride | 0 || 4);
    const steps = Math.round((seconds || 2) / C.STEP);
    const out = [];
    for (let i = 1; i <= steps; i++) {
      w.step(C.STEP);
      const hh = w.state.hero;
      if (i % stride === 0 || w.state.won || w.state.dead) out.push({ x: hh.x, y: hh.y });
      if (w.state.won || w.state.dead) break;
      if (w.state.events.length > 32) w.state.events.length = 0;
    }
    return out;
  }

  FNP.Physics = {
    C: C,
    VARS: VARS,
    STEP: C.STEP,
    createWorld: function (level) { return new World(level); },
    predict: predict,
    fluidFraction: fluidFraction,
    moverPos: moverPos,
    World: World
  };
  if (typeof module !== "undefined" && module.exports) module.exports = FNP.Physics;
})();
