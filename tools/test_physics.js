// Headless tests for js/physics.js (and a smoke test of js/levels.js).
// Run: node tools/test_physics.js      (exit code 1 on any failure)
"use strict";
const path = require("path");
require(path.join(__dirname, "..", "js", "physics.js"));
require(path.join(__dirname, "..", "js", "levels.js"));
const FNP = globalThis.FNP;
const P = FNP.Physics;
const STEP = P.STEP;
const G = 980;

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("  ok   " + name + (detail ? "  (" + detail + ")" : "")); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  (" + detail + ")" : "")); }
}
function run(w, seconds, onStep) {
  const n = Math.round(seconds / STEP);
  for (let i = 0; i < n; i++) { if (onStep) onStep(i, w); w.step(STEP); if (w.state.events.length > 40) w.state.events.length = 0; }
}
const BIG = { w: 100000, h: 100000 };
function lv(o) { return Object.assign({ hero: { x: 640, y: 300, r: 18 }, exit: { x: -9999, y: -9999, w: 1, h: 1 }, size: BIG, walls: [] }, o); }
const fix = (n) => (+n).toFixed(3);

// ---------------------------------------------------------------- determinism
console.log("Determinism");
{
  const level = lv({
    size: { w: 1280, h: 720 },
    hero: { x: 200, y: 200, r: 18 },
    fixed: { e: 0.6, mu: 0.4 },
    vars: [{ name: "gAngle", min: 0, max: 360, step: 15, value: 90, wrap: true }, { name: "q", min: -3, max: 3, step: 1, value: 0 }],
    walls: [{ pts: [[60, 110], [1270, 110], [1270, 710], [60, 710]], closed: true }, { pts: [[300, 500], [700, 600]] }],
    fluids: [{ x: 800, y: 500, w: 470, h: 210, density: 1 }],
    charges: [{ x: 640, y: 300, q: 2 }],
    winds: [{ x: 60, y: 110, w: 200, h: 600, fx: 300, fy: 0 }],
    movers: [{ pts: [[0, 0], [120, 0]], path: [[400, 650], [700, 650]], speed: 120 }],
    crates: [{ x: 500, y: 200, r: 16, shared: true }, { x: 900, y: 200, r: 20 }],
    buttons: [{ id: "b1", x: 1000, y: 700, w: 60, h: 10, door: "d1" }],
    doors: [{ id: "d1", pts: [[1100, 110], [1100, 400]] }],
    pickups: [{ x: 600, y: 650 }]
  });
  const script = (i, w) => {
    if (i % 90 === 0) w.setVar("gAngle", (i * 7) % 360);
    if (i % 150 === 0) w.setVar("q", ((i / 150) % 7) - 3);
  };
  const a = P.createWorld(level), b = P.createWorld(level);
  run(a, 12, script); run(b, 12, script);
  check("same inputs -> identical state hash", a.hash() === b.hash(), a.hash() + " vs " + b.hash());
  // A clone continued with the same inputs stays identical too.
  const c = P.createWorld(level); let d = null;
  const n = Math.round(12 / STEP);
  for (let i = 0; i < n; i++) {
    if (i === 600) d = c.clone();
    script(i, c); c.step(STEP); if (c.state.events.length > 40) c.state.events.length = 0;
    if (d) { script(i, d); d.step(STEP); if (d.state.events.length > 40) d.state.events.length = 0; }
  }
  check("clone continues identically", c.hash() === d.hash() && c.hash() === a.hash());
}

// ---------------------------------------------------------------- free fall
console.log("Free fall");
{
  const w = P.createWorld(lv({ hero: { x: 0, y: 0, r: 18 } }));
  run(w, 1);
  const exp = 0.5 * G * 1 * 1, got = w.state.hero.y;
  check("distance after 1 s within 1 % of g·t²/2", Math.abs(got - exp) / exp < 0.01, "got " + fix(got) + " expected " + exp);
  const w2 = P.createWorld(lv({ hero: { x: 0, y: 0, r: 18 } }));
  let tCross = 0; run(w2, 2, (i, ww) => { if (!tCross && ww.state.hero.y >= 600) tCross = i * STEP; });
  console.log("       time to fall 600 px at default g: " + fix(tCross) + " s");
}

// ---------------------------------------------------------------- bounce
console.log("Bounce");
for (const e of [0.3, 0.6, 0.9]) {
  const floorY = 2000, Hdrop = 400, r = 18;
  const w = P.createWorld(lv({ hero: { x: 0, y: floorY - r - Hdrop, r }, fixed: { e, mu: 0 }, walls: [{ pts: [[-3000, floorY], [3000, floorY]] }] }));
  let bounced = false, minY = 1e9, prevVy = 0;
  run(w, 3, (i, ww) => {
    const hh = ww.state.hero;
    if (!bounced && prevVy > 0 && hh.vy < 0) bounced = true;
    if (bounced && hh.vy >= 0 && minY === 1e9) minY = hh.y;
    prevVy = hh.vy;
  });
  const ratio = (floorY - r - minY) / Hdrop;
  check("e=" + e + ": bounce height ratio ≈ e²", Math.abs(ratio - e * e) / (e * e) < 0.05, "ratio " + fix(ratio) + " vs " + fix(e * e));
}

// ---------------------------------------------------------------- tunnelling
console.log("Tunnelling");
{
  let allOk = true, det = [];
  for (const wallAng of [0, 20, 45, 70, 89]) {
    for (const hitAng of [0, 30, 60, 80]) {
      // Thin wall through the origin, direction wallAng; hero starts on its +normal side,
      // 150 px away, fired at 2500 px/s towards it (hitAng from the normal).
      const wa = wallAng * Math.PI / 180, dx = Math.cos(wa), dy = Math.sin(wa), nx = -dy, ny = dx;
      const ha = hitAng * Math.PI / 180;
      const vx = -nx * Math.cos(ha) + dx * Math.sin(ha), vy = -ny * Math.cos(ha) + dy * Math.sin(ha);
      const x0 = nx * 150 - vx * 0, y0 = ny * 150;
      const w = P.createWorld(lv({
        hero: { x: x0 - vx * 0, y: y0, r: 18, vx: vx * 2500, vy: vy * 2500 }, fixed: { gMag: 0, e: 0.5, mu: 0.3 },
        walls: [{ pts: [[-dx * 5000, -dy * 5000], [dx * 5000, dy * 5000]] }]
      }));
      let ok = true;
      run(w, 1, (i, ww) => { const h = ww.state.hero; if (h.x * nx + h.y * ny < 0) ok = false; });
      const h = w.state.hero; if (h.x * nx + h.y * ny < 0) ok = false;
      if (!ok) { allOk = false; det.push(wallAng + "/" + hitAng); }
    }
  }
  // Short wall hit near its end at 2500 px/s, and a box bounced around in for 3 s.
  const box = P.createWorld(lv({
    hero: { x: 400, y: 400, r: 16, vx: 2500 * 0.8, vy: 2500 * 0.6 }, fixed: { gMag: 0, e: 0.95, mu: 0 },
    walls: [{ pts: [[100, 100], [700, 100], [700, 700], [100, 700]], closed: true }]
  }));
  let inBox = true;
  run(box, 3, (i, ww) => { const h = ww.state.hero; if (h.x < 100 || h.x > 700 || h.y < 100 || h.y > 700) inBox = false; });
  check("no tunnelling at 2500 px/s through a thin wall (5 wall angles × 4 hit angles)", allOk, det.join(" "));
  check("hero stays inside a closed box after 3 s of fast bouncing", inBox, "speed " + fix(Math.hypot(box.state.hero.vx, box.state.hero.vy)));
}

// ---------------------------------------------------------------- rest
console.log("Resting contact");
for (const m of [1, 2.5]) {
  const w = P.createWorld(lv({ hero: { x: 0, y: 700 - 18, r: 18 }, fixed: { m }, walls: [{ pts: [[-1000, 700], [1000, 700]] }] }));
  run(w, 2);
  const h = w.state.hero, sp = Math.hypot(h.vx, h.vy);
  const N = w.state.forces.find(f => f.id === "N");
  const Ny = N ? -N.y : 0;
  check("m=" + m + ": at rest after 2 s, |v| < 1 px/s", sp < 1 && Math.abs(h.y - 682) < 0.5, "|v|=" + fix(sp) + " y=" + fix(h.y));
  check("m=" + m + ": normal force = weight within 2 %", Math.abs(Ny - m * G) / (m * G) < 0.02, "N=" + fix(Ny) + " mg=" + m * G);
  check("m=" + m + ": onGround and contact normal up", h.onGround && h.contactNormal && h.contactNormal.y < -0.99);
}

// ---------------------------------------------------------------- slope
console.log("Slope 30°");
function slopeRun(mu, seconds) {
  const a = 30 * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), nx = dy, ny = -dx; // normal up-right
  const s0 = 300, r = 18;
  const w = P.createWorld(lv({ hero: { x: dx * s0 + nx * r, y: dy * s0 + ny * r, r }, fixed: { mu, e: 0 }, walls: [{ pts: [[0, 0], [dx * 5000, dy * 5000]] }] }));
  run(w, seconds);
  const h = w.state.hero;
  const s = (h.x - dx * s0 - nx * r) * dx + (h.y - dy * s0 - ny * r) * dy;
  return { a: 2 * s / (seconds * seconds), w };
}
{
  const r0 = slopeRun(0, 1);
  check("mu=0: acceleration ≈ g·sin30 within 3 %", Math.abs(r0.a - G * 0.5) / (G * 0.5) < 0.03, "a=" + fix(r0.a) + " expected " + G * 0.5);
  const r1 = slopeRun(1, 1);
  check("mu=1: rolls slower (or holds)", r1.a < r0.a * 0.8, "a=" + fix(r1.a) + " (rolling disc without resistance: " + fix(G * 0.5 * 2 / 3) + ")");
  check("mu=1: it rolls (omega != 0)", Math.abs(r1.w.state.hero.omega) > 1);
  // Gentle slope 5°, mu=1: holds still.
  const a = 5 * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), nx = dy, ny = -dx;
  const w = P.createWorld(lv({ hero: { x: dx * 300 + nx * 18, y: dy * 300 + ny * 18, r: 18 }, fixed: { mu: 1, e: 0 }, walls: [{ pts: [[0, 0], [dx * 5000, dy * 5000]] }] }));
  run(w, 2);
  const sp = Math.hypot(w.state.hero.vx, w.state.hero.vy);
  check("mu=1 on a 5° slope: holds (rolling resistance)", sp < 1, "|v|=" + fix(sp));
  const wi = P.createWorld(lv({ hero: { x: dx * 300 + nx * 18, y: dy * 300 + ny * 18, r: 18 }, fixed: { mu: 1, e: 0 }, walls: [{ pts: [[0, 0], [dx * 5000, dy * 5000]], ice: true }] }));
  run(wi, 2);
  check("ice wall on the same 5° slope: slides even with mu=1", Math.hypot(wi.state.hero.vx, wi.state.hero.vy) > 100);
  const wb = P.createWorld(lv({ hero: { x: 0, y: 700 - 18 - 300, r: 18 }, fixed: { e: 0, mu: 0 }, walls: [{ pts: [[-1000, 700], [1000, 700]], bouncy: true }] }));
  let maxUp = 0; run(wb, 1.5, (i, ww) => { maxUp = Math.min(maxUp, ww.state.hero.vy); });
  check("bouncy wall bounces even with e=0", maxUp < -500, "max upward speed " + fix(-maxUp));
}

// ---------------------------------------------------------------- buoyancy
console.log("Buoyancy");
{
  const water = [{ x: -5000, y: 1000, w: 10000, h: 4000, density: 1 }];
  const w = P.createWorld(lv({ hero: { x: 0, y: 900, r: 18 }, fixed: { rho: 0.5 }, fluids: water }));
  run(w, 10);
  const h = w.state.hero;
  check("rho=0.5 floats about half submerged", Math.abs(h.inFluid - 0.5) < 0.05 && Math.abs(h.vy) < 5, "inFluid=" + fix(h.inFluid) + " vy=" + fix(h.vy));
  const w1 = P.createWorld(lv({ hero: { x: 0, y: 2000, r: 18 }, fixed: { rho: 1 }, fluids: water }));
  let maxVy = 0; run(w1, 5, (i, ww) => { maxVy = Math.max(maxVy, Math.abs(ww.state.hero.vy)); });
  check("rho=1 hovers (|vy| small, no drift)", maxVy < 1 && Math.abs(w1.state.hero.y - 2000) < 1, "max|vy|=" + fix(maxVy) + " dy=" + fix(w1.state.hero.y - 2000));
  const w2 = P.createWorld(lv({ hero: { x: 0, y: 1500, r: 18 }, fixed: { rho: 2 }, fluids: water }));
  run(w2, 2);
  check("rho=2 sinks (and water drag limits the speed)", w2.state.hero.y > 1700 && w2.state.hero.vy > 50 && w2.state.hero.vy < 600, "dy=" + fix(w2.state.hero.y - 1500) + " vy=" + fix(w2.state.hero.vy));
  const w3 = P.createWorld(lv({ hero: { x: 0, y: 1500, r: 18 }, fixed: { rho: 0.3 }, fluids: water }));
  run(w3, 2);
  check("rho=0.3 rises from the depth", w3.state.hero.y < 1100, "y=" + fix(w3.state.hero.y));
  // Reported forces: F_A = ρж·g·V does not depend on the hero's ρ; m·g = ρ·g·V does (V = 1).
  const sub = (rho) => { const ww = P.createWorld(lv({ hero: { x: 0, y: 2000, r: 18 }, fixed: { rho }, fluids: water })); ww.step(STEP); return ww; };
  const fa = [0.5, 1, 2].map(rho => sub(rho).state.forces.find(f => f.id === "FA").y);
  const mg = [0.5, 1, 2].map(rho => sub(rho).state.forces.find(f => f.id === "mg").y);
  check("fully submerged: FA identical for ρ = 0.5, 1, 2 (= ρж·g)", fa.every(v => Math.abs(v + G) < 1e-6), fa.map(fix).join(" / "));
  check("fully submerged: m·g proportional to ρ, heroMass = ρ", Math.abs(mg[0] - 0.5 * G) < 1e-6 && Math.abs(mg[2] - 2 * G) < 1e-6 && sub(2).state.heroMass === 2, mg.map(fix).join(" / "));
  check("forces list has mg, FA and Fdrag in water", ["mg", "FA"].every(id => w2.state.forces.some(f => f.id === id)) && w2.state.forces.some(f => f.id === "Fdrag"));
}

// ---------------------------------------------------------------- Coulomb
console.log("Coulomb");
{
  const base = (q, d, Q) => {
    const w = P.createWorld(lv({ hero: { x: 640 + d, y: 360, r: 18 }, fixed: { gMag: 0, q }, charges: [{ x: 640, y: 360, q: Q }] }));
    w.step(STEP); return w.state.hero.vx / STEP;
  };
  check("like charges repel", base(1, 200, 1) > 0 && base(-1, 200, -1) > 0);
  check("opposite charges attract", base(-1, 200, 1) < 0 && base(1, 200, -1) < 0);
  const a1 = base(1, 250, 1), a2 = base(2, 250, 1);
  check("force ∝ q", Math.abs(a2 / a1 - 2) < 0.02, "ratio " + fix(a2 / a1));
  check("force falls with distance", base(1, 200, 1) > base(1, 300, 1) && base(1, 300, 1) > base(1, 500, 1));
  check("q=0 feels nothing", base(0, 200, 3) === 0);
  const fe = P.createWorld(lv({ hero: { x: 840, y: 360, r: 18 }, fixed: { gMag: 0, q: 1 }, charges: [{ x: 640, y: 360, q: 1 }] }));
  fe.step(STEP);
  check("Fel force reported", fe.state.forces.some(f => f.id === "Fel" && f.x > 0));
  // Orbit for 60 s, including close passes; nothing explodes.
  const d = 200, Q = 3, q = -1, CX = 5000, CY = 5000;
  const w = P.createWorld(lv({ hero: { x: CX + d, y: CY, r: 18 }, fixed: { gMag: 0, q }, charges: [{ x: CX, y: CY, q: Q }] }));
  w.step(STEP); const acc = Math.abs(w.state.hero.vx / STEP);
  const w2 = P.createWorld(lv({ hero: { x: CX + d, y: CY, r: 18, vy: Math.sqrt(acc * d) * 0.8 }, fixed: { gMag: 0, q, e: 0.9 }, charges: [{ x: CX, y: CY, q: Q }] }));
  let maxS = 0, finite = true, minD = 1e9, maxD = 0;
  run(w2, 60, (i, ww) => {
    const h = ww.state.hero; const s = Math.hypot(h.vx, h.vy); maxS = Math.max(maxS, s);
    if (!isFinite(h.x + h.y + h.vx + h.vy)) finite = false;
    const dd = Math.hypot(h.x - CX, h.y - CY); minD = Math.min(minD, dd); maxD = Math.max(maxD, dd);
    if (i === 3600) ww.setVar("q", -3);
  });
  check("60 s of orbiting: finite, bounded speed, still bound", finite && maxS <= 3000 && maxD < 2000 && !w2.state.dead,
    "max speed " + fix(maxS) + ", distance " + fix(minD) + ".." + fix(maxD));
}

// ---------------------------------------------------------------- force bookkeeping
console.log("Sum of reported forces");
{
  // ΣF / heroMass must equal the measured acceleration Δv/Δt in every situation.
  const cases = {
    "water, ρ=0.5, bobbing": lv({ hero: { x: 0, y: 950, r: 18 }, fixed: { rho: 0.5 }, fluids: [{ x: -5000, y: 1000, w: 10000, h: 4000, density: 1 }] }),
    "water, ρ=2, sinking with q and wind": lv({ hero: { x: 0, y: 1200, r: 18 }, fixed: { rho: 2, q: -2 }, charges: [{ x: 300, y: 1300, q: 3 }], winds: [{ x: -500, y: 1000, w: 1000, h: 1000, fx: 400, fy: 0 }], fluids: [{ x: -5000, y: 1000, w: 10000, h: 4000, density: 1 }] }),
    "resting on a floor, m=2": lv({ hero: { x: 0, y: 682, r: 18 }, fixed: { m: 2 }, walls: [{ pts: [[-1000, 700], [1000, 700]] }] }),
    "rolling down a 30° slope, μ=1": lv({ hero: { x: 0, y: -18 / Math.cos(Math.PI / 6), r: 18 }, fixed: { mu: 1, e: 0 }, walls: [{ pts: [[-100, -100 * Math.tan(Math.PI / 6)], [5000, 5000 * Math.tan(Math.PI / 6)]] }] }),
    "charge + wind, m=2.5": lv({ hero: { x: 200, y: 300, r: 18 }, fixed: { m: 2.5, q: 2, gMag: 4 }, charges: [{ x: 400, y: 300, q: -2 }], winds: [{ x: 0, y: 0, w: 1000, h: 1000, fx: 300, fy: -200 }] })
  };
  for (const name in cases) {
    const w = P.createWorld(cases[name]);
    let worst = 0;
    run(w, 1.5, (i, ww) => {
      const h = ww.state.hero, vx = h.vx, vy = h.vy;
      ww.step(STEP);
      if (ww.state.dead || ww.state.won) return;
      const M = ww.state.heroMass;
      let fx = 0, fy = 0; for (const f of ww.state.forces) { fx += f.x; fy += f.y; }
      const ax = (h.vx - vx) / STEP, ay = (h.vy - vy) / STEP;
      worst = Math.max(worst, Math.hypot(fx / M - ax, fy / M - ay) / Math.max(1, Math.hypot(ax, ay)));
    });
    check("ΣF / heroMass = measured acceleration: " + name, worst < 1e-6, "worst relative error " + worst.toExponential(2));
  }
}

// ---------------------------------------------------------------- mass
console.log("Mass");
{
  const fall = (m) => { const w = P.createWorld(lv({ hero: { x: 0, y: 0, r: 18 }, fixed: { m } })); run(w, 1); return w.state.hero.y; };
  check("free fall independent of m", fall(0.5) === fall(1) && fall(1) === fall(4));
  const wind = (m) => {
    const w = P.createWorld(lv({ hero: { x: 0, y: 0, r: 18 }, fixed: { m, gMag: 0 }, winds: [{ x: -1000, y: -1000, w: 5000, h: 2000, fx: 600, fy: 0 }] }));
    run(w, 1); return { x: w.state.hero.x, w };
  };
  const x1 = wind(1).x, x2 = wind(2).x, x4 = wind(4).x;
  check("wind displacement inversely ∝ m", Math.abs(x1 / x2 - 2) < 0.02 && Math.abs(x1 / x4 - 4) < 0.02, fix(x1) + " / " + fix(x2) + " / " + fix(x4));
  check("Fwind reported", wind(1).w.state.forces.some(f => f.id === "Fwind"));
  const el = (m) => { const w = P.createWorld(lv({ hero: { x: 840, y: 360, r: 18 }, fixed: { gMag: 0, q: 1, m }, charges: [{ x: 640, y: 360, q: 1 }] })); w.step(STEP); return w.state.hero.vx; };
  check("electric acceleration inversely ∝ m", Math.abs(el(1) / el(2) - 2) < 1e-6);
}

// ---------------------------------------------------------------- ink / exit / buttons / movers / crates / predict
console.log("Game objects");
{
  const w = P.createWorld(lv({ hero: { x: 0, y: 500, r: 18 }, walls: [{ pts: [[-100, 700], [100, 700]], ink: true }] }));
  run(w, 1);
  check("ink wall kills", w.state.dead && w.state.deathCause === "ink" && !w.state.hero.alive && w.state.events.some(e => e.type === "die"));
  const wb = P.createWorld(lv({ hero: { x: 0, y: 500, r: 18 }, inks: [{ x: 0, y: 650, r: 20 }] }));
  run(wb, 1);
  check("ink blob kills", wb.state.dead && wb.state.deathCause === "ink");
  const wo = P.createWorld(lv({ size: { w: 1280, h: 720 }, hero: { x: 640, y: 500, r: 18 } }));
  run(wo, 2);
  check("falling off the page kills (out)", wo.state.dead && wo.state.deathCause === "out");
  const we = P.createWorld(lv({ hero: { x: 0, y: 500, r: 18 }, exit: { x: -50, y: 600, w: 100, h: 100 }, walls: [{ pts: [[-100, 700], [100, 700]] }] }));
  run(we, 1);
  check("exit wins", we.state.won && we.state.events.some(e => e.type === "win"));
  const wf = P.createWorld(lv({ hero: { x: 0, y: -3000, r: 18 }, exit: { x: -50, y: 0, w: 100, h: 60 } }));
  run(wf, 3);
  check("too fast through the exit does not win", !wf.state.won);
  const ws = P.createWorld(lv({ hero: { x: 0, y: 300, r: 18 }, exit: { x: -50, y: 600, w: 100, h: 82, maxSpeed: 150 }, fixed: { e: 0.5 }, walls: [{ pts: [[-100, 700], [100, 700]] }] }));
  let passedFast = false; run(ws, 0.95, (i, ww) => { const h = ww.state.hero; if (h.y > 600 && Math.hypot(h.vx, h.vy) > 150) passedFast = true; });
  const wonEarly = ws.state.won; run(ws, 4);
  check("exit.maxSpeed: passing fast does not win, settling inside does", passedFast && !wonEarly && ws.state.won);
  const wp = P.createWorld(lv({ hero: { x: 0, y: 500, r: 18 }, pickups: [{ x: 0, y: 600 }], walls: [{ pts: [[-100, 700], [100, 700]] }] }));
  run(wp, 1);
  check("pickup taken", wp.state.pickups[0].taken && wp.state.events.some(e => e.type === "pickup"));

  // Button opens a door: hero sits left of a closed door with gravity pointing right; a crate falls on the button.
  const door = lv({
    hero: { x: 200, y: 682, r: 18 }, fixed: { gAngle: 0, mu: 0.3 },
    walls: [{ pts: [[0, 700], [2000, 700]] }, { pts: [[0, 400], [0, 700]] }, { pts: [[1200, 400], [1200, 700]] }],
    doors: [{ id: "d1", pts: [[400, 500], [400, 700]] }],
    buttons: [{ id: "b1", x: 1190, y: 600, w: 10, h: 100, door: "d1" }],
    crates: [{ x: 900, y: 684, r: 16 }]
  });
  const wd = P.createWorld(door);
  run(wd, 0.3);
  check("closed door blocks the hero", wd.state.hero.x < 400 - 17 && wd.state.doors[0].solid);
  run(wd, 1.5);
  check("a crate on the button opens the door, hero passes", wd.state.buttons[0].pressed && wd.state.doors[0].open === 1 && wd.state.hero.x > 420 && wd.state.events.some(e => e.type === "switch"),
    "hero x " + fix(wd.state.hero.x));
  const wh = P.createWorld(lv({
    hero: { x: 600, y: 682, r: 18 }, walls: [{ pts: [[0, 700], [2000, 700]] }],
    doors: [{ id: "d1", pts: [[1500, 500], [1500, 700]] }], buttons: [{ id: "b1", x: 570, y: 690, w: 60, h: 10, door: "d1" }]
  }));
  run(wh, 0.5);
  check("the hero itself presses a button", wh.state.buttons[0].pressed && !wh.state.doors[0].solid);

  // Mover carries the hero with friction.
  const wm = P.createWorld(lv({
    hero: { x: 300, y: 600 - 18, r: 18 }, fixed: { mu: 0.6 },
    movers: [{ pts: [[-100, 0], [100, 0]], path: [[300, 600], [1300, 600]], speed: 200 }]
  }));
  run(wm, 2);
  check("mover carries the hero", Math.abs(wm.state.hero.x - 700) < 50 && Math.abs(wm.state.hero.y - 582) < 2, "x " + fix(wm.state.hero.x) + " (platform at " + fix(wm.state.movers[0].x) + ")");
  const wl = P.createWorld(lv({
    hero: { x: 300, y: 600 - 18, r: 18 },
    movers: [{ pts: [[-60, 0], [60, 0]], path: [[300, 600], [300, 300]], speed: 150 }]
  }));
  run(wl, 1.5);
  check("lift raises the hero", wl.state.hero.y < 400 && Math.abs(wl.state.hero.y - (wl.state.movers[0].y - 18)) < 3, "y " + fix(wl.state.hero.y));

  // Shared crate feels q; non-shared does not.
  const wc = P.createWorld(lv({
    hero: { x: 0, y: 0, r: 18 }, fixed: { gMag: 0, q: 2 }, charges: [{ x: 640, y: 360, q: 2 }],
    crates: [{ x: 840, y: 360, r: 16, shared: true }, { x: 440, y: 360, r: 16 }]
  }));
  run(wc, 0.2);
  check("shared crate feels the hero's charge, plain crate does not", wc.state.bodies[0].vx > 10 && wc.state.bodies[1].vx === 0);
  // Hero pushes a crate.
  const wpush = P.createWorld(lv({ hero: { x: 0, y: 682, r: 18, vx: 600 }, fixed: { mu: 0 }, walls: [{ pts: [[-1000, 700], [3000, 700]] }], crates: [{ x: 200, y: 684, r: 16 }] }));
  run(wpush, 1);
  check("hero pushes a crate", wpush.state.bodies[0].x > 260);

  // predict() leaves the world untouched.
  const L1 = FNP.LEVELS.chapters[0].levels[0];
  const wpr = P.createWorld(L1);
  run(wpr, 0.5);
  const h0 = wpr.hash(), ev0 = wpr.state.events.length;
  const pts = P.predict(wpr, 2, 4);
  check("predict() returns points and does not change the world", pts.length > 10 && wpr.hash() === h0 && wpr.state.events.length === ev0, pts.length + " points");
  check("events carry type, strength 0..1, x, y", [w, we, wp, wd].every(ww => ww.state.events.every(e => typeof e.type === "string" && e.strength >= 0 && e.strength <= 1 && isFinite(e.x) && isFinite(e.y))));
}

// ---------------------------------------------------------------- levels + performance
console.log("Levels");
{
  let heaviest = null, worst = 0, levelCount = 0;
  for (const ch of FNP.LEVELS.chapters) for (const L of ch.levels) {
    const w = P.createWorld(L);
    const t0 = process.hrtime.bigint();
    run(w, 5);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const h = w.state.hero;
    check(L.id + ": loads and runs 5 s without NaN", isFinite(h.x + h.y + h.vx + h.vy) && L.nameKey && L.hintKey && L.exit && (L.pickups || []).length === 3);
    const inFrame = (x, y) => x >= 66 && x <= 1270 && y >= 118 && y <= 708;
    const E = L.exit;
    const okFrame = inFrame(L.hero.x, L.hero.y) && inFrame(E.x, E.y) && inFrame(E.x + E.w, E.y + E.h) && L.pickups.every(p => inFrame(p.x, p.y));
    const texts = FNP.LEVEL_TEXTS;
    const okText = ["ru", "kk", "en"].every(lang => texts[lang][L.nameKey] && texts[lang][L.hintKey] && texts[lang][ch.titleKey]);
    check(L.id + ": hero, exit and pickups inside the frame; ru/kk/en texts present; par >= 10 s", okFrame && okText && L.par.time >= 10);
    // The UI highlights controllable variables by their symbol in the formula: every one must be there.
    const SYM = { gAngle: "g", gMag: "g", e: "e", mu: "μ", rho: "ρ", q: "q", m: "m" };
    const missing = L.vars.filter(v => L.formula.indexOf(SYM[v.name]) < 0).map(v => v.name);
    check(L.id + ": formula \"" + L.formula + "\" shows every controllable variable", missing.length === 0, missing.join(","));
    levelCount++;
    if (ms > worst) { worst = ms; heaviest = L; }
  }
  check("18 levels, 3 per chapter", levelCount === 18 && FNP.LEVELS.chapters.every(c => c.levels.length === 3));
  // Heaviest level: 10,000 steps, the hero kept moving by turning the first variable.
  const w = P.createWorld(heaviest);
  const v0 = heaviest.vars[0];
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 10000; i++) {
    if (i % 60 === 0) w.setVar(v0.name, v0.min + ((i / 60) % 5) / 4 * (v0.max - v0.min));
    if (w.state.won || w.state.dead) { w.state.won = w.state.dead = false; w.state.hero.alive = true; }
    w.step(STEP);
    if (w.state.events.length > 40) w.state.events.length = 0;
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  check("10,000 steps of the heaviest level (" + heaviest.id + ") under 250 ms", ms < 250, fix(ms) + " ms");
}

// ---------------------------------------------------------------- human timing (smoke test; full run: solve.js --robust)
console.log("Robustness smoke test");
{
  const S = require(path.join(__dirname, "solve.js"));
  const t0 = Date.now();
  const J = S.jitter([[0, { q: 1 }], [100, { q: 2 }], [110, { q: 3 }], [400, { q: 0 }]], (() => { let k = 0; return () => [0.99, 0.01, 0.5, 0.5][k++ % 4]; })(), 0.2);
  check("jitter keeps the first input at step 0 and the order of inputs", J[0][0] === 0 && J.every((x, i) => i === 0 || x[0] > J[i - 1][0]), JSON.stringify(J.map(x => x[0])));
  for (const id of ["g2", "x2"]) {
    const L = FNP.LEVELS.byId(id);
    const inputs = L.solution.map(([t, set]) => [Math.round(t / STEP), set]);
    const r = S.robustRate(L, inputs, 30, 9, 0.2, 30);
    check(id + ": intended solution wins under ±0.2 s timing jitter (" + (100 * r.rate).toFixed(0) + "% of 30)", r.rate >= S.ROBUST_TARGET(id), JSON.stringify(r.fails));
  }
  console.log("       (" + (Date.now() - t0) + " ms)");
}

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
