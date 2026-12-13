# «Формула на полях» — game specification

Entry for NIS GameJam (11–14 Dec 2026), track **«Физика — главная механика»**.
Browser game, plain HTML + Canvas 2D + JavaScript. No frameworks, no build step, no external
requests (itch.io serves the zip; `index.html` is at the zip root). Must also run from `file://`.

## 1. The idea in one paragraph

The hero is Дельта (Δ), a small doodle ball drawn in the margins of a school physics notebook.
**The player never moves Дельта directly.** Every level shows a formula at the top of the page, and
the player changes the *variables of that formula* in real time: the direction and size of gravity,
the elasticity of the bounce, friction, Дельта's density in water, Дельта's electric charge. The
physics simulation does the rest. Goal of a level: bring Дельта to the answer box (the "=" exit),
optionally collecting up to three «пятёрки» (grade marks), without touching the teacher's red ink.
Live force arrows (m·g, N, Fтр, F_A, F_эл) are drawn on Дельта all the time, so the player sees the
physics that moves the hero.

Jury criteria and how the game answers them: theme fit 30 (physics parameters ARE the only
controls; force vectors visible), originality 20 (you play the formula, not the character),
gameplay 15, technical 15 (own physics engine, deterministic fixed step), visuals 15 (hand-drawn
notebook look, fully procedural), sound 5 (synthesised in WebAudio).

Do NOT copy any existing game: no names, characters, levels or art from other games.

## 2. Files and ownership

```
index.html            page shell, loads scripts in the order below (classic <script>, no modules)
css/style.css         page layout, fonts fallback, overlay UI styling
js/core.js            window.FNP namespace, constants, utils, seeded RNG, storage, input, main loop, state machine
js/i18n.js            FNP.i18n: strings in ru (default), kk, en; FNP.t(key, vars)
js/physics.js         FNP.Physics: the engine (section 4). No DOM, no canvas: must run in Node for tests
js/levels.js          FNP.LEVELS: chapter and level data (section 5). Data only
js/render.js          FNP.Render: draws a world state to a canvas in notebook style (section 6)
js/audio.js           FNP.Audio: WebAudio sfx and music (section 7)
js/ui.js              FNP.UI: menus, HUD, formula panel with variable controls, level results
js/game.js            FNP.Game: glue — loads a level, steps physics, calls render/audio/ui, scoring
tools/                Node scripts: headless physics tests, level solvability checks, screenshots
docs/                 this spec, itch.io description, pitch
```

Every js file starts with `(function(){ "use strict"; const FNP = window.FNP = window.FNP || {}; ... })();`
(`physics.js` and `levels.js` must also work under Node: use `typeof window !== "undefined" ? window : globalThis`).

## 3. Screen, units, loop

- Logical screen 1280 × 720, canvas scaled to fit the window (letterboxed), devicePixelRatio aware.
- World units are pixels of the logical screen; 1 m = 100 px for displayed numbers. A level is one
  screen (no scrolling) unless `level.size` says otherwise (then the camera follows Дельта).
- Physics runs at a fixed step of 1/120 s, accumulator-based, at most 8 steps per frame.
- States: `boot → title → contents (level select) → play → result`, plus `pause` and `settings`.
- Save in `localStorage` under key `fnp-save-v1`, always inside try/catch; the game must work without it.

## 4. Physics engine (`FNP.Physics`)

```js
const world = FNP.Physics.createWorld(level);   // deep-copies level data
world.setVar(name, value);                       // player input, clamped to the variable's range
world.step(dt);                                  // dt = 1/120
world.state  -> {
  t, hero: {x, y, vx, vy, r, angle, omega, alive, inFluid (0..1), onGround, contactNormal:{x,y}|null},
  vars: {name: value},                           // current values of all variables
  forces: [{id:"mg"|"N"|"Ftr"|"FA"|"Fel"|"Fdrag"|"Fwind", x, y}],   // forces on the hero this step, in N-like units (px·mass/s²)
  bodies: [...], pickups: [{x,y,taken}], exit: {x,y,w,h}, won, dead, deathCause,
  events: [{type:"bounce"|"pickup"|"win"|"die"|"splash"|"zap"|"switch"|"roll", strength, x, y}]  // cleared by the caller each frame
}
```

Hero: a circle, radius 16–20 px, mass derived from variables (default 1).
Static geometry: line segments and polylines (`walls`), with per-wall flags `bouncy`, `ice`, `ink`
(ink = deadly). Circle-vs-segment collision with restitution and Coulomb-style friction
(normal impulse, tangential impulse limited by μ·Jn). Continuous enough that the hero never tunnels
through a wall at speeds up to 2500 px/s (substep or swept test).

Forces and the variables that drive them (a level enables a subset):

| Variable | Symbol | Range (default) | Effect |
| --- | --- | --- | --- |
| `gAngle` | direction of g⃗ | 0–360°, step 15° (90° = down) | direction of gravity |
| `gMag` | g | 0–20 m/s² (9.8) | size of gravity |
| `e` | k восст. | 0–0.95 (0.5) | restitution of the hero against walls |
| `mu` | μ | 0–1 (0.3) | friction of the hero against walls; with μ→0 it slides on slopes |
| `rho` | ρ | 0.2–3 (1) relative to water | hero density: buoyancy F_A = ρ_fluid·g·V_submerged against m·g, in `fluids` regions, plus linear + quadratic drag |
| `q` | q | −3…+3, step 1 (0) | hero charge: Coulomb force from fixed `charges` (F = k·q·Q/r², softened at small r, capped) |
| `m` | m | 0.5–4 (1) | hero mass: changes a = F/m for wind and electric forces, NOT free fall (that is the lesson) |

Other level objects: `fluids` (rectangles with density), `charges` (fixed point charges, sign and
size), `winds` (rect zones with a constant force), `movers` (kinematic platforms moving along a
path), `buttons` + `doors` (a button pressed by the hero or by a `crate` opens a door), `crates`
(dynamic circles or boxes approximated by circles, affected by the same variables when flagged
`shared:true`), `pickups` (up to 3), `exit` (rectangle), `ink` hazards (segments/blobs, deadly),
`checkpoint` not needed.

Determinism: same level + same sequence of `setVar` calls at the same step indices ⇒ identical
state. No `Math.random` in the engine. This is what makes headless solvability tests possible.

Death: touching ink, leaving the level bounds by more than 200 px. Win: hero centre inside `exit`
and speed below 900 px/s (so it cannot just fly through at absurd speed — tune so it feels fair).

## 5. Level data (`FNP.LEVELS`)

```js
FNP.LEVELS = { chapters: [ { id:"gravity", titleKey:"ch.gravity", formula:"F = m·g", levels:[ level, ... ] }, ... ] };
level = {
  id:"g1", nameKey:"lv.g1.name", hintKey:"lv.g1.hint",        // short hint shown on the page margin
  formula:"F = m · g⃗",                                        // shown at the top; variable symbols are highlighted
  vars:[ {name:"gAngle", min:0, max:360, step:15, value:90, wrap:true}, ... ],   // 1 or 2 controllable variables (max 3 in the finale)
  fixed:{ e:0.3, mu:0.4 },                                     // values of the variables the player cannot change
  hero:{x,y,r:18}, exit:{x,y,w,h}, pickups:[{x,y}], walls:[{pts:[[x,y],...], closed?:bool, bouncy?:bool, ice?:bool, ink?:bool}],
  fluids:[{x,y,w,h,density:1}], charges:[{x,y,q}], winds:[{x,y,w,h,fx,fy}], movers:[...], buttons:[...], doors:[...], crates:[...],
  par:{ time:20 }                                              // seconds for the top grade
}
```

Chapters (target 15–18 levels total, difficulty ramps inside each chapter; the first level of a
chapter is a 20-second tutorial that cannot be failed easily):

1. **Тяготение** — `gAngle` (rotate gravity), later `gMag`.
2. **Упругость** — `e`: bounce over walls, or kill the bounce to land on a small ledge.
3. **Трение** — `mu`: slide down ice slopes or grip them; timing puzzles.
4. **Сила Архимеда** — `rho`: sink, float, hover through underwater tunnels.
5. **Закон Кулона** — `q` (and `m`): be attracted or repelled by fixed charges, slingshot round them.
6. **Контрольная работа** — finale: 2–3 variables together.

Grades per level: «5» = finished + all 3 pickups + under par time; «4» = finished + (all pickups or
under par); «3» = finished. Shown as a red-pen grade on the page. The contents page shows the
chapter average ("оценка за четверть").

## 6. Rendering (`FNP.Render`)

Notebook look, everything procedural (no image files):
- Paper background: off-white with a 5 mm square grid in pale blue, a red margin line, slight paper
  noise; a second "dark mode" is NOT needed.
- All geometry is drawn as hand-drawn pencil/pen strokes: each line is drawn 2 times with small
  seeded jitter (stable per object, does not shimmer every frame; a slow "boil" at ~6 fps is allowed).
- Дельта: a ball with a face (two dots, a line mouth that changes with speed/danger), a small Δ on it;
  squash and stretch on impact; pencil-dust trail.
- Force arrows on Дельта: coloured hand-drawn arrows with labels (m·g blue, N green, F_A teal,
  F_эл purple, Fтр orange), length ∝ force with a soft cap. Toggle with key `V`, on by default.
- Water = blue hatching; charges = circled + / −; ink = red blots and red-pen scribbles; exit = a
  boxed "= ?" that turns into the grade; pickups = small red «5».
- Formula at the top in a handwriting-like font stack (no web fonts: use
  `"Segoe Print","Comic Sans MS","Bradley Hand","Marker Felt",cursive`), the controllable variables
  underlined and coloured, their current values shown next to sliders.
- Particles: pencil dust on bounce, splashes, sparks near charges, confetti of eraser crumbs on win.
- Screen transitions: a page turn (simple wipe is acceptable).

## 7. Audio (`FNP.Audio`)

All sound synthesised with WebAudio at run time (no audio files). AudioContext is created/resumed
on the first user gesture. API:

```js
FNP.Audio.init();                 // safe to call many times; no-op if WebAudio is missing
FNP.Audio.unlock();               // call from a user gesture
FNP.Audio.sfx(name, {strength?: 0..1, pitch?: number, pan?: -1..1});
   // names: "bounce","roll","pickup","win","die","splash","zap","switch","click","varUp","varDown","page","grade"
FNP.Audio.music(mode);            // "title" | "play" | "result" | "off" — a calm generative loop, changes smoothly
FNP.Audio.setVolume({master?, sfx?, music?});   // 0..1, persisted by the caller
FNP.Audio.setVarTone(name, value01);            // optional: a soft continuous tone while a variable is being changed
```

## 8. Controls

- Variable 1: `A`/`D` or `←`/`→`. Variable 2: `W`/`S` or `↑`/`↓`. Variable 3 (finale): `Q`/`E`.
  Holding a key repeats. Mouse/touch: drag the on-screen sliders (or the gravity dial).
- `R` restart level, `Esc`/`P` pause, `V` toggle force arrows, `M` mute, `Enter`/`Space` confirm.
- Everything is reachable with the mouse alone and with the keyboard alone. Touch works.

## 9. Quality bar

- Runs at 60 fps on an ordinary school laptop; no memory growth over 10 minutes.
- No console errors. No external network requests. Works in Chrome, Edge, Firefox.
- Text in Russian by default, with Kazakh and English switchable; all strings via `FNP.t`.
- Content suitable for school: no violence beyond a ball splatting into ink.
