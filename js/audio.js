/* «Формула на полях» — FNP.Audio
 * Everything is synthesised with WebAudio at run time; there are no audio files.
 *
 * Graph:
 *   sfx voices ─► panner ─► sfxBus ─┐
 *   var tone ──────────────► sfxBus ─┤
 *   music layers ─► musicHush ─► musicBus ─┴─► master ─► compressor ─► limiter ─► mute ─► destination
 *
 * Rules kept by this file:
 *   - every public function is wrapped in try/catch and never throws;
 *   - nothing is created before unlock() (browser autoplay policy);
 *   - each sound is a "voice" that owns its nodes and disconnects them all when its sources end;
 *   - at most MAX_VOICES sfx voices at once (the quietest/most-decayed one is stolen),
 *     identical sfx are rate-limited, and the master chain has a compressor and a limiter.
 */
(function () {
  "use strict";
  const FNP = window.FNP = window.FNP || {};

  // ---------------------------------------------------------------------------
  // 1. Constants
  // ---------------------------------------------------------------------------
  const MAX_VOICES = 16;               // sfx voices alive at once
  const DEFAULT_STRENGTH = 0.6;
  // Minimum seconds between two sfx of the same name (others: DEFAULT_GAP).
  const RATE_GAP = { bounce: 0.03, roll: 0.06, click: 0.03, varUp: 0.035, varDown: 0.035, zap: 0.04 };
  const DEFAULT_GAP = 0.05;
  const VAR_TONE_RELEASE_MS = 150;     // var tone fades this long after the last setVarTone()
  const LOOKAHEAD_MS = 25;             // music scheduler period
  const SCHEDULE_AHEAD = 0.1;          // seconds of music scheduled ahead
  const CROSSFADE = 1.0;               // seconds for music mode changes
  const BPM = 84;
  const STEP = 60 / BPM / 2;           // one eighth note
  const SFX_NAMES = ["bounce", "roll", "pickup", "win", "die", "splash", "zap", "switch",
    "click", "varUp", "varDown", "page", "grade"];

  // Base note of the var tone per variable; the slider covers one octave above it.
  const VAR_BASE = { gAngle: 261.63, gMag: 196.0, e: 329.63, mu: 220.0, rho: 293.66, q: 392.0, m: 174.61 };
  const VAR_BASE_DEFAULT = 246.94;
  const PENTA_SEMIS = [0, 2, 4, 7, 9, 12];   // the var tone snaps to a major pentatonic

  // ---------------------------------------------------------------------------
  // 2. State
  // ---------------------------------------------------------------------------
  const S = {
    inited: false,
    supported: false,
    Ctor: null,
    ctx: null,
    nodes: null,           // the fixed graph (buses, compressor, ...)
    noise: null,           // shared 2 s white-noise buffer
    vol: { master: 0.8, sfx: 0.9, music: 0.6 },
    muted: false,
    voices: [],            // active sfx voices
    lastPlayed: {},        // name -> ctx time of last play (rate limit)
    varTone: null,
    musicMode: "off",      // requested mode (kept even before unlock)
    music: null,           // scheduler state
    hidden: false,
    stats: { played: 0, rateLimited: 0, dropped: 0, stolen: 0, cleaned: 0, musicNotes: 0 }
  };

  // ---------------------------------------------------------------------------
  // 3. Small helpers
  // ---------------------------------------------------------------------------
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, def) { return (typeof v === "number" && isFinite(v)) ? v : def; }
  function midiHz(n) { return 440 * Math.pow(2, (n - 69) / 12); }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function setT(fn, ms) { try { return setTimeout(fn, ms); } catch (e) { return null; } }
  function clearT(id) { try { if (id != null) clearTimeout(id); } catch (e) { /* ignore */ } }

  // Seeded PRNG (mulberry32) so the music varies but is reproducible per session seed.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function running() { return !!(S.ctx && S.ctx.state === "running"); }

  // Envelope: 0 -> peak in `a` seconds, optional hold, exponential decay over `d`. Returns end time.
  function env(param, t, a, peak, d, hold) {
    hold = hold || 0;
    peak = Math.max(peak, 0.0002);
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + a);
    if (hold > 0) param.setValueAtTime(peak, t + a + hold);
    param.exponentialRampToValueAtTime(0.0001, t + a + hold + d);
    param.linearRampToValueAtTime(0, t + a + hold + d + 0.01);
    return t + a + hold + d + 0.012;
  }

  // ---------------------------------------------------------------------------
  // 4. Voices: a voice owns its nodes and cleans them up when its sources end
  // ---------------------------------------------------------------------------
  function makeVoice(dest, level, pan, isSfx) {
    const ctx = S.ctx;
    const v = {
      nodes: [], sources: 0, ended: 0, done: false, killed: false, isSfx: isSfx,
      start: ctx.currentTime, end: ctx.currentTime, level: level, timer: null,
      out: ctx.createGain(), panner: null
    };
    v.nodes.push(v.out);
    let last = v.out;
    if (typeof pan === "number" && typeof ctx.createStereoPanner === "function") {
      v.panner = ctx.createStereoPanner();
      v.panner.pan.value = clamp(pan, -1, 1);
      v.nodes.push(v.panner);
      v.out.connect(v.panner);
      last = v.panner;
    }
    last.connect(dest);

    v.gain = function (val) { const g = ctx.createGain(); g.gain.value = val == null ? 1 : val; v.nodes.push(g); return g; };
    v.filter = function (type, f, q) {
      const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q;
      v.nodes.push(b); return b;
    };
    v.osc = function (type, f) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; v.nodes.push(o); return o; };
    v.noise = function () {
      const s = ctx.createBufferSource(); s.buffer = S.noise; s.loop = true; v.nodes.push(s); return s;
    };
    // Start a source at t0 and stop it at t1; the voice ends when all its sources have ended.
    v.play = function (src, t0, t1, offset) {
      if (offset != null) src.start(t0, offset); else src.start(t0);
      src.stop(t1);
      v.sources++;
      if (t1 > v.end) v.end = t1;
      src.onended = onEnded;
    };
    function onEnded() { v.ended++; if (v.ended >= v.sources) cleanup(); }
    function cleanup() {
      if (v.done) return;
      v.done = true;
      clearT(v.timer);
      for (let i = 0; i < v.nodes.length; i++) {
        const n = v.nodes[i];
        try { n.onended = null; } catch (e) { /* ignore */ }
        try { n.disconnect(); } catch (e) { /* ignore */ }
      }
      v.nodes.length = 0;
      if (v.isSfx) {
        const i = S.voices.indexOf(v);
        if (i >= 0) S.voices.splice(i, 1);
      }
      S.stats.cleaned++;
    }
    v.cleanup = cleanup;
    // Fade quickly and stop everything (used for voice stealing and var tone release).
    v.kill = function (fade) {
      if (v.done || v.killed) return;
      v.killed = true;
      const now = ctx.currentTime;
      fade = fade || 0.008;
      try { v.out.gain.setTargetAtTime(0, now, fade); } catch (e) { /* ignore */ }
      const stopAt = now + fade * 6;
      for (let i = 0; i < v.nodes.length; i++) {
        const n = v.nodes[i];
        if (typeof n.stop === "function") { try { n.stop(stopAt); } catch (e) { /* ignore */ } }
      }
      v.end = Math.min(v.end, stopAt);
      v.arm();
    };
    // Safety net: if onended never fires (e.g. context closed), clean up by wall clock.
    v.arm = function () {
      clearT(v.timer);
      const ms = Math.max(0, (v.end - ctx.currentTime) * 1000) + 600;
      v.timer = setT(cleanup, ms);
    };
    return v;
  }

  // Current audible weight of a voice, used to pick which one to steal.
  function voiceScore(v, now) {
    const span = Math.max(0.01, v.end - v.start);
    return v.level * clamp((v.end - now) / span, 0, 1);
  }

  // Returns true if a new sfx voice with this level may start (stealing one if needed).
  function admitVoice(level) {
    const now = S.ctx.currentTime;
    // Drop voices that are dying (killed) from the count once past their end.
    let alive = 0;
    for (let i = 0; i < S.voices.length; i++) if (!S.voices[i].killed && S.voices[i].end > now) alive++;
    if (alive < MAX_VOICES) return true;
    let worst = null, worstScore = Infinity;
    for (let i = 0; i < S.voices.length; i++) {
      const v = S.voices[i];
      if (v.killed || v.end <= now) continue;
      const sc = voiceScore(v, now);
      if (sc < worstScore) { worstScore = sc; worst = v; }
    }
    if (worst && worstScore <= level) { worst.kill(0.006); S.stats.stolen++; return true; }
    S.stats.dropped++;
    return false;
  }

  // ---------------------------------------------------------------------------
  // 5. SFX recipes. Each gets (v, t, s, p): voice, start time, strength 0..1, pitch multiplier.
  //    All levels are linear gain peaks before the sfx bus; the loudest peaks are ~0.45.
  // ---------------------------------------------------------------------------
  const RECIPES = {
    // Soft wooden/rubber tap: triangle with a fast pitch drop + a wood partial + a tiny click.
    // Loudness and lowpass brightness follow strength; ±4 % random pitch so repeats differ.
    bounce: {
      level: function (s) { return 0.08 + 0.37 * Math.pow(s, 1.3); },
      build: function (v, t, s, p, L) {
        const f = 185 * p * (0.88 + 0.25 * s) * rnd(0.96, 1.04);
        const lp = v.filter("lowpass", 650 + 4200 * Math.pow(s, 1.5), 0.7);
        lp.connect(v.out);
        const body = v.osc("triangle", f * 1.8);
        body.frequency.setValueAtTime(f * 1.8, t);
        body.frequency.exponentialRampToValueAtTime(f, t + 0.025);
        const g1 = v.gain(0); body.connect(g1); g1.connect(lp);
        const e1 = env(g1.gain, t, 0.002, L, 0.07 + 0.08 * s);
        v.play(body, t, e1);
        const knock = v.osc("sine", f * 2.71);
        const g2 = v.gain(0); knock.connect(g2); g2.connect(lp);
        v.play(knock, t, env(g2.gain, t, 0.001, L * 0.35, 0.03));
        const n = v.noise();
        const bp = v.filter("bandpass", 1800 + 2500 * s, 1.2);
        const g3 = v.gain(0); n.connect(bp); bp.connect(g3); g3.connect(v.out);
        v.play(n, t, env(g3.gain, t, 0.001, L * 0.45 * s, 0.012), Math.random());
      }
    },
    // Pencil stroke: band-passed noise with a small frequency drift, 80 ms.
    roll: {
      level: function (s) { return 0.03 + 0.09 * s; },
      build: function (v, t, s, p, L) {
        const n = v.noise();
        const hp = v.filter("highpass", 900, 0.7);
        const f0 = rnd(2000, 3400) * p;
        const bp = v.filter("bandpass", f0, 0.9);
        bp.frequency.setValueAtTime(f0, t);
        bp.frequency.linearRampToValueAtTime(f0 * rnd(0.8, 1.2), t + 0.08);
        const g = v.gain(0);
        n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(v.out);
        v.play(n, t, env(g.gain, t, 0.015, L, 0.06), Math.random());
      }
    },
    // Pen tick + two-note bell (G5 -> C6, times pitch). pitch 1, 1.12, 1.25 gives a rising run.
    pickup: {
      level: function () { return 0.2; },
      build: function (v, t, s, p, L) {
        const n = v.noise();
        const hp = v.filter("highpass", 4000, 0.7);
        const g = v.gain(0); n.connect(hp); hp.connect(g); g.connect(v.out);
        v.play(n, t, env(g.gain, t, 0.001, L * 0.6, 0.012), Math.random());
        bell(v, t + 0.02, 783.99 * p, L * 0.8, 0.35);
        bell(v, t + 0.09, 1046.5 * p, L, 0.5);
      }
    },
    // Happy arpeggio C5 E5 G5 C6 on a mallet voice over a soft G4+C5 bed.
    win: {
      level: function () { return 0.22; },
      build: function (v, t, s, p, L) {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        for (let i = 0; i < notes.length; i++) {
          mallet(v, t + i * 0.085, notes[i] * p, L * (0.75 + 0.08 * i), i === 3 ? 0.9 : 0.35);
        }
        const lp = v.filter("lowpass", 1800, 0.5); lp.connect(v.out);
        const chord = [392.0, 523.25];
        for (let i = 0; i < chord.length; i++) {
          const o = v.osc("triangle", chord[i] * p);
          const g = v.gain(0); o.connect(g); g.connect(lp);
          v.play(o, t + 0.25, env(g.gain, t + 0.25, 0.05, L * 0.25, 0.7, 0.1));
        }
      }
    },
    // Red-pen grade: a stamp thud (sine 150->48 Hz + dull paper noise), then a bright bell ding.
    grade: {
      level: function () { return 0.4; },
      build: function (v, t, s, p, L) {
        const o = v.osc("sine", 150);
        o.frequency.setValueAtTime(150, t);
        o.frequency.exponentialRampToValueAtTime(48, t + 0.12);
        const g = v.gain(0); o.connect(g); g.connect(v.out);
        v.play(o, t, env(g.gain, t, 0.002, L, 0.18));
        const n = v.noise();
        const lp = v.filter("lowpass", 500, 0.7);
        const gn = v.gain(0); n.connect(lp); lp.connect(gn); gn.connect(v.out);
        v.play(n, t, env(gn.gain, t, 0.001, L * 0.5, 0.06), Math.random());
        bell(v, t + 0.13, 1318.5 * p, L * 0.45, 0.9);
      }
    },
    // Ink blot: a wet low-passed noise "splotch" plus a soft downward triangle slide. Short, not scary.
    die: {
      level: function () { return 0.24; },
      build: function (v, t, s, p, L) {
        const n = v.noise();
        const lp = v.filter("lowpass", 1500, 1.5);
        lp.frequency.setValueAtTime(1500, t);
        lp.frequency.exponentialRampToValueAtTime(250, t + 0.18);
        const g = v.gain(0); n.connect(lp); lp.connect(g); g.connect(v.out);
        v.play(n, t, env(g.gain, t, 0.005, L * 0.9, 0.2), Math.random());
        const o = v.osc("triangle", 420 * p);
        o.frequency.setValueAtTime(420 * p, t);
        o.frequency.exponentialRampToValueAtTime(110 * p, t + 0.34);
        const lp2 = v.filter("lowpass", 1200, 0.7);
        const g2 = v.gain(0); o.connect(lp2); lp2.connect(g2); g2.connect(v.out);
        v.play(o, t, env(g2.gain, t, 0.01, L * 0.8, 0.3, 0.05));
      }
    },
    // Water: band-passed noise burst sweeping 2.6 kHz -> 600 Hz plus a small "plop" pitch drop.
    splash: {
      level: function (s) { return 0.1 + 0.25 * s; },
      build: function (v, t, s, p, L) {
        const n = v.noise();
        const bp = v.filter("bandpass", 2600 * p, 0.9);
        bp.frequency.setValueAtTime(2600 * p, t);
        bp.frequency.exponentialRampToValueAtTime(600 * p, t + 0.25);
        const g = v.gain(0); n.connect(bp); bp.connect(g); g.connect(v.out);
        v.play(n, t, env(g.gain, t, 0.004, L, 0.28), Math.random());
        const o = v.osc("sine", 700 * p);
        o.frequency.setValueAtTime(700 * p, t);
        o.frequency.exponentialRampToValueAtTime(180 * p, t + 0.09);
        const g2 = v.gain(0); o.connect(g2); g2.connect(v.out);
        v.play(o, t, env(g2.gain, t, 0.002, L * 0.55, 0.1));
      }
    },
    // Soft electric tick: short FM blip (index decays to 0 in 60 ms), band-limited.
    zap: {
      level: function (s) { return 0.08 + 0.08 * s; },
      build: function (v, t, s, p, L) {
        const fc = 1300 * p * rnd(0.97, 1.03);
        const car = v.osc("sine", fc);
        const mod = v.osc("sine", fc * 1.5);
        const mg = v.gain(0);
        mg.gain.setValueAtTime(fc * 1.2, t);
        mg.gain.exponentialRampToValueAtTime(1, t + 0.06);
        mod.connect(mg); mg.connect(car.frequency);
        const hp = v.filter("highpass", 300, 0.7);
        const lp = v.filter("lowpass", 5000, 0.7);
        const g = v.gain(0); car.connect(hp); hp.connect(lp); lp.connect(g); g.connect(v.out);
        const e = env(g.gain, t, 0.002, L, 0.07);
        v.play(car, t, e);
        v.play(mod, t, e);
      }
    },
    // Click-clack: two short band-passed clicks with a tonal ping, the second lower, 65 ms apart.
    switch: {
      level: function () { return 0.2; },
      build: function (v, t, s, p, L) {
        tick(v, t, 2500 * p, 1700 * p, L);
        tick(v, t + 0.065, 1600 * p, 1100 * p, L * 0.85);
      }
    },
    // UI tick: very short high sine + a hiss of noise.
    click: {
      level: function () { return 0.1; },
      build: function (v, t, s, p, L) {
        const o = v.osc("sine", 2200 * p);
        const g = v.gain(0); o.connect(g); g.connect(v.out);
        v.play(o, t, env(g.gain, t, 0.001, L * 0.9, 0.022));
        const n = v.noise();
        const hp = v.filter("highpass", 5000, 0.7);
        const gn = v.gain(0); n.connect(hp); hp.connect(gn); gn.connect(v.out);
        v.play(n, t, env(gn.gain, t, 0.0005, L * 0.6, 0.006), Math.random());
      }
    },
    // Variable step up: a tiny pitched tick at E6 (a major third above varDown's C6).
    varUp: {
      level: function () { return 0.07; },
      build: function (v, t, s, p, L) { pitchTick(v, t, 1318.5 * p, L); }
    },
    // Variable step down: a tiny pitched tick at C6.
    varDown: {
      level: function () { return 0.07; },
      build: function (v, t, s, p, L) { pitchTick(v, t, 1046.5 * p, L); }
    },
    // Paper swish: noise through a band-pass that sweeps up and back down, swelling in and out;
    // the stereo position drifts left -> right like a page turning.
    page: {
      level: function () { return 0.16; },
      build: function (v, t, s, p, L) {
        const n = v.noise();
        const hp = v.filter("highpass", 300, 0.7);
        const bp = v.filter("bandpass", 700 * p, 0.8);
        bp.frequency.setValueAtTime(700 * p, t);
        bp.frequency.exponentialRampToValueAtTime(3500 * p, t + 0.18);
        bp.frequency.exponentialRampToValueAtTime(1400 * p, t + 0.38);
        const g = v.gain(0); n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(v.out);
        v.play(n, t, env(g.gain, t, 0.12, L, 0.25), Math.random());
        if (v.panner) {
          const c = v.panner.pan.value;
          v.panner.pan.setValueAtTime(clamp(c - 0.4, -1, 1), t);
          v.panner.pan.linearRampToValueAtTime(clamp(c + 0.4, -1, 1), t + 0.38);
        }
      }
    }
  };

  // Shared instrument pieces used by several recipes and by the music.
  // Bell: sine + inharmonic partial (2.76x) that fades faster.
  function bell(v, t, f, peak, decay) {
    const o1 = v.osc("sine", f);
    const g1 = v.gain(0); o1.connect(g1); g1.connect(v.out);
    v.play(o1, t, env(g1.gain, t, 0.002, peak, decay));
    const o2 = v.osc("sine", f * 2.76);
    const g2 = v.gain(0); o2.connect(g2); g2.connect(v.out);
    v.play(o2, t, env(g2.gain, t, 0.001, peak * 0.25, decay * 0.3));
  }
  // Mallet: triangle fundamental + quiet octave sine, soft lowpass.
  function mallet(v, t, f, peak, decay) {
    const lp = v.filter("lowpass", Math.min(f * 4, 6000), 0.5); lp.connect(v.out);
    const o1 = v.osc("triangle", f);
    const g1 = v.gain(0); o1.connect(g1); g1.connect(lp);
    v.play(o1, t, env(g1.gain, t, 0.003, peak, decay));
    const o2 = v.osc("sine", f * 2);
    const g2 = v.gain(0); o2.connect(g2); g2.connect(lp);
    v.play(o2, t, env(g2.gain, t, 0.002, peak * 0.3, decay * 0.4));
  }
  // Click: band-passed noise snap + a short sine ping.
  function tick(v, t, fNoise, fTone, peak) {
    const n = v.noise();
    const bp = v.filter("bandpass", fNoise, 3);
    const g = v.gain(0); n.connect(bp); bp.connect(g); g.connect(v.out);
    v.play(n, t, env(g.gain, t, 0.001, peak, 0.01), Math.random());
    const o = v.osc("sine", fTone);
    const g2 = v.gain(0); o.connect(g2); g2.connect(v.out);
    v.play(o, t, env(g2.gain, t, 0.001, peak * 0.4, 0.025));
  }
  function pitchTick(v, t, f, peak) {
    const o = v.osc("triangle", f);
    const lp = v.filter("lowpass", 5000, 0.5);
    const g = v.gain(0); o.connect(lp); lp.connect(g); g.connect(v.out);
    v.play(o, t, env(g.gain, t, 0.002, peak, 0.05));
  }

  // ---------------------------------------------------------------------------
  // 6. Context and fixed graph
  // ---------------------------------------------------------------------------
  function buildGraph() {
    const ctx = S.ctx;
    const n = {};
    n.sfxBus = ctx.createGain();
    n.musicBus = ctx.createGain();
    n.musicHush = ctx.createGain();      // used to pause music while the tab is hidden
    n.master = ctx.createGain();
    // Gentle glue compressor, then a fast high-ratio limiter so stacked sfx cannot clip.
    n.comp = ctx.createDynamicsCompressor();
    n.comp.threshold.value = -14; n.comp.knee.value = 10; n.comp.ratio.value = 3;
    n.comp.attack.value = 0.004; n.comp.release.value = 0.2;
    n.limiter = ctx.createDynamicsCompressor();
    n.limiter.threshold.value = -3; n.limiter.knee.value = 0; n.limiter.ratio.value = 20;
    n.limiter.attack.value = 0.001; n.limiter.release.value = 0.08;
    n.mute = ctx.createGain();
    n.sfxBus.connect(n.master);
    n.musicHush.connect(n.musicBus);
    n.musicBus.connect(n.master);
    n.master.connect(n.comp);
    n.comp.connect(n.limiter);
    n.limiter.connect(n.mute);
    n.mute.connect(ctx.destination);
    S.nodes = n;
    // 2 s of white noise shared by all noise-based sounds (started at random offsets).
    const len = Math.floor(ctx.sampleRate * 2);
    S.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = S.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    applyVolumes(true);
  }

  // Per-bus gains. sfx bus gets an extra 0.8 trim; music bus is mixed about −18 dB under sfx peaks
  // by the levels of the music voices themselves (see section 8).
  function applyVolumes(instant) {
    if (!S.ctx || !S.nodes) return;
    const now = S.ctx.currentTime;
    const n = S.nodes;
    const set = function (param, val) {
      if (instant) { param.value = val; return; }
      try { param.cancelScheduledValues(now); } catch (e) { /* ignore */ }
      param.setTargetAtTime(val, now, 0.03);
    };
    set(n.master.gain, S.vol.master);
    set(n.sfxBus.gain, S.vol.sfx * 0.8);
    set(n.musicBus.gain, S.vol.music);
    set(n.mute.gain, S.muted ? 0 : 1);
    if (instant) n.musicHush.gain.value = S.hidden ? 0 : 1;
  }

  function onVisibility() {
    try {
      const hidden = !!(typeof document !== "undefined" && document.hidden);
      if (hidden === S.hidden) return;
      S.hidden = hidden;
      if (!S.ctx || !S.nodes) return;
      const now = S.ctx.currentTime;
      const hush = S.nodes.musicHush.gain;
      try { hush.cancelScheduledValues(now); } catch (e) { /* ignore */ }
      if (hidden) {
        hush.setTargetAtTime(0, now, 0.05);
        stopScheduler();
        releaseVarTone();
      } else {
        hush.setTargetAtTime(1, now, 0.2);
        if (S.music && S.musicMode !== "off") {
          S.music.nextTime = S.ctx.currentTime + 0.1;   // resync: never burst the missed notes
          startScheduler();
        }
      }
    } catch (e) { /* never throw */ }
  }

  // ---------------------------------------------------------------------------
  // 7. Var tone: a soft instrument played by dragging a variable
  // ---------------------------------------------------------------------------
  function varToneFreq(name, v01) {
    const base = Object.prototype.hasOwnProperty.call(VAR_BASE, name) ? VAR_BASE[name] : VAR_BASE_DEFAULT;
    const semi = clamp(v01, 0, 1) * 12;
    let best = 0;
    for (let i = 0; i < PENTA_SEMIS.length; i++) {
      if (Math.abs(PENTA_SEMIS[i] - semi) < Math.abs(best - semi)) best = PENTA_SEMIS[i];
    }
    return base * Math.pow(2, best / 12);
  }

  function setVarToneImpl(name, v01) {
    if (!running() || S.hidden) return;
    const ctx = S.ctx;
    const now = ctx.currentTime;
    const f = varToneFreq(String(name), v01);
    let vt = S.varTone;
    if (!vt) {
      const v = makeVoice(S.nodes.sfxBus, 0.06, undefined, false);
      const o1 = v.osc("triangle", f);
      const o2 = v.osc("sine", f * 2);
      const g2 = v.gain(0.25);
      const lp = v.filter("lowpass", 1800, 0.5);
      const g = v.gain(0);
      o1.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(v.out);
      g.gain.setValueAtTime(0, now);
      g.gain.setTargetAtTime(0.06, now, 0.03);
      v.play(o1, now, now + 3600);
      v.play(o2, now, now + 3600);
      vt = S.varTone = { v: v, o1: o1, o2: o2, g: g, timer: null };
    } else {
      vt.g.gain.cancelScheduledValues(now);
      vt.g.gain.setTargetAtTime(0.06, now, 0.03);
    }
    vt.o1.frequency.setTargetAtTime(f, now, 0.025);
    vt.o2.frequency.setTargetAtTime(f * 2, now, 0.025);
    clearT(vt.timer);
    vt.timer = setT(releaseVarTone, VAR_TONE_RELEASE_MS);
  }

  function releaseVarTone() {
    const vt = S.varTone;
    if (!vt) return;
    S.varTone = null;
    clearT(vt.timer);
    try { vt.v.kill(0.04); } catch (e) { vt.v.cleanup(); }
  }

  // ---------------------------------------------------------------------------
  // 8. Music: generative look-ahead scheduler
  //    84 bpm, eighth-note steps, 4-bar phrases of 8 steps per bar, key of C,
  //    major-7 chords and a C-major-pentatonic kalimba melody.
  //    Levels: mallet ≤ 0.055, pad ≤ 0.009 per oscillator (8 osc), bass ≤ 0.05, tap ≤ 0.03,
  //    i.e. roughly −18 dB below the 0.4–0.45 peaks of the loud sfx.
  // ---------------------------------------------------------------------------
  const CHORDS = {
    I:   { bass: 36, pad: [52, 55, 59, 62] },   // Cmaj9 (E G B D over C)
    ii:  { bass: 38, pad: [53, 57, 60, 64] },   // Dm9
    iii: { bass: 40, pad: [50, 55, 59, 62] },   // Em7
    IV:  { bass: 41, pad: [52, 57, 60, 64] },   // Fmaj7
    V:   { bass: 43, pad: [50, 55, 60, 62] },   // Gsus (soft dominant)
    vi:  { bass: 45, pad: [52, 55, 60, 64] }    // Am7
  };
  const PROGS = [
    ["I", "vi", "IV", "V"], ["I", "IV", "vi", "V"], ["IV", "I", "ii", "V"],
    ["vi", "IV", "I", "V"], ["I", "iii", "IV", "IV"], ["ii", "V", "I", "I"]
  ];
  const PROGS_SOFT = [["I", "IV", "I", "IV"], ["vi", "IV", "I", "I"], ["IV", "IV", "I", "I"]];
  const PENTA = [62, 64, 67, 69, 72, 74, 76, 79, 81, 84];   // D4..C6
  const TAP_PATTERNS = [
    [0, 0, 0.8, 0, 0, 0, 0.8, 0], [0, 0, 0.8, 0.3, 0, 0, 0.8, 0],
    [0, 0.25, 0.8, 0, 0, 0.25, 0.8, 0], [0, 0, 0.8, 0, 0, 0.3, 0.8, 0.25]
  ];
  const MODES = {
    title:  { density: 0.2, rhythm: false, bass: false, pad: 1.0 },
    play:   { density: 0.3, rhythm: true,  bass: true,  pad: 0.8 },
    result: { density: 0.16, rhythm: false, bass: false, pad: 1.0 }
  };

  function newMotif(rng, density) {
    const m = [];
    let deg = 4 + Math.floor(rng() * 3);
    let any = false;
    for (let s = 0; s < 8; s++) {
      const pr = s === 0 ? 0.55 : (s % 2 === 0 ? density * 1.2 : density * 0.6);
      if (rng() < pr) {
        const moves = [-2, -1, -1, 0, 1, 1, 2];
        deg = clamp(deg + moves[Math.floor(rng() * moves.length)], 2, 9);
        m.push({ deg: deg, vel: (s % 4 === 0 ? 0.85 : 0.6) + 0.15 * rng(), len: s === 7 ? 1.6 : 1.1 });
        any = true;
      } else m.push(null);
    }
    if (!any) m[0] = { deg: 5, vel: 0.8, len: 1.2 };
    return m;
  }
  function shiftMotif(m, by) {
    return m.map(function (n) { return n ? { deg: clamp(n.deg + by, 1, 9), vel: n.vel, len: n.len } : null; });
  }
  // Nearest pentatonic degree that is a chord tone of `chord`.
  function chordDeg(deg, chord) {
    const pcs = chord.pad.concat([chord.bass]).map(function (x) { return x % 12; });
    let best = deg, bestD = 99;
    for (let i = 0; i < PENTA.length; i++) {
      if (pcs.indexOf(PENTA[i] % 12) >= 0 && Math.abs(i - deg) < bestD) { bestD = Math.abs(i - deg); best = i; }
    }
    return best;
  }
  function resolveMotif(m, chord) {
    const r = m.map(function (n) { return n ? { deg: n.deg, vel: n.vel, len: n.len } : null; });
    for (let s = 7; s >= 0; s--) if (r[s]) { r[s].deg = chordDeg(r[s].deg, chord); r[s].len = 1.8; break; }
    return r;
  }
  function emptyBar() { return [null, null, null, null, null, null, null, null]; }

  function makePhrase(M) {
    const rng = M.rng, cfg = MODES[M.mode];
    const ph = { chords: null, mel: [], tap: [] };
    // Result mode opens with a fixed resolved cadence IV - V - I.
    if (M.mode === "result" && M.phraseCount === 0) {
      ph.chords = ["IV", "V", "I", "I"];
      const n = function (deg, vel, len) { return { deg: deg, vel: vel, len: len }; };
      ph.mel = [
        [n(3, 0.8, 1), null, n(4, 0.7, 1), null, n(6, 0.75, 1.2), null, null, null],
        [n(5, 0.8, 1), null, null, null, n(7, 0.8, 1.4), null, null, null],
        [n(6, 0.85, 1), null, n(7, 0.75, 1), null, n(9, 0.9, 2.4), null, null, null],
        emptyBar()
      ];
      ph.tap = [emptyBar(), emptyBar(), emptyBar(), emptyBar()];
      return ph;
    }
    const pool = M.mode === "play" ? PROGS : (M.mode === "title" ? PROGS.concat(PROGS_SOFT) : PROGS_SOFT);
    if (!M.prog || M.phraseCount % 2 === 0) {
      let p, tries = 0;
      do { p = pool[Math.floor(rng() * pool.length)]; } while (p === M.prog && ++tries < 5);
      M.prog = p;
    }
    ph.chords = M.prog;
    const chords = ph.chords.map(function (c) { return CHORDS[c]; });
    if (!M.motif || rng() < 0.5) M.motif = newMotif(rng, cfg.density);
    const A = M.motif;
    // Breathing room: every 4th phrase of title/result and every 6th of play is almost empty.
    const rest = (M.mode !== "play" && M.phraseCount % 4 === 3) || (M.mode === "play" && M.phraseCount % 6 === 5);
    if (rest) {
      ph.mel = [emptyBar(), emptyBar(), emptyBar(), emptyBar()];
      ph.mel[1][0] = { deg: chordDeg(5, chords[1]), vel: 0.5, len: 2.0 };
    } else {
      const firstOfBar = function (bar, ch) {
        if (bar[0]) bar[0] = { deg: chordDeg(bar[0].deg, ch), vel: bar[0].vel, len: bar[0].len };
        return bar;
      };
      ph.mel = [
        firstOfBar(A.slice(), chords[0]),
        firstOfBar(shiftMotif(A, rng() < 0.5 ? 1 : -1), chords[1]),
        firstOfBar(rng() < 0.3 ? emptyBar() : newMotif(rng, cfg.density), chords[2]),
        resolveMotif(A, chords[3])
      ];
    }
    for (let b = 0; b < 4; b++) {
      const bar = emptyBar();
      if (cfg.rhythm) {
        const pat = TAP_PATTERNS[Math.floor(rng() * TAP_PATTERNS.length)];
        for (let s = 0; s < 8; s++) {
          if (pat[s] > 0 && rng() < 0.92) bar[s] = pat[s] * (0.8 + 0.2 * rng());
          else if (s % 2 === 1 && rng() < 0.08) bar[s] = 0.25;
        }
      } else if (M.mode === "title" && b === 3 && rng() < 0.35) {
        bar[6] = 0.5;   // an occasional lone pencil tap
      }
      ph.tap.push(bar);
    }
    return ph;
  }

  // --- music instruments: each note is its own (non-sfx) voice ---
  function musicVoice(level) {
    const v = makeVoice(S.music.layer, level, undefined, false);
    S.stats.musicNotes++;
    return v;
  }
  function playKalimba(t, midi, vel, len) {
    const f = midiHz(midi);
    const L = 0.055 * vel;
    const v = musicVoice(L);
    const lp = v.filter("lowpass", 3200, 0.5); lp.connect(v.out);
    const o1 = v.osc("sine", f);
    const g1 = v.gain(0); o1.connect(g1); g1.connect(lp);
    v.play(o1, t, env(g1.gain, t, 0.004, L, len));
    const o2 = v.osc("sine", f * 5.4);          // tine "click" partial
    const g2 = v.gain(0); o2.connect(g2); g2.connect(lp);
    v.play(o2, t, env(g2.gain, t, 0.001, L * 0.22, 0.07));
    const o3 = v.osc("triangle", f * 2);
    const g3 = v.gain(0); o3.connect(g3); g3.connect(lp);
    v.play(o3, t, env(g3.gain, t, 0.003, L * 0.12, len * 0.4));
    v.arm();
  }
  function playPad(t, chord, dur, amt) {
    const L = 0.009 * amt;
    const v = musicVoice(L * 8);
    const lp = v.filter("lowpass", 1000, 0.4);
    const g = v.gain(0);
    g.connect(lp); lp.connect(v.out);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(L, t + 0.9);
    g.gain.setValueAtTime(L, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 1.3);
    for (let i = 0; i < chord.pad.length; i++) {
      const f = midiHz(chord.pad[i]);
      for (let k = -1; k <= 1; k += 2) {
        const o = v.osc("triangle", f);
        o.detune.value = k * 6;
        o.connect(g);
        v.play(o, t, t + dur + 1.35);
      }
    }
    v.arm();
  }
  function playBass(t, midi, vel) {
    const f = midiHz(midi);
    const L = 0.05 * vel;
    const v = musicVoice(L);
    const lp = v.filter("lowpass", 520, 0.6); lp.connect(v.out);
    const o1 = v.osc("sine", f);
    const o2 = v.osc("triangle", f);
    const g = v.gain(0); const g2 = v.gain(0.35);
    o1.connect(g); o2.connect(g2); g2.connect(g); g.connect(lp);
    const e = env(g.gain, t, 0.012, L, 0.85);
    v.play(o1, t, e); v.play(o2, t, e);
    v.arm();
  }
  function playTap(t, vel) {
    const L = 0.03 * vel;
    const v = musicVoice(L);
    const n = v.noise();
    const bp = v.filter("bandpass", 2800 + 600 * Math.random(), 1.4);
    const g = v.gain(0); n.connect(bp); bp.connect(g); g.connect(v.out);
    v.play(n, t, env(g.gain, t, 0.001, L, 0.025), Math.random());
    v.arm();
  }

  function scheduleStep(M, t) {
    if (M.step === 0) M.phrase = makePhrase(M);
    const cfg = MODES[M.mode];
    const bar = Math.floor(M.step / 8), s = M.step % 8;
    const chord = CHORDS[M.phrase.chords[bar]];
    if (s === 0) {
      playPad(t, chord, STEP * 8, cfg.pad);
      if (cfg.bass) playBass(t, chord.bass + 12, 0.9);
    }
    if (cfg.bass && s === 4 && M.rng() < 0.5) playBass(t, chord.bass + 19, 0.65);
    const note = M.phrase.mel[bar][s];
    if (note) {
      const human = (M.rng() - 0.5) * 0.012;   // a few ms of timing looseness
      playKalimba(t + Math.max(0, human), PENTA[clamp(note.deg, 0, PENTA.length - 1)], note.vel, note.len);
    }
    const tap = M.phrase.tap[bar][s];
    if (tap) playTap(t, tap);
    M.step++;
    if (M.step >= 32) { M.step = 0; M.phraseCount++; }
  }

  function schedulerTick() {
    try {
      const M = S.music;
      if (!M || !running() || S.hidden || S.musicMode === "off") return;
      const now = S.ctx.currentTime;
      if (M.nextTime < now - 0.2) M.nextTime = now + 0.05;   // fell behind (throttled tab): skip, do not burst
      let guard = 0;
      while (M.nextTime < now + SCHEDULE_AHEAD && guard++ < 16) {
        scheduleStep(M, Math.max(M.nextTime, now + 0.005));
        M.nextTime += STEP;
      }
    } catch (e) { /* never throw from a timer */ }
  }
  function startScheduler() {
    if (!S.music || S.music.timer != null) return;
    try { S.music.timer = setInterval(schedulerTick, LOOKAHEAD_MS); } catch (e) { S.music.timer = null; }
    schedulerTick();
  }
  function stopScheduler() {
    if (!S.music || S.music.timer == null) return;
    try { clearInterval(S.music.timer); } catch (e) { /* ignore */ }
    S.music.timer = null;
  }

  // Switch the generator to S.musicMode with a cross-fade between layers.
  function applyMusicMode() {
    if (!S.ctx || !S.nodes) return;
    const ctx = S.ctx, now = ctx.currentTime;
    if (!S.music) S.music = { timer: null, layer: null, mode: "off", nextTime: now, step: 0, phraseCount: 0, rng: mulberry32((Date.now() ^ 0x5f3759df) >>> 0), prog: null, motif: null, phrase: null };
    const M = S.music;
    if (M.mode === S.musicMode && (M.layer || S.musicMode === "off")) {
      if (S.musicMode !== "off" && !S.hidden) startScheduler();
      return;
    }
    // Fade out the old layer and drop it after the fade.
    if (M.layer) {
      const old = M.layer;
      try { old.gain.cancelScheduledValues(now); } catch (e) { /* ignore */ }
      old.gain.setValueAtTime(old.gain.value, now);
      old.gain.linearRampToValueAtTime(0, now + CROSSFADE);
      setT(function () { try { old.disconnect(); } catch (e) { /* ignore */ } }, (CROSSFADE + 2.5) * 1000);
      M.layer = null;
    }
    M.mode = S.musicMode;
    if (M.mode === "off") { stopScheduler(); return; }
    const layer = ctx.createGain();
    layer.gain.setValueAtTime(0, now);
    layer.gain.linearRampToValueAtTime(1, now + CROSSFADE);
    layer.connect(S.nodes.musicHush);
    M.layer = layer;
    M.step = 0; M.phraseCount = 0; M.motif = null; M.prog = null;
    M.nextTime = Math.max(M.nextTime, now + 0.05);
    if (M.nextTime > now + 1) M.nextTime = now + 0.05;
    if (!S.hidden) startScheduler();
  }

  // ---------------------------------------------------------------------------
  // 9. Public API (every function is safe before unlock, without WebAudio, with bad input)
  // ---------------------------------------------------------------------------
  function init() {
    try {
      if (S.inited) return;
      S.inited = true;
      const w = typeof window !== "undefined" ? window : {};
      S.Ctor = w.AudioContext || w.webkitAudioContext || null;
      S.supported = typeof S.Ctor === "function";
      if (typeof document !== "undefined" && document && typeof document.addEventListener === "function") {
        S.hidden = !!document.hidden;
        document.addEventListener("visibilitychange", onVisibility);
      }
    } catch (e) { S.supported = false; }
  }

  function unlock() {
    try {
      init();
      if (!S.supported) return;
      if (!S.ctx) {
        try { S.ctx = new S.Ctor({ latencyHint: "interactive" }); }
        catch (e) { try { S.ctx = new S.Ctor(); } catch (e2) { S.supported = false; return; } }
        buildGraph();
      }
      const ctx = S.ctx;
      if (ctx.state !== "running" && typeof ctx.resume === "function") {
        const p = ctx.resume();
        if (p && typeof p.then === "function") {
          p.then(function () { try { applyMusicMode(); } catch (e) { /* ignore */ } }, function () { /* ignore */ });
        }
      }
      // iOS/Safari: playing one silent sample inside the gesture unlocks output.
      try {
        const b = ctx.createBufferSource();
        b.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        b.connect(ctx.destination);
        b.onended = function () { try { b.disconnect(); } catch (e) { /* ignore */ } };
        b.start(0);
      } catch (e) { /* ignore */ }
      applyMusicMode();
    } catch (e) { /* never throw */ }
  }

  function sfx(name, opts) {
    try {
      if (typeof name !== "string" || !Object.prototype.hasOwnProperty.call(RECIPES, name)) return;
      if (!running() || S.muted || S.hidden) return;
      const o = (opts && typeof opts === "object") ? opts : {};
      const s = clamp(num(o.strength, DEFAULT_STRENGTH), 0, 1);
      const p = clamp(num(o.pitch, 1), 0.25, 4);
      const pan = clamp(num(o.pan, 0), -1, 1);
      const now = S.ctx.currentTime;
      const gap = RATE_GAP[name] != null ? RATE_GAP[name] : DEFAULT_GAP;
      const last = S.lastPlayed[name];
      if (last != null && now - last < gap && now >= last) { S.stats.rateLimited++; return; }
      const r = RECIPES[name];
      let L = r.level(s);
      // Density compensation: many overlapping sounds each get a little quieter.
      let n = 0;
      for (let i = 0; i < S.voices.length; i++) if (!S.voices[i].killed && S.voices[i].end > now) n++;
      if (n > 6) L *= Math.sqrt(6 / n);
      if (!admitVoice(L)) return;
      S.lastPlayed[name] = now;
      const v = makeVoice(S.nodes.sfxBus, L, pan, true);
      S.voices.push(v);
      try {
        r.build(v, now + 0.004, s, p, L);
      } catch (e) {
        v.cleanup();
        return;
      }
      if (v.sources === 0) { v.cleanup(); return; }
      v.arm();
      S.stats.played++;
    } catch (e) { /* never throw */ }
  }

  function music(mode) {
    try {
      init();
      if (mode !== "title" && mode !== "play" && mode !== "result" && mode !== "off") return;
      S.musicMode = mode;
      if (running()) applyMusicMode();
      // If not running yet, unlock() (or the resume promise) applies the mode.
    } catch (e) { /* never throw */ }
  }

  function setVolume(v) {
    try {
      if (!v || typeof v !== "object") return;
      ["master", "sfx", "music"].forEach(function (k) {
        if (typeof v[k] === "number" && isFinite(v[k])) S.vol[k] = clamp(v[k], 0, 1);
      });
      applyVolumes(false);
    } catch (e) { /* never throw */ }
  }

  function getVolume() {
    return { master: S.vol.master, sfx: S.vol.sfx, music: S.vol.music };
  }

  function setVarTone(name, value01) {
    try {
      if (typeof value01 !== "number" || !isFinite(value01)) return;
      if (S.muted) return;
      setVarToneImpl(name, value01);
    } catch (e) { /* never throw */ }
  }

  function setMuted(b) {
    try {
      S.muted = !!b;
      if (S.muted) releaseVarTone();
      applyVolumes(false);
    } catch (e) { /* never throw */ }
  }

  function isMuted() { return S.muted; }

  FNP.Audio = {
    init: init,
    unlock: unlock,
    sfx: sfx,
    music: music,
    setVolume: setVolume,
    getVolume: getVolume,
    setVarTone: setVarTone,
    setMuted: setMuted,
    isMuted: isMuted,
    SFX_NAMES: SFX_NAMES.slice(),
    // Debug info for tools/audio_test.html and tools/audio_check.js.
    _stats: function () {
      const o = {};
      for (const k in S.stats) o[k] = S.stats[k];
      o.voices = S.voices.length;
      let live = 0;
      const now = S.ctx ? S.ctx.currentTime : 0;
      for (let i = 0; i < S.voices.length; i++) if (!S.voices[i].killed && S.voices[i].end > now) live++;
      o.liveVoices = live;
      o.state = S.ctx ? S.ctx.state : (S.supported ? "locked" : "unsupported");
      o.musicMode = S.musicMode;
      o.varTone = !!S.varTone;
      return o;
    }
  };
})();
