// Gas-giant cloud deck: domain-warped fbm, zonal bands and storms whose
// streams are drawn as cloud lanes. Each lane is its own annulus of streaky,
// tangentially stretched cloud that rotates rigidly at the stream's own
// (CPU-accumulated) phase, so lanes shear visibly against each other and the
// texture never winds up into smears. Rendered at reduced resolution into a
// target that becomes the scene background; a sky dome supplies the horizon.
import * as THREE from 'three';
import { CFG } from '../sim/config.js';

export const MAX_STORMS = 8;
export const MAXL = 11; // 10 lanes + launch orbit

const vert = /* glsl */ `
varying vec2 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = vec2(wp.x, -wp.z);           // sim coordinates (x, y)
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const frag = /* glsl */ `
precision highp float;
varying vec2 vW;
uniform float uTime;        // deck flow time
uniform float uPulse;       // beat pulse 0..1
uniform vec2 uEye;          // camera ground position (sim coords) for haze
uniform float uFadeNear, uFadeFar;
uniform vec3 uHaze;
uniform int uCount;
uniform vec4 uStormA[${MAX_STORMS}];   // cx, cy, outerR, spin
uniform vec4 uStormB[${MAX_STORMS}];   // hue, active(0/1), n, dirMask
uniform float uPhase[${MAX_STORMS * MAXL}];
uniform float uWarn[${MAXL}];          // active storm only
uniform float uHi;                     // active storm: player's lane (-1 none)
uniform float uOrbit;                  // active storm: launch-orbit emphasis 0..1
uniform int uTarget;                   // jump target storm index (-1 none)
uniform float uTargetAmt;
uniform float uFlick;                  // fast flicker clock
uniform float uR0, uSp, uGap;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dot(hash2(i), f), dot(hash2(i + vec2(1, 0)), f - vec2(1, 0)), u.x),
             mix(dot(hash2(i + vec2(0, 1)), f - vec2(0, 1)), dot(hash2(i + vec2(1, 1)), f - vec2(1, 1)), u.x), u.y);
}
// gradient noise periodic in x with integer period P
float pnoise(vec2 p, float P) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float x0 = mod(i.x, P), x1 = mod(i.x + 1.0, P);
  return mix(mix(dot(hash2(vec2(x0, i.y)), f), dot(hash2(vec2(x1, i.y)), f - vec2(1, 0)), u.x),
             mix(dot(hash2(vec2(x0, i.y + 1.0)), f - vec2(0, 1)), dot(hash2(vec2(x1, i.y + 1.0)), f - vec2(1, 1)), u.x), u.y);
}
float pfbm(vec2 p, float P) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * pnoise(p, P); p = p * 2.0 + vec2(0.0, 1.7); P *= 2.0; a *= 0.5; }
  return s;
}
const mat2 R2 = mat2(0.80, 0.60, -0.60, 0.80);
float fbm4(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = R2 * p * 2.03 + 1.7; a *= 0.5; }
  return s;
}
float fbm5(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = R2 * p * 2.01 + 3.1; a *= 0.52; }
  return s;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float zonal(float y) { return sin(y * 0.045) * 0.9 + sin(y * 0.113 + 1.3) * 0.5; }

// advect the deck backwards through the flow for time t (zonal jets + mild storm swirl)
vec2 flow(vec2 p, float t) {
  vec2 q = p;
  for (int i = 0; i < ${MAX_STORMS}; i++) {
    if (i >= uCount) break;
    vec4 s = uStormA[i];
    vec2 d = q - s.xy;
    float r = length(d);
    float R = s.z * 1.6 + 4.0;
    float inf = exp(-pow(r / R, 2.0) * 1.6);
    q = s.xy + rot(-s.w * 0.15 * inf / (0.35 + r / R) * t) * d;
  }
  q.x -= zonal(p.y) * t * 0.55;
  return q;
}

vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }

vec3 deck(vec2 q, vec2 p) {
  vec2 s = q * 0.07;
  vec2 w1 = vec2(fbm4(s), fbm4(s + vec2(5.2, 1.3)));
  vec2 w2 = vec2(fbm4(s + 3.0 * w1 + vec2(1.7, 9.2)), fbm4(s + 3.0 * w1 + vec2(8.3, 2.8)));
  float f = fbm5(s * 1.6 + 2.6 * w2);
  float lat = p.y * 0.06 + f * 1.4 + w1.y * 1.2;
  float band = 0.5 + 0.5 * sin(lat);
  float band2 = 0.5 + 0.5 * sin(lat * 2.3 + 1.1);
  vec3 cream = vec3(0.93, 0.86, 0.74);
  vec3 ochre = vec3(0.83, 0.58, 0.34);
  vec3 rust  = vec3(0.62, 0.30, 0.18);
  vec3 umber = vec3(0.24, 0.15, 0.12);
  vec3 teal  = vec3(0.30, 0.47, 0.52);
  vec3 c = mix(umber, rust, smoothstep(0.0, 0.45, band));
  c = mix(c, ochre, smoothstep(0.35, 0.85, band2 * 0.7 + f * 0.9));
  c = mix(c, cream, smoothstep(0.05, 0.5, f + 0.3 * band));
  c = mix(c, teal, smoothstep(0.55, 0.95, length(w2)) * 0.45);
  float fil = fbm4(s * 5.0 + w2 * 4.0);
  c *= 0.86 + 0.28 * fil;
  c = mix(c, c * vec3(0.7, 0.75, 0.9), smoothstep(-0.2, -0.45, f));
  return c;
}

vec3 stormTint(float h) {
  if (h < 0.3) return vec3(0.70, 0.24, 0.14);       // deep red
  if (h < 0.55) return vec3(0.95, 0.90, 0.80);      // white oval
  if (h < 0.8) return vec3(0.50, 0.72, 0.86);       // teal / blue-white
  return vec3(0.90, 0.57, 0.28);                    // orange
}

float bit(float mask, float k) { return mod(floor(mask / pow(2.0, k)), 2.0); }

void main() {
  vec2 p = vW;
  float T = uTime;
  float P = 9.0;
  float ph1 = fract(T / P);
  float ph2 = fract(T / P + 0.5);
  float c1 = floor(T / P), c2 = floor(T / P + 0.5);
  vec2 o1 = vec2(fract(c1 * 0.3719) * 37.0, fract(c1 * 0.1531) * 23.0);
  vec2 o2 = vec2(fract(c2 * 0.2917 + 0.5) * 41.0, fract(c2 * 0.4113 + 0.2) * 19.0);
  vec3 a = deck(flow(p, ph1 * P) + o1, p);
  vec3 b = deck(flow(p, ph2 * P) + o2, p);
  vec3 col = mix(b, a, 1.0 - abs(2.0 * ph1 - 1.0));

  float belt = smoothstep(0.25, 0.85, 0.5 + 0.5 * sin(p.y * 0.012 + fbm4(p * 0.004) * 3.0));
  col = mix(col, col * vec3(0.78, 0.92, 1.08) + vec3(0.0, 0.015, 0.04), belt * 0.4);

  for (int i = 0; i < ${MAX_STORMS}; i++) {
    if (i >= uCount) break;
    vec4 s = uStormA[i];
    vec4 sb = uStormB[i];
    vec2 d = p - s.xy;
    float r = length(d);
    float rO = s.z + uGap;               // launch orbit radius
    float Rv = rO + 3.0;                 // vortex influence
    if (r > Rv * 1.5) continue;
    float n = sb.z;
    float isAct = sb.y;
    float ang = atan(d.y, d.x);
    vec3 tint = stormTint(sb.x);
    // vortex skirt outside the lanes: spiral arms + collar
    float k = r / Rv;
    float skirt = smoothstep(1.45, 0.75, k);
    float arms = sin(2.0 * ang + s.w * log(r + 0.6) * 4.0 - s.w * T * 0.5 + sb.x * 6.0);
    col = mix(col, col * 0.5 + tint * 0.55, skirt * 0.45);
    col *= 1.0 + skirt * 0.12 * arms;

    // ---- lanes
    float bn = noise(d * 0.9 + sb.x * 13.0) * 0.16;   // turbulent lane boundaries
    float fl = (r - uR0) / uSp + bn;
    float lk = clamp(floor(fl + 0.5), 0.0, n - 1.0);
    float inLanes = smoothstep(-0.75, -0.45, fl) * (1.0 - smoothstep(n - 0.55, n - 0.25, fl));
    if (inLanes > 0.001) {
      int li = int(lk);
      float ph = 0.0;
      int base = i * ${MAXL};
      for (int q = 0; q < ${MAXL}; q++) { if (q == li) ph = uPhase[base + q]; }
      float rk = uR0 + lk * uSp;
      float Pk = max(3.0, floor(6.2831853 * rk / 2.6));
      float u = fract((ang - ph) / 6.2831853) * Pk;
      float v = (r - rk) / 0.3 + lk * 7.31 + sb.x * 3.0;
      float st = pfbm(vec2(u, v), Pk);                                  // broad tangential streaks
      float rid = 1.0 - abs(pnoise(vec2(u * 3.0, v * 1.6 + 3.0), Pk * 3.0) * 2.0);
      rid = pow(max(rid, 0.0), 5.0);                                     // thin bright filaments
      float dk = pnoise(vec2(u * 1.5 + 11.0, v * 0.8), Pk * 1.5);      // darker knots
      float streak = clamp(0.55 + st * 1.5 + rid * 0.55 - max(dk, 0.0) * 0.6, 0.0, 1.6);
      // lane palette: alternate lighter / deeper bands, graded outward
      float alt = mod(lk, 2.0);
      vec3 cream = vec3(0.98, 0.93, 0.84);
      vec3 deep = mix(tint, vec3(0.62, 0.36, 0.22), 0.4) * 0.6;
      vec3 lt = mix(mix(tint, cream, 0.5), deep, alt);
      lt *= 0.88 + 0.2 * (lk / max(1.0, n - 1.0));
      vec3 lane = lt * (0.35 + 0.8 * streak);
      lane = mix(lane, col * lt * 1.5, 0.25);                            // keep some deck texture
      // thin darker shear line between lanes
      float g = fract(fl + 0.5);
      float bd = min(g, 1.0 - g) * uSp;
      lane *= 1.0 - 0.5 * exp(-pow(bd / 0.09, 2.0));
      if (isAct > 0.5) {
        float warn = 0.0;
        for (int q = 0; q < ${MAXL}; q++) { if (q == li) warn = uWarn[q]; }
        float hi = 1.0 - step(0.5, abs(lk - uHi));
        float lum = dot(lane, vec3(0.3, 0.55, 0.15));
        lane = mix(lane, mix(vec3(lum), lane, 1.35) * 1.22, hi * 0.8);
        float fl2 = 0.5 + 0.5 * sin(uFlick);
        lane = mix(lane, vec3(1.0, 0.62, 0.2) * (0.6 + 0.6 * streak), warn * (0.25 + 0.4 * fl2));
        lane *= 1.0 + 0.07 * uPulse;
      }
      col = mix(col, lane, inLanes * 0.92);
    }
    // ---- launch orbit band (faint)
    float dO = r - rO;
    float ob = exp(-pow(dO / (uSp * 0.32), 2.0));
    if (ob > 0.01) {
      float ph = 0.0;
      int base = i * ${MAXL};
      for (int q = 0; q < ${MAXL}; q++) { if (float(q) == n) ph = uPhase[base + q]; }
      float Pk = max(4.0, floor(6.2831853 * rO / 1.9));
      float u = fract((ang - ph) / 6.2831853) * Pk;
      float st = pfbm(vec2(u, dO / 0.42 + 40.0), Pk);
      vec3 oc = mix(tint, vec3(0.9, 0.97, 1.0), 0.6) * (0.6 + 0.8 * st);
      float amt = (0.22 + 0.45 * uOrbit * isAct) * ob;
      col = mix(col, oc, amt);
    }
    // eye
    float eye = smoothstep(uR0 * 0.62, uR0 * 0.05, r);
    col = mix(col, vec3(0.08, 0.05, 0.04), eye * 0.8);
    col += tint * exp(-pow((r - uR0 * 0.55) / 0.25, 2.0)) * 0.15;
    // collar just outside the orbit
    col *= 1.0 - 0.22 * exp(-pow((r - rO - 0.9) / 0.4, 2.0));
    // jump target highlight
    if (i == uTarget) col += vec3(0.35, 0.9, 0.6) * exp(-pow((r - rO - 0.9) / 0.35, 2.0)) * uTargetAmt;
  }

  // atmospheric haze with distance from the camera
  float dist = length(p - uEye);
  col = mix(col, uHaze, smoothstep(uFadeNear, uFadeFar, dist));
  gl_FragColor = vec4(toLin(col) * 0.74, 1.0);
}
`;

const skyFrag = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uHaze;
void main() {
  float h = clamp(vDir.y, -0.2, 1.0);
  vec3 top = vec3(0.10, 0.07, 0.09);
  vec3 mid = vec3(0.42, 0.27, 0.22);
  vec3 c = mix(uHaze, mid, smoothstep(0.0, 0.08, h));
  c = mix(c, top, smoothstep(0.08, 0.6, h));
  gl_FragColor = vec4(pow(c, vec3(2.2)) * 0.74, 1.0);
}
`;

export function createClouds() {
  const uniforms = {
    uTime: { value: 0 },
    uPulse: { value: 0 },
    uEye: { value: new THREE.Vector2() },
    uFadeNear: { value: 60 },
    uFadeFar: { value: 200 },
    uHaze: { value: new THREE.Color(0.62, 0.45, 0.36) },
    uCount: { value: 0 },
    uStormA: { value: Array.from({ length: MAX_STORMS }, () => new THREE.Vector4()) },
    uStormB: { value: Array.from({ length: MAX_STORMS }, () => new THREE.Vector4()) },
    uPhase: { value: new Array(MAX_STORMS * MAXL).fill(0) },
    uWarn: { value: new Array(MAXL).fill(0) },
    uHi: { value: -1 },
    uOrbit: { value: 0 },
    uTarget: { value: -1 },
    uTargetAmt: { value: 0 },
    uFlick: { value: 0 },
    uR0: { value: CFG.ringR0 },
    uSp: { value: CFG.ringSpacing },
    uGap: { value: CFG.orbitGap },
  };
  const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, depthWrite: false });
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  // sky dome (only visible when the camera looks toward the horizon)
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { uHaze: uniforms.uHaze },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: skyFrag,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);
  scene.add(mesh);

  /**
   * storms: [{cx, cy, outerR, spin, hue, active, n, dirMask, phases[]}]
   */
  function update({ time, pulse, eyeX, eyeY, camPos, size, fadeNear, fadeFar, storms, warn, hi, orbit, target, targetAmt, flick }) {
    uniforms.uTime.value = time;
    uniforms.uPulse.value = pulse;
    uniforms.uEye.value.set(eyeX, eyeY);
    uniforms.uFadeNear.value = fadeNear;
    uniforms.uFadeFar.value = fadeFar;
    mesh.position.set(eyeX, -0.01, -eyeY);
    mesh.scale.set(size, 1, size);
    sky.position.copy(camPos);
    sky.scale.setScalar(10);
    const n = Math.min(MAX_STORMS, storms.length);
    uniforms.uCount.value = n;
    let tgt = -1;
    for (let i = 0; i < n; i++) {
      const s = storms[i];
      uniforms.uStormA.value[i].set(s.cx, s.cy, s.outerR, s.spin);
      uniforms.uStormB.value[i].set(s.hue, s.active ? 1 : 0, s.n, s.dirMask);
      for (let q = 0; q < MAXL; q++) uniforms.uPhase.value[i * MAXL + q] = s.phases[q] || 0;
      if (s.id === target) tgt = i;
    }
    for (let q = 0; q < MAXL; q++) uniforms.uWarn.value[q] = warn[q] || 0;
    uniforms.uHi.value = hi;
    uniforms.uOrbit.value = orbit;
    uniforms.uTarget.value = tgt;
    uniforms.uTargetAmt.value = targetAmt;
    uniforms.uFlick.value = flick;
  }
  return { scene, mesh, uniforms, update };
}
