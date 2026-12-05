// Particle bursts, wake trails, shockwaves and screen shake.
import * as THREE from 'three';

const MAX = 4000;

const vert = /* glsl */ `
attribute float aSize;
attribute vec4 aColor;
varying vec4 vColor;
uniform float uScale;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;
const frag = /* glsl */ `
varying vec4 vColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.0, length(d));
  gl_FragColor = vec4(vColor.rgb * vColor.a * a, 1.0);
}
`;

export class FX {
  constructor(scene) {
    this.scene = scene;
    this.pos = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 4);
    this.base = new Float32Array(MAX * 4);
    this.size = new Float32Array(MAX);
    this.life = new Float32Array(MAX);
    this.maxLife = new Float32Array(MAX);
    this.drag = new Float32Array(MAX);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.uniforms = { uScale: { value: 300 } };
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, uniforms: this.uniforms,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.shakeAmt = 0;
    this.waves = [];
    this.waveGeo = new THREE.RingGeometry(0.85, 1, 64);
    this.waveGeo.rotateX(-Math.PI / 2);
  }

  /** x, y in sim coordinates */
  emit(x, y, h, vx, vy, vh, color, size, life, drag = 1.5) {
    const i = this.next; this.next = (this.next + 1) % MAX;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = h; this.pos[i * 3 + 2] = -y;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vh; this.vel[i * 3 + 2] = -vy;
    this.base[i * 4] = color.r; this.base[i * 4 + 1] = color.g; this.base[i * 4 + 2] = color.b; this.base[i * 4 + 3] = 1;
    this.size[i] = size;
    this.life[i] = life; this.maxLife[i] = life; this.drag[i] = drag;
  }

  burst(x, y, color, n, speed, size, life, h = 0.3) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.9);
      this.emit(x, y, h, Math.cos(a) * s, Math.sin(a) * s, (Math.random() * 0.8 + 0.2) * speed * 0.6, color, size * (0.5 + Math.random()), life * (0.6 + Math.random() * 0.6));
    }
  }

  wave(x, y, color, maxR, dur) {
    const m = new THREE.Mesh(this.waveGeo, new THREE.MeshBasicMaterial({
      color: color.clone(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    m.position.set(x, 0.1, -y);
    m.renderOrder = 4;
    this.scene.add(m);
    this.waves.push({ m, t: 0, dur, maxR, color: color.clone() });
  }

  shake(a) { this.shakeAmt = Math.max(this.shakeAmt, a); }

  update(dt) {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) { this.col[i * 4 + 3] = 0; continue; }
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - 0.6 * dt; this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] = Math.max(0.02, this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt);
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.col[i * 4] = this.base[i * 4];
      this.col[i * 4 + 1] = this.base[i * 4 + 1];
      this.col[i * 4 + 2] = this.base[i * 4 + 2];
      this.col[i * 4 + 3] = k * k;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    for (let j = this.waves.length - 1; j >= 0; j--) {
      const w = this.waves[j];
      w.t += dt;
      const k = w.t / w.dur;
      if (k >= 1) { this.scene.remove(w.m); w.m.material.dispose(); this.waves.splice(j, 1); continue; }
      const e = 1 - Math.pow(1 - k, 3);
      w.m.scale.setScalar(0.2 + e * w.maxR);
      w.m.material.color.copy(w.color).multiplyScalar((1 - k) * (1 - k));
    }
    this.shakeAmt *= Math.exp(-dt * 5);
  }

  shakeOffset(t) {
    const a = this.shakeAmt;
    return [Math.sin(t * 61) * a, Math.cos(t * 47) * a];
  }
}
