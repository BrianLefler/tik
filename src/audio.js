// Procedural soundtrack and sound effects with WebAudio (no audio assets).
// The BeatClock calls onStep() for every 16th note slightly ahead of time; the
// songs (src/songs.js) are sequenced from that grid, so the music is the beat.
//
// Signal flow:
//   drums ─────────────────────────────┐
//   bass/pad/arp/lead → duck (sidechain) → tone LP ─┤→ songGain → tape LP → flight HP → master
//   reverb (generated IR) / tempo-synced delay ─────┘
//   sfx ───────────────────────────────────────────────────────────────────────────→ master
//   master → compressor → makeup → soft limiter → out (mute) → destination
import { SONGS, FORM_START, sectionAt, chordAt, chordMidis, degMidi, pickSong, inRange, tempoSwitchDue, FINALE, finaleScore } from './songs.js';
import { CFG } from './sim/config.js';

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const hash = (n) => { const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };

/** soft limiter transfer curve. Input is pre-scaled by 0.5, so the curve covers +-2. */
function limiterCurve() {
  const n = 4096, curve = new Float32Array(n);
  const knee = 0.6, ceil = 0.95, span = ceil - knee;
  for (let i = 0; i < n; i++) {
    const v = ((i / (n - 1)) * 2 - 1) * 2;
    const a = Math.abs(v);
    curve[i] = Math.sign(v) * (a <= knee ? a : knee + span * Math.tanh((a - knee) / span));
  }
  return curve;
}
function driveCurve(k) {
  const n = 2048, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * (1 + 4 * k)) / Math.tanh(1 + 4 * k); }
  return c;
}

export class Music {
  /**
   * @param ctx AudioContext or OfflineAudioContext
   * @param opts.track pin a song (index, 0-based) for testing; automatic changes stop
   * @param opts.onTrack (name, index) => void, called when a song starts
   */
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    const c = ctx;
    this.live = 0;    // sources currently scheduled or playing (leak check)
    this.chainLatency = 0.006; // the master compressor's look-ahead: the clock adds it to the output latency
    this.made = 0;
    this.onTrack = opts.onTrack || null;

    // ---- master chain
    this.out = c.createGain(); this.out.gain.value = 1;
    this.master = c.createGain(); this.master.gain.value = 0.32;
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -16; this.comp.knee.value = 10; this.comp.ratio.value = 3;
    this.comp.attack.value = 0.006; this.comp.release.value = 0.2;
    this.makeup = c.createGain(); this.makeup.gain.value = 1.5;
    this.limPre = c.createGain(); this.limPre.gain.value = 0.5;
    this.limiter = c.createWaveShaper(); this.limiter.curve = limiterCurve(); // no oversampling: it adds latency and overshoot
    this.master.connect(this.comp).connect(this.makeup).connect(this.limPre).connect(this.limiter).connect(this.out).connect(c.destination);

    // ---- music buses
    this.flightHP = c.createBiquadFilter(); this.flightHP.type = 'highpass'; this.flightHP.frequency.value = 20; this.flightHP.Q.value = 0.7;
    this.flightHP.connect(this.master);
    this.tape = c.createBiquadFilter(); this.tape.type = 'lowpass'; this.tape.frequency.value = 18000; this.tape.Q.value = 0.9;
    this.tape.connect(this.flightHP);
    this.songGain = c.createGain(); this.songGain.connect(this.tape);
    this.musicGain = c.createGain(); this.musicGain.connect(this.songGain); // death fade
    this.drums = c.createGain(); this.drums.gain.value = 0.9; this.drums.connect(this.musicGain);
    this.toneLP = c.createBiquadFilter(); this.toneLP.type = 'lowpass'; this.toneLP.frequency.value = 18000; this.toneLP.Q.value = 0.8;
    this.toneLP.connect(this.musicGain);
    this.duck = c.createGain(); this.duck.connect(this.toneLP);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.8; this.sfx.connect(this.master);
    // kick: shared drive stage
    this.kickBus = c.createGain(); this.kickDrive = c.createWaveShaper(); this.kickDrive.curve = driveCurve(0.3);
    this.kickBus.connect(this.kickDrive).connect(this.drums);

    // reverb: generated, damped stereo impulse
    this.reverb = c.createConvolver();
    this.reverb.buffer = this.makeIR(2.8);
    this.revSend = c.createGain(); this.revSend.gain.value = 0.5;
    this.revRet = c.createGain(); this.revRet.gain.value = 0.55;
    this.revSend.connect(this.reverb).connect(this.revRet).connect(this.toneLP);
    // tempo-synced delay with filtered feedback, ducked by the kick
    this.delay = c.createDelay(2.5); this.delay.delayTime.value = 0.5;
    this.delayFb = c.createGain(); this.delayFb.gain.value = 0.35;
    this.delayTone = c.createBiquadFilter(); this.delayTone.type = 'bandpass'; this.delayTone.frequency.value = 1600; this.delayTone.Q.value = 0.5;
    this.delay.connect(this.delayTone).connect(this.delayFb).connect(this.delay);
    this.delayTone.connect(this.duck);
    this.delaySend = c.createGain(); this.delaySend.gain.value = 0.3;
    this.delaySend.connect(this.delay);

    this.noise = this.makeNoise();
    this.pulse = {
      w12: this.makePulse(0.125), w25: this.makePulse(0.25),
    };
    this.bpm = 84; this.spb = 60 / 84;
    this.mode = 'stream';
    this.wowUntil = 0; this.wowStart = 0;
    this.muted = false;
    this.dead = false;
    this.stepTimes = [];
    this.eatRun = 0; this.lastEatBeat = -99;

    // ---- song state
    this.pinned = Number.isInteger(opts.track) && opts.track >= 0 && opts.track < SONGS.length;
    this.songIdx = this.pinned ? opts.track : pickSong(84, -1, []);
    this.recent = [this.songIdx];
    this.bar0 = 0;          // global bar where song bar 0 sits
    this.pending = null;    // {idx, at (global bar), start (song bar)}
    this.manual = false;    // N key chose this song: hold it until the next landing
    this.curBar = 0; this.curS16 = 0;
    this.started = false;
    this.applySong(this.ctx.currentTime);
  }

  get song() { return this.override || SONGS[this.songIdx]; }
  get trackName() { return this.song.name; }

  makeNoise() {
    const len = this.ctx.sampleRate * 2;
    const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < len; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; d[i] = seed / 2147483648 - 1; }
    return b;
  }
  makeIR(sec) {
    const sr = this.ctx.sampleRate, len = Math.floor(sr * sec), pre = Math.floor(sr * 0.018);
    const b = this.ctx.createBuffer(2, len, sr);
    let seed = 987;
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let lp = 0;
      for (let i = pre; i < len; i++) {
        const t = (i - pre) / (len - pre);
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const n = seed / 2147483648 - 1;
        const k = 0.75 - 0.6 * t;               // darker as it decays (air damping)
        lp += k * (n - lp);
        const early = i < pre + sr * 0.08 && (i % Math.floor(sr * (0.011 + ch * 0.003))) < 3 ? 0.6 : 0;
        d[i] = (lp * 1.6 + early) * Math.pow(1 - t, 2.4) * Math.min(1, (i - pre) / (sr * 0.006));
      }
    }
    return b;
  }
  makePulse(duty) {
    const N = 48, re = new Float32Array(N), im = new Float32Array(N);
    for (let n = 1; n < N; n++) {
      re[n] = Math.sin(2 * Math.PI * n * duty) / (n * Math.PI);
      im[n] = (1 - Math.cos(2 * Math.PI * n * duty)) / (n * Math.PI);
    }
    return this.ctx.createPeriodicWave(re, im);
  }

  /**
   * Call from inside a user gesture (tap / key): resumes a suspended or
   * iOS-"interrupted" context and plays a silent buffer, which is what unlocks
   * audio output on iOS Safari.
   */
  unlock() {
    const c = this.ctx;
    if (c.state !== 'running' && c.resume) c.resume();
    if (this.unlocked) return;
    this.unlocked = true;
    try {
      const b = c.createBuffer(1, 1, c.sampleRate);
      const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
    } catch { /* ignore */ }
  }

  setMuted(m) {
    this.muted = m;
    this.out.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05);
  }

  /** tape slowdown: pitch offset (cents) for notes starting at time t */
  detuneAt(t) {
    if (t >= this.wowUntil) return 0;
    const k = (this.wowUntil - t) / (this.wowUntil - this.wowStart);
    return -500 * k * k;
  }

  // ------------------------------------------------------------ node helpers
  run(src, t0, t1) {
    this.live++; this.made++;
    src.onended = () => { this.live--; src.disconnect(); };
    src.start(t0); src.stop(t1);
    return src;
  }
  osc(type, f, t, t1, dest, detune = 0) {
    const o = this.ctx.createOscillator();
    if (typeof type === 'string') o.type = type; else o.setPeriodicWave(type);
    o.frequency.value = f; o.detune.value = this.detuneAt(t) + detune;
    o.connect(dest);
    return this.run(o, t, t1);
  }
  noiseSrc(t, dur, dest) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.connect(dest);
    this.live++; this.made++;
    s.onended = () => { this.live--; s.disconnect(); };
    s.start(t, hash(t * 1000) * 1.2, dur + 0.05);
    return s;
  }
  gain(v = 0) { const g = this.ctx.createGain(); g.gain.value = v; return g; }
  filt(type, f, q = 0.7) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
  /** percussive envelope on a new gain node */
  perc(t, peak, decay, attack = 0.003) {
    const g = this.gain(0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }
  /** sustained envelope (attack, hold to dur, release) */
  adsr(t, peak, dur, a = 0.005, r = 0.08) {
    const g = this.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + Math.max(a, dur));
    g.gain.linearRampToValueAtTime(0, t + Math.max(a, dur) + r);
    return g;
  }
  pan(dest, p) {
    if (!this.ctx.createStereoPanner) return dest;
    const sp = this.ctx.createStereoPanner(); sp.pan.value = p; sp.connect(dest); return sp;
  }

  // ------------------------------------------------------------ drums
  kick(t, vel = 1) {
    const k = this.song.kit.kick;
    const d = Math.pow(2, this.detuneAt(t) / 1200);
    // body: pitch-swept sine
    const o = this.ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(k.f0 * d, t);
    o.frequency.exponentialRampToValueAtTime(k.f1 * 1.15 * d, t + 0.06);
    o.frequency.exponentialRampToValueAtTime(k.f1 * d, t + k.decay);
    const g = this.perc(t, 0.6 * vel, k.decay, 0.002);
    o.connect(g).connect(this.kickBus);
    this.run(o, t, t + k.decay + 0.05);
    // sub tail layer
    if (k.sub > 0) {
      const sg = this.perc(t + 0.01, 0.35 * k.sub * vel, k.decay * 1.3, 0.02);
      sg.connect(this.drums);
      this.osc('sine', k.f1 * d, t, t + k.decay * 1.4 + 0.05, sg);
    }
    // click/beater layer
    const cg = this.perc(t, k.click * vel, 0.018, 0.001);
    const hp = this.filt('highpass', 2800, 0.7);
    this.noiseSrc(t, 0.03, hp); hp.connect(cg).connect(this.drums);
    // sidechain: everything melodic breathes with the kick
    const dg = this.duck.gain;
    dg.cancelScheduledValues(t);
    dg.setValueAtTime(0.32, t);
    dg.linearRampToValueAtTime(1, t + Math.min(0.3, this.spb * 0.55));
  }
  snare(t, vel = 1) {
    const kit = this.song.kit;
    vel *= kit.snareVel;
    for (const kind of kit.snare) {
      if (kind === 'snare') {
        const bg = this.perc(t, 0.34 * vel, 0.11);
        const o = this.ctx.createOscillator(); o.type = 'triangle';
        o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(165, t + 0.08);
        o.connect(bg).connect(this.drums); this.run(o, t, t + 0.15);
        const ng = this.perc(t, 0.42 * vel, 0.17);
        const bp = this.filt('bandpass', 2400, 0.6);
        this.noiseSrc(t, 0.2, bp); bp.connect(ng); ng.connect(this.drums); ng.connect(this.revSend);
      } else if (kind === 'clap') {
        const g = this.gain(0);
        g.gain.setValueAtTime(0.0001, t);
        for (let i = 0; i < 3; i++) {
          g.gain.setValueAtTime(0.5 * vel, t + i * 0.01);
          g.gain.exponentialRampToValueAtTime(0.08 * vel, t + i * 0.01 + 0.009);
        }
        g.gain.setValueAtTime(0.4 * vel, t + 0.031);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        const bp = this.filt('bandpass', 1300, 0.9);
        this.noiseSrc(t, 0.22, bp); bp.connect(g);
        g.connect(this.drums); g.connect(this.revSend);
      } else if (kind === 'rim') {
        const g = this.perc(t, 0.3 * vel, 0.04, 0.001);
        const bp = this.filt('bandpass', 1700, 3);
        this.osc('square', 820, t, t + 0.06, bp); bp.connect(g).connect(this.drums);
        g.connect(this.revSend);
      } else if (kind === 'brush') {
        const g = this.perc(t, 0.3 * vel, 0.2, 0.012);
        const lp = this.filt('bandpass', 3500, 0.5);
        this.noiseSrc(t, 0.25, lp); lp.connect(g).connect(this.drums); g.connect(this.revSend);
      }
    }
  }
  hat(t, vel, open = false) {
    const h = this.song.kit.hat;
    const dur = open ? 0.24 : 0.04;
    const g = this.perc(t, 3 * vel * h.vel, dur, 0.001);
    const hp = this.filt('highpass', h.hp, 0.8);
    const pk = this.filt('peaking', h.hp * 1.3, 1.5); pk.gain.value = 5;
    this.noiseSrc(t, dur, hp); hp.connect(pk).connect(g).connect(this.pan(this.drums, open ? -0.15 : 0.22));
  }
  tom(t, midi, vel) {
    const o = this.ctx.createOscillator(); o.type = 'sine';
    const f = mtof(midi);
    o.frequency.setValueAtTime(f * 1.6, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
    const g = this.perc(t, 0.5 * vel, 0.22);
    o.connect(g); g.connect(this.drums); g.connect(this.revSend);
    this.run(o, t, t + 0.3);
  }
  crash(t, vel = 0.3) {
    const g = this.perc(t, vel, 1.8, 0.002);
    const hp = this.filt('highpass', 5200, 0.6);
    const bp = this.filt('peaking', 7500, 1); bp.gain.value = 4;
    this.noiseSrc(t, 2, hp); hp.connect(bp).connect(g);
    g.connect(this.drums); g.connect(this.revSend);
  }
  /** noise riser + rising tone over `dur` (bar transitions, the build, flight) */
  riser(t, dur, vel = 0.2, dest = this.drums) {
    const g = this.gain(0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + dur * 0.95);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.04);
    const bp = this.filt('bandpass', 400, 2.5);
    bp.frequency.setValueAtTime(350, t); bp.frequency.exponentialRampToValueAtTime(9000, t + dur);
    this.noiseSrc(t, dur + 0.1, bp); bp.connect(g);
    const tg = this.gain(0.12);
    const o = this.ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(mtof(this.song.tonic - 12), t);
    o.frequency.exponentialRampToValueAtTime(mtof(this.song.tonic + 24), t + dur);
    const lp = this.filt('lowpass', 2500, 1);
    o.connect(lp).connect(tg).connect(g);
    this.run(o, t, t + dur + 0.05);
    g.connect(dest); g.connect(this.revSend);
    return g;
  }

  // ------------------------------------------------------------ instruments
  bass(t, midi, dur, vel = 1, acc = false) {
    const v = this.song.bass.voice;
    const f = mtof(midi);
    const end = t + dur + 0.03;
    const out = this.adsr(t, 0.28 * vel, dur, 0.004, 0.03);
    out.connect(this.duck);
    if (v === 'sub') {
      this.osc('sine', f, t, end, out);
      const tg = this.gain(0.35); tg.connect(out);
      const lp = this.filt('lowpass', 700, 0.7); lp.connect(tg);
      this.osc('triangle', f * 2, t, end, lp);
    } else if (v === 'saw') {
      const lp = this.filt('lowpass', 300, 5);
      lp.frequency.setValueAtTime(acc ? 1600 : 1000, t); lp.frequency.exponentialRampToValueAtTime(220, t + Math.min(dur, 0.25));
      const sg = this.gain(0.55); lp.connect(sg).connect(out);
      this.osc('sawtooth', f, t, end, lp, -6); this.osc('sawtooth', f, t, end, lp, 6);
      this.osc('sine', f / 2 < 30 ? f : f / 2, t, end, out);
    } else if (v === 'acid') {
      const lp = this.filt('lowpass', 300, acc ? 16 : 11);
      lp.frequency.setValueAtTime(acc ? 2600 : 1200, t); lp.frequency.exponentialRampToValueAtTime(180, t + Math.min(dur * 1.5, 0.2));
      const sg = this.gain(0.5); lp.connect(sg).connect(out);
      this.osc('sawtooth', f, t, end, lp);
      this.osc('sine', f, t, end, this.gainTo(out, 0.5));
    } else if (v === 'fm') {
      const mod = this.ctx.createOscillator(); mod.type = 'sine'; mod.frequency.value = f; mod.detune.value = this.detuneAt(t);
      const mg = this.gain(0);
      mg.gain.setValueAtTime(f * (acc ? 4 : 2.6), t); mg.gain.exponentialRampToValueAtTime(f * 0.35, t + Math.min(dur, 0.3));
      mod.connect(mg);
      const car = this.ctx.createOscillator(); car.type = 'sine'; car.frequency.value = f; car.detune.value = this.detuneAt(t);
      mg.connect(car.frequency);
      const lp = this.filt('lowpass', 1800, 0.7); car.connect(lp); lp.connect(this.gainTo(out, 0.8));
      this.run(mod, t, end); this.run(car, t, end);
      this.osc('sine', f, t, end, this.gainTo(out, 0.6));
    } else { // pluck
      const lp = this.filt('lowpass', 300, 3);
      lp.frequency.setValueAtTime(2200, t); lp.frequency.exponentialRampToValueAtTime(260, t + 0.18);
      lp.connect(this.gainTo(out, 0.6));
      this.osc(this.pulse.w25, f, t, end, lp);
      this.osc('sine', f, t, end, this.gainTo(out, 0.7));
    }
  }
  gainTo(dest, v) { const g = this.gain(v); g.connect(dest); return g; }

  pad(t, midis, dur, vel = 1) {
    const p = this.song.pad;
    const out = this.gain(0);
    const a = Math.min(1.2, dur * 0.25);
    const peak = 0.06 * vel;
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(peak, t + a);
    out.gain.setValueAtTime(peak, t + dur - 0.05);
    out.gain.linearRampToValueAtTime(0, t + dur + 0.7);
    out.connect(this.duck); out.connect(this.revSend);
    const end = t + dur + 0.75;
    const lp = this.filt('lowpass', 600, 0.6);
    const top = 900 + 2200 * p.bright * (0.5 + 0.5 * this.energy);
    lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(top, t + dur * 0.5); lp.frequency.linearRampToValueAtTime(700, t + dur);
    lp.connect(out);
    midis.forEach((m, i) => {
      const f = mtof(m + 12);
      const dest = this.pan(lp, (i % 2 ? 0.35 : -0.35));
      if (p.voice === 'glass') {
        this.osc('triangle', f, t, end, dest, -4);
        this.osc('sine', f * 2, t, end, this.gainTo(dest, 0.3), 3);
      } else {
        this.osc('sawtooth', f, t, end, dest, -9);
        this.osc('sawtooth', f, t, end, dest, 9);
      }
    });
  }
  stab(t, midis, vel = 1) {
    const g = this.perc(t, 0.07 * vel, 0.16, 0.003);
    const lp = this.filt('lowpass', 2600, 2);
    lp.frequency.setValueAtTime(3400, t); lp.frequency.exponentialRampToValueAtTime(700, t + 0.16);
    lp.connect(g); g.connect(this.duck); g.connect(this.revSend); g.connect(this.delaySend);
    for (const m of midis.slice(0, 3)) {
      this.osc('sawtooth', mtof(m + 12), t, t + 0.22, lp, -7);
      this.osc('sawtooth', mtof(m + 12), t, t + 0.22, lp, 7);
    }
  }
  /** short melodic voice for arps / ear candy */
  pluck(t, midi, dur, vel, voice) {
    const f = mtof(midi);
    const end = t + dur + 0.25;
    const g = this.perc(t, vel, dur + 0.15, 0.003);
    g.connect(this.pan(this.duck, hash(midi + t) * 0.8 - 0.4)); g.connect(this.revSend); g.connect(this.delaySend);
    if (voice === 'bell') {
      this.fm(t, f, 3.5, 2.2, dur + 0.2, g);
    } else if (voice === 'pulse') {
      const lp = this.filt('lowpass', 3000, 1.5);
      lp.frequency.setValueAtTime(4200, t); lp.frequency.exponentialRampToValueAtTime(900, t + dur + 0.1);
      lp.connect(g);
      this.osc(this.pulse.w25, f, t, end, lp);
    } else {
      const lp = this.filt('lowpass', 3000, 3);
      lp.frequency.setValueAtTime(3600, t); lp.frequency.exponentialRampToValueAtTime(500, t + dur + 0.1);
      lp.connect(g);
      this.osc('triangle', f, t, end, lp);
      this.osc('square', f * 1.003, t, end, this.gainTo(lp, 0.25));
    }
  }
  /** two-operator FM: carrier f, modulator f*ratio, index decaying to 25% */
  fm(t, f, ratio, index, dur, dest) {
    const mod = this.ctx.createOscillator(); mod.type = 'sine'; mod.frequency.value = f * ratio; mod.detune.value = this.detuneAt(t);
    const mg = this.gain(0);
    mg.gain.setValueAtTime(f * index, t); mg.gain.exponentialRampToValueAtTime(f * index * 0.25 + 0.01, t + dur);
    mod.connect(mg);
    const car = this.ctx.createOscillator(); car.type = 'sine'; car.frequency.value = f; car.detune.value = this.detuneAt(t);
    mg.connect(car.frequency);
    car.connect(dest);
    this.run(mod, t, t + dur + 0.05); this.run(car, t, t + dur + 0.05);
  }
  lead(t, midi, dur, vel = 1, voice = this.song.lead.voice) {
    const f = mtof(midi);
    const end = t + dur + 0.3;
    const out = this.adsr(t, 0.11 * vel, dur, 0.008, 0.22);
    out.connect(this.pan(this.duck, 0.08)); out.connect(this.revSend); out.connect(this.delaySend);
    if (voice === 'fm') {
      // electric-piano-ish: bright attack, mellow body
      this.fm(t, f, 1, 1.8, dur + 0.25, out);
      this.fm(t, f * 2, 7, 0.6, 0.25, this.gainTo(out, 0.25));
    } else if (voice === 'bell') {
      this.fm(t, f, 3.5, 2.5, dur + 0.3, out);
      this.osc('sine', f, t, end, this.gainTo(out, 0.5));
    } else {
      const lp = this.filt('lowpass', 1200, 2.5);
      lp.frequency.setValueAtTime(900, t);
      lp.frequency.exponentialRampToValueAtTime(voice === 'pulse' ? 3800 : 4600, t + 0.03);
      lp.frequency.exponentialRampToValueAtTime(1500, t + 0.03 + Math.max(0.1, dur * 0.8));
      lp.connect(out);
      // delayed vibrato
      const lfo = this.ctx.createOscillator(); lfo.frequency.value = 5.2;
      const lg = this.gain(0); lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(9, t + Math.min(0.5, dur));
      lfo.connect(lg);
      this.run(lfo, t, end);
      if (voice === 'pulse') {
        const o = this.osc(this.pulse.w12, f, t, end, lp); lg.connect(o.detune);
        const o2 = this.osc(this.pulse.w25, f * 2, t, end, this.gainTo(lp, 0.25)); lg.connect(o2.detune);
      } else {
        for (const dt of [-11, 0, 11]) { const o = this.osc('sawtooth', f, t, end, this.gainTo(lp, 0.5), dt); lg.connect(o.detune); }
      }
    }
  }

  // ------------------------------------------------------------ song control
  /** ask for a song change on a bar line; the bar before gets a fill and riser */
  requestSong(idx, start = FORM_START.groove, why = 'auto') {
    if (this.pinned && why !== 'manual' && why !== 'restart') return;
    const fillFirst = why !== 'restart';
    const at = this.curBar + (this.curS16 < 8 || !fillFirst ? 1 : 2);
    this.pending = { idx, start, at, fill: fillFirst, why };
  }
  /** N key: next song in the list */
  nextTrack() {
    this.manual = true;
    this.requestSong((this.pendingIdx() + 1) % SONGS.length, FORM_START.groove, 'manual');
  }
  pendingIdx() { return this.pending ? this.pending.idx : this.songIdx; }
  applySong(t) {
    const s = this.song;
    this.songGain.gain.setTargetAtTime(s.trim, t, 0.02);
    this.revSend.gain.setTargetAtTime(s.fx.rev, t, 0.05);
    this.delayFb.gain.setTargetAtTime(s.fx.fb, t, 0.05);
    this.kickDrive.curve = driveCurve(s.kit.kick.drive);
  }
  announce(t) {
    if (!this.onTrack) return;
    const name = this.song.name, idx = this.songIdx;
    const ms = Math.max(0, (t - this.ctx.currentTime) * 1000);
    setTimeout(() => this.onTrack(name, idx), ms);
  }

  /** arrangement for one bar: which layers play and how hard */
  arrange(sec, thin) {
    const n = sec.name, b = sec.barIn;
    const L = {
      kick: 1, snare: null, hats: null, hatVel: 0.16, bass: false, pad: true, stab: false,
      arp: 0, lead: 0, leadVoice: null, fill: b === sec.bars - 1, kickX: false, bright: 18000,
    };
    const D = this.song.drums;
    if (n === 'intro') {
      L.kick = 0.9;
      L.hats = b >= 4 ? '..x...x...x...x.' : null;
      L.snare = b >= 8 ? D.snare : null;
      L.bass = b >= 8 ? 'intro' : false;
      L.arp = b >= 8 ? 0.6 : 0;
      L.bright = 900 * Math.pow(14, b / 15);
    } else if (n === 'groove') {
      L.snare = D.snare; L.hats = D.hats; L.bass = true; L.stab = true;
      L.arp = 0.8; L.lead = b >= 16 ? 0.85 : 0;
    } else if (n === 'build') {
      L.snare = b < 8 ? D.snare : null; L.roll = b >= 8;
      L.hats = b < 8 ? D.hats : 'xgxgxgxgxgxgxgxg'; L.hatVel = 0.12 + 0.08 * b / 15;
      L.bass = b < 12 ? true : 'eights'; L.arp = 1; L.stab = b < 8;
      L.bright = 700 * Math.pow(26, b / 15);
    } else if (n === 'drop') {
      L.snare = D.snareDrop; L.hats = D.hatsDrop; L.bass = true; L.stab = true;
      L.arp = 1; L.lead = 1; L.kickX = true; L.hatVel = 0.19;
    } else { // breakdown: no bass, the kick stays
      L.kick = 0.82;
      L.snare = b >= 8 ? D.snare : null;
      L.hats = b >= 8 ? '..x...x...x...x.' : null;
      L.arp = 0.6; L.lead = b >= 4 ? 0.7 : 0; L.leadVoice = 'bell';
      L.bright = 2600;
    }
    if (this.dead) { L.snare = null; L.hats = null; L.bass = false; L.arp = 0; L.lead = 0; L.stab = false; }
    if (thin) {
      // jump view: the arrangement thins to kick, pad and soft hats
      L.bass = false; L.lead = 0; L.arp *= 0.4; L.stab = false; L.kickX = false;
      L.snare = L.snare ? '....S.......S...' : null;
      L.hats = '..x...x...x...x.'; L.hatVel = 0.1;
      L.bright = Math.min(L.bright, 1100);
    }
    return L;
  }

  /** called by the BeatClock for every 16th note */
  onStep(step, t, spb, state = {}) {
    this.spb = spb;
    this.bpm = state.bpm || 60 / spb;
    this.mode = state.mode || 'stream';
    this.stepTimes.push(t);
    if (this.stepTimes.length > 8) this.stepTimes.shift();
    const s16 = step % 16, gBar = Math.floor(step / 16);
    this.curBar = gBar; this.curS16 = s16;
    this.lastStep = { step, t };
    if (this.fin) { this.pumpFinale(t + 0.3); return; } // the finale plays instead of the song
    if (!this.started) {
      this.started = true;
      this.bar0 = gBar; this.songSince = gBar;
      this.announce(t);
    }
    if (s16 === 0) this.onBar(gBar, t, spb);
    const song = this.song;
    const bar = gBar - this.bar0;
    const sec = this.sec;
    const L = this.L;
    const beat16 = s16 % 4;
    const sw = s16 % 2 ? (song.swing - 0.5) * spb / 2 : 0;
    const ts = t + sw;
    const st = spb / 4;
    const chordDeg = chordAt(song, bar);
    const chord = chordMidis(song, chordDeg);
    const fillNow = (L.fill || this.fillBar) && s16 >= 8;

    // ---- kick: every beat, always
    if (beat16 === 0) this.kick(t, L.kick * (s16 === 0 ? 1 : 0.9));
    else if (L.kickX && song.drums.kickX[s16] === 'X') this.kick(t, 0.6);

    // ---- snare / fills
    if (fillNow) {
      const fv = 0.35 + 0.5 * (s16 - 8) / 7;
      if (s16 >= 12 || s16 % 2 === 0) this.snare(t, fv * 0.8);
      if (s16 % 3 === 2) this.tom(t, song.tonic - 12 + [7, 5, 3, 0][((s16 - 8) / 3) | 0 % 4], fv);
    } else if (L.roll) {
      const b = sec.barIn;
      const every = b < 12 ? 4 : b < 14 ? 2 : 1;
      if (s16 % every === 0) this.snare(t, 0.3 + 0.6 * (b - 8 + s16 / 16) / 8);
    } else if (L.snare) {
      const c = L.snare[s16];
      if (c === 'S') this.snare(t, 1);
      else if (c === 's') this.snare(t, 0.3);
    }
    // ---- hats
    if (L.hats) {
      const c = L.hats[s16];
      const ghostOk = hash(step * 7.1) > 0.25;
      if (c === 'x') this.hat(ts, L.hatVel);
      else if (c === 'g' && ghostOk) this.hat(ts, L.hatVel * 0.45);
      else if (c === 'o') this.hat(ts, L.hatVel * 0.9, true);
    }
    // ---- bass
    if (L.bass) {
      const root = degMidi(song, chordDeg, song.bass.oct);
      if (L.bass === 'intro') {
        if (s16 === 0) this.bass(t, root, spb * 3.6, 0.8);
      } else if (L.bass === 'eights') {
        if (s16 % 2 === 0) this.bass(ts, root + (s16 % 8 === 6 ? 12 : 0), st * 1.6, 0.9, s16 % 4 === 0);
      } else {
        const pat = bar % 4 === 3 ? song.bass.patB : song.bass.pat;
        const c = pat[s16];
        if (c !== '.' && c !== '-') {
          let len = 1;
          while (s16 + len < 16 && pat[s16 + len] === '-') len++;
          let m = root;
          const nextDeg = chordAt(song, bar + (s16 >= 8 ? 1 : 0));
          if (c === 'O') m = root + 12;
          else if (c === '5') m = degMidi(song, chordDeg + 4, song.bass.oct);
          else if (c === '3') m = degMidi(song, chordDeg + 2, song.bass.oct);
          else if (c === '7') m = degMidi(song, chordDeg + 6, song.bass.oct);
          else if (c === 'b') m = degMidi(song, chordDeg + 1, song.bass.oct);
          else if (c === 'a') m = degMidi(song, nextDeg - 1, song.bass.oct);
          const acc = c === 'R' || c === 'O';
          this.bass(ts, m, st * len * 0.92, (acc ? 1 : 0.78) * song.bass.vel, acc);
        }
      }
    }
    // ---- pad (per chord) and stabs
    if (s16 === 0 && bar % song.barsPerChord === 0) {
      const stabSong = song.pad.voice === 'stab';
      this.pad(t, chord, spb * 4 * song.barsPerChord, stabSong ? 0.55 : 1);
    }
    if (L.stab && song.pad.stab && song.pad.stab[s16] === 'x') this.stab(ts, chord, 1);
    // ---- arp
    if (L.arp > 0) {
      const c = song.arp.pat[s16];
      if (c >= '0' && c <= '9') {
        let len = 1;
        while (s16 + len < 16 && song.arp.pat[s16 + len] === '-') len++;
        const i = +c;
        const m = chord[i % 4] + 12 * (Math.floor(i / 4) + song.arp.oct);
        this.pluck(ts, m, st * len * 0.9, 0.055 * L.arp * song.arp.vel * (s16 % 4 === 0 ? 1 : 0.8), song.arp.voice);
      }
    }
    // ---- lead: 8-bar call and answer A B A B'
    if (L.lead > 0) {
      const phrase = Math.floor(bar / 2) % 4;
      const ph = phrase % 2 === 0 ? song.lead.mA : song.lead.mB;
      const pstep = (bar % 2) * 16 + s16;
      for (const [s0, deg, len] of ph) {
        if (s0 !== pstep) continue;
        let d = deg;
        // B' resolves its last note home
        if (phrase === 3 && s0 === ph[ph.length - 1][0]) d = 7;
        if (L.leadVoice === 'bell' && s0 % 4 !== 0) continue; // breakdown: only notes on beats
        const m = degMidi(song, d, song.lead.oct - 1);
        this.lead(ts, m, st * len * 0.95, L.lead, L.leadVoice || undefined);
        if (sec.name === 'drop' && sec.pass + Math.floor(sec.barIn / 8) & 1) {
          this.lead(ts, m + 12, st * len * 0.9, L.lead * 0.35, 'bell'); // octave doubling on alternate phrases
        }
      }
    }
  }

  onBar(gBar, t, spb) {
    // song change on this bar line?
    const p = this.pending;
    this.fillBar = false;
    if (p) {
      if (gBar >= p.at) {
        this.pending = null;
        const changed = p.idx !== this.songIdx;
        this.songIdx = p.idx;
        this.bar0 = gBar - p.start;
        if (changed) {
          this.songSince = gBar;
          this.recent = [p.idx, ...this.recent.filter((i) => i !== p.idx)].slice(0, 6);
          this.applySong(t);
          this.announce(t);
        }
        if (!this.dead) this.crash(t, 0.32);
      } else if (gBar === p.at - 1 && p.fill) {
        this.fillBar = true;
        this.riser(t, spb * 4, 0.12);
      }
    } else if (!this.pinned && !this.manual && !this.dead && tempoSwitchDue(this.song, this.bpm, gBar - (this.songSince ?? this.bar0))) {
      // crossed out of this song's tempo band (after its minimum run)
      this.requestSong(pickSong(this.bpm, this.songIdx, this.recent), FORM_START.groove, 'tempo');
      if (this.pending.at === gBar + 1) { this.fillBar = true; this.riser(t, spb * 4, 0.12); }
    }
    const bar = gBar - this.bar0;
    const sec = this.sec = sectionAt(bar);
    this.energy = { intro: 0.2, groove: 0.6, build: 0.8, drop: 1, breakdown: 0.3 }[sec.name];
    const thin = this.mode === 'jump' || this.mode === 'flight';
    this.L = this.arrange(sec, thin);
    // section accents
    if (!this.dead && !thin && (sec.name === 'drop' && sec.barIn % 8 === 0 || sec.name === 'groove' && sec.barIn === 0)) this.crash(t, 0.3);
    if (!this.dead && sec.name === 'build' && sec.barIn === 8) this.riser(t, spb * 32, 0.16);
    // tempo-synced delay, section brightness
    this.delay.delayTime.setTargetAtTime(Math.min(2.4, this.song.fx.delay * spb), t, 0.05);
    this.toneLP.frequency.setTargetAtTime(Math.min(18000, this.L.bright), t, 0.15);
  }

  // ------------------------------------------------------------ the finale
  /**
   * "Escape Velocity" for the ascent: the song stops on the next beat and the finale
   * picks up from its key and tempo (see finaleScore). Notes are scheduled a little
   * ahead as the clock steps (pumpFinale), never all at once. Returns its length (s).
   */
  victory() {
    const c = this.ctx;
    const score = finaleScore(this.song.tonic, this.bpm);
    // the next beat of the running grid
    let t0 = c.currentTime + 0.05;
    if (this.lastStep) {
      const st = this.spb / 4, { step, t } = this.lastStep;
      t0 = t + (4 - (step % 4)) * st;
      while (t0 < c.currentTime + 0.03) t0 += this.spb;
      while (t0 - this.spb >= c.currentTime + 0.03) t0 -= this.spb; // (a long look-ahead)
    }
    // fresh buses: whatever the song had already scheduled fades out with the old ones
    for (const g of [this.duck, this.drums]) { g.gain.cancelScheduledValues(c.currentTime); g.gain.setTargetAtTime(0, t0 - 0.02, 0.04); }
    this.duck = c.createGain(); this.duck.connect(this.toneLP);
    this.delayTone.connect(this.duck);
    this.drums = c.createGain(); this.drums.gain.value = 0.9; this.drums.connect(this.musicGain);
    this.kickBus = c.createGain(); this.kickDrive = c.createWaveShaper(); this.kickBus.connect(this.kickDrive).connect(this.drums);
    this.dead = false;
    this.override = { ...FINALE, tonic: score.key };
    this.applySong(t0);
    this.energy = 1;
    this.spb = 60 / score.bpm;
    // everything opens up over the pickup bar
    const now = c.currentTime;
    for (const [prm, v] of [[this.toneLP.frequency, 18000], [this.tape.frequency, 18000]]) {
      prm.cancelScheduledValues(now); prm.setValueAtTime(Math.max(200, Math.min(18000, prm.value)), now);
      prm.exponentialRampToValueAtTime(v, t0 + score.cadence * 0.12);
    }
    const hp = this.flightHP.frequency; hp.cancelScheduledValues(now); hp.setTargetAtTime(20, now, 0.05);
    const mg = this.musicGain.gain; mg.cancelScheduledValues(now); mg.setTargetAtTime(1, now, 0.05);
    this.fin = { t0, notes: score.notes, i: 0, score };
    this.pumpFinale(c.currentTime + 0.3);
    return t0 - c.currentTime + score.end;
  }
  pumpFinale(until) {
    const f = this.fin;
    while (f.i < f.notes.length && f.t0 + f.notes[f.i].at < until) {
      const n = f.notes[f.i++], t = f.t0 + n.at;
      switch (n.part) {
        case 'kick': this.kick(t, n.vel); break;
        case 'snare': this.snare(t, n.vel); break;
        case 'hat': this.hat(t, n.vel, n.open); break;
        case 'crash': this.crash(t, n.vel); break;
        case 'tom': this.tom(t, n.midi, n.vel); break;
        case 'riser': this.riser(t, n.dur, 0.16); break;
        case 'pad': this.pad(t, n.midis, n.dur, n.vel); break;
        case 'bass': this.bass(t, n.midi, n.dur, n.vel, n.acc); break;
        case 'arp': this.pluck(t, n.midi, n.dur, n.vel, 'bell'); break;
        case 'lead': this.lead(t, n.midi, n.dur, n.vel, 'saw'); break;
        case 'bell': this.lead(t, n.midi, n.dur, n.vel, 'bell'); break;
      }
    }
  }
  /** back to the songs after the finale (a new run) */
  endFinale() {
    this.fin = null;
    this.override = null;
    this.applySong(this.ctx.currentTime);
  }

  // ------------------------------------------------------------ game events
  /** time of the next 16th note on the grid */
  nextSixteenth() {
    const now = this.ctx.currentTime + 0.012;
    for (const tt of this.stepTimes) if (tt > now) return tt;
    const last = this.stepTimes[this.stepTimes.length - 1] ?? now;
    const st = this.spb / 4;
    return last + Math.max(1, Math.ceil((now - last) / st)) * st;
  }
  chordNow() {
    const s = this.song;
    return chordMidis(s, chordAt(s, this.curBar - this.bar0));
  }

  flounder(spb) {
    const t = this.ctx.currentTime;
    this.wowStart = t; this.wowUntil = t + spb * Math.max(2, CFG.flounderBeats);
    const f = this.tape.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(f.value, t);
    f.exponentialRampToValueAtTime(420, t + 0.12);
    f.exponentialRampToValueAtTime(18000, t + spb * CFG.flounderBeats * 1.1);
    // tape-stop "wow": a sagging copy of the tonic
    const o = this.ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(mtof(this.song.tonic), t); o.frequency.exponentialRampToValueAtTime(mtof(this.song.tonic - 24), t + 0.5);
    const lp = this.filt('lowpass', 900);
    const g = this.perc(t, 0.12, 0.5);
    o.connect(lp).connect(g).connect(this.sfx); this.run(o, t, t + 0.6);
  }
  whoosh(t, f0, f1, dur, vel, type = 'bandpass', q = 2, dest = this.sfx) {
    const n = this.filt(type, f0, q);
    n.frequency.setValueAtTime(f0, t); n.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = this.gain(0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    this.noiseSrc(t, dur, n); n.connect(g).connect(dest);
    return g;
  }
  boom(t, midi, dur, vel) {
    const o = this.ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(mtof(midi + 12), t); o.frequency.exponentialRampToValueAtTime(mtof(midi), t + 0.12);
    const g = this.perc(t, vel, dur, 0.004);
    o.connect(g); g.connect(this.sfx); g.connect(this.revSend);
    this.run(o, t, t + dur + 0.05);
  }
  /**
   * A bite: jaw snap (a fast-dropping low thump), a crunchy transient, a wet slurp
   * (noise through two gliding formant filters) and a soft gulp. No pitch of its own;
   * every bite varies a little. big: a juvenile shark (lower, longer, two bites).
   */
  chomp(t, big = false, vel = 1) {
    const r = () => Math.random();
    const c = this.ctx;
    const sz = big ? 1.35 : 1;
    const out = this.gain(vel * (big ? 1.15 : 1));
    out.connect(this.sfx);
    const wet = this.gainTo(this.revSend, 0.12); out.connect(wet);
    const bites = big ? 2 : 1;
    for (let b = 0; b < bites; b++) {
      const t0 = t + b * (0.11 + 0.03 * r());
      const v = b ? 0.8 : 1;
      // jaw snap: ~180 -> 70 Hz in 60-90 ms
      const jf = (165 + 40 * r()) / sz, jl = (0.06 + 0.03 * r()) * sz;
      const o = c.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(jf, t0); o.frequency.exponentialRampToValueAtTime(jf * 0.4, t0 + jl);
      const og = this.perc(t0, 0.5 * v, jl, 0.002);
      o.connect(og).connect(out); this.run(o, t0, t0 + jl + 0.05);
      // crunch: a few ms of clipped, high-passed noise
      const hp = this.filt('bandpass', 1400 + 900 * r(), 0.9);
      const cl = c.createWaveShaper(); cl.curve = driveCurve(0.9);
      const cg = this.perc(t0, 0.07 * v, 0.01 + 0.008 * r(), 0.0008);
      const soft = this.filt('lowpass', 3500, 0.7);
      this.noiseSrc(t0, 0.03, hp); hp.connect(cl).connect(soft).connect(cg).connect(out);
    }
    // slurp: two resonant band-passes gliding down (a vowel closing), 120-220 ms
    const ts = t + 0.02, sl = (0.12 + 0.1 * r()) * sz;
    const sg = this.gain(0);
    sg.gain.setValueAtTime(0.0001, ts);
    sg.gain.exponentialRampToValueAtTime(0.32, ts + 0.025);
    sg.gain.exponentialRampToValueAtTime(0.0001, ts + sl);
    sg.connect(out);
    const f1 = (520 + 200 * r()) / Math.sqrt(sz), f2 = (1300 + 350 * r()) / Math.sqrt(sz);
    for (const [f0, q, k] of [[f1, 7, 1], [f2, 9, 0.3]]) {
      const bp = this.filt('bandpass', f0, q);
      bp.frequency.setValueAtTime(f0, ts); bp.frequency.exponentialRampToValueAtTime(f0 * (0.42 + 0.1 * r()), ts + sl);
      const lp = this.filt('lowpass', 2000, 0.7);
      this.noiseSrc(ts, sl, lp); lp.connect(bp).connect(this.gainTo(sg, k));
    }
    // swallow: a soft low gulp after the bite
    const tg = ts + sl * 0.8, gl = 0.09 * sz;
    const g = c.createOscillator(); g.type = 'sine';
    const gf = (120 + 30 * r()) / sz;
    g.frequency.setValueAtTime(gf, tg); g.frequency.exponentialRampToValueAtTime(gf * 0.6, tg + gl);
    const gg = this.perc(tg, 0.22, gl, 0.015);
    g.connect(gg).connect(out); this.run(g, tg, tg + gl + 0.05);
  }
  /** a faint swell of chord tones in key under an event (the musical reward, never a melody) */
  bloom(t, midis, vel = 0.02, dur = 1.2) {
    const out = this.gain(0);
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(vel, t + dur * 0.35);
    out.gain.linearRampToValueAtTime(0, t + dur);
    const lp = this.filt('lowpass', 900, 0.5);
    lp.connect(out); out.connect(this.duck); out.connect(this.revSend);
    midis.forEach((m, i) => this.osc(i % 2 ? 'triangle' : 'sine', mtof(m), t, t + dur + 0.05, this.pan(lp, i % 2 ? 0.3 : -0.3), (i - 1) * 4));
  }
  /** a breathy, hollow tone (filtered triangle with a slow attack) for stingers */
  hum(t, midi, vel = 0.06, dur = 0.8) {
    const g = this.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + Math.min(0.08, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(this.sfx); g.connect(this.revSend);
    const lp = this.filt('lowpass', mtof(midi) * 2.5, 0.6); lp.connect(g);
    this.osc('triangle', mtof(midi), t, t + dur + 0.05, lp, -5);
    this.osc('triangle', mtof(midi), t, t + dur + 0.05, lp, 5);
    const n = this.filt('bandpass', mtof(midi) * 2, 3);
    this.noiseSrc(t, dur * 0.6, n); n.connect(this.gainTo(g, 0.5));
  }
  /** a dull soft knock (bumping into the eye wall) */
  thud(t, vel = 0.15) {
    const o = this.ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(85, t + 0.08);
    const g = this.perc(t, vel, 0.09, 0.002);
    o.connect(g).connect(this.sfx); this.run(o, t, t + 0.15);
    const lp = this.filt('lowpass', 700, 0.7);
    const ng = this.perc(t, vel * 0.4, 0.04, 0.001);
    this.noiseSrc(t, 0.05, lp); lp.connect(ng).connect(this.sfx);
  }

  event(e, sim) {
    const now = this.ctx.currentTime + 0.005;
    const spb = 60 / sim.effBpm;
    const song = this.song;
    switch (e.type) {
      case 'judge':
        if (e.grade === 'miss') break; // the flounder carries it
        this.whoosh(now, e.dir > 0 ? 700 : 2600, e.dir > 0 ? 2600 : 700, 0.2, e.grade === 'perfect' ? 0.07 : 0.045, 'bandpass', 1.5);
        break;
      case 'flounder': this.flounder(spb); break;
      case 'slow': {
        // off-beat in 'slow' mode: no tape-sag; the music ducks and muffles while the
        // shark labours across, and a heavy, low wallow sounds under it
        const L = spb * CFG.slowGlideBeats;
        const lp = this.toneLP.frequency;
        lp.cancelScheduledValues(now);
        lp.setValueAtTime(Math.max(200, Math.min(18000, lp.value)), now);
        lp.exponentialRampToValueAtTime(650, now + 0.06);
        lp.exponentialRampToValueAtTime(Math.min(18000, this.L ? this.L.bright : 18000), now + L * 1.05);
        const mg = this.musicGain.gain;
        mg.cancelScheduledValues(now); mg.setValueAtTime(mg.value, now);
        mg.linearRampToValueAtTime(0.72, now + 0.05); mg.linearRampToValueAtTime(1, now + L);
        const o = this.ctx.createOscillator(); o.type = 'triangle';
        o.frequency.setValueAtTime(mtof(song.tonic - 12), now); o.frequency.exponentialRampToValueAtTime(mtof(song.tonic - 17), now + L);
        const g = this.perc(now, 0.1, L, 0.06);
        const f = this.filt('lowpass', 500, 1);
        o.connect(f).connect(g).connect(this.sfx); this.run(o, now, now + L + 0.1);
        break;
      }
      case 'windup':
        // the wind-up before an off-beat launch: a tensing upward sweep
        this.whoosh(now, 200, 1800, spb * CFG.windupBeats, 0.1, 'bandpass', 3);
        break;
      case 'eat': {
        // a chomp on the next 16th, with a faint swell of the chord under it (a run of
        // meals opens it up a little)
        if (sim.beat - this.lastEatBeat > 8) this.eatRun = 0;
        this.lastEatBeat = sim.beat;
        const ch = this.chordNow();
        const t = this.nextSixteenth();
        const k = Math.min(4, this.eatRun++);
        const big = e.kind === 'shark';
        this.chomp(t, big);
        this.bloom(t + 0.03, [ch[0] + 12, ch[1] + 12, ch[2] + 12 + (k >= 2 ? 12 : 0)], (big ? 0.03 : 0.016) * (1 + 0.15 * k), big ? 1.8 : 1.1);
        if (big) this.boom(t, song.tonic - 24, 0.4, 0.22);
        break;
      }
      case 'explode':
        this.boom(now, song.tonic - 24, 0.9, 0.42);
        this.whoosh(now, 3500, 90, 1.2, 0.28, 'lowpass', 0.8);
        break;
      case 'death': {
        // stinger: tape stops, a falling minor figure in the song's key
        const t = now;
        this.dead = true;
        const f = this.tape.frequency;
        f.cancelScheduledValues(t); f.setValueAtTime(f.value, t); f.exponentialRampToValueAtTime(260, t + 0.6);
        this.musicGain.gain.cancelScheduledValues(t);
        this.musicGain.gain.setValueAtTime(this.musicGain.gain.value, t);
        this.musicGain.gain.linearRampToValueAtTime(0.0, t + 0.9);
        const root = song.tonic + 12;
        [7, 3, 0, -5].forEach((iv, i) => this.hum(t + 0.12 + i * 0.2, root + iv - 12, 0.09, 1.4));
        this.boom(t + 0.12, song.tonic - 24, 1.6, 0.35);
        break;
      }
      case 'restart': {
        const t = now;
        this.dead = false;
        this.wowUntil = 0;
        this.tape.frequency.cancelScheduledValues(t);
        this.tape.frequency.setValueAtTime(300, t);
        this.tape.frequency.exponentialRampToValueAtTime(18000, t + 1.2);
        this.musicGain.gain.cancelScheduledValues(t);
        this.musicGain.gain.setValueAtTime(0, t);
        this.musicGain.gain.linearRampToValueAtTime(1, t + 0.6);
        this.manual = false;
        this.requestSong(this.pinned ? this.songIdx : pickSong(sim.bpm, -1, this.recent.slice(1)), FORM_START.groove, 'restart');
        break;
      }
      case 'wake':
        // something stirs: a low breathy puff
        this.whoosh(now, 300, 900, 0.25, 0.03, 'bandpass', 2);
        break;
      case 'jumpEnter':
        this.whoosh(now, 300, 4000, 0.8, 0.12, 'bandpass', 4);
        this.toneLP.frequency.setTargetAtTime(1100, now, 0.2);
        break;
      case 'jumpCancel':
        this.whoosh(now, 3000, 300, 0.4, 0.1, 'bandpass', 3);
        this.toneLP.frequency.setTargetAtTime(this.L ? Math.min(18000, this.arrange(this.sec, false).bright) : 18000, now, 0.2);
        break;
      case 'launch': {
        // flight: riser and a high-pass sweep that the landing releases
        this.flightRise = this.riser(now, spb * 6, 0.16, this.sfx);
        this.boom(now, song.tonic - 24, 0.6, 0.35);
        const hp = this.flightHP.frequency;
        hp.cancelScheduledValues(now); hp.setValueAtTime(20, now); hp.exponentialRampToValueAtTime(700, now + spb * 6);
        break;
      }
      case 'arrive': {
        const hp = this.flightHP.frequency;
        hp.cancelScheduledValues(now); hp.setValueAtTime(Math.max(20, hp.value), now); hp.exponentialRampToValueAtTime(20, now + 0.08);
        if (this.flightRise) { const g = this.flightRise.gain; g.cancelScheduledValues(now); g.setValueAtTime(0.0001, now); this.flightRise = null; }
        this.boom(now, song.tonic - 24, 0.8, 0.5);
        this.crash(now, 0.3);
        // the landing is the drop: a new song for the new storm, or the current one's drop
        this.manual = false;
        if (!this.pinned) {
          const played = this.curBar - (this.songSince ?? this.bar0);
          const sec = this.sec || { name: 'intro', barIn: 0 };
          if (played >= 40 || !inRange(song, sim.bpm, 2)) {
            this.requestSong(pickSong(sim.bpm, this.songIdx, this.recent), FORM_START.drop, 'arrive');
          } else if (sec.name !== 'drop' && !(sec.name === 'breakdown' && sec.barIn < 8)) {
            this.requestSong(this.songIdx, FORM_START.drop, 'arrive'); // this song's drop
          }
          if (this.pending && this.pending.why === 'arrive') { this.pending.at = this.curBar + 1; this.pending.fill = false; }
        }
        break;
      }
      case 'rivalEat':
        this.whoosh(now, 2000, 600, 0.07, 0.05, 'bandpass', 2);
        break;
      case 'bump':
        this.thud(now, 0.14);
        break;
      case 'sated': {
        // the bar is full: a warm swell of the song's major chord opening upwards, with a
        // deep, contented exhale under it (the song plays on)
        const t = this.nextSixteenth();
        const st = this.spb / 4;
        this.bloom(t, [song.tonic, song.tonic + 7, song.tonic + 16], 0.05, 3.2);
        this.bloom(t + 4 * st, [song.tonic + 12, song.tonic + 19, song.tonic + 23], 0.035, 3.0);
        this.whoosh(t, 220, 700, 1.4, 0.06, 'bandpass', 1.2);
        this.boom(t, song.tonic - 24, 1.0, 0.28);
        this.crash(t, 0.25);
        break;
      }
      case 'ascent':
        this.finaleLen = this.victory();
        break;
    }
  }
}
