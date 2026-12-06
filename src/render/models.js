// Creature models: smooth, organic forms wearing painted hides that belong to
// the cloud deck (assets/creatures/*.webp). Gameplay colour lives in the hide's
// own seams: food glows green, threats glow ember-red, the player cyan-white.
// Forward = +X, up = +Y. Textures load in the background; until they arrive the
// materials fall back to a flat hide colour (the title never waits for them).
import * as THREE from 'three';

const geoCache = {};
function cached(key, fn) { return geoCache[key] || (geoCache[key] = fn()); }

export const ACCENT = {
  player: new THREE.Color(0.35, 1.25, 1.6),
  food: new THREE.Color(0.25, 1.9, 0.45),
  threat: new THREE.Color(2.6, 0.32, 0.08),
  amber: new THREE.Color(2.2, 1.0, 0.12),
};

// ---------------------------------------------------------------- textures
const TEX_FILES = {
  hide: 'shark-hide.webp', belly: 'shark-belly.webp', fishRest: 'blowfish-rest.webp',
  fishArmed: 'blowfish-armed.webp', fin: 'fin-membrane.webp',
};
const shared = {
  tex: {},
  uLoaded: { value: 0 },
};
/** start loading the hide textures (relative URLs: works from any static host / GitHub Pages) */
export function loadCreatureTextures(maxAniso = 8) {
  if (shared.started) return;
  shared.started = true;
  const loader = new THREE.TextureLoader();
  let pending = Object.keys(TEX_FILES).length;
  for (const [k, f] of Object.entries(TEX_FILES)) {
    const t = loader.load(`assets/creatures/${f}`, () => {
      if (--pending === 0) shared.uLoaded.value = 1;
    }, undefined, () => { /* keep the flat fallback colour */ });
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = k === 'fin' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    shared.tex[k] = t;
  }
}
function tex(k) {
  if (!shared.tex[k]) loadCreatureTextures();
  return shared.tex[k];
}

/**
 * Painted-hide material: a matte MeshStandardMaterial whose albedo comes from
 * the painted textures (with a flat fallback), plus glowing seams (the dark
 * grooves of the paint pick up the gameplay colour), a soft warm rim light so
 * the creature lifts off the deck, and for lowfish a slowfish -> blowfish crossfade.
 */
function hideMaterial(kind, { tint = new THREE.Color(1, 1, 1), fallback = new THREE.Color(0.62, 0.44, 0.32), repeat = [1, 1], glowCol, glowAmt = 0.6, line = 0, seam = 0.12, pale = 0 } = {}) {
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.9, metalness: kind === 'fin' ? 0.05 : 0.15, envMapIntensity: 0.12,
  });
  m.defines = { USE_UV: '' };
  const u = {
    uLoaded: shared.uLoaded,
    tA: { value: tex(kind === 'fish' ? 'fishRest' : kind === 'fin' ? 'fin' : 'hide') },
    tB: { value: tex(kind === 'fish' ? 'fishArmed' : 'belly') },
    uRepeat: { value: new THREE.Vector2(repeat[0], repeat[1]) },
    uTint: { value: tint },
    uFallback: { value: fallback },
    uGlowCol: { value: glowCol || new THREE.Color(0, 0, 0) },
    uGlowAmt: { value: glowAmt },
    uArmed: { value: 0 },
    uLine: { value: line },
    uSeam: { value: seam },
    uPale: { value: pale },
    uRim: { value: new THREE.Color(1.0, 0.84, 0.66).multiplyScalar(0.15) },
  };
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjN;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvObjN = objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vObjN;
uniform sampler2D tA, tB;
uniform float uLoaded, uGlowAmt, uArmed, uLine, uSeam, uPale;
uniform vec2 uRepeat;
uniform vec3 uTint, uFallback, uGlowCol, uRim;
float hideGroove;`)
      .replace('#include <map_fragment>', `
{
  vec2 tuv = vUv * uRepeat;
  vec3 c = texture2D(tA, tuv).rgb;
  ${kind === 'fish' ? `
  // a slowfish's hide is washed towards grey so the green tint reads; a blowfish keeps its fissured paint
  vec3 restC = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), 0.8) * 1.7;
  c = mix(restC, texture2D(tB, tuv).rgb, uArmed);` : ''}
  ${kind === 'shark' ? `
  // pale ribbed belly blended in by the surface's facing
  vec3 bel = texture2D(tB, vec2(tuv.x * 1.3, tuv.y * 2.0)).rgb;
  c = mix(c, bel, smoothstep(-0.05, -0.45, normalize(vObjN).y));` : ''}
  float lum = dot(c, vec3(0.3, 0.55, 0.15));
  hideGroove = smoothstep(${kind === 'fish' ? '0.07, 0.025' : '0.05, 0.018'}, lum); // linear-space luminance of the painted grooves
  c = mix(uFallback, c, uLoaded);
  c = mix(c, vec3(0.78, 0.82, 0.74) * (0.75 + 0.5 * dot(c, vec3(0.3, 0.55, 0.15))), uPale) * uTint; // pale hides (juveniles)
  diffuseColor.rgb *= c;
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // gameplay colour lives in the hide: glowing seams / fissures / markings
  float g = hideGroove * uLoaded;
  ${kind === 'shark' ? `
  // restrained markings: one thin stripe down the back and faint gill slits.
  // v: 0 / 0.5 = the flanks, 0.25 = the back.
  float vy = vUv.y;
  float ridge = smoothstep(0.016, 0.004, abs(vy - 0.25)) * smoothstep(0.1, 0.2, vUv.x) * smoothstep(0.8, 0.55, vUv.x);
  float flank = min(min(abs(vy), abs(vy - 0.5)), abs(vy - 1.0));
  float gills = smoothstep(0.12, 0.02, abs(fract(vUv.x * 70.0) - 0.5) - 0.36) * step(0.19, vUv.x) * step(vUv.x, 0.262) * smoothstep(0.09, 0.05, flank);
  g = g * uSeam + uLine * (ridge * 0.9 + gills * 0.12);` : ''}
  ${kind === 'fish' ? `
  // slowfish markings: rows of bioluminescent spots along the body; they drain away as it
  // arms, when the glowing fissures take over (v runs nose -> tail, u around the body)
  // u: 0 = back, 0.25 / 0.75 = flanks, 0.5 = belly. Two rows of spots down each flank, a dorsal line.
  float du = min(min(abs(vUv.x - 0.18), abs(vUv.x - 0.32)), min(abs(vUv.x - 0.68), abs(vUv.x - 0.82)));
  float rowsOff = step(0.5, fract(vUv.x * 2.0 + 0.32)) * 0.5; // stagger the upper and lower rows
  float sv2 = fract(vUv.y * 8.0 + rowsOff) - 0.5;
  float spot = smoothstep(0.03, 0.015, length(vec2(du, sv2 * 0.11))) * step(0.14, vUv.y) * step(vUv.y, 0.86);
  float dors = smoothstep(0.022, 0.008, min(vUv.x, 1.0 - vUv.x)) * step(0.2, vUv.y) * step(vUv.y, 0.8);
  spot = max(spot, dors * 0.8);
  g = max(g * 0.5, spot * (1.0 - uArmed) * 1.6);` : ''}
  ${kind === 'spine' ? 'g = smoothstep(0.35, 0.95, vUv.y);' : ''}
  ${kind === 'fin' ? 'g = g * uSeam * 0.6 + uLine * smoothstep(0.9, 0.99, vUv.y) * 0.45; // marked fin edges' : ''}
  totalEmissiveRadiance += uGlowCol * g * uGlowAmt;
  // soft warm rim: separates the creature from the deck like backlit cloud edges
  float ndv = abs(dot(normal, normalize(vViewPosition)));
  totalEmissiveRadiance += uRim * pow(1.0 - ndv, 3.0);
}`);
  };
  m.customProgramCacheKey = () => 'hide-' + kind;
  return m;
}

// ---------------------------------------------------------------- geometry
// body radius from nose (t=0) to tail base (t=1): conical snout, deep chest, slim peduncle
const PROFILE = [[0, 0.004], [0.03, 0.046], [0.1, 0.105], [0.2, 0.16], [0.32, 0.198], [0.45, 0.192], [0.6, 0.152], [0.75, 0.098], [0.9, 0.05], [1, 0.034]];
function profile(t) {
  for (let i = 1; i < PROFILE.length; i++) {
    const [t1, r1] = PROFILE[i];
    if (t <= t1) {
      const [t0, r0] = PROFILE[i - 1];
      const k = (t - t0) / (t1 - t0), sk = k * k * (3 - 2 * k);
      return r0 + (r1 - r0) * (0.5 * k + 0.5 * sk);
    }
  }
  return 0.03;
}
/** shark body: smooth tapered tube along +X; UV u = head->tail, v = around (v=0.25 is the back) */
function sharkBodyGeo() {
  return cached('sharkBody', () => {
    const NL = 48, NR = 28;
    const x0 = 0.52, x1 = -0.56; // nose .. tail base
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= NL; i++) {
      const t = i / NL;                         // 0 nose .. 1 tail
      const x = x0 + (x1 - x0) * t;
      // rounded conical snout, deep chest, long tapering peduncle
      const r = profile(t);
      const yc = -0.025 * Math.pow(1 - t, 5) + 0.01 * t;
      for (let j = 0; j <= NR; j++) {
        const a = (j / NR) * Math.PI * 2;
        const s = Math.sin(a), c = Math.cos(a);
        const ry = r * (s > 0 ? 0.92 : 0.74);    // flatter belly
        pos.push(x, yc + ry * s, r * 0.94 * c);
        uv.push(t, j / NR);
      }
    }
    for (let i = 0; i < NL; i++) for (let j = 0; j < NR; j++) {
      const a = i * (NR + 1) + j, b = a + NR + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  });
}

/**
 * A fin from an outline in its own plane (x along the body, y = span, root at y = 0),
 * extruded with a rounded bevel so it keeps a visible edge when seen side-on.
 * Planar UVs: root at v = 0, tip at v = 1.
 */
function finGeo(key, outline, thick = 0.02) {
  return cached(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(outline[0][0], outline[0][1]);
    for (let i = 1; i < outline.length; i++) {
      const [x, y] = outline[i];
      const [px, py] = outline[i - 1];
      shape.quadraticCurveTo(px + (x - px) * 0.5 + (y - py) * 0.12, py + (y - py) * 0.5 - (x - px) * 0.12, x, y);
    }
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: thick * 0.4, bevelEnabled: true, bevelThickness: thick * 0.3, bevelSize: thick * 0.25, bevelSegments: 2, curveSegments: 10,
    });
    g.translate(0, 0, -thick * 0.2);
    const p = g.attributes.position;
    let minX = Infinity, maxX = -Infinity, maxY = 0;
    for (let i = 0; i < p.count; i++) { minX = Math.min(minX, p.getX(i)); maxX = Math.max(maxX, p.getX(i)); maxY = Math.max(maxY, Math.abs(p.getY(i))); }
    const uvs = [];
    for (let i = 0; i < p.count; i++) uvs.push((p.getX(i) - minX) / (maxX - minX), Math.abs(p.getY(i)) / maxY);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.computeVertexNormals();
    return g;
  });
}
// big, readable silhouettes: wing-like pectorals, a tall dorsal and a sweeping crescent tail
const DORSAL = [[0.17, 0], [0.07, 0.16], [-0.05, 0.34], [-0.12, 0.35], [-0.12, 0.2], [-0.18, 0]];
// pectorals: short span, strongly swept back, so the whole shark fits inside its own lane
const PECT = [[0.12, 0], [0.03, 0.1], [-0.11, 0.23], [-0.24, 0.3], [-0.26, 0.26], [-0.16, 0.11], [-0.11, 0]];
const CAUDAL_UP = [[0.05, 0], [-0.07, 0.14], [-0.3, 0.42], [-0.37, 0.44], [-0.27, 0.15], [-0.17, 0]];
const CAUDAL_DN = [[0.05, 0], [-0.07, 0.1], [-0.24, 0.27], [-0.29, 0.25], [-0.19, 0.06], [-0.13, 0]];
const SMALL = [[0.05, 0], [-0.02, 0.07], [-0.08, 0.08], [-0.07, 0]];

const eyeGeo = () => cached('eye', () => new THREE.SphereGeometry(0.024, 12, 8));

export function haloTexture() {
  return cached('haloTex', () => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.22, 'rgba(255,255,255,0.55)');
    grd.addColorStop(0.5, 'rgba(255,255,255,0.1)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  });
}
/** soft under-glow in the gameplay colour (green food, red threat, cyan player) */
function haloMesh(color, size) {
  const geo = cached('haloGeo', () => { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; });
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    map: haloTexture(), color: color.clone().multiplyScalar(0.18), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
  }));
  m.scale.setScalar(size);
  m.position.y = -0.2;
  m.renderOrder = 2;
  return m;
}
/** dark contact shadow: separates creatures from the bright cloud deck */
function shadowMesh(size, opacity, aspect = 0.7) {
  const geo = cached('haloGeo', () => { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; });
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    map: haloTexture(), color: 0x000000, transparent: true, opacity, depthWrite: false,
  }));
  m.scale.set(size, 1, size * aspect);
  m.position.y = -0.3;
  m.renderOrder = 1;
  return m;
}

/** shared glow colour holder: renderer code sets model.glow.color every frame */
function glowHolder(accent, mats) {
  const color = accent.clone();
  for (const m of mats) m.userData.u.uGlowCol.value = color;
  return { color };
}

// ---------------------------------------------------------------- shark
/**
 * @param accent marking colour (player cyan, juvenile green, predator red)
 * @param opts.size overall scale, opts.tint hide multiplier, opts.shadow contact-shadow opacity
 * @param opts.len body length relative to the player's (span unchanged, so fins stay in-lane)
 * @param opts.role 'player' | 'pred' (char-black, red-hot seams, heavy head, extra dorsals) |
 *   'juv' (pale, bright green markings, stubby, big eyes)
 */
export function buildShark(accent, { size = 1, tint, shadow = 0.55, len = 1, role = 'player' } = {}) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const pred = role === 'pred', juv = role === 'juv';
  // darker than the lanes beneath it so the silhouette pops on tan and blue alike
  const hideTint = tint || new THREE.Color(0.6, 0.6, 0.66);
  const seam = pred ? 1.1 : juv ? 1.3 : 0.12;
  const line = pred ? 1.6 : juv ? 2.4 : 1;
  const pale = juv ? 0.8 : 0;
  const hull = hideMaterial('shark', { tint: hideTint, repeat: [1.75 * len, 1], glowAmt: pred ? 0.9 : 0.6, line, seam, pale, fallback: new THREE.Color(0.42, 0.32, 0.27) });
  const finMat = hideMaterial('fin', { tint: hideTint.clone().multiplyScalar(0.8), glowAmt: pred ? 0.9 : 0.6, line: line * (pred || juv ? 1.6 : 1), seam, pale, fallback: new THREE.Color(0.4, 0.3, 0.25) });
  const glow = glowHolder(accent, [hull, finMat]);
  const X = (x) => x * len; // positions along the body stretch with its length

  const hullMesh = new THREE.Mesh(sharkBodyGeo(), hull);
  // juveniles are stubby and a little plump; predators long with a deep, heavy front
  hullMesh.scale.set(len, juv ? 1.12 : 1, juv ? 1.08 : 1);
  body.add(hullMesh);
  if (pred) {
    // a heavy head and jaw: a second hull, short and deep, over the front third
    const head = new THREE.Mesh(sharkBodyGeo(), hull);
    head.scale.set(len * 0.42, 1.22, 1.08);
    head.position.set(X(0.52) - 0.52 * len * 0.42, -0.015, 0);
    body.add(head);
  }
  // tall dorsal (more and larger on a predator), small second dorsal and anal fin
  const finK = pred ? 1.3 : juv ? 0.8 : 1;
  const dorsal = new THREE.Mesh(finGeo('dorsal', DORSAL, 0.03), finMat);
  dorsal.position.set(X(0.06), 0.16, 0);
  dorsal.scale.set(finK, finK, 1);
  body.add(dorsal);
  if (pred) {
    for (const [x, k] of [[-0.16, 0.85], [-0.33, 0.6]]) {
      const d = new THREE.Mesh(finGeo('dorsal', DORSAL, 0.03), finMat);
      d.position.set(X(x), 0.13, 0);
      d.scale.set(k * 1.2, k * 1.2, 1);
      body.add(d);
    }
  }
  const d2 = new THREE.Mesh(finGeo('small', SMALL), finMat);
  d2.position.set(X(-0.36), 0.06, 0);
  const anal = new THREE.Mesh(finGeo('small', SMALL), finMat);
  anal.position.set(X(-0.34), -0.05, 0); anal.scale.y = -1;
  body.add(d2, anal);
  // pectorals spread like wings, drooping slightly: the shape you read from above and behind
  for (const sgn of [1, -1]) {
    const pf = new THREE.Mesh(finGeo('pect', PECT, 0.032), finMat);
    pf.position.set(X(0.14), -0.06, 0.11 * sgn);
    pf.rotation.x = sgn * (Math.PI / 2 + 0.22); // span along +-z, drooping ~12 degrees
    if (pred) pf.scale.set(1.35, 1, 1); // longer chord, same span
    body.add(pf);
  }
  // eyes: dark, with a glint of the marking colour (big, bright and round on a juvenile)
  const eyeMat = new THREE.MeshStandardMaterial({ color: juv ? 0x0a0a0a : 0x120c0a, roughness: 0.3, metalness: 0.1, emissive: accent.clone().multiplyScalar(pred ? 1.4 : 0.5) });
  for (const z of [0.078, -0.078]) {
    const e = new THREE.Mesh(eyeGeo(), eyeMat);
    e.position.set(X(0.39), 0.04, z * (juv ? 1.2 : 1));
    if (juv) {
      e.scale.setScalar(2.3);
      const scl = new THREE.Mesh(eyeGeo(), new THREE.MeshStandardMaterial({ color: 0xe8f0dc, roughness: 0.4 }));
      scl.scale.setScalar(1.35); scl.position.set(-0.006, 0, 0);
      e.add(scl);
    }
    body.add(e);
  }
  // tail: pivots at the peduncle for the beat-synced stroke
  const tail = new THREE.Group();
  tail.position.set(X(-0.54), 0.01, 0);
  body.add(tail);
  const tail2 = new THREE.Group();
  tail2.position.set(-0.02, 0, 0);
  tail.add(tail2);
  const up = new THREE.Mesh(finGeo('cup', CAUDAL_UP, 0.04), finMat);
  const dn = new THREE.Mesh(finGeo('cdn', CAUDAL_DN, 0.04), finMat);
  dn.scale.y = -1;
  tail2.add(up, dn);
  if (pred) tail2.scale.set(1.3, 1.2, 1);
  if (juv) tail2.scale.set(0.8, 0.85, 1);
  // keep the body centred on the creature's position whatever its length
  body.position.x = 0.1 * (len - 1);

  // rivals wear their colour as an under-glow too, so it reads at a distance
  const halo = haloMesh(accent, pred ? 1.2 + 1.3 * len : 1.4);
  halo.visible = role !== 'player';
  halo.scale.z *= pred ? 0.55 : 1;
  root.add(halo);
  const sh = shadowMesh(1.6 * Math.max(1, len * 0.9), shadow, 0.75 / Math.max(1, len * 0.8));
  root.add(sh);
  root.scale.setScalar(size);
  return { root, body, tail, tail2, glow, halo, shadow: sh, seams: [], kind: 'shark', role, mats: [hull, finMat] };
}

// ---------------------------------------------------------------- lowfish (slowfish / blowfish)
const fishBodyGeo = () => cached('fishBody', () => {
  const g = new THREE.SphereGeometry(0.26, 40, 28);
  g.rotateZ(-Math.PI / 2); // poles along X so the seam/poles sit at mouth and tail
  g.scale(1.08, 1, 1);
  return g;
});
const spineGeo = () => cached('spine', () => { const g = new THREE.ConeGeometry(0.03, 0.15, 10); g.translate(0, 0.075, 0); return g; });

export function buildBlowfish(accent) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const skin = hideMaterial('fish', { repeat: [2, 1], glowAmt: 0.35, fallback: new THREE.Color(0.75, 0.6, 0.45) });
  const spineMat = hideMaterial('spine', { repeat: [1, 1], glowAmt: 0.9, fallback: new THREE.Color(0.55, 0.36, 0.25), tint: new THREE.Color(0.8, 0.7, 0.65) });
  const finMat = hideMaterial('fin', { fallback: new THREE.Color(0.8, 0.62, 0.48) });
  const glow = glowHolder(accent, [skin, spineMat]);
  body.add(new THREE.Mesh(fishBodyGeo(), skin));

  // spines (fibonacci sphere), extend when armed
  const spikes = new THREE.Group();
  const N = 34, upV = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N;
    const r = Math.sqrt(1 - y * y), a = i * 2.39996;
    const v = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    if (v.x > 0.82 || v.x < -0.85) continue; // keep the face and tail clear
    const s = new THREE.Mesh(spineGeo(), spineMat);
    s.position.copy(v).multiplyScalar(0.235);
    s.quaternion.setFromUnitVectors(upV, v);
    spikes.add(s);
  }
  body.add(spikes);
  // tail fin, little pectorals
  const tail = new THREE.Mesh(finGeo('ftail', [[0.02, 0], [-0.08, 0.1], [-0.13, 0.11], [-0.1, 0], [-0.13, -0.11], [-0.08, -0.1], [0.02, 0]]), finMat);
  tail.position.set(-0.27, 0, 0);
  body.add(tail);
  for (const sgn of [1, -1]) {
    const pf = new THREE.Mesh(finGeo('fpect', [[0.03, 0], [-0.03, 0.07], [-0.08, 0.075], [-0.05, 0]]), finMat);
    pf.position.set(0.04, -0.02, 0.24 * sgn);
    pf.rotation.set(sgn * (Math.PI / 2 + 0.2), 0, 0);
    body.add(pf);
  }
  // eyes: cream sclera, dark pupil
  const scl = new THREE.MeshStandardMaterial({ color: 0xe8dcc4, roughness: 0.4 });
  const pup = new THREE.MeshStandardMaterial({ color: 0x0c0806, roughness: 0.2 });
  for (const z of [0.1, -0.1]) {
    const e = new THREE.Mesh(cached('feye', () => new THREE.SphereGeometry(0.045, 14, 10)), scl);
    e.position.set(0.2, 0.08, z);
    const p = new THREE.Mesh(cached('fpup', () => new THREE.SphereGeometry(0.024, 10, 8)), pup);
    p.position.set(0.035, 0.004, z * 0.25);
    e.add(p);
    body.add(e);
  }
  const halo = haloMesh(accent, 1.1);
  root.add(halo);
  const sh = shadowMesh(0.9, 0.38);
  root.add(sh);
  return { root, body, spikes, tail, glow, halo, shadow: sh, kind: 'fish', skin, mats: [skin, spineMat, finMat] };
}
