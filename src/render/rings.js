// Luminous stream lines: one disc per storm, a shader draws every ring with
// chevrons drifting in the current's direction.
import * as THREE from 'three';
import { CFG } from '../sim/config.js';

const MAXR = 11; // 10 streams + launch orbit

const vert = /* glsl */ `
varying vec2 vL;
void main() {
  vL = vec2(position.x, -position.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const frag = /* glsl */ `
precision highp float;
varying vec2 vL;
uniform int uN;
uniform float uR0, uSp;
uniform float uDir[${MAXR}];
uniform float uPhase[${MAXR}];
uniform float uWarn[${MAXR}];
uniform float uHi;          // highlighted ring index (-1 none)
uniform float uBeat;        // 1 on the beat, decays
uniform float uAlpha;       // overall visibility
uniform float uOrbit;       // 0..1 show launch orbit
uniform float uOrbitR;
uniform float uTarget;      // 0..1 this storm is the jump target
uniform float uTime;

float chevron(float arc, float dr, float dir, float period) {
  float v = (arc - dir * abs(dr) * 1.4) / period;
  float f = fract(v);
  return smoothstep(0.0, 0.06, f) * smoothstep(0.32, 0.12, f);
}

void main() {
  float r = length(vL);
  float a = atan(vL.y, vL.x);
  vec3 col = vec3(0.0);
  float alpha = 0.0;
  float fi = floor((r - uR0) / uSp + 0.5);
  if (fi >= 0.0 && fi < float(uN)) {
    int i = int(fi);
    float ri = uR0 + fi * uSp;
    float dr = r - ri;
    float dir = 0.0, ph = 0.0, warn = 0.0;
    for (int k = 0; k < ${MAXR}; k++) { if (k == i) { dir = uDir[k]; ph = uPhase[k]; warn = uWarn[k]; } }
    float hi = 1.0 - step(0.5, abs(fi - uHi));
    float line = exp(-pow(dr / 0.035, 2.0));
    float glow = exp(-pow(dr / 0.22, 2.0));
    float arc = a * ri - ph;
    float period = 6.2831853 * ri / max(3.0, floor(6.2831853 * ri / 1.7));
    float chev = chevron(arc, dr, dir, period) * smoothstep(0.24, 0.05, abs(dr));
    vec3 base = mix(vec3(0.75, 0.9, 1.0), vec3(1.0, 0.62, 0.22), warn);
    float wflash = warn * (0.5 + 0.5 * sin(uTime * 25.0)) * step(0.01, warn);
    float k = 0.10 + 0.25 * hi + 0.18 * uBeat + 0.5 * wflash;
    col = base * (line * k + chev * (0.10 + 0.22 * hi + 0.16 * uBeat + 0.3 * wflash) + glow * (0.015 + 0.04 * hi));
    if (hi > 0.5) col += vec3(0.1, 0.55, 0.7) * (glow * 0.12 + line * 0.25);
    alpha = 1.0;
  }
  // launch orbit
  float dO = r - uOrbitR;
  float orbitLine = exp(-pow(dO / 0.05, 2.0)) * (0.5 + 0.5 * step(0.5, fract(a * uOrbitR / 0.8 - uTime * 2.0)));
  col += vec3(0.4, 0.85, 1.0) * orbitLine * uOrbit * 0.6;
  // target highlight halo
  float outer = uR0 + float(uN - 1) * uSp;
  float halo = exp(-pow((r - outer - 0.9) / 0.35, 2.0));
  col += vec3(0.45, 1.0, 0.75) * halo * uTarget * (0.6 + 0.3 * sin(uTime * 8.0));
  gl_FragColor = vec4(col * uAlpha, 1.0);
}
`;

export class StormRings {
  constructor(storm) {
    this.storm = storm;
    const R = storm.outerR + CFG.orbitGap + 1.6;
    const geo = new THREE.CircleGeometry(R, 96);
    geo.rotateX(-Math.PI / 2);
    this.uniforms = {
      uN: { value: storm.n },
      uR0: { value: CFG.ringR0 },
      uSp: { value: CFG.ringSpacing },
      uDir: { value: new Array(MAXR).fill(1) },
      uPhase: { value: new Array(MAXR).fill(0) },
      uWarn: { value: new Array(MAXR).fill(0) },
      uHi: { value: -1 },
      uBeat: { value: 0 },
      uAlpha: { value: 1 },
      uOrbit: { value: 0 },
      uOrbitR: { value: storm.outerR + CFG.orbitGap },
      uTarget: { value: 0 },
      uTime: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, uniforms: this.uniforms,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.set(storm.cx, 0.02, -storm.cy);
    this.mesh.renderOrder = 1;
    this.phase = new Array(MAXR).fill(0);
  }

  update(sim, dtBeats, opts) {
    const st = this.storm.state;
    if (!st) return;
    const u = this.uniforms;
    for (let i = 0; i < this.storm.n; i++) {
      const s = st.streams[i];
      const dir = sim.beat >= s.nextRev ? -s.dir : s.dir;
      this.phase[i] += dir * 0.7 * dtBeats;
      u.uDir.value[i] = dir;
      u.uPhase.value[i] = this.phase[i];
      const toRev = s.nextRev - sim.beat;
      u.uWarn.value[i] = toRev > 0 && toRev <= 4 ? 1 - toRev / 5 : 0;
    }
    u.uHi.value = opts.hi;
    u.uBeat.value = opts.beat;
    u.uAlpha.value += (opts.alpha - u.uAlpha.value) * Math.min(1, opts.dt * 4);
    u.uOrbit.value += (opts.orbit - u.uOrbit.value) * Math.min(1, opts.dt * 6);
    u.uTarget.value += (opts.target - u.uTarget.value) * Math.min(1, opts.dt * 8);
    u.uTime.value = opts.time;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
