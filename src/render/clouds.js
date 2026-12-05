// Gas-giant cloud deck: domain-warped fbm, zonal bands and per-storm vortices.
// Rendered on a large ground plane (into a reduced-resolution target).
import * as THREE from 'three';

export const MAX_STORMS = 8;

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
uniform float uTime;        // flow time (beat-driven)
uniform float uPulse;       // beat pulse 0..1
uniform vec2 uFocus;        // camera focus (sim coords)
uniform float uFade;        // haze distance
uniform int uCount;
uniform vec4 uStormA[${MAX_STORMS}];   // cx, cy, outerR, spin
uniform vec4 uStormB[${MAX_STORMS}];   // hue, emphasis, 0, 0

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

// zonal jet speed as a function of latitude (sim y)
float zonal(float y) { return sin(y * 0.045) * 0.9 + sin(y * 0.113 + 1.3) * 0.5; }

// advect the domain backwards through the flow for time t
vec2 flow(vec2 p, float t) {
  vec2 q = p;
  for (int i = 0; i < ${MAX_STORMS}; i++) {
    if (i >= uCount) break;
    vec4 s = uStormA[i];
    vec2 d = q - s.xy;
    float r = length(d);
    float R = s.z * 1.55 + 3.0;
    float inf = exp(-pow(r / R, 2.0) * 1.6);
    float w = s.w * 0.2 * inf / (0.35 + r / R);
    q = s.xy + rot(-w * t) * d;
  }
  q.x -= zonal(p.y) * t * 0.55;
  return q;
}

vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }

vec3 deck(vec2 q, vec2 p, float seed) {
  vec2 s = q * 0.08 + seed;
  vec2 w1 = vec2(fbm4(s), fbm4(s + vec2(5.2, 1.3)));
  vec2 w2 = vec2(fbm4(s + 3.0 * w1 + vec2(1.7, 9.2)), fbm4(s + 3.0 * w1 + vec2(8.3, 2.8)));
  float f = fbm5(s * 1.6 + 2.6 * w2);
  // banded structure
  float lat = p.y * 0.07 + f * 1.4 + w1.y * 1.2;
  float band = 0.5 + 0.5 * sin(lat);
  float band2 = 0.5 + 0.5 * sin(lat * 2.3 + 1.1);
  // palette: cream / ochre / rust / umber / teal haze
  vec3 cream = vec3(0.93, 0.86, 0.74);
  vec3 ochre = vec3(0.83, 0.58, 0.34);
  vec3 rust  = vec3(0.62, 0.30, 0.18);
  vec3 umber = vec3(0.24, 0.15, 0.12);
  vec3 teal  = vec3(0.30, 0.47, 0.52);
  vec3 c = mix(umber, rust, smoothstep(0.0, 0.45, band));
  c = mix(c, ochre, smoothstep(0.35, 0.85, band2 * 0.7 + f * 0.9));
  c = mix(c, cream, smoothstep(0.05, 0.5, f + 0.3 * band));
  c = mix(c, teal, smoothstep(0.55, 0.95, length(w2)) * 0.45);
  // fine filaments
  float fil = fbm4(s * 5.0 + w2 * 4.0);
  c *= 0.86 + 0.28 * fil;
  c = mix(c, c * vec3(0.7, 0.75, 0.9), smoothstep(-0.2, -0.45, f)); // deep shadows bluish
  return c;
}

void main() {
  vec2 p = vW;
  float T = uTime;
  float P = 9.0;               // crossfade period (flow-time units)
  float ph1 = fract(T / P);
  float ph2 = fract(T / P + 0.5);
  float c1 = floor(T / P), c2 = floor(T / P + 0.5);
  vec2 o1 = vec2(fract(c1 * 0.3719) * 37.0, fract(c1 * 0.1531) * 23.0);
  vec2 o2 = vec2(fract(c2 * 0.2917 + 0.5) * 41.0, fract(c2 * 0.4113 + 0.2) * 19.0);
  vec3 a = deck(flow(p, ph1 * P) + o1, p, 0.0);
  vec3 b = deck(flow(p, ph2 * P) + o2, p, 0.0);
  float wa = 1.0 - abs(2.0 * ph1 - 1.0);
  vec3 col = mix(b, a, wa);

  // large-scale belt colour variety (blue-grey belts between the warm zones)
  float belt = smoothstep(0.25, 0.85, 0.5 + 0.5 * sin(p.y * 0.012 + fbm4(p * 0.004) * 3.0));
  col = mix(col, col * vec3(0.78, 0.92, 1.08) + vec3(0.0, 0.015, 0.04), belt * 0.4);

  // storm vortices: crisp rigid-rotating spiral detail, eye, per-storm palette
  for (int i = 0; i < ${MAX_STORMS}; i++) {
    if (i >= uCount) break;
    vec4 s = uStormA[i];
    vec4 sb = uStormB[i];
    vec2 d = p - s.xy;
    float r = length(d);
    float R = s.z + 1.5;
    float k = r / R;
    float body = smoothstep(1.3, 0.15, k);
    if (body < 0.002) continue;
    float ang = atan(d.y, d.x);
    vec3 tint;
    if (sb.x < 0.3) tint = vec3(0.66, 0.2, 0.12);          // deep red oval
    else if (sb.x < 0.55) tint = vec3(0.97, 0.93, 0.85);   // white oval
    else if (sb.x < 0.8) tint = vec3(0.5, 0.74, 0.88);     // teal / blue-white
    else tint = vec3(0.88, 0.55, 0.28);                    // orange
    col = mix(col, col * 0.35 + tint * 0.75, body * 0.66);
    // two rigidly rotating layers (fast core, slower skirt) with a static
    // log-spiral twist: detail stays sharp instead of winding into smears
    float twist = s.w * 2.4 * log(r + 0.5);
    vec2 qi = rot(twist + s.w * T * 1.1) * d;
    vec2 qo = rot(twist + s.w * T * 0.45) * d;
    float wi = smoothstep(0.75, 0.25, k);
    float fi = fbm4(qi * 1.7 + sb.x * 31.0);
    float fo = fbm4(qo * 1.25 + sb.x * 17.0 + 5.0);
    float fine = mix(fo, fi, wi);
    float ridge = pow(1.0 - abs(fine * 2.2), 6.0);
    float arms = sin(2.0 * ang + s.w * log(r + 0.6) * 4.2 - s.w * T * 0.9 + sb.x * 6.0 + fine * 2.5);
    float armMask = smoothstep(1.35, 0.3, k) * smoothstep(0.08, 0.3, k);
    col *= 1.0 + body * (0.8 * fine) + armMask * 0.16 * arms;
    col += mix(tint, vec3(1.0, 0.95, 0.88), 0.5) * ridge * 0.26 * armMask;
    // eye: dark core with bright rim
    float eye = smoothstep(0.17, 0.0, k);
    float rim = exp(-pow((k - 0.2) / 0.05, 2.0));
    col = mix(col, vec3(0.1, 0.06, 0.05), eye * 0.75);
    col += tint * rim * 0.2;
    // outer collar
    col *= 1.0 - 0.2 * exp(-pow((k - 1.12) / 0.1, 2.0));
    col *= 1.0 + sb.y * 0.06 * body;
  }

  // haze toward the horizon
  float dist = length(p - uFocus);
  vec3 haze = vec3(0.58, 0.44, 0.36);
  col = mix(col, haze, smoothstep(uFade * 0.6, uFade * 1.6, dist) * 0.65);
  col *= 0.92 + uPulse * 0.05;
  gl_FragColor = vec4(toLin(col) * 0.72, 1.0);
}
`;

export function createClouds() {
  const uniforms = {
    uTime: { value: 0 },
    uPulse: { value: 0 },
    uFocus: { value: new THREE.Vector2() },
    uFade: { value: 60 },
    uCount: { value: 0 },
    uStormA: { value: Array.from({ length: MAX_STORMS }, () => new THREE.Vector4()) },
    uStormB: { value: Array.from({ length: MAX_STORMS }, () => new THREE.Vector4()) },
  };
  const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, depthWrite: false });
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);

  function update({ time, pulse, focusX, focusY, size, storms }) {
    uniforms.uTime.value = time;
    uniforms.uPulse.value = pulse;
    uniforms.uFocus.value.set(focusX, focusY);
    uniforms.uFade.value = size * 0.45;
    mesh.position.set(focusX, -0.01, -focusY);
    mesh.scale.set(size * 3, 1, size * 3);
    const n = Math.min(MAX_STORMS, storms.length);
    uniforms.uCount.value = n;
    for (let i = 0; i < n; i++) {
      const s = storms[i];
      uniforms.uStormA.value[i].set(s.cx, s.cy, s.outerR, s.spin);
      uniforms.uStormB.value[i].set(s.hue, s.emph || 0, 0, 0);
    }
  }
  return { scene, mesh, uniforms, update };
}
