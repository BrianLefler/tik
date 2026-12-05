// Procedural music + sound effects with WebAudio. No audio assets.
// The BeatClock calls onStep() for every 16th note slightly ahead of time.

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// D minor: Dm9 – Bbmaj7 – Gm9 – Asus4/A  (2 bars each, 32-beat loop)
const CHORDS = [
  { root: 50, tones: [0, 3, 7, 10, 14] },
  { root: 46, tones: [0, 4, 7, 11, 14] },
  { root: 43, tones: [0, 3, 7, 10, 14] },
  { root: 45, tones: [0, 5, 7, 10, 13] },
];
const ARP_PATTERN = [0, 2, 1, 3, 2, 4, 3, 1, 0, 2, 4, 3, 1, 2, 3, 4];
const LEAD = [14, null, 12, null, 10, null, 7, 10, null, null, 12, null, 14, 15, 14, null];

export class Music {
  constructor(ctx) {
    this.ctx = ctx;
    const c = ctx;
    this.master = c.createGain();
    this.master.gain.value = 0.85;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
    this.master.connect(comp).connect(c.destination);

    // music bus -> "tape" lowpass (for flounder) -> master
    this.tape = c.createBiquadFilter();
    this.tape.type = 'lowpass'; this.tape.frequency.value = 18000; this.tape.Q.value = 0.9;
    this.tape.connect(this.master);
    this.music = c.createGain(); this.music.gain.value = 0.9;
    this.music.connect(this.tape);
    // sidechained bus (pads, bass, arp duck under the kick)
    this.duck = c.createGain();
    this.duck.connect(this.music);
    this.sfx = c.createGain(); this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);

    // reverb
    this.reverb = c.createConvolver();
    this.reverb.buffer = this.makeIR(3.2);
    this.revSend = c.createGain(); this.revSend.gain.value = 0.55;
    this.revSend.connect(this.reverb).connect(this.music);
    // dotted-8th delay for the arp
    this.delay = c.createDelay(2);
    this.delayFb = c.createGain(); this.delayFb.gain.value = 0.38;
    this.delayTone = c.createBiquadFilter(); this.delayTone.type = 'lowpass'; this.delayTone.frequency.value = 2600;
    this.delay.connect(this.delayTone).connect(this.delayFb).connect(this.delay);
    this.delayTone.connect(this.duck);
    this.delaySend = c.createGain(); this.delaySend.gain.value = 0.35;
    this.delaySend.connect(this.delay);

    this.noise = this.makeNoise();
    this.bpm = 84; this.speedMul = 1;
    this.wowUntil = 0; this.wowStart = 0;
    this.padVoices = [];
    this.muted = false;
  }

  makeNoise() {
    const len = this.ctx.sampleRate * 1.5;
    const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  makeIR(sec) {
    const sr = this.ctx.sampleRate, len = Math.floor(sr * sec);
    const b = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * (i < sr * 0.01 ? i / (sr * 0.01) : 1);
      }
    }
    return b;
  }

  setMuted(m) {
    this.muted = m;
    this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.05);
  }

  // current "wow" pitch offset for notes starting at time t (tape slowdown)
  detuneAt(t) {
    if (t >= this.wowUntil) return 0;
    const k = (this.wowUntil - t) / (this.wowUntil - this.wowStart);
    return -500 * k * k;
  }

  // ------------------------------------------------------------ instruments
  noiseSrc(t, dur) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.start(t, Math.random() * 0.5, dur + 0.05);
    return s;
  }

  kick(t, vel = 1) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    const d = Math.pow(2, this.detuneAt(t) / 1200);
    o.frequency.setValueAtTime(150 * d, t);
    o.frequency.exponentialRampToValueAtTime(44 * d, t + 0.11);
    o.frequency.exponentialRampToValueAtTime(36 * d, t + 0.4);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(1.0 * vel, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    o.connect(g).connect(this.music);
    o.start(t); o.stop(t + 0.45);
    // click
    const n = this.noiseSrc(t, 0.02);
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.25 * vel, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.02);
    n.connect(hp).connect(ng).connect(this.music);
    // sidechain duck
    const dg = this.duck.gain;
    dg.cancelScheduledValues(t);
    dg.setValueAtTime(0.3, t);
    dg.linearRampToValueAtTime(1.0, t + Math.min(0.32, this.spb * 0.6));
  }

  hat(t, vel = 0.2, open = false) {
    const c = this.ctx;
    const dur = open ? 0.22 : 0.045;
    const n = this.noiseSrc(t, dur);
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7500;
    const bp = c.createBiquadFilter(); bp.type = 'peaking'; bp.frequency.value = 10000; bp.gain.value = 6;
    const g = c.createGain();
    g.gain.setValueAtTime(vel, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(hp).connect(bp).connect(g).connect(this.music);
  }

  clap(t, vel = 0.35) {
    const c = this.ctx;
    const n = this.noiseSrc(t, 0.25);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.9;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    for (let i = 0; i < 3; i++) {
      g.gain.setValueAtTime(vel, t + i * 0.011);
      g.gain.exponentialRampToValueAtTime(vel * 0.2, t + i * 0.011 + 0.01);
    }
    g.gain.setValueAtTime(vel * 0.8, t + 0.034);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    n.connect(bp).connect(g);
    g.connect(this.music);
    g.connect(this.revSend);
  }

  bass(t, midi, dur, vel = 0.35, open = 0.4) {
    const c = this.ctx;
    const f = mtof(midi);
    const det = this.detuneAt(t);
    const o1 = c.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = f; o1.detune.value = det;
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = f / 2; o2.detune.value = det;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 6;
    lp.frequency.setValueAtTime(180 + 1400 * open, t);
    lp.frequency.exponentialRampToValueAtTime(160, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.008);
    g.gain.setValueAtTime(vel, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const g2 = c.createGain(); g2.gain.value = 0.9;
    o1.connect(lp); o2.connect(g2).connect(g);
    lp.connect(g).connect(this.duck);
    o1.start(t); o2.start(t); o1.stop(t + dur + 0.02); o2.stop(t + dur + 0.02);
  }

  pad(t, chord, dur, vel = 0.05) {
    const c = this.ctx;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(500, t);
    lp.frequency.linearRampToValueAtTime(1300 + this.intensity * 1600, t + dur * 0.5);
    lp.frequency.linearRampToValueAtTime(600, t + dur);
    const g = c.createGain();
    const att = Math.min(1.2, dur * 0.3);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel, t + att);
    g.gain.setValueAtTime(vel, t + dur - 0.05);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.8);
    lp.connect(g);
    g.connect(this.duck); g.connect(this.revSend);
    const det = this.detuneAt(t);
    for (const iv of chord.tones.slice(0, 4)) {
      const m = chord.root + 12 + iv;
      for (const dt of [-9, 9]) {
        const o = c.createOscillator(); o.type = 'sawtooth';
        o.frequency.value = mtof(m); o.detune.value = dt + det;
        o.connect(lp); o.start(t); o.stop(t + dur + 0.9);
      }
    }
  }

  pluck(t, midi, vel = 0.12, dur = 0.25, type = 'triangle', delay = true) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type;
    o.frequency.value = mtof(midi); o.detune.value = this.detuneAt(t);
    const o2 = c.createOscillator(); o2.type = 'square';
    o2.frequency.value = mtof(midi) * 1.002; o2.detune.value = this.detuneAt(t);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 3;
    lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(500, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const g2 = c.createGain(); g2.gain.value = 0.3;
    o.connect(lp); o2.connect(g2).connect(lp);
    lp.connect(g);
    g.connect(this.duck);
    g.connect(this.revSend);
    if (delay) g.connect(this.delaySend);
    o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
  }

  bell(t, midi, vel = 0.1, dur = 1.2) {
    const c = this.ctx;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    g.connect(this.sfx); g.connect(this.revSend);
    for (const [ratio, amp] of [[1, 1], [2.01, 0.4], [3.98, 0.15]]) {
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.value = mtof(midi) * ratio;
      const a = c.createGain(); a.gain.value = amp;
      o.connect(a).connect(g); o.start(t); o.stop(t + dur);
    }
  }

  // ------------------------------------------------------------ sequencer
  /** called by the BeatClock for every 16th note */
  onStep(step, t, spb, state) {
    this.spb = spb;
    const bpm = state.bpm;
    const jump = state.speedMul > 1;
    this.intensity = Math.max(0, Math.min(1, (bpm - 84) / 70));
    const s16 = step % 16;          // position in the bar
    const beatInBar = Math.floor(s16 / 4);
    const sub = step % 4;
    const beat = Math.floor(step / 4);
    const chord = CHORDS[Math.floor(beat / 8) % CHORDS.length];
    const L = (min) => bpm >= min;

    if (jump) {
      // airy 3x-speed groove while choosing a storm
      if (sub === 0) this.kick(t, beatInBar % 2 === 0 ? 0.75 : 0.45);
      if (sub === 2) this.hat(t, 0.1);
      if (sub === 0 && beat % 8 === 0) this.pad(t, chord, spb * 8, 0.04);
      if (sub === 0 && beat % 2 === 0) this.pluck(t, chord.root + 24 + chord.tones[(beat / 2) % 5], 0.06, 0.4);
      return;
    }

    // kick: every beat (strong beat 1)
    if (sub === 0) this.kick(t, beatInBar === 0 ? 1 : 0.85);
    // pad: once per chord (8 beats)
    if (step % 32 === 0) this.pad(t, chord, spb * 8, 0.045 + 0.02 * this.intensity);
    // bass
    const root = chord.root - 12;
    if (L(112)) {
      // driving 8ths with octave pops
      if (sub === 0 || sub === 2) {
        const oct = sub === 2 && (beatInBar === 1 || beatInBar === 3) ? 12 : 0;
        this.bass(t, root + oct, spb * 0.45, 0.3, 0.35 + 0.4 * this.intensity);
      }
    } else {
      if (sub === 2) this.bass(t, root, spb * 0.4, 0.28, 0.25);
      if (s16 === 0) this.bass(t, root, spb * 0.9, 0.24, 0.15);
      if (s16 === 14 && beat % 8 === 7) this.bass(t, root + 7, spb * 0.2, 0.22, 0.4);
    }
    // hats
    if (L(92) && sub === 2) this.hat(t, 0.11 + 0.06 * this.intensity, L(128) && beatInBar % 2 === 1);
    if (L(128) && (sub === 1 || sub === 3)) this.hat(t, 0.05);
    // clap / rim on 2 and 4
    if (L(114) && sub === 0 && (beatInBar === 1 || beatInBar === 3)) this.clap(t, 0.3);
    // arp
    if (L(100)) {
      const every = L(126) ? 1 : 2;
      if (step % every === 0) {
        const idx = ARP_PATTERN[s16];
        const tone = chord.tones[idx % chord.tones.length];
        const oct = idx >= 3 && L(138) ? 12 : 0;
        this.pluck(t, chord.root + 12 + tone + oct, 0.05 + 0.05 * this.intensity, spb * 0.5);
      }
    } else if (sub === 0 && beatInBar === 2 && beat % 4 === 2) {
      // sparse bell motif even at the slowest tempo
      this.pluck(t, chord.root + 24 + chord.tones[2], 0.05, spb * 1.2, 'sine');
    }
    // lead at high tempo
    if (L(146) && sub === 0) {
      const n = LEAD[(beat + Math.floor(beat / 16)) % LEAD.length];
      if (n !== null) this.pluck(t, chord.root + 12 + n, 0.07, spb * 1.4, 'sawtooth', true);
    }
  }

  // ------------------------------------------------------------ effects
  flounder(spb) {
    const t = this.ctx.currentTime;
    this.wowStart = t; this.wowUntil = t + spb * 2;
    const f = this.tape.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(f.value, t);
    f.exponentialRampToValueAtTime(420, t + 0.12);
    f.exponentialRampToValueAtTime(18000, t + spb * 1.8);
    // tape-stop "wow" sweep
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(320, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.5);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    const g = c.createGain();
    g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
    o.connect(lp).connect(g).connect(this.sfx); o.start(t); o.stop(t + 0.6);
  }

  sweep(t, f0, f1, dur, vel, type = 'bandpass', q = 2) {
    const c = this.ctx;
    const n = this.noiseSrc(t, dur);
    const bp = c.createBiquadFilter(); bp.type = type; bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(bp).connect(g).connect(this.sfx);
    return g;
  }

  tone(t, f0, f1, dur, vel, type = 'sine') {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vel, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + dur + 0.02);
  }

  event(e, sim) {
    const t = this.ctx.currentTime + 0.005;
    const spb = 60 / sim.effBpm;
    const chord = CHORDS[Math.floor(sim.beat / 8) % CHORDS.length];
    switch (e.type) {
      case 'judge':
        if (e.grade === 'miss') { this.tone(t, 110, 55, 0.25, 0.25, 'square'); break; }
        this.sweep(t, e.dir > 0 ? 600 : 2400, e.dir > 0 ? 2600 : 500, 0.22, 0.12);
        if (e.grade === 'perfect') this.bell(t, chord.root + 24 + chord.tones[Math.min(4, (e.combo || 0) % 5)], 0.06, 0.8);
        break;
      case 'flounder': this.flounder(spb); break;
      case 'eat': {
        const big = e.kind === 'shark';
        this.sweep(t, 3200, 900, 0.08, 0.5, 'bandpass', 1.5);
        this.sweep(t + 0.035, 2600, 700, 0.07, 0.4, 'bandpass', 1.5);
        this.tone(t, 520, 140, 0.12, 0.18, 'square');
        this.bell(t + 0.02, chord.root + 24 + chord.tones[0], 0.08, 0.9);
        if (big) {
          this.bell(t + 0.08, chord.root + 31, 0.08, 1.2);
          this.bell(t + 0.16, chord.root + 36, 0.08, 1.5);
          this.tone(t, 90, 40, 0.4, 0.4);
        }
        break;
      }
      case 'explode':
        this.sweep(t, 4000, 80, 1.4, 0.9, 'lowpass', 0.8);
        this.tone(t, 90, 28, 0.9, 0.9);
        this.sweep(t, 9000, 2000, 0.3, 0.3, 'highpass', 0.7);
        break;
      case 'death':
        this.tone(t + 0.1, 220, 50, 1.6, 0.25, 'sawtooth');
        this.tape.frequency.cancelScheduledValues(t);
        this.tape.frequency.setValueAtTime(this.tape.frequency.value, t);
        this.tape.frequency.exponentialRampToValueAtTime(300, t + 0.4);
        break;
      case 'restart':
        this.tape.frequency.cancelScheduledValues(t);
        this.tape.frequency.setValueAtTime(300, t);
        this.tape.frequency.exponentialRampToValueAtTime(18000, t + 1.2);
        break;
      case 'reverseWarn':
        if (e.storm !== sim.activeId) break;
        this.tone(t, 660, 990, 0.18, 0.08, 'triangle');
        this.tone(t + 0.12, 990, 660, 0.18, 0.06, 'triangle');
        break;
      case 'reverse':
        if (e.storm !== sim.activeId) break;
        this.sweep(t, 300, 1800, 0.35, 0.12, 'bandpass', 3);
        break;
      case 'wake':
        this.tone(t, 1800, 2400, 0.25, 0.05, 'square');
        this.sweep(t, 6000, 3000, 0.2, 0.12, 'highpass', 1);
        break;
      case 'jumpEnter':
        this.sweep(t, 300, 5000, 0.8, 0.2, 'bandpass', 4);
        this.tone(t, 200, 800, 0.6, 0.08, 'sawtooth');
        break;
      case 'jumpCancel':
        this.sweep(t, 3000, 300, 0.4, 0.14, 'bandpass', 3);
        break;
      case 'launch':
        this.sweep(t, 200, 4000, 0.5, 0.4, 'bandpass', 1.2);
        this.tone(t, 70, 35, 0.6, 0.6);
        break;
      case 'arrive':
        this.sweep(t, 3000, 200, 0.6, 0.3, 'lowpass', 1);
        this.tone(t, 80, 40, 0.4, 0.4);
        break;
      case 'rivalEat':
        this.sweep(t, 2000, 600, 0.07, 0.1, 'bandpass', 2);
        break;
      case 'bump':
        this.tone(t, 300, 200, 0.06, 0.06, 'triangle');
        break;
      case 'win':
        for (let i = 0; i < 5; i++) this.bell(t + i * 0.12, 62 + [0, 4, 7, 11, 14][i], 0.09, 2.5);
        break;
    }
  }
}
