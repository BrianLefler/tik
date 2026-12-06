// Beat clock. A lookahead scheduler walks forward in 16th-note steps, each
// step using the tempo the simulation wants *at that moment*; the beat
// position at any time is interpolated from the recorded step timeline. With
// an AudioContext the time source is the audio clock (so visuals and judgement
// follow what you hear); without one (mute / headless) it's performance.now().

export class BeatClock {
  constructor() {
    this.ctx = null;
    this.timeline = [];       // [{time, beat, spb}]
    this.nextStep = 0;        // index of next 16th to schedule
    this.nextTime = 0;
    this.running = false;
    this.lookahead = 0.12;
    this.bpmFn = () => 84;
    this.onStep = null;       // (stepIndex, time, spb) => void
    this.virtualOffset = 0;
    this.pausedAt = null;
    this.userOffset = 0;      // manual extra output latency (s), e.g. Bluetooth
    this.chainLatency = 0;    // processing delay inside the audio graph (compressor look-ahead)
  }

  useAudio(ctx) { this.ctx = ctx; }

  /** raw scheduling clock */
  now() {
    if (this.ctx) return this.ctx.currentTime;
    if (this.pausedAt !== null) return this.pausedAt;
    return performance.now() / 1000 - this.virtualOffset;
  }

  /** output latency in seconds (what you hear lags the scheduling clock) */
  latency() {
    if (!this.ctx) return 0;
    return (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0) + this.chainLatency;
  }

  /** clock time of the sound reaching the ears right now */
  heardTime() {
    if (!this.ctx) return this.now();
    return this.ctx.currentTime - this.latency() - this.userOffset;
  }

  start(bpmFn, onStep) {
    this.bpmFn = bpmFn;
    this.onStep = onStep;
    const t0 = this.now() + 0.15;
    this.nextTime = t0;
    this.nextStep = 0;
    this.timeline = [{ time: t0, beat: 0, spb: 60 / bpmFn() }];
    this.running = true;
    this.pump();
  }

  pump() {
    if (!this.running) return;
    const horizon = this.now() + this.lookahead;
    let guard = 0;
    while (this.nextTime < horizon && guard++ < 64) {
      const spb = 60 / this.bpmFn();
      const beat = this.nextStep / 4;
      const last = this.timeline[this.timeline.length - 1];
      if (last.beat !== beat) this.timeline.push({ time: this.nextTime, beat, spb });
      else last.spb = spb;
      if (this.timeline.length > 96) this.timeline.splice(0, 32);
      if (this.onStep) this.onStep(this.nextStep, this.nextTime, spb);
      this.nextTime += spb / 4;
      this.nextStep++;
    }
  }

  /** beat position at clock time t (piecewise linear, continuous) */
  beatAt(t) {
    const tl = this.timeline;
    if (!tl.length) return 0;
    let e = tl[0];
    for (let i = tl.length - 1; i >= 0; i--) { if (tl[i].time <= t) { e = tl[i]; break; } }
    return Math.max(0, e.beat + (t - e.time) / e.spb);
  }

  /** seconds per beat around time t */
  spbAt(t) {
    const tl = this.timeline;
    for (let i = tl.length - 1; i >= 0; i--) if (tl[i].time <= t) return tl[i].spb;
    return tl.length ? tl[0].spb : 60 / 84;
  }

  pause() {
    if (this.ctx) { this.ctx.suspend(); return; }
    if (this.pausedAt === null) this.pausedAt = this.now();
  }
  resume() {
    if (this.ctx) { this.ctx.resume(); return; }
    if (this.pausedAt !== null) {
      this.virtualOffset = performance.now() / 1000 - this.pausedAt;
      this.pausedAt = null;
    }
  }
}
