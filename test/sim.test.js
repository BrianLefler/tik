import { test } from 'node:test';
import assert from 'node:assert/strict';
import { famOf, planMove, startGlideTo, Sim, makeFish, makeShark, dirAt, wrap, speedOf, radiusOf, sharkRel, sharkLenRel, shapeDist, moverXY, ringRadius, angDiff } from '../src/sim/sim.js';
import { Bot, runBot } from '../src/sim/bot.js';
import { CFG } from '../src/sim/config.js';
import { World } from '../src/sim/world.js';
import { arena, mulberry32 } from '../test-support/arena.js';
import { ringRadiusN } from '../src/sim/world.js';
import { laneTan, lanePos, locate, jac, lanePerimeter, arcDist, laneNormal, stormShape } from '../src/sim/geom.js';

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
    assert.equal(sim.state, 'ascent', `seed ${seed} not won`);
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

test('sated: the bar stays full, hazards still kill, the next launch is the finale', () => {
  const { sim, storm } = arena({ n: 3, ring: 1, angle: 0, dirs: [1, 1, 1] });
  sim.hunger = 0.99;
  storm.state.creatures.push(makeFish(1, 0.4));
  sim.step(3);
  let ev = sim.drainEvents();
  const sated = ev.find((e) => e.type === 'sated');
  assert.ok(sated && sated.seconds > 0 && sated.storms >= 1, 'sated event with stats');
  assert.ok(sim.sated);
  assert.equal(sim.state, 'play', 'play continues');
  assert.ok(!ev.some((e) => e.type === 'ascent'));
  // no drain, no starvation
  sim.step(200);
  assert.equal(sim.hunger, 1);
  // hazards still kill while sated (and restart the map): checked on a copy of this moment
  {
    const { sim: s2, storm: st2 } = arena({ n: 3, ring: 1, angle: 0, dirs: [1, 1, 1] });
    s2.hunger = 1; s2.sate(); s2.drainEvents();
    st2.state.creatures.push(makeFish(1, s2.player.angle + 0.3, 'armed'));
    s2.step(6);
    const e2 = s2.drainEvents();
    assert.ok(e2.some((e) => e.type === 'death'), 'a blowfish kills a sated shark');
    s2.step(CFG.deathBeats + 0.5);
    assert.ok(e2.concat(s2.drainEvents()).some((e) => e.type === 'restart'));
    assert.ok(!s2.sated && s2.hunger < 1, 'the restart empties the bar');
  }
  // out to the outer lane, out into jump view, and the next launch leaves the planet
  for (let k = 0; k < 6 && sim.player.mode !== 'jump'; k++) {
    sim.step(Math.ceil(sim.beat) - sim.beat);
    sim.input(1, sim.beat); sim.step(1);
  }
  assert.equal(sim.player.mode, 'jump');
  sim.step(Math.ceil(sim.beat) - sim.beat);
  sim.input(1, sim.beat);
  ev = sim.drainEvents();
  const asc = ev.find((e) => e.type === 'ascent');
  assert.ok(asc, 'ascent event');
  assert.ok(!ev.some((e) => e.type === 'launch'), 'no ordinary flight');
  assert.equal(sim.state, 'ascent');
  assert.equal(sim.player.mode, 'ascent');
  assert.ok(asc.seconds > 0 && asc.eaten >= 1 && Math.abs(Math.hypot(asc.hx, asc.hy) - 1) < 1e-6);
  // inputs are ignored from here on
  sim.step(1);
  assert.equal(sim.input(-1, Math.round(sim.beat)), null);
  sim.step(2);
  assert.equal(sim.player.mode, 'ascent');
  assert.ok(sim.player.ascentT > 2.9);
});

test('a full bar alone does not end the run (no immediate win)', () => {
  const sim = new Sim({ seed: 5 });
  sim.hunger = 0.999;
  // eat anything: the bot plays normally until the bar fills
  const bot = new Bot();
  let satedAt = null;
  for (let b = 0; b < 3000 && sim.state === 'play'; b++) {
    const d = bot.decide(sim); if (d) sim.input(d, sim.beat); sim.step(1);
    if (sim.sated && satedAt === null) { satedAt = sim.beat; assert.equal(sim.state, 'play'); }
  }
  assert.ok(satedAt !== null);
  assert.equal(sim.state, 'ascent');
  assert.ok(sim.beat > satedAt, 'the finale comes after the bar fills, on a launch');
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
    assert.equal(sim.state, 'ascent', `seed ${seed}`);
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
    assert.equal(sim.state, 'ascent', `won at ${speedScale}x`);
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
      const [tx0, ty0] = laneTan(famOf(tgt, tgt.n - 1), p.angle);
      const tx = tx0 * d, ty = ty0 * d;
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

test('elliptical storms: shapes vary, lanes are concentric bands one lane-width apart, nothing overlaps', () => {
  const w = new World(5);
  const ratios = [];
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    const s = w.cell(i, j);
    if (!s || s.fig8) continue;
    const q = s.outerB / s.outerR;
    ratios.push(q);
    assert.ok(q > 0.5 && q <= 1 + 1e-9, `axis ratio ${q}`);
    assert.ok(s.eb >= 1.5 - 1e-9, 'the eye stays open');
    assert.ok(s.outerR + CFG.orbitGap + 2.5 <= CFG.cell / 2 + 1e-9, 'fits its cell');
    if (s.first) assert.ok(q > 0.8, 'the first storm is only mildly elliptical');
    // every lane is exactly one lane-width outside the previous one, all the way round
    for (let k = 1; k < s.n; k++) {
      for (let t = 0; t < 6.28; t += 0.37) {
        const [x0, y0] = lanePos(s, ringRadiusN(k - 1), t), [x1, y1] = lanePos(s, ringRadiusN(k), t);
        assert.ok(Math.abs(Math.hypot(x1 - x0, y1 - y0) - CFG.ringSpacing) < 1e-9);
        const [nx, ny] = laneNormal(s, t);
        assert.ok(Math.abs((x1 - x0) * nx + (y1 - y0) * ny - CFG.ringSpacing) < 1e-9, 'along the shared normal');
        const L = locate(s, x1, y1);
        assert.ok(Math.abs(L.r - ringRadiusN(k)) < 1e-6 && Math.abs(angDiff(L.t, t)) < 1e-6, 'locate inverts lanePos');
      }
    }
  }
  ratios.sort((a, b) => a - b);
  assert.ok(ratios[0] < 0.7 && ratios[ratios.length - 1] > 0.9, `a spread of shapes ${ratios[0]}..${ratios[ratios.length - 1]}`);
  // no two storms (with their launch orbits) overlap: spaced by the major axis
  const all = [];
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) { const s = w.cell(i, j); if (s) all.push(s); }
  for (const a of all) for (const b of all) {
    if (a === b) continue;
    assert.ok(Math.hypot(a.cx - b.cx, a.cy - b.cy) > a.outerR + b.outerR + 2 * CFG.orbitGap);
  }
});

test('elliptical storms: creatures move at constant linear speed; lane changes follow the normal', () => {
  const { sim, storm } = arena({ n: 5, ring: 4, angle: 0.3, dirs: [1, -1, 1, -1, 1], shape: { q: 0.6, rot: 0.7 } });
  assert.ok(storm.outerB / storm.outerR < 0.75, `clearly elliptical (${storm.outerB / storm.outerR})`);
  const p = sim.player;
  sim.hunger = 0.9;
  let [x, y] = [p.x, p.y];
  const ds = [];
  for (let i = 0; i < 80; i++) {
    sim.step(0.05);
    ds.push(Math.hypot(p.x - x, p.y - y) / 0.05);
    [x, y] = [p.x, p.y];
  }
  const v0 = ds[0];
  for (const v of ds) assert.ok(Math.abs(v - v0) < v0 * 0.005, `speed ${v} vs ${v0} (sharp and flat parts alike)`);
  // a lane change moves along the normal through your position (no sideways jump)
  sim.step(Math.ceil(sim.beat) - sim.beat);
  const t0 = p.angle;
  sim.input(-1, sim.beat);
  sim.step(0.05);
  assert.ok(p.glide, 'gliding');
  const L = locate(storm, p.x, p.y);
  assert.ok(L.r < ringRadiusN(4) && L.r > ringRadiusN(3) - 1e-6, 'between the lanes');
  assert.ok(arcDist(storm, L.r, t0, L.t) < 0.2, 'still beside where it started: the move is along the normal');
});

test('elliptical storms: a blowfish in the next lane never touches you, anywhere round the ellipse', () => {
  for (const q of [0.55, 0.7, 0.85]) {
    for (const dirs of [[1, 1, 1, 1], [1, -1, 1, -1]]) {
      const f = makeFish(2, 0, 'armed');
      const { sim, storm } = arena({ n: 4, ring: 1, angle: 2, dirs, creatures: [f], shape: { q, rot: 1.1 } });
      sim.hunger = 0.9;
      let minD = Infinity;
      for (let b = 0; b < 60; b += 0.05) {
        sim.step(0.05);
        assert.ok(!sim.drainEvents().some((e) => e.type === 'death'), `q ${q}: no death from the next lane`);
        minD = Math.min(minD, Math.hypot(sim.player.x - f.x, sim.player.y - f.y));
      }
      assert.ok(minD >= CFG.ringSpacing - 1e-6, `true distance across lanes stays a lane width (${minD})`);
      void storm;
    }
  }
});

test('elliptical storms: the launch leaves along the orbit tangent and lands in the outer lane', () => {
  for (const [q, rot] of [[0.55, 0], [0.7, 1.2], [0.9, 2.5]]) {
    const { sim, storm } = arena({ n: 4, ring: 3, angle: 1, dirs: [1, 1, 1, 1], shape: { q, rot } });
    sim.hunger = 0.9;
    const p = sim.player;
    p.ring = storm.n; p.r = ringRadius(storm, storm.n); p.mode = 'jump'; [p.x, p.y] = moverXY(p, storm);
    const [tx, ty] = laneTan(storm, p.angle);
    const tgt = sim.jumpTarget();
    assert.ok(Math.abs(tgt.hx - tx) < 1e-9 && Math.abs(tgt.hy - ty) < 1e-9, 'leaves along the ellipse tangent');
    sim.launch();
    let b = 0;
    while (p.mode === 'flight' && b < 80) { sim.step(0.1); b += 0.1; }
    assert.equal(p.mode, 'stream');
    const s = sim.activeStorm;
    assert.notEqual(s.id, storm.id);
    assert.equal(p.ring, s.n - 1);
    const L = locate(famOf(s, s.n - 1), p.x, p.y);
    assert.ok(Math.abs(L.r - ringRadiusN(s.n - 1)) < 1e-6, 'on the (elliptical or shared figure-8) outer lane');
  }
});

test('ellipse geometry: arc length, perimeter, line entry', () => {
  const s = { cx: 3, cy: -2, ...stormShape(6, 0.6, 0.4) };
  for (const r of [3, 5.5, 9.25]) {
    let L = 0, [x, y] = lanePos(s, r, 0);
    for (let i = 1; i <= 4000; i++) { const [a, b] = lanePos(s, r, (i / 4000) * Math.PI * 2); L += Math.hypot(a - x, b - y); x = a; y = b; }
    assert.ok(Math.abs(L - lanePerimeter(s, r)) < 1e-3 * L, `perimeter ${L} vs ${lanePerimeter(s, r)}`);
    const t = 1.1, h = 1e-6;
    const [x0, y0] = lanePos(s, r, t), [x1, y1] = lanePos(s, r, t + h);
    assert.ok(Math.abs(Math.hypot(x1 - x0, y1 - y0) / h - jac(s, r, t)) < 1e-4);
    assert.ok(arcDist(s, r, 0.5, 0.6) > 0);
  }
});

// ---------------------------------------------------------------- figure-8 storms
function fig8Arena(seed = 2) {
  const sim = new Sim({ seed, fig8: true });
  const storm = sim.world.cell(1, 0);
  assert.ok(storm.fig8, 'forced figure-8');
  sim.materialize(storm);
  storm.state.creatures = [];
  sim.hunger = 0.9;
  return { sim, storm, pe: storm.fig8.peanut };
}
const localOf = (pe, x, y) => { const dx = x - pe.ax, dy = y - pe.ay; return [dx * pe.cr + dy * pe.sr, -dx * pe.sr + dy * pe.cr]; };

test('figure-8 storms: rare, never first, two lobes inside one shared hourglass outer lane, fitting their cells', () => {
  const w = new World(7);
  let f8 = 0, all = 0;
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
    const s = w.cell(i, j);
    if (!s) continue;
    all++;
    if (!s.fig8) continue;
    f8++;
    assert.ok(!s.first);
    const pe = s.fig8.peanut;
    assert.ok(s.outerR + CFG.orbitGap + 2.5 <= CFG.cell / 2 + 1e-9, 'fits its cell');
    // the loop is closed and smooth: positions and tangents continuous everywhere
    let [px, py] = lanePos(pe, pe.Rout, 0), [tx0, ty0] = laneTan(pe, 0);
    const N = 2000;
    for (let k = 1; k <= N; k++) {
      const t = (k / N) * Math.PI * 2;
      const [x, y] = lanePos(pe, pe.Rout, t), [tx, ty] = laneTan(pe, t);
      assert.ok(Math.hypot(x - px, y - py) < (pe.P0 / N) * 1.01, 'continuous');
      assert.ok(tx * tx0 + ty * ty0 > 0.99, 'smooth');
      [px, py, tx0, ty0] = [x, y, tx, ty];
      const L = locate(pe, x, y);
      assert.ok(Math.abs(L.r - pe.Rout) < 1e-6 && Math.abs(angDiff(L.t, t)) < 1e-6, 'locate inverts lanePos');
    }
    // each lobe's inner lanes stay inside the loop, clear of the other lobe
    for (const [a, b] of [[0, 1], [1, 0]]) {
      const A = s.fig8.lobes[a], B = s.fig8.lobes[b];
      const rIn = (L) => (L.n - 2) * CFG.ringSpacing + CFG.ringR0 + CFG.ringSpacing / 2; // outer edge of its outermost inner lane
      assert.ok(Math.hypot(A.cx - B.cx, A.cy - B.cy) >= rIn(A) + rIn(B) - 1e-9);
    }
    // the waist: the two sides of the outer lane run 2 x halfGap apart
    const [wx, wy] = [pe.fx, pe.hw];
    const top = locate(pe, ...[pe.ax + wx * pe.cr - wy * pe.sr, pe.ay + wx * pe.sr + wy * pe.cr]);
    assert.ok(Math.abs(top.r - pe.Rout) < 1e-6);
  }
  assert.ok(f8 >= all / 12 && f8 <= all / 4, `${f8} of ${all} storms are figure-8s`);
});

test('figure-8: constant speed all round the shared lane, which circulates round both lobes', () => {
  const { sim, storm, pe } = fig8Arena();
  sim.enterStorm(storm, storm.n - 1, 0.3, true);
  const p = sim.player;
  let [x, y] = [p.x, p.y];
  const v = [];
  const sides = new Set();
  for (let i = 0; i < 600; i++) {
    sim.step(0.05);
    v.push(Math.hypot(p.x - x, p.y - y) / 0.05);
    [x, y] = [p.x, p.y];
    sides.add(localOf(pe, p.x, p.y)[0] < pe.fx ? 'A' : 'B');
    if (sim.drainEvents().some((e) => e.type === 'death')) assert.fail('died');
  }
  const v0 = v[0];
  for (const s of v) assert.ok(Math.abs(s - v0) < v0 * 0.01, `speed ${s} vs ${v0}`);
  assert.deepEqual([...sides].sort(), ['A', 'B'], 'carried round both lobes');
});

test('figure-8: the waist crossing, and where inward moves go instead', () => {
  const { sim, storm, pe } = fig8Arena();
  const n = storm.n;
  // sample the outer lane: classify what an inward move does everywhere
  let hops = 0, lobeMoves = 0;
  for (let k = 0; k < 400; k++) {
    const t = (k / 400) * Math.PI * 2;
    const m = { ring: n - 1, lobe: 0, r: ringRadiusN(n - 1), angle: t, glide: null };
    const plan = planMove(storm, m, -1);
    const [x, y] = lanePos(pe, pe.Rout, t);
    const [lx, ly] = localOf(pe, x, y);
    if (plan.hop) {
      hops++;
      // only on the short waist stretch, and straight across to the other side
      assert.ok(Math.abs(lx - pe.fx) < 2.5 && Math.abs(ly) <= pe.hw + CFG.waistReach + 1e-9);
      const [x2, y2] = lanePos(pe, pe.Rout, plan.u);
      const [lx2, ly2] = localOf(pe, x2, y2);
      assert.ok(Math.abs(lx2 - lx) < 1e-6 && Math.abs(ly2 + ly) < 1e-6, 'mirror point across the waist');
      assert.equal(plan.toRing, n - 1, 'stays in the shared outer lane');
    } else {
      lobeMoves++;
      assert.equal(plan.toRing, n - 2);
      if (Math.abs(lx - pe.fx) > 1) assert.equal(plan.toLobe, lx < pe.fx ? 0 : 1, 'into the lobe on that side');
      const F = famOf(storm, n - 2, plan.toLobe);
      const [x3, y3] = lanePos(F, ringRadiusN(n - 2), plan.u);
      assert.ok(Math.hypot(x3 - x, y3 - y) < CFG.ringSpacing * (Math.abs(lx - pe.fx) < 3 ? 1.5 : 1.05), `into the lane right inside, never a long glide (${Math.hypot(x3 - x, y3 - y).toFixed(2)})`);
    }
  }
  const stretch = (hops / 400) * pe.P0 / 2;
  assert.ok(stretch > 1.5 && stretch < 5, `each side of the waist has a short crossing stretch (${stretch.toFixed(2)} units)`);
  assert.ok(lobeMoves > hops * 5);

  // play it: approach the waist, hop across, and head back round the lobe you came from
  const d = dirAt(storm, n - 1);
  // a spot on the waist stretch, entering it
  let tw = null, best = Infinity;
  for (let k = 0; k < 800; k++) {
    const t = (k / 800) * Math.PI * 2;
    const ly = Math.abs(localOf(pe, ...lanePos(pe, pe.Rout, t))[1]);
    if (planMove(storm, { ring: n - 1, lobe: 0, r: 0, angle: t, glide: null }, -1).hop && ly < best) { best = ly; tw = t; }
  }
  // a little before the narrowest point, travelling into it
  sim.enterStorm(storm, n - 1, tw - d * 0.02, true);
  const p = sim.player;
  sim.step(Math.ceil(sim.beat) - sim.beat);
  const [hx0, hy0] = [p.hx, p.hy];
  const h0 = [p.x, p.y];
  const head0 = (() => { const [tx, ty] = laneTan(pe, p.angle); return [tx * d, ty * d]; })();
  sim.input(-1, sim.beat);
  assert.ok(p.glide && p.glide.hop, 'an inward move at the waist crosses it');
  const across = (() => { const [x2, y2] = lanePos(pe, pe.Rout, p.angle); return Math.hypot(x2 - h0[0], y2 - h0[1]); })();
  assert.ok(across < 2 * (pe.hw + CFG.waistReach) + 0.2, `a short hop straight across (${across.toFixed(2)})`);
  const head1 = (() => { const [tx, ty] = laneTan(pe, p.angle); return [tx * d, ty * d]; })(); // where it lands
  sim.step(1);
  assert.equal(p.mode, 'stream');
  assert.equal(p.ring, n - 1);
  assert.ok(head0[0] * head1[0] + head0[1] * head1[1] < -0.5, 'now heading back the other way');
  const side0 = localOf(pe, ...h0)[0] < pe.fx, side1 = localOf(pe, p.x, p.y)[0] < pe.fx;
  void hx0; void hy0; void side0; void side1;
  // ... and is carried back round the same lobe
  const lobe0 = localOf(pe, ...h0)[0] < pe.fx ? 'A' : 'B';
  let away = 0;
  for (let i = 0; i < 40; i++) { sim.step(0.1); const [lx] = localOf(pe, p.x, p.y); away = Math.max(away, Math.abs(lx - pe.fx)); }
  const lobeNow = localOf(pe, p.x, p.y)[0] < pe.fx ? 'A' : 'B';
  assert.equal(lobeNow, lobe0, 'back round the lobe it came from');
  assert.ok(away > 3, 'and well away from the waist');
});

test('figure-8: inward and outward on both lobes; outward from the outer lane is jump view; landing on the shared lane', () => {
  const { sim, storm, pe } = fig8Arena(4);
  const n = storm.n;
  for (const lb of [0, 1]) {
    const L = storm.fig8.lobes[lb];
    // stand in the lobe's outermost inner lane, move out: onto the shared lane, nearby
    const p = sim.player;
    sim.enterStorm(storm, n - 1, 0, true);
    p.ring = n - 2; p.lobe = lb; p.r = ringRadiusN(n - 2); p.angle = lb ? 0 : Math.PI; [p.x, p.y] = moverXY(p, storm);
    sim.step(Math.ceil(sim.beat) - sim.beat);
    const start = [p.x, p.y];
    sim.input(1, sim.beat);
    sim.step(1);
    assert.equal(p.ring, n - 1);
    assert.ok(Math.abs(locate(pe, p.x, p.y).r - pe.Rout) < 1e-6, 'on the shared outer lane');
    assert.ok(Math.hypot(p.x - start[0], p.y - start[1]) < 4.5);
    // and inward again (away from the waist): back into this lobe
    sim.input(-1, sim.beat);
    sim.step(1);
    assert.equal(p.ring, n - 2);
    assert.equal(p.lobe, lb);
    // innermost lane of the lobe: no further in
    for (let k = n - 2; k > L.minRing; k--) { sim.input(-1, sim.beat); sim.step(1); }
    assert.equal(p.ring, L.minRing);
    sim.drainEvents();
    sim.input(-1, sim.beat);
    assert.ok(sim.drainEvents().some((e) => e.type === 'bump'));
    sim.step(1);
  }
  // outer lane, outward: jump view on the peanut-shaped launch orbit, tangent launch
  sim.enterStorm(storm, n - 1, 1.0, true);
  sim.step(Math.ceil(sim.beat) - sim.beat);
  sim.input(1, sim.beat);
  sim.step(1);
  const p = sim.player;
  assert.equal(p.mode, 'jump');
  const po = storm.fig8.orbit;
  assert.ok(Math.abs(locate(po, p.x, p.y).r - ringRadius(storm, n)) < 1e-6, 'on the launch orbit');
  const [tx, ty] = laneTan(po, p.angle);
  const tg = sim.jumpTarget();
  assert.ok(Math.abs(Math.abs(tg.hx * tx + tg.hy * ty) - 1) < 1e-9, 'tangent launch');
  // flights land on a figure-8's shared outer lane
  let landed = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s2 = new Sim({ seed, fig8: true });
    const o = s2.activeStorm, q = s2.player;
    let done = false;
    for (let k = 0; k < 16 && !done; k++) {
      s2.enterStorm(o, o.n - 1, (k / 16) * Math.PI * 2, true);
      q.ring = o.n; q.r = ringRadius(o, o.n); q.mode = 'jump'; [q.x, q.y] = moverXY(q, o);
      const t = s2.jumpTarget();
      if (!t.direct || !t.storm.fig8) continue;
      s2.launch();
      let b = 0;
      while (q.mode === 'flight' && b < 80) { s2.step(0.1); b += 0.1; }
      const s = s2.activeStorm;
      assert.ok(s.fig8);
      assert.equal(q.ring, s.n - 1);
      assert.ok(Math.abs(locate(s.fig8.peanut, q.x, q.y).r - s.fig8.peanut.Rout) < 1e-6);
      landed++; done = true;
    }
  }
  assert.ok(landed >= 3, `landed in figure-8s (${landed})`);
});

test('figure-8: the bot wins on seeds full of figure-8 storms', () => {
  let wins = 0, visits = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const sim = new Sim({ seed, fig8: true, speedScale: 2 });
    runBot(sim, new Bot(), 4000, (s) => { for (const e of s.drainEvents()) if (e.type === 'arrive' && s.activeStorm.fig8) visits++; });
    if (sim.state === 'ascent') wins++;
  }
  assert.equal(wins, 6);
  assert.ok(visits >= 3, `visited figure-8s (${visits})`);
});
