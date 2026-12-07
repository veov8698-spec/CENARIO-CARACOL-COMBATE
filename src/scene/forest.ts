import * as THREE from "three";
import { mulberry32, rr, fbm, smoothstep, type Rng } from "./noise";
import { H, forestness, pathDist, streamZ, streamHalfW, HOUSE, normalAt } from "./terrain";
import { inHouse, inGarden, register } from "./layout";
import { buildConifer, buildBroadleaf, buildShrub, buildFern, buildFarConifer, buildFarBroadleaf, type TreeKind, type TreeGeo } from "./trees";
import { MATERIAL_REGISTRY } from "./materials";

export interface ForestMats {
  bark: Record<"oak" | "pine" | "birch" | "ancient", THREE.Material>;
  foliage: Record<"spruce" | "pine" | "oak" | "beech" | "birch" | "ancient" | "shrub" | "fern", THREE.Material>;
  stem: THREE.Material;
  far: THREE.Material;
}

const barkOf = (k: TreeKind) => (k === "spruce" || k === "pine" ? "pine" : k === "beech" ? "oak" : (k as "oak" | "birch" | "ancient"));

interface Cand { kind: TreeKind; x: number; z: number; s: number; yaw: number; tilt: THREE.Vector2; lod: 0 | 1 }

export function createForest(mats: ForestMats) {
  const rng: Rng = mulberry32(2024);
  const kinds: TreeKind[] = ["spruce", "pine", "oak", "beech", "birch", "ancient"];
  const nVar: Record<TreeKind, number> = { spruce: 3, pine: 3, oak: 3, beech: 2, birch: 2, ancient: 2 };
  // gera variantes (LOD0 e LOD1 com mesma semente → mesma silhueta)
  const variants: Record<string, { lod0: TreeGeo; lod1: TreeGeo }[]> = {};
  for (const k of kinds) {
    variants[k] = [];
    for (let i = 0; i < nVar[k]; i++) {
      const seed = 100 + kinds.indexOf(k) * 37 + i * 11;
      const mk = (lod: 0 | 1) => (k === "spruce" || k === "pine" ? buildConifer(seed, k, lod) : buildBroadleaf(seed, k, lod));
      variants[k].push({ lod0: mk(0), lod1: mk(1) });
    }
  }

  const cands: Cand[] = [];
  const pushTree = (kind: TreeKind, x: number, z: number, s: number, lodDist = 40) => {
    const d = Math.hypot(x - HOUSE.x, z - HOUSE.z);
    cands.push({ kind, x, z, s, yaw: rng() * 6.28, tilt: new THREE.Vector2((rng() - 0.5) * 0.05, (rng() - 0.5) * 0.05), lod: d < lodDist ? 0 : 1 });
  };
  const pickKind = (x: number, z: number, f: number): TreeKind => {
    const zone = fbm(x * 0.025 + 10, z * 0.025, 3, 73);
    const edge = 1 - smoothstep(0.25, 0.8, f);
    const ds = Math.abs(z - streamZ(x)) - streamHalfW(x);
    const near = 1 - smoothstep(2, 14, ds);
    const w: [TreeKind, number][] = [
      ["spruce", 0.3 + (zone > 0.5 ? 0.45 : 0) * (1 - near * 0.5)],
      ["pine", 0.25 + (zone > 0.4 && zone < 0.7 ? 0.25 : 0)],
      ["oak", 0.12 + (zone < 0.45 ? 0.35 : 0) + near * 0.1],
      ["beech", 0.1 + (zone < 0.5 ? 0.2 : 0) + near * 0.12],
      ["birch", 0.06 + edge * 0.28 + near * 0.22],
      ["ancient", 0.012],
    ];
    const tot = w.reduce((a, b) => a + b[1], 0);
    let r = rng() * tot;
    for (const [k, v] of w) {
      r -= v;
      if (r <= 0) return k;
    }
    return "spruce";
  };
  const scaleOf = (k: TreeKind) => (k === "birch" ? rr(rng, 0.85, 1.2) : k === "ancient" ? rr(rng, 0.8, 1.1) : rr(rng, 0.8, 1.3));
  const tooClose = (x: number, z: number, r: number) => cands.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < r * r);

  // árvores de destaque (composição inspirada na referência)
  const heroes: [TreeKind, number, number, number][] = [
    ["ancient", -17.5, 10.5, 1.3],
    ["beech", -23.5, 21, 1.15],
    ["oak", -14, -12.5, 1.1],
    ["spruce", 2, -17.5, 1.2],
    ["pine", 14, -17, 1.1],
    ["spruce", 22, -19, 1.15],
    ["pine", -4.5, -18.6, 1.0],
    ["spruce", 35.5, 3, 1.2],
    ["oak", 36.5, -8, 1.1],
    ["birch", -11.5, 3, 1.0],
    ["birch", -12.4, 5.2, 0.9],
    ["pine", -27, -9, 1.2],
    ["spruce", 31, -17, 1.25],
  ];
  heroes.forEach(([k, x, z, s]) => pushTree(k, x, z, s));

  // floresta densa: grade jitterada com densidade orgânica
  const cell = 5.0;
  for (let gx = -68; gx < 68; gx += cell)
    for (let gz = -34; gz < 68; gz += cell) {
      const x = gx + rr(rng, 0.05, 0.95) * cell, z = gz + rr(rng, 0.05, 0.95) * cell;
      const f = forestness(x, z);
      if (inHouse(x, z, 6) || inGarden(x, z, 3)) continue;
      const ds = Math.abs(z - streamZ(x)) - streamHalfW(x);
      if (ds < 2.2) continue;
      if (pathDist(x, z) < 2.4) continue;
      const dens = smoothstep(0.1, 0.55, f) * (0.5 + 0.5 * fbm(x * 0.045, z * 0.045, 3, 71));
      const lone = f < 0.1 ? 0.006 : 0;
      if (rng() > dens * 0.97 + lone) continue;
      if (tooClose(x, z, 2.6)) continue;
      // clareiras internas
      if (fbm(x * 0.06 + 20, z * 0.06, 2, 72) > 0.72 && f > 0.4) continue;
      const k = pickKind(x, z, f);
      pushTree(k, x, z, scaleOf(k));
    }
  // anel intermediário (LOD1) na malha distante
  for (let gx = -150; gx < 150; gx += 9)
    for (let gz = -150; gz < 120; gz += 9) {
      if (Math.abs(gx) < 68 && Math.abs(gz) < 68) continue;
      const x = gx + rr(rng, 0, 9), z = gz + rr(rng, 0, 9);
      const slope = 1 / normalAt(x, z, 2).y;
      if (slope > 1.7) continue;
      if (rng() > 0.85 * (0.5 + 0.5 * fbm(x * 0.03, z * 0.03, 3, 74))) continue;
      const k = pickKind(x, z, 1);
      cands.push({ kind: k, x, z, s: scaleOf(k), yaw: rng() * 6.28, tilt: new THREE.Vector2(0, 0), lod: 1 });
    }

  // cria malhas instanciadas por variante/LOD
  const meshes: THREE.Object3D[] = [];
  type Slot = { mesh: THREE.InstancedMesh; fol: THREE.InstancedMesh; n: number };
  const slots = new Map<string, Slot>();
  const counts = new Map<string, number>();
  const assigned: { c: Cand; vi: number }[] = cands.map((c) => ({ c, vi: Math.floor(rng() * nVar[c.kind]) }));
  assigned.forEach(({ c, vi }) => counts.set(`${c.kind}|${vi}|${c.lod}`, (counts.get(`${c.kind}|${vi}|${c.lod}`) ?? 0) + 1));
  for (const [key, n] of counts) {
    const [k, vi, lod] = key.split("|");
    const v = variants[k][+vi];
    const tg = +lod === 0 ? v.lod0 : v.lod1;
    const trunk = new THREE.InstancedMesh(tg.trunk, mats.bark[barkOf(k as TreeKind)], n);
    const fol = new THREE.InstancedMesh(tg.foliage, mats.foliage[k as TreeKind], n);
    for (const m of [trunk, fol]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.count = 0;
    }
    trunk.name = `tronco-${k}-${vi}-L${lod}`;
    fol.name = `copa-${k}-${vi}-L${lod}`;
    slots.set(key, { mesh: trunk, fol, n: 0 });
    meshes.push(trunk, fol);
  }
  const col = new THREE.Color();
  let regCount = 0;
  for (const { c, vi } of assigned) {
    const slot = slots.get(`${c.kind}|${vi}|${c.lod}`)!;
    const v = variants[c.kind][vi];
    const tg = c.lod === 0 ? v.lod0 : v.lod1;
    const idx = slot.mesh.count;
    const sc = new THREE.Vector3(c.s * rr(rng, 0.92, 1.08), c.s * rr(rng, 0.95, 1.05), c.s * rr(rng, 0.92, 1.08));
    const y = H(c.x, c.z);
    const rec = register({
      type: "tree", kind: c.kind, x: c.x, z: c.z, y, r: tg.meta.trunkR * c.s * 1.1, scale: sc, yaw: c.yaw, tilt: c.tilt,
      meta: { geo: tg.meta, lod: c.lod, rootReach: tg.meta.rootReach * c.s, crownR: tg.meta.crownR * c.s },
      inst: [{ mesh: slot.mesh, index: idx }, { mesh: slot.fol, index: idx }],
    });
    void rec;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(c.x, y, c.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(c.tilt.x, c.yaw, c.tilt.y, "YXZ")),
      sc
    );
    slot.mesh.setMatrixAt(idx, m);
    slot.fol.setMatrixAt(idx, m);
    const kb = rr(rng, 0.8, 1.12);
    slot.mesh.setColorAt(idx, col.setRGB(kb, kb * rr(rng, 0.96, 1.04), kb * rr(rng, 0.92, 1.03)).clone());
    // variação de folhagem: verdes, amarelados e escurecidos
    const k2 = rr(rng, 0.82, 1.12);
    const warm = rng() < 0.12 ? 1 : 0;
    slot.fol.setColorAt(idx, new THREE.Color().setRGB(k2 * (1 + warm * 0.28 + rr(rng, -0.05, 0.05)), k2 * (1 + rr(rng, -0.05, 0.06)), k2 * (1 - warm * 0.35 + rr(rng, -0.05, 0.05))));
    slot.mesh.count++;
    slot.fol.count++;
    regCount++;
  }
  slots.forEach((s) => {
    [s.mesh, s.fol].forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  });

  /* ------------ arbustos e samambaias ------------ */
  const shrubGeos = [buildShrub(5), buildShrub(6), buildShrub(7)];
  const shrubMeshes: THREE.InstancedMesh[] = [];
  const shrubItems: { x: number; z: number; s: number; v: number }[] = [];
  for (let i = 0; i < 700 && shrubItems.length < 320; i++) {
    const x = rr(rng, -62, 62), z = rr(rng, -26, 62);
    if (inHouse(x, z, 0.3) || inGarden(x, z, 0.3)) continue;
    const f = forestness(x, z);
    const ds = Math.abs(z - streamZ(x)) - streamHalfW(x);
    if (ds < 0.9) continue;
    const near = 1 - smoothstep(1, 8, ds);
    const p = 0.12 + f * 0.5 + near * 0.5 + (Math.hypot(x - HOUSE.x, z - HOUSE.z) < 11 ? 0.2 : 0);
    if (rng() > p * 0.7 || pathDist(x, z) < 1.2) continue;
    shrubItems.push({ x, z, s: rr(rng, 0.7, 1.5), v: Math.floor(rng() * 3) });
  }
  shrubGeos.forEach((sg, vi) => {
    const items = shrubItems.filter((s) => s.v === vi);
    const a = new THREE.InstancedMesh(sg.stems, mats.stem, Math.max(1, items.length));
    const b = new THREE.InstancedMesh(sg.foliage, mats.foliage.shrub, Math.max(1, items.length));
    a.count = b.count = items.length;
    items.forEach((it, i) => {
      const sc = new THREE.Vector3(it.s, it.s * rr(rng, 0.8, 1.2), it.s);
      const y = H(it.x, it.z);
      const yaw = rng() * 6.28;
      register({ type: "shrub", kind: "arbusto", x: it.x, z: it.z, y, r: 0.6 * it.s, scale: sc, yaw, tilt: new THREE.Vector2(0, 0), inst: [{ mesh: a, index: i }, { mesh: b, index: i }] });
      const m = new THREE.Matrix4().compose(new THREE.Vector3(it.x, y, it.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), sc);
      a.setMatrixAt(i, m);
      b.setMatrixAt(i, m);
      const k = rr(rng, 0.8, 1.15);
      b.setColorAt(i, new THREE.Color().setRGB(k * rr(rng, 0.9, 1.1), k, k * rr(rng, 0.8, 1.05)));
      a.setColorAt(i, new THREE.Color().setScalar(rr(rng, 0.8, 1.1)));
    });
    for (const m of [a, b]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.frustumCulled = false;
      m.name = "arbusto";
      meshes.push(m);
    }
    shrubMeshes.push(a, b);
  });
  // samambaias
  const fernGeo = [buildFern(11), buildFern(12)];
  const fernItems: { x: number; z: number; s: number; v: number }[] = [];
  for (let i = 0; i < 4000 && fernItems.length < 1100; i++) {
    const x = rr(rng, -60, 60), z = rr(rng, -26, 62);
    if (inHouse(x, z, 0) || inGarden(x, z, 0)) continue;
    const f = forestness(x, z);
    const ds = Math.abs(z - streamZ(x)) - streamHalfW(x);
    if (ds < 0.6) continue;
    const clump = fbm(x * 0.12, z * 0.12, 2, 81);
    const p = (f * 0.7 + (1 - smoothstep(0.5, 6, ds)) * 0.5) * smoothstep(0.35, 0.7, clump);
    if (rng() > p || pathDist(x, z) < 1) continue;
    fernItems.push({ x, z, s: rr(rng, 0.7, 1.5), v: Math.floor(rng() * 2) });
  }
  fernGeo.forEach((fg, vi) => {
    const items = fernItems.filter((s) => s.v === vi);
    const im = new THREE.InstancedMesh(fg, mats.foliage.fern, Math.max(1, items.length));
    im.count = items.length;
    items.forEach((it, i) => {
      const m = new THREE.Matrix4().compose(new THREE.Vector3(it.x, H(it.x, it.z) - 0.02, it.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rng() * 6.28, 0)), new THREE.Vector3(it.s, it.s, it.s));
      im.setMatrixAt(i, m);
      const k = rr(rng, 0.75, 1.1);
      im.setColorAt(i, new THREE.Color().setRGB(k, k * rr(rng, 0.95, 1.08), k * 0.85));
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.layers.set(1);
    im.name = "samambaia";
    meshes.push(im);
  });

  /* ------------ floresta distante cobrindo as montanhas (LOD2) ------------ */
  const farConf = buildFarConifer(1), farConf2 = buildFarConifer(2), farBroad = buildFarBroadleaf(3);
  const farGeos = [farConf, farConf2, farBroad];
  const farItems: { x: number; z: number; h: number; v: number; w: number }[] = [];
  for (let gx = -540; gx < 540; gx += 8.5)
    for (let gz = -540; gz < 380; gz += 8.5) {
      if (Math.abs(gx) < 148 && Math.abs(gz) < 148) continue;
      const x = gx + rr(rng, 0, 8.5), z = gz + rr(rng, 0, 8.5);
      const y = H(x, z);
      const n1 = fbm(x * 0.01, z * 0.01, 3, 91);
      const treeline = 150 + (n1 - 0.5) * 70;
      if (y > treeline) continue;
      const slope = 1 / normalAt(x, z, 4).y;
      if (slope > 1.9) continue;
      const dens = 0.55 + 0.45 * fbm(x * 0.03, z * 0.03, 3, 92);
      const alt = 1 - smoothstep(60, treeline, y) * 0.6;
      if (rng() > dens * alt) continue;
      const broad = rng() < 0.2 + (y < 40 ? 0.15 : 0);
      const h = broad ? rr(rng, 9, 16) : rr(rng, 13, 27) * (1 - smoothstep(80, treeline, y) * 0.45);
      farItems.push({ x, z, h, v: broad ? 2 : rng() < 0.5 ? 0 : 1, w: broad ? h * 0.9 : h * rr(rng, 0.4, 0.55) });
    }
  farGeos.forEach((g, vi) => {
    const items = farItems.filter((i) => i.v === vi);
    const im = new THREE.InstancedMesh(g, mats.far, Math.max(1, items.length));
    im.count = items.length;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    items.forEach((it, i) => {
      q.setFromEuler(new THREE.Euler(0, rng() * 6.28, 0));
      m.compose(new THREE.Vector3(it.x, H(it.x, it.z) - 0.3, it.z), q, new THREE.Vector3(it.w, it.h, it.w));
      im.setMatrixAt(i, m);
      const k = rr(rng, 0.75, 1.3);
      im.setColorAt(i, new THREE.Color().setRGB(k * rr(rng, 0.9, 1.1), k * rr(rng, 0.95, 1.1), k * rr(rng, 0.85, 1.1)));
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.frustumCulled = false;
    im.layers.set(1);
    im.name = "floresta-distante";
    meshes.push(im);
  });

  void MATERIAL_REGISTRY;
  return {
    meshes,
    stats: { trees: regCount, shrubs: shrubItems.length, ferns: fernItems.length, farTrees: farItems.length },
    variants,
  };
}
