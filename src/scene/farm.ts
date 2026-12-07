import * as THREE from "three";
import { mulberry32, rr, fbm, smoothstep, type Rng } from "./noise";
import { H, GARDEN, HOUSE, houseToWorld, normalAt } from "./terrain";
import { register, REGISTRY, type Placed } from "./layout";
import { GeoBuilder } from "./geo";
import { tuftGeometry, rockGeometry, srgb } from "./flora";
import { buildShrub, buildFern } from "./trees";
import { grassMaterial } from "./materials";
import { HOUSE_DIMS } from "./house";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/* ============================== CERCAS ============================== */
export interface Post { x: number; z: number; y: number; h: number; w: number; d: number; tiltX: number; tiltZ: number; yaw: number; v: number; line: number; idx: number; rec: Placed; color: number }
export interface Rail { a: number; b: number; hA: number; hB: number; side: number; th: number; wd: number; damaged: boolean; color: number; line: number; idx: number; dropB?: boolean }

function postGeometry(seed: number) {
  const rng = mulberry32(seed);
  const g = new THREE.BoxGeometry(1, 1, 1, 2, 8, 2);
  const pos = g.attributes.position;
  const jx = rng() - 0.5, jz = rng() - 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const t = y + 0.5;
    // fibra irregular + leve curvatura + topo lascado
    let nx = x + (Math.sin(y * 7 + seed) * 0.04 + jx * 0.1 * t) * (1 + Math.abs(x)) + (rng() - 0.5) * 0.04;
    let nz = z + (Math.cos(y * 6 + seed * 2) * 0.04 + jz * 0.1 * t) * (1 + Math.abs(z)) + (rng() - 0.5) * 0.04;
    let ny = y;
    if (y > 0.49) ny = 0.5 - 0.1 * (x + 0.5) - 0.05 * rng() + (seed % 2 ? 0.05 * z : 0);
    if (y < -0.49) { nx *= 0.8; nz *= 0.8; }
    pos.setXYZ(i, nx, ny, nz);
  }
  g.computeVertexNormals();
  return g;
}

export class FenceSystem {
  posts: Post[] = [];
  rails: Rail[] = [];
  palings: { x: number; z: number; y: number; h: number; tilt: number; yaw: number }[] = [];
  extras: { m: THREE.Matrix4; c: number }[] = [];
  postMeshes: THREE.InstancedMesh[] = [];
  railMesh!: THREE.InstancedMesh;
  palingMesh!: THREE.InstancedMesh;
  group = new THREE.Group();
  constructor(private mats: { woodY: THREE.Material; woodX: THREE.Material }, private rng: Rng) {
    this.group.name = "cercas";
  }

  addLine(pts: [number, number][], opts: { spacing?: number; heightRange?: [number, number]; rails?: number; palings?: boolean; thick?: number; skip?: [number, number][] } = {}) {
    const rng = this.rng;
    const line = this.posts.length ? this.posts[this.posts.length - 1].line + 1 : 0;
    const spacing = opts.spacing ?? 2.3;
    const hr = opts.heightRange ?? [1.05, 1.4];
    const nr = opts.rails ?? 3;
    const thick = opts.thick ?? 1;
    for (let s = 0; s < pts.length - 1; s++) {
      const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(len / spacing));
      const idxs: number[] = [];
      for (let i = 0; i <= n; i++) {
        if (i === 0 && s > 0) { idxs.push(this.posts.length - 1); continue; }
        const t = i / n + (i > 0 && i < n ? (rng() - 0.5) * 0.18 / n * 2 : 0);
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const w = rr(rng, 0.13, 0.19) * thick, d = rr(rng, 0.12, 0.18) * thick;
        const h = rr(rng, hr[0], hr[1]) * (i === 0 || i === n ? 1.05 : 1);
        const p: Post = { x, z, y: H(x, z), h, w, d, tiltX: rr(rng, -0.045, 0.045), tiltZ: rr(rng, -0.045, 0.045), yaw: Math.atan2(bz - az, bx - ax) + rr(rng, -0.12, 0.12), v: Math.floor(rng() * 3), line, idx: this.posts.length, rec: null as any, color: rr(rng, 0.65, 1.05) };
        this.posts.push(p);
        idxs.push(p.idx);
      }
      for (let i = 0; i < idxs.length - 1; i++) {
        const ia = idxs[i], ib = idxs[i + 1];
        // vão aberto (porteira/abertura)
        const mx = (this.posts[ia].x + this.posts[ib].x) / 2, mz = (this.posts[ia].z + this.posts[ib].z) / 2;
        if (opts.skip?.some(([sx, sz]) => Math.hypot(mx - sx, mz - sz) < 1.6)) continue;
        const side = rng() < 0.7 ? 1 : -1;
        for (let r = 0; r < nr; r++) {
          const hh = nr === 3 ? [0.3, 0.68, 1.02][r] : [0.4, 0.85][r];
          const damaged = rng() < 0.05;
          this.rails.push({
            a: ia, b: ib, hA: hh + rr(rng, -0.05, 0.05), hB: hh + rr(rng, -0.05, 0.05) - (damaged ? rr(rng, 0.15, 0.35) : 0),
            side, th: rr(rng, 0.04, 0.062) * thick, wd: rr(rng, 0.075, 0.115) * thick, damaged, color: rr(rng, 0.6, 1.05), line, idx: this.rails.length,
          });
        }
        if (opts.palings) {
          const pa = this.posts[ia], pb = this.posts[ib];
          const L = Math.hypot(pb.x - pa.x, pb.z - pa.z);
          for (let u = 0.12; u < L; u += rr(rng, 0.17, 0.24)) {
            const t = u / L;
            const x = pa.x + (pb.x - pa.x) * t, z = pa.z + (pb.z - pa.z) * t;
            this.palings.push({ x, z, y: H(x, z), h: rr(rng, 0.7, 1.05), tilt: rr(rng, -0.04, 0.04), yaw: pa.yaw });
          }
        }
      }
    }
  }

  addGate(hingeX: number, hingeZ: number, dirAngle: number, len = 2.5) {
    const rng = this.rng;
    const dir = V(Math.cos(dirAngle), 0, Math.sin(dirAngle));
    const gy = H(hingeX, hingeZ);
    const nrm = V(-dir.z, 0, dir.x);
    const mk = (a: THREE.Vector3, b: THREE.Vector3, wd: number, th: number) => {
      const d = b.clone().sub(a);
      const L = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), d.clone().normalize());
      this.extras.push({ m: new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, V(L, wd, th)), c: rr(rng, 0.7, 1.0) });
    };
    const base = V(hingeX, gy, hingeZ).addScaledVector(nrm, 0.14);
    for (const hh of [0.3, 0.62, 0.95]) mk(base.clone().add(V(0, hh, 0)), base.clone().addScaledVector(dir, len).add(V(0, hh - 0.04, 0)), 0.1, 0.05);
    mk(base.clone().add(V(0, 0.3, 0)), base.clone().addScaledVector(dir, len).add(V(0, 0.93, 0)), 0.09, 0.05); // diagonal
    for (const u of [0.05, len - 0.05]) {
      const b0 = base.clone().addScaledVector(dir, u);
      const q = new THREE.Quaternion();
      this.extras.push({ m: new THREE.Matrix4().compose(b0.clone().add(V(0, 0.55, 0)), q.setFromEuler(new THREE.Euler(0, -dirAngle, 0)), V(0.09, 1.15, 0.07)), c: 0.85 });
    }
  }

  /** (re)gera as matrizes a partir do estado de postes/travessas — usado também pelo agente de auditoria */
  update() {
    const dummyQ = new THREE.Quaternion();
    const e = new THREE.Euler();
    const color = new THREE.Color();
    const m = new THREE.Matrix4();
    const counts = [0, 0, 0];
    for (const p of this.posts) {
      const mesh = this.postMeshes[p.v];
      const Lp = p.h + 0.35;
      e.set(p.tiltX, p.yaw, p.tiltZ, "YXZ");
      dummyQ.setFromEuler(e);
      m.compose(V(p.x, p.y - 0.35 + Lp / 2, p.z), dummyQ, V(p.w, Lp, p.d));
      const i = p.idx;
      void i;
      p.rec.x = p.x; p.rec.z = p.z; p.rec.y = p.y;
      const ci = counts[p.v]++;
      mesh.setMatrixAt(ci, m);
      mesh.setColorAt(ci, color.setScalar(p.color));
      p.rec.inst = [{ mesh, index: ci }];
    }
    this.postMeshes.forEach((mm, k) => {
      mm.count = counts[k];
      mm.instanceMatrix.needsUpdate = true;
      if (mm.instanceColor) mm.instanceColor.needsUpdate = true;
    });
    let n = 0;
    for (const r of this.rails) {
      const pa = this.posts[r.a], pb = this.posts[r.b];
      const A = V(pa.x, pa.y + r.hA, pa.z), B = V(pb.x, pb.y + r.hB, pb.z);
      const d = B.clone().sub(A);
      const L = d.length();
      const dir = d.clone().normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), dir);
      const nrm = V(-dir.z, 0, dir.x).normalize().multiplyScalar(r.side);
      const off = (pa.d + pb.d) / 4 + r.th / 2 - 0.02;
      const mid = A.clone().add(B).multiplyScalar(0.5).addScaledVector(nrm, off);
      m.compose(mid, q, V(L + 0.0, r.wd, r.th));
      this.railMesh.setMatrixAt(n, m);
      this.railMesh.setColorAt(n, color.setScalar(r.color));
      n++;
    }
    for (const ex of this.extras) {
      this.railMesh.setMatrixAt(n, ex.m);
      this.railMesh.setColorAt(n, color.setScalar(ex.c));
      n++;
    }
    this.railMesh.count = n;
    this.railMesh.instanceMatrix.needsUpdate = true;
    if (this.railMesh.instanceColor) this.railMesh.instanceColor.needsUpdate = true;
    let k = 0;
    for (const p of this.palings) {
      m.compose(V(p.x, p.y + p.h / 2 - 0.05, p.z), dummyQ.setFromEuler(e.set(0, p.yaw, p.tilt)), V(0.045, p.h, 0.025));
      this.palingMesh.setMatrixAt(k, m);
      this.palingMesh.setColorAt(k, color.setScalar(rr(this.rng, 0.6, 1)));
      k++;
    }
    this.palingMesh.count = k;
    this.palingMesh.instanceMatrix.needsUpdate = true;
    if (this.palingMesh.instanceColor) this.palingMesh.instanceColor.needsUpdate = true;
  }

  finalize() {
    const geos = [postGeometry(3), postGeometry(8), postGeometry(15)];
    this.postMeshes = geos.map((g, i) => {
      const im = new THREE.InstancedMesh(g, this.mats.woodY, Math.max(1, this.posts.filter((p) => p.v === i).length));
      im.castShadow = im.receiveShadow = true;
      im.frustumCulled = false;
      im.name = "postes-" + i;
      return im;
    });
    const unit = new THREE.BoxGeometry(1, 1, 1, 6, 1, 1);
    unit.attributes.position;
    const rg = unit;
    this.railMesh = new THREE.InstancedMesh(rg, this.mats.woodX, this.rails.length + this.extras.length + 4);
    this.railMesh.castShadow = this.railMesh.receiveShadow = true;
    this.railMesh.frustumCulled = false;
    this.railMesh.name = "travessas";
    const pg = new THREE.BoxGeometry(1, 1, 1, 1, 4, 1);
    const pp = pg.attributes.position;
    for (let i = 0; i < pp.count; i++) if (pp.getY(i) > 0.49) pp.setX(i, pp.getX(i) * 0.1); // ponta
    pg.computeVertexNormals();
    this.palingMesh = new THREE.InstancedMesh(pg, this.mats.woodY, this.palings.length + 4);
    this.palingMesh.castShadow = this.palingMesh.receiveShadow = true;
    this.palingMesh.frustumCulled = false;
    this.palingMesh.name = "estacas";
    this.posts.forEach((p) => {
      p.rec = register({ type: "post", kind: "poste", x: p.x, z: p.z, y: p.y, r: p.w, scale: V(1, 1, 1), yaw: p.yaw, tilt: new THREE.Vector2(0, 0), meta: { post: p }, inst: [] });
    });
    this.update();
    this.group.add(...this.postMeshes, this.railMesh, this.palingMesh);
  }
}

export function createFences(mats: { woodY: THREE.Material; woodX: THREE.Material }) {
  const rng = mulberry32(555);
  const f = new FenceSystem(mats, rng);
  const { x0, x1, z0, z1 } = GARDEN;
  const gx0 = x0 - 1.2, gx1 = x1 + 1.2, gz0 = z0 - 1.2, gz1 = z1 + 1.2;
  // horta: lados e fundo com estacas, frente com travessas rústicas
  f.addLine([[gx0, gz1], [gx0, gz0], [gx1, gz0], [gx1, gz1]], { spacing: 2.4, heightRange: [1.0, 1.25], rails: 2, palings: true, thick: 0.85 });
  const gate = (gx0 + gx1) / 2 + 2.3;
  f.addLine([[gx1, gz1], [gate + 1.3, gz1]], { spacing: 2.6, rails: 3, heightRange: [1.05, 1.3] });
  f.addLine([[gate - 1.3, gz1], [gx0, gz1]], { spacing: 2.6, rails: 3, heightRange: [1.05, 1.3] });
  f.addGate(gate + 1.3, gz1, Math.PI - 1.15, 2.4);
  // cerca de pasto junto ao riacho
  f.addLine([[-36, -12.5], [-25, -14.2], [-13, -15.0]], { spacing: 2.4, rails: 3 });
  f.addLine([[-7.5, -15.2], [-1, -14.8], [3.2, -14.0]], { spacing: 2.4, rails: 3 });
  // limite do pasto à direita e à esquerda
  f.addLine([[gx1 + 1.4, gz1], [42, 15], [45.5, 28], [41, 43]], { spacing: 2.8, rails: 3 });
  f.addLine([[-36, 39], [-34.5, 22], [-32.5, 6], [-34, -9.5]], { spacing: 2.8, rails: 3 });
  f.finalize();
  return f;
}

/* ============================== HORTA ============================== */
function leafGeom(rng: Rng, L: number, W: number, el: number, cup: number, ruffle: number, droop: number, color0: [number, number, number], color1: [number, number, number]) {
  const nu = 6, nv = 8;
  const pos: number[] = [], col: number[] = [], idx: number[] = [], uv: number[] = [];
  const ph = rng() * 6;
  for (let j = 0; j <= nv; j++) {
    const s = j / nv;
    const hw = W * Math.sin(Math.PI * Math.pow(s, 0.65)) * 0.5 * (0.7 + 0.3 * s);
    const fwd = L * s * Math.cos(el * (1 - s * 0.4));
    const up = L * s * Math.sin(el) - droop * L * s * s;
    for (let i = 0; i <= nu; i++) {
      const t = (i / nu) * 2 - 1;
      const x = t * hw;
      const y = up + cup * t * t * hw * (0.4 + s) + ruffle * Math.sin(s * 15 + t * 9 + ph) * Math.abs(t) * hw * 0.6;
      pos.push(x, y, fwd);
      const k = Math.abs(t) * 0.6 + s * 0.4;
      col.push(color0[0] + (color1[0] - color0[0]) * k, color0[1] + (color1[1] - color0[1]) * k, color0[2] + (color1[2] - color0[2]) * k);
      uv.push(i / nu, s);
    }
  }
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
    }
  return { pos, col, idx, uv };
}
function headGeometry(seed: number, kind: "lettuce" | "cabbage") {
  const rng = mulberry32(seed);
  const all = { pos: [] as number[], col: [] as number[], idx: [] as number[], uv: [] as number[] };
  const layers = kind === "lettuce" ? [[7, 0.2, 0.15, 0.55], [6, 0.17, 0.12, 0.85], [4, 0.12, 0.08, 1.2]] : [[6, 0.34, 0.26, 0.35], [5, 0.26, 0.22, 0.9], [4, 0.18, 0.17, 1.35]];
  for (const [n, L, W, el] of layers) {
    for (let i = 0; i < n; i++) {
      const g = leafGeom(
        rng, L * rr(rng, 0.85, 1.15), W * rr(rng, 0.9, 1.2) * (kind === "lettuce" ? 1.5 : 1.35), el * rr(rng, 0.8, 1.15), kind === "lettuce" ? 0.7 : 1.1,
        kind === "lettuce" ? 0.55 : 0.1, kind === "lettuce" ? 0.35 : 0.1,
        kind === "lettuce" ? [0.75, 0.85, 0.38] : [0.7, 0.85, 0.65], kind === "lettuce" ? [0.45, 0.75, 0.25] : [0.5, 0.75, 0.55]
      );
      const a = (i / n) * Math.PI * 2 + rng() * 0.5;
      const ca = Math.cos(a), sa = Math.sin(a);
      const base = all.pos.length / 3;
      for (let k = 0; k < g.pos.length; k += 3) {
        const x = g.pos[k], y = g.pos[k + 1], z = g.pos[k + 2];
        all.pos.push(x * ca + z * sa, y + 0.015, -x * sa + z * ca);
      }
      all.col.push(...g.col);
      all.uv.push(...g.uv);
      g.idx.forEach((v) => all.idx.push(v + base));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(all.pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(all.col, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(all.uv, 2));
  geo.setIndex(all.idx);
  geo.computeVertexNormals();
  return geo;
}

export function createGarden(mats: { soil: THREE.Material; woodX: THREE.Material; woodZ: THREE.Material; foliageFern: THREE.Material; foliageShrub: THREE.Material; rock: THREE.Material }) {
  const rng = mulberry32(8080);
  const group = new THREE.Group();
  group.name = "horta";
  const BX = [16.4, 23.4], BL = 5.2, BW = 1.25;
  const BZ = [-3.6, -1.35, 0.9, 3.15, 5.4, 7.65];
  const types = [["alface", "alface", "repolho", "cenoura", "alho-poro", "ervas"], ["tomate", "tomate", "feijao", "alface-roxa", "cenoura", "pousio"]];
  const soilY = (bx: number, bz: number, x: number, z: number) => {
    const zn = (z - bz) / (BW / 2), xn = (x - bx - BL / 2) / (BL / 2);
    const edge = 1 - smoothstep(0.78, 1.0, Math.abs(zn)) * 0.9;
    const endE = 1 - smoothstep(0.9, 1.0, Math.abs(xn)) * 0.8;
    const ridge = Math.sin(((z - bz) / 0.4) * Math.PI * 2) * 0.045;
    return H(x, z) + 0.12 * edge * endE + ridge * edge + (fbm(x * 3, z * 3, 2, 3) - 0.5) * 0.04;
  };
  // geometrias de cultivo
  const lettuce = [headGeometry(1, "lettuce"), headGeometry(2, "lettuce"), headGeometry(3, "lettuce")];
  const cabbage = [headGeometry(4, "cabbage"), headGeometry(5, "cabbage")];
  const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, side: THREE.DoubleSide });
  const fruitGeo = new THREE.SphereGeometry(0.037, 10, 8);
  const fruitMat = new THREE.MeshStandardMaterial({ color: srgb(0.75, 0.08, 0.05), roughness: 0.32 });
  const fruitMesh = new THREE.InstancedMesh(fruitGeo, fruitMat, 400);
  fruitMesh.count = 0;
  fruitMesh.castShadow = true;
  const lettuceI = lettuce.map((g) => ({ g, items: [] as [THREE.Matrix4, THREE.Color][] }));
  const cabbageI = cabbage.map((g) => ({ g, items: [] as [THREE.Matrix4, THREE.Color][] }));
  const fernG = buildFern(21);
  const carrotItems: [THREE.Matrix4, THREE.Color][] = [];
  const tuft = tuftGeometry(9, 8);
  const leekItems: [THREE.Matrix4, THREE.Color][] = [];
  const sh = buildShrub(31);
  const tomatoFol: [THREE.Matrix4, THREE.Color][] = [];
  const herbItems: [THREE.Matrix4, THREE.Color][] = [];
  const poles: THREE.Matrix4[] = [];
  const weeds: [THREE.Matrix4, THREE.Color][] = [];
  const tmp = new THREE.Object3D();
  const mk = (x: number, y: number, z: number, sx: number, sy: number, yaw = rng() * 6.28, tilt = 0) => {
    tmp.position.set(x, y, z);
    tmp.rotation.set((rng() - 0.5) * tilt, yaw, (rng() - 0.5) * tilt);
    tmp.scale.set(sx, sy, sx);
    tmp.updateMatrix();
    return tmp.matrix.clone();
  };
  const bedMeshes: THREE.Mesh[] = [];
  const planks: THREE.Matrix4[] = [];
  const plankZ: THREE.Matrix4[] = [];
  BX.forEach((bx, ci) =>
    BZ.forEach((bz, ri) => {
      const type = types[ci][ri];
      // solo arado (malha com sulcos)
      const g = new THREE.PlaneGeometry(BL, BW, 78, 18);
      g.rotateX(-Math.PI / 2);
      const p = g.attributes.position;
      const cols: number[] = [];
      const uv = g.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        const x = bx + BL / 2 + p.getX(i), z = bz + p.getZ(i);
        p.setXYZ(i, p.getX(i), soilY(bx, bz, x, z), p.getZ(i));
        uv.setXY(i, x / 1.6, z / 1.6);
        const wet = fbm(x * 1.3, z * 1.3, 3, 17);
        const k = 0.65 + wet * 0.7;
        cols.push(k, k * 0.98, k * 0.96);
      }
      g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mats.soil);
      mesh.position.set(bx + BL / 2, 0, bz);
      mesh.receiveShadow = true;
      mesh.name = "canteiro-" + type;
      group.add(mesh);
      bedMeshes.push(mesh);
      register({ type: "bed", kind: type, x: bx + BL / 2, z: bz, y: H(bx + BL / 2, bz), r: BL / 2, scale: V(1, 1, 1), yaw: 0, tilt: new THREE.Vector2(), inst: [] });
      // bordas de tábua
      for (const s of [-1, 1]) {
        const x = bx + BL / 2, z = bz + s * (BW / 2 + 0.02);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rr(rng, -0.01, 0.01), rr(rng, -0.01, 0.01)));
        planks.push(new THREE.Matrix4().compose(V(x, H(x, z) + 0.06, z), q, V(BL + 0.08, 0.2, 0.04)));
      }
      for (const s of [-1, 1]) {
        const x = bx + BL / 2 + s * (BL / 2 + 0.02), z = bz;
        plankZ.push(new THREE.Matrix4().compose(V(x, H(x, z) + 0.06, z), new THREE.Quaternion(), V(0.04, 0.2, BW + 0.08)));
      }
      // plantio
      const rowsZ = type === "cenoura" ? [-0.42, -0.14, 0.14, 0.42] : type === "repolho" || type === "tomate" || type === "feijao" ? [0] : [-0.36, 0, 0.36];
      const step = type === "cenoura" ? 0.15 : type === "repolho" ? 0.58 : type === "tomate" ? 0.72 : type === "feijao" ? 1.0 : type === "ervas" ? 0.3 : 0.31;
      for (let xr = 0.3; xr < BL - 0.2; xr += step) {
        for (const rz of rowsZ) {
          const x = bx + xr + rr(rng, -0.025, 0.025), z = bz + rz + rr(rng, -0.025, 0.025);
          const y = soilY(bx, bz, x, z) - 0.015;
          const grown = 0.7 + 0.5 * fbm(x * 0.6, z * 0.6, 2, 5);
          if (type === "alface" || type === "alface-roxa") {
            const col = type === "alface" ? srgb(rr(rng, 0.55, 0.8), rr(rng, 0.8, 1), rr(rng, 0.3, 0.5)) : srgb(rr(rng, 0.65, 0.8), rr(rng, 0.25, 0.4), rr(rng, 0.3, 0.45));
            const l = lettuceI[Math.floor(rng() * 3)];
            l.items.push([mk(x, y, z, grown * rr(rng, 0.85, 1.2), grown * rr(rng, 0.8, 1.1)), col]);
          } else if (type === "repolho") {
            const c = cabbageI[Math.floor(rng() * 2)];
            c.items.push([mk(x, y, z, grown * rr(rng, 0.9, 1.3), grown * rr(rng, 0.9, 1.2)), srgb(rr(rng, 0.5, 0.65), rr(rng, 0.7, 0.85), rr(rng, 0.55, 0.7))]);
          } else if (type === "cenoura") {
            carrotItems.push([mk(x, y, z, rr(rng, 0.45, 0.7), rr(rng, 0.45, 0.7)), srgb(rr(rng, 0.45, 0.7), rr(rng, 0.8, 1), rr(rng, 0.4, 0.6))]);
          } else if (type === "alho-poro") {
            leekItems.push([mk(x, y, z, rr(rng, 1.0, 1.5), rr(rng, 0.7, 1.0)), srgb(rr(rng, 0.3, 0.45), rr(rng, 0.5, 0.65), rr(rng, 0.3, 0.45))]);
          } else if (type === "ervas") {
            herbItems.push([mk(x, y, z, rr(rng, 0.25, 0.4), rr(rng, 0.25, 0.4)), srgb(rr(rng, 0.3, 0.5), rr(rng, 0.6, 0.85), rr(rng, 0.25, 0.4))]);
          } else if (type === "tomate") {
            poles.push(new THREE.Matrix4().compose(V(x + 0.03, y + 0.75, z + 0.08), new THREE.Quaternion().setFromEuler(new THREE.Euler(rr(rng, -0.04, 0.04), rng() * 6, rr(rng, -0.05, 0.05))), V(0.03, 1.6, 0.03)));
            tomatoFol.push([mk(x, y, z, rr(rng, 0.8, 1.1), rr(rng, 0.9, 1.2)), srgb(rr(rng, 0.3, 0.45), rr(rng, 0.55, 0.7), rr(rng, 0.2, 0.3))]);
            for (let f = 0; f < 6 && fruitMesh.count < 400; f++) {
              const a = rng() * 6.28, r = rr(rng, 0.08, 0.28), fy = y + rr(rng, 0.25, 1.05);
              const s = rr(rng, 0.8, 1.4);
              fruitMesh.setMatrixAt(fruitMesh.count, new THREE.Matrix4().compose(V(x + Math.cos(a) * r, fy, z + Math.sin(a) * r), new THREE.Quaternion(), V(s, s * 0.92, s)));
              fruitMesh.setColorAt(fruitMesh.count, new THREE.Color().setRGB(rr(rng, 0.8, 1.1), rr(rng, 0.5, 1.2) * (rng() < 0.3 ? 2.5 : 0.6), rr(rng, 0.6, 1)));
              fruitMesh.count++;
            }
          } else if (type === "feijao") {
            for (const s of [-0.28, 0, 0.28]) {
              const px = x + s * 1.2;
              poles.push(new THREE.Matrix4().compose(V(px, y + 1.0, z + 0.12), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0, s * 0.5)), V(0.03, 2.1, 0.03)));
              poles.push(new THREE.Matrix4().compose(V(px, y + 1.0, z - 0.12), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1, 0, s * 0.5)), V(0.03, 2.1, 0.03)));
              tomatoFol.push([mk(px, y, z, rr(rng, 0.9, 1.2), rr(rng, 1.3, 1.7)), srgb(rr(rng, 0.25, 0.35), rr(rng, 0.55, 0.7), rr(rng, 0.2, 0.3))]);
            }
          } else {
            // pousio: mato
            for (let k = 0; k < 3; k++) weeds.push([mk(x + rr(rng, -0.1, 0.1), y, z + rr(rng, -0.1, 0.1), rr(rng, 2, 3.2), rr(rng, 0.4, 0.9)), srgb(rr(rng, 0.2, 0.35), rr(rng, 0.38, 0.5), rr(rng, 0.1, 0.18))]);
          }
        }
      }
      // ervas daninhas nas extremidades (vegetação rasteira)
      for (let k = 0; k < 14; k++) {
        const s = rng() < 0.5 ? -1 : 1;
        const x = bx + (rng() < 0.5 ? rr(rng, -0.25, 0.1) : BL + rr(rng, -0.1, 0.25)) + (rng() < 0.4 ? rr(rng, 0, BL) : 0), z = bz + s * (BW / 2 + rr(rng, 0.0, 0.3));
        weeds.push([mk(x, H(x, z) - 0.02, z, rr(rng, 2, 3.4), rr(rng, 0.4, 0.8)), srgb(rr(rng, 0.2, 0.35), rr(rng, 0.38, 0.52), rr(rng, 0.08, 0.16))]);
      }
    })
  );
  const addInst = (geo: THREE.BufferGeometry, mat: THREE.Material, items: [THREE.Matrix4, THREE.Color][], name: string, shadow = true) => {
    if (!items.length) return;
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach(([m, c], i) => {
      im.setMatrixAt(i, m);
      im.setColorAt(i, c);
    });
    im.castShadow = shadow;
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.name = name;
    group.add(im);
  };
  lettuceI.forEach((l, i) => addInst(l.g, leafMat, l.items, "alface-" + i));
  cabbageI.forEach((l, i) => addInst(l.g, leafMat, l.items, "repolho-" + i));
  addInst(fernG, mats.foliageFern, carrotItems, "cenoura");
  addInst(tuft, grassMaterial(), leekItems, "alho-poro");
  addInst(sh.foliage, mats.foliageShrub, tomatoFol, "tomate-feijao");
  addInst(sh.foliage, mats.foliageShrub, herbItems, "ervas");
  addInst(tuft, grassMaterial(), weeds, "mato-horta", false);
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const pm = new THREE.InstancedMesh(unit, mats.woodX, Math.max(1, poles.length));
  poles.forEach((m, i) => pm.setMatrixAt(i, m));
  pm.count = poles.length;
  pm.castShadow = true;
  group.add(pm);
  const bm = new THREE.InstancedMesh(unit, mats.woodX, planks.length);
  planks.forEach((m, i) => bm.setMatrixAt(i, m));
  bm.castShadow = bm.receiveShadow = true;
  group.add(bm);
  const bz2 = new THREE.InstancedMesh(unit, mats.woodZ, plankZ.length);
  plankZ.forEach((m, i) => bz2.setMatrixAt(i, m));
  bz2.castShadow = bz2.receiveShadow = true;
  group.add(bz2);
  fruitMesh.instanceMatrix.needsUpdate = true;
  if (fruitMesh.instanceColor) fruitMesh.instanceColor.needsUpdate = true;
  group.add(fruitMesh);
  // pedrinhas e raízes na terra
  const stoneG = rockGeometry(9, 2, 1, 0.7, 1);
  const st = new THREE.InstancedMesh(stoneG, mats.rock, 90);
  for (let i = 0; i < 90; i++) {
    const x = rr(rng, GARDEN.x0 - 0.5, GARDEN.x1 + 0.5), z = rr(rng, GARDEN.z0 - 0.5, GARDEN.z1 + 0.5);
    const s = rr(rng, 0.025, 0.09);
    st.setMatrixAt(i, new THREE.Matrix4().compose(V(x, H(x, z) + 0.05, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 3, rng() * 3, rng() * 3)), V(s * 1.3, s, s)));
    st.setColorAt(i, new THREE.Color().setScalar(rr(rng, 0.7, 1.1)));
  }
  st.castShadow = true;
  st.name = "pedrinhas-horta";
  group.add(st);
  const roots = new GeoBuilder();
  for (let i = 0; i < 26; i++) {
    const x = rr(rng, GARDEN.x0, GARDEN.x1), z = rr(rng, GARDEN.z0, GARDEN.z1);
    const a = rng() * 6.28, L = rr(rng, 0.2, 0.6);
    const pts = [0, 1, 2, 3].map((k) => V(x + Math.cos(a + k * 0.3) * L * (k / 3), H(x, z) + 0.03 + Math.sin(k * 1.4) * 0.025, z + Math.sin(a + k * 0.3) * L * (k / 3)));
    roots.addTube(pts, [0.02, 0.016, 0.01, 0.005], 5, 0.3, [0.5, 0.38, 0.28]);
  }
  const rm = new THREE.Mesh(roots.build(), new THREE.MeshStandardMaterial({ vertexColors: true, color: srgb(0.35, 0.25, 0.17), roughness: 0.95 }));
  rm.castShadow = true;
  rm.name = "raizes-horta";
  group.add(rm);
  return { group };
}

/* ============================== PROPS ============================== */
export function createProps(mats: { woodX: THREE.Material; woodY: THREE.Material; iron: THREE.Material; bark: THREE.Material }) {
  const rng = mulberry32(606);
  const group = new THREE.Group();
  group.name = "adereços";
  const holder = new THREE.Group();
  holder.position.set(HOUSE.x, 0, HOUSE.z);
  holder.rotation.y = HOUSE.rotY;
  const hy = H(HOUSE.x, HOUSE.z + 2);
  holder.position.y = hy;
  // lenha empilhada na varanda
  const logGeo = new THREE.CylinderGeometry(1, 1, 1, 9, 1);
  logGeo.rotateZ(Math.PI / 2);
  const logs: [THREE.Matrix4, THREE.Color][] = [];
  const z0 = HOUSE_DIMS.hz + 0.55;
  for (let row = 0; row < 6; row++) {
    for (let k = 0; k < 9 - row; k++) {
      const r = rr(rng, 0.055, 0.085);
      const x = -HOUSE_DIMS.hx + 0.4 + k * 0.17 + row * 0.085;
      logs.push([
        new THREE.Matrix4().compose(V(x, 0.32 + r + row * 0.145, z0 + rr(rng, -0.04, 0.04)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2 + rr(rng, -0.05, 0.05), 0)), V(r, 0.6 + rr(rng, -0.05, 0.05), r)),
        new THREE.Color().setScalar(rr(rng, 0.7, 1.1)),
      ]);
    }
  }
  const lm = new THREE.InstancedMesh(logGeo, mats.bark, logs.length);
  logs.forEach(([m, c], i) => { lm.setMatrixAt(i, m); lm.setColorAt(i, c); });
  lm.castShadow = lm.receiveShadow = true;
  lm.name = "lenha";
  holder.add(lm);
  // barril
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.85, 14, 3), mats.woodY);
  const bp = barrel.geometry.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const y = bp.getY(i);
    const bulge = 1 + 0.08 * (1 - Math.abs(y / 0.425) ** 2);
    bp.setX(i, bp.getX(i) * bulge);
    bp.setZ(i, bp.getZ(i) * bulge);
  }
  barrel.geometry.computeVertexNormals();
  barrel.position.set(1.15, 0.32 + 0.43, HOUSE_DIMS.hz + 0.7);
  barrel.castShadow = true;
  holder.add(barrel);
  for (const yy of [-0.25, 0.0, 0.28]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.3 + (1 - Math.abs(yy / 0.425) ** 2) * 0.024, 0.012, 6, 24), mats.iron);
    band.rotation.x = Math.PI / 2;
    band.position.copy(barrel.position).add(V(0, yy, 0));
    holder.add(band);
  }
  // cepo e machado
  const block = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.42, 12), mats.bark);
  const bx = -HOUSE_DIMS.hx - 1.5, bz = HOUSE_DIMS.hz + 0.3;
  const w = houseToWorld(bx, bz);
  block.position.set(bx, H(w.x, w.z) - hy + 0.21, bz);
  block.castShadow = true;
  holder.add(block);
  const axeH = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.75, 0.035), mats.woodY);
  axeH.position.set(bx + 0.05, block.position.y + 0.55, bz);
  axeH.rotation.z = -0.35;
  axeH.castShadow = true;
  holder.add(axeH);
  const axeHead = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.03), mats.iron);
  axeHead.position.set(bx - 0.05, block.position.y + 0.85, bz);
  axeHead.rotation.z = -0.35;
  axeHead.castShadow = true;
  holder.add(axeHead);
  group.add(holder);
  return { group };
}

/* ============================== GALINHAS ============================== */
function ellipsoid(b: GeoBuilder, c: THREE.Vector3, rad: THREE.Vector3, rot: THREE.Euler, color: [number, number, number], rng: Rng, jitter = 0.08, seg = 10) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75));
  const q = new THREE.Quaternion().setFromEuler(rot);
  const p = g.attributes.position, n = g.attributes.normal;
  const base = b.count;
  const v = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    nn.fromBufferAttribute(n, i);
    const j = 1 + (rng() - 0.5) * jitter;
    v.multiply(rad).multiplyScalar(j).applyQuaternion(q).add(c);
    nn.divide(rad).normalize().applyQuaternion(q);
    const k = 0.85 + rng() * 0.3;
    b.vert(v, nn, 0, 0, [color[0] * k, color[1] * k, color[2] * k]);
  }
  for (let i = 0; i < g.index!.count; i++) b.idx.push(g.index!.getX(i) + base);
}
function henGeometry(body: [number, number, number], dark: [number, number, number], seed: number, rooster = false) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder();
  const s = rooster ? 1.25 : 1;
  ellipsoid(b, V(0, 0.27 * s, 0), V(0.115 * s, 0.13 * s, 0.19 * s), new THREE.Euler(-0.25, 0, 0), body, rng, 0.14, 12);
  ellipsoid(b, V(0, 0.33 * s, 0.13 * s), V(0.085 * s, 0.1 * s, 0.09 * s), new THREE.Euler(0, 0, 0), body, rng, 0.1);
  ellipsoid(b, V(0.095 * s, 0.28 * s, -0.01), V(0.02 * s, 0.1 * s, 0.15 * s), new THREE.Euler(0, 0.1, 0.2), dark, rng, 0.2);
  ellipsoid(b, V(-0.095 * s, 0.28 * s, -0.01), V(0.02 * s, 0.1 * s, 0.15 * s), new THREE.Euler(0, -0.1, -0.2), dark, rng, 0.2);
  for (let i = 0; i < (rooster ? 5 : 3); i++) ellipsoid(b, V((i - 1) * 0.03, 0.36 * s + (rooster ? 0.06 : 0), -0.2 * s - 0.02 * i), V(0.02, 0.12 * s, 0.07), new THREE.Euler(-0.9 - i * 0.12, 0, (i - 1) * 0.25), dark, rng, 0.2, 6);
  ellipsoid(b, V(0, 0.43 * s, 0.17 * s), V(0.04 * s, 0.075 * s, 0.045 * s), new THREE.Euler(0.2, 0, 0), body, rng, 0.1, 8);
  ellipsoid(b, V(0, 0.5 * s, 0.2 * s), V(0.038 * s, 0.04 * s, 0.045 * s), new THREE.Euler(0, 0, 0), body, rng, 0.06, 8);
  ellipsoid(b, V(0, 0.54 * s, 0.195 * s), V(0.012, 0.03, 0.045), new THREE.Euler(0, 0, 0), [0.75, 0.05, 0.05], rng, 0.1, 6);
  ellipsoid(b, V(0, 0.485 * s, 0.245 * s), V(0.012, 0.012, 0.03), new THREE.Euler(0.1, 0, 0), [0.9, 0.6, 0.15], rng, 0.05, 6);
  for (const sx of [-1, 1]) {
    ellipsoid(b, V(sx * 0.03, 0.51 * s, 0.225 * s), V(0.007, 0.007, 0.007), new THREE.Euler(0, 0, 0), [0.02, 0.02, 0.02], rng, 0, 5);
    b.addTube([V(sx * 0.045, 0.16 * s, 0.01), V(sx * 0.045, 0.08, 0.02), V(sx * 0.045, 0.0, 0.03)], [0.009, 0.008, 0.007], 5, 0.2, [0.85, 0.65, 0.25]);
    for (const a of [-0.35, 0, 0.35]) b.addTube([V(sx * 0.045, 0.012, 0.03), V(sx * 0.045 + Math.sin(a) * 0.03, 0.005, 0.03 + Math.cos(a) * 0.045)], [0.006, 0.004], 4, 0.2, [0.8, 0.6, 0.22]);
  }
  return b.build();
}

export function createHens() {
  const rng = mulberry32(31);
  const geos = [
    henGeometry([0.55, 0.26, 0.1], [0.3, 0.12, 0.05], 1),
    henGeometry([0.9, 0.88, 0.82], [0.65, 0.62, 0.55], 2),
    henGeometry([0.38, 0.17, 0.08], [0.1, 0.06, 0.04], 3, true),
  ];
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 });
  const group = new THREE.Group();
  group.name = "galinhas";
  const hens: { m: THREE.Mesh; tx: number; tz: number; peck: number; wait: number; speed: number }[] = [];
  const spots: [number, number, number][] = [[-5, 8, 0], [-3, 9.5, 1], [-1.5, 7.2, 0], [-7.2, 11.2, 1], [-2.4, 11.8, 2], [-9.5, 7, 0]];
  for (const [x, z, v] of spots) {
    const m = new THREE.Mesh(geos[v], mat);
    m.castShadow = true;
    m.position.set(x, H(x, z), z);
    m.rotation.y = rng() * 6.28;
    m.scale.setScalar(v === 2 ? 0.85 : rr(rng, 0.7, 0.82));
    m.name = "galinha";
    group.add(m);
    hens.push({ m, tx: x, tz: z, peck: 0, wait: rng() * 3, speed: rr(rng, 0.25, 0.4) });
  }
  const update = (dt: number, t: number) => {
    for (const h of hens) {
      const dx = h.tx - h.m.position.x, dz = h.tz - h.m.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.1) {
        const want = Math.atan2(dx, dz);
        let da = want - h.m.rotation.y;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        h.m.rotation.y += da * Math.min(1, dt * 4);
        h.m.position.x += (dx / d) * h.speed * dt;
        h.m.position.z += (dz / d) * h.speed * dt;
        h.m.rotation.x = Math.sin(t * 9 + h.speed * 50) * 0.04;
      } else {
        h.wait -= dt;
        // bicadas
        h.m.rotation.x = Math.max(0, Math.sin(t * 5 + h.speed * 40)) * 0.55 * (h.wait > 0 ? 1 : 0);
        if (h.wait < -0.5) {
          h.wait = rr(rng, 2, 6);
          h.tx = h.m.position.x + rr(rng, -2, 2);
          h.tz = h.m.position.z + rr(rng, -2, 2);
          h.tx = Math.max(-12, Math.min(2, h.tx));
          h.tz = Math.max(4, Math.min(14, h.tz));
        }
      }
      h.m.position.y = H(h.m.position.x, h.m.position.z) - 0.005;
    }
  };
  return { group, update };
}

/* ============================== POÇAS DE LAMA ============================== */
export function createPuddles() {
  const rng = mulberry32(1717);
  const group = new THREE.Group();
  group.name = "pocas";
  const mat = new THREE.MeshStandardMaterial({ color: srgb(0.16, 0.12, 0.09), roughness: 0.05, metalness: 0, transparent: true, opacity: 0.6, envMapIntensity: 0.35, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
  const spots: [number, number, number][] = [[12.5, 13.6, 1.3], [20.5, 14, 1.0], [1.8, 5.2, 0.8], [-6.5, 16.2, 1.1], [-9, -7.2, 0.7], [25, 16.5, 0.9], [8.2, 4.6, 0.6]];
  for (const [x, z, r] of spots) {
    const shape = new THREE.Shape();
    const n = 24;
    const ph = rng() * 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rad = r * (0.7 + 0.3 * Math.sin(a * 3 + ph) + 0.15 * Math.sin(a * 5 + ph * 2)) * rr(rng, 0.9, 1.05);
      const px = Math.cos(a) * rad * 1.3, py = Math.sin(a) * rad;
      i === 0 ? shape.moveTo(px, py) : shape.lineTo(px, py);
    }
    const g = new THREE.ShapeGeometry(shape, 2);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    // acompanha o terreno, ligeiramente acima
    let miny = 1e9;
    for (let i = 0; i < p.count; i++) miny = Math.min(miny, H(x + p.getX(i), z + p.getZ(i)));
    for (let i = 0; i < p.count; i++) p.setY(i, Math.max(miny + 0.025, H(x + p.getX(i), z + p.getZ(i)) + 0.008));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, 0, z);
    m.receiveShadow = true;
    m.renderOrder = 2;
    m.name = "poca";
    group.add(m);
  }
  void normalAt;
  return { group };
}

/* ============================== SOMBRAS DE CONTATO ============================== */
export function createContactShadows() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  g.addColorStop(0, "rgba(0,0,0,0.75)");
  g.addColorStop(0.5, "rgba(0,0,0,0.35)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, opacity: 0.8, fog: true });
  const items = REGISTRY.filter((r) => r.type === "tree" || r.type === "rock" || r.type === "post" || r.type === "shrub").filter((r) => !(r.type === "tree" && r.meta?.lod === 1 && Math.hypot(r.x - HOUSE.x, r.z - HOUSE.z) > 70));
  const im = new THREE.InstancedMesh(geo, mat, items.length);
  const m = new THREE.Matrix4();
  items.forEach((r, i) => {
    const rad = r.type === "tree" ? Math.max(1.2, r.r * 3.6) : r.type === "rock" ? r.r * 1.9 : r.type === "post" ? 0.55 : 1.0;
    m.compose(V(r.x, H(r.x, r.z) + 0.03, r.z), new THREE.Quaternion(), V(rad, 1, rad));
    im.setMatrixAt(i, m);
  });
  im.renderOrder = 1;
  im.frustumCulled = false;
  im.layers.set(1);
  im.name = "sombras-de-contato";
  return im;
}
