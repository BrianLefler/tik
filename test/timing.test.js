import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BeatClock } from '../src/clock.js';
import { timingEntry, timingStats, timingSuggestion } from '../src/timing.js';

/** a fake AudioContext whose currentTime only moves in whole render blocks, lagging the true time */
function fakeCtx(startAudio, block = 0.01) {
  const ctx = { outputLatency: 0.02, baseLatency: 0.005, perfZero: 0, trueAt(perfMs) { return startAudio + (perfMs - this.perfZero) / 1000; } };
  ctx.at = (perfMs) => { ctx.currentTime = Math.floor(ctx.trueAt(perfMs) / block) * block; };
  return ctx;
}

test('input timestamps convert to audio time (not handler time), compensating latency and the offset', () => {
  const clock = new BeatClock();
  const ctx = fakeCtx(5);
  clock.useAudio(ctx);
  clock.chainLatency = 0.006;
  // sample the clock across a second of frames: readings are stale by up to a block
  for (let p = 0; p <= 1000; p += 16.7) { ctx.at(p); clock.sample(p); }
  // a press that happened at perf 990 ms but is handled at 1000 ms
  const t = clock.clockAtPerf(990);
  assert.ok(Math.abs(t - ctx.trueAt(990)) < 0.0025, `press maps to the audio clock (${(t - ctx.trueAt(990)) * 1000} ms)`);
  // the handler-time reading would have been 10+ ms late
  ctx.at(1000);
  assert.ok(ctx.currentTime - ctx.trueAt(990) > 0.005);
  // heard time subtracts output + base + chain latency and the user offset (positive = judge later)
  clock.userOffset = 0.05;
  assert.ok(Math.abs(clock.heardAtPerf(990) - (t - 0.02 - 0.005 - 0.006 - 0.05)) < 1e-9);
});

test('missing outputLatency (Safari) falls back to a typical value, not 0', () => {
  const clock = new BeatClock();
  clock.useAudio({ currentTime: 1, baseLatency: 0 });
  assert.equal(clock.latency(), 0.015);
  clock.ios = true;
  assert.equal(clock.latency(), 0.03);
  clock.useAudio({ currentTime: 1, outputLatency: 0.04, baseLatency: 0.01 });
  assert.ok(Math.abs(clock.latency() - 0.05) < 1e-12);
});

test('without audio the clock is performance time, exactly', () => {
  const clock = new BeatClock();
  clock.virtualOffset = 2;
  assert.equal(clock.clockAtPerf(5000), 3);
  assert.equal(clock.heardAtPerf(5000), 3);
});

test('timing stats: early/late split, near misses, median, suggestion and offset re-basing', () => {
  const spb = 0.5, win = 0.34;
  const es = [];
  // 14 presses, mostly ~40 ms late (0.08 beat), one near miss late, one early miss
  for (let i = 0; i < 12; i++) es.push(timingEntry({ off: 0.08 + (i % 3) * 0.01, raw: 0.1, spb, win, ok: true }));
  es.push(timingEntry({ off: 0.4, raw: 0.42, spb, win, ok: false }));
  es.push(timingEntry({ off: -0.48, raw: -0.46, spb, win, ok: false }));
  const st = timingStats(es, 0);
  assert.equal(st.n, 14);
  assert.equal(st.hits, 12);
  assert.equal(st.offbeat, 2);
  assert.equal(st.near.n, 2);
  assert.equal(st.near.late, 50);
  assert.equal(st.late, 93);
  assert.equal(st.medianMs, 45);
  assert.equal(st.suggestMs, 45);
  assert.equal(st.hist.reduce((a, b) => a + b, 0), 14);
  // after shifting the audio offset by the suggestion the same presses read centred
  const after = timingStats(es, 45);
  assert.equal(after.medianMs, 0);
  assert.equal(after.suggestMs, 0);
  assert.equal(timingSuggestion(11, 80), 0, 'needs 12 presses');
  assert.equal(timingSuggestion(20, 14), 0, 'ignores small offsets');
  assert.equal(timingSuggestion(20, -23), -25);
});
