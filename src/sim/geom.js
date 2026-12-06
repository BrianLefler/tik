// Storm geometry. Pure: no three.js, DOM or audio.
//
// A storm is an ellipse. Its innermost lane (ring 0) is an ellipse with semi-axes
// (ea, eb) rotated by `rot`; every other lane, and the launch orbit, is the curve
// at a constant distance outside it (an offset or "parallel" curve). So a lane is
// exactly one lane-width from its neighbours all the way round, and moving between
// lanes at the same parameter is a move along their shared normal.
//
// A position in a storm is (r, t): r is the lane "radius" as before (ringR0 +
// ring * ringSpacing, i.e. the offset from ring 0 plus ringR0), t is the ellipse
// parameter (it was the polar angle when storms were circles; a circle with
// ea = eb = ringR0 gives exactly the old geometry).
import { CFG } from './config.js';

export const TAU = Math.PI * 2;
export function wrap(a) { a %= TAU; return a < 0 ? a + TAU : a; }
/** signed shortest angle from a to b in (-PI, PI] */
export function angDiff(a, b) { let d = wrap(b - a); if (d > Math.PI) d -= TAU; return d; }

const R0 = () => CFG.ringR0;
function axes(s) { return [s.ea || CFG.ringR0, s.eb || CFG.ringR0, s.rot || 0]; }

/** world position of lane radius r at parameter t */
export function lanePos(s, r, t) {
  const [a, b, rot] = axes(s);
  const ct = Math.cos(t), st = Math.sin(t);
  const ex = a * ct, ey = b * st;
  const nx = b * ct, ny = a * st, nl = Math.hypot(nx, ny);
  const o = r - R0();
  const lx = ex + (o * nx) / nl, ly = ey + (o * ny) / nl;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  return [s.cx + lx * cr - ly * sr, s.cy + lx * sr + ly * cr];
}

/** unit tangent (direction of increasing t, i.e. counter-clockwise) at parameter t */
export function laneTan(s, t) {
  const [a, b, rot] = axes(s);
  const tx = -a * Math.sin(t), ty = b * Math.cos(t), l = Math.hypot(tx, ty);
  const cr = Math.cos(rot), sr = Math.sin(rot);
  return [(tx * cr - ty * sr) / l, (tx * sr + ty * cr) / l];
}

/** unit outward normal at parameter t (shared by every lane) */
export function laneNormal(s, t) {
  const [tx, ty] = laneTan(s, t);
  return [ty, -tx];
}

/** ds/dt: arc length per unit parameter on lane radius r at t (the circle case gives r) */
export function jac(s, r, t) {
  const [a, b] = axes(s);
  const st = Math.sin(t), ct = Math.cos(t);
  const e2 = a * a * st * st + b * b * ct * ct;
  return Math.sqrt(e2) + ((r - R0()) * a * b) / e2;
}

/** arc length from t1 to t2 the short way round, on lane radius r (always >= 0) */
export function arcDist(s, r, t1, t2) {
  const d = angDiff(t1, t2);
  return Math.abs(d) * jac(s, r, t1 + d / 2);
}

/** perimeter of lane radius r (Ramanujan's ellipse perimeter + 2 pi x offset) */
export function lanePerimeter(s, r) {
  const [a, b] = axes(s);
  const h = ((a - b) * (a - b)) / ((a + b) * (a + b));
  return Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h))) + TAU * (r - R0());
}

/** mean angular rate (parameter per unit of arc) around lane radius r */
export function meanOmega(s, r) { return TAU / lanePerimeter(s, r); }

/**
 * Where a world point sits in the storm: {t, r}, from the nearest point on ring 0
 * (Newton's method on the ellipse). r < ringR0 inside ring 0.
 */
export function locate(s, x, y) {
  const [a, b, rot] = axes(s);
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const dx = x - s.cx, dy = y - s.cy;
  const lx = dx * cr + dy * sr, ly = -dx * sr + dy * cr;
  let t = Math.atan2(ly * a, lx * b);
  for (let i = 0; i < 6; i++) {
    const st = Math.sin(t), ct = Math.cos(t);
    const g = (b * b - a * a) * st * ct + a * lx * st - b * ly * ct;
    const gp = (b * b - a * a) * (ct * ct - st * st) + a * lx * ct + b * ly * st;
    if (Math.abs(gp) < 1e-12) break;
    const step = g / gp;
    t -= Math.max(-0.5, Math.min(0.5, step));
    if (Math.abs(step) < 1e-10) break;
  }
  const ex = a * Math.cos(t), ey = b * Math.sin(t);
  const nx = b * Math.cos(t), ny = a * Math.sin(t), nl = Math.hypot(nx, ny);
  const off = ((lx - ex) * nx + (ly - ey) * ny) / nl;
  return { t: wrap(t), r: R0() + off };
}

/**
 * The first point where the straight line from (x, y) along unit (hx, hy) comes
 * within lane radius `R` of the storm (enters the curve at that offset). Returns
 * {d (distance along the line), t} or null if the line stays outside.
 */
export function lineEnter(s, x, y, hx, hy, R) {
  const [a, b] = axes(s);
  const ext = Math.max(a, b) + (R - R0());
  const ox = s.cx - x, oy = s.cy - y;
  const tc = ox * hx + oy * hy;
  const d2 = ox * ox + oy * oy - tc * tc;
  if (d2 > ext * ext) return null; // misses the bounding circle
  const half = Math.sqrt(ext * ext - d2);
  const d0 = Math.max(0, tc - half), d1 = tc + half;
  if (d1 <= 0) return null;
  const rAt = (d) => locate(s, x + hx * d, y + hy * d).r;
  if (rAt(d0) <= R) return { d: d0, t: locate(s, x + hx * d0, y + hy * d0).t }; // (d0 = 0: already inside)
  // march to the first inside point (refining any dip between samples), then bisect
  const step = 0.2;
  let prev = d0, rPrev = rAt(d0);
  for (let d = d0 + step; d <= d1 + step; d += step) {
    let rd = rAt(d), at = d;
    if (rd > R && rd > rPrev - 1e-9) {
      // possibly a thin graze between samples: golden-section search for the dip
      let lo = Math.max(d0, prev - step), hi = d;
      for (let i = 0; i < 24; i++) {
        const m1 = lo + (hi - lo) * 0.382, m2 = lo + (hi - lo) * 0.618;
        if (rAt(m1) < rAt(m2)) hi = m2; else lo = m1;
      }
      const m = (lo + hi) / 2, rm = rAt(m);
      if (rm <= R) { rd = rm; at = m; }
    }
    if (rd <= R) {
      let lo = prev, hi = at;
      for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (rAt(m) <= R) hi = m; else lo = m; }
      return { d: hi, t: locate(s, x + hx * hi, y + hy * hi).t };
    }
    prev = d; rPrev = rd;
  }
  return null;
}

/**
 * Seeded storm shape: outer-lane axis ratio q (1 = circle) and orientation.
 * The outer lane gets semi-axes A >= B with B / A ~ q; the innermost lane is the
 * curve one (n - 1) lane-widths inside, so its minor semi-axis must stay >= minEye.
 * Many lanes leave little room, so big storms come out rounder.
 */
export function stormShape(n, q, rot) {
  const R = CFG.ringR0 + (n - 1) * CFG.ringSpacing; // the old outer radius
  const o = (n - 1) * CFG.ringSpacing;
  const maxA = CFG.cell / 2 - CFG.orbitGap - 2.5;
  let A = Math.min(R / Math.sqrt(q), R * 1.3, maxA);
  let B = A * q;
  // ring 0 must stay open (minor semi-axis) and not too sharp at its ends (radius of
  // curvature b^2 / a), so the inside edge of the innermost lane never folds over
  const minEye = 1.5, minCurv = 0.9;
  if (B - o < minEye) B = o + minEye;
  if ((B - o) * (B - o) < minCurv * (A - o)) B = o + Math.sqrt(minCurv * (A - o));
  if (A < B) A = B;
  return { ea: A - o, eb: B - o, rot, outerA: A, outerB: B };
}
