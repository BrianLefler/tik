// Pure game simulation. No three.js, DOM or audio. Driven by step(dtBeats)
// and input(dir, beatTime). Everything is simulated in beat-time.
import { CFG } from './config.js';
import { World, ringRadiusN } from './world.js';
import { mulberry32, hash, range, irange } from './rng.js';
import { TAU, wrap, angDiff, lanePos, laneTan, jac, arcDist, lanePerimeter, locate, lineEnter, waistHop, lobeSide } from './geom.js';

export { TAU, wrap, angDiff };
export const smooth = (t) => t * t * (3 - 2 * t);

/** lane radius of a ring (ring n = the launch orbit, one gap outside the outer lane) */
export function ringRadius(storm, ring) {
  if (ring >= storm.n) return ringRadiusN(storm.n - 1) + CFG.orbitGap;
  return ringRadiusN(ring);
}

/** Direction (+1 CCW / -1 CW) of a stream. Currents never reverse; `beat` is kept for API stability. */
export function dirAt(storm, ring, beat) { // eslint-disable-line no-unused-vars
  return storm.state.streams[Math.min(ring, storm.n - 1)].dir;
}

/**
 * The lane family a lane belongs to (see geom.js): the storm itself for an ellipse;
 * for a figure-8, the shared peanut loop (outer lane and launch orbit) or a lobe.
 */
export function famOf(storm, ring, lobe = 0) {
  const f = storm.fig8;
  if (!f) return storm;
  return ring >= storm.n ? f.orbit : ring === storm.n - 1 ? f.peanut : f.lobes[lobe || 0].fam;
}

/** the lane a mover is heading for: {ring, lobe} */
const destOf = (m) => (m.glide ? { ring: m.glide.toRing, lobe: m.glide.toLobe ?? m.lobe ?? 0 } : { ring: m.ring, lobe: m.lobe || 0 });

/**
 * Advance a ring-bound mover (player or creature). Returns true when a glide finishes.
 * A glide within one lane family keeps a single parameter and slides along the shared
 * normal; a glide between families (a figure-8's lobes and its shared outer lane, or
 * the waist crossing) runs on both lanes at once and blends between them.
 */
export function advanceMover(m, storm, speed, dt, beat) {
  if (m.glide) {
    const g = m.glide;
    g.t = Math.min(1, g.t + dt / g.dur);
    const s = smooth(g.t);
    m.r = g.fromR + (g.toR - g.fromR) * s;
    if (g.aligned) {
      const d = dirAt(storm, g.fromRing, beat) * (1 - s) + dirAt(storm, g.toRing, beat) * s;
      m.angle += angStep(famOf(storm, g.toRing, g.toLobe ?? m.lobe), m.r, m.angle, d * speed * dt);
    } else {
      g.uFrom += angStep(famOf(storm, g.fromRing, g.fromLobe), g.fromR, g.uFrom, dirAt(storm, g.fromRing, beat) * speed * dt);
      m.angle += angStep(famOf(storm, g.toRing, g.toLobe), g.toR, m.angle, dirAt(storm, g.toRing, beat) * speed * dt);
    }
    if (g.t >= 1) {
      m.ring = g.toRing; m.r = g.toR; m.lobe = g.toLobe ?? m.lobe; m.glide = null;
      m.angle = wrap(m.angle);
      return true;
    }
    return false;
  }
  m.r = ringRadius(storm, m.ring);
  m.angle += angStep(famOf(storm, m.ring, m.lobe), m.r, m.angle, dirAt(storm, m.ring, beat) * speed * dt);
  return false;
}

/** arc length ahead from parameter `from` to `to` travelling in direction dir (0..perimeter) */
export function arcAhead(storm, r, from, to, dir) {
  const g = wrap((to - from) * dir);
  return g * jac(storm, r, from + (dir * g) / 2);
}

/** parameter change that moves `ds` units of arc along lane radius r from t (midpoint rule) */
export function angStep(storm, r, t, ds) {
  const g0 = ds / jac(storm, r, t);
  return ds / jac(storm, r, t + g0 / 2);
}

/**
 * Where a lane move would take a mover: dir +1 outward, -1 inward. Returns
 * {toRing, toLobe, u (parameter on the new lane), aligned, hop} or null if there is
 * no lane that way (or {orbit} past the outer lane). On a figure-8, inward from the
 * shared outer lane goes into the lobe on that side, except along the waist, where
 * it crosses to the other side of the same outer lane (hop).
 */
export function planMove(storm, m, dir) {
  const { ring: from, lobe } = destOf(m);
  const n = storm.n;
  const to = from + dir;
  if (!storm.fig8) {
    if (to < 0) return null;
    return { toRing: Math.min(to, n), toLobe: 0, u: m.angle, aligned: true, hop: false };
  }
  const f = storm.fig8;
  if (dir > 0) {
    if (from >= n) return { toRing: n, toLobe: lobe, u: m.angle, aligned: true, hop: false };
    if (from === n - 1) {
      // out onto the launch orbit (its own loop round the same lobes): straight out along the normal
      const [x, y] = lanePos(f.peanut, ringRadius(storm, n), m.angle);
      return { toRing: n, toLobe: lobe, u: locate(f.orbit, x, y).t, aligned: false, hop: false };
    }
    if (to === n - 1) {
      const [x, y] = lanePos(f.lobes[lobe].fam, ringRadiusN(n - 1), m.angle);
      return { toRing: n - 1, toLobe: lobe, u: locate(f.peanut, x, y).t, aligned: false, hop: false };
    }
    return { toRing: to, toLobe: lobe, u: m.angle, aligned: true, hop: false };
  }
  if (from >= n) {
    const [x, y] = lanePos(f.orbit, ringRadiusN(n - 1), m.angle);
    return { toRing: n - 1, toLobe: lobe, u: locate(f.peanut, x, y).t, aligned: false, hop: false };
  }
  if (from === n - 1) {
    const h = waistHop(f.peanut, m.angle);
    if (h !== null) return { toRing: n - 1, toLobe: lobe, u: h, aligned: false, hop: true };
    // one lane in: the nearer lobe's outermost inner lane, straight in from where you are
    // (never a long slide across the waist)
    const [px, py] = lanePos(f.peanut, ringRadiusN(n - 1), m.angle);
    let best = null;
    for (let lb = 0; lb < 2; lb++) {
      if (n - 2 < f.lobes[lb].minRing) continue;
      const fam = f.lobes[lb].fam;
      const u = locate(fam, px, py).t;
      const [qx, qy] = lanePos(fam, ringRadiusN(n - 2), u);
      const d = Math.hypot(qx - px, qy - py);
      if (!best || d < best.d) best = { d, lb, u };
    }
    if (!best) return null;
    return { toRing: n - 2, toLobe: best.lb, u: best.u, aligned: false, hop: false };
  }
  if (to < f.lobes[lobe].minRing) return null;
  return { toRing: to, toLobe: lobe, u: m.angle, aligned: true, hop: false };
}

/** start a lane move planned by planMove */
export function startGlideTo(m, storm, plan, dur = CFG.glideBeats) {
  const toR = ringRadius(storm, plan.toRing);
  const cur = m.glide;
  if (plan.aligned && !(cur && !cur.aligned)) {
    m.glide = { fromRing: cur ? cur.toRing : m.ring, toRing: plan.toRing, toLobe: plan.toLobe, fromR: m.r, toR, t: 0, dur, aligned: true };
    m.angle = plan.u;
    return;
  }
  // between lane families: run on both lanes and blend (starting from where it is now)
  const d0 = destOf(m);
  const fromFam = famOf(storm, d0.ring, d0.lobe);
  const fromR = ringRadius(storm, d0.ring);
  const [fx, fy] = lanePos(fromFam, fromR, m.angle);
  const [cx, cy] = moverXY(m, storm);
  m.glide = {
    fromRing: d0.ring, fromLobe: d0.lobe, uFrom: m.angle, fromR, dx: cx - fx, dy: cy - fy,
    toRing: plan.toRing, toLobe: plan.toLobe, toR, t: 0, dur, aligned: false, hop: plan.hop,
  };
  m.r = fromR;
  m.angle = plan.u;
}

/** legacy: glide to a ring (ellipse storms, or any move planMove would make) */
export function startGlide(m, storm, toRing, dur = CFG.glideBeats) {
  const { ring: from } = destOf(m);
  const plan = toRing === from ? null : planMove(storm, m, Math.sign(toRing - from));
  if (plan) { plan.toRing = storm.fig8 ? plan.toRing : toRing; startGlideTo(m, storm, plan, dur); }
}

/**
 * Where the straight line from (x, y) along unit (hx, hy) first crosses storm s's
 * outer lane band (the lane's outer edge plus a small tolerance). With `lane`, the
 * point where it meets the lane's centre line (or its closest approach if it only
 * grazes the band). Returns {t, angle} or null.
 */
export function lineHit(storm, x, y, hx, hy, lane = false) {
  const s = famOf(storm, storm.n - 1);
  const Rl = ringRadius(storm, storm.n - 1);
  const band = lineEnter(s, x, y, hx, hy, Rl + CFG.ringSpacing / 2 + CFG.aimTolerance);
  if (!band) return null;
  if (!lane) return { t: band.d, angle: band.t };
  const c = lineEnter(s, x, y, hx, hy, Rl);
  if (c) return { t: c.d, angle: c.t };
  // grazes the band only: its closest approach to the lane
  let best = band.d, bestR = Infinity;
  for (let d = band.d; d < band.d + 2 * (storm.outerR + 2); d += 0.25) {
    const r = locate(s, x + hx * d, y + hy * d).r;
    if (r < bestR) { bestR = r; best = d; } else if (r > bestR + 0.5) break;
  }
  return { t: best, angle: locate(s, x + hx * best, y + hy * best).t };
}

/** cubic Hermite point and tangent: c = {x0, y0, t0x, t0y, x1, y1, t1x, t1y} */
export function hermite(c, u) {
  const u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  const d00 = 6 * u2 - 6 * u, d10 = 3 * u2 - 4 * u + 1, d01 = -6 * u2 + 6 * u, d11 = 3 * u2 - 2 * u;
  return [
    h00 * c.x0 + h10 * c.t0x + h01 * c.x1 + h11 * c.t1x,
    h00 * c.y0 + h10 * c.t0y + h01 * c.y1 + h11 * c.t1y,
    d00 * c.x0 + d10 * c.t0x + d01 * c.x1 + d11 * c.t1x,
    d00 * c.y0 + d10 * c.t0y + d01 * c.y1 + d11 * c.t1y,
  ];
}

/** unit heading of a ring-bound mover: along its lane's flow (blended while gliding) */
export function headingOf(m, storm) {
  const d = m.glide ? (dirAt(storm, m.glide.toRing) || 1) : dirAt(storm, Math.min(m.ring, storm.n - 1));
  const { ring, lobe } = destOf(m);
  const [tx, ty] = laneTan(famOf(storm, ring, lobe), m.angle);
  return [tx * d, ty * d];
}

export function moverXY(m, storm) {
  const g = m.glide;
  if (g && !g.aligned) {
    const s = smooth(g.t);
    const [ax, ay] = lanePos(famOf(storm, g.fromRing, g.fromLobe), g.fromR, g.uFrom);
    const [bx, by] = lanePos(famOf(storm, g.toRing, g.toLobe), g.toR, m.angle);
    return [(ax + g.dx) * (1 - s) + bx * s, (ay + g.dy) * (1 - s) + by * s];
  }
  const { ring, lobe } = destOf(m);
  return lanePos(famOf(storm, ring, lobe), m.r, m.angle);
}

export function speedOf(c) {
  if (c.kind === 'fish') return CFG.fishSpeed;
  return c.speed;
}
/**
 * A rival shark's drawn size relative to the player. Every shark must fit inside
 * its own lane: the player fills ~84% of a lane's width, a big predator ~96%.
 */
export function sharkRel(c) {
  if (c.role !== 'pred') return Math.min(1, c.size * 1.15);
  const k = Math.min(1, Math.max(0, (c.size - 1.3) / 0.45));
  return Math.min(CFG.predFit / CFG.playerFit, 1.06 + 0.09 * k);
}
/**
 * A rival's drawn LENGTH relative to the player (its span stays lane-sized):
 * predators are 1.8-2.2x your length, juveniles 0.5-0.6x.
 */
export function sharkLenRel(c) {
  if (c.role === 'pred') return 1.8 + 0.4 * Math.min(1, Math.max(0, (c.size - 1.3) / 0.45));
  return 0.5 + 0.1 * Math.min(1, Math.max(0, (c.size - 0.55) / 0.25));
}
/**
 * Half-length of a shark's hit capsule (the straight part, beyond the radius at
 * each end), so a long predator is dangerous along its body, not just at a dot.
 */
export function sharkHalfLen(c) {
  if (c.kind !== 'shark') return 0;
  return Math.max(0, CFG.playerHalfLen * sharkLenRel(c) * 0.85 - radiusOf(c));
}
/**
 * Distance from (px, py) to creature c's hit shape: a capsule along its heading
 * for sharks, a point otherwise. hx, hy: c's unit heading.
 */
export function shapeDist(c, px, py, hx, hy) {
  const hl = sharkHalfLen(c);
  let dx = px - c.x, dy = py - c.y;
  if (hl > 0) {
    const t = Math.max(-hl, Math.min(hl, dx * hx + dy * hy));
    dx -= hx * t; dy -= hy * t;
  }
  return Math.hypot(dx, dy);
}
/** how far a slowfish has swollen towards waking (0 calm .. 1 about to arm) */
export function swellOf(c, beat) {
  if (c.kind !== 'fish') return 0;
  if (c.state === 'armed') return 1;
  if (!(c.wakeAt < Infinity) || beat === undefined) return 0;
  if (c.wakeSec < Infinity && !c.warned) return 0; // only a telegraphed fish swells
  return Math.max(0, Math.min(1, 1 - (c.wakeAt - beat) / CFG.wakeWarnBeats));
}
/** collision radius, matching the drawn size (a waking slowfish swells) */
export function radiusOf(c, beat) {
  if (c.kind === 'fish') {
    if (c.state === 'armed') return CFG.fishArmedRadius;
    return CFG.fishRestRadius + (CFG.fishSwellRadius - CFG.fishRestRadius) * swellOf(c, beat);
  }
  return CFG.playerRadius * sharkRel(c); // matches the drawn shark
}
/** A storm's fixed current directions: the first draws of its materialisation rng. */
function drawDirs(rng, storm) {
  const out = [];
  let dir = rng() < 0.5 ? 1 : -1;
  for (let k = 0; k < storm.n; k++) {
    // the first storm alternates, so the warm / cool direction colours read at once
    if (k > 0 && (storm.first || rng() < 0.55)) dir = -dir;
    out.push(dir);
  }
  return out;
}

export const isThreat = (c) => (c.kind === 'fish' ? c.state === 'armed' : c.role === 'pred');
export const isFood = (c) => (c.kind === 'fish' ? c.state === 'rest' : c.role === 'juv');

let NEXT_ID = 1;
export function makeFish(ring, angle, state = 'rest') {
  return { id: NEXT_ID++, kind: 'fish', state, ring, r: ringRadiusN(ring), angle, glide: null, wakeAt: Infinity, wakeSec: Infinity, alive: true, x: 0, y: 0 };
}
export function makeShark(role, ring, angle, size) {
  return {
    id: NEXT_ID++, kind: 'shark', role, size: size ?? (role === 'juv' ? 0.7 : 1.5),
    speed: role === 'juv' ? CFG.juvSpeed : CFG.predSpeed,
    ring, r: ringRadiusN(ring), angle, glide: null, cooldown: 1, intent: 0, alive: true, x: 0, y: 0,
  };
}

export class Sim {
  constructor({ seed = 1, beat = 0, speedScale = CFG.defaultSpeedScale, prepScale = CFG.defaultPrepScale, offbeatMode = CFG.offbeatMode, rise = CFG.creepPerBeat, window = CFG.windowBeats, fig8 = false } = {}) {
    this.seed = seed >>> 0;
    this.forceFig8 = fig8;      // debug: the storms next to the start are figure-8s
    this.offbeatMode = offbeatMode; // 'slow' | 'flounder': what an off-beat move does
    this.rise = rise;               // tempo creep per clean beat (fraction, e.g. 0.005 = +0.5%)
    this.windowFrac = window;       // beat window: +/- this fraction of a beat counts as on the beat
    this.speedScale = speedScale; // global movement multiplier (not the tempo)
    this.prepScale = prepScale;   // extra movement multiplier while in jump view
    this.beat = beat;       // monotonic world beat clock (never reset)
    this.events = [];
    this.totalDeaths = 0;
    this.resetRun();
  }

  get effBpm() { return this.bpm; }
  /** true while orbiting outside the storm (or gliding to/from that orbit) */
  get inJumpView() {
    const p = this.player;
    if (p.mode === 'jump') return true;
    if (p.mode !== 'glide' || !p.glide) return false;
    const n = this.activeStorm.n;
    return p.glide.toRing >= n || p.glide.fromRing >= n;
  }
  /** movement multiplier right now */
  get moveScale() { return this.speedScale * (this.player.mode === 'jump' ? this.prepScale : 1); }
  get activeStorm() { return this.world.byId(this.activeId); }

  emit(type, data = {}) { this.events.push({ type, beat: this.beat, ...data }); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  // ---------------------------------------------------------------- run setup
  resetRun() {
    this.world = new World(this.seed, { fig8: this.forceFig8 });
    this.rng = mulberry32(hash(this.seed, 4242));
    this.bpm = CFG.baseBpm;
    this.hunger = CFG.hungerStart;
    this.combo = 0;
    this.bestCombo = 0;
    this.runBeats = 0;
    this.runSecs = 0;
    this.moves = 0;
    this.misses = 0;
    this.eaten = 0;
    this.visited = new Set();
    this.state = 'play'; // play | ascent (the finale: the run is over)
    this.sated = false;  // the bar is full: it stays full (no drain), hazards still kill, the next launch is the finale
    this.lastMoveBeat = -999;
    this.skipCreep = 0; // beats left without tempo creep (after an off-beat 'slow' move)
    this.player = {
      mode: 'stream', ring: 2, r: ringRadiusN(2), angle: Math.PI / 2, glide: null,
      flounder: null, windup: null, deadT: 0, cause: null, x: 0, y: 0, hx: 1, hy: 0, flight: null,
    };
    const first = this.world.cell(0, 0);
    this.activeId = first.id;
    this.enterStorm(first, first.n - 1, Math.PI / 2, true); // start in the refuge (outer) lane
  }

  /** Lane directions of any storm, without materialising its creatures (for distant rendering). */
  laneDirs(storm) {
    if (storm.state) return storm.state.streams.map((s) => s.dir);
    if (!storm._dirs) storm._dirs = drawDirs(mulberry32(hash(this.seed, storm.i, storm.j, 99)), storm);
    return storm._dirs;
  }

  materialize(storm) {
    if (storm.state) return storm;
    const rng = mulberry32(hash(this.seed, storm.i, storm.j, 99));
    const n = storm.n;
    const d = storm.first ? 0 : storm.dist; // difficulty 1..
    const streams = drawDirs(rng, storm).map((dir) => ({ dir }));
    if (storm.fig8) return this._materializeFig8(storm, rng, streams, d);
    // The outer lane is every storm's refuge: it never holds a blowfish (its
    // slowfish never wake), so arrivals land among food, a survivable route
    // always exists, and the gates live in the inner lanes.
    const safe = n - 1;
    const creatures = [];
    const free = (ring, a, gap = 1.7) => !creatures.some((c) => c.ring === ring && arcDist(storm, ringRadiusN(ring), c.angle, a) < gap);
    const add = (ring, a, state = 'rest') => {
      a = wrap(a);
      if (state === 'armed' && ring === safe) state = 'rest';
      if (!free(ring, a)) return null;
      const f = makeFish(ring, a, state);
      if (ring === safe) f.noWake = true;
      creatures.push(f);
      return f;
    };
    const scatter = (ring, state, avoid) => {
      for (let tries = 0; tries < 30; tries++) {
        const a = rng() * TAU;
        if (avoid !== undefined && arcDist(storm, ringRadiusN(ring), a, avoid) < 5) continue;
        if (free(ring, a, 2.4)) return add(ring, a, state);
      }
      return null;
    };
    if (storm.first) {
      // Gentle tutorial storm: a short barrier with a gap, pickups around it.
      const start = Math.PI / 2;
      const gate = wrap(start + Math.PI);
      add(0, gate, 'armed');
      add(1, gate, 'armed');
      add(2, gate + 0.35);                    // pickup in the gap (the outer lane), just past the gate
      for (let k = 0; k < 6; k++) scatter(k % n, 'rest', start);
    } else {
      // Gates: walls of armed fish across adjacent lanes with at least one gap,
      // pickups tucked just behind them.
      const gates = 1 + Math.floor(n / 3) + (d > 2.5 ? 1 : 0);
      const theta0 = rng() * TAU;
      for (let g = 0; g < gates; g++) {
        const theta = theta0 + ((g + 0.2 + rng() * 0.6) / gates) * TAU;
        // gates live in the inner lanes (the outer lane is the refuge)
        const inner = Math.max(1, n - 1);
        const len = Math.min(inner, 2 + irange(rng, 0, Math.min(3, n - 1)));
        const s0 = irange(rng, 0, inner - len);
        const gapRing = s0 + irange(rng, 0, len - 1);
        for (let k = s0; k < s0 + len; k++) {
          if (k === gapRing || k === safe) continue;
          add(k, theta + (rng() - 0.5) * 0.08 / Math.max(1, k), 'armed');
        }
        const rg = ringRadiusN(gapRing);
        const sgn = streams[gapRing].dir;
        add(gapRing, theta + angStep(storm, rg, theta, sgn * 1.9)); // in the gap, just past the wall
        const behind = Math.min(n - 1, Math.max(0, gapRing + (rng() < 0.5 ? 1 : -1)));
        if (behind !== gapRing) add(behind, theta + angStep(storm, ringRadiusN(behind), theta, streams[behind].dir * 2.6));
      }
      // scatter scaled by lane perimeter
      for (let k = 0; k < n; k++) {
        const circ = lanePerimeter(storm, ringRadiusN(k));
        const food = Math.round((circ / 15) * (0.7 + rng() * 0.6));
        for (let i = 0; i < food; i++) scatter(k, 'rest');
        if (k === safe) continue;
        const bombs = Math.floor((circ / 30) * Math.min(1.6, 0.35 + 0.22 * d) + rng());
        for (let i = 0; i < bombs; i++) scatter(k, 'armed');
      }
      if (n >= 3) {
        const juvN = (rng() < 0.75 ? 1 : 0) + (d > 2.5 && rng() < 0.4 ? 1 : 0);
        for (let k = 0; k < juvN; k++) {
          const ring = irange(rng, 0, n - 1);
          creatures.push(makeShark('juv', ring, rng() * TAU, range(rng, 0.55, 0.8)));
        }
        const predN = d >= 1.9 && rng() < Math.min(0.8, 0.35 + 0.12 * d) ? (d > 3.5 && rng() < 0.3 ? 2 : 1) : 0;
        for (let k = 0; k < predN; k++) {
          const ring = irange(rng, 0, n - 1);
          creatures.push(makeShark('pred', ring, rng() * TAU, range(rng, 1.3, 1.75)));
        }
      }
    }
    for (const c of creatures) [c.x, c.y] = moverXY(c, storm);
    storm.state = { streams, creatures, entered: false, d, safe, rngSeed: hash(this.seed, storm.i, storm.j, 7) };
    return storm;
  }

  /**
   * A figure-8: each lobe gets its own gates and scatter in its inner lanes; the
   * shared outer lane (the refuge, as everywhere) carries food round both lobes.
   */
  _materializeFig8(storm, rng, streams, d) {
    const n = storm.n, safe = n - 1;
    const { lobes } = storm.fig8;
    const creatures = [];
    const fam = (ring, lobe) => famOf(storm, ring, lobe);
    const same = (c, ring, lobe) => c.ring === ring && (ring === safe || (c.lobe || 0) === lobe);
    const free = (ring, lobe, a, gap = 1.7) => !creatures.some((c) => same(c, ring, lobe) && arcDist(fam(ring, lobe), ringRadiusN(ring), c.angle, a) < gap);
    const add = (ring, lobe, a, state = 'rest') => {
      a = wrap(a);
      if (state === 'armed' && ring === safe) state = 'rest';
      if (!free(ring, lobe, a)) return null;
      const f = makeFish(ring, a, state);
      f.lobe = ring === safe ? 0 : lobe;
      if (ring === safe) f.noWake = true;
      creatures.push(f);
      return f;
    };
    const scatter = (ring, lobe, state) => {
      for (let tries = 0; tries < 30; tries++) {
        const a = rng() * TAU;
        if (free(ring, lobe, a, 2.4)) return add(ring, lobe, a, state);
      }
      return null;
    };
    lobes.forEach((L, lb) => {
      // one gate per lobe across its inner lanes, with a gap and a pickup just past it
      const k0 = L.minRing, k1 = n - 2;
      if (k1 > k0) {
        const theta = rng() * TAU;
        const gapRing = irange(rng, k0, k1);
        for (let k = k0; k <= k1; k++) if (k !== gapRing) add(k, lb, theta + (rng() - 0.5) * 0.06, 'armed');
        add(gapRing, lb, theta + angStep(fam(gapRing, lb), ringRadiusN(gapRing), theta, streams[gapRing].dir * 1.9));
      }
      for (let k = k0; k <= k1; k++) {
        const circ = lanePerimeter(fam(k, lb), ringRadiusN(k));
        const food = Math.round((circ / 15) * (0.7 + rng() * 0.6));
        for (let i = 0; i < food; i++) scatter(k, lb, 'rest');
        const bombs = Math.floor((circ / 30) * Math.min(1.6, 0.35 + 0.22 * d) + rng());
        for (let i = 0; i < bombs; i++) scatter(k, lb, 'armed');
      }
    });
    const circ = lanePerimeter(fam(safe, 0), ringRadiusN(safe));
    const food = Math.round((circ / 15) * (0.7 + rng() * 0.6));
    for (let i = 0; i < food; i++) scatter(safe, 0, 'rest');
    // rivals: a juvenile, and further out a predator, in a random lane of either lobe
    const placeShark = (role, size) => {
      const lb = rng() < 0.5 ? 0 : 1;
      const ring = irange(rng, lobes[lb].minRing, n - 1);
      const c = makeShark(role, ring, rng() * TAU, size);
      c.lobe = lb;
      creatures.push(c);
    };
    if (rng() < 0.75) placeShark('juv', range(rng, 0.55, 0.8));
    if (d >= 1.9 && rng() < Math.min(0.8, 0.35 + 0.12 * d)) placeShark('pred', range(rng, 1.3, 1.75));
    for (const c of creatures) [c.x, c.y] = moverXY(c, storm);
    storm.state = { streams, creatures, entered: false, d, safe, rngSeed: hash(this.seed, storm.i, storm.j, 7) };
    return storm;
  }

  enterStorm(storm, ring, angle, initial = false) {
    this.materialize(storm);
    const p = this.player;
    this.activeId = storm.id;
    p.ring = ring; p.r = ringRadius(storm, ring); p.angle = angle; p.glide = null; p.lobe = 0;
    p.mode = 'stream';
    [p.x, p.y] = moverXY(p, storm);
    const st = storm.state;
    this.visited.add(storm.id);
    if (!st.entered) {
      st.entered = true;
      const rng = mulberry32(st.rngSeed);
      // Wake timers, in SECONDS of play (the tempo climbs fast, so timers counted in
      // beats would collapse at high BPM): staggered, faster deeper into the world and
      // the more storms visited.
      const scale = storm.first ? 1.4 : Math.max(0.6, 1 - 0.05 * st.d - 0.02 * this.visited.size);
      const resting = st.creatures.filter((c) => c.kind === 'fish' && c.state === 'rest' && !c.noWake);
      resting.forEach((c, idx) => {
        const lo = CFG.wakeMinSec * scale, hi = CFG.wakeMaxSec * scale;
        c.wakeSec = this.runSecs + lo + (hi - lo) * ((idx + rng()) / Math.max(1, resting.length));
      });
    }
    this._projectWakes(st, this.beat);
    if (!initial) this.emit('arrive', { storm: storm.id });
  }

  // ---------------------------------------------------------------- rhythm
  windowBeats() {
    // never tighter than the ms floor; 0.5 means every press is on the beat
    return Math.min(0.5, Math.max(this.windowFrac, (CFG.windowMinSec * this.effBpm) / 60));
  }
  judge(beatTime) {
    const nearest = Math.round(beatTime);
    const off = beatTime - nearest;
    const w = this.windowBeats();
    const ok = Math.abs(off) <= w;
    return { ok, off, nearest, grade: !ok ? 'miss' : Math.abs(off) <= w * CFG.perfectFrac ? 'perfect' : 'good' };
  }

  /** dir: +1 outward, -1 inward. beatTime: beat position at which the input was made. */
  input(dir, beatTime = this.beat) {
    const p = this.player;
    if (this.state !== 'play') return null;
    if (p.mode === 'flounder' || p.mode === 'flight' || p.mode === 'dead') return null;
    if ((p.glide && p.glide.slow) || p.windup) return null; // a slow move must finish first
    const j = this.judge(beatTime);
    if (j.ok && j.nearest === this.lastMoveBeat) return null; // one move per beat
    const storm = this.activeStorm;
    if (!j.ok) {
      this.misses++;
      if (this.offbeatMode === 'flounder') {
        this.startFlounder(dir);
        this.emit('judge', { grade: 'miss', off: j.off, dir });
      } else {
        this.emit('judge', { grade: 'slow', off: j.off, dir });
        this.slowMove(dir);
      }
      return j;
    }
    this.lastMoveBeat = j.nearest;
    this.combo++; this.moves++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.emit('judge', { grade: j.grade, off: j.off, dir, combo: this.combo });
    if (p.mode === 'jump') {
      if (dir > 0) this.launch(); else this.cancelJump();
      return j;
    }
    const plan = planMove(storm, p, dir);
    if (!plan) { this.emit('bump', { dir }); return j; }
    startGlideTo(p, storm, plan);
    p.mode = 'glide';
    if (plan.toRing >= storm.n) { this.emit('jumpEnter', { storm: storm.id }); return j; }
    this.emit('move', { dir, ring: plan.toRing, hop: plan.hop });
    return j;
  }

  startFlounder(dir) {
    const p = this.player;
    const storm = this.activeStorm;
    const back = p.glide ? p.glide.toRing : p.ring;
    if (p.glide) p.lobe = p.glide.toLobe ?? p.lobe;
    const returnMode = back >= storm.n ? 'jump' : 'stream';
    p.flounder = { t: 0, dir, ring: back, fromR: p.r, returnMode };
    p.glide = null;
    p.mode = 'flounder';
    this.combo = 0;
    this.bpm = Math.max(CFG.baseBpm, this.bpm * (1 - CFG.flounderDrop));
    this.emit('flounder', { dir });
  }

  /**
   * 'slow' mode off-beat move: not a failure, just sluggish. The lane change
   * takes two whole beats (no input until it lands), the combo resets and the
   * tempo skips its creep meanwhile. A launch winds up for two beats first.
   */
  slowMove(dir) {
    const p = this.player;
    const storm = this.activeStorm;
    this.combo = 0;
    this.skipCreep = Math.ceil(CFG.slowGlideBeats);
    const dur = CFG.slowGlideBeats;
    if (p.mode === 'jump') {
      if (dir > 0) { p.windup = { t: 0 }; this.emit('windup', {}); }
      else { this.cancelJump(dur); p.glide.slow = true; }
      this.emit('slow', { dir });
      return;
    }
    const plan = planMove(storm, p, dir);
    if (!plan) { this.emit('bump', { dir }); return; }
    startGlideTo(p, storm, plan, dur);
    p.glide.slow = true;
    p.mode = 'glide';
    this.emit('slow', { dir });
    if (plan.toRing >= storm.n) this.emit('jumpEnter', { storm: storm.id });
    else this.emit('move', { dir, ring: plan.toRing, slow: true, hop: plan.hop });
  }

  cancelJump(dur = CFG.glideBeats) {
    const p = this.player;
    const storm = this.activeStorm;
    startGlideTo(p, storm, planMove(storm, p, -1), dur);
    p.mode = 'glide';
    this.emit('jumpCancel', {});
  }

  /** Where a launch right now would go: {storm, direct, dist, hx, hy} */
  jumpTarget() {
    const p = this.player;
    const origin = this.activeStorm;
    const d = dirAt(origin, origin.n - 1, this.beat);
    // the launch orbit's tangent in the direction of travel
    const [tx, ty] = laneTan(famOf(origin, origin.n), p.angle);
    const hx = tx * d, hy = ty * d;
    // A launch flies a TRUE straight line. It is captured only by a storm the line
    // actually crosses (its outer lane, plus a small tolerance): passing near a
    // storm does nothing, so you can thread the gap between near storms.
    let best = null;
    for (const s of this.world.stormsNear(p.x, p.y, CFG.launchRange)) {
      if (s.id === origin.id) continue;
      const hit = lineHit(s, p.x, p.y, hx, hy);
      if (hit && hit.t <= CFG.launchRange && (!best || hit.t < best.dist)) best = { storm: s, direct: true, dist: hit.t, hx, hy };
    }
    if (best) return best;
    // No hit at all: the storm nearest to the line AHEAD (never behind) takes the
    // flight, which bends late and gently towards it.
    let near = null, nd = Infinity, along = 0;
    for (const s of this.world.stormsNear(p.x, p.y, CFG.launchRange)) {
      if (s.id === origin.id) continue;
      const ox = s.cx - p.x, oy = s.cy - p.y;
      const t = ox * hx + oy * hy;
      if (t <= s.outerR) continue;
      const perp = Math.abs(ox * hy - oy * hx) - s.outerR;
      const score = perp + t * 0.08; // nearest to the line, then nearest along it
      if (score < nd) { nd = score; near = s; along = t; }
    }
    if (!near) {
      for (const s of this.world.stormsNear(p.x, p.y, CFG.launchRange)) {
        if (s.id === origin.id) continue;
        const dd = Math.hypot(s.cx - p.x, s.cy - p.y);
        if (dd < nd) { nd = dd; near = s; along = dd; }
      }
    }
    return { storm: near, direct: false, dist: along, hx, hy };
  }

  launch() {
    if (this.sated) { this.ascend(); return; }
    const p = this.player;
    const tgt = this.jumpTarget();
    p.mode = 'flight';
    p.hx = tgt.hx; p.hy = tgt.hy;
    const s = tgt.storm;
    p.flight = { originId: this.activeId, targetId: s.id, direct: tgt.direct, t: 0, steer: null, x0: p.x, y0: p.y };
    this.materialize(s);
    // plan the arrival now (refined when the final approach begins)
    const impact = this.impactAngle(s, p.x, p.y, p.hx, p.hy);
    const fs = CFG.launchSpeed * this.speedScale;
    p.flight.plan = this.safeArrival(s, impact, this.beat + tgt.dist / fs);
    this.emit('launch', { target: s.id, direct: tgt.direct, arriveAngle: p.flight.plan.angle });
    this._maybeApproach(p.flight, s);
  }

  /** flight speed: brisk, and a long flight speeds up progressively after ~8 beats */
  flightSpeed(f) {
    return CFG.launchSpeed * this.speedScale * Math.min(3, 1 + 0.15 * Math.max(0, f.t - 8));
  }

  /** Start the final approach once it is close enough: about one beat out (a direct hit), later and gentle for a fallback. */
  _maybeApproach(f, s) {
    const p = this.player;
    const fs = this.flightSpeed(f);
    if (f.direct) {
      const hit = lineHit(s, p.x, p.y, p.hx, p.hy, true);
      const lead = Math.min(CFG.approachMax, Math.max(CFG.approachMin, fs * CFG.approachBeats));
      if (hit && hit.t <= lead) this.beginApproach(f, s, hit.angle);
      return;
    }
    // fallback: straight until the closest approach to the storm is near, then a long gentle bend
    const ox = s.cx - p.x, oy = s.cy - p.y;
    const t = ox * p.hx + oy * p.hy;
    const perp = Math.abs(ox * p.hy - oy * p.hx);
    const R = s.outerR; // the outer lane's semi-major axis
    if (t - Math.sqrt(Math.max(0, R * R - Math.min(perp, R) ** 2)) <= Math.max(10, 2.2 * Math.max(0, perp - R) + 6) || t < 0) {
      const ca = locate(famOf(s, s.n - 1), p.x + p.hx * Math.max(0, t), p.y + p.hy * Math.max(0, t)).t;
      this.beginApproach(f, s, ca, true);
    }
  }

  /** Where a flight along (hx, hy) from (x, y) would first meet the storm's outer lane (angle). */
  impactAngle(s, x, y, hx, hy) {
    const hit = lineHit(s, x, y, hx, hy, true);
    if (hit) return hit.angle;
    const t = Math.max(0, (s.cx - x) * hx + (s.cy - y) * hy);
    return locate(famOf(s, s.n - 1), x + hx * t, y + hy * t).t;
  }

  /**
   * The final approach: choose the safe spot near the true impact (within a small
   * cap) and build a gentle banked merge curve into the outer lane there.
   */
  beginApproach(f, s, impact, fallback = false) {
    const p = this.player;
    const fs = this.flightSpeed(f);
    const R = ringRadius(s, s.n - 1);
    const F = famOf(s, s.n - 1);
    const [ix, iy] = lanePos(F, R, impact);
    const near = Math.hypot(ix - p.x, iy - p.y);
    const cap = Math.min(CFG.arrivalMaxShift, (lanePerimeter(F, R) / TAU) * CFG.arrivalMaxAngle);
    const plan = this.safeArrival(s, impact, this.beat + near / fs, cap);
    f.plan = plan;
    const d = dirAt(s, s.n - 1, this.beat);
    const [ex, ey] = lanePos(F, R, plan.angle);
    const L = Math.hypot(ex - p.x, ey - p.y);
    // end along the lane's flow, but never a hook: a contra-flow arrival lands angled
    // (at most 110 degrees from its heading) and the current straightens it out
    const [lx0, ly0] = laneTan(F, plan.angle);
    let tx = lx0 * d, ty = ly0 * d;
    const turn = Math.acos(Math.max(-1, Math.min(1, tx * p.hx + ty * p.hy)));
    const maxTurn = (110 * Math.PI) / 180;
    if (turn > maxTurn) {
      const side = Math.sign(p.hx * ty - p.hy * tx) || 1; // rotate the flow tangent back toward the heading
      const back = (turn - maxTurn) * side;
      const c = Math.cos(-back), sn = Math.sin(-back);
      [tx, ty] = [tx * c - ty * sn, tx * sn + ty * c];
    }
    const k0 = L * (fallback ? 1.2 : 0.9), k1 = L * 0.7;
    const c = { x0: p.x, y0: p.y, t0x: p.hx * k0, t0y: p.hy * k0, x1: ex, y1: ey, t1x: tx * k1, t1y: ty * k1, u: 0, angle: plan.angle };
    let len = 0, [lx, ly] = hermite(c, 0);
    for (let i = 1; i <= 24; i++) { const [x, y] = hermite(c, i / 24); len += Math.hypot(x - lx, y - ly); lx = x; ly = y; }
    c.len = Math.max(0.5, len);
    f.steer = c;
    this.emit('approach', { storm: s.id, angle: plan.angle, safe: plan.safe, impact, shift: plan.offset });
  }

  /**
   * Safe arrival: predict where every hostile (blowfish, predators) will be over
   * the first beats after landing at `beatArr`, and choose the outer-lane angle
   * nearest the straight-line `impact` where, with no input, nothing lethal comes
   * within a comfortable margin of the shark in the outer lane, nor near it in
   * the lane inside. If no spot is fully safe, the safest one wins.
   * Pure prediction: no creature is moved.
   */
  safeArrival(s, impact, beatArr, maxShift = Infinity) {
    const n = s.n, out = n - 1;
    const R = ringRadius(s, out);
    const ss = this.speedScale;
    const dOut = s.state.streams[out].dir;
    const H = CFG.arrivalSafeBeats, DT = 0.1, NT = Math.round(H / DT);
    // trajectory of a mover in lane `ring` from parameter a, by arc length (true positions)
    const Fo = famOf(s, out);
    const track = (ring, lobe, a, sp, t0 = 0, out2 = null) => {
      const xs = out2 || new Float64Array(2 * (NT + 1)).fill(NaN);
      const F = famOf(s, ring, lobe);
      const r = ringRadiusN(ring), ds = s.state.streams[ring].dir * sp * DT;
      for (let i = 0; i <= NT; i++) {
        if (i * DT >= t0 - 1e-9) { const [x, y] = lanePos(F, r, a); xs[2 * i] = x; xs[2 * i + 1] = y; }
        a += angStep(F, r, a, ds);
      }
      return xs;
    };
    const hostiles = [];
    for (const c of s.state.creatures) {
      if (!c.alive) continue;
      if (c.kind === 'fish') {
        const wakeB = c.warned || !(c.wakeSec < Infinity) ? c.wakeAt : this.beat + ((c.wakeSec - this.runSecs) * this.bpm) / 60;
        const armAt = c.state === 'armed' ? 0 : wakeB < Infinity ? Math.max(0, Math.ceil(wakeB - 1e-9) - beatArr) : Infinity;
        if (armAt > H) continue;
        const dc = destOf(c);
        if (dc.ring < out - 1) continue;
        hostiles.push({ ring: dc.ring, xs: track(dc.ring, dc.lobe, c.angle, CFG.fishSpeed * ss), from: armAt, rad: CFG.fishArmedRadius });
      } else if (c.role === 'pred') {
        const dc = destOf(c);
        const h = { ring: dc.ring, xs: track(dc.ring, dc.lobe, c.angle, c.speed * ss), from: 0, rad: radiusOf(c) + sharkHalfLen(c), paths: [] };
        // a predator chases you: besides holding its lane it may work outwards, one
        // telegraphed lane change at a time (along the normal), possibly late
        if (dc.ring < out) for (const delay of [0, 1, 2, 3]) {
          let ring = dc.ring, a = c.angle, t = 0, next = delay + 0.5;
          while (ring < out && t < H) {
            const F = famOf(s, ring, dc.lobe);
            a += angStep(F, ringRadiusN(ring), a, s.state.streams[ring].dir * c.speed * ss * DT);
            t += DT;
            if (t >= next - 1e-9) {
              ring++; next += 3.5;
              // (a figure-8 lobe hands over to the shared outer lane: same place, new parameter)
              if (famOf(s, ring, dc.lobe) !== F) { const [x, y] = lanePos(F, ringRadiusN(ring), a); a = locate(famOf(s, ring, dc.lobe), x, y).t; }
            }
          }
          if (ring === out && t <= H) {
            const xs = new Float64Array(2 * (NT + 1)).fill(NaN);
            // replay from t: positions in the outer lane only
            let aa = a;
            for (let i = Math.round(t / DT); i <= NT; i++) {
              const [x, y] = lanePos(Fo, R, aa); xs[2 * i] = x; xs[2 * i + 1] = y;
              aa += angStep(Fo, R, aa, dOut * c.speed * ss * DT);
            }
            h.paths.push(xs);
          }
        }
        hostiles.push(h);
      }
    }
    const margin = CFG.arrivalMargin;
    const innerReach = (rr) => Math.hypot(rr + 0.6, CFG.ringSpacing);
    const pTrack = new Float64Array(2 * (NT + 1));
    const score = (theta) => {
      track(out, 0, theta, CFG.playerSpeed * ss, 0, pTrack);
      let first = Infinity, inner = false;
      for (const h of hostiles) {
        const rr = CFG.playerRadius + h.rad + margin;
        for (let i = 0; i <= NT; i++) {
          const t = i * DT;
          const px = pTrack[2 * i], py = pTrack[2 * i + 1];
          let hit = false;
          if (t >= h.from) {
            const d = Math.hypot(px - h.xs[2 * i], py - h.xs[2 * i + 1]);
            if (h.ring === out) hit = d < rr;
            else if (h.ring === out - 1 && t <= 3 && d < innerReach(rr)) inner = true;
          }
          if (!hit) for (const q of h.paths || []) {
            if (Number.isNaN(q[2 * i])) continue;
            if (Math.hypot(px - q[2 * i], py - q[2 * i + 1]) < rr) { hit = true; break; }
          }
          if (hit) { first = Math.min(first, t); break; }
        }
      }
      return { first, inner };
    };
    // candidate spots every quarter unit of arc along the outer lane, nearest the impact first
    const STEP = 0.25;
    const maxK = Math.min(Math.floor(maxShift / STEP + 1e-9), Math.ceil(lanePerimeter(Fo, R) / 2 / STEP));
    const fw = [impact], bw = [impact];
    for (let k = 1; k <= maxK; k++) {
      fw.push(fw[k - 1] + angStep(Fo, R, fw[k - 1], STEP));
      bw.push(bw[k - 1] + angStep(Fo, R, bw[k - 1], -STEP));
    }
    let best = null;
    for (let k = 0; k <= maxK; k++) {
      for (const theta0 of k ? [fw[k], bw[k]] : [impact]) {
        const theta = wrap(theta0);
        const r = score(theta);
        const rank = r.first === Infinity ? (r.inner ? 1 : 2) : 0;
        if (rank === 2) return { angle: theta, safe: true, offset: k * STEP };
        const val = rank * 1000 + Math.min(r.first, H) - k * STEP * 0.01;
        if (!best || val > best.val) best = { angle: theta, safe: rank >= 1, offset: k * STEP, val };
      }
    }
    return { angle: best.angle, safe: best.safe, offset: best.offset };
  }

  // ---------------------------------------------------------------- stepping
  step(dtBeats) {
    if (!(dtBeats > 0)) return;
    const end = this.beat + dtBeats;
    // substep so nothing moves more than ~0.12 units relative to anything else
    const k = this.speedScale * Math.max(1, this.prepScale);
    const fastest = Math.max((CFG.juvSpeed + CFG.playerSpeed) * k, CFG.launchSpeed * this.speedScale);
    const maxSub = Math.min(0.05, 0.12 / fastest);
    let guard = 0;
    while (this.beat < end - 1e-9 && guard++ < 1000000) {
      const nextInt = Math.floor(this.beat + 1e-9) + 1;
      const next = Math.min(end, nextInt, this.beat + maxSub);
      const dt = next - this.beat;
      this._sub(dt);
      this.beat = Math.abs(next - nextInt) < 1e-9 ? nextInt : next;
      if (this.beat === nextInt) this._onBeat(nextInt);
    }
  }

  _sub(dt) {
    const p = this.player;
    const storm = this.activeStorm;
    const st = storm.state;
    this.runSecs += (dt * 60) / this.bpm;
    this.runBeats += dt;
    const ms = this.moveScale;

    // --- player movement
    switch (p.mode) {
      case 'stream':
      case 'glide': {
        const done = advanceMover(p, storm, CFG.playerSpeed * ms, dt, this.beat);
        if (done) p.mode = p.ring >= storm.n ? 'jump' : 'stream';
        [p.x, p.y] = moverXY(p, storm);
        break;
      }
      case 'jump':
        advanceMover(p, storm, CFG.playerSpeed * ms, dt, this.beat);
        [p.x, p.y] = moverXY(p, storm);
        if (p.windup) {
          // off-beat launch in 'slow' mode: it still goes, a beat late (the aim has moved on)
          p.windup.t += dt;
          if (p.windup.t >= CFG.windupBeats - 1e-9) { p.windup = null; this.launch(); }
        }
        break;
      case 'flounder': {
        const f = p.flounder;
        f.t += dt / CFG.flounderBeats;
        const baseR = ringRadius(storm, f.ring);
        const k = Math.min(1, f.t);
        const lean = Math.sin(Math.PI * k) * 0.42 * f.dir;
        const thrash = Math.sin(f.t * 40) * 0.12 * Math.sin(Math.PI * k);
        p.r = f.fromR + (baseR - f.fromR) * smooth(Math.min(1, k * 3)) + lean + thrash;
        p.angle += angStep(famOf(storm, f.ring, p.lobe), p.r, p.angle, dirAt(storm, f.ring, this.beat) * 0.35 * CFG.playerSpeed * ms * dt);
        [p.x, p.y] = moverXY(p, storm);
        if (f.t >= 1) {
          p.ring = f.ring; p.r = baseR; p.flounder = null; p.mode = f.returnMode;
        }
        break;
      }
      case 'flight': {
        const f = p.flight;
        f.t += dt;
        const tgt = this.world.byId(f.targetId);
        if (f.steer) {
          // final approach: a smooth banked curve that merges into the outer lane
          // at the chosen safe spot, matching the lane's flow
          const c = f.steer;
          c.u = Math.min(1, c.u + (this.flightSpeed(f) * dt) / c.len);
          const [x, y, tx, ty] = hermite(c, c.u);
          p.x = x; p.y = y;
          const tl = Math.hypot(tx, ty) || 1;
          p.hx = tx / tl; p.hy = ty / tl;
          if (c.u >= 1) {
            p.flight = null;
            this.enterStorm(tgt, tgt.n - 1, c.angle);
            return; // storm switched; next substep continues
          }
          break;
        }
        // a true straight line until the final approach
        const fs = this.flightSpeed(f);
        p.x += p.hx * fs * dt;
        p.y += p.hy * fs * dt;
        this._maybeApproach(f, tgt);
        break;
      }
      case 'dead':
        p.deadT += dt;
        break;
      case 'ascent':
        p.ascentT += dt;
        break;
    }

    // --- creatures
    for (const c of st.creatures) {
      if (!c.alive) continue;
      advanceMover(c, storm, speedOf(c) * ms, dt, this.beat);
      [c.x, c.y] = moverXY(c, storm);
    }

    // --- collisions
    this._collide(storm);

    // --- hunger
    if (this.state === 'play' && p.mode !== 'dead' && !this.sated) {
      this.hunger -= CFG.hungerDrainPerBeat * dt;
      if (this.hunger <= 0) { this.hunger = 0; this.die('starved'); }
    }
    if (p.mode === 'dead' && p.deadT >= CFG.deathBeats) {
      this.resetRun();
      this.emit('restart', {});
    }
    st.creatures = st.creatures.filter((c) => c.alive);
  }

  _collide(storm) {
    const p = this.player;
    const cs = storm.state.creatures;
    const playerHittable = this.state === 'play' && (p.mode === 'stream' || p.mode === 'glide' || p.mode === 'flounder');
    if (playerHittable) {
      for (const c of cs) {
        if (!c.alive) continue;
        const rr = CFG.playerRadius + radiusOf(c, this.beat);
        if (c.kind === 'shark') {
          const [hx, hy] = headingOf(c, storm);
          if (shapeDist(c, p.x, p.y, hx, hy) > rr) continue;
        } else {
          const dx = c.x - p.x, dy = c.y - p.y;
          if (dx * dx + dy * dy > rr * rr) continue;
        }
        if (isFood(c)) {
          c.alive = false;
          const food = c.kind === 'fish' ? CFG.fishFood : CFG.juvFood;
          this.hunger = Math.min(1, this.hunger + food);
          this.eaten++;
          this.emit('eat', { x: c.x, y: c.y, kind: c.kind, id: c.id, food });
          if (this.hunger >= 1 && !this.sated) this.sate();
        } else {
          // (sated or not: dawdling after the bar fills is still dangerous)
          c.alive = false;
          if (c.kind === 'fish') this.emit('explode', { x: c.x, y: c.y, id: c.id });
          this.die(c.kind === 'fish' ? 'blowfish' : 'predator', c);
          return;
        }
      }
    }
    // rivals vs fish
    for (const s of cs) {
      if (!s.alive || s.kind !== 'shark') continue;
      const [hx, hy] = headingOf(s, storm);
      for (const f of cs) {
        if (!f.alive || f.kind !== 'fish') continue;
        const rr = radiusOf(s) + radiusOf(f);
        if (shapeDist(s, f.x, f.y, hx, hy) > rr) continue;
        f.alive = false;
        if (f.state === 'rest') {
          this.emit('rivalEat', { x: f.x, y: f.y, id: f.id, by: s.id });
        } else {
          s.alive = false;
          this.emit('explode', { x: f.x, y: f.y, id: f.id });
          this.emit('rivalDeath', { x: s.x, y: s.y, id: s.id });
          break;
        }
      }
    }
  }

  die(cause, by) {
    const p = this.player;
    if (p.mode === 'dead') return;
    p.mode = 'dead'; p.deadT = 0; p.cause = cause; p.glide = null; p.flounder = null; p.windup = null;
    this.combo = 0;
    this.totalDeaths++;
    this.emit('death', { cause, x: p.x, y: p.y, by: by ? by.id : null });
  }

  /** the bar is full: play goes on, the bar stays full, and the next launch leaves the planet */
  sate() {
    this.sated = true;
    this.hunger = 1;
    this.satedBeat = this.beat;
    this.emit('sated', this.stats());
  }

  /** the finale: a sated launch leaps up and out of the atmosphere; the run ends here */
  ascend() {
    const p = this.player;
    p.mode = 'ascent'; p.glide = null; p.windup = null; p.flight = null;
    p.ascentT = 0;
    this.state = 'ascent';
    // leave along the launch orbit's tangent, as a launch would
    const origin = this.activeStorm;
    const d = dirAt(origin, origin.n - 1, this.beat);
    const [tx, ty] = laneTan(famOf(origin, origin.n), p.angle);
    const hx = tx * d, hy = ty * d;
    p.hx = hx; p.hy = hy;
    this.emit('ascent', { ...this.stats(), x: p.x, y: p.y, hx, hy });
  }

  stats() {
    return {
      seconds: this.runSecs, beats: Math.round(this.runBeats), bestCombo: this.bestCombo,
      storms: this.visited.size, eaten: this.eaten, misses: this.misses, deaths: this.totalDeaths,
    };
  }

  _onBeat(k) {
    const p = this.player;
    const storm = this.activeStorm;
    const st = storm.state;
    this.emit('beat', { n: k });
    if (this.state === 'play' && p.mode !== 'dead') {
      if (this.skipCreep > 0) this.skipCreep--; // an off-beat 'slow' move: no creep while it lasts
      else this.bpm = Math.min(CFG.maxBpm, this.bpm * (1 + this.rise));
    }
    // slowfish waking into blowfish
    this._projectWakes(st, k);
    for (const c of st.creatures) {
      if (c.kind !== 'fish' || !c.alive) continue;
      if (c.state === 'armed' && c.leaveAt !== undefined && k >= c.leaveAt) {
        // A woken blowfish stays armed for a while, then sinks out of the storm:
        // waiting costs you the food, but never walls a storm in forever.
        c.alive = false;
        this.emit('fishLeave', { id: c.id, x: c.x, y: c.y });
        continue;
      }
      if (c.state !== 'rest') continue;
      if (!c.warned && c.wakeAt - k <= CFG.wakeWarnBeats + 1e-9) {
        // the telegraph: from here the wake is fixed in beats, so the swelling always takes wakeWarnBeats
        c.warned = true;
        c.wakeAt = k + CFG.wakeWarnBeats;
        this.emit('wakeWarn', { id: c.id });
      }
      if (k >= c.wakeAt) {
        c.state = 'armed';
        c.leaveAt = k + CFG.armedBeats + Math.floor(this.rng() * 12);
        this.emit('wake', { id: c.id, x: c.x, y: c.y });
      }
    }
    // rival shark AI: decide on a beat, act on the next (telegraphed intent)
    for (const s of st.creatures) {
      if (s.kind !== 'shark' || !s.alive) continue;
      if (s.intent) {
        // rivals keep to lanes they understand: no waist crossings, never the launch orbit
        const plan = s.glide ? null : planMove(storm, s, s.intent);
        if (plan && !plan.hop && plan.toRing < storm.n) startGlideTo(s, storm, plan);
        s.intent = 0;
        s.cooldown = s.role === 'juv' ? (this.rng() < 0.5 ? 2 : 3) : 2;
        continue;
      }
      if (s.cooldown > 0) { s.cooldown--; continue; }
      if (s.glide) continue;
      s.intent = this._sharkChoice(s, storm, k);
      if (!s.intent) s.cooldown = 0;
    }
  }

  /** a slowfish's wake, in beats at the current tempo (fixed once its telegraph has begun) */
  _projectWakes(st, beat) {
    for (const c of st.creatures) {
      if (c.kind === 'fish' && c.state === 'rest' && !c.warned && c.wakeSec < Infinity) {
        c.wakeAt = beat + ((c.wakeSec - this.runSecs) * this.bpm) / 60;
      }
    }
  }

  /** Rival AI: pick -1/0/+1 ring change. */
  _sharkChoice(s, storm, k) {
    const p = this.player;
    const cs = storm.state.creatures;
    const rng = this.rng;
    const playerHere = this.state === 'play' && (p.mode === 'stream' || p.mode === 'glide' || p.mode === 'flounder');
    const pRing = p.glide ? p.glide.toRing : p.ring;
    let best = 0, bestScore = -Infinity;
    const fig8 = !!storm.fig8;
    for (const o of [-1, 0, 1]) {
      const plan = o ? planMove(storm, s, o) : { toRing: s.ring, toLobe: s.lobe || 0, u: s.angle, hop: false };
      if (!plan || plan.hop || plan.toRing >= storm.n) continue;
      const t = plan.toRing, lb = plan.toLobe || 0;
      const F = famOf(storm, t, lb);
      const inLane = (c) => c.ring === t && (!fig8 || t === storm.n - 1 || (c.lobe || 0) === lb);
      const rT = ringRadiusN(t);
      const dT = dirAt(storm, t, k);
      let score = o === 0 ? 0.15 : 0;
      // food: nearest slowfish in ring t, measured along the closing direction
      let food = Infinity;
      for (const f of cs) {
        if (f.kind !== 'fish' || f.state !== 'rest' || !f.alive || !inLane(f)) continue;
        const ahead = arcAhead(F, rT, plan.u, f.angle, dT); // arc ahead of us
        food = Math.min(food, ahead);
      }
      if (food < Infinity) score += Math.max(0, 1 - food / 14) * 1.0;
      if (playerHere) {
        const sep = fig8 ? Math.hypot(p.x - s.x, p.y - s.y) : arcDist(storm, Math.max(p.r, s.r), s.angle, p.angle);
        if (s.role === 'pred') {
          score += -Math.abs(t - pRing) * 0.9 + (sep < 10 ? 0.5 : 0) * (t === pRing ? 1 : 0);
        } else if (sep < 7) {
          score += Math.min(3, Math.abs(t - pRing)) * 0.8 * (1 - sep / 7) + 0.3 * (t === pRing ? -1 : 0);
        }
      }
      // blowfish avoidance (imperfect)
      for (const f of cs) {
        if (f.kind !== 'fish' || f.state !== 'armed' || !f.alive || !inLane(f)) continue;
        const ahead = arcAhead(F, rT, plan.u, f.angle, dT); // rivals are always faster than fish
        if (ahead < 3.5 && rng() < 0.75) score -= 3;
      }
      score += rng() * 0.3;
      if (score > bestScore) { bestScore = score; best = o; }
    }
    return best;
  }
}
