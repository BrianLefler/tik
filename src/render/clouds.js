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
const TPC = 11;          // texels per cell: A, B, 3x lane phases, 3x boundary phases, E (shape), F, G (figure-8 lobes)
const FLOW_STORMS = 8;   // nearest storms that swirl the deck and trail wakes

const vert = /* glsl */ `
varying vec2 vW;
varying vec3 vP;
uniform float uBend;      // the finale: 0 = a flat deck, 1 = wrapped onto the planet's sphere
uniform float uPlanetR;
uniform vec2 uGround;     // the point (world x, z) the sphere touches
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = vec2(wp.x, -wp.z);           // sim coordinates (x, y): the texture never moves
  if (uBend > 0.0) {
    // wrap the plane onto a sphere, keeping arc length (a curvature that grows from flat)
    float R = uPlanetR / uBend;
    vec2 d = wp.xz - uGround;
    float s = length(d);
    float th = min(s / R, 1.75);
    vec2 dir = s > 1e-4 ? d / s : vec2(1.0, 0.0);
    float h = sin(th * 0.5);
    wp.xz = uGround + dir * R * sin(th);
    wp.y -= 2.0 * R * h * h;
  }
  vP = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const frag = /* glsl */ `
precision highp float;
varying vec2 vW;
varying vec3 vP;
uniform float uAsc;                    // the finale: seen from space (limb darkening, atmosphere)
uniform vec3 uPC;                      // planet centre (world)
uniform vec3 uSun;                     // sun direction (world)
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
// then E = (ring-0 semi-axes a, b, orientation, ring-0 mean radius) for an ellipse, or for a
// figure-8 E = (-1, orientation, waist fillet radius, waist half-gap), F / G = (lobe centre
// x, y, lobe outer-lane radius, the lobe's innermost ring).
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
    l = rot(s.w * 0.15 * inf / (0.35 + r / R) * t) * l;
    l.y *= e.z;
    q = s.xy + vec2(e.x * l.x - e.y * l.y, e.y * l.x + e.x * l.y);
  }
  q.x -= zonal(p.y) * t * 0.55;
  return q;
}

vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }

float gS;   // the deck's own cloud structure at the last deck() sample (for the belt treatments)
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
  gS = f * 1.2 + (fil - 0.5) * 0.9 + w2.x * 0.4;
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

// Lanes are made of the deck itself: the local deck colour pushed warm (clockwise:
// its ochres and rusts) or cool (counter-clockwise: its slate and teal-greys), with
// streaks running along the lane. amt: how strongly (the active storm is clearer).
vec3 laneShade(vec3 base, float dir, float k, float sh, float amt) {
  float lum0 = dot(base, vec3(0.3, 0.55, 0.15));
  float lum = mix(lum0, 0.5, 0.3 * amt);                 // storms lift dark deck a little: findable, not flat
  base *= lum / max(lum0, 0.02);
  vec3 warm = vec3(lum) * vec3(1.26, 0.93, 0.62);
  vec3 cool = vec3(lum) * vec3(0.80, 0.95, 1.05);
  // (keeping some of the deck's own hue variation, so a lane is never a flat tint)
  vec3 tint = mix(dir < 0.0 ? warm : cool, base * (dir < 0.0 ? vec3(1.08, 0.97, 0.85) : vec3(0.86, 0.96, 1.1)), 0.35);
  vec3 c = mix(base, tint, amt);
  // same-direction neighbours: alternate a lighter and a deeper shade
  c *= mod(k, 2.0) > 0.5 ? 1.0 - 0.28 * amt : 1.0 + 0.1 * amt;
  return c * mix(1.0, 0.42 + 0.95 * sh, 0.3 + 0.7 * amt);
}

// streak value (0..1) of one lane, in its own rotating frame
float laneStreak(float ang, float r, float ph, float k, float seed) {
  float rk = uR0 + k * uSp;
  float Pk = max(3.0, floor(6.2831853 * (rk + gMd) / 2.6));
  float u = fract((ang - ph) / 6.2831853) * Pk;
  float v = (r - rk) / 0.34 + k * 7.31 + seed;
  float st = pfbm(vec2(u, v), Pk);
  float rid = 1.0 - abs(pnoise(vec2(u * 3.0, v * 1.5 + 3.0), Pk * 3.0) * 2.0);
  rid = pow(max(rid, 0.0), 4.0);
  float sp = sin(2.0 * (ang - ph) + 2.5 * log(max(r, 0.1) + 0.5) + seed * 2.0);   // spiral arm, sheared by the lane
  return clamp(0.4 + st * 0.9 + rid * 0.25 + sp * 0.06, 0.0, 1.0);
}

// The lane bands of one storm at lane coordinates (ang, r), composited over col (the
// deck here). d: offset from the storm centre (for the edge noise). Returns the colour.
vec3 laneBands(vec3 col, vec2 d, float ang, float r, float n, float mask, float var, float isAct, float T, float kmin) {
  float laneOut = uR0 + (n - 1.0) * uSp;
  float amt = isAct > 0.5 ? 0.72 : 0.32;
  vec2 wq = d * 0.85 + var * 13.0;
  float tw = noise(wq + vec2(T * 0.25, 0.0)) * 0.2 + noise(wq * 2.9 - vec2(0.0, T * 0.2)) * 0.08;
  float fl0 = (r - uR0) / uSp;
  float flw = fl0 + tw;
  // the outermost lane dissolves into the deck over a broad, turbulent margin
  float outerT = noise(wq * 0.35 - vec2(T * 0.06, 0.0)) * 0.9 + noise(wq * 1.3 + 7.0) * 0.35;
  if (flw <= kmin - 1.2 || flw >= n + 1.6) return col;
  float lo = floor(min(flw, n - 0.5));
  float B = lo + 0.5;                                   // nearest boundary (between lo and lo+1)
  float loC = clamp(lo, kmin, n - 1.0), hiC = clamp(lo + 1.0, kmin, n - 1.0);
  float dLo = lo < kmin ? 0.0 : laneDir(mask, loC);
  float dHi = lo + 1.0 > n - 1.0 ? 0.0 : laneDir(mask, hiC);
  int bi = int(clamp(lo + 1.0, 0.0, 11.0));
  float phB = bndPhase(0, bi);
  float rB = max(0.8, uR0 + B * uSp + gMd);           // mean radius of the boundary
  float NB = max(3.0, floor(6.2831853 * rB / 2.5));
  float cellA = 6.2831853 / NB;
  float aa = ang - phB;
  float ci = floor(aa / cellA);
  float hh = h11(mod(ci, NB) + B * 7.7 + var * 31.0);
  float tc = aa / cellA - ci - 0.5;                     // -0.5..0.5 within the billow cell
  float du = (tc - (hh - 0.5) * 0.3) * cellA * rB;
  float win = smoothstep(0.5, 0.3, abs(tc));            // no rotation at cell edges: seamless
  float dv = (flw - B) * uSp;
  // counter-flowing neighbours roll up into Kelvin-Helmholtz billows;
  // co-flowing neighbours (and the eye / deck edges) only feather.
  float shear = 0.5 * (dHi - dLo);
  float S = abs(shear) > 0.5 ? 2.0 * sign(shear) : (hh > 0.5 ? 0.6 : -0.6);
  float edge = (lo < kmin || lo + 1.0 > n - 1.0) ? 1.0 : 0.0;
  if (edge > 0.5) S *= 0.8;
  S *= (0.25 + 1.1 * hh * hh) * (0.55 + 0.45 * amt);
  float rc = 0.38 + 0.22 * hh;
  float rot2 = S * win * exp(-(du * du + dv * dv) / (rc * rc));
  float cs = cos(rot2), sn = sin(rot2);
  vec2 qv = vec2(cs * du - sn * dv, sn * du + cs * dv);
  float angW = ang + (qv.x - du) / rB;
  float rW = r + (qv.y - dv);
  float wisp = noise(vec2(qv.x * 1.6 + hh * 9.0, qv.y * 3.0) + T * 0.15) * 0.16;
  float pulseK = uPulse * (isAct > 0.5 ? 0.35 : 0.0);
  vec3 cLo = col, cHi = col;
  if (lo >= kmin) {
    cLo = laneShade(col, dLo, loC, laneStreak(angW, rW, lanePhase(0, int(loC)), loC, var * 3.0), amt);
    if (isAct > 0.5 && abs(loC - uHi) < 0.5) cLo *= 1.1;
    cLo *= 1.0 + pulseK;
  }
  if (lo + 1.0 <= n - 1.0) {
    cHi = laneShade(col, dHi, hiC, laneStreak(angW, rW, lanePhase(0, int(hiC)), hiC, var * 3.0), amt);
    if (isAct > 0.5 && abs(hiC - uHi) < 0.5) cHi *= 1.1;
    cHi *= 1.0 + pulseK;
  }
  float w;
  if (lo + 1.0 > n - 1.0) {
    // outer edge: a broad turbulent fade into the deck (no rim)
    w = smoothstep(-0.55, 1.35, qv.y + wisp * 2.5 + outerT * uSp);
  } else if (lo < kmin) {
    w = smoothstep(-0.4, 0.4, qv.y + wisp * 2.0);
  } else {
    w = smoothstep(-0.16, 0.16, qv.y + wisp);
  }
  vec3 lane = mix(cLo, cHi, w);
  // co-flowing neighbours: a soft feathered trough of thinner cloud between them
  if (edge < 0.5 && abs(shear) < 0.5) lane *= 1.0 - 0.3 * amt * exp(-pow((qv.y + wisp * 0.6) / 0.22, 2.0));
  // kick ripple: on every beat a swell runs out from the eye through the active storm's lanes
  if (isAct > 0.5) {
    float rw = uR0 * 0.6 + uBeatFrac * (laneOut + 4.0) * 1.1;
    lane *= 1.0 + 0.22 * (1.0 - uBeatFrac) * exp(-pow((rW - rw) / 0.9, 2.0)) * step(rW, laneOut + 0.6);
  }
  float inL = smoothstep(kmin - 1.1, kmin - 0.6, flw);
  return mix(col, lane, inL);
}

// A vortex eye in this medium: the deck sinks into a darker, deeper core with
// spiral inflow streaks (eN: 1 on the innermost lane, 0 at the centre).
vec3 vortexEye(vec3 col, float eN, float ang, float dir, float T, float k) {
  float e = smoothstep(0.8, 0.05, eN);
  float sp = sin(3.0 * ang + dir * 5.0 * log(eN + 0.06) - dir * T * 0.7);
  vec3 deep = mix(col * 0.32, vec3(0.13, 0.07, 0.05), 0.45);
  deep *= 0.85 + 0.25 * sp * smoothstep(0.05, 0.6, eN);
  return mix(col, deep, e * k);
}


// ---- figure-8 storms: two lobes of ordinary lanes, wrapped by one shared outer lane
// (a chain of circular arcs: lobe A, the bottom of the waist, lobe B, the top).
void arcTest(vec2 l, vec2 c, float R, float a0, float sw, float sg, float s0, inout vec4 best) {
  vec2 v = l - c;
  float rel = mod((atan(v.y, v.x) - a0) * sign(sw), 6.2831853);
  float asw = abs(sw);
  float f = rel / asw;
  if (f > 1.0) f = rel - asw < 6.2831853 - rel ? 1.0 : 0.0;
  float qa = a0 + sw * f;
  vec2 q = c + R * vec2(cos(qa), sin(qa));
  float dist = length(l - q);
  if (dist < best.x) best = vec4(dist, s0 + f * R * asw, dot(l - q, vec2(cos(qa), sin(qa)) * sg), sg);
}

// nearest point on a figure-8 loop round lobe circles Ra (centre at the origin) and Rb
// (centre at (D, 0)) with waist fillets of radius rho, as in the simulation:
// returns (distance, arc length, signed outward offset, -), the loop length in P0
vec4 loopLocate(vec2 lw, float Ra, float Rb, float rho, float D, out float P0, out float fxo) {
  float fx = (D * D + (Ra + rho) * (Ra + rho) - (Rb + rho) * (Rb + rho)) / (2.0 * D);
  float fy = sqrt(max(1e-6, (Ra + rho) * (Ra + rho) - fx * fx));
  float phA = atan(fy, fx);
  float a2 = atan(fy, -fx), a3 = atan(-fy, fx - D), a4 = atan(-fy, D - fx);
  float sw1 = 6.2831853 - 2.0 * phA;
  float sw2 = atan(fy, D - fx) - a2;
  float sw3 = atan(fy, fx - D) - a3;
  float sw4 = atan(-fy, -fx) - a4;
  if (sw2 >= 0.0) sw2 -= 6.2831853;
  if (sw4 >= 0.0) sw4 -= 6.2831853;
  if (sw3 <= 0.0) sw3 += 6.2831853;
  float L1 = Ra * sw1, L2 = rho * abs(sw2), L3 = Rb * sw3, L4 = rho * abs(sw4);
  vec4 best = vec4(1e9, 0.0, 0.0, 1.0);
  arcTest(lw, vec2(0.0), Ra, phA, sw1, 1.0, 0.0, best);
  arcTest(lw, vec2(fx, -fy), rho, a2, sw2, -1.0, L1, best);
  arcTest(lw, vec2(D, 0.0), Rb, a3, sw3, 1.0, L1 + L2, best);
  arcTest(lw, vec2(fx, fy), rho, a4, sw4, -1.0, L1 + L2 + L3, best);
  P0 = L1 + L2 + L3 + L4;
  fxo = fx;
  return best;
}

vec3 figure8(vec3 col, vec2 p, float n, vec4 sb, vec4 se, float T) {
  vec4 sF = texelFetch(uStorms, ivec2(gCell.x * ${TPC} + 9, gCell.y), 0);
  vec4 sG = texelFetch(uStorms, ivec2(gCell.x * ${TPC} + 10, gCell.y), 0);
  float Ra = sF.z, Rb = sG.z, rho = se.z, hw = se.w;
  float laneOut = uR0 + (n - 1.0) * uSp;
  float rO = laneOut + uGap;
  float cr = cos(se.y), sr = sin(se.y);
  vec2 dA = p - sF.xy;
  vec2 l = vec2(cr * dA.x + sr * dA.y, -sr * dA.x + cr * dA.y);   // lobe A at the origin, B on +x
  float D = length(sG.xy - sF.xy);
  if (l.x < -Ra - 6.0 || l.x > D + Rb + 6.0 || abs(l.y) > max(Ra, Rb) + 6.0) return col;
  float isAct = sb.y;
  float dirO = laneDir(sb.w, n - 1.0);
  float fx = (D * D + (Ra + rho) * (Ra + rho) - (Rb + rho) * (Rb + rho)) / (2.0 * D);
  // the waist: a compact shear zone where the two sides of the shared lane press
  // together running opposite ways, rolling up into a few Kelvin-Helmholtz curls
  vec2 wl = l - vec2(fx, 0.0);
  float nearW = exp(-pow(wl.x / 1.5, 2.0)) * exp(-pow(wl.y / 1.1, 2.0));
  vec2 lw = l;
  if (nearW > 0.01) {
    float cellL = 0.9;
    float xs = wl.x - dirO * T * 0.12;
    float ci = floor(xs / cellL);
    float hh = h11(ci * 3.1 + sb.x * 17.0);
    float tc = xs / cellL - ci - 0.5;
    float du = (tc - (hh - 0.5) * 0.3) * cellL;
    float win = smoothstep(0.5, 0.3, abs(tc));
    float a = 2.4 * dirO * (0.6 + 0.8 * hh) * nearW * win * exp(-(du * du + wl.y * wl.y) / 0.3);
    float c = cos(a), s = sin(a);
    lw += vec2(c * du - s * wl.y - du, s * du + c * wl.y - wl.y);
  }
  // nearest point on the shared lane's loop (same arcs and parameter as the simulation)
  float P0, fxx;
  vec4 best = loopLocate(lw, Ra, Rb, rho, D, P0, fxx);
  float tP = 6.2831853 * best.y / P0;
  float rP = laneOut + best.z;
  // lobe coordinates
  bool onA = l.x < fx;
  vec2 cL = onA ? sF.xy : sG.xy;
  float kmin = onA ? sF.w : sG.w;
  vec2 dl = p - cL;
  float tL = atan(dl.y, dl.x);
  float rL = length(dl) + kmin * uSp;                        // nominal lane radius
  // inside the loop: the lobe's lanes; from the inner edge of the shared lane out: the loop
  float wP = smoothstep(laneOut - uSp * 0.5 - 0.9, laneOut - uSp * 0.5 - 0.3, rP);
  vec3 c = col;
  if (wP < 0.999) {
    // each lobe's own lanes, cross-faded where the two lobes meet (no seam at the split)
    float wA = smoothstep(fx + 1.0, fx - 1.0, l.x);
    if (wA > 0.001) {
      vec2 dq = p - sF.xy;
      gMd = -sF.w * uSp;
      c = laneBands(col, dq, atan(dq.y, dq.x), length(dq) + sF.w * uSp, n, sb.w, sb.x, isAct, T, sF.w);
    }
    if (wA < 0.999) {
      vec2 dq = p - sG.xy;
      gMd = -sG.w * uSp;
      vec3 cB = laneBands(col, dq, atan(dq.y, dq.x), length(dq) + sG.w * uSp, n, sb.w, sb.x, isAct, T, sG.w);
      c = wA > 0.001 ? mix(cB, c, wA) : cB;
    }
  }
  if (wP > 0.001) {
    gMd = P0 / 6.2831853 - laneOut;
    vec3 cp = laneBands(col, dA, tP, rP, n, sb.w, sb.x, isAct, T, n - 1.0);
    c = mix(c, cp, wP);
  }
  // launch orbit band (only while you circle it): its own loop with a rounder waist
  float ob = 0.0, PO = 1.0, tO = 0.0, dO = 0.0;
  if (uOrbit * isAct > 0.01) {
    float fxo;
    vec4 bo = loopLocate(l, Ra + uGap, Rb + uGap, ${CFG.fig8OrbitRho.toFixed(3)}, D, PO, fxo);
    tO = 6.2831853 * bo.y / PO; dO = bo.z;
    ob = exp(-pow(dO / (uSp * 0.35), 2.0)) * uOrbit * isAct;
  }
  if (ob > 0.01) {
    float ph = lanePhase(0, int(n));
    float Pk = max(4.0, floor(PO / 1.9));
    float u = fract((tO - ph) / 6.2831853) * Pk;
    float st = pfbm(vec2(u, dO / 0.42 + 40.0), Pk);
    c = mix(c, mix(c, vec3(0.92, 0.95, 1.0), 0.45) * (0.75 + 0.5 * st), 0.45 * ob);
  }
  // an eye in each lobe
  return vortexEye(c, length(dl) / uR0, tL, laneDir(sb.w, kmin), T, isAct > 0.5 ? 0.85 : 0.55);
}

// ---- dark belts: near-black on the planet at large, but a storm lights up the deck
// around it to a mid-value (umber shadows, violet-grey body) so its lanes have room
// to read. The lift follows the deck's own structure (an irregular, entrained edge
// rather than a disc) and fades back to dark away from the storm.
vec3 beltLift(vec3 col, vec2 p, ivec2 c0) {
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  float dk = smoothstep(0.34, 0.1, lum);                    // 1 in the near-black belts
  if (dk <= 0.0) return col;
  // distance to the nearest storms' reach, roughened by the cloud structure
  float rough = 1.0 + 0.45 * clamp(gS, -0.8, 0.8) + 0.3 * (noise(p * 0.07) - 0.5);
  float prox = 0.0;
  for (int ci9 = 0; ci9 < 9; ci9++) {
    ivec2 gc = c0 + ivec2(ci9 % 3 - 1, ci9 / 3 - 1);
    if (gc.x < 0 || gc.y < 0 || gc.x >= ${GRID} || gc.y >= ${GRID}) continue;
    vec4 s = texelFetch(uStorms, ivec2(gc.x * ${TPC}, gc.y), 0);
    if (s.z <= 0.0) continue;
    float R = s.z + uGap;
    float x = length(p - s.xy) / R * rough;
    prox = max(prox, exp(-pow(max(x - 0.8, 0.0) / 0.9, 1.4)));
  }
  if (prox <= 0.01) return col;
  // structure within the belt: its own (log-stretched) light and dark plus the deck's cloud structure
  float x = clamp(0.6 * smoothstep(-4.4, -1.3, log(max(lum, 1e-3))) + 0.55 * smoothstep(-0.9, 0.5, gS) - 0.1, 0.0, 1.0);
  x = x * x * (3.0 - 2.0 * x);
  vec3 g = mix(vec3(0.24, 0.19, 0.22), vec3(0.58, 0.50, 0.54), x);
  g = mix(g, col, 0.15);
  return mix(col, g, dk * prox);
}

// how a storm bends the deck at p: the bands part around its oval (streamlines of flow
// past an obstacle) and wind into it in the margin (rigid inside, so the lanes keep their
// grain). c: centre, R: outer reach (semi-major + orbit gap), q: minor / major, ro: orientation.
vec2 stormWarp(vec2 p, vec2 c, float R, float q, float ro, float dir, float cut) {
  vec2 d = p - c;
  float cr = cos(ro), sr = sin(ro);
  vec2 l = vec2(cr * d.x + sr * d.y, -sr * d.x + cr * d.y);
  l.y /= q;                                                 // stretch to a circle of radius R
  float rho = length(l) / R;
  float wind = dir * 0.4 * smoothstep(1.6, 0.85, rho) * cut;
  l = rot(wind) * l;                                       // sample from upstream: the deck turns with the outer lane
  float part = (1.0 - 0.5 / max(rho * rho, 1.0)) * cut + (1.0 - cut);
  l.y *= q;
  vec2 dw = vec2(cr * l.x - sr * l.y, sr * l.x + cr * l.y);
  dw.y = mix(dw.y, dw.y * part, smoothstep(0.85, 1.25, rho));
  return dw - d;
}

void main() {
  vec2 p = vW;
  float T = uTime;
  // ---- the storms bend the deck: near each storm its bands part around it and are
  // wound into it (spiral arms of deck material drawn in); a turbulent wake trails
  // downstream along the zonal flow. Applied to where the deck is sampled.
  vec2 pw = p;
  ivec2 c0 = ivec2(floor(p / uCell + 0.5) - uOrigin);
  for (int ci9 = 0; ci9 < 9; ci9++) {
    ivec2 gc = c0 + ivec2(ci9 % 3 - 1, ci9 / 3 - 1);
    if (gc.x < 0 || gc.y < 0 || gc.x >= ${GRID} || gc.y >= ${GRID}) continue;
    vec4 s = texelFetch(uStorms, ivec2(gc.x * ${TPC}, gc.y), 0);
    if (s.z <= 0.0) continue;
    vec4 sb = texelFetch(uStorms, ivec2(gc.x * ${TPC} + 1, gc.y), 0);
    vec4 se = texelFetch(uStorms, ivec2(gc.x * ${TPC} + 8, gc.y), 0);
    float dir = laneDir(sb.w, sb.z - 1.0);
    float cut = smoothstep(uCell * 0.5, uCell * 0.36, length(p - s.xy));   // compact: never reaches past the next cell
    if (cut <= 0.0) continue;
    if (se.x < 0.0) {
      // a figure-8: two vortices pressed together, each winding the deck round its own eye
      vec4 sF = texelFetch(uStorms, ivec2(gc.x * ${TPC} + 9, gc.y), 0), sG = texelFetch(uStorms, ivec2(gc.x * ${TPC} + 10, gc.y), 0);
      pw += stormWarp(p, sF.xy, sF.z + uGap, 1.0, 0.0, dir, cut);
      pw += stormWarp(p, sG.xy, sG.z + uGap, 1.0, 0.0, dir, cut);
    } else {
      pw += stormWarp(p, s.xy, s.z + uGap, max(0.45, (s.z - se.x + se.y) / s.z), se.z, dir, cut);
    }
  }
  // wakes: disturbed cloud trailing downstream of the nearest storms
  for (int i = 0; i < ${FLOW_STORMS}; i++) {
    if (i >= uCount) break;
    vec4 s = uFlow[i];
    vec4 e = uFlowE[i];
    float Rm = s.z * (1.0 + e.z) * 0.5 + uGap;
    vec2 d = p - s.xy;
    float zs = sign(zonal(s.y)) == 0.0 ? 1.0 : sign(zonal(s.y));
    float xr = d.x * zs;
    float a = smoothstep(0.3 * Rm, 1.2 * Rm, xr) * exp(-max(xr, 0.0) / (3.5 * Rm)) * exp(-pow(d.y / (Rm * 0.75), 2.0));
    if (a < 0.01) continue;
    vec2 tq = p * 0.12 + vec2(-zs * T * 0.12, 0.0) + s.xy * 0.013;
    pw += a * Rm * 0.22 * vec2(noise(tq), noise(tq + vec2(5.2, 1.7)));
  }

  float P = 9.0;
  float ph1 = fract(T / P);
  float ph2 = fract(T / P + 0.5);
  float c1 = floor(T / P), c2 = floor(T / P + 0.5);
  vec2 o1 = vec2(fract(c1 * 0.3719) * 37.0, fract(c1 * 0.1531) * 23.0);
  vec2 o2 = vec2(fract(c2 * 0.2917 + 0.5) * 41.0, fract(c2 * 0.4113 + 0.2) * 19.0);
  vec3 a = deck(flow(pw, ph1 * P) + o1, pw);
  float sA = gS;
  vec3 b = deck(flow(pw, ph2 * P) + o2, pw);
  vec3 col = mix(b, a, 1.0 - abs(2.0 * ph1 - 1.0));
  gS = mix(gS, sA, 1.0 - abs(2.0 * ph1 - 1.0));

  float belt = smoothstep(0.25, 0.85, 0.5 + 0.5 * sin(p.y * 0.012 + fbm4(p * 0.004) * 3.0));
  col = mix(col, col * vec3(0.78, 0.92, 1.08) + vec3(0.0, 0.015, 0.04), belt * 0.4);
  col = beltLift(col, p, c0);

  for (int ci9 = 0; ci9 < 9; ci9++) {
    gCell = c0 + ivec2(ci9 % 3 - 1, ci9 / 3 - 1);
    if (gCell.x < 0 || gCell.y < 0 || gCell.x >= ${GRID} || gCell.y >= ${GRID}) continue;
    vec4 s = texelFetch(uStorms, ivec2(gCell.x * ${TPC}, gCell.y), 0);
    if (s.z <= 0.0) continue;
    vec4 sb = texelFetch(uStorms, ivec2(gCell.x * ${TPC} + 1, gCell.y), 0);
    float n = sb.z;
    float laneOut = uR0 + (n - 1.0) * uSp;
    float rO = laneOut + uGap;           // launch orbit (lane radius)
    vec2 d = p - s.xy;
    if (length(d) > s.z - laneOut + rO + 4.0) continue;
    vec4 se = texelFetch(uStorms, ivec2(gCell.x * ${TPC} + 8, gCell.y), 0);
    if (se.x < 0.0) { col = figure8(col, p, n, sb, se, T); continue; }
    float cr = cos(se.z), sr = sin(se.z);
    vec2 lp = vec2(cr * d.x + sr * d.y, -sr * d.x + cr * d.y);
    float eN = length(lp / se.xy);       // 1 on ring 0, 0 at the centre
    // outside ring 0: true offset coordinates; inside it (only the innermost lane's
    // inner fringe and the eye) a smooth scaled-radial stand-in with no fold-overs
    vec2 lc = eN >= 1.0 ? locateE(lp, se.x, se.y) : vec2(atan(lp.y * se.x, lp.x * se.y), uR0 + (eN - 1.0) * se.y);
    float r = lc.y;                      // lane radius coordinate (offset from ring 0 + ringR0)
    if (r > rO + 4.0) continue;
    gMd = se.w - uR0;
    float isAct = sb.y;
    float ang = lc.x;                    // ellipse parameter
    col = laneBands(col, d, ang, r, n, sb.w, sb.x, isAct, T, 0.0);
    // ---- launch orbit band: only while you circle it (jump view)
    float dO = r - rO;
    float ob = exp(-pow(dO / (uSp * 0.35), 2.0)) * uOrbit * isAct;
    if (ob > 0.01) {
      float ph = lanePhase(0, int(n));
      float Pk = max(4.0, floor(6.2831853 * (rO + gMd) / 1.9));
      float u = fract((ang - ph) / 6.2831853) * Pk;
      float st = pfbm(vec2(u, dO / 0.42 + 40.0), Pk);
      vec3 oc = mix(col, vec3(0.92, 0.95, 1.0), 0.45) * (0.75 + 0.5 * st);
      col = mix(col, oc, 0.45 * ob);
    }
    col = vortexEye(col, eN, ang, laneDir(sb.w, 0.0), T, isAct > 0.5 ? 0.85 : 0.55);
  }

  // atmospheric haze with distance from the camera
  float dist = uAsc > 0.0 ? length(vP - cameraPosition) : length(vec3(p - uCam.xy, uCam.z));
  col *= 1.0 + 0.07 * uPulse;                    // the whole deck breathes with the kick
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col = mix(col, vec3(lum) * vec3(0.8, 0.82, 0.9), uSag * 0.55) * (1.0 - 0.25 * uSag);
  col = mix(col, uHaze, smoothstep(uFadeNear, uFadeFar, dist)); // same curve as THREE.Fog
  if (uAsc > 0.0) {
    // from space: a lit ball with a darkened limb and a thin bright rim of atmosphere
    vec3 N = normalize(vP - uPC), V = normalize(cameraPosition - vP);
    float mu = clamp(dot(N, V), 0.0, 1.0);
    float lam = clamp(dot(N, uSun), 0.0, 1.0);
    vec3 lit = col * (0.18 + 0.95 * lam) * (0.45 + 0.55 * pow(mu, 0.4));
    lit = mix(lit, vec3(0.98, 0.8, 0.62) * (0.25 + 0.8 * lam), pow(1.0 - mu, 5.0) * 0.8);
    col = mix(col, lit, uAsc);
  }
  gl_FragColor = vec4(toLin(max(col, vec3(0.0))) * 0.74, 1.0);
}
`;

const skyFrag = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uHaze;
uniform float uSpace;     // the finale: 0 = the sky over the deck, 1 = space
uniform vec3 uPC;
uniform float uPlanetR;
uniform vec3 uSun;
float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.2, 1.0);
  vec3 top = vec3(0.10, 0.07, 0.09);
  vec3 mid = vec3(0.42, 0.27, 0.22);
  vec3 c = mix(uHaze, mid, smoothstep(0.0, 0.08, h));
  c = mix(c, top, smoothstep(0.08, 0.6, h));
  if (uSpace > 0.0) {
    // stars
    vec3 q = d * 110.0, id = floor(q), f = fract(q) - 0.5;
    float r = h31(id);
    vec3 off = (vec3(h31(id + 1.7), h31(id + 3.1), h31(id + 5.3)) - 0.5) * 0.6;
    float st = step(0.94, r) * smoothstep(0.17, 0.0, length(f - off)) * (0.3 + 1.4 * pow(h31(id + 9.1), 3.0));
    vec3 sc = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.85, 0.7), h31(id + 4.4));
    vec3 space = vec3(0.006, 0.006, 0.014) + sc * st;
    // the atmosphere: a thin glow hugging the limb (closest approach of the view ray)
    vec3 oc = cameraPosition - uPC;
    float tca = -dot(oc, d);
    float dd = sqrt(max(dot(oc, oc) - tca * tca, 0.0));
    float above = max(dd - uPlanetR, 0.0) / uPlanetR;
    float lit = 0.35 + 0.65 * clamp(dot(normalize(oc + d * tca), uSun) + 0.3, 0.0, 1.0);
    float glow = tca > 0.0 ? (exp(-above / 0.012) * 0.9 + exp(-above / 0.05) * 0.25) * lit : 0.0;
    space += glow * vec3(1.0, 0.72, 0.5);
    c = mix(c, space, uSpace);
  }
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
    uBend: { value: 0 },
    uPlanetR: { value: 600 },
    uGround: { value: new THREE.Vector2() },
    uAsc: { value: 0 },
    uPC: { value: new THREE.Vector3() },
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uSpace: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, depthWrite: false });
  const geo = new THREE.PlaneGeometry(1, 1, 128, 128); // subdivided: the finale bends it onto a sphere
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  // sky dome (only visible when the camera looks toward the horizon)
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { uHaze: uniforms.uHaze, uSpace: uniforms.uSpace, uPC: uniforms.uPC, uPlanetR: uniforms.uPlanetR, uSun: uniforms.uSun },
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
    if (uniforms.uBend.value > 0) mesh.position.set(uniforms.uGround.value.x, -0.01, uniforms.uGround.value.y); // the finale: centred on the planet
    else mesh.position.set(camPos.x, -0.01, camPos.z);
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
        if (st.fig8) {
          const pe = st.fig8.peanut, [A, B] = st.fig8.lobes;
          data[o + 32] = -1; data[o + 33] = pe.rot; data[o + 34] = pe.rho; data[o + 35] = pe.hw;
          data[o + 36] = A.cx; data[o + 37] = A.cy; data[o + 38] = pe.Ra; data[o + 39] = A.minRing;
          data[o + 40] = B.cx; data[o + 41] = B.cy; data[o + 42] = pe.Rb; data[o + 43] = B.minRing;
        } else {
          const ea = st.ea || CFG.ringR0, eb = st.eb || CFG.ringR0;
          data[o + 32] = ea; data[o + 33] = eb; data[o + 34] = st.rot || 0; data[o + 35] = lanePerimeter(st, CFG.ringR0) / (2 * Math.PI);
        }
      }
    }
    tex.needsUpdate = true;
    const n = Math.min(FLOW_STORMS, flow.length);
    uniforms.uCount.value = n;
    for (let i = 0; i < n; i++) {
      const f = flow[i];
      const L = laneState(f);
      const dirOut = L && (L.mask >> (f.n - 1)) & 1 ? 1 : -1; // the outer lane's sense drives the swirl
      uniforms.uFlow.value[i].set(f.cx, f.cy, f.outerR, dirOut);
      uniforms.uFlowE.value[i].set(Math.cos(f.rot || 0), Math.sin(f.rot || 0), (f.outerB || f.outerR) / f.outerR, 0);
    }
    uniforms.uHi.value = hi;
    uniforms.uOrbit.value = orbit;
    uniforms.uSag.value = sag || 0;
  }
  return { scene, mesh, uniforms, update };
}
