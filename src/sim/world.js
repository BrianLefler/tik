// Deterministic, effectively endless storm placement: one storm (or none) per
// jittered grid cell. Pure: no three.js, DOM or audio.
import { CFG } from './config.js';
import { mulberry32, hash, irange } from './rng.js';
import { stormShape, peanutFamily } from './geom.js';

export function ringRadiusN(ring) {
  return CFG.ringR0 + ring * CFG.ringSpacing;
}

export class World {
  /** opts.fig8: force the four storms next to the start to be figure-8s (debug / tests) */
  constructor(seed, opts = {}) {
    this.seed = seed >>> 0;
    this.forceFig8 = !!opts.fig8;
    this.cells = new Map(); // "i,j" -> storm descriptor | null
  }

  cell(i, j) {
    const key = i + ',' + j;
    if (this.cells.has(key)) return this.cells.get(key);
    const s = this._gen(i, j);
    this.cells.set(key, s);
    return s;
  }

  _gen(i, j) {
    const rng = mulberry32(hash(this.seed, i, j, 17));
    const first = i === 0 && j === 0;
    const dist = Math.hypot(i, j);
    // Cells adjacent to the origin always hold a storm so the first jump has
    // plenty of choice; others are sometimes empty.
    if (!first && dist > 1.5 && rng() > CFG.stormChance) return null;
    // a rarer kind: the figure-8 (two lobes sharing one outer lane); never the first storm
    const rf = mulberry32(hash(this.seed, i, j, 31));
    const forced = this.forceFig8 && Math.abs(i) + Math.abs(j) === 1;
    if (!first && (forced || rf() < CFG.fig8Chance)) return this._genFig8(i, j, rng, rf, dist);
    let n;
    if (first) n = 3;
    else if (rng() < 0.08) n = 2;
    else n = Math.max(2, Math.min(10, Math.round(3 + dist * 1.1 + (rng() * 2.4 - 0.8))));
    // shape: an ellipse with its own eccentricity (outer-lane axis ratio ~1 down to ~0.55)
    // and orientation; the first storm only mildly elliptical
    const rs = mulberry32(hash(this.seed, i, j, 23));
    const q = first ? 0.86 + 0.06 * rs() : 1 - 0.45 * rs();
    const shape = stormShape(n, q, rs() * Math.PI);
    const outerR = shape.outerA; // the outer lane's semi-major axis: the storm's reach
    const half = CFG.cell / 2;
    const maxJ = Math.max(0, half - outerR - CFG.orbitGap - 2.5);
    const cx = first ? 0 : i * CFG.cell + (rng() * 2 - 1) * maxJ;
    const cy = first ? 0 : j * CFG.cell + (rng() * 2 - 1) * maxJ;
    const radii = [];
    for (let k = 0; k < n; k++) radii.push(ringRadiusN(k));
    return {
      id: i + ',' + j,
      i, j, cx, cy, n, radii, outerR,
      ea: shape.ea, eb: shape.eb, rot: shape.rot, outerB: shape.outerB, // ring 0 ellipse and orientation
      first,
      dist,
      hue: rng(),            // visual flavour for the renderer
      spin: rng() < 0.5 ? 1 : -1,
      seedLocal: irange(rng, 0, 1e9),
      state: null,           // filled by Sim.materialize()
    };
  }

  _genFig8(i, j, rng, rf, dist) {
    // lobe lane counts (each counts the shared outer lane): sized so the whole storm
    // and its launch orbit fit the cell
    const nA = Math.max(3, Math.min(5, Math.round(3 + dist * 0.5 + rf() * 1.2)));
    const half = CFG.cell / 2;
    const room = half - CFG.orbitGap - 2.5;
    let nB = Math.max(3, Math.min(5, Math.round(3 + rf() * 1.6)));
    const n = Math.max(nA, nB);
    const Rout = ringRadiusN(n - 1);
    const rot = rf() * Math.PI * 2;
    const R = (k) => ringRadiusN(k - 1);
    let fam;
    for (;;) {
      fam = peanutFamily({ ax: 0, ay: 0, rot, Ra: R(nA), Rb: R(nB), rho: CFG.fig8Rho, hw: CFG.fig8HalfGap, Rout });
      if (fam.halfLen <= room || nB <= 3) break;
      nB--;
    }
    const maxJ = Math.max(0, room - fam.halfLen);
    const mx = i * CFG.cell + (rng() * 2 - 1) * maxJ, my = j * CFG.cell + (rng() * 2 - 1) * maxJ;
    // place it so its bounding middle is at (mx, my)
    const ax = mx - (fam.mx - fam.ax), ay = my - (fam.my - fam.ay);
    fam = peanutFamily({ ax, ay, rot, Ra: R(nA), Rb: R(nB), rho: CFG.fig8Rho, hw: CFG.fig8HalfGap, Rout });
    // the launch orbit: the same two lobe circles one gap further out, with its own
    // (rounder) waist fillet: a plain offset of the tight outer-lane waist would fold over
    const orbit = peanutFamily({ ax, ay, rot, Ra: R(nA) + CFG.orbitGap, Rb: R(nB) + CFG.orbitGap, rho: CFG.fig8OrbitRho, D: fam.D, Rout: Rout + CFG.orbitGap });
    const lobe = (cx, cy, nl) => ({ cx, cy, n: nl, minRing: n - nl, fam: { cx, cy, ea: CFG.ringR0, eb: CFG.ringR0, rot: 0, rShift: -(n - nl) * CFG.ringSpacing } });
    const radii = [];
    for (let k = 0; k < n; k++) radii.push(ringRadiusN(k));
    return {
      id: i + ',' + j, i, j, cx: fam.mx, cy: fam.my, n, radii,
      outerR: fam.halfLen, outerB: Math.max(R(nA), R(nB)), rot,
      fig8: { lobes: [lobe(fam.ax, fam.ay, nA), lobe(fam.bx, fam.by, nB)], peanut: fam, orbit },
      first: false, dist,
      hue: rng(), spin: rng() < 0.5 ? 1 : -1,
      seedLocal: irange(rng, 0, 1e9),
      state: null,
    };
  }

  byId(id) {
    const [i, j] = id.split(',').map(Number);
    return this.cell(i, j);
  }

  stormsNear(x, y, range) {
    const out = [];
    const c = CFG.cell;
    const i0 = Math.floor((x - range) / c - 0.5), i1 = Math.ceil((x + range) / c + 0.5);
    const j0 = Math.floor((y - range) / c - 0.5), j1 = Math.ceil((y + range) / c + 0.5);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const s = this.cell(i, j);
        if (!s) continue;
        if (Math.hypot(s.cx - x, s.cy - y) - s.outerR <= range) out.push(s);
      }
    }
    return out;
  }
}
