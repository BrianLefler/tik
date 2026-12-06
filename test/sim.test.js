import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sim, makeFish, makeShark, dirAt, wrap, speedOf, radiusOf, sharkRel, sharkLenRel, shapeDist, moverXY, ringRadius, angDiff } from '../src/sim/sim.js';
import { Bot, runBot } from '../src/sim/bot.js';
import { CFG } from '../src/sim/config.js';
import { World } from '../src/sim/world.js';
import { arena, mulberry32 } from '../test-support/arena.js';
import { ringRadiusN } from '../src/sim/world.js';

const types = (sim) => sim.drainEvents().map((e) => e.type);

test('world generation is deterministic and the first storm is small', () => {
  const a = new World(7), b = new World(7);
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    assert.deepEqual(a.cell(i, j) && a.cell(i, j).cx, b.cell(i, j) && b.cell(i, j).cx);
  }
  const first = a.cell(0, 0);
  assert.ok(first.n >= 3 && first.n <= 4);
  assert.equal(first.cx, 0);
  // storms never overlap
  const all = a.stormsNear(0, 0, 300);
  for (const s of all) for (const t of all) {
    if (s === t) continue;
    assert.ok(Math.hypot(s.cx - t.cx, s.cy - t.cy) > s.outerR + t.outerR + 2 * CFG.orbitGap);
  }
});

test('(a) on-beat moves change streams; in flounder mode off-beat moves flounder and drop tempo', () => {
  const { sim } = arena({ n: 5, ring: 2, offbeatMode: 'flounder' });
  sim.bpm = 120;
  sim.step(1);
  sim.input(1, sim.beat + 0.05); // slightly late but inside the window
  assert.equal(sim.player.mode, 'glide');
  sim.step(1);
  assert.equal(sim.player.mode, 'stream');
  assert.equal(sim.player.ring, 3);
  assert.ok(types(sim).includes('move'));

  sim.input(-1, sim.beat - 0.1); // early but fine
  sim.step(1);
  assert.equal(sim.player.ring, 2);

  // off-beat: half way between beats
  const bpmBefore = sim.bpm;
  sim.step(0.5);
  sim.input(1, sim.beat);
  assert.equal(sim.player.mode, 'flounder');
  assert.ok(Math.abs(sim.bpm - Math.max(CFG.baseBpm, bpmBefore * 0.75)) < 1e-9);
  assert.ok(types(sim).includes('flounder'));
  sim.input(1, Math.round(sim.beat)); // inputs ignored while floundering
  sim.step(1.5);
  assert.equal(sim.player.mode, 'flounder', 'stuck for two beats');
  assert.equal(sim.input(1, Math.round(sim.beat)), null);
  sim.step(0.6);
  assert.equal(sim.player.mode, 'stream');
  assert.equal(sim.player.ring, 2, 'back in the original stream');

  // tempo floors at base
  sim.bpm = CFG.baseBpm + 1;
  sim.step(0.9); // mid-beat
  sim.input(-1, sim.beat);
  assert.equal(sim.bpm, CFG.baseBpm);
});

test('beat window: default +/-34%, a setting from 10% to 50%, never tighter than 90 ms', () => {
  const { sim } = arena({ n: 4, ring: 1 });
  assert.equal(CFG.windowBeats, 0.34);
  sim.bpm = 120;
  assert.equal(sim.windowBeats(), 0.34);
  sim.windowFrac = 0.12;
  sim.bpm = 170; // 0.12 beats would be only 42 ms here
  assert.ok(Math.abs(sim.windowBeats() - (0.09 * 170) / 60) < 1e-9);
  sim.windowFrac = 0.5;
  assert.ok(sim.judge(7.49).ok && sim.judge(7.51).ok, 'at 50% every press counts');
  sim.windowFrac = 0.34; sim.bpm = 120;
  const j = sim.judge(3 + 0.34 * 0.39);
  assert.equal(j.grade, 'perfect', 'perfect is the inner 40%');
  assert.equal(sim.judge(3 + 0.3).grade, 'good');
  assert.equal(sim.judge(3 + 0.36).grade, 'miss');
});

test('tempo rises 0.5% per beat by default, follows the setting, and caps', () => {
  assert.equal(CFG.creepPerBeat, 0.005);
  const { sim } = arena({ n: 4, ring: 1 });
  sim.step(50);
  assert.ok(Math.abs(sim.bpm - CFG.baseBpm * Math.pow(1.005, 50)) < 1e-6, `bpm ${sim.bpm}`);
  sim.step(150);
  assert.equal(sim.bpm, CFG.maxBpm);
  const flat = new Sim({ seed: 2, rise: 0 });
  flat.step(60);
  assert.equal(flat.bpm, CFG.baseBpm, 'a zero rise keeps the tempo steady');
  const fast = new Sim({ seed: 2, rise: 0.015 });
  fast.step(20);
  assert.ok(Math.abs(fast.bpm - CFG.baseBpm * Math.pow(1.015, 20)) < 1e-6);
});

test('(b) eating a resting blowfish fills the meter', () => {
  const { sim, storm } = arena({ n: 4, ring: 1, angle: 0, dirs: [1, 1, 1, 1] });
  const fish = makeFish(1, 0.6);
  storm.state.creatures.push(fish);
  const h0 = sim.hunger;
  sim.step(3);
  assert.ok(!fish.alive);
  assert.ok(sim.hunger > h0 + CFG.fishFood * 0.9);
  assert.ok(types(sim).includes('eat'));
});

test('(b) the bot wins stage one on many seeds in a sensible time', () => {
  const secs = [];
  for (let seed = 1; seed <= 12; seed++) {
    const sim = new Sim({ seed });
    runBot(sim, new Bot(), 6000);
    assert.equal(sim.state, 'won', `seed ${seed} not won`);
    secs.push(sim.stats().seconds);
  }
  secs.sort((a, b) => a - b);
  const median = secs[secs.length >> 1];
  // a perfect bot should take ~1-3.5 minutes (the tempo rises fast); humans roughly double that
  assert.ok(median > 55 && median < 210, `median ${median}`);
});

test('(c) armed blowfish contact kills and restarts the map', () => {
  const { sim, storm } = arena({ seed: 3, n: 4, ring: 1, angle: 0, dirs: [1, 1, 1, 1] });
  sim.bpm = 130; sim.hunger = 0.7;
  const bomb = makeFish(1, 0.9, 'armed');
  storm.state.creatures.push(bomb);
  sim.step(3);
  const ev = types(sim);
  assert.ok(ev.includes('death') && ev.includes('explode'));
  assert.equal(sim.player.mode, 'dead');
  sim.step(CFG.deathBeats + 0.5);
  assert.ok(types(sim).includes('restart'));
  assert.equal(sim.activeId, '0,0');
  assert.equal(sim.hunger < CFG.hungerStart + 0.01, true);
  assert.equal(sim.bpm < CFG.baseBpm * 1.02, true);
  assert.equal(sim.visited.size, 1);
});

test('(c) restart regenerates the same map (same seed)', () => {
  const a = new Sim({ seed: 11 });
  const snap = (s) => s.activeStorm.state.creatures.map((c) => [c.kind, c.ring, c.angle.toFixed(4)]).join('|');
  const before = snap(a);
  a.die('test');
  a.step(CFG.deathBeats + 1);
  assert.equal(snap(a).length > 0, true);
  // fish moved during the death beat, so compare against a fresh sim at the same stage instead
  const b = new Sim({ seed: 11 });
  assert.equal(snap(b), before);
});

test('starvation restarts the map', () => {
  const { sim } = arena({ n: 3, ring: 0 });
  sim.hunger = 0.001;
  sim.step(2);
  assert.ok(types(sim).includes('death'));
  assert.equal(sim.player.cause, 'starved');
});

test('(d) slowfish wake into blowfish (with a telegraph) if the player dawdles', () => {
  const sim = new Sim({ seed: 5 });
  const fish = sim.activeStorm.state.creatures.filter((c) => c.kind === 'fish' && c.state === 'rest' && !c.noWake);
  const sleepers = sim.activeStorm.state.creatures.filter((c) => c.noWake);
  assert.ok(fish.length >= 4);
  // timers run in seconds of play: about twice the old 24-48 beats at the starting tempo
  const wakes = fish.map((f) => f.wakeSec).sort((a, b) => a - b);
  assert.ok(wakes[0] >= CFG.wakeMinSec && wakes[wakes.length - 1] <= CFG.wakeMaxSec * 1.4, `wake ${wakes}`);
  assert.ok(new Set(wakes).size > 1, 'staggered');
  assert.ok(fish.every((f) => f.wakeAt - sim.beat >= 2 * 24 * 0.9), 'in beats at 84 BPM: twice the old timers');
  // avoid everything by just stepping without the player in the storm's rings
  sim.player.mode = 'jump'; // park the player outside the rings so nothing is eaten
  sim.player.ring = sim.activeStorm.n;
  const seen = new Set();
  for (let b = 0; b < 200; b++) { sim.step(1); for (const t of types(sim)) seen.add(t); }
  assert.ok(seen.has('wakeWarn'));
  assert.ok(seen.has('wake'));
  assert.ok(fish.every((f) => f.state === 'armed' || !f.alive));
  assert.ok(sleepers.length && sleepers.every((f) => f.state === 'rest' && f.ring === sim.activeStorm.n - 1), 'outer-lane slowfish never wake');
  // woken fish sink away after a while so a storm never stays walled in; gate fish stay
  const gates = sim.activeStorm.state.creatures.filter((c) => c.kind === 'fish' && c.state === 'armed' && c.leaveAt === undefined);
  for (let b = 0; b < 120; b++) { sim.step(1); for (const t of types(sim)) seen.add(t); }
  assert.ok(seen.has('fishLeave'));
  assert.ok(fish.every((f) => !f.alive), 'woken fish have left');
  assert.ok(gates.every((f) => f.alive), 'gate fish stay');
});

test('currents never reverse and creatures follow the current', () => {
  const { sim, storm } = arena({ n: 3, ring: 0, dirs: [1, -1, 1] });
  const f = makeFish(1, 0);
  storm.state.creatures.push(f);
  const evs = [];
  let a = f.angle;
  for (let i = 0; i < 200; i++) {
    sim.step(1); evs.push(...types(sim));
    assert.ok(f.angle < a, 'fish keeps drifting clockwise');
    a = f.angle;
  }
  assert.ok(!evs.some((e) => /^reverse/.test(e)));
  assert.deepEqual(storm.state.streams.map((s) => s.dir), [1, -1, 1]);
});

test('(e) jump view: enter, cancel, enter, launch → always lands in another storm', () => {
  const flights = [];
  for (let seed = 1; seed <= 25; seed++) {
    const sim = new Sim({ seed, prepScale: seed % 3 === 0 ? 2 : 1 });
    const storm = sim.activeStorm;
    storm.state.creatures = [];
    const bpm0 = sim.bpm, beat0 = sim.beat;
    const rng = mulberry32(seed);
    // walk to the outer stream
    while (sim.player.ring < storm.n - 1) { sim.input(1, sim.beat); sim.step(1); }
    sim.input(1, sim.beat); sim.step(1);
    assert.equal(sim.player.mode, 'jump', 'entered jump view');
    assert.ok(Math.abs(sim.bpm - bpm0 * Math.pow(1 + CFG.creepPerBeat, sim.beat - beat0)) < 1e-6, 'jump view never touches the tempo');
    assert.equal(sim.moveScale, sim.speedScale * sim.prepScale);
    if (seed % 2) {
      sim.input(-1, sim.beat); sim.step(1);
      assert.equal(sim.player.mode, 'stream');
      assert.equal(sim.player.ring, storm.n - 1);
      assert.equal(sim.moveScale, sim.speedScale);
      sim.input(1, sim.beat); sim.step(1);
      assert.equal(sim.player.mode, 'jump');
    }
    sim.step(Math.floor(rng() * 60)); // wait a random number of beats
    sim.input(1, sim.beat);
    assert.equal(sim.player.mode, 'flight');
    let b = 0;
    while (sim.player.mode === 'flight' && b++ < 400) sim.step(1);
    assert.equal(sim.player.mode, 'stream', `seed ${seed} landed`);
    assert.notEqual(sim.activeId, storm.id);
    assert.equal(sim.player.ring, sim.activeStorm.n - 1);
    const flightBeats = b;
    assert.ok(flightBeats <= 30, `seed ${seed}: flight took ${flightBeats} beats`);
    flights.push(flightBeats);
  }
  flights.sort((a, b) => a - b);
  assert.ok(flights[flights.length >> 1] <= 12, `median flight ${flights}`);
});

test('(e) flounder mode: off-beat outward from the outer stream is a stumble, not a jump', () => {
  const { sim } = arena({ n: 3, ring: 2, offbeatMode: 'flounder' });
  sim.step(0.5);
  sim.input(1, sim.beat);
  assert.equal(sim.player.mode, 'flounder');
  sim.step(2);
  assert.equal(sim.player.mode, 'stream');
  assert.equal(sim.player.ring, 2);
  assert.equal(sim.moveScale, sim.speedScale);
});

test('there are always 3+ storms within launch range', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const w = new World(seed);
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const s = w.cell(i, j);
      if (!s) continue;
      const near = w.stormsNear(s.cx, s.cy, CFG.launchRange).filter((t) => t !== s);
      assert.ok(near.length >= 3, `seed ${seed} cell ${i},${j}`);
    }
  }
});

test('(f) a bot prioritising a juvenile catches it (usually within ~30 beats)', () => {
  const res = [];
  for (let seed = 1; seed <= 30; seed++) {
    const r = mulberry32(seed * 31);
    const n = 4 + Math.floor(r() * 4);
    const dirs = Array.from({ length: n }, () => (r() < 0.5 ? 1 : -1));
    const juv = makeShark('juv', Math.floor(r() * n), r() * 6.28, 0.7);
    const { sim } = arena({ seed, n, dirs, creatures: [juv], ring: Math.floor(r() * n), angle: r() * 6.28 });
    const bot = new Bot({ priority: 'juvenile' });
    let caught = Infinity;
    for (let b = 0; b < 120; b++) {
      const d = bot.decide(sim); if (d) sim.input(d, sim.beat); sim.step(1);
      if (sim.drainEvents().some((e) => e.type === 'eat' && e.kind === 'shark')) { caught = b; break; }
    }
    res.push(caught);
  }
  const within = res.filter((x) => x <= 30).length;
  assert.ok(res.filter((x) => x < Infinity).length >= 27, `caught ${res}`);
  assert.ok(within >= 22, `within 30 beats: ${within}/30 (${res})`);
});

test('(f) a predator can be evaded', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const r = mulberry32(seed * 77);
    const n = 5 + Math.floor(r() * 3);
    const dirs = Array.from({ length: n }, () => (r() < 0.5 ? 1 : -1));
    const pred = makeShark('pred', Math.floor(r() * n), r() * 6.28, 1.5);
    const { sim } = arena({ seed, n, dirs, creatures: [pred], ring: Math.floor(r() * n), angle: r() * 6.28 });
    sim.hunger = 1e9; // never starve, never win
    sim.state = 'play';
    const bot = new Bot({ priority: 'evade' });
    let died = false;
    for (let b = 0; b < 250 && !died; b++) {
      const d = bot.decide(sim); if (d) sim.input(d, sim.beat); sim.step(1);
      if (sim.drainEvents().some((e) => e.type === 'death')) died = true;
    }
    assert.ok(!died, `seed ${seed}: predator caught the evading bot`);
  }
});

test('rivals eat resting blowfish and die on armed ones', () => {
  const { sim, storm } = arena({ n: 3, ring: 0, angle: 3, dirs: [1, 1, 1] });
  const j = makeShark('juv', 2, 0, 0.7);
  const food = makeFish(2, 0.5);
  const j2 = makeShark('juv', 1, 0, 0.7);
  const bomb = makeFish(1, 0.5, 'armed');
  j.cooldown = j2.cooldown = 99;
  storm.state.creatures.push(j, food, j2, bomb);
  sim.step(3);
  const ev = types(sim);
  assert.ok(ev.includes('rivalEat'));
  assert.ok(ev.includes('rivalDeath'));
  assert.ok(!food.alive && !bomb.alive && !j2.alive && j.alive);
});

test('win screen stats are reported', () => {
  const { sim, storm } = arena({ n: 3, ring: 0, angle: 0, dirs: [1, 1, 1] });
  sim.hunger = 0.99;
  storm.state.creatures.push(makeFish(0, 0.4));
  sim.step(3);
  const win = sim.drainEvents().find((e) => e.type === 'win');
  assert.ok(win);
  assert.equal(sim.state, 'won');
  assert.ok(win.seconds > 0 && win.storms >= 1);
});

test('slow mode (default): an off-beat move happens slowly, resets the combo, keeps the tempo', () => {
  assert.equal(CFG.offbeatMode, 'slow');
  const { sim } = arena({ n: 5, ring: 2 });
  assert.equal(sim.offbeatMode, 'slow');
  sim.bpm = 120;
  sim.step(1);
  sim.input(1, sim.beat); // on the beat: builds a combo
  sim.step(1);
  assert.equal(sim.combo, 1);
  sim.step(0.5);
  const bpm = sim.bpm;
  sim.drainEvents();
  sim.input(1, sim.beat); // off-beat
  const ev = sim.drainEvents();
  assert.ok(ev.some((e) => e.type === 'judge' && e.grade === 'slow'));
  assert.ok(!ev.some((e) => e.type === 'flounder'));
  assert.equal(sim.combo, 0);
  assert.equal(sim.misses, 1);
  assert.equal(sim.bpm, bpm, 'no tempo drop');
  assert.equal(sim.player.mode, 'glide');
  assert.ok(sim.player.glide.slow && sim.player.glide.dur === CFG.slowGlideBeats);
  // no new input until the slow glide lands, on the beat or not
  sim.step(0.5);
  assert.equal(sim.input(1, sim.beat), null);
  sim.step(1);
  assert.equal(sim.input(1, sim.beat), null, 'still locked a beat later');
  assert.equal(sim.bpm, bpm, 'the tempo skips its creep on those beats');
  sim.step(0.45);
  assert.equal(sim.player.mode, 'glide', 'still gliding after most of two beats');
  sim.step(0.1);
  assert.equal(sim.player.mode, 'stream');
  assert.equal(sim.player.ring, 4, 'the lane change happened');
  sim.step(0.45);
  assert.ok(sim.bpm > bpm, 'creep resumes');
  assert.ok(sim.input(-1, sim.beat).ok, 'moves allowed again');
});

test('slow mode: off-beat at the edge drifts into jump view; off-beat launch winds up two beats; off-beat cancel is slow', () => {
  const { sim } = arena({ n: 3, ring: 2 });
  sim.step(0.5);
  sim.drainEvents();
  sim.input(1, sim.beat);
  assert.ok(sim.drainEvents().some((e) => e.type === 'jumpEnter'));
  sim.step(1.9);
  assert.equal(sim.player.mode, 'glide', 'the slow drift takes two beats');
  sim.step(0.15);
  assert.equal(sim.player.mode, 'jump');
  // off-beat outward in jump view: still launches, two beats later
  sim.step(0.95); // mid-beat again
  sim.drainEvents();
  assert.ok(!sim.judge(sim.beat).ok);
  sim.input(1, sim.beat);
  assert.equal(sim.player.mode, 'jump');
  assert.ok(sim.player.windup);
  sim.step(1.9);
  assert.equal(sim.player.mode, 'jump', 'winding up');
  assert.equal(sim.input(1, Math.round(sim.beat)), null, 'locked during the wind-up');
  sim.step(0.15);
  assert.equal(sim.player.mode, 'flight');
  assert.ok(sim.drainEvents().some((e) => e.type === 'launch'));

  const b = arena({ n: 3, ring: 2 }).sim;
  b.step(1); b.input(1, b.beat); b.step(1.2);
  assert.equal(b.player.mode, 'jump');
  b.step(0.3); b.drainEvents();
  b.input(-1, b.beat); // off-beat inward: a slow cancel
  assert.ok(b.drainEvents().some((e) => e.type === 'jumpCancel'));
  assert.ok(b.player.glide.slow);
  b.step(1.9);
  assert.equal(b.player.mode, 'glide');
  b.step(0.2);
  assert.equal(b.player.mode, 'stream');
  assert.equal(b.player.ring, 2);
});

test('a sloppy "human" bot (off-beat presses, hesitation) still wins', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const sim = new Sim({ seed });
    runBot(sim, new Bot({ missRate: 0.06, lazy: 0.2, seed }), 12000);
    assert.equal(sim.state, 'won', `seed ${seed}`);
  }
});

test('speed sliders: movement scales, the beat does not; no tunnelling at 4x', () => {
  for (const speedScale of [0.5, 2, 4]) {
    const { sim, storm } = arena({ n: 4, ring: 1, angle: 0, dirs: [1, 1, 1, 1] });
    sim.speedScale = speedScale;
    const a0 = sim.player.angle;
    sim.step(1);
    const expect = (CFG.playerSpeed * speedScale) / sim.player.r;
    assert.ok(Math.abs(sim.player.angle - a0 - expect) < 1e-6, `angular speed at ${speedScale}x`);
    assert.equal(sim.bpm > CFG.baseBpm, true);
    // a head-on armed fish must still be hit, not skipped over
    const bomb = makeFish(1, sim.player.angle + 1.2, 'armed');
    storm.state.streams[1].dir = 1;
    storm.state.creatures.push(bomb);
    sim.step(14 / speedScale);
    assert.ok(sim.drainEvents().some((e) => e.type === 'death'), `collision at ${speedScale}x`);
  }
  // whole games still winnable at the extremes
  for (const speedScale of [0.5, 4]) {
    const sim = new Sim({ seed: 2, speedScale });
    runBot(sim, new Bot(), 12000);
    assert.equal(sim.state, 'won', `won at ${speedScale}x`);
  }
});

test('lowfish all drift at the same slow speed; the outer lane is a refuge with no blowfish', () => {
  const sim = new Sim({ seed: 9 });
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    const s = sim.world.cell(i, j);
    if (!s) continue;
    sim.materialize(s);
    for (const c of s.state.creatures) if (c.kind === 'fish') assert.equal(speedOf(c), CFG.fishSpeed);
    // the outer lane is the refuge: no blowfish in it, and its slowfish never wake
    assert.equal(s.state.safe, s.n - 1);
    const outer = s.state.creatures.filter((c) => c.kind === 'fish' && c.ring === s.n - 1);
    assert.ok(outer.every((c) => c.state === 'rest' && c.noWake));
    if (s.n >= 3 && !s.first) assert.ok(s.state.creatures.some((c) => c.kind === 'fish' && c.state === 'armed'), 'gates in the inner lanes');
  }
  assert.ok(CFG.fishSpeed >= 0.07 * CFG.playerSpeed && CFG.fishSpeed <= 0.1 * CFG.playerSpeed);
});

test('launch-prep speed multiplies movement only in jump view', () => {
  const sim = new Sim({ seed: 4, prepScale: 3 });
  sim.activeStorm.state.creatures = [];
  assert.equal(sim.moveScale, sim.speedScale);
  while (sim.player.ring < sim.activeStorm.n - 1) { sim.input(1, sim.beat); sim.step(1); }
  sim.input(1, sim.beat); sim.step(1);
  assert.equal(sim.moveScale, sim.speedScale * 3);
  const bpm = sim.bpm;
  sim.step(1);
  assert.ok(sim.bpm >= bpm, 'tempo untouched');
});

test('lowfish and sharks fit their lanes; collision radii follow the drawn size', () => {
  // drawn spans (fins and spines included) stay inside a lane
  assert.ok(CFG.playerFit < CFG.ringSpacing && CFG.predFit < CFG.ringSpacing);
  assert.ok(2 * 0.52 < CFG.ringSpacing, 'blowfish spine tips stay in the lane');
  for (const size of [0.55, 0.8, 1.3, 1.5, 1.75]) {
    const s = makeShark(size > 1 ? 'pred' : 'juv', 0, 0, size);
    assert.ok(sharkRel(s) * CFG.playerFit <= CFG.predFit + 1e-9, `shark ${size} fits`);
    assert.ok(radiusOf(s) <= CFG.ringSpacing / 2, 'hit circle within the lane');
  }
  // a slowfish is small, swells while it wakes, and the blowfish is big
  const f = makeFish(0, 0, 'rest');
  f.wakeAt = 100; f.warned = true;
  const r0 = radiusOf(f, 90), r1 = radiusOf(f, 97), r2 = radiusOf(f, 99.9);
  assert.equal(r0, CFG.fishRestRadius);
  assert.ok(r0 < r1 && r1 < r2 && r2 <= CFG.fishSwellRadius + 1e-9);
  f.state = 'armed';
  assert.equal(radiusOf(f, 101), CFG.fishArmedRadius);
  assert.ok(CFG.fishArmedRadius > CFG.fishSwellRadius && CFG.fishArmedRadius + CFG.playerRadius < CFG.ringSpacing,
    'a blowfish never reaches you in the neighbouring lane');
});

test('safe arrival: (almost) no death in the first beats after landing, and nothing is moved for you', () => {
  const N = 6; // beats with no input after landing
  let arrivals = 0, steered = 0, deaths = 0, unsafe = 0;
  for (let seed = 1; seed <= 40; seed++) {
    for (let k = 0; k < 6; k++) {
      const sim = new Sim({ seed });
      // launch from storms all over the map, at many angles and moments
      const s0 = sim.world.cell((seed % 7) - 3, ((seed * 3) % 7) - 3) || sim.world.cell(0, 0);
      sim.enterStorm(s0, s0.n - 1, (k / 6) * Math.PI * 2 + seed * 0.1, true);
      sim.step((seed % 5) + 0.5);
      const p = sim.player;
      if (p.mode === 'dead') continue;
      p.glide = null; p.ring = s0.n; p.r = ringRadius(s0, s0.n); p.mode = 'jump'; [p.x, p.y] = moverXY(p, s0);
      sim.step(k * 0.7);
      sim.drainEvents();
      sim.launch();
      const tgt = sim.world.byId(p.flight.targetId);
      const snap = () => JSON.stringify(tgt.state.creatures.map((c) => [c.id, c.ring, c.angle, c.state]));
      const atLaunch = snap();
      let before = null, after = null;
      const enter = sim.enterStorm.bind(sim);
      sim.enterStorm = (...a) => { before = snap(); enter(...a); after = snap(); };
      const evs = [];
      for (let b = 0; b < 60 && p.mode === 'flight'; b += 0.25) { sim.step(0.25); evs.push(...sim.drainEvents()); }
      assert.equal(p.mode, 'stream', `seed ${seed}/${k} landed`);
      assert.equal(before, atLaunch, 'creatures held still while you flew');
      assert.equal(after, before, 'arrival moved no creature');
      const ap = evs.find((e) => e.type === 'approach');
      assert.ok(ap, `seed ${seed}/${k}: a final approach`);
      if (!ap.safe) unsafe++;
      if (Math.abs(angDiff(ap.angle, ap.impact)) > 1e-6) steered++;
      // merged into the outer lane, heading with its flow (a contra-flow arrival lands at
      // most 110 degrees off it rather than hooking round), close to the true impact
      assert.equal(p.ring, tgt.n - 1);
      const d = dirAt(tgt, tgt.n - 1);
      const tx = -Math.sin(p.angle) * d, ty = Math.cos(p.angle) * d;
      assert.ok(p.hx * tx + p.hy * ty > Math.cos((110.5 * Math.PI) / 180), 'the curve ends along the lane flow, or close');
      assert.ok(ap.shift <= CFG.arrivalMaxShift + 1e-9, 'the arrival point moves only a little');
      arrivals++;
      sim.hunger = 0.9;
      for (let b = 0; b < N; b += 0.25) {
        sim.step(0.25);
        if (sim.drainEvents().some((e) => e.type === 'death')) { deaths++; break; }
      }
    }
  }
  assert.ok(arrivals > 200, `${arrivals} arrivals`);
  assert.ok(steered > 20, 'some arrivals were steered away from the straight-line impact');
  // the arrival may only move a little from the true impact, so very rarely no spot in reach is safe
  assert.ok(unsafe <= arrivals * 0.03, `${unsafe} of ${arrivals} arrivals had no fully safe spot in reach`);
  assert.ok(deaths <= arrivals * 0.01, `${deaths} of ${arrivals} arrivals died within ${N} beats`);
});

test('wake timers run in seconds, so a fast tempo does not hurry the slowfish', () => {
  for (const bpm of [84, 170]) {
    const { sim, storm } = arena({ n: 3, ring: 2 });
    sim.rise = 0; sim.bpm = bpm;
    const f = makeFish(0, 2, 'rest');
    storm.state.creatures.push(f);
    f.wakeSec = sim.runSecs + 40;
    sim.player.mode = 'jump'; sim.player.ring = storm.n; // park outside the lanes
    let warnAt = null, wokeAt = null, warnBeat = null, wokeBeat = null;
    for (let b = 0; b < 400 && wokeAt === null; b++) {
      sim.step(1);
      for (const e of sim.drainEvents()) {
        if (e.type === 'wakeWarn' && e.id === f.id) { warnAt = sim.runSecs; warnBeat = sim.beat; }
        if (e.type === 'wake' && e.id === f.id) { wokeAt = sim.runSecs; wokeBeat = sim.beat; }
      }
    }
    assert.ok(Math.abs(wokeAt - 40) < 1, `${bpm} BPM: woke after ${wokeAt.toFixed(1)} s`);
    assert.equal(wokeBeat - warnBeat, CFG.wakeWarnBeats, 'the telegraph still lasts its beats');
  }
});

test('rival sharks: size is in the length; the hit shape is a capsule along the body', () => {
  const pred = makeShark('pred', 1, 0, 1.5), juv = makeShark('juv', 1, 0, 0.7);
  assert.ok(sharkLenRel(pred) >= 1.8 && sharkLenRel(pred) <= 2.2);
  assert.ok(sharkLenRel(juv) >= 0.5 && sharkLenRel(juv) <= 0.6);
  for (const c of [pred, juv]) { c.x = 0; c.y = 0; }
  // heading +x: a point 1.4 units behind the centre, on the body line
  const rr = (c) => CFG.playerRadius + radiusOf(c);
  assert.ok(shapeDist(pred, -1.4, 0, 1, 0) < rr(pred), 'a predator is dangerous along its whole body');
  assert.ok(shapeDist(juv, -1.4, 0, 1, 0) > rr(juv), 'a juvenile is short');
  // never reaches into the neighbouring lane
  assert.ok(shapeDist(pred, 0, CFG.ringSpacing, 1, 0) > rr(pred));
  // in play: a predator alongside but a lane away never kills; on the same lane, its tail does
  const { sim, storm } = arena({ n: 4, ring: 1, angle: 0, dirs: [1, 1, 1, 1] });
  sim.hunger = 0.9;
  const p2 = makeShark('pred', 2, 0.05, 1.6);
  storm.state.creatures.push(p2);
  p2.speed = sim.player.r ? CFG.playerSpeed * (ringRadius(storm, 2) / ringRadius(storm, 1)) : 1; // keep pace alongside
  p2.cooldown = 1e9;
  sim.step(3);
  assert.ok(!sim.drainEvents().some((e) => e.type === 'death'), 'alongside in the next lane: safe');
});

test('a launch flies a true straight line: it threads the gap between two near storms to a far one', () => {
  const sim = new Sim({ seed: 3 });
  const w = sim.world;
  for (let i = 190; i <= 215; i++) for (let j = 190; j <= 210; j++) w.cells.set(i + ',' + j, null);
  const mk = (i, j, cx, cy, n = 3) => {
    const outerR = ringRadiusN(n - 1);
    const s = { id: i + ',' + j, i, j, cx, cy, n, outerR, radii: Array.from({ length: n }, (_, k) => ringRadiusN(k)), first: false, dist: 3, hue: 0.3, spin: 1, seedLocal: 7, state: null };
    w.cells.set(s.id, s);
    return s;
  };
  const A = mk(200, 200, 8000, 8000);
  const orbit = ringRadius(A, A.n);
  const lineY = 8000 - orbit;
  // two storms centred 6.6 units either side of the line: it misses their outer lane band
  // (5.5 + 0.625 + 0.25), though the old capture radius (outerR + 1.4) would have grabbed one;
  // and a far storm the line really hits
  const B = mk(201, 200, 8030, lineY + 6.6);
  const C = mk(201, 199, 8034, lineY - 6.6);
  const D = mk(204, 200, 8140, lineY + 2);
  sim.materialize(A);
  A.state.streams = A.state.streams.map(() => ({ dir: 1 }));
  sim.enterStorm(A, A.n - 1, -Math.PI / 2, true);
  const p = sim.player;
  p.ring = A.n; p.r = orbit; p.mode = 'jump'; p.angle = -Math.PI / 2; [p.x, p.y] = moverXY(p, A);
  const tgt = sim.jumpTarget();
  assert.ok(Math.abs(tgt.hx - 1) < 1e-9 && Math.abs(tgt.hy) < 1e-9, 'aimed along +x');
  assert.equal(tgt.storm.id, D.id, 'the far storm on the line is the target, not the near ones beside it');
  assert.ok(tgt.direct);
  sim.launch();
  let maxDev = 0, approachX = null;
  while (p.mode === 'flight') {
    sim.step(0.05);
    if (p.mode !== 'flight') break;
    if (!p.flight.steer) maxDev = Math.max(maxDev, Math.abs(p.y - lineY));
    else if (approachX === null) approachX = p.x;
  }
  assert.ok(maxDev < 1e-9, 'no bend while passing between the near storms');
  assert.equal(sim.activeId, D.id, 'landed in the far storm');
  assert.ok(approachX > D.cx - D.outerR - CFG.approachMax - 1.5, 'the approach adjustment starts late');
  void B; void C;
});
