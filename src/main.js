// Bootstrap: wires the pure simulation to the clock, audio, renderer and HUD.
import { Sim } from './sim/sim.js';
import { Bot } from './sim/bot.js';
import { BeatClock } from './clock.js';
import { Music } from './audio.js';
import { Renderer } from './render/renderer.js';
import { HUD } from './hud.js';
import { timingEntry, timingStats, TIMING_KEEP } from './timing.js';

const params = new URLSearchParams(location.search);
const opt = {
  seed: params.has('seed') ? (parseInt(params.get('seed'), 10) >>> 0) : (Math.random() * 1e9) >>> 0,
  autoplay: params.get('autoplay') === '1',
  mute: params.get('mute') === '1',
  cam: params.get('cam'),
  fig8: params.get('fig8') === '1', // debug: the storms next to the start are figure-8s
  track: params.has('track') ? parseInt(params.get('track'), 10) - 1 : null, // ?track=N (1-based) pins a song
};

// persisted settings (tik.*; falls back to the old skyshark.* keys)
const store = {
  get(k) { try { return localStorage.getItem('tik.' + k) ?? localStorage.getItem('skyshark.' + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('tik.' + k, v); } catch { /* private mode */ } },
};

const errBox = document.getElementById('error');
function showError(msg) {
  errBox.textContent += msg + '\n';
  errBox.classList.remove('hidden');
}
window.addEventListener('error', (e) => showError('Error: ' + e.message));
window.addEventListener('unhandledrejection', (e) => showError('Error: ' + (e.reason && e.reason.message || e.reason)));

const hud = new HUD();
const clock = new BeatClock();
let renderer;
try {
  renderer = new Renderer(document.getElementById('app'));
  renderer.gl.debug.onShaderError = (gl, program, vs, fs) => {
    const log = gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || gl.getProgramInfoLog(program);
    showError('Shader error: ' + log);
    console.error('Shader error', log);
  };
} catch (e) {
  showError('WebGL failed to start: ' + e.message);
  throw e;
}

let sim = new Sim({ seed: opt.seed, fig8: opt.fig8 });
let bot = opt.autoplay ? new Bot() : null;
let music = null;
let playing = false;
let lastBeat = 0;
let lastFrame = performance.now();
let frameAvg = 1 / 60;

// ---------------------------------------------------------------- settings
const CAMS = ['forward', 'orbit', 'fixed'];
const camBtns = [document.getElementById('btn-cam'), document.getElementById('btn-cam-title')];
const segCam = [...document.querySelectorAll('#seg-cam [data-cam]')];
function setCam(mode) {
  if (!CAMS.includes(mode)) mode = 'forward';
  renderer.camMode = mode;
  hud.sides = mode === 'forward';
  store.set('camera', mode); // new key: forward became the default in round 4
  for (const b of camBtns) b.textContent = 'CAM: ' + mode.toUpperCase();
  for (const b of segCam) b.classList.toggle('on', b.dataset.cam === mode);
}
setCam(opt.cam || store.get('camera') || 'forward');
const toggleCam = () => setCam(CAMS[(CAMS.indexOf(renderer.camMode) + 1) % CAMS.length]);
for (const b of camBtns) b.addEventListener('pointerdown', (e) => { e.stopPropagation(); toggleCam(); });
for (const b of segCam) b.addEventListener('pointerdown', (e) => { e.stopPropagation(); setCam(b.dataset.cam); });

const num = (v, lo, hi, def) => { const x = parseFloat(v); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : def; };
const settings = {
  speed: num(params.get('speed') ?? store.get('speed'), 0.5, 4, 2),
  prep: num(params.get('prep') ?? store.get('prep'), 1, 3, 1),
  rise: num(params.get('rise') ?? store.get('rise'), 0, 1.5, 0.5), // tempo rise, % per beat
  window: num(params.get('window') ?? store.get('window'), 10, 50, 34), // beat window, % of a beat each side
  offbeat: ['slow', 'flounder'].includes(params.get('offbeat')) ? params.get('offbeat')
    : ['slow', 'flounder'].includes(store.get('offbeat')) ? store.get('offbeat') : 'slow',
};
// dark-belt treatment (a trial: '' keeps the current look; a blue, b green-teal, c lit by storms, d lighter)
const BELTS = ['', 'a', 'b', 'c', 'd'];
settings.belt = BELTS.includes(params.get('belt')) ? params.get('belt') : BELTS.includes(store.get('belt')) ? store.get('belt') : '';
const segBelt = [...document.querySelectorAll('#seg-belt [data-belt]')];
for (const b of segBelt) {
  b.addEventListener('pointerdown', (e) => { e.stopPropagation(); settings.belt = b.dataset.belt; store.set('belt', settings.belt); applySettings(); });
}
const segOff = [...document.querySelectorAll('#seg-offbeat [data-offbeat]')];
const OFFBEAT_HINT = {
  slow: 'An off-beat move still happens, slowly (two beats, no input meanwhile). Your combo resets and the tempo holds.',
  flounder: 'An off-beat move fails: you flounder in place for two beats and the tempo drops by about a quarter.',
};
for (const b of segOff) {
  b.addEventListener('pointerdown', (e) => { e.stopPropagation(); settings.offbeat = b.dataset.offbeat; store.set('offbeat', settings.offbeat); applySettings(); });
}
const rngSpeed = document.getElementById('rng-speed');
const rngPrep = document.getElementById('rng-prep');
const rngRise = document.getElementById('rng-rise');
const rngWin = document.getElementById('rng-window');
const rngLat = document.getElementById('rng-latency');
function applySettings() {
  sim.speedScale = settings.speed;
  sim.prepScale = settings.prep;
  sim.offbeatMode = settings.offbeat;
  sim.rise = settings.rise / 100;
  sim.windowFrac = settings.window / 100;
  rngWin.value = settings.window;
  showWindow();
  for (const b of segOff) b.classList.toggle('on', b.dataset.offbeat === settings.offbeat);
  for (const b of segBelt) b.classList.toggle('on', b.dataset.belt === settings.belt);
  renderer.clouds.uniforms.uBelt.value = BELTS.indexOf(settings.belt);
  document.getElementById('hint-offbeat').textContent = OFFBEAT_HINT[settings.offbeat];
  rngSpeed.value = settings.speed; rngPrep.value = settings.prep;
  document.getElementById('val-speed').textContent = settings.speed + '×';
  document.getElementById('val-prep').textContent = settings.prep + '×';
  rngRise.value = settings.rise;
  document.getElementById('val-rise').textContent = +settings.rise.toFixed(2) + '% / beat';
}
rngSpeed.addEventListener('input', () => { settings.speed = num(rngSpeed.value, 0.5, 4, 2); store.set('speed', settings.speed); applySettings(); });
rngPrep.addEventListener('input', () => { settings.prep = num(rngPrep.value, 1, 3, 1); store.set('prep', settings.prep); applySettings(); });
/** the beat window in % and, at the current tempo, in ms (with the 90 ms floor) */
function showWindow() {
  const ms = Math.round(sim.windowBeats() * 60000 / sim.effBpm);
  document.getElementById('val-window').textContent = `±${settings.window}% · ±${ms} ms at ${Math.round(sim.effBpm)} BPM`;
}
rngWin.addEventListener('input', () => { settings.window = num(rngWin.value, 10, 50, 34); store.set('window', settings.window); applySettings(); });
rngRise.addEventListener('input', () => { settings.rise = num(rngRise.value, 0, 1.5, 0.5); store.set('rise', settings.rise); applySettings(); });
for (const r of [rngSpeed, rngPrep, rngRise, rngWin, rngLat]) r.addEventListener('change', () => r.blur());
const settingsEl = document.getElementById('settings');
setInterval(() => { if (!settingsEl.classList.contains('hidden')) showWindow(); }, 500); // the tempo moves
function showSettings(v) { settingsEl.classList.toggle('hidden', !v); if (v) { showWindow(); refreshTiming(); } }
for (const id of ['btn-settings', 'btn-settings-title']) {
  document.getElementById(id).addEventListener('pointerdown', (e) => { e.stopPropagation(); showSettings(true); });
}
document.getElementById('btn-settings-close').addEventListener('pointerdown', (e) => { e.stopPropagation(); showSettings(false); });
settingsEl.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (e.target === settingsEl) showSettings(false); });

const muteBtn = document.getElementById('btn-mute');
function toggleMute() {
  if (!music) return;
  music.setMuted(!music.muted);
  muteBtn.textContent = music.muted ? 'MUTED' : 'SOUND';
}
muteBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); toggleMute(); });
if (opt.mute) muteBtn.classList.add('hidden');

// ---------------------------------------------------------------- audio latency offset
let offsetMs = 0;
offsetMs = parseInt(store.get('latency') || '0', 10) || 0;
clock.userOffset = offsetMs / 1000;
function nudgeLatency(deltaMs) {
  offsetMs = Math.max(-200, Math.min(400, offsetMs + deltaMs));
  clock.userOffset = offsetMs / 1000;
  store.set('latency', String(offsetMs));
  hud.flash(`AUDIO OFFSET ${offsetMs > 0 ? '+' : ''}${offsetMs} ms`);
  showLatency();
}

function showLatency() {
  rngLat.value = offsetMs;
  document.getElementById('val-latency').textContent = (offsetMs > 0 ? '+' : '') + offsetMs + ' ms';
}
rngLat.addEventListener('input', () => nudgeLatency(parseInt(rngLat.value, 10) - offsetMs));
showLatency();
applySettings();

// ---------------------------------------------------------------- start
function start() {
  if (playing) return;
  playing = true;
  hud.showTitle(false);
  if (!opt.mute) {
    try {
      // iOS: play through the silent switch like a game, not like a ringtone (Safari 16.4+)
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older browsers */ }
      const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      ctx.resume();
      music = new Music(ctx, { track: opt.track, onTrack: (name) => hud.showTrack(name) });
      clock.useAudio(ctx);
      clock.chainLatency = music.chainLatency;
      music.unlock();
    } catch (e) {
      console.warn('Audio unavailable, running silent', e);
    }
  }
  clock.start(() => sim.effBpm, (step, t, spb) => {
    if (music) music.onStep(step, t, spb, { bpm: sim.bpm, mode: sim.player.mode });
  });
  setInterval(() => clock.pump(), 20);
  lastBeat = 0;
}

function newRun() {
  renderer.endAscent();
  finale = null;
  sim = new Sim({ seed: (Math.random() * 1e9) >>> 0, beat: sim.beat, speedScale: settings.speed, prepScale: settings.prep, offbeatMode: settings.offbeat, rise: settings.rise / 100, window: settings.window / 100, fig8: opt.fig8 });
  bot = opt.autoplay ? new Bot() : null;
  renderer.clearModels();
  renderer.cam.init = false;
  hud.hideWin();
  if (music) { music.endFinale(); music.event({ type: 'restart' }, sim); }
  timing.run = [];
  hud.tut = { moved: true, ate: true, jumpHint: true, jumped: true, startBeat: null };
}
document.getElementById('btn-again').addEventListener('pointerdown', (e) => { e.stopPropagation(); newRun(); });

// ---------------------------------------------------------------- input
function syncSim() {
  if (!playing) return;
  const b = clock.beatAt(clock.heardTime());
  if (b > sim.beat) advance(b);
}
/**
 * A press is judged at the moment it happened (the event's timeStamp, mapped to
 * the audio clock), not when the handler finally runs: main-thread delay would
 * otherwise make every press read late.
 */
function pressTime(ts) {
  const now = performance.now();
  return Number.isFinite(ts) && ts > 0 && ts <= now + 5 && now - ts < 1000 ? ts : now;
}
function move(dir, ts) {
  if (!playing) { start(); return; }
  if (bot) return;
  const t = pressTime(ts);
  clock.sample();
  const heard = clock.heardAtPerf(t);
  const beatT = clock.beatAt(heard);
  const rawT = clock.beatAt(clock.clockAtPerf(t)); // no latency compensation, no offset
  syncSim();
  const j = sim.input(dir, beatT);
  if (j) recordTiming(j.off, rawT - Math.round(rawT), clock.spbAt(heard), sim.windowBeats(), j.ok);
}

// ---------------------------------------------------------------- timing analytics
const timing = { run: [], all: [] };
try { timing.all = JSON.parse(store.get('timing') || '[]'); } catch { timing.all = []; }
function recordTiming(off, raw, spb, win, ok) {
  const e = timingEntry({ off, raw, spb, win, ok, offsetMs });
  timing.run.push(e);
  timing.all.push(e);
  if (timing.all.length > TIMING_KEEP) timing.all.splice(0, timing.all.length - TIMING_KEEP);
  saveTiming();
}
let saveT = 0;
function saveTiming() {
  clearTimeout(saveT);
  saveT = setTimeout(() => store.set('timing', JSON.stringify(timing.all)), 400);
}
function applyTimingShift(ms) {
  nudgeLatency(ms);
  refreshTiming();
}
hud.timing = () => ({ stats: timingStats(timing.run, offsetMs), offsetMs, onShift: applyTimingShift });
function refreshTiming() {
  hud.showTiming('timing-run', timingStats(timing.run, offsetMs), offsetMs, applyTimingShift);
  hud.showTiming('timing-all', timingStats(timing.all, offsetMs), offsetMs, applyTimingShift);
}
document.getElementById('btn-timing-reset').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  timing.all = []; timing.run = [];
  store.set('timing', '[]');
  refreshTiming();
});
// audio unlock (iOS Safari needs it inside a real gesture; also recovers an "interrupted" context)
for (const ev of ['pointerdown', 'touchend', 'keydown']) window.addEventListener(ev, () => { if (music) music.unlock(); }, { passive: true, capture: true });
// no long-press menus or gesture zoom on phones
window.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) { document.body.classList.add('ios'); clock.ios = true; }

window.addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey) return;
  if (e.target && e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape') { showSettings(settingsEl.classList.contains('hidden')); return; }
  const k = e.key;
  if (k === 'c' || k === 'C') { toggleCam(); return; }
  if (k === 'm' || k === 'M') { toggleMute(); return; }
  if ((k === 'n' || k === 'N') && music) { music.nextTrack(); return; }
  if (k === '[') { nudgeLatency(-10); return; }
  if (k === ']') { nudgeLatency(10); return; }
  if (!playing) { start(); return; }
  if (sim.state === 'ascent') { finaleInput(k === 'Enter' || k === ' '); return; }
  const fwd = renderer.camMode === 'forward';
  if (['ArrowUp', 'w', 'W'].includes(k)) { e.preventDefault(); move(1, e.timeStamp); }
  else if (['ArrowDown', 's', 'S'].includes(k)) { e.preventDefault(); move(-1, e.timeStamp); }
  else if (['ArrowRight', 'd', 'D'].includes(k)) { e.preventDefault(); move(fwd ? renderer.sideToDir(1, sim) : 1, e.timeStamp); }
  else if (['ArrowLeft', 'a', 'A'].includes(k)) { e.preventDefault(); move(fwd ? renderer.sideToDir(-1, sim) : -1, e.timeStamp); }
});
window.addEventListener('pointerdown', (e) => {
  if (e.target.closest && e.target.closest('button, input, #settings')) return;
  if (!playing) { start(); return; }
  if (sim.state === 'ascent') { finaleInput(false); return; }
  if (renderer.camMode === 'forward') move(renderer.sideToDir(e.clientX < window.innerWidth / 2 ? -1 : 1, sim), e.timeStamp);
  else move(e.clientY < window.innerHeight / 2 ? 1 : -1, e.timeStamp);
}, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (!playing) return;
  if (document.hidden) clock.pause(); else clock.resume();
});

// ---------------------------------------------------------------- the finale
// A sated launch ends the run: the ascent plays (inputs ignored), then the end overlay
// fades in. After a few seconds a tap or key skips straight to the overlay.
let finale = null;
function startFinale(e) {
  const len = music && music.finaleLen ? music.finaleLen : 16;
  finale = { t0: performance.now(), showAt: Math.max(12, len - 1.5), stats: e, shown: false };
}
function finaleInput(again) {
  if (!finale) return;
  if (finale.shown) { if (again) newRun(); return; }
  if ((performance.now() - finale.t0) / 1000 > 4) showFinale();
}
function showFinale() {
  if (!finale || finale.shown) return;
  finale.shown = true;
  hud.showWin(finale.stats);
}

// ---------------------------------------------------------------- loop
const pending = [];
function advance(target) {
  // step the sim to `target`, letting the autopilot act exactly on each beat
  while (bot && Math.floor(target) > Math.floor(sim.beat + 1e-9)) {
    const next = Math.floor(sim.beat + 1e-9) + 1;
    sim.step(next - sim.beat);
    const d = bot.decide(sim);
    if (d) sim.input(d, sim.beat);
  }
  if (target > sim.beat) sim.step(target - sim.beat);
  pending.push(...sim.drainEvents());
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  let dtBeats = 0;
  let beat = sim.beat;
  if (playing) {
    clock.pump();
    // the world runs one frame ahead of the heard beat: a frame reaches the screen about one
    // refresh after it is drawn, so the beat pulse peaks as the kick is heard
    frameAvg += (Math.min(0.034, Math.max(0.008, dt)) - frameAvg) * 0.05;
    const target = clock.beatAt(clock.heardTime() + frameAvg);
    if (target > sim.beat) {
      const before = sim.beat;
      advance(target);
      dtBeats = sim.beat - before;
    }
    beat = sim.beat;
    const events = pending.splice(0);
    renderer.handleEvents(events, sim);
    hud.handleEvents(events, sim, (x, y, h) => renderer.project(x, y, h));
    if (music) for (const e of events) music.event(e, sim);
    for (const e of events) if (e.type === 'ascent') startFinale(e);
    if (finale && !finale.shown && (performance.now() - finale.t0) / 1000 >= finale.showAt) showFinale();
    hud.update(sim);
  } else {
    dtBeats = dt * 84 / 60;
    beat = performance.now() / 1000 * 84 / 60;
  }
  renderer.render(sim, dt, dtBeats, beat, playing);
}

window.__game = {
  get sim() { return sim; }, renderer, clock, hud, opt, setCam, settings, applySettings,
  get music() { return music; }, start, newRun,
};

hud.showTitle(true);
if (opt.autoplay && opt.mute) start();
requestAnimationFrame(frame);
