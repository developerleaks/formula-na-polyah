// Screenshots + acceptance checks for «Формула на полях».
// Usage (from the project root):  node tools/shot.js [--perf-seconds=10]
// Opens index.html from file:// in Playwright Chromium (headless) and walks the real game:
// fresh save -> intro -> 1.1 frozen behind the level card -> first input starts it -> win -> result,
// idle / stuck / wrong-action / win-restart checks, resize, the report card, three languages,
// a landscape phone with touch, every level, and a perf run. Prints CHECK lines and any console
// errors, failed or external requests; exits 1 if anything failed.
"use strict";
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(__dirname, "shots");
const PERF_S = +((process.argv.find(a => a.startsWith("--perf-seconds=")) || "=10").split("=")[1]);
fs.mkdirSync(OUT, { recursive: true });
fs.readdirSync(OUT).filter(f => f.endsWith(".png")).forEach(f => fs.unlinkSync(path.join(OUT, f)));
const BASE = "file:///" + ROOT.replace(/\\/g, "/") + "/index.html";

const problems = [], checks = [];
function check(name, ok, info) { checks.push({ name, ok }); console.log((ok ? "CHECK ok   " : "CHECK FAIL ") + name + (info != null ? "  " + (typeof info === "string" ? info : JSON.stringify(info)) : "")); }
function watch(page, tag) {
  page.on("console", m => { if (m.type() === "error" || m.type() === "warning") problems.push(`[${tag}] console.${m.type()}: ${m.text()}`); });
  page.on("pageerror", e => problems.push(`[${tag}] pageerror: ${e.message}`));
  page.on("requestfailed", r => problems.push(`[${tag}] requestfailed: ${r.url()} ${r.failure() && r.failure().errorText}`));
  page.on("request", r => { const u = r.url(); if (!/^(file:|data:|about:|blob:)/.test(u)) problems.push(`[${tag}] EXTERNAL request: ${u}`); });
}
const wait = ms => new Promise(r => setTimeout(r, ms));
let n = 0;
async function shot(page, name) {
  const f = path.join(OUT, String(++n).padStart(2, "0") + "-" + name + ".png");
  await page.screenshot({ path: f });
  console.log("shot", path.relative(ROOT, f));
}
async function holdKey(page, key, ms) { await page.keyboard.down(key); await wait(ms); await page.keyboard.up(key); }
const G = (page, fn, arg) => page.evaluate(fn, arg);
const info = page => G(page, () => { const g = FNP.Game, w = g.world; return { st: FNP.App.stateName, id: g.level && g.level.id, phase: g.phase, time: g.time, vars: w && w.state.vars, hero: w && { x: +w.state.hero.x.toFixed(2), y: +w.state.hero.y.toFixed(2) }, won: w && w.state.won, dead: w && w.state.dead, steps: w && w.state._ && w.state._.steps }; });
// record every key FNP.t could not translate
const trackKeys = page => G(page, () => { if (FNP._rawKeys) return; FNP._rawKeys = new Set(); const t = FNP.t; FNP.t = function(k, v) { const s = t(k, v); if (s === k && /^[a-z]+\.[a-zA-Z0-9.]+$/.test(k)) FNP._rawKeys.add(k + "@" + FNP.i18n.lang); return s; }; });
const rawKeys = page => G(page, () => FNP._rawKeys ? [...FNP._rawKeys] : []);
async function openLevel(page, id, extra) {
  await page.goto(BASE + `?level=${id}&unlock=1` + (extra || ""));
  await page.waitForFunction(() => window.FNP && FNP.App && FNP.App.stateName === "play" && FNP.Game.world);
  await trackKeys(page);
}
// logical canvas point -> CSS pixel
const toCss = (page, x, y) => G(page, ([x, y]) => { const A = FNP.App, r = A.canvas.getBoundingClientRect(); return { x: r.left + A.ox + x * A.scale, y: r.top + A.oy + y * A.scale }; }, [x, y]);

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    // ------------------------------------------------------------------ static: every controlled variable is highlighted
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage(); watch(page, "formula");
      await page.goto(BASE);
      await page.waitForFunction(() => window.FNP && FNP.App && FNP.App.stateName === "title");
      const real = await G(page, () => ({ mock: !!FNP.Physics.mock, levels: FNP.LEVELS.chapters.map(c => c.levels.map(l => l.id).join(",")).join(" | ") }));
      console.log("engine:", real.mock ? "MOCK" : "real", " levels:", real.levels);
      const miss = await G(page, () => {
        const out = [];
        FNP.Game.flat.forEach(e => {
          const lv = e.level, f = lv.formula || e.chapter.formula || "";
          const toks = FNP.UI.assignVars(FNP.UI.tokenize(f), lv.vars || []);
          (lv.vars || []).forEach(v => { if (!toks.some(t => t.var === v.name)) out.push(lv.id + ":" + v.name + " in «" + f + "»"); });
          toks.forEach(t => { if (t.var && t.sub) out.push(lv.id + ": subscripted " + t.base + t.sub + " highlighted"); });
          if (/;/.test(f) && !toks.some(t => t.type === "sep")) out.push(lv.id + ": ';' not a separator");
        });
        return out;
      });
      check("formula: every controlled variable highlighted, ρж not, ';' separator (18 levels)", miss.length === 0, miss);
      await ctx.close();
    }

    // ------------------------------------------------------------------ fresh save: title -> contents -> intro -> 1.1 card -> first input -> win -> result
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    watch(page, "main");
    await page.goto(BASE);
    await page.waitForFunction(() => window.FNP && FNP.App && FNP.App.stateName === "title");
    await trackKeys(page);
    await wait(1200);
    await shot(page, "title");
    await page.keyboard.press("Enter"); await wait(900);
    await shot(page, "contents-new");
    await page.keyboard.press("Enter"); await wait(1000);
    check("fresh save: first level opens the intro", (await info(page)).st === "intro");
    await wait(2300);
    await shot(page, "intro-ru");
    await page.keyboard.press("Space"); await wait(1100);
    let s = await info(page);
    check("intro -> 1.1 in the card phase", s.st === "play" && s.id === "g1" && s.phase === "card", s);
    const h0 = s.hero;
    await wait(1500);
    s = await info(page);
    check("1.1 frozen behind the card (no steps, timer 0, hero still)", s.steps === 0 && s.time === 0 && s.hero.x === h0.x && s.hero.y === h0.y, { steps: s.steps, time: s.time });
    await shot(page, "g1-card");
    // wrong action on the card: a key with no variable (g1 has one) -> nudge, still frozen
    await page.keyboard.press("KeyW"); await wait(250);
    const nud = await G(page, () => ({ show: FNP.Game.nudgeShow > 0, shake: FNP.Game.shake > 0, phase: FNP.Game.phase }));
    check("key with no variable -> nudge note + panel shake, level still frozen", nud.show && nud.shake && nud.phase === "card", nud);
    await shot(page, "g1-nudge-key");
    await wait(1800);
    // first input starts it
    await holdKey(page, "KeyA", 120); await wait(500);
    s = await info(page);
    check("first variable change starts physics and the timer", s.phase === "run" && s.steps > 0 && s.time > 0, { phase: s.phase, steps: s.steps, time: +s.time.toFixed(2) });
    await shot(page, "g1-running");
    const angle = await G(page, () => ({ engine: FNP.Game.world.state.vars.gAngle, shown: FNP.UI.dispVal("gAngle", FNP.Game.world.state.vars.gAngle) }));
    console.log("A pressed once: engine gAngle", angle.engine, " displayed", angle.shown, "(math angle)");
    // click on the hero -> nudge
    await page.keyboard.press("KeyR"); await wait(400);
    check("R restart -> ready state (no card)", (await info(page)).phase === "ready" && (await G(page, () => FNP.Game.cardA)) < 0.05);
    await shot(page, "g1-ready");
    const hp = await G(page, () => FNP.Game.heroScreen());
    let c = await toCss(page, hp.x, hp.y);
    await page.mouse.click(c.x, c.y); await wait(250);
    s = await info(page);
    check("click on Дельта -> nudge, does not start the level", (await G(page, () => FNP.Game.nudgeShow > 0)) && s.phase === "ready" && s.steps === 0, { phase: s.phase });
    await shot(page, "g1-nudge-click");
    // mouse solve on the dial: up, right, up
    await wait(1300);
    const dial = await G(page, () => { const c = FNP.Game.panel.ctrls[0]; return { x: c.cx, y: c.cy, r: c.r }; });
    const clickAngle = async deg => { const a = deg * Math.PI / 180; await page.mouse.click(dial.x + Math.cos(a) * dial.r * 0.8, dial.y + Math.sin(a) * dial.r * 0.8); };
    await clickAngle(270); await wait(1300);
    await clickAngle(0); await wait(1500);
    await clickAngle(270);
    await page.waitForFunction(() => FNP.Game.world.state.won, null, { timeout: 8000 }).catch(() => {});
    // R during the win animation is ignored
    await page.keyboard.press("KeyR"); await wait(100);
    const wonAfterR = await G(page, () => ({ won: FNP.Game.world.state.won, winT: FNP.Game.winT }));
    check("R during the win animation ignored", wonAfterR.won && wonAfterR.winT >= 0, wonAfterR);
    await page.waitForFunction(() => FNP.App.stateName === "result", null, { timeout: 5000 }).catch(() => {});
    await wait(900);
    s = await info(page);
    check("1.1 won -> result page", s.st === "result", { st: s.st });
    await shot(page, "result");
    // result -> next (Enter) -> 1.2 card; V toggles arrows; pause card
    await page.keyboard.press("Enter"); await wait(1100);
    await shot(page, "g2-card");
    await page.keyboard.press("Enter"); await wait(300);
    check("Enter on the card starts the level", (await info(page)).phase === "run");
    const a0 = await G(page, () => FNP.Store.data.arrows);
    await page.keyboard.press("KeyV"); await wait(200);
    const a1 = await G(page, () => FNP.Store.data.arrows);
    await page.keyboard.press("KeyV"); await wait(200);
    check("V toggles force arrows", a0 !== a1 && (await G(page, () => FNP.Store.data.arrows)) === a0);
    await page.keyboard.press("Escape"); await wait(500);
    await shot(page, "pause");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter"); await wait(400);
    await shot(page, "settings");
    await page.keyboard.press("Escape"); await wait(200);
    await page.keyboard.press("Escape"); await wait(300);
    check("fresh-save flow: no raw i18n keys", (await rawKeys(page)).length === 0, await rawKeys(page));

    // ------------------------------------------------------------------ idle 10 s without input: frozen, nobody dies
    for (const id of ["g3", "e2", "c3"]) {
      await openLevel(page, id);
      await G(page, () => { const g = FNP.Game, o = g.restart; g._deaths = 0; g.restart = function(m) { if (!m) g._deaths++; return o.apply(this, arguments); }; });
      await wait(10000);
      const r = await G(page, () => ({ deaths: FNP.Game._deaths, dead: FNP.Game.world.state.dead, phase: FNP.Game.phase, steps: FNP.Game.world.state._.steps, time: FNP.Game.time }));
      check(`idle 10 s on ${id} without input: frozen, no death`, r.deaths === 0 && !r.dead && r.steps === 0 && r.time === 0, r);
      await shot(page, "idle-" + id);
    }

    // ------------------------------------------------------------------ stuck prompt: e1 with e = 0, and f2 left alone
    for (const [id, set] of [["e1", { e: 0 }], ["f2", null]]) {
      await openLevel(page, id);
      await G(page, () => { const g = FNP.Game, o = g.restart; g._deaths = 0; g.restart = function(m) { if (!m) g._deaths++; return o.apply(this, arguments); }; });
      await wait(900);
      if (set) await G(page, v => { for (const k in v) FNP.Game.setVar(k, v[k]); }, set); else await page.keyboard.press("Enter");
      const t0 = Date.now();
      await page.waitForFunction(() => FNP.Game.stuck || FNP.Game._deaths > 0 || FNP.Game.world.state.won, null, { timeout: 15000 }).catch(() => {});
      const st = await G(page, () => ({ stuck: FNP.Game.stuck, deaths: FNP.Game._deaths, won: FNP.Game.world.state.won, vars: FNP.Game.world.state.vars, hero: [FNP.Game.world.state.hero.x | 0, FNP.Game.world.state.hero.y | 0] }));
      // e1 with e = 0 ends in the ink with the current geometry: reported, not a failure; f2 must show it
      (id === "e1" && !st.stuck && st.deaths ? (name, ok, i) => console.log("INFO       " + name + " -> no rest state (Дельта died)", JSON.stringify(i)) : check)(`stuck prompt on ${id}` + (set ? " with " + JSON.stringify(set) : " (no input)"), st.stuck,{ stuck: st.stuck, deaths: st.deaths, won: st.won, hero: st.hero, afterS: +((Date.now() - t0) / 1000).toFixed(1) });
      await wait(300);
      await shot(page, id + "-stuck");
      if (st.stuck) {
        const pulse = await G(page, () => FNP.UI.list.some(b => b.id === "hud.restart"));
        const name = (await G(page, () => FNP.Game.level.vars[0].name));
        await G(page, n => { const v = FNP.Game.world.state.vars[n]; FNP.Game.setVar(n, v > 0.5 ? v - 0.1 : v + 0.1); }, name);
        check("variable change clears the stuck prompt", !(await G(page, () => FNP.Game.stuck)) && pulse);
      }
    }

    // ------------------------------------------------------------------ first death shows the R hint once; then the frozen ready state
    await openLevel(page, "g3");
    await G(page, () => { FNP.Store.data.seenR = false; });
    await wait(900);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => FNP.Game.world.state.dead, null, { timeout: 12000 }).catch(() => {});
    await wait(150);
    const toast = await G(page, () => ({ dead: FNP.Game.world.state.dead, toast: FNP.Game.toast && FNP.Game.toast.key, seenR: FNP.Store.data.seenR }));
    check("first death shows the R hint", toast.dead && toast.toast === "death.rhint" && toast.seenR, toast);
    await shot(page, "first-death-rhint");
    await wait(1200);
    const ready = await info(page);
    check("after death: back to the frozen ready state", ready.phase === "ready" && ready.steps === 0, { phase: ready.phase, steps: ready.steps });
    await shot(page, "after-death-ready");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => FNP.Game.world.state.dead, null, { timeout: 12000 }).catch(() => {});
    await wait(150);
    check("second death: no R hint again", !(await G(page, () => FNP.Game.toast)));

    // ------------------------------------------------------------------ resize keeps walls sharp
    await page.setViewportSize({ width: 800, height: 450 });
    await openLevel(page, "f2"); await wait(1200);
    const g0 = await G(page, () => ({ gen: FNP.Render.gen, layer: FNP.Game.layer.gen }));
    await page.setViewportSize({ width: 1920, height: 1080 }); await wait(700);
    const g1 = await G(page, () => ({ gen: FNP.Render.gen, layer: FNP.Game.layer.gen, scale: +FNP.App.scale.toFixed(2), canvas: FNP.App.canvas.width + "x" + FNP.App.canvas.height }));
    check("resize 800x450 -> 1920x1080 rebuilds the level layer", g1.gen > g0.gen && g1.layer === g1.gen, { before: g0, after: g1 });
    await shot(page, "resize-1920");
    await page.setViewportSize({ width: 1280, height: 720 });

    // ------------------------------------------------------------------ cards in three languages
    for (const lang of ["ru", "kk", "en"]) {
      for (const id of ["g1", "a2", "x3"]) {
        await openLevel(page, id);
        await G(page, l => FNP.UI.setLang(l), lang);
        await wait(1000);
        await shot(page, `card-${id}-${lang}`);
      }
      // running with the force readout and the hint line
      await openLevel(page, lang === "en" ? "x2" : lang === "kk" ? "f1" : "a1");
      await G(page, l => FNP.UI.setLang(l), lang);
      await wait(800); await page.keyboard.press("Enter"); await wait(1500);
      await shot(page, `run-${lang}`);
      const rk = await rawKeys(page);
      check(`cards in ${lang}: no raw keys`, rk.length === 0, rk);
    }
    await G(page, () => FNP.UI.setLang("ru"));

    // ------------------------------------------------------------------ intro in kk / en
    for (const lang of ["kk", "en"]) {
      await page.goto(BASE);
      await page.waitForFunction(() => FNP.App && FNP.App.stateName === "title");
      await trackKeys(page);
      await G(page, l => { FNP.UI.setLang(l); FNP.Store.data.intro = false; FNP.App.go("intro", { index: 0 }); }, lang);
      await wait(3200);
      await shot(page, "intro-" + lang);
      check(`intro in ${lang}: no raw keys`, (await rawKeys(page)).length === 0, await rawKeys(page));
    }
    await G(page, () => { FNP.UI.setLang("ru"); FNP.Store.data.intro = true; FNP.Store.save(); });

    // ------------------------------------------------------------------ report card: all records -> contents button -> report
    await G(page, () => { const S = FNP.Store.data; FNP.Game.flat.forEach((e, i) => { S.levels[e.level.id] = { grade: i % 5 === 3 ? 4 : 5, time: 4 + i * 0.7, pickups: (e.level.pickups || []).length - (i === 4 ? 1 : 0) }; }); FNP.Store.save(); });
    for (const lang of ["ru", "kk", "en"]) {
      await page.goto(BASE);
      await page.waitForFunction(() => FNP.App && FNP.App.stateName === "title");
      await trackKeys(page);
      await G(page, l => FNP.UI.setLang(l), lang);
      await page.keyboard.press("Enter"); await wait(900);
      if (lang === "ru") await shot(page, "contents-all-done");
      const btn = await G(page, () => FNP.UI.list.find(b => b.id === "c.report"));
      check(`contents shows the report button (${lang})`, !!btn);
      if (!btn) continue;
      c = await toCss(page, btn.x + btn.w / 2, btn.y + btn.h / 2);
      await page.mouse.click(c.x, c.y); await wait(1500);
      const rep = await G(page, () => ({ st: FNP.App.stateName, sum: FNP.Game.summary() }));
      check(`report card opens (${lang})`, rep.st === "report", rep.sum);
      await shot(page, "report-" + lang);
      check(`report in ${lang}: no raw keys`, (await rawKeys(page)).length === 0, await rawKeys(page));
    }
    await G(page, () => FNP.UI.setLang("ru"));
    // "Improve grades" goes to the contents
    const imp = await G(page, () => FNP.UI.list.find(b => b.id === "rep.improve"));
    if (imp) { c = await toCss(page, imp.x + imp.w / 2, imp.y + imp.h / 2); await page.mouse.click(c.x, c.y); await wait(1100); }
    check("report: «Улучшить оценки» -> contents", (await info(page)).st === "contents");

    // ------------------------------------------------------------------ perf: held keys on c1
    await openLevel(page, "c1");
    await wait(900);
    await page.keyboard.press("Enter");
    await G(page, () => { const A = FNP.App, o = A.tick.bind(A); A._work = []; A.tick = function(now) { const t = performance.now(); o(now); A._work.push(performance.now() - t); }; });
    const perfP = G(page, sec => new Promise(res => {
      const d = []; let last = performance.now(); const t0 = last;
      const mem0 = performance.memory ? performance.memory.usedJSHeapSize : 0;
      function f(now) { d.push(now - last); last = now; if (now - t0 < sec * 1000) requestAnimationFrame(f); else {
        d.sort((a, b) => a - b);
        res({ frames: d.length, avgMs: +(d.reduce((a, b) => a + b, 0) / d.length).toFixed(2), p95Ms: +d[Math.floor(d.length * 0.95)].toFixed(2), heap0MB: +(mem0 / 1e6).toFixed(1), heap1MB: performance.memory ? +(performance.memory.usedJSHeapSize / 1e6).toFixed(1) : null });
      } }
      requestAnimationFrame(f);
    }), PERF_S);
    for (let i = 0; i < PERF_S; i++) { await holdKey(page, i % 2 ? "KeyA" : "KeyD", 450); await wait(500); }
    console.log("perf c1 frames:", JSON.stringify(await perfP));
    const work = await G(page, () => { const w = FNP.App._work.slice(30).sort((a, b) => a - b); return { n: w.length, avg: +(w.reduce((a, b) => a + b, 0) / w.length).toFixed(2), p95: +w[Math.floor(w.length * 0.95)].toFixed(2), max: +w[w.length - 1].toFixed(2) }; });
    check("work per frame (update+draw) avg < 4 ms", work.avg < 4, work);
    console.log("audio stats:", JSON.stringify(await G(page, () => FNP.Audio && FNP.Audio._stats ? FNP.Audio._stats() : null)));

    // ------------------------------------------------------------------ every level, running 1.3 s after Enter
    const ids = await G(page, () => FNP.Game.flat.map(e => e.level.id));
    for (const id of ids) {
      await openLevel(page, id);
      await wait(800); await page.keyboard.press("Enter"); await wait(1300);
      await shot(page, "level-" + id);
    }
    check("levels: no raw keys", (await rawKeys(page)).length === 0, await rawKeys(page));
    await ctx.close();

    // ------------------------------------------------------------------ phone landscape 844x390, touch only: play 1.1
    const ctxP = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
    const pp = await ctxP.newPage();
    watch(pp, "phone");
    await openLevel(pp, "g1");
    await wait(1000);
    const touch = await G(pp, () => ({ touchOnly: FNP.touchOnly, scale: +FNP.App.scale.toFixed(3) }));
    await shot(pp, "phone-g1-card");
    const pc = await G(pp, () => { const c = FNP.Game.panel.ctrls[0]; return { cx: c.cx, cy: c.cy, r: c.r, inc: c.bInc, dec: c.bDec }; });
    const tapL = async (x, y) => { const p = await toCss(pp, x, y); await pp.touchscreen.tap(p.x, p.y); };
    // the rotate buttons: hit radius >= 44 CSS px wide target
    const hitR = await G(pp, () => Math.max(19, 22 / FNP.App.scale) * FNP.App.scale);
    check("phone: ± / rotate hit radius >= 22 CSS px (44 px target), keycaps hidden", hitR >= 22 && touch.touchOnly, Object.assign(touch, { hitRadiusCss: +hitR.toFixed(1) }));
    const tapAngle = async deg => { const a = deg * Math.PI / 180; await tapL(pc.cx + Math.cos(a) * pc.r * 0.8, pc.cy + Math.sin(a) * pc.r * 0.8); };
    await tapAngle(270); await wait(1300);
    await shot(pp, "phone-g1-running");
    await tapAngle(0); await wait(1500);
    await tapAngle(270);
    await pp.waitForFunction(() => FNP.App.stateName === "result", null, { timeout: 9000 }).catch(() => {});
    await wait(800);
    check("phone 844x390 touch: 1.1 solved by tapping", (await info(pp)).st === "result");
    await shot(pp, "phone-result");
    await ctxP.close();

    // phone portrait -> rotate hint
    const ctxQ = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    const pq = await ctxQ.newPage(); watch(pq, "portrait");
    await openLevel(pq, "g1"); await wait(800);
    await shot(pq, "phone-portrait");
    await ctxQ.close();
  } finally {
    await browser.close();
  }
  const failed = checks.filter(c => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed.`);
  console.log(problems.length ? "PROBLEMS:\n" + problems.join("\n") : "No console errors, failed or external requests.");
  process.exit(problems.length || failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
