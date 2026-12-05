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

float chevron(float arc, float dr, float dir, float period, float aa) {
  float v = (arc - dir * abs(dr) * 1.6) / period;
  float f = fract(v) * period;           // distance along the arc inside one period
  float e = aa * 1.2 + 0.01;
  return smoothstep(0.0, e, f) * (1.0 - smoothstep(0.16, 0.16 + e, f));
}

void main() {
  float r = length(vL);
  float a = atan(vL.y, vL.x);
  float aa = fwidth(r);
  vec4 acc = vec4(0.0);                  // premultiplied colour
  float fi = floor((r - uR0) / uSp + 0.5);
  if (fi >= 0.0 && fi < float(uN)) {
    int i = int(fi);
    float ri = uR0 + fi * uSp;
    float dr = r - ri;
    float dir = 0.0, ph = 0.0, warn = 0.0;
    for (int k = 0; k < ${MAXR}; k++) { if (k == i) { dir = uDir[k]; ph = uPhase[k]; warn = uWarn[k]; } }
    float hi = 1.0 - step(0.5, abs(fi - uHi));
    float w = 0.014 + 0.012 * hi;
    float line = 1.0 - smoothstep(w, w + aa * 1.5, abs(dr));
    float glow = exp(-pow(dr / 0.13, 2.0));
    float arc = a * ri - ph;
    float period = 6.2831853 * ri / max(3.0, floor(6.2831853 * ri / 1.7));
    float chev = chevron(arc, dr, dir, period, aa) * (1.0 - smoothstep(0.13, 0.13 + aa * 1.5, abs(dr)));
    float wflash = warn * (0.5 + 0.5 * sin(uTime * 25.0)) * step(0.01, warn);
    vec3 tint = mix(vec3(1.0, 0.92, 0.80), vec3(0.45, 0.92, 1.05), hi);
    tint = mix(tint, vec3(1.0, 0.6, 0.18), min(1.0, warn * 1.3));
    float aL = line * (0.2 + 0.34 * hi + 0.14 * uBeat + 0.45 * wflash);
    float aC = chev * (0.2 + 0.32 * hi + 0.10 * uBeat + 0.45 * wflash);
    float aG = glow * (0.03 + 0.07 * hi + 0.04 * uBeat);
    float al = clamp(max(aL, aC) + aG, 0.0, 1.0);
    acc += vec4(tint * al, al);
  }
  // launch orbit (dashed)
  float dO = r - uOrbitR;
  float orbitLine = (1.0 - smoothstep(0.03, 0.03 + aa * 1.5, abs(dO))) * step(0.5, fract(a * uOrbitR / 0.8 - uTime * 2.0));
  float ao = orbitLine * uOrbit * 0.8;
  acc += vec4(vec3(0.45, 0.92, 1.05) * ao, ao) * (1.0 - acc.a);
  // target highlight halo
  float outer = uR0 + float(uN - 1) * uSp;
  float halo = exp(-pow((r - outer - 0.9) / 0.3, 2.0)) * uTarget * (0.55 + 0.3 * sin(uTime * 8.0));
  acc += vec4(vec3(0.5, 1.2, 0.85) * halo, halo * 0.8) * (1.0 - acc.a);
  gl_FragColor = acc * uAlpha;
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
      transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.NormalBlending,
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
