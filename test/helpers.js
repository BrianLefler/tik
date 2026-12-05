import { Sim, makeShark, makeFish, moverXY } from '../src/sim/sim.js';
import { CFG } from '../src/sim/config.js';
import { ringRadiusN } from '../src/sim/world.js';
import { mulberry32 } from '../src/sim/rng.js';

/** Build a hand-made storm far from the origin and drop the player into it. */
export function arena({ seed = 1, n = 5, dirs, creatures = [], ring = 0, angle = 0, revs } = {}) {
  const sim = new Sim({ seed });
  const i = 50, j = 50;
  const outerR = ringRadiusN(n - 1);
  const storm = {
    id: i + ',' + j, i, j, cx: i * CFG.cell, cy: j * CFG.cell, n, outerR,
    radii: Array.from({ length: n }, (_, k) => ringRadiusN(k)),
    first: false, dist: 3, hue: 0, spin: 1, seedLocal: 1, state: null,
  };
  dirs = dirs || Array.from({ length: n }, (_, k) => (k % 2 ? -1 : 1));
  storm.state = {
    streams: dirs.map((d, k) => ({ dir: d, nextRev: revs ? revs[k] : Infinity })),
    creatures, entered: true, d: 3, rngSeed: seed,
  };
  for (const c of creatures) [c.x, c.y] = moverXY(c, storm);
  sim.world.cells.set(storm.id, storm);
  sim.enterStorm(storm, ring, angle);
  sim.drainEvents();
  return { sim, storm };
}

export { makeShark, makeFish, mulberry32 };
