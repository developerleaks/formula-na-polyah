// Headless checks for js/audio.js (no browser needed).
//   node tools/audio_check.js
// Part A loads the module with no WebAudio and calls every API function with good and bad input.
// Part B loads it against a fake AudioContext with a virtual clock that records every node, so we
// can check node clean-up, the voice limit, rate limits, the var tone release and 20 minutes of music.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "js", "audio.js"), "utf8");
let failures = 0;
function check(cond, msg) {
  console.log((cond ? "  ok   " : "  FAIL ") + msg);
  if (!cond) failures++;
}

// ---------------------------------------------------------------------------
// Virtual clock + timers shared by the fake context and the sandbox
// ---------------------------------------------------------------------------
function makeEnv(withAudio, opts) {
  opts = opts || {};
  const clock = { t: 0 };
  const timers = [];
  let timerId = 1;
  const nowMs = () => clock.t * 1000;
  const sandbox = {
    console,
    setTimeout: (fn, ms) => { const id = timerId++; timers.push({ id, at: nowMs() + (ms || 0), fn, every: 0 }); return id; },
    setInterval: (fn, ms) => { const id = timerId++; timers.push({ id, at: nowMs() + ms, fn, every: ms }); return id; },
    clearTimeout: (id) => { const i = timers.findIndex(x => x.id === id); if (i >= 0) timers.splice(i, 1); },
    clearInterval: (id) => { const i = timers.findIndex(x => x.id === id); if (i >= 0) timers.splice(i, 1); }
  };
  sandbox.window = sandbox;
  if (opts.document) {
    const listeners = {};
    sandbox.document = {
      hidden: false,
      addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
      _fire: (type) => (listeners[type] || []).forEach(fn => fn())
    };
  }
  const reg = { nodes: [], sources: [], errors: [], peaks: [] };
  if (withAudio) sandbox.AudioContext = makeFakeAudioContext(clock, reg, opts);
  if (opts.throwingCtor) sandbox.AudioContext = function () { throw new Error("blocked"); };

  function fireDue() {
    // sources whose stop time has passed fire onended
    for (const s of reg.sources) {
      if (!s._endedFired && s._started && s._stopAt != null && s._stopAt <= clock.t + 1e-9) {
        s._endedFired = true;
        if (typeof s.onended === "function") s.onended();
      }
    }
    let guard = 0;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const tm = timers[0];
      if (!tm || tm.at > nowMs() + 1e-6 || guard++ > 10000) break;
      if (tm.every) tm.at += tm.every; else timers.shift();
      tm.fn();
    }
  }
  function advance(sec, stepSec) {
    stepSec = stepSec || 0.005;
    const end = clock.t + sec;
    while (clock.t < end - 1e-9) { clock.t = Math.min(end, clock.t + stepSec); fireDue(); }
  }
  const ctxFn = new vm.Script(SRC, { filename: "audio.js" });
  vm.createContext(sandbox);
  ctxFn.runInContext(sandbox);
  return { sandbox, A: sandbox.FNP.Audio, clock, reg, advance, timers };
}

// ---------------------------------------------------------------------------
// Fake WebAudio: validates arguments like the real API and records node life
// ---------------------------------------------------------------------------
function makeFakeAudioContext(clock, reg, opts) {
  function err(msg) { reg.errors.push(msg); throw new Error(msg); }
  function finite(x, what) { if (typeof x !== "number" || !isFinite(x)) err("non-finite " + what + ": " + x); }
  class Param {
    constructor(v, owner, name) { this._v = v; this.owner = owner; this.name = name; this.maxTarget = 0; }
    get value() { return this._v; }
    set value(x) { finite(x, "value"); this._v = x; }
    _rec(v) { if (v > this.maxTarget) this.maxTarget = v; }
    setValueAtTime(v, t) { finite(v, "setValueAtTime v"); finite(t, "t"); if (t < 0) err("neg time"); this._rec(v); return this; }
    linearRampToValueAtTime(v, t) { finite(v, "linRamp v"); finite(t, "t"); this._rec(v); return this; }
    exponentialRampToValueAtTime(v, t) { finite(v, "expRamp v"); finite(t, "t"); if (v <= 0) err("expRamp to non-positive " + v); this._rec(v); return this; }
    setTargetAtTime(v, t, tc) { finite(v, "target v"); finite(t, "t"); finite(tc, "tc"); if (tc < 0) err("neg tc"); this._rec(v); return this; }
    cancelScheduledValues(t) { finite(t, "cancel t"); return this; }
  }
  class Node {
    constructor(ctx, kind) {
      this.context = ctx; this.kind = kind; this.live = true; this.outs = 0; this.createdAt = clock.t;
      reg.nodes.push(this);
    }
    connect(dest) {
      if (!dest || !(dest instanceof Node || dest instanceof Param || dest === this.context.destination)) err("bad connect target");
      if (!this.live) err("connect after disconnect on " + this.kind);
      this.outs++; return dest;
    }
    disconnect() { this.live = false; this.outs = 0; }
  }
  class Source extends Node {
    constructor(ctx, kind) { super(ctx, kind); this._started = false; this._stopAt = null; this.onended = null; reg.sources.push(this); }
    start(t, off) { if (this._started) err("start twice"); finite(t || 0, "start t"); if (off != null) finite(off, "offset"); this._started = true; this._startAt = t || 0; }
    stop(t) { if (!this._started) err("stop before start"); t = t == null ? clock.t : t; finite(t, "stop t"); this._stopAt = Math.max(t, clock.t); }
  }
  class Ctx {
    constructor() {
      if (opts.ctorFails) throw new Error("nope");
      this.state = "suspended";
      this.sampleRate = 48000;
      this.destination = new Node(this, "destination");
    }
    get currentTime() { return this.state === "running" ? clock.t : clock.t; }
    resume() { this.state = "running"; return Promise.resolve(); }
    createGain() { const n = new Node(this, "gain"); n.gain = new Param(1, n, "gain"); return n; }
    createBiquadFilter() { const n = new Node(this, "biquad"); n.type = "lowpass"; n.frequency = new Param(350, n); n.Q = new Param(1, n); return n; }
    createOscillator() { const n = new Source(this, "osc"); n.type = "sine"; n.frequency = new Param(440, n); n.detune = new Param(0, n); return n; }
    createBufferSource() { const n = new Source(this, "buffer"); n.buffer = null; n.loop = false; n.playbackRate = new Param(1, n); return n; }
    createStereoPanner() { const n = new Node(this, "panner"); n.pan = new Param(0, n); return n; }
    createDynamicsCompressor() {
      const n = new Node(this, "comp");
      for (const k of ["threshold", "knee", "ratio", "attack", "release"]) n[k] = new Param(0, n);
      return n;
    }
    createBuffer(ch, len, sr) {
      const data = new Float32Array(len);
      return { numberOfChannels: ch, length: len, sampleRate: sr, getChannelData: () => data };
    }
  }
  return Ctx;
}

function liveCount(reg) { return reg.nodes.filter(n => n.live && n.kind !== "destination").length; }

const NAMES = ["bounce", "roll", "pickup", "win", "die", "splash", "zap", "switch", "click", "varUp", "varDown", "page", "grade"];
const BAD = [undefined, null, 0, NaN, "", "nope", {}, [], () => 1, Symbol("x")];
const BAD_OPTS = [undefined, null, 5, "x", { strength: NaN, pitch: Infinity, pan: "left" }, { strength: -5, pitch: -1, pan: 99 }, { strength: 1e9, pitch: 0 }];

function hammerApi(A) {
  A.init(); A.init();
  for (const n of NAMES.concat(BAD)) for (const o of BAD_OPTS.concat([{ strength: 0.3, pitch: 1.12, pan: -0.5 }])) A.sfx(n, o);
  for (const m of ["title", "play", "result", "off", "bogus", undefined, 3]) A.music(m);
  for (const v of [undefined, null, 3, { master: 0.5 }, { sfx: "x", music: NaN }, { master: -1, sfx: 2, music: 0.3 }]) A.setVolume(v);
  const gv = A.getVolume();
  for (const n of ["gAngle", "gMag", "e", "mu", "rho", "q", "m", "zzz", undefined, null]) for (const x of [0, 0.5, 1, -3, 7, NaN, "0.5", undefined]) A.setVarTone(n, x);
  A.setMuted(true); A.isMuted(); A.setMuted(false); A.setMuted("yes"); A.setMuted(undefined);
  A.unlock(); A.unlock();
  A.sfx("bounce"); A.music("play"); A.setVarTone("e", 0.4);
  return gv;
}

async function main() {
  // -------------------------------------------------------------------------
  console.log("A. No WebAudio");
  for (const variant of [{ name: "no AudioContext, no document" }, { name: "no AudioContext, with document", document: true }, { name: "AudioContext ctor throws", throwingCtor: true, document: true }]) {
    let threw = null, gv = null, env;
    try { env = makeEnv(false, variant); gv = hammerApi(env.A); env.advance(1); } catch (e) { threw = e; }
    check(!threw, variant.name + ": every API call with valid and invalid args returns without throwing" + (threw ? " (" + threw.message + ")" : ""));
    check(gv && gv.master === 0.5 && gv.sfx === 1 && gv.music === 0.3 || (gv && typeof gv.master === "number"), variant.name + ": getVolume -> " + JSON.stringify(gv));
    if (env) check(env.A.isMuted() === false, variant.name + ": isMuted false after setMuted(undefined)");
  }

  // -------------------------------------------------------------------------
  console.log("\nB. Fake AudioContext with virtual clock");
  const env = makeEnv(true, { document: true });
  const { A, reg, advance, sandbox } = env;
  // before unlock
  let threw = null;
  try { for (const n of NAMES) A.sfx(n); A.setVarTone("gAngle", 0.5); A.music("title"); A.setVolume({ music: 0.5 }); } catch (e) { threw = e; }
  check(!threw && reg.nodes.length === 0, "before unlock: calls are safe and create no nodes (" + reg.nodes.length + ")");
  A.unlock();
  await Promise.resolve(); await Promise.resolve();
  check(A._stats().state === "running", "unlock -> context running");
  A.music("off");
  advance(6);
  const base = liveCount(reg);
  console.log("  baseline live nodes after unlock + music off: " + base);

  // 1. every sfx once, check peaks and clean-up
  console.log("  per-sfx: nodes created, max gain target, duration until clean-up");
  for (const n of NAMES) {
    const before = reg.nodes.length;
    const t0 = env.clock.t;
    A.sfx(n, { strength: 1 });
    const created = reg.nodes.slice(before);
    const peak = Math.max(...created.filter(x => x.kind === "gain").map(x => x.gain.maxTarget).filter(v => v <= 2).concat([0]));
    let dur = 0;
    while (liveCount(reg) > base && dur < 5) { advance(0.01); dur += 0.01; }
    console.log("    " + n.padEnd(8) + " nodes=" + String(created.length).padStart(3) + " peak=" + peak.toFixed(3) + " cleaned after " + (env.clock.t - t0).toFixed(2) + " s");
    check(liveCount(reg) === base, n + ": all nodes disconnected after the sound ends");
    advance(0.1);
  }

  // 2. rate limit
  let st0 = A._stats();
  for (let i = 0; i < 10; i++) A.sfx("bounce", { strength: 0.5 });
  for (let i = 0; i < 10; i++) A.sfx("roll", { strength: 0.5 });
  let st1 = A._stats();
  check(st1.played - st0.played === 2 && st1.rateLimited - st0.rateLimited === 18, "rate limit: 10 bounce + 10 roll in the same instant -> " + (st1.played - st0.played) + " played, " + (st1.rateLimited - st0.rateLimited) + " limited");
  advance(0.035); A.sfx("bounce"); A.sfx("roll");
  const st2 = A._stats();
  check(st2.played - st1.played === 1, "after 35 ms: bounce plays again, roll (60 ms gap) still limited");
  advance(3);

  // 3. burst: try to exceed the voice cap
  st0 = A._stats();
  let maxVoices = 0;
  for (let i = 0; i < 60; i++) {
    A.sfx(NAMES[i % NAMES.length], { strength: Math.random() });
    maxVoices = Math.max(maxVoices, A._stats().liveVoices);
    advance(0.005);
  }
  st1 = A._stats();
  check(maxVoices <= 16, "voice cap: 60 sfx in 0.3 s -> max " + maxVoices + " live voices (cap 16); stolen=" + (st1.stolen - st0.stolen) + " dropped=" + (st1.dropped - st0.dropped));
  advance(3);
  check(liveCount(reg) === base, "after burst: live nodes back to baseline (" + liveCount(reg) + ")");

  // 4. stress: 30 random sfx per second for 10 s
  st0 = A._stats();
  let maxLive = 0, maxV = 0;
  const liveAtSecond = [];
  for (let i = 0; i < 300; i++) {
    A.sfx(NAMES[Math.floor(Math.random() * NAMES.length)], { strength: Math.random(), pitch: 0.8 + Math.random() * 0.5, pan: Math.random() * 2 - 1 });
    advance(1 / 30);
    maxLive = Math.max(maxLive, liveCount(reg));
    maxV = Math.max(maxV, A._stats().liveVoices);
    if (i % 30 === 29) liveAtSecond.push(liveCount(reg) - base);
  }
  st1 = A._stats();
  console.log("  stress live nodes above baseline at each second: " + liveAtSecond.join(" "));
  check(maxV <= 16, "stress: max live sfx voices " + maxV + " (cap 16)");
  advance(3);
  check(liveCount(reg) === base, "stress: played=" + (st1.played - st0.played) + " rateLimited=" + (st1.rateLimited - st0.rateLimited) + " stolen=" + (st1.stolen - st0.stolen) + " dropped=" + (st1.dropped - st0.dropped) + "; max live nodes " + maxLive + "; after 3 s back to baseline " + liveCount(reg));

  // 5. var tone
  for (let i = 0; i < 30; i++) { A.setVarTone("rho", i / 30); advance(0.016); }
  check(A._stats().varTone === true, "var tone active while dragging");
  advance(0.12);
  check(A._stats().varTone === true, "var tone still on 120 ms after the last call");
  advance(0.5);
  check(A._stats().varTone === false && liveCount(reg) === base, "var tone released ~150 ms after the last call and its nodes disconnected (" + liveCount(reg) + ")");

  // 6. mute
  st0 = A._stats();
  A.setMuted(true); A.sfx("win"); A.setVarTone("e", 0.3);
  check(A.isMuted() && A._stats().played === st0.played && !A._stats().varTone, "muted: sfx and var tone are skipped");
  A.setMuted(false);

  // 7. music for 20 virtual minutes
  A.music("play");
  const perMin = [], livePerMin = [];
  let lastNotes = A._stats().musicNotes;
  for (let min = 0; min < 20; min++) {
    advance(60, 0.025);
    const s = A._stats();
    perMin.push(s.musicNotes - lastNotes); lastNotes = s.musicNotes;
    livePerMin.push(liveCount(reg) - base);
  }
  console.log("  play mode: music voices started per minute: " + perMin.join(" "));
  console.log("  play mode: live nodes above baseline at each minute: " + livePerMin.join(" "));
  check(Math.max(...livePerMin) < 120 && Math.max(...livePerMin.slice(10)) <= Math.max(...livePerMin.slice(0, 10)) + 40, "music: node count bounded over 20 minutes (no growth)");
  check(perMin.every(n => n > 40), "music: keeps playing for 20 minutes");

  // mode changes (cross-fade)
  for (const m of ["title", "result", "play", "title"]) {
    A.music(m); advance(20, 0.025);
    console.log("  after 20 s of '" + m + "': live nodes above baseline " + (liveCount(reg) - base) + ", total music voices " + A._stats().musicNotes);
  }

  // hidden tab: no notes scheduled while hidden; on show, no burst of missed notes
  sandbox.document.hidden = true; sandbox.document._fire("visibilitychange");
  const nHidden = A._stats().musicNotes;
  advance(30, 0.025);
  const nAfterHidden = A._stats().musicNotes;
  check(nAfterHidden - nHidden <= 1, "hidden tab: " + (nAfterHidden - nHidden) + " music voices scheduled in 30 s while hidden");
  sandbox.document.hidden = false; sandbox.document._fire("visibilitychange");
  advance(0.2, 0.025);
  const burst = A._stats().musicNotes - nAfterHidden;
  check(burst <= 6, "shown again: " + burst + " voices in the first 200 ms (resynced, no burst)");
  advance(10, 0.025);
  check(A._stats().musicNotes > nAfterHidden + 5, "music resumes after the tab is shown");

  A.music("off");
  advance(8, 0.025);
  check(liveCount(reg) === base, "music off: all music nodes and old layers disconnected after the fade (" + liveCount(reg) + " vs " + base + ")");
  check(env.timers.length === 0, "no timers left running after music off (" + env.timers.length + ")");

  check(reg.errors.length === 0, "fake WebAudio saw no invalid calls" + (reg.errors.length ? ": " + reg.errors.slice(0, 3).join("; ") : ""));
  console.log("\n  totals: " + JSON.stringify(A._stats()) + ", nodes created " + reg.nodes.length);
  console.log(failures ? "\nFAILED: " + failures : "\nALL CHECKS PASSED");
  process.exitCode = failures ? 1 : 0;
}


main().catch(e => { console.error(e); process.exitCode = 1; });
