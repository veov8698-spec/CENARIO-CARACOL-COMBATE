import * as THREE from "three";
import type { Rng } from "./noise";

/** Construtor de geometria mesclada (posição, normal, uv, cor por vértice) */
export class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  get count() {
    return this.pos.length / 3;
  }
  vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c: [number, number, number]) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(c[0], c[1], c[2]);
    return this.count - 1;
  }

  /** tubo ao longo de pontos; UV isotrópico (uvMeter = metros por repetição de textura) */
  addTube(pts: THREE.Vector3[], radii: number[], sides: number, uvMeter: number, color: [number, number, number] = [1, 1, 1], cap = false) {
    const n = pts.length;
    const T: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      T.push(b.clone().sub(a).normalize());
    }
    let N = new THREE.Vector3().crossVectors(T[0], Math.abs(T[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    let len = 0;
    let kCur = Math.max(1, Math.round((2 * Math.PI * radii[0]) / uvMeter));
    const rings: number[] = [];
    const emit = (i: number, k: number) => {
      const t = T[i];
      N = N.clone().sub(t.clone().multiplyScalar(N.dot(t))).normalize();
      const B = new THREE.Vector3().crossVectors(t, N);
      const start = this.count;
      for (let j = 0; j <= sides; j++) {
        const a = (j / sides) * Math.PI * 2;
        const d = N.clone().multiplyScalar(Math.cos(a)).add(B.clone().multiplyScalar(Math.sin(a)));
        const p = pts[i].clone().add(d.clone().multiplyScalar(radii[i]));
        this.vert(p, d, (k * j) / sides, len / uvMeter, color);
      }
      rings.push(start);
    };
    emit(0, kCur);
    for (let i = 1; i < n; i++) {
      len += pts[i].distanceTo(pts[i - 1]);
      const kWant = Math.max(1, Math.round((2 * Math.PI * radii[i]) / uvMeter));
      if (kWant < kCur) {
        // duplica o anel: muda a repetição de UV mantendo densidade física constante
        emit(i, kCur);
        kCur = kWant;
      }
      emit(i, kCur);
    }
    for (let r = 0; r < rings.length - 1; r++) {
      const a = rings[r], b = rings[r + 1];
      // pula conexões entre anéis duplicados (mesma posição)
      if (pts.length && this.pos[a * 3] === this.pos[b * 3] && this.pos[a * 3 + 1] === this.pos[b * 3 + 1] && this.pos[a * 3 + 2] === this.pos[b * 3 + 2]) continue;
      for (let j = 0; j < sides; j++) {
        this.idx.push(a + j, b + j, a + j + 1, a + j + 1, b + j, b + j + 1);
      }
    }
    if (cap) {
      const last = rings[rings.length - 1];
      const c = this.vert(pts[n - 1].clone().add(T[n - 1].clone().multiplyScalar(radii[n - 1] * 0.2)), T[n - 1], 0.5, len / uvMeter, color);
      for (let j = 0; j < sides; j++) this.idx.push(last + j, last + j + 1, c);
    }
  }

  /** cartão (quad) com normal customizada para sombreamento volumétrico */
  addQuad(c: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3, normal: THREE.Vector3, color: [number, number, number], uv0 = [0, 0], uv1 = [1, 1]) {
    const p = (sx: number, sy: number) => c.clone().add(ax.clone().multiplyScalar(sx)).add(ay.clone().multiplyScalar(sy));
    const a = this.vert(p(-0.5, -0.5), normal, uv0[0], uv0[1], color);
    const b = this.vert(p(0.5, -0.5), normal, uv1[0], uv0[1], color);
    const d = this.vert(p(0.5, 0.5), normal, uv1[0], uv1[1], color);
    const e = this.vert(p(-0.5, 0.5), normal, uv0[0], uv1[1], color);
    this.idx.push(a, b, d, a, d, e);
  }

  /** aglomerado de folhas: nq cartões cruzados em orientações aleatórias */
  addLeafCluster(c: THREE.Vector3, size: number, nq: number, rng: Rng, crown: THREE.Vector3, crownR: number, tint: [number, number, number], bias = 0.8) {
    const out = c.clone().sub(crown);
    const dist = out.length();
    out.normalize();
    // folhas internas mais escuras (oclusão aproximada)
    const occ = 0.45 + 0.55 * THREE.MathUtils.smoothstep(dist / Math.max(0.001, crownR), 0.15, 1.0);
    for (let q = 0; q < nq; q++) {
      const th = rng() * Math.PI * 2;
      const el = (rng() - 0.35) * 1.5;
      const nrm = new THREE.Vector3(Math.cos(th) * Math.cos(el), Math.sin(el), Math.sin(th) * Math.cos(el)).normalize();
      const ax = new THREE.Vector3().crossVectors(nrm, new THREE.Vector3(0, 1, 0));
      if (ax.lengthSq() < 0.01) ax.set(1, 0, 0);
      ax.normalize();
      const ay = new THREE.Vector3().crossVectors(ax, nrm).normalize();
      const rot = rng() * Math.PI * 2;
      const ax2 = ax.clone().multiplyScalar(Math.cos(rot)).add(ay.clone().multiplyScalar(Math.sin(rot)));
      const ay2 = nrm.clone().cross(ax2).normalize();
      const sz = size * (0.75 + rng() * 0.5);
      const shade = occ * (0.8 + rng() * 0.35);
      const n = nrm.clone().multiplyScalar(1 - bias).add(out.clone().multiplyScalar(bias)).normalize();
      if (n.y < -0.2) n.y = -0.2;
      n.normalize();
      this.addQuad(c, ax2.multiplyScalar(sz), ay2.multiplyScalar(sz), n, [tint[0] * shade, tint[1] * shade, tint[2] * shade]);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

export function mergeGeos(geos: THREE.BufferGeometry[]) {
  const b = new GeoBuilder();
  for (const g of geos) {
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, c = g.attributes.color;
    const base = b.count;
    for (let i = 0; i < p.count; i++) {
      b.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      b.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      b.uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
      b.col.push(c ? c.getX(i) : 1, c ? c.getY(i) : 1, c ? c.getZ(i) : 1);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) b.idx.push(g.index.getX(i) + base);
    else for (let i = 0; i < p.count; i++) b.idx.push(i + base);
  }
  return b.build();
}
