// A pure autopilot. Call decide(sim) exactly on each integer beat; it returns
// -1 (inward), 0 (stay) or +1 (outward). Used by Node tests and ?autoplay=1.
// It eats until sated, then heads for the outer lane and leaps out (the finale).
import { CFG } from './config.js';
import { lanePerimeter, TAU } from './geom.js';
import { mulberry32 } from './rng.js';
import {
  advanceMover, planMove, startGlideTo, famOf, moverXY, speedOf, radiusOf, sharkHalfLen, isThreat, isFood, dirAt, wrap, angDiff, ringRadius,
} from './sim.js';

const H = 5;        // lookahead horizon (beats)
const DT = 0.1;     // prediction step
const STEPS = Math.round(H / DT);

function cloneMover(m) {
  return { ring: m.ring, lobe: m.lobe || 0, r: m.r, angle: m.angle, glide: m.glide ? { ...m.glide } : null };
}

export class Bot {
  /**
   * opts.priority: 'balanced' | 'juvenile' (chase juveniles above all) | 'evade' (ignore food)
   */
  constructor(opts = {}) {
    this.priority = opts.priority || 'balanced';
    // "human" imperfections (0 = perfect autopilot)
    this.missRate = opts.missRate || 0;   // chance a move lands off-beat
    this.lazy = opts.lazy || 0;           // chance to hesitate on a beat
    this.margin = opts.margin || 0;       // penalty for passing close to a threat in our lane (early dodges)
    this.rng = mulberry32(opts.seed || 1);
    this.jumpBeats = 0;
    this.stormBeats = 0;
    this.lastStorm = null;
  }

  foodValue(c) {
    if (this.priority === 'evade') return 0;
    if (c.kind === 'shark') return this.priority === 'juvenile' ? 10 : 3.2;
    return this.priority === 'juvenile' ? 0.05 : 1;
  }

  decide(sim) {
    this.k = sim.speedScale;
    if (sim.state !== 'play') return 0;
    if (this.lazy && this.rng() < this.lazy) return 0;
    const p = sim.player;
    const storm = sim.activeStorm;
    if (storm.id !== this.lastStorm) { this.lastStorm = storm.id; this.stormBeats = 0; }
    this.stormBeats++;
    // hunger for progress: beats since the last meal (a stuck bot heads out)
    if (sim.eaten !== this.lastEaten) { this.lastEaten = sim.eaten; this.idle = 0; }
    this.idle = (this.idle || 0) + 1;
    if (p.mode === 'jump') return this.decideJump(sim);
    this.jumpBeats = 0;
    if (p.mode !== 'stream' && p.mode !== 'glide') return 0;
    // sated: head for the outer lane and leap (the finale)
    const leaving = sim.sated || (this.priority === 'balanced' && this.shouldLeave(sim, storm));
    if (leaving && p.ring === storm.n - 1 && !p.glide) return 1;
    return this.plan(sim, storm, leaving);
  }

  decideJump(sim) {
    this.jumpBeats++;
    if (sim.sated) return 1; // the finale: leap out of the atmosphere
    const t = sim.jumpTarget();
    if (!t.storm) return 0;
    const fresh = !sim.visited.has(t.storm.id);
    if (t.direct && fresh) return 1;
    if (t.direct && this.jumpBeats > 40) return 1;
    if (this.jumpBeats > 90) return 1;
    return 0;
  }

  /** beats without a meal before a stuck bot heads out (longer at slow game speeds) */
  idleLimit() { return 40 * Math.max(1, 2 / this.k); }

  shouldLeave(sim, storm) {
    const cs = storm.state.creatures;
    let food = 0;
    for (const c of cs) {
      if (!c.alive) continue;
      if (c.kind === 'fish' && c.state === 'rest' && c.wakeAt - sim.beat > 5) food++;
      if (c.kind === 'shark' && c.role === 'juv' && this.stormBeats < 90) food++;
    }
    return food === 0 || this.idle > this.idleLimit();
  }

  predictCreatures(sim, storm) {
    const out = [];
    const beat0 = sim.beat;
    for (const c of storm.state.creatures) {
      if (!c.alive) continue;
      const m = cloneMover(c);
      const xs = new Float32Array(STEPS + 1), ys = new Float32Array(STEPS + 1), rs = new Float32Array(STEPS + 1);
      const angs = new Float32Array(STEPS + 1);
      xs[0] = c.x; ys[0] = c.y; rs[0] = c.r; angs[0] = c.angle;
      const fake = { kind: c.kind, state: c.state, speed: c.speed };
      let wakeStep = c.kind === 'fish' && c.state === 'armed' ? 0 : Infinity;
      if (c.kind === 'fish' && c.state === 'rest') wakeStep = Math.max(0, Math.round((c.wakeAt - beat0) / DT));
      for (let k = 1; k <= STEPS; k++) {
        const b = beat0 + (k - 1) * DT;
        if (c.kind === 'shark' && c.intent && Math.abs(b - (Math.floor(beat0) + 1)) < DT / 2) {
          const plan = m.glide ? null : planMove(storm, m, c.intent);
          if (plan && !plan.hop && plan.toRing < storm.n) startGlideTo(m, storm, plan);
        }
        if (k >= wakeStep) fake.state = 'armed';
        advanceMover(m, storm, speedOf(fake) * this.k, DT, b);
        [xs[k], ys[k]] = moverXY(m, storm);
        rs[k] = m.r; angs[k] = m.angle;
      }
      out.push({ c, xs, ys, rs, angs, wakeStep, rad: radiusOf(c), hl: sharkHalfLen(c), finalRing: m.glide ? m.glide.toRing : m.ring, finalAngle: m.angle });
    }
    return out;
  }

  plan(sim, storm, leaving) {
    const p = sim.player;
    const preds = this.predictCreatures(sim, storm);
    const n = storm.n;
    const base = p.glide ? p.glide.toRing : p.ring;
    let best = null, bestScore = -Infinity;
    const prev = this.prevPlan;
    for (const m0 of [-1, 0, 1]) for (const m1 of [-1, 0, 1]) for (const m2 of [-1, 0, 1]) {
      const seq = [m0, m1, m2];
      let ring = base, ok = true;
      for (const m of seq) { ring += m; if (ring < 0 || ring > n - 1) ok = false; }
      if (!ok) continue;
      let s = this.scoreSeq(sim, storm, preds, seq, leaving);
      // commitment: prefer continuing the previous plan (avoids dithering)
      if (prev && seq[0] === prev[1] && seq[1] === prev[2]) s += 0.4;
      // back-and-forth hops are rarely worth it
      if (m0 && m1 === -m0) s -= 0.15;
      if (m1 && m2 === -m1) s -= 0.1;
      if (s > bestScore) { bestScore = s; best = seq; }
    }
    this.prevPlan = best;
    return best ? best[0] : 0;
  }

  scoreSeq(sim, storm, preds, seq, leaving) {
    const p = sim.player;
    const m = cloneMover(p);
    const beat0 = sim.beat;
    let score = 0;
    const eaten = new Set(), close = new Set();
    for (let i = 0; i < seq.length; i++) if (seq[i] !== 0) score -= 0.02 * (i + 1);
    for (let k = 1; k <= STEPS; k++) {
      const tb = (k - 1) * DT;
      const mi = Math.round(tb);
      if (Math.abs(tb - mi) < DT / 2 && mi < seq.length && seq[mi] !== 0) {
        const plan = planMove(storm, m, seq[mi]);
        if (!plan || plan.toRing >= storm.n) return -1e9; // no lane that way
        startGlideTo(m, storm, plan);
      }
      advanceMover(m, storm, CFG.playerSpeed * this.k, DT, beat0 + tb);
      const [x, y] = moverXY(m, storm);
      for (const pr of preds) {
        if (eaten.has(pr)) continue;
        let dx = pr.xs[k] - x, dy = pr.ys[k] - y;
        if (pr.hl) {
          // a shark's hit shape is a capsule along its heading
          let hx = pr.xs[k] - pr.xs[k - 1], hy = pr.ys[k] - pr.ys[k - 1];
          const hn = Math.hypot(hx, hy) || 1; hx /= hn; hy /= hn;
          const t = Math.max(-pr.hl, Math.min(pr.hl, -(dx * hx + dy * hy)));
          dx += hx * t; dy += hy * t;
        }
        const d2 = dx * dx + dy * dy;
        const threat = pr.c.kind === 'fish' ? k >= pr.wakeStep : pr.c.role === 'pred';
        const rr = CFG.playerRadius + (threat && pr.c.kind === 'fish' ? CFG.fishArmedRadius : pr.rad) + (threat ? 0.15 : -0.05);
        if (d2 < rr * rr) {
          if (threat) return -1000 + k;
          eaten.add(pr);
          score += this.foodValue(pr.c) * (1 - 0.01 * k) * 2;
        } else if (this.margin && threat && !close.has(pr) && Math.abs(pr.rs[k] - m.r) < 0.6 && d2 < 2.6 * 2.6) {
          // a cautious player leaves a lane early rather than shaving past a threat
          close.add(pr); score -= this.margin;
        } else if (threat && pr.c.kind === 'shark') {
          // predators may hop into our stream: keep clear of the adjacent one
          if (Math.abs(pr.rs[k] - m.r) < 1.3 && d2 < (2.2 + pr.hl) * (2.2 + pr.hl)) score -= 30;
        }
      }
    }
    // ---- terminal heuristic
    const ring = m.glide ? m.glide.toRing : m.ring;
    const ang = m.angle;
    const beatH = beat0 + H;
    if (leaving) {
      score -= (storm.n - 1 - ring) * (2 + Math.max(0, this.idle - this.idleLimit()) * 0.5);
    } else {
      let bestF = 0, sumF = 0;
      for (const pr of preds) {
        if (eaten.has(pr) || !isFood(pr.c)) continue;
        const v = this.foodValue(pr.c);
        if (v <= 0) continue;
        const T = this.reachTime(storm, ring, ang, pr.finalRing, pr.finalAngle, speedOf(pr.c) * this.k, beatH);
        if (pr.c.kind === 'fish' && pr.c.wakeAt - beatH < T + 2) continue;
        const f = v * Math.exp(-T / 10);
        bestF = Math.max(bestF, f); sumF += f;
      }
      score += bestF + 0.25 * sumF;
    }
    // ---- terminal danger: threats bearing down in our final stream
    const rr = ringRadius(storm, ring);
    const dMe = dirAt(storm, ring, beatH);
    for (const pr of preds) {
      const c = pr.c;
      const threat = c.kind === 'fish' ? STEPS >= pr.wakeStep : c.role === 'pred';
      if (!threat) continue;
      if (Math.abs(pr.rs[STEPS] - rr) > 0.6) continue;
      const dC = dirAt(storm, pr.finalRing, beatH);
      const wRel = this.k * (dMe * CFG.playerSpeed - dC * speedOf(c)) / meanR(storm, rr); // our angular speed relative to it
      if (Math.abs(wRel) < 1e-4) continue;
      const gap = wrap((pr.angs[STEPS] - ang) * Math.sign(wRel));
      const tc = gap / Math.abs(wRel);
      if (tc < 4) score -= 60 / (1 + tc);
    }
    return score;
  }

  /**
   * Beats to intercept a fast target on ring fr: try "hop to ring k, wait w
   * beats, hop to fr" plans analytically and take the quickest meeting.
   */
  interceptTime(storm, pr, pa, fr, fa, fv, beat) {
    const n = storm.n;
    const om = [];
    for (let q = 0; q < n; q++) om.push((dirAt(storm, q, beat) * CFG.playerSpeed * this.k) / meanR(storm, ringRadius(storm, q)));
    const rf = meanR(storm, ringRadius(storm, fr));
    const wf = (dirAt(storm, fr, beat) * fv) / rf;
    const relF = om[fr] - wf;
    let best = Infinity;
    for (let k = 0; k < n; k++) {
      let a = pa, t = 0;
      for (let q = pr; q !== k; ) { q += Math.sign(k - q); a += om[q]; t += 1; }
      for (let w = 0; w <= 32; w++) {
        let a2 = a + om[k] * w, t2 = t + w;
        for (let q = k; q !== fr; ) { q += Math.sign(fr - q); a2 += om[q]; t2 += 1; }
        if (t2 >= best) break;
        const d = angDiff(a2, fa + wf * t2);
        let meet;
        if (Math.abs(d) * rf < 0.6) meet = 0;
        else if (Math.abs(relF) > 1e-4 && Math.sign(d) === Math.sign(relF)) meet = Math.abs(d) / Math.abs(relF);
        else continue;
        best = Math.min(best, t2 + meet);
      }
    }
    return best;
  }

  /** Rough beats needed to intercept a target moving on ring fr at angle fa. */
  reachTime(storm, pr, pa, fr, fa, fv, beat) {
    if (fv > CFG.playerSpeed * this.k * 0.9) return this.interceptTime(storm, pr, pa, fr, fa, fv, beat);
    let best = Infinity;
    const wf = (dirAt(storm, fr, beat) * fv) / meanR(storm, ringRadius(storm, fr));
    for (let k = 0; k < storm.n; k++) {
      const changes = Math.abs(pr - k) + Math.abs(k - fr);
      const wp = (dirAt(storm, k, beat) * CFG.playerSpeed * this.k) / meanR(storm, ringRadius(storm, k));
      const rel = wp - wf;
      if (Math.abs(rel) < 1e-3) { if (k === fr && Math.abs(angDiff(pa, fa)) < 0.1) best = Math.min(best, changes); continue; }
      const gap = wrap((fa - pa) * Math.sign(rel));
      const t = gap / Math.abs(rel);
      best = Math.min(best, Math.max(t, changes) + 0.6 * changes);
    }
    return best;
  }
}

/** mean radius of a lane (perimeter / 2 pi): converts arc speeds to mean parameter rates on an ellipse */
function meanR(storm, r) { return lanePerimeter(famOf(storm, Math.max(0, Math.round((r - CFG.ringR0) / CFG.ringSpacing))), r) / TAU; }

/** Drive a sim with a bot for up to maxBeats, deciding exactly on the beat. */
export function runBot(sim, bot, maxBeats, onBeat) {
  for (let b = 0; b < maxBeats; b++) {
    const dir = bot.decide(sim);
    if (dir && bot.missRate && bot.rng() < bot.missRate) {
      // a sloppy press: lands mid-beat
      sim.step(0.45); sim.input(dir, sim.beat); sim.step(0.55);
    } else {
      if (dir) sim.input(dir, sim.beat);
      sim.step(1);
    }
    if (onBeat && onBeat(sim) === false) break;
    if (sim.state === 'ascent') break;
  }
  return sim;
}
