// Procedural biomechanical creature models: armored plates, glowing seams,
// pistons and fins. No external assets. Forward = +X, up = +Y.
import * as THREE from 'three';

const geoCache = {};
function cached(key, fn) { return geoCache[key] || (geoCache[key] = fn()); }

export const ACCENT = {
  player: new THREE.Color(0.06, 0.78, 1.1),
  food: new THREE.Color(0.16, 2.0, 0.4),
  threat: new THREE.Color(2.6, 0.14, 0.07),
  amber: new THREE.Color(2.2, 0.95, 0.08),
};

function hullMaterial(tint = 0x3a3f46, metal = 0.85, rough = 0.38) {
  return new THREE.MeshStandardMaterial({ color: tint, metalness: metal, roughness: rough, flatShading: true });
}
function glowMaterial(color) {
  return new THREE.MeshBasicMaterial({ color: color.clone(), toneMapped: false });
}

// --- shared geometries ---------------------------------------------------
function sharkBodyGeo() {
  return cached('sharkBody', () => {
    // spindle profile along the axis, revolved, then laid along +X
    const pts = [];
    const prof = [[0, 0.0], [0.06, 0.09], [0.16, 0.15], [0.3, 0.18], [0.46, 0.17], [0.62, 0.13], [0.78, 0.08], [0.9, 0.05], [1.0, 0.03]];
    // nose at t=0; flip so the nose ends up at +X
    for (const [t, r] of prof) pts.push(new THREE.Vector2(r, 1 - t));
    pts.reverse();
    const g = new THREE.LatheGeometry(pts, 7);
    g.rotateZ(-Math.PI / 2);          // axis Y -> +X (tail at x=0, nose at x=1)
    g.translate(-0.58, 0, 0);
    g.scale(1, 0.72, 1);
    g.computeVertexNormals();
    return g;
  });
}
function finGeo(points, depth = 0.015) {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) s.lineTo(points[i][0], points[i][1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return g;
}
const dorsalGeo = () => cached('dorsal', () => finGeo([[0.12, 0], [-0.12, 0.26], [-0.2, 0.24], [-0.14, 0]]));
const caudalGeo = () => cached('caudal', () => {
  const g = finGeo([[0, 0], [-0.22, 0.26], [-0.3, 0.27], [-0.14, 0.02], [-0.3, -0.18], [-0.24, -0.19], [0, 0]], 0.02);
  g.rotateX(Math.PI / 2); // lay flat-ish so it reads from above: vertical fin seen edge-on otherwise
  return g;
});
const pectoralGeo = () => cached('pect', () => {
  const g = finGeo([[0.08, 0], [-0.16, 0.3], [-0.24, 0.28], [-0.1, 0]], 0.015);
  g.rotateX(Math.PI / 2);
  return g;
});
const seamGeo = () => cached('seam', () => new THREE.TorusGeometry(1, 0.03, 4, 14));
const pistonGeo = () => cached('piston', () => { const g = new THREE.CylinderGeometry(0.018, 0.018, 0.22, 5); g.rotateZ(Math.PI / 2); return g; });
const eyeGeo = () => cached('eye', () => new THREE.SphereGeometry(0.028, 6, 4));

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
    const t = new THREE.CanvasTexture(c);
    return t;
  });
}
function haloMesh(color, size) {
  const geo = cached('haloGeo', () => { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; });
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    map: haloTexture(), color: color.clone().multiplyScalar(0.35), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
  }));
  m.scale.setScalar(size);
  m.position.y = -0.2;
  m.renderOrder = 2;
  return m;
}

// dark contact shadow: separates creatures from the bright cloud deck
function shadowMesh(size, opacity) {
  const geo = cached('haloGeo', () => { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; });
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    map: haloTexture(), color: 0x000000, transparent: true, opacity, depthWrite: false,
  }));
  m.scale.set(size, 1, size * 0.7);
  m.position.y = -0.3;
  m.renderOrder = 1;
  return m;
}

// --- shark ----------------------------------------------------------------
export function buildShark(accent, { hull = 0x3b4048, size = 1, metal = 0.85, shadow = 0.35 } = {}) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const hullMat = hullMaterial(hull, metal, 0.42);
  const darkMat = hullMaterial(0x15191e, metal, 0.5);
  const glow = glowMaterial(accent);

  const b = new THREE.Mesh(sharkBodyGeo(), hullMat);
  body.add(b);
  // armored plate seams
  const seams = [];
  for (const [x, r] of [[0.28, 0.15], [0.1, 0.18], [-0.1, 0.165], [-0.28, 0.12]]) {
    const s = new THREE.Mesh(seamGeo(), glow);
    s.scale.set(r * 1.02, r * 0.74, 0.5);
    s.rotation.y = Math.PI / 2;
    s.position.x = x;
    body.add(s); seams.push(s);
  }
  // dorsal ridge seam (long glowing line along the back)
  const ridge = new THREE.Mesh(cached('ridge', () => new THREE.BoxGeometry(0.62, 0.012, 0.022)), glow);
  ridge.position.set(0.02, 0.13, 0);
  body.add(ridge);
  const dorsal = new THREE.Mesh(dorsalGeo(), darkMat);
  dorsal.position.set(0.02, 0.1, 0);
  body.add(dorsal);
  // pectorals
  const pl = new THREE.Mesh(pectoralGeo(), darkMat);
  pl.position.set(0.12, -0.03, 0.12); pl.rotation.y = 0.15;
  const pr = new THREE.Mesh(pectoralGeo(), darkMat);
  pr.scale.z = -1; pr.position.set(0.12, -0.03, -0.12); pr.rotation.y = -0.15;
  body.add(pl, pr);
  // pistons along the flanks
  for (const z of [0.1, -0.1]) {
    const p = new THREE.Mesh(pistonGeo(), glow);
    p.position.set(-0.2, 0.02, z * 0.95);
    body.add(p);
  }
  // eyes
  for (const z of [0.075, -0.075]) {
    const e = new THREE.Mesh(eyeGeo(), glow);
    e.position.set(0.47, 0.04, z);
    body.add(e);
  }
  // tail assembly (pivots for the beat-synced sweep)
  const tail = new THREE.Group();
  tail.position.set(-0.5, 0, 0);
  body.add(tail);
  const stalk = new THREE.Mesh(cached('stalk', () => { const g = new THREE.ConeGeometry(0.05, 0.22, 6); g.rotateZ(Math.PI / 2); g.translate(-0.08, 0, 0); return g; }), hullMat);
  tail.add(stalk);
  const tail2 = new THREE.Group();
  tail2.position.set(-0.17, 0, 0);
  tail.add(tail2);
  const caudal = new THREE.Mesh(caudalGeo(), darkMat);
  tail2.add(caudal);
  const tseam = new THREE.Mesh(seamGeo(), glow);
  tseam.scale.set(0.05, 0.05, 0.5); tseam.rotation.y = Math.PI / 2;
  tail2.add(tseam);

  const halo = haloMesh(accent, 1.7);
  root.add(halo);
  root.add(shadowMesh(1.6, shadow));
  root.scale.setScalar(size);
  return { root, body, tail, tail2, glow, halo, seams, kind: 'shark' };
}

// --- blowfish ---------------------------------------------------------------
const fishBodyGeo = () => cached('fishBody', () => new THREE.IcosahedronGeometry(0.26, 1));
const spikeGeo = () => cached('spike', () => { const g = new THREE.ConeGeometry(0.035, 0.16, 4); g.translate(0, 0.08, 0); return g; });

export function buildBlowfish(accent) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const hullMat = hullMaterial(0x4a4038);
  const glow = glowMaterial(accent);
  const shell = new THREE.Mesh(fishBodyGeo(), hullMat);
  body.add(shell);
  // equatorial and meridian seams
  const eq = new THREE.Mesh(seamGeo(), glow);
  eq.scale.set(0.265, 0.265, 0.6); eq.rotation.x = Math.PI / 2;
  const mer = new THREE.Mesh(seamGeo(), glow);
  mer.scale.set(0.265, 0.265, 0.6);
  body.add(eq, mer);
  // spikes on icosahedron vertices (hidden when resting)
  const spikes = new THREE.Group();
  const ico = new THREE.IcosahedronGeometry(0.25, 0);
  const pos = ico.attributes.position;
  const seen = new Set();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i);
    const key = v.toArray().map((x) => x.toFixed(3)).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const s = new THREE.Mesh(spikeGeo(), glow);
    s.position.copy(v);
    s.quaternion.setFromUnitVectors(up, v.clone().normalize());
    spikes.add(s);
  }
  body.add(spikes);
  // little tail fin and eyes
  const tail = new THREE.Mesh(cached('ftail', () => finGeo([[0, 0], [-0.14, 0.1], [-0.14, -0.1]], 0.02)), hullMaterial(0x2a2420));
  tail.position.set(-0.24, 0, 0);
  tail.rotation.x = Math.PI / 2;
  body.add(tail);
  for (const z of [0.12, -0.12]) {
    const e = new THREE.Mesh(eyeGeo(), glow);
    e.position.set(0.2, 0.08, z);
    body.add(e);
  }
  const halo = haloMesh(accent, 1.15);
  root.add(halo);
  root.add(shadowMesh(0.9, 0.3));
  return { root, body, spikes, tail, glow, halo, kind: 'fish' };
}
