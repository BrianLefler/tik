// Gas-giant cloud deck: domain-warped fbm, zonal bands and storms whose
// streams are drawn as cloud lanes. Each lane is its own annulus of streaky,
// tangentially stretched cloud that rotates rigidly at the stream's own
// (CPU-accumulated) phase, so lanes shear visibly against each other and the
// texture never winds up into smears. Rendered at reduced resolution into a
// target that becomes the scene background; a sky dome supplies the horizon.
import * as THREE from 'three';
import { CFG } from '../sim/config.js';
import { lanePerimeter } from '../sim/geom.js';

export const MAXL = 12;  // lanes + launch orbit (phases) / lane boundaries, packed 4 per texel
export const GRID = 28;  // storm-data window: GRID x GRID world cells around the camera
const TPC = 9;           // texels per cell: A, B, 3x lane phases, 3x boundary phases, E (ellipse)
const FLOW_STORMS = 6;   // nearest storms that swirl the deck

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
uniform float uBeatFrac;    // position inside the beat 0..1
uniform vec3 uCam;          // camera position in sim coords (x, y, height) for haze
uniform float uFadeNear, uFadeFar;
uniform vec3 uHaze;
uniform int uCount;                    // flow storms
uniform vec4 uFlow[${FLOW_STORMS}];    // cx, cy, outer semi-major axis, spin of the nearest storms (deck swirl)
uniform vec4 uFlowE[${FLOW_STORMS}];   // cos(rot), sin(rot), minor/major axis ratio
// Storm data for every cell in a GRID x GRID window (no capacity limit, no pop-in):
// per cell TPC texels: A = (cx, cy, outer semi-major or -1, spin), B = (palette, active, n, dirMask),
// then lane phases (index n = launch orbit) and boundary (billow) phases, 4 per texel,
// then E = (ring-0 semi-axes a, b, orientation, ring-0 mean radius).
// Storms are ellipses: every lane is the curve a constant distance outside ring 0, and
// a pixel's lane coordinates are (t = ellipse parameter, r = ringR0 + offset).
uniform highp sampler2D uStorms;
uniform vec2 uOrigin;                  // world cell index of texel column/row 0
uniform float uCell;
uniform float uHi;                     // active storm: player's lane (-1 none)
uniform float uOrbit;                  // active storm: launch-orbit emphasis 0..1
uniform float uSag;                    // flounder: world sags in colour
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
  for (int i = 0; i < ${FLOW_STORMS}; i++) {
    if (i >= uCount) break;
    vec4 s = uFlow[i];
    vec4 e = uFlowE[i];
    vec2 d = q - s.xy;
    // swirl in the storm's own (elliptical) frame: stretch to a circle, turn, squash back
    vec2 l = vec2(e.x * d.x + e.y * d.y, -e.y * d.x + e.x * d.y);
    l.y /= e.z;
    float r = length(l);
    float R = s.z * 1.6 + 4.0;
    float inf = exp(-pow(r / R, 2.0) * 1.6);
    l = rot(-s.w * 0.15 * inf / (0.35 + r / R) * t) * l;
    l.y *= e.z;
    q = s.xy + vec2(e.x * l.x - e.y * l.y, e.y * l.x + e.x * l.y);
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

// lane coordinates of local point l (storm frame) for a ring-0 ellipse with semi-axes a, b:
// (t, r) from the nearest point on ring 0 (Newton), r = ringR0 + signed offset
vec2 locateE(vec2 l, float a, float b) {
  float t = atan(l.y * a, l.x * b);
  for (int i = 0; i < 5; i++) {
    float st = sin(t), ct = cos(t);
    float g = (b * b - a * a) * st * ct + a * l.x * st - b * l.y * ct;
    float gp = (b * b - a * a) * (ct * ct - st * st) + a * l.x * ct + b * l.y * st;
    gp = abs(gp) < 1e-5 ? 1e-5 : gp;
    t -= clamp(g / gp, -0.5, 0.5);
  }
  vec2 e = vec2(a * cos(t), b * sin(t));
  vec2 nn = normalize(vec2(b * cos(t), a * sin(t)));
  return vec2(t, uR0 + dot(l - e, nn));
}
float gMd;  // mean radius of ring 0 minus ringR0 (turns lane radii into mean radii for arc lengths)

float pick(vec4 v, int c) { return c == 0 ? v.x : c == 1 ? v.y : c == 2 ? v.z : v.w; }
ivec2 gCell;
float lanePhase(int i, int k) { return pick(texelFetch(uStorms, ivec2(gCell.x * ${TPC} + 2 + k / 4, gCell.y), 0), k - (k / 4) * 4); }
float bndPhase(int i, int k) { return pick(texelFetch(uStorms, ivec2(gCell.x * ${TPC} + 5 + k / 4, gCell.y), 0), k - (k / 4) * 4); }
float laneDir(float mask, float k) { return mod(floor(mask / exp2(k) + 0.001), 2.0) > 0.5 ? 1.0 : -1.0; }
float h11(float x) { return fract(sin(x * 12.9898) * 43758.5453); }

// Direction is colour, everywhere: clockwise lanes are warm (amber / ochre / rust),
// counter-clockwise lanes are cool (teal / steel blue / ice). var shifts a storm's
// palette within each family; neighbouring same-direction lanes get different shades.
vec3 laneTint(float dir, float k, float n, float var) {
  float a = fract(var * 1.7 + k * 0.41);
  vec3 c;
  if (dir < 0.0) {
    vec3 w1 = vec3(0.92, 0.66, 0.38), w2 = vec3(0.74, 0.47, 0.30), w3 = vec3(0.95, 0.84, 0.64);
    c = a < 0.5 ? mix(w1, w2, a * 2.0) : mix(w2, w3, a * 2.0 - 1.0);
  } else {
    vec3 c1 = vec3(0.47, 0.60, 0.63), c2 = vec3(0.53, 0.58, 0.67), c3 = vec3(0.77, 0.83, 0.86); // slate / teal-grey: cool, but of the planet
    c = a < 0.5 ? mix(c1, c2, a * 2.0) : mix(c2, c3, a * 2.0 - 1.0);
  }
  // same-direction neighbours: alternate a lighter and a deeper shade
  return c * (0.84 + 0.2 * k / max(1.0, n - 1.0)) * (mod(k, 2.0) > 0.5 ? 0.78 : 1.08);
}

// streaky cloud texture of one lane, in its own rotating frame
vec3 laneCloud(vec3 tint, float ang, float r, float ph, float k, float seed) {
  float rk = uR0 + k * uSp;
  float Pk = max(3.0, floor(6.2831853 * (rk + gMd) / 2.6));
  float u = fract((ang - ph) / 6.2831853) * Pk;
  float v = (r - rk) / 0.34 + k * 7.31 + seed;
  float st = pfbm(vec2(u, v), Pk);
  float rid = 1.0 - abs(pnoise(vec2(u * 3.0, v * 1.5 + 3.0), Pk * 3.0) * 2.0);
  rid = pow(max(rid, 0.0), 4.0);
  float sp = sin(2.0 * (ang - ph) + 2.5 * log(r + 0.5) + seed * 2.0);   // spiral arm, sheared by the lane
  float sh = clamp(0.6 + st * 1.4 + rid * 0.4 + sp * 0.1, 0.0, 1.6);
  return tint * (0.34 + 0.44 * sh);
}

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

  ivec2 c0 = ivec2(floor(p / uCell + 0.5) - uOrigin);
  for (int ci9 = 0; ci9 < 9; ci9++) {
    int i = 0;
    gCell = c0 + ivec2(ci9 % 3 - 1, ci9 / 3 - 1);
    if (gCell.x < 0 || gCell.y < 0 || gCell.x >= ${GRID} || gCell.y >= ${GRID}) continue;
    vec4 s = texelFetch(uStorms, ivec2(gCell.x * ${TPC}, gCell.y), 0);
    if (s.z <= 0.0) continue;
    vec4 sb = texelFetch(uStorms, ivec2(gCell.x * ${TPC} + 1, gCell.y), 0);
    float n = sb.z;
    float laneOut = uR0 + (n - 1.0) * uSp;
    float rO = laneOut + uGap;           // launch orbit (lane radius)
    float Rv = rO + 3.0;                 // vortex influence
    vec2 d = p - s.xy;
    if (length(d) > s.z - laneOut + Rv * 1.5) continue;
    vec4 se = texelFetch(uStorms, ivec2(gCell.x * ${TPC} + 8, gCell.y), 0);
    float cr = cos(se.z), sr = sin(se.z);
    vec2 lp = vec2(cr * d.x + sr * d.y, -sr * d.x + cr * d.y);
    float eN = length(lp / se.xy);       // 1 on ring 0, 0 at the centre
    // outside ring 0: true offset coordinates; inside it (only the innermost lane's
    // inner fringe and the eye) a smooth scaled-radial stand-in with no fold-overs
    vec2 lc = eN >= 1.0 ? locateE(lp, se.x, se.y) : vec2(atan(lp.y * se.x, lp.x * se.y), uR0 + (eN - 1.0) * se.y);
    float r = lc.y;                      // lane radius coordinate (offset from ring 0 + ringR0)
    if (r > Rv * 1.5) continue;
    gMd = se.w - uR0;
    float isAct = sb.y;
    float ang = lc.x;                    // ellipse parameter
    float mask = sb.w;
    float outerDir = laneDir(mask, n - 1.0);
    vec3 tint = laneTint(outerDir, n - 1.0, n, sb.x);
    // vortex skirt outside the lanes: spiral arms dragged around by the outer lane
    float k = r / Rv;
    float skirt = smoothstep(1.45, 0.75, k);
    float arms = sin(2.0 * ang - outerDir * log(r + 0.6) * 4.0 - outerDir * T * 0.5 + sb.x * 6.0);
    col = mix(col, col * 0.55 + tint * 0.5, skirt * 0.4);
    col *= 1.0 + skirt * 0.12 * arms;

    // ---- lanes: soft bands whose edges roll up into billows
    vec2 wq = d * 0.85 + sb.x * 13.0;
    float tw = noise(wq + vec2(T * 0.25, 0.0)) * 0.2 + noise(wq * 2.9 - vec2(0.0, T * 0.2)) * 0.08;
    float fl0 = (r - uR0) / uSp;
    float flw = fl0 + tw;
    if (flw > -1.2 && flw < n) {
      float lo = floor(flw);
      float B = lo + 0.5;                                   // nearest boundary (between lo and lo+1)
      float loC = clamp(lo, 0.0, n - 1.0), hiC = clamp(lo + 1.0, 0.0, n - 1.0);
      float dLo = lo < 0.0 ? 0.0 : laneDir(mask, loC);
      float dHi = lo + 1.0 > n - 1.0 ? 0.0 : laneDir(mask, hiC);
      int bi = int(clamp(lo + 1.0, 0.0, 11.0));
      float phB = bndPhase(i, bi);
      float rB = max(0.8, uR0 + B * uSp + gMd);           // mean radius of the boundary
      float NB = max(3.0, floor(6.2831853 * rB / 2.5));
      float cellA = 6.2831853 / NB;
      float aa = ang - phB;
      float ci = floor(aa / cellA);
      float hh = h11(mod(ci, NB) + B * 7.7 + sb.x * 31.0);
      float tc = aa / cellA - ci - 0.5;                     // -0.5..0.5 within the billow cell
      float du = (tc - (hh - 0.5) * 0.3) * cellA * rB;
      float win = smoothstep(0.5, 0.3, abs(tc));            // no rotation at cell edges: seamless
      float dv = (flw - B) * uSp;
      // counter-flowing neighbours roll up into big Kelvin-Helmholtz billows;
      // co-flowing neighbours (and the eye / deck edges) only feather.
      float shear = 0.5 * (dHi - dLo);
      float S = abs(shear) > 0.5 ? 2.0 * sign(shear) : (hh > 0.5 ? 0.6 : -0.6);
      if (lo < 0.0 || lo + 1.0 > n - 1.0) S *= 0.6;
      S *= 0.25 + 1.1 * hh * hh;
      float rc = 0.38 + 0.22 * hh;
      float rot2 = S * win * exp(-(du * du + dv * dv) / (rc * rc));
      float cs = cos(rot2), sn = sin(rot2);
      vec2 qv = vec2(cs * du - sn * dv, sn * du + cs * dv);
      float angW = ang + (qv.x - du) / rB;
      float rW = r + (qv.y - dv);
      // fine wisps along the edge
      float wisp = noise(vec2(qv.x * 1.6 + hh * 9.0, qv.y * 3.0) + T * 0.15) * 0.16;
      float edge = (lo < 0.0 || lo + 1.0 > n - 1.0) ? 1.0 : 0.0;
      wisp *= 1.0 + edge * 1.5;
      float ew = 0.16 + edge * 0.3;
      float w = smoothstep(-ew, ew, qv.y + wisp);     // 0 = lower lane, 1 = upper lane
      vec3 cLo, cHi;
      float pulseK = uPulse * (isAct > 0.5 ? 0.5 : 0.18);
      if (lo >= 0.0) {
        cLo = laneCloud(laneTint(dLo, loC, n, sb.x), angW, rW, lanePhase(i, int(loC)), loC, sb.x * 3.0);
        if (isAct > 0.5 && abs(loC - uHi) < 0.5) cLo = mix(vec3(dot(cLo, vec3(0.3, 0.55, 0.15))), cLo, 1.3) * 1.2;
      } else {
        cLo = vec3(0.0);                                    // the eye (filled in below)
      }
      if (lo + 1.0 <= n - 1.0) {
        cHi = laneCloud(laneTint(dHi, hiC, n, sb.x), angW, rW, lanePhase(i, int(hiC)), hiC, sb.x * 3.0);
        if (isAct > 0.5 && abs(hiC - uHi) < 0.5) cHi = mix(vec3(dot(cHi, vec3(0.3, 0.55, 0.15))), cHi, 1.3) * 1.2;
      } else {
        cHi = col;                                          // outside: the deck
      }
      // a touch of the deck's own texture keeps the lanes cloud-like; the beat pulses them
      float deckTex = 0.75 + 0.5 * dot(col, vec3(0.33));
      if (lo >= 0.0) cLo = mix(cLo, cLo * deckTex, 0.25) * (1.0 + pulseK);
      if (lo + 1.0 <= n - 1.0) cHi = mix(cHi, cHi * deckTex, 0.25) * (1.0 + pulseK);
      if (lo < 0.0) cLo = mix(cHi * 0.3, vec3(0.08, 0.05, 0.04), 0.6);
      vec3 lane = mix(cLo, cHi, w);
      // co-flowing neighbours: a soft feathered trough of thinner cloud between them
      if (edge < 0.5 && abs(shear) < 0.5) lane *= 1.0 - 0.22 * exp(-pow((qv.y + wisp * 0.6) / 0.22, 2.0));
      // kick ripple: on every beat a bright swell runs out from the eye through the lanes
      if (isAct > 0.5) {
        float rw = uR0 * 0.6 + uBeatFrac * (laneOut + 4.0) * 1.1;
        lane *= 1.0 + 0.32 * (1.0 - uBeatFrac) * exp(-pow((rW - rw) / 0.9, 2.0));
      }
      float inL = smoothstep(-1.1, -0.6, flw);
      col = mix(col, lane, inL);
    }
    // ---- launch orbit band (faint)
    float dO = r - rO;
    float ob = exp(-pow(dO / (uSp * 0.35), 2.0));
    if (ob > 0.01) {
      float ph = lanePhase(i, int(n));
      float Pk = max(4.0, floor(6.2831853 * (rO + gMd) / 1.9));
      float u = fract((ang - ph) / 6.2831853) * Pk;
      float st = pfbm(vec2(u, dO / 0.42 + 40.0), Pk);
      vec3 oc = mix(tint, vec3(0.92, 0.95, 1.0), 0.55) * (0.65 + 0.7 * st);
      float amt = (0.03 + 0.45 * uOrbit * isAct) * ob;
      col = mix(col, oc, amt);
    }
    // eye
    float eye = smoothstep(0.62, 0.05, eN);
    col = mix(col, vec3(0.08, 0.05, 0.04), eye * 0.8);
  }

  // atmospheric haze with distance from the camera
  float dist = length(vec3(p - uCam.xy, uCam.z));
  col *= 1.0 + 0.07 * uPulse;                    // the whole deck breathes with the kick
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col = mix(col, vec3(lum) * vec3(0.8, 0.82, 0.9), uSag * 0.55) * (1.0 - 0.25 * uSag);
  col = mix(col, uHaze, smoothstep(uFadeNear, uFadeFar, dist)); // same curve as THREE.Fog
  gl_FragColor = vec4(toLin(max(col, vec3(0.0))) * 0.74, 1.0);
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
    uBeatFrac: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uFadeNear: { value: 60 },
    uFadeFar: { value: 200 },
    uHaze: { value: new THREE.Color(0.62, 0.45, 0.36) },
    uCount: { value: 0 },
    uFlow: { value: Array.from({ length: FLOW_STORMS }, () => new THREE.Vector4()) },
    uFlowE: { value: Array.from({ length: FLOW_STORMS }, () => new THREE.Vector4(1, 0, 1, 0)) },
    uStorms: { value: null },
    uOrigin: { value: new THREE.Vector2() },
    uCell: { value: CFG.cell },
    uHi: { value: -1 },
    uOrbit: { value: 0 },
    uSag: { value: 0 },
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

  const data = new Float32Array(GRID * TPC * GRID * 4);
  const tex = new THREE.DataTexture(data, GRID * TPC, GRID, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  uniforms.uStorms.value = tex;

  /**
   * cells(i, j) -> storm | null; laneState(storm) -> {phase[], bphase[], mask};
   * flow: nearest storms for the deck swirl.
   */
  function update({ time, pulse, beatFrac, camPos, size, fadeNear, fadeFar, originI, originJ, cellAt, laneState, activeId, flow, hi, orbit, sag }) {
    uniforms.uTime.value = time;
    uniforms.uPulse.value = pulse;
    uniforms.uBeatFrac.value = beatFrac || 0;
    uniforms.uCam.value.set(camPos.x, -camPos.z, camPos.y);
    uniforms.uFadeNear.value = fadeNear;
    uniforms.uFadeFar.value = fadeFar;
    mesh.position.set(camPos.x, -0.01, camPos.z);
    mesh.scale.set(size, 1, size);
    sky.position.copy(camPos);
    sky.scale.setScalar(10);
    uniforms.uOrigin.value.set(originI, originJ);
    const W = GRID * TPC;
    for (let gj = 0; gj < GRID; gj++) {
      for (let gi = 0; gi < GRID; gi++) {
        const o = (gj * W + gi * TPC) * 4;
        const st = cellAt(originI + gi, originJ + gj);
        if (!st) { data[o + 2] = -1; continue; }
        const L = laneState(st);
        data[o] = st.cx; data[o + 1] = st.cy; data[o + 2] = st.outerR; data[o + 3] = st.spin;
        data[o + 4] = st.hue; data[o + 5] = st.id === activeId ? 1 : 0; data[o + 6] = st.n; data[o + 7] = L.mask;
        for (let k = 0; k < MAXL; k++) { data[o + 8 + k] = L.phase[k]; data[o + 20 + k] = L.bphase[k]; }
        const ea = st.ea || CFG.ringR0, eb = st.eb || CFG.ringR0;
        data[o + 32] = ea; data[o + 33] = eb; data[o + 34] = st.rot || 0; data[o + 35] = lanePerimeter(st, CFG.ringR0) / (2 * Math.PI);
      }
    }
    tex.needsUpdate = true;
    const n = Math.min(FLOW_STORMS, flow.length);
    uniforms.uCount.value = n;
    for (let i = 0; i < n; i++) {
      const f = flow[i];
      uniforms.uFlow.value[i].set(f.cx, f.cy, f.outerR, f.spin);
      uniforms.uFlowE.value[i].set(Math.cos(f.rot || 0), Math.sin(f.rot || 0), (f.outerB || f.outerR) / f.outerR, 0);
    }
    uniforms.uHi.value = hi;
    uniforms.uOrbit.value = orbit;
    uniforms.uSag.value = sag || 0;
  }
  return { scene, mesh, uniforms, update };
}
