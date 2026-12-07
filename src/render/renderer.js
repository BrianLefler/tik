// Everything visual: scene graph, camera, post-processing. Reads sim state;
// never mutates gameplay (other than materialising storms for display).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CFG } from '../sim/config.js';
import { dirAt, wrap, angDiff, sharkRel, sharkLenRel, swellOf, ringRadius, famOf } from '../sim/sim.js';
import { lanePos, laneNormal, lanePerimeter } from '../sim/geom.js';
import { createClouds, MAXL, GRID } from './clouds.js';
import { FX } from './fx.js';
import { buildShark, buildBlowfish, loadCreatureTextures, ACCENT } from './models.js';

const TAU = Math.PI * 2;
const tmpC = new THREE.Color();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _p = new THREE.Vector3(), _p2 = new THREE.Vector3(), _p3 = new THREE.Vector3(), _p4 = new THREE.Vector3(), _p5 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const smooth = (x) => x * x * (3 - 2 * x);
const ASCENT = { planetR: 600 };

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uFlounder: { value: 0 },
    uFlash: { value: 0 },
    uFlashCol: { value: new THREE.Color(1, 0.3, 0.2) },
    uJump: { value: 0 },
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime, uFlounder, uFlash, uJump, uAspect; uniform vec3 uFlashCol;
    varying vec2 vUv;
    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float wob = uFlounder * 0.012;
      uv += vec2(sin(uv.y * 30.0 + uTime * 9.0), cos(uv.x * 26.0 + uTime * 7.0)) * wob;
      float ca = 0.0015 + uFlounder * 0.006 + uJump * 0.002;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ca).b;
      // grade: cool shadows, warm highlights
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, col * vec3(0.86, 0.98, 1.12), smoothstep(0.25, 0.0, l) * 0.5);
      col *= vec3(1.04, 1.0, 0.95);
      col = mix(col, vec3(l), uFlounder * 0.55);
      // vignette
      vec2 v = c * vec2(uAspect, 1.0) / max(uAspect, 1.0);
      float vig = smoothstep(0.95, 0.25, length(v) * 1.25);
      col *= mix(0.45, 1.0, vig);
      col += uFlashCol * uFlash;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

// adaptive quality levels: [max pixel ratio, cloud render scale]
const QUALITY = [
  { pr: 2, cloud: 0.7 }, { pr: 1.5, cloud: 0.6 }, { pr: 1.25, cloud: 0.5 }, { pr: 1, cloud: 0.42 }, { pr: 0.85, cloud: 0.34 },
];

// lane fit: a shark model spans SHARK_SPAN units across its pectorals at scale 1;
// CFG.playerFit / predFit say how much of a lane (1.25 units) a shark may fill
const SHARK_SPAN = 0.84;
// lowfish: a slim slowfish (body scale per axis) inflates to a fat blowfish (~6x the volume).
// At FISH_BASE the blowfish body is ~0.36 units in radius and its spine tips ~0.52: inside the lane.
const FISH_BASE = 1.0;
const FISH_SLIM = [1.3, 0.56, 0.6];
const FISH_FAT = [1.4, 1.36, 1.36];
const FISH_TINT = {
  rest: new THREE.Color(0.32, 1.35, 0.42),  // clearly green
  amber: new THREE.Color(1.4, 1.0, 0.42),
  red: new THREE.Color(1.45, 0.62, 0.5),
  armed: new THREE.Color(1.12, 0.88, 0.8),
};

/** keep a creature's contact shadow on the cloud deck whatever its height and scale */
function groundShadow(m) {
  if (!m.shadow) return;
  const s = m.root.scale.y || 1;
  m.shadow.position.y = (0.03 - m.root.position.y) / s;
}

export class Renderer {
  constructor(container) {
    this.container = container;
    const r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.setSize(window.innerWidth, window.innerHeight);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.15;
    container.appendChild(r.domElement);
    this.gl = r;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.5, 1500);

    // lights + environment for metallic hulls
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.3;
    // lit like the deck: warm key, sky/ground ambient tinted from the cloud colours
    this.scene.add(new THREE.HemisphereLight(0xf6dcc0, 0x6a3a26, 0.85));
    const sun = new THREE.DirectionalLight(0xffe4c4, 1.5);
    sun.position.set(-30, 60, 20);
    this.scene.add(sun);

    // clouds rendered into a reduced-resolution target used as the background
    this.clouds = createClouds();
    this.cloudRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.cloudScale = 0.7;
    // phones start one step down; adaptQuality() moves from there
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.qualityLevel = coarse ? 1 : 0;
    this.scene.background = this.cloudRT.texture;

    // post
    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.85, 0.55, 0.82);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());

    this.fx = new FX(this.scene);
    this.lanes = new Map();       // storm id -> lane phase state
    this.models = new Map();      // creature id -> {model, ...}
    loadCreatureTextures(r.capabilities.getMaxAnisotropy());
    // the whole shark, fins included, fits its own lane (1.25 units) with a little margin
    this.playerScale = CFG.playerFit / SHARK_SPAN;
    this.player = buildShark(ACCENT.player, { size: this.playerScale, shadow: 0.62, tint: new THREE.Color(0.58, 0.6, 0.66) });
    this.scene.add(this.player.root);

    this.buildDots();
    this.scene.fog = new THREE.Fog(0x000000, 100, 400);
    { const hz = this.clouds.uniforms.uHaze.value; this.scene.fog.color.setRGB(Math.pow(hz.r, 2.2) * 0.74, Math.pow(hz.g, 2.2) * 0.74, Math.pow(hz.b, 2.2) * 0.74); }

    // camera state
    this.camMode = 'forward';
    this.cam = { yaw: Math.PI / 2, dist: 18, fx: 0, fy: 0, tilt: 0.55, init: false };
    this.time = 0;
    this.flowTime = 0;
    this.flash = 0;
    this.flounderFx = 0;
    this.orbitVis = 0;
    this.jumpFx = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    // phones: the new size settles a moment after an orientation change
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => this.resize());
  }

  /**
   * Adaptive resolution: if frames keep taking longer than ~20 ms, step down the
   * pixel ratio and the cloud render scale; step back up when there is headroom.
   */
  adaptQuality(dt) {
    if (!(dt > 0) || dt > 0.25) return; // tab switches and hitches don't count
    this.frameMs = this.frameMs ? this.frameMs + (dt * 1000 - this.frameMs) * 0.05 : dt * 1000;
    this.qTimer = (this.qTimer || 0) + dt;
    const slow = this.frameMs > 20, fast = this.frameMs < 12;
    if (!slow && !fast) { this.qTimer = 0; return; }
    if (slow && this.qTimer > 1.5 && this.qualityLevel < QUALITY.length - 1) {
      // too slow again right after stepping up: settle here, no more stepping up
      if (this.qUpped) this.qLocked = true;
      this.qualityLevel++; this.qTimer = -1.5; this.frameMs = 16.7; this.qUpped = false; this.resize(); // let the new level show before judging it
    } else if (fast && this.qTimer > 10 && this.qualityLevel > 0 && !this.qLocked) {
      this.qualityLevel--; this.qTimer = 0; this.qUpped = true; this.resize();
    }
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const q = QUALITY[this.qualityLevel || 0];
    this.cloudScale = q.cloud;
    const pr = Math.min(window.devicePixelRatio || 1, q.pr);
    this.gl.setPixelRatio(pr);
    this.gl.setSize(w, h);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const cw = Math.min(1900, Math.round(w * pr * this.cloudScale));
    const ch = Math.round(cw * h / w);
    this.cloudRT.setSize(cw, ch);
    this.grade.uniforms.uAspect.value = w / h;
    this.fx.uniforms.uScale.value = h * pr * 0.9;
  }

  // ---------------------------------------------------------------- events
  handleEvents(events, sim) {
    for (const e of events) {
      switch (e.type) {
        case 'eat':
          // a quick green spray: brief, so it never hides the shark
          this.fx.burst(e.x, e.y, new THREE.Color(0.3, 1.5, 0.55), e.kind === 'shark' ? 40 : 20, 2.6, 0.3, 0.45);
          this.fx.shake(e.kind === 'shark' ? 0.25 : 0.08);
          break;
        case 'rivalEat':
          this.fx.burst(e.x, e.y, new THREE.Color(0.3, 1.2, 0.5), 20, 1.6, 0.4, 0.6);
          break;
        case 'explode':
          this.fx.burst(e.x, e.y, new THREE.Color(3.0, 0.6, 0.2), 160, 6, 0.9, 1.3);
          this.fx.burst(e.x, e.y, new THREE.Color(2.4, 1.6, 0.6), 60, 3, 1.4, 0.7);
          this.fx.burst(e.x, e.y, new THREE.Color(0.5, 0.45, 0.42), 50, 1.5, 1.8, 2.2);
          this.fx.wave(e.x, e.y, new THREE.Color(2.6, 0.55, 0.12), 6, 0.9);
          this.fx.shake(0.9);
          this.flash = Math.max(this.flash, 0.35);
          this.grade.uniforms.uFlashCol.value.setRGB(1, 0.35, 0.15);
          break;
        case 'rivalDeath':
          this.fx.burst(e.x, e.y, new THREE.Color(1.6, 1.6, 1.7), 60, 3, 0.6, 1.0);
          break;
        case 'death':
          if (e.cause === 'predator') {
            this.fx.burst(e.x, e.y, new THREE.Color(2.6, 0.3, 0.2), 120, 4, 0.8, 1.2);
            this.fx.shake(0.8);
            this.flash = 0.3;
          } else if (e.cause === 'starved') {
            this.fx.burst(e.x, e.y, new THREE.Color(0.7, 0.7, 0.8), 60, 1.2, 0.8, 2.0);
          }
          this.fx.burst(e.x, e.y, new THREE.Color(0.6, 1.6, 2.0), 70, 3.5, 0.5, 1.4);
          break;
        case 'judge':
          if (e.grade === 'miss') break;
          if (e.grade === 'slow') { this.wallow = 1; break; } // off-beat in 'slow' mode: no surge, no vapour
          {
            // a good move: the shark surges and banks with a burst of vapour and a seam flash
            const k = e.grade === 'perfect' ? 1 : 0.55;
            const p = sim.player;
            this.surge = k; this.seamFlash = k;
            // a brief puff of vapour behind the tail: never on top of the model, no rings
            const yaw = this.pEntry ? this.pEntry.yaw : 0, back = 1.0 * this.player.root.scale.y;
            this.fx.burst(p.x - Math.cos(yaw) * back, p.y - Math.sin(yaw) * back, new THREE.Color(0.35 * k + 0.3, 0.55 * k + 0.35, 0.65 * k + 0.4), Math.round(8 + 14 * k), 1.6, 0.25, 0.3, 0.3);
          }
          break;
        case 'flounder': {
          // a bad move: a spray of sputtering sparks and the world sags in speed and colour
          this.flounderFx = 1;
          const p = sim.player;
          this.fx.burst(p.x, p.y, new THREE.Color(1.2, 1.1, 1.0), 20, 1.5, 0.35, 0.6);
          this.fx.burst(p.x, p.y, new THREE.Color(2.4, 0.9, 0.25), 45, 3.2, 0.18, 0.5, 0.5);
          this.sputter = 0.8;
          this.fx.shake(0.18);
          break;
        }
        case 'launch':
          this.fx.burst(sim.player.x, sim.player.y, new THREE.Color(0.4, 1.0, 1.2), 30, 3, 0.35, 0.5);
          break;
        case 'arrive':
          this.fx.burst(sim.player.x, sim.player.y, new THREE.Color(0.5, 0.55, 0.6), 30, 2.4, 0.3, 0.6);
          this.fx.shake(0.2);
          break;
        case 'wake': {
          this.fx.burst(e.x, e.y, new THREE.Color(2.4, 0.5, 0.2), 25, 1.6, 0.4, 0.6);
          this.fx.wave(e.x, e.y, new THREE.Color(2.0, 0.4, 0.2), 1.6, 0.5);
          break;
        }
        case 'fishLeave':
          this.fx.burst(e.x, e.y, new THREE.Color(0.5, 0.45, 0.42), 30, 1.2, 0.8, 1.4);
          break;
        case 'restart':
          this.clearModels();
          this.cam.init = false;
          break;
        case 'ascent':
          this.startAscent(e);
          break;
      }
    }
  }

  clearModels() {
    for (const [, m] of this.models) this.scene.remove(m.model.root);
    this.models.clear();
    this.lanes.clear();
  }

  // ---------------------------------------------------------------- frame
  /**
   * @param sim     the simulation
   * @param dt      real seconds since last frame
   * @param dtBeats beats advanced this frame
   * @param beat    current beat position (fractional)
   * @param playing whether the game is running (title screen = idle camera)
   */
  render(sim, dt, dtBeats, beat, playing) {
    this.adaptQuality(dt);
    this.time += dt;
    this.flowTime += dtBeats * 0.11;
    const p = sim.player;
    const storm = sim.activeStorm;
    const frac = beat - Math.floor(beat);
    // creatures read a little larger in big storms (camera is further away)
    const vs = 1 + 0.06 * Math.max(0, storm.n - 3);
    this.visScale = this.visScale ? this.visScale + (vs - this.visScale) * Math.min(1, dt * 2) : vs;
    const pulse = Math.exp(-frac * 5);
    this.breath = Math.exp(-frac * 6);

    const jumpMode = sim.inJumpView;
    const asc = this.asc;
    if (asc) asc.t += dt;
    this.frameNo = (this.frameNo || 0) + 1;

    // ---- storm-data window for the cloud shader (every cell, no capacity limit)
    const c = this.cam;
    if (asc) { c.fx = asc.gx; c.fy = asc.gy; } // the finale: the storm window stays on the planet below
    const oi = Math.round(c.fx / CFG.cell) - GRID / 2, oj = Math.round(c.fy / CFG.cell) - GRID / 2;
    const gridStorms = [];
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const st = sim.world.cell(oi + i, oj + j);
      if (st) gridStorms.push(st);
    }
    this.updateLanes(sim, gridStorms, dtBeats);

    // ---- creatures of every storm that can be on screen (inside the frustum and the haze)
    // (in the finale the creatures are left behind once the climb is under way)
    const visible = asc && asc.t > 2.2 ? [] : this.visibleStorms(sim);
    const seen = new Set();
    this.dots.count = 0;
    const camP = this.camera.position;
    const lod = 70;
    for (const s of visible) {
      if (!s.state) continue;
      const isActive = s.id === storm.id;
      for (const cr of s.state.creatures) {
        if (!cr.alive) continue;
        const d = Math.hypot(cr.x - camP.x, cr.y + camP.z, camP.y);
        const entry = this.models.get(cr.id);
        // full model near the camera (with hysteresis); a glowing instanced bead beyond
        if (isActive || d < (entry ? lod * 1.15 : lod)) {
          seen.add(cr.id);
          this.updateCreature(cr, s, sim, beat, dt, d);
        } else this.addDot(cr, beat);
      }
    }
    this.dots.instanceMatrix.needsUpdate = true;
    if (this.dots.instanceColor) this.dots.instanceColor.needsUpdate = true;
    for (const [id, m] of this.models) {
      if (!seen.has(id)) { this.scene.remove(m.model.root); this.models.delete(id); }
    }

    if (asc) { this.updateAscent(sim, dt, frac); }
    else {
      this.updatePlayer(sim, beat, dt, frac);
      this.updateCamera(sim, dt, playing);
    }

    // clouds + matching fog for everything in the scene
    const hi = p.mode === 'stream' || p.mode === 'glide' || p.mode === 'flounder' ? (p.glide ? p.glide.toRing : p.ring) : -1;
    this.orbitVis += ((jumpMode ? 1 : 0) - this.orbitVis) * Math.min(1, dt * 5);
    const fwd = this.camMode === 'forward' && playing;
    const h = this.camera.position.y;
    let fadeNear = fwd ? 30 + h * 0.9 : c.dist * 1.1, fadeFar = fwd ? 165 + h * 2.4 : c.dist * 2.8 + 40;
    if (asc) {
      // the haze thins as you climb: the whole visible cap stays clear, a little haze at the limb
      const alt = Math.max(0, asc.alt || 0), k = smooth(Math.min(1, asc.t / 1.5));
      fadeNear += (Math.max(fadeNear, 120 + 3 * alt) - fadeNear) * k; fadeFar += (Math.max(fadeFar, 420 + 6 * alt) - fadeFar) * k;
      if (asc.space > 0) { fadeNear += (2e4 - fadeNear) * asc.space; fadeFar += (4e4 - fadeFar) * asc.space; }
    }
    this.fadeNear = fadeNear; this.fadeFar = fadeFar;
    this.scene.fog.near = fadeNear; this.scene.fog.far = fadeFar;
    const flow = gridStorms
      .map((s) => ({ s, d: Math.hypot(s.cx - c.fx, s.cy - c.fy) - s.outerR }))
      .sort((a, b) => a.d - b.d).slice(0, 8).map((e) => e.s);
    this.clouds.update({
      time: this.flowTime, pulse, beatFrac: frac, camPos: this.camera.position,
      size: Math.max(400, fadeFar * 2.6),
      fadeNear, fadeFar, originI: oi, originJ: oj,
      cellAt: (i, j) => sim.world.cell(i, j), laneState: (st) => this.lanes.get(st.id),
      activeId: storm.id, flow, hi, orbit: this.orbitVis, sag: this.flounderFx,
    });
    if (asc) this.ascentUniforms(asc);

    this.fx.update(dt);
    this.flash *= Math.exp(-dt * 6);
    this.flounderFx = p.mode === 'flounder' ? Math.min(1, this.flounderFx + dt * 4) : this.flounderFx * Math.exp(-dt * 4);
    this.jumpFx += ((jumpMode || p.mode === 'flight' ? 1 : 0) - this.jumpFx) * Math.min(1, dt * 3);
    const g = this.grade.uniforms;
    g.uTime.value = this.time;
    g.uFlounder.value = this.flounderFx;
    g.uFlash.value = this.flash;
    g.uJump.value = this.jumpFx;
    this.bloom.strength = 0.8 + pulse * 0.25 * (asc ? 1 - asc.space : 1);

    this.gl.setRenderTarget(this.cloudRT);
    this.gl.render(this.clouds.scene, this.camera);
    this.gl.setRenderTarget(null);
    this.composer.render(dt);
  }

  // ---------------------------------------------------------------- the finale
  /**
   * The ascent: the sated shark leaps up and out of the atmosphere. The deck is bent
   * onto a sphere in the vertex shader (arc length kept, so the clouds stay put) and the
   * camera follows, then pulls back until the banded planet is a ball against the stars.
   */
  startAscent(e) {
    const hx = e.hx, hy = e.hy;
    this.asc = {
      t: 0, gx: e.x, gy: e.y, hx, hy, R: ASCENT.planetR, space: 0,
      pos0: this.camera.position.clone(), quat0: this.camera.quaternion.clone(), fov0: this.camera.fov,
      side: Math.random() < 0.5 ? -1 : 1,
    };
    for (const [, m] of this.models) m.model.root.visible = true;
  }
  endAscent() {
    this.asc = null;
    const u = this.clouds.uniforms;
    u.uBend.value = 0; u.uAsc.value = 0; u.uSpace.value = 0;
    this.camera.near = 0.5; this.camera.far = 1500;
    this.player.body.rotation.z = 0;
    if (this.player.shadow) this.player.shadow.visible = true;
    this.cam.init = false;
  }
  /** shark altitude (world units) and distance travelled along the heading, at t seconds */
  ascentPath(t) {
    const A = 0.45 + 2.2 * t * t + 25 * (Math.exp(0.3 * t) - 1);
    return { A, S: 7 * t + 0.3 * (A - 0.45) };
  }
  updateAscent(sim, dt, frac) {
    const a = this.asc, t = a.t, R = a.R;
    const H = _v1.set(a.hx, 0, -a.hy), UP = _v2.set(0, 1, 0);
    // a little off-axis (less in portrait, where the frame is narrow)
    const SIDE = _v3.crossVectors(H, UP).multiplyScalar(a.side * Math.min(1, this.camera.aspect) ** 2);
    const { A, S } = this.ascentPath(t);
    const n1 = this.ascentPath(t + 0.05);
    const shark = _p.set(a.gx, 0, -a.gy).addScaledVector(H, S).addScaledVector(UP, A);
    // ---- camera: early, a chase from behind and below; later the composed shot looking down
    // past the shark at the limb (the limb in the lower part of the frame, the shark above)
    const D = 11 + 0.55 * A;
    let Ac = A + 0.6 * D;
    let thC = 0, thS = 0;
    for (let k = 0; k < 2; k++) {
      const dip = Math.acos(R / (R + Math.max(1, Ac)));
      thC = -(dip - 0.22);
      thS = thC + 0.2;
      Ac = A - D * Math.sin(thS);
    }
    const late = _q1.set(0, 0, 0, 1);
    const lp = _p2.copy(shark).addScaledVector(H, -D * Math.cos(thS)).addScaledVector(UP, -D * Math.sin(thS)).addScaledVector(SIDE, D * 0.18);
    const look = _p3.copy(lp).addScaledVector(H, Math.cos(thC)).addScaledVector(UP, Math.sin(thC));
    _m.lookAt(lp, look, UP); late.setFromRotationMatrix(_m);
    // early: above and behind, looking down past the shark at the deck curving away
    const ep = _p4.copy(shark).addScaledVector(H, -(10 + 2 * t)).addScaledVector(UP, 3 + 0.12 * A).addScaledVector(SIDE, 3);
    const eLook = _p5.copy(shark).addScaledVector(H, 8).addScaledVector(UP, -(2 + 0.25 * A));
    _m.lookAt(ep, eLook, UP); const early = _q2.setFromRotationMatrix(_m);
    const w = smooth(Math.min(1, Math.max(0, (t - 1.2) / 4.5)));
    const cam = this.camera;
    cam.position.lerpVectors(ep, lp, w);
    cam.quaternion.slerpQuaternions(early, late, w);
    // hand over from the game camera over the first second
    const k0 = smooth(Math.min(1, t / 1.1));
    if (k0 < 1) { cam.position.lerpVectors(a.pos0, cam.position, k0); _q3.copy(a.quat0).slerp(cam.quaternion, k0); cam.quaternion.copy(_q3); }
    cam.fov = a.fov0 + (50 - a.fov0) * smooth(Math.min(1, t / 4));
    cam.far = Math.max(1500, (A + D) * 4 + 2 * R);
    cam.near = Math.min(4, 0.5 + D * 0.02);
    cam.updateProjectionMatrix();
    this.cam.ex = cam.position.x; this.cam.ey = -cam.position.z;
    a.space = smooth(Math.min(1, Math.max(0, (cam.position.y - 40) / 420)));
    a.alt = cam.position.y;
    // ---- the shark: nose up along its climb, kept readable as it recedes, then a glint
    const m = this.player;
    m.root.visible = true;
    m.root.position.copy(shark);
    const fade = 1 - 0.8 * smooth(Math.min(1, Math.max(0, (t - 8) / 7)));
    m.root.scale.setScalar(this.playerScale * Math.max(1, D / 15) * fade);
    m.root.rotation.y = Math.atan2(a.hy, a.hx);
    const pitch = Math.atan2(n1.A - A, n1.S - S);
    m.body.rotation.z = pitch * 0.85;
    if (m.shadow) m.shadow.visible = false;
    this.animateShark(m, t * 1.6, 0, 1.6);
    m.glow.color.copy(ACCENT.player).multiplyScalar(1.4 + 0.8 * Math.exp(-frac * 6) + 1.5 * (1 - fade));
    // a glowing contrail, laid evenly along this frame's stretch of the climb
    const sz = m.root.scale.y;
    const last = a.last || shark.clone();
    for (let i = 0; i < 8; i++) {
      const f = (i + Math.random()) / 8;
      const x = last.x + (shark.x - last.x) * f, y = last.y + (shark.y - last.y) * f, z = last.z + (shark.z - last.z) * f;
      this.fx.emit(x - Math.cos(pitch) * a.hx * sz + (Math.random() - 0.5) * 0.15 * sz, -z - Math.cos(pitch) * a.hy * sz + (Math.random() - 0.5) * 0.15 * sz,
        y - Math.sin(pitch) * sz, 0, 0, 0, tmpC.setRGB(0.3, 0.6, 0.72).multiplyScalar(0.3), 0.2 * sz, 1.1, 0.5);
    }
    a.last = (a.last || new THREE.Vector3()).copy(shark);
    // the creatures stay behind on the deck
    if (t > 2.2) for (const [, e] of this.models) e.model.root.visible = false;
  }
  ascentUniforms(a) {
    const u = this.clouds.uniforms, R = a.R;
    u.uBend.value = smooth(Math.min(1, a.t / 2.5));
    u.uPlanetR.value = R;
    u.uGround.value.set(a.gx, -a.gy);
    u.uPC.value.set(a.gx, -R, -a.gy);
    u.uAsc.value = smooth(Math.min(1, Math.max(0, (a.t - 1) / 5)));
    // the sun: behind the camera's shoulder, a little to the side
    // the sun: roughly behind the camera (the face we see is lit), off to one side for a terminator
    const cp = this.camera.position;
    _v1.set(cp.x - a.gx, cp.y + R, cp.z + a.gy).normalize();
    u.uSun.value.copy(_v1).addScaledVector(_v2.set(a.hy, 0, a.hx).multiplyScalar(0.7 * a.side), 1).addScaledVector(_v3.set(a.hx, 0, -a.hy), 0.25).normalize();
    u.uSpace.value = a.space;
    u.uPulse.value *= 1 - a.space;
    this.clouds.mesh.scale.set(2 * R * 1.8, 1, 2 * R * 1.8);
    this.clouds.mesh.position.set(a.gx, -0.01, -a.gy);
    this.scene.fog.near = 2e4; this.scene.fog.far = 4e4;
    this.dots.count = 0;
  }

  /** storms whose bounding sphere is inside the camera frustum and the haze; materialised on a budget */
  visibleStorms(sim) {
    const cam = this.camera;
    cam.updateMatrixWorld();
    this._pm = this._pm || new THREE.Matrix4();
    this._fr = this._fr || new THREE.Frustum();
    this._sph = this._sph || new THREE.Sphere();
    this._pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this._fr.setFromProjectionMatrix(this._pm);
    const far = this.fadeFar || 300;
    const cx = cam.position.x, cy = -cam.position.z;
    const out = [];
    let pre = 4; // background budget: materialise everything around us before it can come into view
    for (const s of sim.world.stormsNear(cx, cy, far)) {
      if (!s.state && pre > 0 && Math.hypot(s.cx - cx, s.cy - cy) < far * 0.8) { sim.materialize(s); pre--; }
      this._sph.center.set(s.cx, 0, -s.cy);
      this._sph.radius = s.outerR + CFG.orbitGap + 3;
      const d = this._sph.center.distanceTo(cam.position) - this._sph.radius;
      if (s.id !== sim.activeId && (d > far || !this._fr.intersectsSphere(this._sph))) continue;
      out.push({ s, d });
    }
    out.sort((a, b) => a.d - b.d);
    // debug metric: storms clearly on screen (less than half hazed) whose creatures aren't there yet
    const clear = (this.fadeNear || 100) + 0.5 * (far - (this.fadeNear || 100));
    let popin = 0;
    for (const e of out) if (!e.s.state && e.d < clear) popin++;
    if (this.frameNo > 90 && popin > (this.popinMax || 0)) { this.popinMax = popin; this.popinWhen = sim.player.mode + '@' + sim.beat.toFixed(1); }
    let budget = 6;
    for (const { s } of out) if (!s.state && budget-- > 0) sim.materialize(s);
    return out.map((e) => e.s);
  }

  buildDots() {
    const g = new THREE.IcosahedronGeometry(0.4, 1);
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: true });
    this.dots = new THREE.InstancedMesh(g, m, 8000);
    this.dots.count = 0;
    this.dots.frustumCulled = false;
    this.dots.setColorAt(0, new THREE.Color());
    this.scene.add(this.dots);
    this._dm = new THREE.Matrix4();
    this._dq = new THREE.Quaternion();
    this._dv = new THREE.Vector3();
    this._ds = new THREE.Vector3();
  }

  /** distant creature: a glowing bead in its warning colour, bobbing on the beat */
  addDot(cr, beat) {
    const i = this.dots.count;
    if (i >= 8000) return;
    let col, size;
    if (cr.kind === 'fish') {
      col = cr.state === 'armed' ? ACCENT.threat : ACCENT.food;
      size = cr.state === "armed" ? 1.0 : 0.75;
    } else {
      col = cr.role === 'juv' ? ACCENT.food : ACCENT.threat;
      size = 1.1 * cr.size;
    }
    const bob = 1 + 0.25 * Math.exp(-(beat - Math.floor(beat)) * 6);
    this._dv.set(cr.x, 0.4, -cr.y);
    this._ds.set(size * bob, size * 0.6 * bob, size * bob).multiplyScalar(0.8 * this.visScale);
    this._dm.compose(this._dv, this._dq, this._ds);
    this.dots.setMatrixAt(i, this._dm);
    const cp = this.camera.position;
    const dd = Math.hypot(cr.x - cp.x, cr.y + cp.z, cp.y);
    const nf = this.fadeNear || 60, ff = this.fadeFar || 250;
    const t = Math.max(0, Math.min(1, (dd - nf) / (ff - nf)));
    this.dots.setColorAt(i, tmpC.copy(col).multiplyScalar(0.16 * (1 - 0.75 * t)));
    this.dots.count = i + 1;
  }

  /**
   * Accumulate each lane's rotation in beat-time (continuous across tempo changes).
   * Lanes drift at 0.8x a rider's speed; billows on a boundary ride the mean of
   * the two neighbouring lanes (the eye and the open deck count as still).
   */
  updateLanes(sim, storms, dtBeats) {
    const active = sim.activeStorm;
    for (const s of storms) {
      let L = this.lanes.get(s.id);
      const dirs = sim.laneDirs(s);
      if (!L) {
        L = { phase: new Array(MAXL).fill(0), bphase: new Array(MAXL).fill(0), w: new Array(MAXL).fill(0), mask: 0 };
        for (let k = 0; k < MAXL; k++) { L.phase[k] = Math.random() * TAU; L.bphase[k] = Math.random() * TAU; }
        for (let k = 0; k < s.n; k++) if (dirs[k] > 0) L.mask += 1 << k;
        this.lanes.set(s.id, L);
      }
      L.seen = this.frameNo;
      const v = 0.8 * CFG.playerSpeed * (s.id === active.id ? sim.moveScale : sim.speedScale);
      for (let k = 0; k <= s.n; k++) {
        // mean parameter rate of an elliptical lane (perimeter / 2 pi is its mean radius)
        const r = lanePerimeter(famOf(s, k, 0), ringRadius(s, k)) / TAU;
        L.w[k] = (dirs[Math.min(k, s.n - 1)] * v) / r;
        L.phase[k] = (L.phase[k] + L.w[k] * dtBeats) % TAU;
      }
      for (let k = 0; k <= s.n; k++) {
        const wl = k > 0 ? L.w[k - 1] : 0, wh = k < s.n ? L.w[k] : 0;
        L.bphase[k] = (L.bphase[k] + 0.5 * (wl + wh) * dtBeats) % TAU;
      }
    }
    if (this.lanes.size > 3000) for (const [id, L] of this.lanes) if (L.seen !== this.frameNo) this.lanes.delete(id);
  }

  updateCreature(c, storm, sim, beat, dt, camDist = 0) {
    let entry = this.models.get(c.id);
    if (!entry) {
      let model;
      if (c.kind === 'fish') model = buildBlowfish(ACCENT.food);
      else {
        // size is in the LENGTH (predators ~2x yours, juveniles ~0.55x); colour is unmistakable:
        // predators char-black with red-hot seams, juveniles pale with bright green markings
        const juv = c.role === 'juv';
        model = buildShark(juv ? ACCENT.food : ACCENT.threat, {
          role: juv ? 'juv' : 'pred', len: sharkLenRel(c) / sharkRel(c),
          tint: juv ? new THREE.Color(1.15, 1.2, 1.1) : new THREE.Color(0.07, 0.06, 0.06),
        });
        model.len = sharkLenRel(c) / sharkRel(c);
      }
      this.scene.add(model.root);
      // rival sharks scale with the player's model: predators are bigger than you, juveniles smaller
      entry = { model, px: c.x, py: c.y, yaw: null, seed: Math.random() * 10, base: model.kind === 'shark' ? this.playerScale * sharkRel(c) : FISH_BASE };
      this.models.set(c.id, entry);
    }
    const m = entry.model;
    // additive halos don't take fog: fade them out with the haze instead
    m.halo.material.opacity = 1 - Math.max(0, Math.min(1, (camDist - (this.fadeNear || 100)) / ((this.fadeFar || 300) - (this.fadeNear || 100))));
    const dx = c.x - entry.px, dy = c.y - entry.py;
    entry.px = c.x; entry.py = c.y;
    let yaw;
    if (dx * dx + dy * dy > 1e-8) yaw = Math.atan2(dy, dx);
    else {
      const d = storm.state ? dirAt(storm, Math.min(c.ring, storm.n - 1), sim.beat) : 1;
      yaw = normalYaw(laneFam(storm, c), c.angle) + (d > 0 ? Math.PI / 2 : -Math.PI / 2);
    }
    entry.yaw = entry.yaw === null ? yaw : entry.yaw + angDiff(entry.yaw, yaw) * Math.min(1, dt * 10);
    m.root.position.set(c.x, 0.35, -c.y);
    m.root.rotation.y = entry.yaw;
    // nothing grows with the storm: every creature stays inside its own lane
    m.root.scale.setScalar(entry.base * (1 + (c.kind === 'fish' ? 0.06 : 0.03) * Math.exp(-(beat - Math.floor(beat)) * 7)));
    groundShadow(m);

    if (c.kind === 'fish') {
      // a slim green slowfish swells over its warning beats (gulping on each beat) while
      // the green drains to amber then red, and bursts into a fat, spiky blowfish
      const wake = swellOf(c, sim.beat);
      const armed = c.state === 'armed';
      if (wake < 0.5) tmpC.copy(ACCENT.food).lerp(ACCENT.amber, wake * 2);
      else tmpC.copy(ACCENT.amber).lerp(ACCENT.threat, (wake - 0.5) * 2);
      const throb = armed ? 0.75 + 0.35 * Math.pow(Math.max(0, Math.cos(Math.PI * beat)), 8) : 1;
      m.glow.color.copy(tmpC).multiplyScalar(throb);
      const u = m.skin.userData.u;
      u.uArmed.value = armed ? 1 : wake * 0.6;
      u.uGlowAmt.value = armed ? 0.25 + 0.45 * Math.exp(-(beat - Math.floor(beat)) * 5) : 0.85 - 0.3 * wake;
      if (armed) u.uTint.value.copy(FISH_TINT.armed);
      else if (wake < 0.5) u.uTint.value.copy(FISH_TINT.rest).lerp(FISH_TINT.amber, wake * 2);
      else u.uTint.value.copy(FISH_TINT.amber).lerp(FISH_TINT.red, (wake - 0.5) * 2);
      m.halo.material.color.copy(tmpC).multiplyScalar(armed ? 0.22 : 0.12);
      // inflation k: 0 slim .. 1 fully blown, on a spring so arming overshoots into a pop
      const fr = beat - Math.floor(beat);
      const want = armed ? 1 : 0.62 * wake * wake * (3 - 2 * wake) + 0.07 * wake * Math.exp(-fr * 6);
      if (entry.k === undefined) { entry.k = want; entry.kv = 0; }
      const h = Math.min(dt, 0.05);
      entry.kv = (entry.kv + (want - entry.k) * 160 * h) * Math.exp(-h * 11);
      entry.k += entry.kv * h;
      const k = entry.k;
      const breathe = 1 + 0.04 * Math.sin(beat * Math.PI + entry.seed);
      m.body.scale.set(
        (FISH_SLIM[0] + (FISH_FAT[0] - FISH_SLIM[0]) * k) * breathe,
        (FISH_SLIM[1] + (FISH_FAT[1] - FISH_SLIM[1]) * k) * breathe,
        (FISH_SLIM[2] + (FISH_FAT[2] - FISH_SLIM[2]) * k) * breathe);
      const sp = armed ? 1 : Math.max(0, wake - 0.5) * 1.2;
      m.spikes.visible = sp > 0.02;
      m.spikes.scale.setScalar(Math.max(0.01, sp));
      m.spikes.rotation.y += dt * (armed ? 0.6 : 0);
      const twitch = wake > 0 && !armed ? Math.sin(this.time * 40 + entry.seed) * 0.15 * wake : 0;
      // a slowfish dozes: slow roll and a lazy tail; a blowfish is all business
      m.body.rotation.set(twitch + (armed ? 0 : Math.sin(this.time * 0.9 + entry.seed) * 0.18 * (1 - wake)), twitch * 0.5, Math.sin(this.time * 1.3 + entry.seed) * 0.1);
      m.root.position.y = 0.32 + Math.sin(this.time * 1.7 + entry.seed) * 0.05;
      m.tail.rotation.y = Math.sin(this.time * (armed ? 9 : 2 + 6 * wake) + entry.seed) * 0.5;
    } else {
      this.animateShark(m, beat, c.intent ? c.intent : 0, 1);
      const flash = c.intent ? 1.3 : 1;
      m.glow.color.copy(c.role === 'juv' ? ACCENT.food : ACCENT.threat).multiplyScalar(flash);
      m.halo.material.color.copy(m.glow.color).multiplyScalar(c.role === 'juv' ? 0.25 : 0.45);
    }
  }

  animateShark(m, beat, lean, speedK) {
    // the tail whips across on every beat (alternating sides), then glides
    const fr = beat - Math.floor(beat);
    const side = Math.floor(beat) % 2 ? 1 : -1;
    const ph = side * (2 * (1 - Math.exp(-fr * 9)) - 1);
    m.tail.rotation.y = ph * 0.45 * speedK;
    m.tail2.rotation.y = Math.cos(Math.PI * beat - 0.9) * 0.55 * speedK;
    m.body.rotation.y = -ph * 0.08 * speedK;
    m.body.rotation.x = lean * 0.35;
  }

  updatePlayer(sim, beat, dt, frac) {
    const p = sim.player;
    const m = this.player;
    const dead = p.mode === 'dead';
    m.root.visible = !dead;
    const e = this.pEntry || (this.pEntry = { px: p.x, py: p.y, yaw: 0 });
    const dx = p.x - e.px, dy = p.y - e.py;
    e.px = p.x; e.py = p.y;
    const yaw0 = e.yaw;
    if (dx * dx + dy * dy > 1e-8 && dx * dx + dy * dy < 25) {
      const yaw = Math.atan2(dy, dx);
      e.yaw += angDiff(e.yaw, yaw) * Math.min(1, dt * 12);
    }
    // bank into turns (the final approach curve of a flight, mostly)
    const yawRate = dt > 0 ? angDiff(yaw0, e.yaw) / dt : 0;
    e.bank = (e.bank || 0) + (Math.max(-1.3, Math.min(1.3, -yawRate * 0.45)) - (e.bank || 0)) * Math.min(1, dt * 6);
    // a slow (off-beat) move: the shark labours across, rolling and wallowing; a wind-up coils it
    const slow = !!(p.glide && p.glide.slow);
    this.wallow = slow ? Math.min(1, (this.wallow || 0) + dt * 6) : (this.wallow || 0) * Math.exp(-dt * 4);
    const thrash = p.mode === 'flounder' ? Math.sin(this.time * 30) * 0.6 : Math.sin(this.time * 5.5) * 0.22 * this.wallow;
    this.surge = (this.surge || 0) * Math.exp(-dt * 5);
    this.seamFlash = (this.seamFlash || 0) * Math.exp(-dt * 4);
    // seen from jump-view altitude the shark grows so its nose stays a readable aiming cue
    const alt = this.camMode === 'forward' ? Math.max(0, this.camera.position.y - 20) / 32 : 0;
    this.altScale = 1 + alt;
    const lunge = 0.6 * this.surge * this.visScale;
    m.root.position.set(p.x + Math.cos(e.yaw) * lunge, 0.45, -(p.y + Math.sin(e.yaw) * lunge));
    m.root.scale.setScalar(this.playerScale * this.altScale);
    m.root.scale.x *= 1 + 0.12 * this.surge;
    groundShadow(m);
    m.root.rotation.y = e.yaw + thrash;
    const lean = p.glide ? (p.glide.toR > p.glide.fromR ? -1 : 1) * Math.sin(Math.PI * p.glide.t) : p.mode === 'flight' ? e.bank / 0.8 : 0;
    this.animateShark(m, beat, lean * 0.8 + Math.sin(this.time * 4) * 0.5 * this.wallow, p.mode === 'flounder' ? 2.2 : p.windup ? 2.6 : 1 - 0.55 * this.wallow);
    m.body.rotation.z = p.windup ? 0.25 * Math.min(1, p.windup.t * 3) : 0; // nose up, coiling for the leap
    const jumpGlow = p.mode === 'jump' || p.mode === 'flight' ? 1.3 : 1;
    // seams flash on every beat (the in-world metronome) and harder after a good move
    m.glow.color.copy(ACCENT.player).multiplyScalar(jumpGlow * (0.55 + 0.75 * Math.exp(-frac * 7) + 0.9 * this.seamFlash));
    if (this.sputter > 0 && !dead) {
      this.sputter -= dt;
      if (Math.random() < 0.6) this.fx.burst(p.x, p.y, tmpC.setRGB(2.2, 0.8, 0.2), 3, 2.0, 0.14, 0.35, 0.5);
    }

    // trail particles from the tail
    if (!dead && sim.player.mode !== 'dead') {
      const n = p.mode === 'flight' ? 3 : p.mode === 'jump' ? 2 : 1;
      const sc = m.root.scale.y;
      for (let i = 0; i < n; i++) {
        // vapour wake from the tail tip, low over the clouds, trailing behind
        const back = 0.95 * sc;
        const tx = p.x - Math.cos(e.yaw) * back + (Math.random() - 0.5) * 0.12;
        const ty = p.y - Math.sin(e.yaw) * back + (Math.random() - 0.5) * 0.12;
        const big = this.altScale || 1;
        this.fx.emit(tx, ty, 0.2, 0, 0, 0.02, tmpC.setRGB(0.1, 0.22, 0.26).multiplyScalar(p.mode === 'jump' ? 2.2 : 1), 0.16 * big, p.mode === 'flight' || p.mode === 'jump' ? 1.4 : 0.9, 0.5);
      }
    }
    // rival wakes
    for (const [, ent] of this.models) {
      const md = ent.model;
      if (md.kind !== 'shark') continue;
      const pred = md.role === 'pred';
      if (Math.random() > (pred ? 0.9 : 0.6)) continue;
      const r = md.root;
      const yaw = r.rotation.y;
      const s = r.scale.x, len = md.len || 1;
      const back = (0.54 * len + 0.3 - 0.1 * (len - 1)) * s; // the tail tip, wherever the length puts it
      // wakes take the accent colour: an ember trail behind a predator, a green one behind a juvenile
      this.fx.emit(r.position.x - Math.cos(yaw) * back + (Math.random() - 0.5) * 0.15, -r.position.z - Math.sin(yaw) * back + (Math.random() - 0.5) * 0.15, 0.3, 0, 0, 0.04,
        tmpC.copy(md.glow.color).multiplyScalar(pred ? 0.45 : 0.3), (pred ? 0.3 : 0.2) * s, pred ? 0.8 : 0.6, 0.5);
    }

  }

  updateCamera(sim, dt, playing) {
    // smooth hand-over when the camera mode changes
    if (this.lastMode !== this.camMode) {
      if (this.lastMode) { this.blendFrom = { pos: this.camera.position.clone(), quat: this.camera.quaternion.clone(), fov: this.camera.fov }; this.blendT = 0; }
      this.lastMode = this.camMode;
      this.cam.init = false;
      if (this.camMode === 'forward') this.fwd = null;
    }
    if (playing && this.camMode === 'forward') this.updateForwardCamera(sim, dt);
    else { this.updateTopCamera(sim, dt, playing); this.camera.fov += (42 - this.camera.fov) * Math.min(1, dt * 3); }
    if (this.blendFrom && this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / 0.7);
      const k = 1 - Math.pow(1 - this.blendT, 3);
      this.camera.position.lerpVectors(this.blendFrom.pos, this.camera.position, k);
      this.camera.quaternion.slerpQuaternions(this.blendFrom.quat, this.camera.quaternion, k);
    }
    this.camera.updateProjectionMatrix();
    this.cam.ex = this.camera.position.x; this.cam.ey = -this.camera.position.z;
  }

  /**
   * Chase camera behind and above the shark, looking along its travel toward
   * the horizon. In a storm it leans toward the eye so the lanes beside you stay
   * readable, and it rises with storm size. Jump view climbs to a high, map-like
   * vantage (still heading-up) so every candidate storm ahead is in view.
   */
  updateForwardCamera(sim, dt) {
    const p = sim.player;
    const storm = sim.activeStorm;
    const e = this.pEntry || { yaw: 0 };
    const flight = p.mode === 'flight';
    const jv = sim.inJumpView;
    let heading = flight ? Math.atan2(p.hy, p.hx) : e.yaw;
    // [back, height, ahead, lean toward the eye 0..1, fov]
    const R = (storm.outerR + (storm.outerB || storm.outerR)) / 2; // mean size of an elliptical storm
    let want;
    if (jv) want = [8, 128, 46, 0, 54];
    else if (flight) want = [18, 10, 30, 0, 58];
    else want = [4.5 + 0.4 * R, 5 + 0.7 * R, 9 + 0.5 * R, 0.42, 56]; // a little closer in small storms
    let f = this.fwd;
    if (!f) f = this.fwd = { yaw: heading, back: want[0], hgt: want[1], ahead: want[2], lean: want[3], x: p.x, y: p.y };
    // the camera eases up into jump view and back down on cancel / landing
    const up = want[1] > f.hgt;
    const kz = 1 - Math.exp(-dt * (jv ? (up ? 1.6 : 2.2) : flight ? 2.6 : up ? 2 : 1.3));
    f.back += (want[0] - f.back) * kz; f.hgt += (want[1] - f.hgt) * kz;
    f.ahead += (want[2] - f.ahead) * kz; f.lean += (want[3] - f.lean) * kz;
    const kYaw = 1 - Math.exp(-dt * (flight ? 3 : jv ? 4 : 2.4));
    f.yaw += angDiff(f.yaw, heading) * kYaw;
    const kp = 1 - Math.exp(-dt * 10);
    f.x += (p.x - f.x) * kp; f.y += (p.y - f.y) * kp;
    const [sx, sy] = this.fx.shakeOffset(this.time);
    const hx = Math.cos(f.yaw), hy = Math.sin(f.yaw);
    // look-at: ahead along the heading, pulled toward the storm's eye
    // never look so far ahead that the shark drops off the bottom of the screen
    const thS = Math.atan2(f.hgt, f.back);
    const ahead = Math.min(f.ahead, f.hgt / Math.tan(Math.max(0.12, thS - 0.36)) - f.back);
    let lx = f.x + hx * ahead, ly = f.y + hy * ahead;
    const [ecx, ecy] = eyeNear(storm, p.x, p.y);
    lx += (ecx - lx) * f.lean; ly += (ecy - ly) * f.lean;
    const breath = this.breath || 0; // in-world beat: the camera breathes with the kick
    this.camera.position.set(f.x - hx * f.back + sx, f.hgt * (1 - 0.012 * breath), -(f.y - hy * f.back + sy));
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(lx, 0, -ly);
    this.camera.fov += (want[4] - this.camera.fov) * Math.min(1, dt * 3);
    this.camera.far = 3000;
    this.cam.fx = (f.x + lx) / 2; this.cam.fy = (f.y + ly) / 2; this.cam.dist = Math.max(30, f.hgt);
  }

  /**
   * Forward view: +1 = outward, -1 = inward for a screen side (+1 right, -1 left).
   * Decided by where the storm's eye is on screen relative to the shark, so the
   * side with the eye always means "inward".
   */
  sideToDir(side, sim) {
    const storm = sim.activeStorm, p = sim.player;
    // the inward side: one lane in along the lane normal (works for ovals and figure-8 lobes)
    const [nx, ny] = laneNormal(laneFam(storm, p), p.angle);
    const [ex] = this.project(p.x - nx * 2, p.y - ny * 2, 0);
    const [px] = this.project(p.x, p.y, 0.4);
    const eyeSide = ex < px ? -1 : 1;
    return side === eyeSide ? -1 : 1;
  }

  updateTopCamera(sim, dt, playing) {
    const p = sim.player;
    const storm = sim.activeStorm;
    const c = this.cam;
    const aspect = this.camera.aspect;
    const tanH = Math.tan((this.camera.fov * Math.PI) / 360);
    let fx, fy, dist, up;
    const fixed = this.camMode === 'fixed';
    if (!playing) {
      fx = storm.cx; fy = storm.cy;
      dist = (storm.outerR + 6) / tanH;
      up = Math.PI / 2 + this.time * 0.04;
    } else if (p.mode === 'flight' && p.flight) {
      const t = sim.world.byId(p.flight.targetId);
      const dT = Math.hypot(t.cx - p.x, t.cy - p.y);
      fx = p.x + p.hx * 6; fy = p.y + p.hy * 6;
      dist = Math.max((t.outerR + 4) / tanH / Math.min(1, aspect), Math.min(60, dT * 0.9 + 18));
      up = Math.atan2(p.y - t.cy, p.x - t.cx);
      if (fixed) up = Math.PI / 2;
    } else if (sim.inJumpView) {
      const tg = sim.jumpTarget();
      const ahead = tg.direct ? Math.min(24, tg.dist * 0.5) : 14;
      fx = p.x + tg.hx * ahead; fy = p.y + tg.hy * ahead;
      dist = 80 / Math.min(1, aspect * 1.2);
      up = fixed ? Math.PI / 2 : normalYaw(laneFam(storm, p), p.angle);
    } else {
      const lead = fixed ? 0.15 : Math.max(0.15, 0.38 - 0.03 * (storm.n - 3));
      fx = storm.cx + (p.x - storm.cx) * lead;
      fy = storm.cy + (p.y - storm.cy) * lead;
      up = fixed ? Math.PI / 2 : normalYaw(laneFam(storm, p), p.angle);
      // frame the whole storm (outer stream + a margin for creatures)
      dist = this.fitDist(storm, ringRadius(storm, storm.n - 1) + 1.0, fx, fy, up, 0.58);
    }
    if (!c.init) { c.fx = fx; c.fy = fy; c.dist = dist; c.yaw = up; c.init = true; }
    const flight = p.mode === 'flight';
    const kPos = 1 - Math.exp(-dt * (flight ? 4 : 3));
    const kYaw = 1 - Math.exp(-dt * (flight ? 1.2 : 3.2));
    const kDist = 1 - Math.exp(-dt * 1.8);
    c.fx += (fx - c.fx) * kPos;
    c.fy += (fy - c.fy) * kPos;
    c.dist += (dist - c.dist) * kDist;
    c.yaw += angDiff(c.yaw, up) * kYaw;
    const tilt = 0.58 - 0.12 * this.jumpFx; // radians from vertical
    const [sx, sy] = this.fx.shakeOffset(this.time);
    const ux = Math.cos(c.yaw), uy = Math.sin(c.yaw);
    const tx = c.fx + sx, ty = c.fy + sy;
    const back = c.dist * Math.sin(tilt), hgt = c.dist * Math.cos(tilt);
    this.camera.position.set(tx - ux * back, hgt, -(ty - uy * back));
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(tx, 0, -ty);
    this.camera.far = c.dist * 6 + 200;
  }

  /** smallest camera distance that keeps a storm's lane curve (lane radius R) inside the safe screen area */
  fitDist(storm, R, fx, fy, yaw, tilt) {
    const cam = this.fitCam || (this.fitCam = new THREE.PerspectiveCamera());
    cam.fov = this.camera.fov; cam.aspect = this.camera.aspect; cam.near = 0.5; cam.far = 3000;
    cam.updateProjectionMatrix();
    const ux = Math.cos(yaw), uy = Math.sin(yaw);
    const v = this._fitV || (this._fitV = new THREE.Vector3());
    const N = 32;
    let lo = 4, hi = 400;
    for (let it = 0; it < 16; it++) {
      const d = (lo + hi) / 2;
      const back = d * Math.sin(tilt), hgt = d * Math.cos(tilt);
      cam.position.set(fx - ux * back, hgt, -(fy - uy * back));
      cam.up.set(0, 1, 0);
      cam.lookAt(fx, 0, -fy);
      cam.updateMatrixWorld();
      let ok = true;
      for (let i = 0; i < N && ok; i++) {
        const [x, y] = lanePos(famOf(storm, storm.n - 1), Math.max(4.6, R), (i / N) * Math.PI * 2);
        v.set(x, 0.3, -y).project(cam);
        // leave room for the HUD at the top and buttons at the bottom
        if (Math.abs(v.x) > 0.94 || v.y > 0.78 || v.y < -0.9) ok = false;
      }
      if (ok) hi = d; else lo = d;
    }
    return hi;
  }

  /** screen position (px) of a sim point */
  project(x, y, h = 0.5) {
    const v = new THREE.Vector3(x, h, -y).project(this.camera);
    return [(v.x * 0.5 + 0.5) * window.innerWidth, (-v.y * 0.5 + 0.5) * window.innerHeight];
  }
}

/** world yaw of a lane family's outward normal at parameter t (the top camera's "up": outward is up the screen) */
function normalYaw(fam, t) {
  const [nx, ny] = laneNormal(fam, t);
  return Math.atan2(ny, nx);
}
/** the lane family a mover is on (or heading for) */
function laneFam(storm, m) {
  const g = m.glide;
  return famOf(storm, g ? g.toRing : m.ring, g ? (g.toLobe ?? m.lobe) : m.lobe);
}
/** the eye nearest a point: a figure-8 has one per lobe */
function eyeNear(storm, x, y) {
  if (!storm.fig8) return [storm.cx, storm.cy];
  const [a, b] = storm.fig8.lobes;
  return Math.hypot(a.cx - x, a.cy - y) < Math.hypot(b.cx - x, b.cy - y) ? [a.cx, a.cy] : [b.cx, b.cy];
}
