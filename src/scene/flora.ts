import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { mulberry32, rr, fbm, fbm3, smoothstep, clamp } from "./noise";
import { H, normalAt, forestness, pathDist, streamZ, streamHalfW, waterY } from "./terrain";
import { inHouse, inGarden, register } from "./layout";
import { GeoBuilder } from "./geo";
import { grassMaterial } from "./materials";

export const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

/* ------------------------------ GRAMA ------------------------------ */
export function tuftGeometry(seed: number, blades = 11) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder();
  for (let i = 0; i < blades; i++) {
    const a = rng() * Math.PI * 2;
    const off = rr(rng, 0.0, 0.07);
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const tan = new THREE.Vector3(-dir.z, 0, dir.x);
    const base = dir.clone().multiplyScalar(off);
    const h = rr(rng, 0.5, 1.0);
    const lean = rr(rng, 0.05, 0.38);
    const w = rr(rng, 0.007, 0.013);
    const nrm = dir.clone().multiplyScalar(0.3).add(new THREE.Vector3(0, 0.9, 0)).normalize();
    const p = (t: number) => base.clone().addScaledVector(dir, lean * t * t * h).add(new THREE.Vector3(0, h * t, 0));
    const col = (k: number): [number, number, number] => [k, k, k * 0.92];
    const kBase = 0.28 + rng() * 0.1, kMid = 0.62 + rng() * 0.15, kTip = 0.95 + rng() * 0.15;
    const mk = (t: number, k: number, wm: number) => {
      const c = p(t);
      return [b.vert(c.clone().addScaledVector(tan, -w * wm), nrm, 0, t, col(k)), b.vert(c.clone().addScaledVector(tan, w * wm), nrm, 1, t, col(k))];
    };
    const [l0, r0] = mk(0, kBase, 1);
    const [l1, r1] = mk(0.5, kMid, 0.8);
    const tip = b.vert(p(1.0), nrm, 0.5, 1, col(kTip));
    b.idx.push(l0, r0, l1, r0, r1, l1, l1, r1, tip);
  }
  return b.build();
}

export function createGrass(count = 30000) {
  const rng = mulberry32(777);
  const geo = [tuftGeometry(1), tuftGeometry(2), tuftGeometry(3)];
  const mat = grassMaterial();
  const per = Math.ceil(count / 3);
  const meshes = geo.map((g) => {
    const im = new THREE.InstancedMesh(g, mat, per);
    im.count = 0;
    im.receiveShadow = false;
    im.castShadow = false;
    im.frustumCulled = false;
    im.layers.set(1);
    im.name = "grama";
    return im;
  });
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let placed = 0;
  let tries = 0;
  while (placed < count && tries < count * 14) {
    tries++;
    const x = -50 + rng() * 104, z = -24 + rng() * 78;
    if (inHouse(x, z, -0.4) || inGarden(x, z, -1.2)) continue;
    const fo = forestness(x, z);
    const ds = Math.abs(z - streamZ(x)) - streamHalfW(x);
    if (ds < 0.7) continue;
    const pd = pathDist(x, z);
    const nz1 = fbm(x * 0.11 + 5, z * 0.11 - 3, 3, 5);
    const bare = smoothstep(0.58, 0.72, nz1);
    let dens = (1 - fo * 0.85) * (1 - bare * 0.92) * (0.35 + 0.65 * fbm(x * 0.07, z * 0.07, 3, 8)) * smoothstep(0.5, 1.7, pd);
    if (ds < 4) dens *= 0.8 + 0.5 * (1 - ds / 4);
    if (rng() > dens) continue;
    const y = H(x, z);
    const hMul = 0.35 + 0.65 * Math.pow(fbm(x * 0.045 + 3, z * 0.045, 3, 14), 1.4) * 1.5 + (ds < 6 ? 0.25 : 0) + (fo > 0.3 ? 0.1 : 0);
    const sx = rr(rng, 1.5, 2.6);
    dummy.position.set(x, y - 0.03, z);
    dummy.rotation.set((rng() - 0.5) * 0.15, rng() * 6.28, (rng() - 0.5) * 0.15);
    dummy.scale.set(sx, clamp(hMul * rr(rng, 0.55, 1.1), 0.18, 1.1), sx);
    dummy.updateMatrix();
    const mi = placed % 3;
    const mesh = meshes[mi];
    mesh.setMatrixAt(mesh.count, dummy.matrix);
    // cor: varia entre verde vivo, oliva e seco
    const dry = smoothstep(0.55, 0.8, fbm(x * 0.06, z * 0.06, 3, 15));
    col.copy(srgb(0.22 + rng() * 0.09 + dry * 0.2, 0.32 + rng() * 0.09, 0.07 + rng() * 0.04));
    col.multiplyScalar(1.1 + rng() * 0.5);
    mesh.setColorAt(mesh.count, col);
    mesh.count++;
    placed++;
  }
  meshes.forEach((m) => {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return { meshes, count: placed };
}

/* ------------------------------ FLORES ------------------------------ */
function flowerGeometry() {
  const b = new GeoBuilder();
  const nrm = new THREE.Vector3(0, 1, 0);
  // caule
  const stem = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.015, 0.2, 0.01), new THREE.Vector3(0.02, 0.38, 0)];
  b.addTube(stem, [0.006, 0.005, 0.004], 4, 0.3, [0.22, 0.4, 0.12]);
  const head = new THREE.Vector3(0.02, 0.385, 0);
  const petals = 9;
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(a), 0.18, Math.sin(a)).normalize();
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const tip = head.clone().addScaledVector(dir, 0.045);
    const b0 = head.clone().addScaledVector(side, -0.008).addScaledVector(dir, 0.01);
    const b1 = head.clone().addScaledVector(side, 0.008).addScaledVector(dir, 0.01);
    const m0 = head.clone().addScaledVector(dir, 0.028).addScaledVector(side, -0.011);
    const m1 = head.clone().addScaledVector(dir, 0.028).addScaledVector(side, 0.011);
    const v = [b.vert(b0, nrm, 0, 0, [1, 1, 1]), b.vert(b1, nrm, 1, 0, [1, 1, 1]), b.vert(m1, nrm, 1, 1, [1, 1, 1]), b.vert(m0, nrm, 0, 1, [1, 1, 1]), b.vert(tip, nrm, 0.5, 1, [1, 1, 1])];
    b.idx.push(v[0], v[1], v[2], v[0], v[2], v[3], v[3], v[2], v[4]);
  }
  // miolo amarelo
  const c = b.vert(head.clone().add(new THREE.Vector3(0, 0.01, 0)), nrm, 0.5, 0.5, [1.0, 0.7, 0.1]);
  const ring: number[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 6.283;
    ring.push(b.vert(head.clone().add(new THREE.Vector3(Math.cos(a) * 0.012, 0.004, Math.sin(a) * 0.012)), nrm, 0.5, 0.5, [0.9, 0.55, 0.08]));
  }
  for (let i = 0; i < 8; i++) b.idx.push(c, ring[(i + 1) % 8], ring[i]);
  return b.build();
}

export function createFlowers(count = 2200) {
  const rng = mulberry32(4242);
  const geo = flowerGeometry();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, side: THREE.DoubleSide });
  const im = new THREE.InstancedMesh(geo, mat, count);
  im.layers.set(1);
  im.receiveShadow = true;
  const palette = [srgb(0.95, 0.95, 0.92), srgb(0.95, 0.95, 0.92), srgb(0.98, 0.78, 0.12), srgb(0.7, 0.45, 0.85), srgb(0.95, 0.55, 0.65), srgb(0.98, 0.9, 0.2)];
  const d = new THREE.Object3D();
  let n = 0;
  const clusters: [number, number, number, number][] = [];
  for (let i = 0; i < 46; i++) {
    for (let t = 0; t < 30; t++) {
      const x = -42 + rng() * 90, z = -12 + rng() * 60;
      if (inHouse(x, z, 1) || inGarden(x, z, 0.5) || forestness(x, z) > 0.3 || Math.abs(z - streamZ(x)) < streamHalfW(x) + 1.5) continue;
      clusters.push([x, z, rr(rng, 1.0, 3.2), Math.floor(rng() * palette.length)]);
      break;
    }
  }
  for (const [cx, cz, rad, pi] of clusters) {
    const k = Math.floor(rr(rng, 12, 60));
    for (let j = 0; j < k && n < count; j++) {
      const a = rng() * 6.28, r = Math.sqrt(rng()) * rad;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (pathDist(x, z) < 0.5 || inGarden(x, z, 0.2) || inHouse(x, z, 0.5)) continue;
      d.position.set(x, H(x, z) - 0.01, z);
      d.rotation.set((rng() - 0.5) * 0.5, rng() * 6.28, (rng() - 0.5) * 0.5);
      const s = rr(rng, 0.7, 1.35);
      d.scale.set(s, s * rr(rng, 0.8, 1.3), s);
      d.updateMatrix();
      im.setMatrixAt(n, d.matrix);
      const c = palette[rng() < 0.82 ? pi : Math.floor(rng() * palette.length)].clone().multiplyScalar(rr(rng, 0.85, 1.05));
      im.setColorAt(n, c);
      n++;
    }
  }
  im.count = n;
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.name = "flores";
  return { meshes: [im], count: n };
}

/* ------------------------- FOLHAS CAÍDAS / SERAPILHEIRA ------------------------- */
export function createLitter(tex: THREE.Texture, count = 4200) {
  const rng = mulberry32(999);
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.92 });
  const meshes: THREE.InstancedMesh[] = [];
  for (let c = 0; c < 4; c++) {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    const col = c % 2, row = Math.floor(c / 2);
    for (let i = 0; i < uv.count; i++) uv.setXY(i, col * 0.5 + uv.getX(i) * 0.5, 1 - (row + 1) * 0.5 + uv.getY(i) * 0.5);
    const im = new THREE.InstancedMesh(g, mat, Math.ceil(count / 4));
    im.count = 0;
    im.receiveShadow = true;
    im.layers.set(1);
    im.name = "folhas-caidas";
    meshes.push(im);
  }
  const d = new THREE.Object3D();
  const q = new THREE.Quaternion();
  let n = 0;
  let tries = 0;
  while (n < count && tries < count * 20) {
    tries++;
    const x = -56 + rng() * 120, z = -26 + rng() * 90;
    if (inHouse(x, z, 0.2) || inGarden(x, z, -0.5)) continue;
    const fo = forestness(x, z);
    const ds = Math.abs(z - streamZ(x)) - streamHalfW(x);
    if (ds < 0.5) continue;
    const dens = 0.08 + fo * 0.7 + smoothstep(0.5, 0.75, fbm(x * 0.1, z * 0.1, 3, 61)) * 0.4;
    if (rng() > dens) continue;
    const nrm = normalAt(x, z);
    q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nrm);
    d.position.set(x, H(x, z) + 0.012 + rng() * 0.02, z);
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28);
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler((rng() - 0.5) * 0.4, 0, (rng() - 0.5) * 0.4));
    d.quaternion.copy(q).multiply(yaw).multiply(tilt);
    const s = rr(rng, 0.12, 0.28);
    d.scale.set(s, s, s);
    d.updateMatrix();
    const m = meshes[n % 4];
    m.setMatrixAt(m.count, d.matrix);
    const k = rr(rng, 0.55, 1.1);
    m.setColorAt(m.count, new THREE.Color().setRGB(k * rr(rng, 0.9, 1.15), k * rr(rng, 0.7, 1.0), k * rr(rng, 0.55, 0.9)));
    m.count++;
    n++;
  }
  meshes.forEach((m) => {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return { meshes, count: n };
}

/* ------------------------------- PEDRAS ------------------------------- */
export function rockGeometry(seed: number, detail: number, ex: number, ey: number, ez: number) {
  const rng = mulberry32(seed);
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  g = mergeVertices(g, 1e-4);
  const pos = g.attributes.position;
  const cuts = Array.from({ length: 4 }, () => ({
    n: new THREE.Vector3(rng() - 0.5, rng() * 0.8 - 0.1, rng() - 0.5).normalize(),
    o: rr(rng, 0.7, 0.88),
  }));
  const d = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i).normalize();
    let r = 1 + 0.5 * (fbm3(d.x * 1.4 + seed, d.y * 1.4, d.z * 1.4, 3, seed) - 0.5) + 0.1 * (fbm3(d.x * 5, d.y * 5 + seed, d.z * 5, 3, seed + 3) - 0.5);
    for (const c of cuts) {
      const dd = d.dot(c.n);
      if (dd > 0.05) r = Math.min(r, c.o / dd);
    }
    // arredonda levemente as arestas das facetas
    const p = d.clone().multiplyScalar(r);
    p.set(p.x * ex, Math.max(p.y * ey, -0.55 * ey), p.z * ez);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  g.computeVertexNormals();
  return g;
}

export function createRocks(mat: THREE.Material) {
  const rng = mulberry32(31337);
  const big = [rockGeometry(1, 4, 1.15, 0.8, 1), rockGeometry(2, 4, 1.0, 0.7, 1.3), rockGeometry(3, 4, 1.3, 0.9, 0.95)];
  const small = [rockGeometry(4, 3, 1, 0.75, 1.1), rockGeometry(5, 3, 1.2, 0.7, 0.9), rockGeometry(6, 3, 0.95, 0.85, 1.05)];
  const geos = [...big, ...small];
  interface R { x: number; z: number; s: number; y: number; v: number; kind: string; sink: number }
  const list: R[] = [];
  const add = (x: number, z: number, s: number, kind: string, yBase?: number, sink = 0.2) => {
    const v = s > 0.55 ? Math.floor(rng() * 3) : 3 + Math.floor(rng() * 3);
    list.push({ x, z, s, y: yBase ?? H(x, z), v, kind, sink });
  };
  // primeiro plano: grandes pedras cobertas de musgo
  [[-8.6, 17.4, 1.35], [-6.4, 19.4, 1.05], [-10.3, 20.6, 1.6], [-4.4, 18.2, 0.5], [-12.4, 16.2, 0.7]].forEach(([x, z, s]) => add(x, z, s, "boulder-musgo", undefined, 0.35));
  // riacho: no leito (sobem acima da água) e margens
  for (let i = 0; i < 90; i++) {
    const x = rr(rng, -56, 56);
    const zc = streamZ(x), hw = streamHalfW(x);
    const side = rng() < 0.55 ? 0 : rr(rng, -1, 1);
    const z = zc + (side === 0 ? rr(rng, -0.8, 0.8) * hw : (side > 0 ? 1 : -1) * (hw * rr(rng, 0.75, 1.5)));
    const s = rng() < 0.2 ? rr(rng, 0.6, 1.25) : rr(rng, 0.18, 0.55);
    add(x, z, s, side === 0 ? "riacho" : "margem", undefined, 0.3);
  }
  // quedas d'água: pedras na crista e na base
  for (const xf of [-22.9, 13.6, 39.8]) {
    for (let k = 0; k < 7; k++) {
      const x = xf + rr(rng, -1.2, 1.2);
      const zc = streamZ(x), hw = streamHalfW(x);
      add(x, zc + rr(rng, -1, 1) * hw * 0.95, rr(rng, 0.4, 0.9), "queda", undefined, 0.35);
    }
  }
  // espalhadas na mata e no pasto
  for (let i = 0; i < 70; i++) {
    const x = rr(rng, -62, 62), z = rr(rng, -24, 60);
    if (inHouse(x, z, 1.5) || inGarden(x, z, 0.5) || Math.abs(z - streamZ(x)) < streamHalfW(x) + 1) continue;
    add(x, z, rng() < 0.25 ? rr(rng, 0.6, 1.3) : rr(rng, 0.2, 0.6), "campo", undefined, 0.25);
  }
  const mkMeshes = geos.map((g, vi) => {
    const items = list.filter((r) => r.v === vi);
    const im = new THREE.InstancedMesh(g, mat, Math.max(1, items.length));
    im.count = items.length;
    im.castShadow = true;
    im.receiveShadow = true;
    im.name = "pedras-" + vi;
    items.forEach((r, i) => {
      const yaw = rng() * 6.28;
      const tilt = new THREE.Vector2((rng() - 0.5) * 0.25, (rng() - 0.5) * 0.25);
      const sc = new THREE.Vector3(r.s * rr(rng, 0.85, 1.25), r.s * rr(rng, 0.7, 1.1), r.s * rr(rng, 0.85, 1.25));
      // centro da pedra: parte inferior (≈ -0.55*ey*s) afunda "sink" no terreno
      const y = r.y + sc.y * 0.55 * 0.85 - r.sink * sc.y * 0.5;
      const rec = register({
        type: "rock", kind: r.kind, x: r.x, z: r.z, y, r: Math.max(sc.x, sc.z) * 0.95, scale: sc, yaw, tilt,
        meta: { halfH: sc.y * 0.55, vi },
        inst: [{ mesh: im, index: i }],
      });
      const m = new THREE.Matrix4();
      const e = new THREE.Euler(tilt.x, yaw, tilt.y, "YXZ");
      m.compose(new THREE.Vector3(r.x, y, r.z), new THREE.Quaternion().setFromEuler(e), sc);
      im.setMatrixAt(i, m);
      const k = rr(rng, 0.78, 1.15);
      const warm = rng();
      im.setColorAt(i, new THREE.Color().setRGB(k * (0.96 + warm * 0.08), k * (0.97 + warm * 0.02), k * (1.0 - warm * 0.1)));
      void rec;
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    return im;
  });
  void waterY;
  return { meshes: mkMeshes, count: list.length };
}
