// «Формула на полях» — level data (SPEC section 5). Data only.
// Page is 1280×720; the top 110 px belong to the formula panel and x < 60 to the notebook margin,
// so every level lives inside the frame x 66..1270, y 118..708.
(function () {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const FNP = root.FNP = root.FNP || {};

  const X0 = 66, X1 = 1270, Y0 = 118, Y1 = 708;
  const FRAME = { pts: [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]], closed: true };

  // Variable descriptors (ranges from the SPEC table); `value` is the start value of the level.
  function V(name, value, extra) {
    const base = {
      gAngle: { min: 0, max: 360, step: 15, wrap: true },
      gMag: { min: 0, max: 20, step: 0.5 },
      e: { min: 0, max: 0.95, step: 0.05 },
      mu: { min: 0, max: 1, step: 0.05 },
      rho: { min: 0.2, max: 3, step: 0.1 },
      q: { min: -3, max: 3, step: 1 },
      m: { min: 0.5, max: 4, step: 0.5 }
    }[name];
    return Object.assign({ name: name }, base, { value: value }, extra || {});
  }

  // Optional `solution: [[seconds, {var: value}], ...]` on a level: the intended calm way to win,
  // checked by tools/solve.js --robust (inputs shifted ±0.2 s). Data only; the game may show it as a tip.

  // Helpers for level geometry.
  function box(x0, y0, x1, y1, flags) { return Object.assign({ pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true }, flags || {}); }
  function arc(cx, cy, r, a0, a1, n) {            // polyline along a circle, angles in degrees
    const out = [];
    for (let i = 0; i <= n; i++) { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; out.push([Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a))]); }
    return out;
  }
  function L(id, o) { return Object.assign({ id: id, nameKey: "lv." + id + ".name", hintKey: "lv." + id + ".hint" }, o); }

  // ---------------------------------------------------------------- gravity 2, 3
  const G2 = L("g2", {           // walk on the ceiling over the ink, dip under a pillar
    formula: "F⃗ = m·g⃗",
    vars: [V("gAngle", 90)],
    fixed: { gMag: 9.8, e: 0.2, mu: 0.3, m: 1 },
    hero: { x: 150, y: 690, r: 18 },
    walls: [FRAME, { pts: [[640, Y0], [640, 340]] }, { pts: [[270, Y1 - 2], [990, Y1 - 2]], ink: true },
      { pts: [[560, 520], [720, 520]] }],                     // a shelf under the pillar: a place to rest
    exit: { x: 1030, y: 560, w: 236, h: 146 },
    pickups: [{ x: 420, y: 140 }, { x: 640, y: 400 }, { x: 1000, y: 140 }],
    solution: [[0, { gAngle: 270 }], [1.5, { gAngle: 0 }], [3, { gAngle: 90 }], [4.5, { gAngle: 0 }], [6.5, { gAngle: 90 }]],
    par: { time: 10 }
  });
  const G3 = L("g3", {           // low g: a long jump over the ink pit
    formula: "h = g·t² / 2",
    vars: [V("gMag", 9.8)],
    fixed: { gAngle: 90, e: 0.2, mu: 0.3, m: 1 },
    hero: { x: 110, y: 228, r: 18 },
    walls: [FRAME,
      { pts: [[X0, 250], [250, 400], [330, 385], [330, Y1]] },
      { pts: [[330, Y1 - 2], [1000, Y1 - 2]], ink: true },
      { pts: [[1000, Y1], [1000, 470], [X1, 470]] }],
    inks: [{ x: 660, y: 150, r: 30 }],
    exit: { x: 1060, y: 350, w: 206, h: 118 },
    pickups: [{ x: 450, y: 330 }, { x: 700, y: 260 }, { x: 880, y: 380 }],
    par: { time: 10 }
  });

  // ---------------------------------------------------------------- elastic 2, 3
  const E2 = L("e2", {           // LOWER e: a high bounce hits the ink ceiling
    formula: "h₂ = e²·h₁",
    vars: [V("e", 0.8)],
    fixed: { gAngle: 90, gMag: 9.8, mu: 0.3 },
    hero: { x: 150, y: 180, r: 18 },
    walls: [FRAME,
      { pts: [[X0, 560], [820, 640], [820, Y1]] },
      { pts: [[230, 420], [820, 420]], ink: true }],
    exit: { x: 950, y: 560, w: 316, h: 146 },
    pickups: [{ x: 215, y: 455 }, { x: 520, y: 585 }, { x: 880, y: 650 }],
    par: { time: 14 }
  });
  const E3 = L("e3", {           // stepping stones over the ink: each hop needs the right e
    formula: "h₂ = e²·h₁",
    vars: [V("e", 0.7)],
    fixed: { gAngle: 90, gMag: 9.8, mu: 0.2 },
    hero: { x: 100, y: 188, r: 18 },
    walls: [FRAME,
      { pts: [[X0, 200], [220, 270], [220, Y1]] },
      // Stone tops lean forward, so a ball that stops bouncing rolls off into the ink (auto restart).
      { pts: [[360, 534], [470, 546], [470, Y1], [360, Y1]], closed: true },
      { pts: [[640, 574], [750, 586], [750, Y1], [640, Y1]], closed: true },
      { pts: [[910, 614], [1020, 626]], bouncy: true },           // the last stone is a trampoline
      { pts: [[1020, 626], [1020, Y1], [910, Y1], [910, 614]] },
      { pts: [[220, Y1 - 2], [1100, Y1 - 2]], ink: true }],
    exit: { x: 1100, y: 560, w: 166, h: 146 },
    pickups: [{ x: 415, y: 400 }, { x: 695, y: 450 }, { x: 965, y: 520 }],
    par: { time: 10 }
  });

  // ---------------------------------------------------------------- friction 2, 3
  const F2 = L("f2", {           // valley: too little friction overshoots into the ink, too much falls short
    formula: "Fтр = μ·N",
    vars: [V("mu", 1)],
    fixed: { gAngle: 90, gMag: 9.8, e: 0 },
    hero: { x: 110, y: 312, r: 18 },
    walls: [FRAME,
      { pts: [[X0, 330], [200, 353]].concat(arc(640, 235, 455, 165, 15, 30).slice(1)).concat([[X1, 240]]) }],
    inks: [{ x: 1064, y: 372, r: 18 }],
    exit: { x: 975, y: 425, w: 70, h: 80, maxSpeed: 150 },
    pickups: [{ x: 330, y: 560 }, { x: 640, y: 672 }, { x: 1040, y: 418 }],
    par: { time: 10 }
  });
  const F3 = L("f3", {           // a ferry: friction carries you; let go (μ = 0) to slide off at the far end
    formula: "Fтр = μ·N",
    vars: [V("mu", 1)],
    fixed: { gAngle: 90, gMag: 9.8, e: 0 },
    hero: { x: 466, y: 507, r: 18 },
    walls: [FRAME,
      { pts: [[X0, 500], [300, 500], [300, Y1]] },
      { pts: [[986, Y1], [986, 530]] },
      { pts: [[986, 530], [X1, 530]], ice: true },
      { pts: [[300, Y1 - 2], [986, Y1 - 2]], ink: true }],
    movers: [{ pts: [[-80, 0], [80, 0]], path: [[400, 525], [900, 525]], speed: 220 }],
    exit: { x: 1120, y: 410, w: 146, h: 118 },
    pickups: [{ x: 560, y: 505 }, { x: 760, y: 505 }, { x: 1050, y: 505 }],
    par: { time: 10 }
  });

  // ---------------------------------------------------------------- archimedes 2, 3
  const A2 = L("a2", {           // a current carries you; dive under and rise over the ink
    formula: "F_A = ρж·g·V;  m·g = ρ·g·V",
    vars: [V("rho", 0.6)],
    fixed: { gAngle: 90, gMag: 9.8, e: 0.2, mu: 0.1 },
    hero: { x: 140, y: 250, r: 18 },
    walls: [FRAME],
    fluids: [{ x: X0, y: 300, w: X1 - X0, h: Y1 - 300, density: 1 }],
    winds: [{ x: X0, y: 280, w: 1060, h: Y1 - 280, fx: 300, fy: 0 }],
    inks: [{ x: 420, y: 300, r: 40 }, { x: 640, y: 640, r: 60 }, { x: 860, y: 300, r: 40 }, { x: 860, y: 520, r: 30 }],
    exit: { x: 1120, y: 200, w: 146, h: 140 },
    pickups: [{ x: 420, y: 480 }, { x: 640, y: 320 }, { x: 860, y: 420 }],
    par: { time: 17 }
  });
  const A3 = L("a3", {           // the crate shares your density: it presses the button for you
    formula: "F_A = ρж·g·V;  m·g = ρ·g·V",
    vars: [V("rho", 0.6)],
    fixed: { gAngle: 90, gMag: 9.8, e: 0.2, mu: 0.05 },
    hero: { x: 180, y: 300, r: 18 },
    walls: [FRAME,
      { pts: [[480, Y0], [480, 560]] },
      { pts: [[X0, 470], [480, Y1]] },
      { pts: [[700, 260], [700, 560], [760, 560], [760, 260]] }],
    fluids: [{ x: X0, y: 380, w: X1 - X0, h: Y1 - 380, density: 1 }],
    winds: [{ x: 300, y: 575, w: 700, h: 133, fx: 500, fy: 0 }, { x: 770, y: 340, w: 500, h: 80, fx: 400, fy: 0 }],
    crates: [{ x: 730, y: 330, r: 15, shared: true }],
    buttons: [{ id: "b1", x: 705, y: 548, w: 50, h: 12, door: "d1" }],
    doors: [{ id: "d1", pts: [[1020, Y0], [1020, Y1]] }],
    exit: { x: 1100, y: 300, w: 166, h: 140 },
    pickups: [{ x: 300, y: 600 }, { x: 730, y: 680 }, { x: 900, y: 380 }],
    par: { time: 14 }
  });

  // ---------------------------------------------------------------- coulomb 2, 3
  const C2 = L("c2", {           // charges lift you over the ink pits
    formula: "F = k·q·Q / r²",
    vars: [V("q", 0)],
    fixed: { gAngle: 90, gMag: 9.8, e: 0.2, mu: 0.3, m: 1 },
    hero: { x: 110, y: 470, r: 18 },
    walls: [FRAME,
      { pts: [[X0, 490], [300, 530], [300, Y1]] },
      { pts: [[440, Y1], [440, 555], [650, 590], [650, Y1]] },
      { pts: [[790, Y1], [790, 615], [X1, 680]] },
      { pts: [[300, Y1 - 2], [440, Y1 - 2]], ink: true },
      { pts: [[650, Y1 - 2], [790, Y1 - 2]], ink: true }],
    charges: [{ x: 370, y: 360, q: 1 }, { x: 720, y: 390, q: 1 }],
    exit: { x: 1080, y: 540, w: 186, h: 140 },
    pickups: [{ x: 370, y: 470 }, { x: 545, y: 520 }, { x: 720, y: 300 }],
    par: { time: 10 }
  });
  const C3 = L("c3", {           // heavy under the updraft, light to be lifted by the charge
    formula: "a = k·q·Q / (m·r²)",
    vars: [V("q", 0), V("m", 1)],
    fixed: { gAngle: 90, gMag: 9.8, e: 0.2, mu: 0.2 },
    hero: { x: 100, y: 470, r: 18 },
    walls: [FRAME,
      { pts: [[X0, 480], [140, 490], [330, Y1]] },
      { pts: [[330, 570], [800, 570]], ink: true },
      box(1060, 340, X1, Y1)],
    charges: [{ x: 1110, y: 240, q: 3 }],
    winds: [{ x: 330, y: 570, w: 470, h: Y1 - 570, fx: 0, fy: -2500 }],
    exit: { x: 1080, y: 220, w: 186, h: 118 },
    pickups: [{ x: 500, y: 690 }, { x: 680, y: 640 }, { x: 1040, y: 300 }],
    par: { time: 10 }
  });

  // ---------------------------------------------------------------- test 2, 3
  const X2 = L("x2", {           // electric fish: sink (ρ), crawl to the charge under the ink (q), rise into the current (ρ)
    formula: "ρ·V·a⃗ = ρ·V·g⃗ + F⃗_A + q·E⃗",
    vars: [V("rho", 0.6), V("q", 0)],
    fixed: { gAngle: 90, gMag: 9.8, e: 0.3, mu: 0.3, m: 1 },
    hero: { x: 140, y: 200, r: 18 },
    walls: [FRAME, { pts: [[640, Y0], [640, 560]], ink: true }],        // an ink curtain: pass under it
    fluids: [{ x: X0, y: 250, w: X1 - X0, h: Y1 - 250, density: 1 }],
    charges: [{ x: 900, y: 600, q: -3 }],
    winds: [{ x: 760, y: 200, w: X1 - 760, h: 90, fx: 350, fy: 0 }],      // a surface current to the answer
    inks: [{ x: 1000, y: 420, r: 30 }],
    exit: { x: 1120, y: 150, w: 146, h: 140 },
    pickups: [{ x: 350, y: 690 }, { x: 640, y: 650 }, { x: 880, y: 380 }],
    solution: [[0, { rho: 2 }], [2.5, { q: 3 }], [9, { q: 0 }], [10, { rho: 0.2 }]],
    par: { time: 12 }
  });
  const X3 = L("x3", {           // finale, three rooms, a resting place after each decision
    formula: "ρ·V·a⃗ = ρ·V·g⃗ + F⃗_A + q·E⃗",
    vars: [V("gAngle", 90), V("q", 0), V("rho", 1)],
    fixed: { gMag: 9.8, e: 0.25, mu: 0.3, m: 1 },
    hero: { x: 150, y: 690, r: 18 },
    walls: [FRAME,
      { pts: [[420, Y1], [420, 200]] },                       // room A: only a gap under the ceiling
      { pts: [[590, Y0], [590, 250]] },                       // room B: a stopper to rest against before the ink
      { pts: [[640, Y0], [640, 360]], ink: true },             // ink wall with a wide window
      { pts: [[640, 520], [640, Y1]], ink: true },
      { pts: [[420, Y1 - 2], [640, Y1 - 2]], ink: true },
      { pts: [[640, 520], [780, 520], [780, 630]] }],         // room C: the answer is in a pocket, dive under its wall
    charges: [{ x: 530, y: 440, q: 2 }],
    fluids: [{ x: 640, y: 450, w: X1 - 640, h: Y1 - 450, density: 1 }],
    exit: { x: 650, y: 580, w: 120, h: 126 },
    pickups: [{ x: 90, y: 140 }, { x: 640, y: 440 }, { x: 1230, y: 680 }],
    par: { time: 13 }
  });

  const chapters = [
    // ---------------------------------------------------------------- 1. Тяготение
    {
      id: "gravity", titleKey: "ch.gravity", formula: "F = m·g",
      levels: [{
        id: "g1", nameKey: "lv.g1.name", hintKey: "lv.g1.hint",
        formula: "F⃗ = m·g⃗",
        vars: [V("gAngle", 90)],
        fixed: { gMag: 9.8, e: 0.25, mu: 0.3, m: 1 },
        hero: { x: 640, y: 690, r: 18 },
        walls: [FRAME, { pts: [[300, 290], [980, 290], [980, 550], [300, 550]], closed: true }],
        exit: { x: 1150, y: 118, w: 120, h: 110 },
        pickups: [{ x: 300, y: 688 }, { x: 88, y: 420 }, { x: 640, y: 138 }],
        par: { time: 10 }
      }, G2, G3]
    },
    // ---------------------------------------------------------------- 2. Упругость
    {
      id: "elastic", titleKey: "ch.elastic", formula: "h₂ = e²·h₁",
      levels: [{
        id: "e1", nameKey: "lv.e1.name", hintKey: "lv.e1.hint",
        formula: "h₂ = e²·h₁",
        vars: [V("e", 0.6)],
        fixed: { gAngle: 90, gMag: 9.8, mu: 0.3 },
        hero: { x: 100, y: 168, r: 18 },
        walls: [FRAME,
          { pts: [[X0, 170], [330, 300]] },
          { pts: [[740, Y1], [740, 500]] },
          // The floor leans towards a short ink gutter at the fence foot: a ball that cannot clear
          // the fence rolls into it (clear restart instead of a silent dead end). Ink ceiling over
          // the answer box: a bouncy arrival must be calmed (lower e) before Дельта can settle.
          { pts: [[X0, 650], [690, Y1 - 2]] },
          { pts: [[690, Y1 - 2], [740, Y1 - 2]], ink: true },
          { pts: [[740, 680], [1030, Y1 - 2]] },               // rolls towards the answer box
          { pts: [[1130, 470], [X1, 470]], ink: true }],
        exit: { x: 1030, y: 540, w: 236, h: 165, maxSpeed: 250 },
        pickups: [{ x: 560, y: 560 }, { x: 740, y: 440 }, { x: 900, y: 375 }],
        par: { time: 10 }
      }, E2, E3]
    },
    // ---------------------------------------------------------------- 3. Трение
    {
      id: "friction", titleKey: "ch.friction", formula: "Fтр = μ·N",
      levels: [{
        id: "f1", nameKey: "lv.f1.name", hintKey: "lv.f1.hint",
        formula: "Fтр = μ·N",
        vars: [V("mu", 1)],
        fixed: { gAngle: 90, gMag: 9.8, e: 0.1 },
        hero: { x: 110, y: 230, r: 18 },
        walls: [FRAME,
          { pts: [[X0, 240], [300, 270]] },
          { pts: [[300, 270], [640, 470]], ice: true },
          { pts: [[640, 470], [760, 470], [760, Y1]] },
          { pts: [[960, Y1], [960, 520], [X1, 520]] },
          { pts: [[760, Y1 - 2], [960, Y1 - 2]], ink: true }],
        exit: { x: 1080, y: 400, w: 185, h: 118 },
        pickups: [{ x: 300, y: 240 }, { x: 480, y: 362 }, { x: 870, y: 482 }],
        par: { time: 10 }
      }, F2, F3]
    },
    // ---------------------------------------------------------------- 4. Сила Архимеда
    {
      id: "archimedes", titleKey: "ch.archimedes", formula: "F_A = ρ·g·V",
      levels: [{
        id: "a1", nameKey: "lv.a1.name", hintKey: "lv.a1.hint",
        formula: "F_A = ρж·g·V;  m·g = ρ·g·V",
        vars: [V("rho", 0.6)],
        fixed: { gAngle: 90, gMag: 9.8, e: 0.2, mu: 0.05 },
        hero: { x: 170, y: 330, r: 18 },
        walls: [FRAME,
          { pts: [[430, Y0], [430, 560]] },
          { pts: [[X0, 450], [450, Y1]] }],
        fluids: [{ x: X0, y: 400, w: X1 - X0, h: Y1 - 400, density: 1 }],
        // Two currents: along the bottom under the wall, and along the surface towards the exit.
        winds: [{ x: 200, y: 560, w: 500, h: 148, fx: 600, fy: 0 }, { x: 440, y: 360, w: X1 - 440, h: 80, fx: 450, fy: 0 }],
        exit: { x: 1110, y: 300, w: 158, h: 150 },
        pickups: [{ x: 280, y: 570 }, { x: 560, y: 680 }, { x: 800, y: 400 }],
        par: { time: 13 }
      }, A2, A3]
    },
    // ---------------------------------------------------------------- 5. Закон Кулона
    {
      id: "coulomb", titleKey: "ch.coulomb", formula: "F = k·q₁·q₂ / r²",
      levels: [{
        id: "c1", nameKey: "lv.c1.name", hintKey: "lv.c1.hint",
        formula: "F = k·q·Q / r²",
        vars: [V("q", 0)],
        fixed: { gAngle: 90, gMag: 9.8, e: 0.3, mu: 0.3, m: 1 },
        hero: { x: 200, y: 640, r: 18 },
        walls: [FRAME,
          { pts: [[X0, 650], [600, Y1]] },                                        // rolls to the block: a calm start
          { pts: [[600, Y1], [600, 400], [700, 415], [700, Y1]], closed: true },   // the block; its top leans right
          { pts: [[700, 650], [1100, Y1]] }],                                     // rolls on to the answer
        charges: [{ x: 650, y: 285, q: 3 }],
        exit: { x: 1100, y: 590, w: 168, h: 118 },
        pickups: [{ x: 560, y: 520 }, { x: 650, y: 335 }, { x: 900, y: 650 }],
        par: { time: 10 }
      }, C2, C3]
    },
    // ---------------------------------------------------------------- 6. Контрольная работа
    {
      id: "test", titleKey: "ch.test", formula: "Σ F⃗ = m·a⃗",
      levels: [{
        id: "x1", nameKey: "lv.x1.name", hintKey: "lv.x1.hint",
        formula: "m·a⃗ = m·g⃗ + q·E⃗",
        vars: [V("gAngle", 90), V("q", 0)],
        fixed: { gMag: 9.8, e: 0.3, mu: 0.3, m: 1 },
        hero: { x: 150, y: 690, r: 18 },
        walls: [FRAME, { pts: [[420, Y1], [420, 330]] }, { pts: [[860, Y0], [860, 500]] }],
        charges: [{ x: 640, y: 420, q: -3 }],
        exit: { x: 1150, y: 590, w: 118, h: 118 },
        pickups: [{ x: 250, y: 300 }, { x: 640, y: 650 }, { x: 1060, y: 200 }],
        par: { time: 10 }
      }, X2, X3]
    }
  ];

  FNP.LEVELS = { chapters: chapters };
  // Flat list helper for tools: FNP.LEVELS.byId("g1").
  FNP.LEVELS.byId = function (id) {
    for (const c of chapters) for (const l of c.levels) if (l.id === id) return l;
    return null;
  };
  // ---------------------------------------------------------------- texts (chapter titles, level names and hints)
  const TEXTS = {
    ru: {
      "ch.gravity": "Тяготение", "ch.elastic": "Упругость", "ch.friction": "Трение",
      "ch.archimedes": "Сила Архимеда", "ch.coulomb": "Закон Кулона", "ch.test": "Контрольная работа",
      "lv.g1.name": "Куда падать?", "lv.g1.hint": "Сила тяжести направлена вдоль вектора g. Поверни его — и Дельта упадёт в ту сторону.",
      "lv.g2.name": "По потолку", "lv.g2.hint": "Если g смотрит вверх, потолок — это пол. Пол в чернилах: иди по потолку, а под колонной поверни g обратно.",
      "lv.g3.name": "Лунный прыжок", "lv.g3.hint": "Чем меньше g, тем дольше падение: t = √(2h/g). Уменьши g, когда Дельта уже в полёте.",
      "lv.e1.name": "Через забор", "lv.e1.hint": "Высота отскока: h₂ = e²·h₁. Перепрыгни забор, а у ответа погаси отскок.",
      "lv.e2.name": "Мягкая посадка", "lv.e2.hint": "Над полом — чернильная черта. Высокий отскок опасен: иногда e нужно уменьшить.",
      "lv.e3.name": "Кочки", "lv.e3.hint": "При каждом отскоке теряется часть энергии: h₂ = e²·h₁. Подбирай e, чтобы попадать на кочки.",
      "lv.f1.name": "Ледяная горка", "lv.f1.hint": "На льду трения нет, а на ровном участке оно тормозит. Уменьши μ, чтобы перелететь яму.",
      "lv.f2.name": "Качели", "lv.f2.hint": "Трение отнимает энергию. Без трения Дельта взлетит слишком высоко, с сильным — не доедет.",
      "lv.f3.name": "Паром", "lv.f3.hint": "Трение держит Дельту на пароме. При μ = 0 он скользит дальше сам — отпусти его у края.",
      "lv.a1.name": "Ныряльщик", "lv.a1.hint": "Если ρ больше плотности воды — тонешь, если меньше — всплываешь.",
      "lv.a2.name": "Течение", "lv.a2.hint": "Течение несёт Дельту вправо. Меняй ρ, чтобы обходить кляксы сверху и снизу.",
      "lv.a3.name": "Шлюз", "lv.a3.hint": "Ящик из того же материала, что и Дельта: его плотность меняется вместе с твоей.",
      "lv.c1.name": "Притяжение", "lv.c1.hint": "Разноимённые заряды притягиваются, одноимённые отталкиваются. При q = 0 силы нет.",
      "lv.c2.name": "Над кляксами", "lv.c2.hint": "Чем ближе заряды, тем больше сила Кулона: F ~ 1/r². Одноимённые заряды отталкиваются.",
      "lv.c3.name": "Тяжёлый и лёгкий", "lv.c3.hint": "a = F/m: тяжёлого ветер почти не сдвигает, а лёгкого заряд поднимает без труда.",
      "lv.x1.name": "Две переменные", "lv.x1.hint": "Сила тяжести и сила Кулона складываются. Поворачивай g и меняй q.",
      "lv.x2.name": "Электрическая рыбка", "lv.x2.hint": "В воде ρ решает, вверх или вниз. Заряд q тянет вбок.",
      "lv.x3.name": "Итоговая контрольная", "lv.x3.hint": "Три комнаты — три силы: тяжесть, Кулон и Архимед. Ответ спрятан под водой."
    },
    kk: {
      "ch.gravity": "Тартылыс", "ch.elastic": "Серпімділік", "ch.friction": "Үйкеліс",
      "ch.archimedes": "Архимед күші", "ch.coulomb": "Кулон заңы", "ch.test": "Бақылау жұмысы",
      "lv.g1.name": "Қайда құлау керек?", "lv.g1.hint": "Ауырлық күші g векторының бойымен бағытталған. Оны бұрсаң, Дельта сол жаққа құлайды.",
      "lv.g2.name": "Төбенің бойымен", "lv.g2.hint": "g жоғары қараса, төбе еденге айналады. Еденде сия — төбемен жүр, бағананың астында g-ні кері бұр.",
      "lv.g3.name": "Айдағы секіріс", "lv.g3.hint": "g неғұрлым аз болса, құлау соғұрлым ұзаққа созылады: t = √(2h/g). Дельта ұшып бара жатқанда g-ні азайт.",
      "lv.e1.name": "Қоршаудан асу", "lv.e1.hint": "Серпілу биіктігі: h₂ = e²·h₁. Қоршаудан секіріп өт, ал жауаптың жанында секіруді басу керек.",
      "lv.e2.name": "Жұмсақ қону", "lv.e2.hint": "Еденнің үстінде сия сызығы бар. Биік секіру қауіпті: кейде e-ні азайту керек.",
      "lv.e3.name": "Төмпешіктер", "lv.e3.hint": "Әр серпілгенде энергияның бір бөлігі жоғалады: h₂ = e²·h₁. Төмпешіктерге түсу үшін e-ні таңда.",
      "lv.f1.name": "Мұзды төбе", "lv.f1.hint": "Мұзда үйкеліс жоқ, ал тегіс жерде ол тежейді. Шұңқырдан ұшып өту үшін μ-ді азайт.",
      "lv.f2.name": "Әткеншек", "lv.f2.hint": "Үйкеліс энергияны азайтады. Үйкеліссіз Дельта тым биік көтеріледі, күшті үйкеліспен жете алмайды.",
      "lv.f3.name": "Паром", "lv.f3.hint": "Тыныштық үйкелісі Дельтаны жылжымалы платформада ұстайды. Үйкеліс болмаса, платформа астынан кетеді.",
      "lv.a1.name": "Сүңгуір", "lv.a1.hint": "ρ судың тығыздығынан үлкен болса — батасың, кіші болса — қалқып шығасың.",
      "lv.a2.name": "Ағыс", "lv.a2.hint": "Ағыс Дельтаны оңға қарай алып кетеді. Сия дақтарын үстінен не астынан айналып өту үшін ρ-ны өзгерт.",
      "lv.a3.name": "Шлюз", "lv.a3.hint": "Жәшік Дельтамен бірдей материалдан жасалған: оның тығыздығы сенікімен бірге өзгереді.",
      "lv.c1.name": "Тартылу", "lv.c1.hint": "Әр аттас зарядтар тартылады, аттас зарядтар тебіледі. q = 0 болса, күш болмайды.",
      "lv.c2.name": "Дақтардың үстінен", "lv.c2.hint": "Зарядтар жақын болған сайын Кулон күші артады: F ~ 1/r². Аттас зарядтар тебіледі.",
      "lv.c3.name": "Ауыр және жеңіл", "lv.c3.hint": "a = F/m: ауыр денені жел әрең қозғайды, ал жеңіл денені заряд оңай көтереді.",
      "lv.x1.name": "Екі айнымалы", "lv.x1.hint": "Ауырлық күші мен Кулон күші қосылады. g-ні бұр, q-ді өзгерт.",
      "lv.x2.name": "Электр балық", "lv.x2.hint": "Суда жоғары не төмен жүруді ρ шешеді. q заряды бүйірге тартады.",
      "lv.x3.name": "Қорытынды бақылау", "lv.x3.hint": "Үш бөлме — үш күш: ауырлық, Кулон және Архимед күші. Жауап су астында."
    },
    en: {
      "ch.gravity": "Gravity", "ch.elastic": "Elasticity", "ch.friction": "Friction",
      "ch.archimedes": "Archimedes' force", "ch.coulomb": "Coulomb's law", "ch.test": "Final test",
      "lv.g1.name": "Which way is down?", "lv.g1.hint": "Gravity points along the vector g. Turn it and Delta falls that way.",
      "lv.g2.name": "On the ceiling", "lv.g2.hint": "With g up, the ceiling is the floor. The floor is inked: go along the ceiling, turn g back under the pillar.",
      "lv.g3.name": "Moon jump", "lv.g3.hint": "The smaller g, the longer the fall: t = √(2h/g). Lower g once Delta is already flying.",
      "lv.e1.name": "Over the fence", "lv.e1.hint": "Bounce height: h₂ = e²·h₁. Jump the fence, then kill the bounce at the answer.",
      "lv.e2.name": "Soft landing", "lv.e2.hint": "There is an ink line above the floor. A high bounce is dangerous: sometimes e must go down.",
      "lv.e3.name": "Stepping stones", "lv.e3.hint": "Each bounce loses part of the energy: h₂ = e²·h₁. Pick e to land on the stones.",
      "lv.f1.name": "Ice slide", "lv.f1.hint": "Ice has no friction, but the flat part brakes you. Lower μ to fly over the pit.",
      "lv.f2.name": "Swing", "lv.f2.hint": "Friction takes energy away. Without it Delta climbs too high; with too much it falls short.",
      "lv.f3.name": "Ferry", "lv.f3.hint": "Friction keeps Delta on the ferry. With μ = 0 it slides on by itself — let go at the edge.",
      "lv.a1.name": "Diver", "lv.a1.hint": "If ρ is greater than the density of water you sink; if it is smaller you float up.",
      "lv.a2.name": "Current", "lv.a2.hint": "The current carries Delta to the right. Change ρ to pass the blots above or below.",
      "lv.a3.name": "Lock", "lv.a3.hint": "The crate is made of the same material as Delta: its density changes with yours.",
      "lv.c1.name": "Attraction", "lv.c1.hint": "Opposite charges attract, like charges repel. With q = 0 there is no force.",
      "lv.c2.name": "Over the blots", "lv.c2.hint": "The closer the charges, the stronger the Coulomb force: F ~ 1/r². Like charges repel.",
      "lv.c3.name": "Heavy and light", "lv.c3.hint": "a = F/m: wind barely moves a heavy body, and a charge easily lifts a light one.",
      "lv.x1.name": "Two variables", "lv.x1.hint": "Gravity and the Coulomb force add up. Turn g and change q.",
      "lv.x2.name": "Electric fish", "lv.x2.hint": "In water ρ decides up or down. The charge q pulls you sideways.",
      "lv.x3.name": "Final exam", "lv.x3.hint": "Three rooms, three forces: gravity, Coulomb and Archimedes. The answer is under water."
    }
  };
  FNP.LEVEL_TEXTS = TEXTS;
  if (FNP.i18n && FNP.i18n.add) FNP.i18n.add(TEXTS);
  if (typeof module !== "undefined" && module.exports) module.exports = FNP.LEVELS;
})();
