import * as THREE from "three";
import { GeoBuilder } from "./geo";
import { mulberry32, rr, fbm3, type Rng } from "./noise";

export type TreeKind = "spruce" | "pine" | "oak" | "beech" | "birch" | "ancient";
export interface BranchRec { start: THREE.Vector3; parentPoint: THREE.Vector3; parentRadius: number }
export interface TreeGeo {
  kind: TreeKind;
  trunk: THREE.BufferGeometry;
  foliage: THREE.BufferGeometry;
  meta: { kind: TreeKind; height: number; trunkR: number; crownR: number; rootReach: number; buryY: number; branches: BranchRec[]; rootEnds: THREE.Vector3[] };
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

function pathAt(pts: THREE.Vector3[], radii: number[], t: number) {
  const f = t * (pts.length - 1);
  const i = Math.min(pts.length - 2, Math.floor(f));
  const k = f - i;
  return { p: pts[i].clone().lerp(pts[i + 1], k), r: radii[i] + (radii[i + 1] - radii[i]) * k, tan: pts[i + 1].clone().sub(pts[i]).normalize() };
}

function addRoots(b: GeoBuilder, rng: Rng, r0: number, n: number, sides: number, uvMeter: number, color: [number, number, number], reachMul: number, rootEnds: THREE.Vector3[]) {
  let maxReach = 0;
  const a0 = rng() * 6.28;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI * 2 + (rng() - 0.5) * 0.6;
    const dir = V(Math.cos(a), 0, Math.sin(a));
    const side = V(-dir.z, 0, dir.x);
    const reach = r0 * rr(rng, 2.6, 4.4) * reachMul;
    const pts: THREE.Vector3[] = [];
    const rad: number[] = [];
    const S = 5;
    const wob = (rng() - 0.5) * 0.6;
    for (let s = 0; s <= S; s++) {
      const t = s / S;
      const out = r0 * 0.35 + reach * t;
      const y = 0.55 * r0 * Math.pow(1 - t, 1.8) + 0.1 - t * 0.45 + 0.2 * Math.sin(t * 3) * r0 * 0.4;
      pts.push(dir.clone().multiplyScalar(out).add(side.clone().multiplyScalar(wob * t * r0 * 1.4)).setY(Math.max(-0.4, y + 0.28 * (1 - t) * r0)));
      rad.push(Math.max(0.025, r0 * 0.55 * (1 - t * 0.85)));
    }
    pts[S].y = -0.4; // termina enterrada no solo
    rootEnds.push(pts[S].clone());
    maxReach = Math.max(maxReach, reach + r0 * 0.35);
    b.addTube(pts, rad, sides, uvMeter, color);
  }
  return maxReach;
}

function spray(b: GeoBuilder, start: THREE.Vector3, tan: THREE.Vector3, len: number, width: number, radial: THREE.Vector3, tint: [number, number, number], rng: Rng) {
  const w = new THREE.Vector3().crossVectors(tan, UP);
  if (w.lengthSq() < 1e-4) w.set(1, 0, 0);
  w.normalize();
  const w2 = new THREE.Vector3().crossVectors(tan, w).normalize();
  const c = start.clone().add(tan.clone().multiplyScalar(len * 0.5));
  const n = radial.clone().multiplyScalar(0.75).add(V(0, 0.55, 0)).normalize();
  const sh = 0.85 + rng() * 0.3;
  const col: [number, number, number] = [tint[0] * sh, tint[1] * sh, tint[2] * sh];
  b.addQuad(c, w.clone().multiplyScalar(width), tan.clone().multiplyScalar(len), n, col);
  // cartão cruzado, inclinado
  const ang = 0.9 + rng() * 0.5;
  const w3 = w.clone().multiplyScalar(Math.cos(ang)).add(w2.clone().multiplyScalar(Math.sin(ang)));
  b.addQuad(c, w3.multiplyScalar(width * 0.9), tan.clone().multiplyScalar(len * 0.95), n, col);
}

/* ============================ CONÍFERAS ============================ */
export function buildConifer(seed: number, kind: "spruce" | "pine", lod: 0 | 1): TreeGeo {
  const rng = mulberry32(seed);
  const trunk = new GeoBuilder();
  const fol = new GeoBuilder();
  const spruce = kind === "spruce";
  const H = spruce ? rr(rng, 15, 23) : rr(rng, 18, 27);
  const r0 = H * rr(rng, 0.014, 0.02);
  const sides = lod === 0 ? 10 : 6;
  const nT = lod === 0 ? 16 : 7;
  const lx = (rng() - 0.5) * 0.9, lz = (rng() - 0.5) * 0.9;
  const pts: THREE.Vector3[] = [], radii: number[] = [];
  for (let i = 0; i < nT; i++) {
    const t = i / (nT - 1);
    const y = -0.4 + t * (H + 0.4);
    const w = fbm3(t * 3, seed, 1, 2, seed) - 0.5;
    pts.push(V(lx * t * t * 2.2 + w * 0.5 * t + (spruce ? 0 : Math.sin(t * 5 + seed) * 0.3 * t), y, lz * t * t * 2.2 + (fbm3(t * 3, seed, 9, 2, seed + 1) - 0.5) * 0.5 * t));
    const flare = 1 + 1.4 * Math.exp(-(y + 0.4) / 0.55);
    radii.push(Math.max(0.012, r0 * (1 - 0.94 * Math.pow(t, 0.72)) * flare));
  }
  const barkCol: [number, number, number] = [0.9 + rng() * 0.2, 0.9 + rng() * 0.15, 0.9 + rng() * 0.1];
  trunk.addTube(pts, radii, sides, 1.6, barkCol, true);
  const rootEnds: THREE.Vector3[] = [];
  const reach = addRoots(trunk, rng, r0, lod === 0 ? 6 : 4, lod === 0 ? 6 : 5, 1.2, barkCol, 1, rootEnds);

  const branches: BranchRec[] = [];
  const crownBase = H * (spruce ? rr(rng, 0.1, 0.22) : rr(rng, 0.48, 0.62));
  const spacing = (spruce ? 0.68 : 1.15) * (lod === 0 ? 1 : 1.6);
  const Lmax = spruce ? rr(rng, 2.6, 3.6) : rr(rng, 2.8, 4);
  const tintBase: [number, number, number] = spruce ? [0.62, 0.78, 0.7] : [0.85, 0.95, 0.7];
  let golden = rng() * 6.28;
  // galhos secos inferiores
  if (lod === 0) {
    for (let y = 1.6; y < crownBase; y += rr(rng, 1.1, 1.8)) {
      const { p, r } = pathAt(pts, radii, (y + 0.4) / (H + 0.4));
      const a = rng() * 6.28;
      const d = V(Math.cos(a), 0.15, Math.sin(a)).normalize();
      const L = rr(rng, 0.35, 0.95);
      const bp = [p.clone(), p.clone().addScaledVector(d, L * 0.5).add(V(0, 0.05, 0)), p.clone().addScaledVector(d, L)];
      branches.push({ start: bp[0].clone(), parentPoint: p.clone(), parentRadius: r });
      trunk.addTube(bp, [r * 0.28, r * 0.15, 0.012], 5, 0.5, barkCol);
    }
  }
  for (let y = crownBase; y < H * 0.985; y += spacing * rr(rng, 0.8, 1.2)) {
    const tt = (y - crownBase) / (H * 0.985 - crownBase);
    const { p, r } = pathAt(pts, radii, (y + 0.4) / (H + 0.4));
    const nb = Math.max(3, Math.round(rr(rng, 3.4, 6.4) * (lod === 0 ? 1 : 0.8)));
    golden += 2.4;
    for (let j = 0; j < nb; j++) {
      const a = golden + (j / nb) * Math.PI * 2 + (rng() - 0.5) * 0.6;
      const env = spruce ? Math.pow(1 - tt, 0.85) : Math.pow(1 - tt * 0.9, 0.55);
      const L = Math.max(0.5, Lmax * env * rr(rng, 0.6, 1.2) * (spruce ? 1 : rr(rng, 0.5, 1.3)));
      const dir = V(Math.cos(a), 0, Math.sin(a));
      const droop = (spruce ? 0.22 : 0.05) * rr(rng, 0.6, 1.3) * (1 - tt * 0.5);
      const lift = (spruce ? 0.28 : 0.45) * rr(rng, 0.6, 1.2);
      const bpt = (t: number) => p.clone().addScaledVector(dir, L * t + r * 0.3).add(V(0, lift * L * t * t * t - droop * L * t * t + (spruce ? 0 : 0.1 * L * t), 0));
      const start = bpt(0);
      branches.push({ start: start.clone(), parentPoint: p.clone(), parentRadius: r });
      const nS = 4;
      if (lod === 0 && L > 1.0) {
        const bp: THREE.Vector3[] = [], br: number[] = [];
        for (let s = 0; s <= nS; s++) { bp.push(bpt(s / nS)); br.push(Math.max(0.006, (0.018 + 0.011 * L) * (1 - (s / nS) * 0.9))); }
        trunk.addTube(bp, br, 5, 0.6, barkCol);
      }
      // ramos de agulhas ao longo do galho
      const step = lod === 0 ? (spruce ? 0.85 : 1.15) : 1.7;
      const radial = V(Math.cos(a), 0.0, Math.sin(a));
      const shade = (0.5 + 0.5 * Math.min(1, tt * 1.4 + 0.2)) * (spruce ? 1 : 1.05);
      const tint: [number, number, number] = [tintBase[0] * shade, tintBase[1] * shade, tintBase[2] * shade];
      for (let d = step * 0.35; d < L * 1.0 + 0.2; d += step) {
        const t = Math.min(1, d / L);
        const s0 = bpt(t), s1 = bpt(Math.min(1, t + 0.1));
        const tan = s1.clone().sub(s0).normalize();
        const sl = (spruce ? 1.45 : 1.7) * (1 - tt * 0.35) * (lod === 0 ? 1 : 1.35);
        spray(fol, s0, tan, sl, sl * (spruce ? 0.9 : 1.05), radial, tint, rng);
      }
    }
  }
  // líder (ponta)
  {
    const top = pts[nT - 1];
    const tint: [number, number, number] = [tintBase[0] * 1.05, tintBase[1] * 1.05, tintBase[2]];
    for (let k = 0; k < 3; k++) {
      const a = k * 2.1 + rng();
      fol.addQuad(top.clone().add(V(0, 0.7, 0)), V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(1.4), V(0, 2.2, 0), V(Math.cos(a) * 0.4, 0.9, Math.sin(a) * 0.4).normalize(), tint);
    }
  }
  return {
    kind,
    trunk: trunk.build(),
    foliage: fol.build(),
    meta: { kind, height: H, trunkR: r0, crownR: Lmax, rootReach: reach, buryY: -0.4, branches, rootEnds },
  };
}

/* ======================== FOLHAS LARGAS ======================== */
const BP: Record<string, { Ht: [number, number]; r0: [number, number]; nPrim: number; L: [number, number]; crownR: number; size: number; sec: number; bark: [number, number, number]; lean: number }> = {
  oak: { Ht: [3.2, 5], r0: [0.4, 0.58], nPrim: 6, L: [4.5, 6.5], crownR: 5.6, size: 2.2, sec: 3, bark: [1, 0.95, 0.9], lean: 0.5 },
  beech: { Ht: [5, 7.5], r0: [0.3, 0.42], nPrim: 7, L: [3.6, 5.2], crownR: 4.6, size: 2.0, sec: 3, bark: [0.9, 0.9, 0.88], lean: 0.3 },
  birch: { Ht: [6.5, 9.5], r0: [0.12, 0.19], nPrim: 8, L: [2.2, 3.6], crownR: 2.8, size: 1.5, sec: 2, bark: [1, 1, 1], lean: 0.8 },
  ancient: { Ht: [4.5, 6.5], r0: [0.9, 1.25], nPrim: 8, L: [6, 9], crownR: 8.5, size: 2.8, sec: 3, bark: [0.95, 1, 0.9], lean: 0.4 },
};

export function buildBroadleaf(seed: number, kind: "oak" | "beech" | "birch" | "ancient", lod: 0 | 1): TreeGeo {
  const rng = mulberry32(seed);
  const P = BP[kind];
  const trunk = new GeoBuilder();
  const fol = new GeoBuilder();
  const Ht = rr(rng, P.Ht[0], P.Ht[1]);
  const r0 = rr(rng, P.r0[0], P.r0[1]);
  const total = Ht * (kind === "birch" ? 1.15 : 1.4);
  const sides = lod === 0 ? (kind === "ancient" ? 16 : 12) : 7;
  const nT = lod === 0 ? 14 : 7;
  const leanA = rng() * 6.28;
  const pts: THREE.Vector3[] = [], radii: number[] = [];
  const gn = kind === "ancient" ? 0.9 : kind === "birch" ? 0.35 : 0.5;
  for (let i = 0; i < nT; i++) {
    const t = i / (nT - 1);
    const y = -0.4 + t * (total + 0.4);
    const w1 = (fbm3(t * 2.5, seed, 3, 2, seed) - 0.5) * 2 * gn;
    const w2 = (fbm3(t * 2.5, seed, 8, 2, seed + 4) - 0.5) * 2 * gn;
    pts.push(V(Math.cos(leanA) * P.lean * t * t * 2 + w1 * t, y, Math.sin(leanA) * P.lean * t * t * 2 + w2 * t));
    const flare = 1 + (kind === "ancient" ? 1.8 : 1.1) * Math.exp(-(y + 0.4) / (kind === "ancient" ? 0.9 : 0.55));
    const taper = kind === "birch" ? 1 - 0.85 * t : 1 - 0.78 * Math.pow(t, 1.15);
    radii.push(Math.max(0.03, r0 * taper * flare));
  }
  const barkCol: [number, number, number] = [P.bark[0] * (0.88 + rng() * 0.2), P.bark[1] * (0.88 + rng() * 0.2), P.bark[2] * (0.9 + rng() * 0.15)];
  const uvm = kind === "ancient" ? 1.8 : 1.4;
  trunk.addTube(pts, radii, sides, uvm, barkCol, true);
  const rootEnds: THREE.Vector3[] = [];
  const nRoots = kind === "ancient" ? 9 : kind === "birch" ? 4 : 6;
  const reach = addRoots(trunk, rng, r0, lod === 0 ? nRoots : Math.min(5, nRoots), lod === 0 ? 7 : 5, uvm, barkCol, kind === "ancient" ? 1.3 : 1, rootEnds);

  const crownC = pts[Math.floor(nT * 0.85)].clone().add(V(0, P.crownR * 0.35, 0));
  const crownR = P.crownR;
  const branches: BranchRec[] = [];
  const clusters: [THREE.Vector3, number][] = [];
  const nPrim = Math.round(P.nPrim * (kind === "ancient" ? 1 : 1) * (lod === 0 ? 1 : 0.8));
  let golden = rng() * 6.28;
  const tint: [number, number, number] = kind === "birch" ? [1.05, 1.1, 0.8] : kind === "beech" ? [0.95, 1.05, 0.75] : [0.9, 1.0, 0.72];
  const growBranch = (start: THREE.Vector3, dir0: THREE.Vector3, L: number, r_start: number, depth: number, parentPoint: THREE.Vector3, parentR: number) => {
    const S = lod === 0 ? 7 : 4;
    const bp: THREE.Vector3[] = [start.clone()];
    const br: number[] = [r_start];
    const d = dir0.clone();
    const p = start.clone();
    const upBias = kind === "birch" ? 0.18 : depth === 0 ? 0.08 : 0.04;
    for (let s = 1; s <= S; s++) {
      d.add(V((rng() - 0.5) * 0.5, (rng() - 0.5) * 0.35 + upBias - 0.05 * s * (kind === "birch" ? 0 : 1) * 0.2, (rng() - 0.5) * 0.5)).normalize();
      p.addScaledVector(d, L / S);
      bp.push(p.clone());
      br.push(Math.max(0.018, r_start * Math.pow(1 - s / S, 0.9) + 0.012));
    }
    branches.push({ start: start.clone(), parentPoint: parentPoint.clone(), parentRadius: parentR });
    trunk.addTube(bp, br, depth === 0 ? (lod === 0 ? 8 : 5) : 5, 0.9, barkCol);
    // folhas ao longo e na ponta
    const stepL = P.size * (lod === 0 ? 0.55 : 0.9);
    for (let l = L * 0.35; l < L; l += stepL) {
      const q = pathAt(bp, br, Math.min(1, l / L));
      clusters.push([q.p.clone().add(V((rng() - 0.5) * 0.8, (rng() - 0.3) * 0.8, (rng() - 0.5) * 0.8)), 1]);
    }
    clusters.push([bp[S].clone().add(V(0, 0.3, 0)), 1.15]);
    // ramos secundários
    if (depth === 0 && (lod === 0 || kind === "ancient")) {
      const ns = P.sec;
      for (let k = 0; k < ns; k++) {
        const t = rr(rng, 0.3, 0.8);
        const q = pathAt(bp, br, t);
        const a = (k / ns) * 6.28 + rng();
        const nd = q.tan.clone().multiplyScalar(0.7).add(V(Math.cos(a), rr(rng, -0.1, 0.5), Math.sin(a)).multiplyScalar(0.8)).normalize();
        growBranch(q.p.clone(), nd, L * rr(rng, 0.35, 0.55), q.r * 0.62, 1, q.p, q.r);
      }
    }
  };
  for (let i = 0; i < nPrim; i++) {
    const t = rr(rng, kind === "birch" ? 0.35 : 0.58, 1.0) * (i % 3 === 0 ? 0.92 : 1);
    const q = pathAt(pts, radii, Math.min(0.99, t * (total / (total + 0.4)) * 0.97 + 0.04));
    golden += 2.4;
    const el = kind === "birch" ? rr(rng, 0.55, 1.0) : rr(rng, 0.35, 1.0);
    const dir = V(Math.cos(golden) * (1 - el * 0.5), el, Math.sin(golden) * (1 - el * 0.5)).normalize();
    const L = rr(rng, P.L[0], P.L[1]) * (1 - (t - 0.6) * 0.45);
    growBranch(q.p.clone().addScaledVector(V(Math.cos(golden), 0, Math.sin(golden)), q.r * 0.4), dir, L, Math.max(0.05, q.r * 0.7), 0, q.p, q.r);
  }
  // topo (líder)
  clusters.push([pts[nT - 1].clone().add(V(0, 0.6, 0)), 1.3]);
  // preenchimento interno da copa
  const fill = lod === 0 ? 70 : 28;
  for (let i = 0; i < fill; i++) {
    const a = rng() * 6.28, e = Math.acos(1 - rng() * 1.6), rad = Math.cbrt(rng()) * crownR * 0.85;
    const c = crownC.clone().add(V(Math.sin(e) * Math.cos(a) * rad * (kind === "birch" ? 0.6 : 1), Math.cos(e) * rad * 0.8, Math.sin(e) * Math.sin(a) * rad * (kind === "birch" ? 0.6 : 1)));
    if (c.y > Ht * 0.7) clusters.push([c, 1.05]);
  }
  const nq = lod === 0 ? 3 : 2;
  for (const [c, s] of clusters) fol.addLeafCluster(c, P.size * s * (lod === 0 ? 1 : 1.35), nq, rng, crownC, crownR * 1.1, tint, 0.8);
  return {
    kind,
    trunk: trunk.build(),
    foliage: fol.build(),
    meta: { kind, height: total + P.crownR * 0.7, trunkR: r0, crownR, rootReach: reach, buryY: -0.4, branches, rootEnds },
  };
}

/* ============================ ARBUSTO / SAMAMBAIA ============================ */
export function buildShrub(seed: number): { stems: THREE.BufferGeometry; foliage: THREE.BufferGeometry; height: number } {
  const rng = mulberry32(seed);
  const stems = new GeoBuilder(), fol = new GeoBuilder();
  const ns = 6 + Math.floor(rng() * 4);
  const H = rr(rng, 0.9, 1.6);
  const crown = V(0, H * 0.6, 0);
  for (let i = 0; i < ns; i++) {
    const a = rng() * 6.28;
    const out = rr(rng, 0.2, 0.7);
    const pts = [V(0, -0.1, 0), V(Math.cos(a) * out * 0.3, H * 0.3, Math.sin(a) * out * 0.3), V(Math.cos(a) * out * 0.8, H * 0.65, Math.sin(a) * out * 0.8), V(Math.cos(a) * out, H * rr(rng, 0.85, 1.05), Math.sin(a) * out)];
    stems.addTube(pts, [0.022, 0.016, 0.01, 0.006], 5, 0.4, [0.8, 0.75, 0.7]);
    for (let k = 1; k < 4; k++) fol.addLeafCluster(pts[k].clone().add(V((rng() - 0.5) * 0.3, 0.1, (rng() - 0.5) * 0.3)), rr(rng, 0.5, 0.75), 3, rng, crown, 0.8, [0.95, 1.05, 0.75], 0.7);
  }
  return { stems: stems.build(), foliage: fol.build(), height: H };
}

export function buildFern(seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const b = new GeoBuilder();
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.28 + rng() * 0.5;
    const len = rr(rng, 0.55, 0.95);
    const dir = V(Math.cos(a), 0, Math.sin(a));
    let p = V(dir.x * 0.03, 0.02, dir.z * 0.03);
    const segs = 3;
    let el = rr(rng, 0.7, 1.05);
    for (let s = 0; s < segs; s++) {
      const d = dir.clone().multiplyScalar(Math.cos(el)).add(V(0, Math.sin(el), 0));
      const w = V(-dir.z, 0, dir.x).multiplyScalar(0.42 * (1 - s * 0.18));
      const l = len / segs;
      const n2 = V(0, 1, 0).addScaledVector(dir, 0.3).normalize();
      const c = p.clone().addScaledVector(d, l * 0.5);
      b.addQuad(c, w, d.clone().multiplyScalar(l * 1.03), n2, [0.85 + rng() * 0.2, 0.95, 0.8], [0, s / segs], [1, (s + 1) / segs]);
      p = p.clone().addScaledVector(d, l);
      el -= 0.35;
    }
  }
  return b.build();
}

/* ======================= ÁRVORES DISTANTES (LOD2) ======================= */
export function buildFarConifer(seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];
  const tiers = 6;
  const H = 1;
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const r = (1 - t) * 0.32 + 0.06;
    const h = 0.36;
    const g = new THREE.ConeGeometry(r, h, 7, 1, true);
    g.translate(0, 0.12 + t * 0.85 * H + h / 2 - 0.1, 0);
    g.rotateY(rng() * 6);
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v++) {
      const k = 0.55 + 0.6 * t + (pos.getY(v) > 0.2 + t ? 0.15 : 0) + rng() * 0.15;
      col[v * 3] = 0.07 * k; col[v * 3 + 1] = 0.16 * k; col[v * 3 + 2] = 0.08 * k;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    parts.push(g.toNonIndexed());
  }
  const b = new GeoBuilder();
  for (const g of parts) {
    const p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color;
    const base = b.count;
    for (let i = 0; i < p.count; i++) {
      b.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      const nn = V(n.getX(i), n.getY(i) + 0.6, n.getZ(i)).normalize();
      b.nor.push(nn.x, nn.y, nn.z);
      b.uv.push(0, 0);
      b.col.push(c.getX(i), c.getY(i), c.getZ(i));
      b.idx.push(base + i);
    }
  }
  return b.build();
}

export function buildFarBroadleaf(seed: number): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const b = new GeoBuilder();
  for (let k = 0; k < 4; k++) {
    const g = new THREE.IcosahedronGeometry(0.28 + rng() * 0.1, 1).toNonIndexed();
    g.translate((rng() - 0.5) * 0.35, 0.55 + k * 0.1 + rng() * 0.15, (rng() - 0.5) * 0.35);
    const p = g.attributes.position, n = g.attributes.normal;
    const base = b.count;
    for (let i = 0; i < p.count; i++) {
      const s = 0.55 + 0.6 * (p.getY(i) - 0.4) + rng() * 0.12;
      b.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      b.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      b.uv.push(0, 0);
      b.col.push(0.1 * s, 0.2 * s, 0.07 * s);
      b.idx.push(base + i);
    }
  }
  // tronco
  const trunk = new THREE.CylinderGeometry(0.03, 0.05, 0.5, 5).toNonIndexed();
  trunk.translate(0, 0.25, 0);
  const p = trunk.attributes.position, n = trunk.attributes.normal;
  const base = b.count;
  for (let i = 0; i < p.count; i++) {
    b.pos.push(p.getX(i), p.getY(i), p.getZ(i));
    b.nor.push(n.getX(i), n.getY(i), n.getZ(i));
    b.uv.push(0, 0);
    b.col.push(0.1, 0.07, 0.05);
    b.idx.push(base + i);
  }
  return b.build();
}
