// Bootstrap: wires the pure simulation to the clock, audio, renderer and HUD.
import { Sim } from './sim/sim.js';
import { Bot } from './sim/bot.js';
import { BeatClock } from './clock.js';
import { Music } from './audio.js';
import { Renderer } from './render/renderer.js';
import { HUD } from './hud.js';

const params = new URLSearchParams(location.search);
const opt = {
  seed: params.has('seed') ? (parseInt(params.get('seed'), 10) >>> 0) : (Math.random() * 1e9) >>> 0,
  autoplay: params.get('autoplay') === '1',
  mute: params.get('mute') === '1',
  cam: params.get('cam'),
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

let sim = new Sim({ seed: opt.seed });
let bot = opt.autoplay ? new Bot() : null;
let music = null;
let playing = false;
let lastBeat = 0;
let lastFrame = performance.now();

// ---------------------------------------------------------------- camera mode
const camBtns = [document.getElementById('btn-cam'), document.getElementById('btn-cam-title')];
function setCam(mode) {
  if (mode !== 'orbit' && mode !== 'fixed') mode = 'orbit';
  renderer.camMode = mode;
  store.set('cam', mode);
  for (const b of camBtns) b.textContent = 'CAM: ' + mode.toUpperCase();
}
let storedCam = null;
storedCam = store.get('cam');
setCam(opt.cam || storedCam || 'orbit');
const toggleCam = () => setCam(renderer.camMode === 'orbit' ? 'fixed' : 'orbit');
for (const b of camBtns) b.addEventListener('pointerdown', (e) => { e.stopPropagation(); toggleCam(); });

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
}

// ---------------------------------------------------------------- start
function start() {
  if (playing) return;
  playing = true;
  hud.showTitle(false);
  if (!opt.mute) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      ctx.resume();
      music = new Music(ctx);
      clock.useAudio(ctx);
    } catch (e) {
      console.warn('Audio unavailable, running silent', e);
    }
  }
  clock.start(() => sim.effBpm, (step, t, spb) => {
    if (music) music.onStep(step, t, spb, { bpm: sim.bpm, speedMul: sim.speedMul });
  });
  setInterval(() => clock.pump(), 20);
  lastBeat = 0;
}

function newRun() {
  sim = new Sim({ seed: (Math.random() * 1e9) >>> 0, beat: sim.beat });
  bot = opt.autoplay ? new Bot() : null;
  renderer.clearModels();
  renderer.cam.init = false;
  hud.hideWin();
  hud.tut = { moved: true, ate: true, jumpHint: true, jumped: true, startBeat: null };
}
document.getElementById('btn-again').addEventListener('pointerdown', (e) => { e.stopPropagation(); newRun(); });

// ---------------------------------------------------------------- input
function syncSim() {
  if (!playing) return;
  const b = clock.beatAt(clock.heardTime());
  if (b > sim.beat) advance(b);
}
function move(dir) {
  if (!playing) { start(); return; }
  if (bot) return;
  syncSim();
  sim.input(dir);
}
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey) return;
  const k = e.key;
  if (k === 'c' || k === 'C') { toggleCam(); return; }
  if (k === 'm' || k === 'M') { toggleMute(); return; }
  if (k === '[') { nudgeLatency(-10); return; }
  if (k === ']') { nudgeLatency(10); return; }
  if (!playing) { start(); return; }
  if (sim.state === 'won' && (k === 'Enter' || k === ' ')) { newRun(); return; }
  if (['ArrowUp', 'ArrowRight', 'w', 'W', 'd', 'D'].includes(k)) { e.preventDefault(); move(1); }
  else if (['ArrowDown', 'ArrowLeft', 's', 'S', 'a', 'A'].includes(k)) { e.preventDefault(); move(-1); }
});
window.addEventListener('pointerdown', (e) => {
  if (e.target.closest && e.target.closest('button')) return;
  if (!playing) { start(); return; }
  if (sim.state === 'won') return;
  move(e.clientY < window.innerHeight / 2 ? 1 : -1);
}, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (!playing) return;
  if (document.hidden) clock.pause(); else clock.resume();
});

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
    const target = clock.beatAt(clock.heardTime());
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
    hud.update(sim);
  } else {
    dtBeats = dt * 84 / 60;
    beat = performance.now() / 1000 * 84 / 60;
  }
  renderer.render(sim, dt, dtBeats, beat, playing);
}

window.__game = {
  get sim() { return sim; }, renderer, clock, hud, opt, setCam,
  get music() { return music; }, start, newRun,
};

hud.showTitle(true);
if (opt.autoplay && opt.mute) start();
requestAnimationFrame(frame);
