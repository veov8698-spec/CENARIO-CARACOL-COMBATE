import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { mulberry32, rr, fbm3, type Rng } from "./noise";
import { GeoBuilder } from "./geo";

export interface HouseMats {
  stone: THREE.Material;
  brick: THREE.Material;
  mortar: THREE.Material;
  tile: THREE.Material;
  woodX: THREE.Material;
  woodY: THREE.Material;
  woodZ: THREE.Material;
  woodDark: THREE.Material;
  iron: THREE.Material;
  glass: THREE.Material;
  interior: THREE.Material;
  leaf: THREE.Material;
  stoneBase: THREE.Material;
}

export interface BlockRec { wall: string; row: number; x0: number; x1: number; y0: number; y1: number; kind: "stone" | "brick" }

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UPV = V(0, 1, 0);

/** lote de instâncias de uma mesma geometria/material */
class Batch {
  items: { m: THREE.Matrix4; c: THREE.Color | null }[] = [];
  constructor(public geo: THREE.BufferGeometry, public mat: THREE.Material, public cast = true) {}
  add(m: THREE.Matrix4, c?: THREE.Color) {
    this.items.push({ m, c: c ?? null });
  }
  build(name: string) {
    const im = new THREE.InstancedMesh(this.geo, this.mat, Math.max(1, this.items.length));
    im.count = this.items.length;
    this.items.forEach((it, i) => {
      im.setMatrixAt(i, it.m);
      if (it.c) im.setColorAt(i, it.c);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = this.cast;
    im.receiveShadow = true;
    im.name = name;
    im.frustumCulled = false;
    return im;
  }
}

const _e = new THREE.Euler();
function M(pos: THREE.Vector3, quat: THREE.Quaternion, size: THREE.Vector3) {
  return new THREE.Matrix4().compose(pos, quat, size);
}
function basisQuat(u: THREE.Vector3, up: THREE.Vector3, n: THREE.Vector3) {
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, up, n));
}

function stoneGeometry(seed: number) {
  const g0 = new THREE.BoxGeometry(1, 1, 1, 4, 3, 3);
  g0.deleteAttribute("uv");
  g0.deleteAttribute("normal");
  const g = mergeVertices(g0, 1e-4);
  const pos = g.attributes.position;
  const rng = mulberry32(seed);
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const len = p.length();
    // arredonda cantos
    const rounded = p.clone().normalize().multiplyScalar(0.5 * 1.18);
    const k = 0.22 + (Math.abs(p.x) * Math.abs(p.y) + Math.abs(p.y) * Math.abs(p.z) + Math.abs(p.x) * Math.abs(p.z)) * 0.5;
    p.lerp(rounded, Math.min(0.45, k * 0.5));
    p.clampScalar(-0.5, 0.5);
    // rugosidade e lascas
    const n = fbm3(p.x * 4 + seed, p.y * 4, p.z * 4, 3, seed) - 0.5;
    const edge = Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z));
    p.addScaledVector(p.clone().normalize(), n * 0.1 * (edge > 0.45 ? 1 : 0.6));
    if (len > 0.8 && rng() < 0.12) p.multiplyScalar(0.93); // lasca num canto
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  g.computeVertexNormals();
  return g;
}
function brickGeometry(seed: number) {
  const g0 = new THREE.BoxGeometry(1, 1, 1, 3, 2, 2);
  g0.deleteAttribute("uv");
  g0.deleteAttribute("normal");
  const g = mergeVertices(g0, 1e-4);
  const pos = g.attributes.position;
  const rng = mulberry32(seed);
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const corner = Math.abs(p.x) > 0.49 && Math.abs(p.y) > 0.49 && Math.abs(p.z) > 0.49;
    if (corner && rng() < 0.2) p.multiplyScalar(0.86); // tijolo quebrado
    p.x += (rng() - 0.5) * 0.02;
    p.y += (rng() - 0.5) * 0.04;
    p.z += (rng() - 0.5) * 0.04;
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  g.computeVertexNormals();
  return g;
}
function tileGeometry() {
  const g = new THREE.BoxGeometry(0.215, 0.022, 0.38, 6, 1, 4);
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  const gg = mergeVertices(g, 1e-4);
  const pos = gg.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const c = (x / 0.1075) ** 2;
    pos.setY(i, pos.getY(i) + 0.014 * c * (pos.getY(i) > 0 ? 1 : 1) - 0.007 + (z > 0.1 ? (z - 0.1) * 0.03 : 0));
  }
  gg.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  gg.computeVertexNormals();
  return gg;
}

export const HOUSE_DIMS = { hx: 4.5, hz: 3.0, wallTopFB: 3.42, rise: 0.81, ridgeY: 5.89 };

export function buildHouse(mats: HouseMats, seed = 1234) {
  const rng: Rng = mulberry32(seed);
  const g = new THREE.Group();
  g.name = "casa-rural";
  const { hx, hz } = HOUSE_DIMS;
  const unit = new THREE.BoxGeometry(1, 1, 1);
  unit.deleteAttribute("uv");
  unit.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(24 * 2), 2));

  const stoneV = [stoneGeometry(11), stoneGeometry(23), stoneGeometry(37), stoneGeometry(51)];
  const stoneB = stoneV.map((geo) => new Batch(geo, mats.stone));
  const stoneBaseB = stoneV.map((geo) => new Batch(geo, mats.stoneBase));
  const brickB = new Batch(brickGeometry(7), mats.brick);
  const mortarB = new Batch(unit, mats.mortar);
  const woodX = new Batch(unit, mats.woodX);
  const woodY = new Batch(unit, mats.woodY);
  const woodZ = new Batch(unit, mats.woodZ);
  const woodDark = new Batch(unit, mats.woodDark);
  const ironB = new Batch(unit, mats.iron);
  const tileB = new Batch(tileGeometry(), mats.tile);
  const blockRecs: BlockRec[] = [];

  /* ------------- fileiras globais de alvenaria ------------- */
  const rows: { y0: number; h: number }[] = [];
  for (let y = -0.35; y < 5.95; ) {
    const h = y < 0.65 ? rr(rng, 0.26, 0.34) : rr(rng, 0.17, 0.29);
    rows.push({ y0: y, h });
    y += h;
  }
  const snapDown = (y: number) => rows.reduce((a, r) => (Math.abs(r.y0 - y) < Math.abs(a - y) ? r.y0 : a), rows[0].y0);
  const snapUp = (y: number) => rows.reduce((a, r) => (Math.abs(r.y0 + r.h - y) < Math.abs(a - y) ? r.y0 + r.h : a), rows[0].y0 + rows[0].h);

  interface Opening { u0: number; u1: number; y0: number; y1: number; kind: "window" | "door"; id: string }
  const mkOpening = (u0: number, u1: number, y0: number, y1: number, kind: "window" | "door", id: string): Opening => ({
    u0, u1, y0: snapDown(y0), y1: snapUp(y1), kind, id,
  });

  const D = 0.34;
  const stonesPlaced: { wall: string }[] = [];

  function buildWall(name: string, origin: THREE.Vector3, u: THREE.Vector3, n: THREE.Vector3, L: number, kind: "fb" | "side", opens: Opening[], gableOriginZ?: number) {
    const q = basisQuat(u, UPV, n);
    const place = (x0: number, x1: number, y0: number, y1: number, ri: number, brick: boolean) => {
      const w = x1 - x0, h = y1 - y0;
      const depth = rr(rng, 0.3, 0.42);
      const prot = rr(rng, -0.02, 0.035);
      const c = origin.clone().addScaledVector(u, (x0 + x1) / 2 + rr(rng, -0.004, 0.004)).addScaledVector(UPV, (y0 + y1) / 2).addScaledVector(n, -depth / 2 + prot);
      const rq = new THREE.Quaternion().setFromEuler(_e.set(rr(rng, -0.015, 0.015), rr(rng, -0.025, 0.025), rr(rng, -0.012, 0.012)));
      const qq = q.clone().multiply(rq);
      if (brick) {
        const col = new THREE.Color().setRGB(rr(rng, 0.8, 1.15), rr(rng, 0.75, 1.0), rr(rng, 0.7, 1.0));
        brickB.add(M(c, qq, V(w, h, depth * 0.9)), col);
      } else {
        const k = rr(rng, 0.8, 1.15);
        const warm = rng();
        const col = new THREE.Color().setRGB(k * (0.95 + warm * 0.1), k * (0.95 + warm * 0.03), k * (1.0 - warm * 0.12));
        const bset = y0 < 0.6 ? stoneBaseB : stoneB;
        bset[Math.floor(rng() * 4)].add(M(c, qq, V(w, h, depth)), col);
      }
      blockRecs.push({ wall: name, row: ri, x0, x1, y0, y1, kind: brick ? "brick" : "stone" });
      stonesPlaced.push({ wall: name });
    };
    rows.forEach((r, ri) => {
      const odd = ri % 2 === 1;
      let a = kind === "fb" ? (odd ? 0 : D) : odd ? D : 0;
      let b = kind === "fb" ? (odd ? L : L - D) : odd ? L - D : L;
      let top = r.y0 + r.h;
      let y1 = top;
      if (kind === "fb") {
        if (r.y0 >= HOUSE_DIMS.wallTopFB - 0.06) return;
        y1 = Math.min(top, HOUSE_DIMS.wallTopFB);
      } else {
        // empena: limita pela linha do telhado
        const zc = gableOriginZ!;
        const zmaxBlock = y1 > 3.46 ? hz - (y1 - 3.46) / HOUSE_DIMS.rise - 0.05 : hz;
        if (zmaxBlock < 0.25) return;
        const ua = zc - zmaxBlock, ub = zc + zmaxBlock;
        // u mede-se de z=+3 (u=0) para z=-3 (u=6) ou inverso; origem em gableOriginZ simétrico -> usa centro
        const centerU = L / 2;
        a = Math.max(a, centerU - zmaxBlock);
        b = Math.min(b, centerU + zmaxBlock);
        void ua; void ub;
      }
      if (b - a < 0.2) return;
      // recortes das aberturas
      let intervals: [number, number][] = [[a, b]];
      for (const o of opens) {
        if (r.y0 < o.y1 - 0.001 && r.y0 + r.h > o.y0 + 0.001) {
          const next: [number, number][] = [];
          for (const [s, e] of intervals) {
            if (o.u1 <= s || o.u0 >= e) next.push([s, e]);
            else {
              if (o.u0 > s + 0.06) next.push([s, o.u0]);
              if (o.u1 < e - 0.06) next.push([o.u1, e]);
            }
          }
          intervals = next;
        }
      }
      for (const [s, e] of intervals) {
        // núcleo de argamassa preenchendo o vão da fileira
        const cw = e - s, ch = y1 - r.y0;
        if (ch > 0.03 && cw > 0.05) {
          const cc = origin.clone().addScaledVector(u, (s + e) / 2).addScaledVector(UPV, r.y0 + ch / 2).addScaledVector(n, -0.27);
          mortarB.add(M(cc, q, V(cw + 0.02, ch + 0.005, 0.38)));
        }
        // blocos
        const zoneBrickEnds = rng() < 0.28;
        let x = s;
        const base = r.y0 < 0.6;
        while (x < e - 0.04) {
          const remain = e - x;
          let w = base ? rr(rng, 0.5, 0.95) : rr(rng, 0.3, 0.68);
          if (remain - w < 0.28) w = remain;
          if (w > 1.1) w = remain / 2;
          const x1 = Math.min(e, x + w);
          const atEnd = x < s + 0.02 || x1 > e - 0.02;
          const bh = y1 - r.y0;
          const asBrick = !base && ((atEnd && zoneBrickEnds) || rng() < 0.035);
          const gapA = 0.012 + rng() * 0.012;
          if (asBrick) {
            // empilha tijolos ocupando a altura da fileira
            const nb = Math.max(1, Math.round(bh / 0.095));
            const bw = x1 - x;
            const nL = Math.max(1, Math.round(bw / 0.235));
            for (let j = 0; j < nb; j++) {
              const yy0 = r.y0 + (j * bh) / nb, yy1 = r.y0 + ((j + 1) * bh) / nb;
              const off = j % 2 ? 0.5 : 0;
              for (let k2 = 0; k2 < nL; k2++) {
                const xa = x + ((k2 + off * 0.5) * bw) / nL, xb = x + ((k2 + 1 + off * 0.5) * bw) / nL;
                const xa2 = Math.max(x, xa), xb2 = Math.min(x1, xb);
                if (xb2 - xa2 > 0.05) place(xa2 + 0.004, xb2 - 0.004, yy0 + 0.004, yy1 - 0.004, ri, true);
              }
            }
          } else {
            place(x + gapA / 2, x1 - gapA / 2, r.y0 + 0.008, y1 - 0.008 - rng() * 0.012, ri, false);
          }
          x = x1;
        }
      }
    });
  }

  /* ---------------- aberturas ---------------- */
  const winH = 1.25;
  const opensFront: Opening[] = [
    mkOpening(hx + 2.6 - 0.5, hx + 2.6 + 0.5, 1.15, 1.15 + winH, "window", "wf1"),
    mkOpening(hx - 3.3 - 0.5, hx - 3.3 + 0.5, 1.15, 1.15 + winH, "window", "wf2"),
    mkOpening(hx - 0.9 - 0.5, hx - 0.9 + 0.5, 0.3, 2.5, "door", "door"),
  ];
  const opensBack: Opening[] = [
    mkOpening(2.0 - 0.45, 2.0 + 0.45, 1.2, 2.4, "window", "wb1"),
    mkOpening(6.4 - 0.45, 6.4 + 0.45, 1.2, 2.4, "window", "wb2"),
  ];
  const opensRight: Opening[] = [
    mkOpening(3.0 - 0.45 + 0.3, 3.0 + 0.45 + 0.3, 1.15, 2.4, "window", "wr1"),
    mkOpening(3.0 - 0.38, 3.0 + 0.38, 4.0, 4.85, "window", "wr2"),
  ];
  const opensLeft: Opening[] = [mkOpening(1.7 - 0.4, 1.7 + 0.4, 1.3, 2.4, "window", "wl1")];

  // frente (+z), traseira (-z), empena direita (+x), empena esquerda (-x)
  buildWall("frente", V(-hx, 0, hz), V(1, 0, 0), V(0, 0, 1), 2 * hx, "fb", opensFront);
  buildWall("traseira", V(hx, 0, -hz), V(-1, 0, 0), V(0, 0, -1), 2 * hx, "fb", opensBack);
  buildWall("empena-dir", V(hx, 0, hz), V(0, 0, -1), V(1, 0, 0), 2 * hz, "side", opensRight, 0);
  buildWall("empena-esq", V(-hx, 0, -hz), V(0, 0, 1), V(-1, 0, 0), 2 * hz, "side", opensLeft, 0);

  // pilares de canto (quoins) já resultam da alternância das fileiras

  /* ---------------- janelas e porta ---------------- */
  const glassGeo = new THREE.PlaneGeometry(1, 1);
  const glassMeshes: THREE.Mesh[] = [];
  const addWindow = (o: Opening, origin: THREE.Vector3, u: THREE.Vector3, n: THREE.Vector3) => {
    const q = basisQuat(u, UPV, n);
    const w = o.u1 - o.u0, h = o.y1 - o.y0 - 0.17;
    const cu = (o.u0 + o.u1) / 2;
    const yb = o.y0 + 0.07;
    const C = (du: number, dy: number, dn: number) => origin.clone().addScaledVector(u, cu + du).addScaledVector(UPV, yb + dy).addScaledVector(n, dn);
    const t = 0.07;
    const zN = -0.2;
    const fr = (du: number, dy: number, sw: number, sh: number, dn = zN, b = woodX) => b.add(M(C(du, dy, dn), q, V(sw, sh, 0.1)));
    // caixilho externo
    fr(0, 0.0, w - 0.02, t); // peitoril
    fr(0, h - 0.02, w - 0.02, t);
    fr(-(w / 2 - 0.045), h / 2 - 0.01, t, h, zN, woodY);
    fr(w / 2 - 0.045, h / 2 - 0.01, t, h, zN, woodY);
    // travessas (6 vidros)
    fr(0, h / 2, w - 0.1, 0.035, zN - 0.01);
    fr(-(w / 6), h / 2, 0.035, h - 0.08, zN - 0.01, woodY);
    fr(w / 6, h / 2, 0.035, h - 0.08, zN - 0.01, woodY);
    // vidro
    const gm = new THREE.Mesh(glassGeo, mats.glass);
    gm.position.copy(C(0, h / 2 - 0.01, zN - 0.045));
    gm.quaternion.copy(q);
    gm.scale.set(w - 0.1, h - 0.05, 1);
    gm.name = "vidro-" + o.id;
    g.add(gm);
    glassMeshes.push(gm);
    // peitoril de pedra e verga de madeira
    const sillQ = q;
    const sill = origin.clone().addScaledVector(u, cu).addScaledVector(UPV, o.y0 - 0.03).addScaledVector(n, 0.07);
    stoneB[1].add(M(sill, sillQ, V(w + 0.28, 0.1, 0.5)), new THREE.Color(1.05, 1.0, 0.95));
    const lint = origin.clone().addScaledVector(u, cu).addScaledVector(UPV, o.y1 - 0.08).addScaledVector(n, -0.12);
    woodX.add(M(lint, q, V(w + 0.45, 0.16, 0.5)));
    // escuro interior atrás do vidro
    const dark = origin.clone().addScaledVector(u, cu).addScaledVector(UPV, yb + h / 2).addScaledVector(n, -0.42);
    interiorBackplates.push(M(dark, q, V(w, h, 0.02)));
  };
  const interiorBackplates: THREE.Matrix4[] = [];
  const addDoor = (o: Opening, origin: THREE.Vector3, u: THREE.Vector3, n: THREE.Vector3) => {
    const q = basisQuat(u, UPV, n);
    const w = o.u1 - o.u0, cu = (o.u0 + o.u1) / 2;
    const h = o.y1 - o.y0 - 0.2;
    const C = (du: number, dy: number, dn: number) => origin.clone().addScaledVector(u, cu + du).addScaledVector(UPV, o.y0 + dy).addScaledVector(n, dn);
    const pw = w / 5;
    for (let i = 0; i < 5; i++) {
      const jitter = (rng() - 0.5) * 0.012;
      woodY.add(M(C(-w / 2 + pw * (i + 0.5), h / 2, -0.17 + rng() * 0.01), basisQuat(u, UPV, n), V(pw - 0.006, h + jitter, 0.05)), new THREE.Color().setScalar(rr(rng, 0.8, 1.1)));
    }
    // travessas
    for (const yy of [0.25, h / 2, h - 0.25]) woodX.add(M(C(0, yy, -0.135), q, V(w - 0.06, 0.13, 0.04)));
    // dobradiças e fechadura
    for (const yy of [0.3, h - 0.3]) ironB.add(M(C(-w / 2 + 0.2, yy, -0.105), q, V(0.4, 0.045, 0.012)));
    ironB.add(M(C(w / 2 - 0.12, h * 0.48, -0.11), q, V(0.05, 0.18, 0.02)));
    // batente
    woodY.add(M(C(-w / 2 - 0.02, h / 2 + 0.05, -0.17), q, V(0.1, h + 0.12, 0.15)));
    woodY.add(M(C(w / 2 + 0.02, h / 2 + 0.05, -0.17), q, V(0.1, h + 0.12, 0.15)));
    woodX.add(M(C(0, h + 0.1, -0.15), q, V(w + 0.34, 0.2, 0.55)));
    // degrau de pedra
    stoneB[2].add(M(C(0, -0.05, 0.38), q, V(w + 0.8, 0.16, 0.7)), new THREE.Color(1.0, 0.98, 0.95));
    const dark = C(0, h / 2, -0.4);
    interiorBackplates.push(M(dark, q, V(w, h, 0.02)));
  };
  const wallFrames: Record<string, { o: THREE.Vector3; u: THREE.Vector3; n: THREE.Vector3; list: Opening[] }> = {
    f: { o: V(-hx, 0, hz), u: V(1, 0, 0), n: V(0, 0, 1), list: opensFront },
    b: { o: V(hx, 0, -hz), u: V(-1, 0, 0), n: V(0, 0, -1), list: opensBack },
    r: { o: V(hx, 0, hz), u: V(0, 0, -1), n: V(1, 0, 0), list: opensRight },
    l: { o: V(-hx, 0, -hz), u: V(0, 0, 1), n: V(-1, 0, 0), list: opensLeft },
  };
  for (const k of Object.keys(wallFrames)) {
    const w = wallFrames[k];
    for (const o of w.list) (o.kind === "door" ? addDoor : addWindow)(o, w.o, w.u, w.n);
  }

  /* ---------------- fundação e piso ---------------- */
  // soleira/plinto em pedras grandes irregulares é gerada pelas primeiras fileiras (stoneBase)

  /* ---------------- telhado ---------------- */
  const SL = (hz + 0.45) / Math.cos(Math.atan(HOUSE_DIMS.rise));
  const th = Math.atan(HOUSE_DIMS.rise);
  const roofX0 = -hx - 0.55, roofX1 = hx + 0.55;
  const tileCol = () => {
    const k = rr(rng, 0.7, 1.15);
    const aged = rng();
    return new THREE.Color().setRGB(k * (1.0 + aged * 0.05), k * (0.92 + rng() * 0.12), k * (0.9 + rng() * 0.1) * (aged > 0.85 ? 0.8 : 1));
  };
  function roofPlane(F: THREE.Matrix4, x0: number, x1: number, len: number, boards: Batch, rafterSpacing = 0.62) {
    const Fq = new THREE.Quaternion(), Fp = new THREE.Vector3(), Fs = new THREE.Vector3();
    F.decompose(Fp, Fq, Fs);
    const tf = (lx: number, ly: number, lz: number, rot: THREE.Quaternion, size: THREE.Vector3) => {
      const pos = new THREE.Vector3(lx, ly, lz).applyMatrix4(F);
      return M(pos, Fq.clone().multiply(rot), size);
    };
    const ident = new THREE.Quaternion();
    // tabuado
    boards.add(tf((x0 + x1) / 2, -0.05, len / 2, ident, V(x1 - x0, 0.08, len)));
    // caibros
    for (let x = x0 + 0.2; x < x1; x += rafterSpacing * rr(rng, 0.9, 1.1)) woodZ.add(tf(x, -0.16, len / 2 + 0.2, ident, V(0.075, 0.13, len + 0.4)));
    // telhas
    const rowsN = Math.ceil((len - 0.38) / 0.2) + 1;
    for (let r = 0; r < rowsN; r++) {
      const off = (r % 2) * 0.1125;
      let x = x0 + off - 0.11;
      let ci = 0;
      while (x < x1 + 0.1) {
        const missing = rng() < 0.012;
        if (!missing) {
          const broken = rng() < 0.03;
          const sc = broken ? V(rr(rng, 0.55, 1.0), 1, rr(rng, 0.5, 0.95)) : V(1, 1, 1);
          const rot = new THREE.Quaternion().setFromEuler(_e.set(-0.075 + rr(rng, -0.03, 0.03), rr(rng, -0.04, 0.04), rr(rng, -0.025, 0.025)));
          const zc = r * 0.2 + 0.19 + rr(rng, -0.006, 0.014);
          const m = tf(Math.min(x1, Math.max(x0, x)) + rr(rng, -0.008, 0.008), 0.03 + (r % 2) * 0.004 + rr(rng, 0, 0.006), zc, rot, sc);
          tileB.add(m, tileCol());
        }
        x += 0.222 + rr(rng, 0, 0.006);
        ci++;
      }
    }
    // beiral: pontas de caibros
  }
  const roofBoards = woodDark;
  const ridgeY = HOUSE_DIMS.ridgeY;
  const Fa = new THREE.Matrix4().compose(V(0, ridgeY, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(th, 0, 0, "YXZ")), V(1, 1, 1));
  const Fb = new THREE.Matrix4().compose(V(0, ridgeY, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(th, Math.PI, 0, "YXZ")), V(1, 1, 1));
  roofPlane(Fa, roofX0, roofX1, SL, roofBoards);
  roofPlane(Fb, -roofX1, -roofX0, SL, roofBoards);
  // cumeeira
  for (let x = roofX0; x < roofX1; x += 0.33) {
    const c = new THREE.Color().setScalar(rr(rng, 0.65, 1.0)).multiply(new THREE.Color(1.0, 0.8, 0.7));
    tileB.add(M(V(x + 0.165, ridgeY + 0.0 + rr(rng, 0, 0.008), 0), new THREE.Quaternion().setFromEuler(_e.set(Math.PI / 4 + rr(rng, -0.02, 0.02), rr(rng, -0.03, 0.03), 0)), V(1.55, 9, 0.55)), c);
  }
  // empenas: tábuas de beiral (bargeboards) e fascia
  for (const sx of [roofX0, roofX1]) {
    for (const F of [Fa, Fb]) {
      const Fq = new THREE.Quaternion(), Fp = new THREE.Vector3(), Fs = new THREE.Vector3();
      F.decompose(Fp, Fq, Fs);
      const pos = new THREE.Vector3(sx, -0.1, SL / 2).applyMatrix4(F);
      woodZ.add(M(pos, Fq, V(0.05, 0.22, SL + 0.05)));
    }
  }
  // fascia (testeira) nos beirais
  for (const [F, sgn] of [[Fa, 1], [Fb, -1]] as [THREE.Matrix4, number][]) {
    const Fq = new THREE.Quaternion(), Fp = new THREE.Vector3(), Fs = new THREE.Vector3();
    F.decompose(Fp, Fq, Fs);
    const pos = new THREE.Vector3((roofX0 + roofX1) / 2, -0.1, SL - 0.02).applyMatrix4(F);
    woodX.add(M(pos, Fq, V(roofX1 - roofX0, 0.2, 0.04)));
    void sgn;
  }

  /* ---------------- varanda com telhado de meia-água ---------------- */
  const th2 = 0.2165;
  const pz = hz + 2.55; // linha dos pilares
  const deckY = 0.32;
  const px0 = -hx - 0.6, px1 = 2.2;
  const FP = new THREE.Matrix4().compose(V(0, 3.05, hz - 0.05), new THREE.Quaternion().setFromEuler(new THREE.Euler(th2, 0, 0, "YXZ")), V(1, 1, 1));
  const SL2 = (pz - hz + 0.45) / Math.cos(th2);
  roofPlane(FP, px0 - 0.15, px1 + 0.2, SL2, woodDark, 0.7);
  // piso (tábuas individuais)
  {
    const planks: [number, number][] = [];
    let z = hz;
    while (z < pz + 0.3) {
      const pwid = rr(rng, 0.13, 0.17);
      planks.push([z, pwid]);
      z += pwid + 0.008;
    }
    for (const [pzz, pw] of planks) {
      let x = px0;
      while (x < px1) {
        const len = rr(rng, 1.4, 2.6);
        const x1 = Math.min(px1, x + len);
        woodX.add(
          M(V((x + x1) / 2, deckY - 0.04 + rr(rng, -0.004, 0.006), pzz + pw / 2), new THREE.Quaternion().setFromEuler(_e.set(0, rr(rng, -0.006, 0.006), rr(rng, -0.004, 0.004))), V(x1 - x - 0.01, 0.045, pw)),
          new THREE.Color().setScalar(rr(rng, 0.65, 1.0))
        );
        x = x1;
      }
    }
    // vigas do piso e pedras de apoio
    for (let x = px0 + 0.3; x < px1; x += 1.2) woodZ.add(M(V(x, deckY - 0.18, hz + 1.3), new THREE.Quaternion(), V(0.1, 0.14, 2.7)));
  }
  // pilares com mãos-francesas
  const postsX = [px0 + 0.1, -3.1, 0.6, px1 - 0.1];
  postsX.forEach((x, i) => {
    const ph = 3.05 - Math.tan(th2) * (pz - hz) - deckY - 0.12;
    const tiltX = rr(rng, -0.015, 0.015), tiltZ = rr(rng, -0.012, 0.012);
    woodY.add(M(V(x, deckY + ph / 2, pz), new THREE.Quaternion().setFromEuler(_e.set(tiltZ, 0, tiltX)), V(0.15 + rng() * 0.02, ph + 0.15, 0.15)), new THREE.Color().setScalar(rr(rng, 0.8, 1)));
    // base de pedra
    stoneB[i % 4].add(M(V(x, deckY - 0.1, pz), new THREE.Quaternion(), V(0.34, 0.25, 0.34)), new THREE.Color(0.9, 0.9, 0.88));
    // mão-francesa
    const br = new THREE.Quaternion().setFromEuler(_e.set(0, 0, 0.7));
    woodX.add(M(V(x + 0.28, deckY + ph - 0.25, pz), br, V(0.65, 0.07, 0.07)));
    woodX.add(M(V(x - 0.28, deckY + ph - 0.25, pz), new THREE.Quaternion().setFromEuler(_e.set(0, 0, -0.7)), V(0.65, 0.07, 0.07)));
  });
  // viga mestra (testeira da varanda)
  woodX.add(M(V((px0 + px1) / 2, 3.05 - Math.tan(th2) * (pz - hz) - 0.1, pz), new THREE.Quaternion().setFromEuler(_e.set(0, 0, 0.005)), V(px1 - px0 + 0.4, 0.18, 0.14)));
  // guarda-corpo (trecho direito e esquerdo)
  const railSeg = (xa: number, xb: number) => {
    const ry = deckY + 0.95;
    woodX.add(M(V((xa + xb) / 2, ry, pz), new THREE.Quaternion().setFromEuler(_e.set(0, 0, rr(rng, -0.01, 0.01))), V(xb - xa, 0.07, 0.09)));
    woodX.add(M(V((xa + xb) / 2, deckY + 0.35, pz), new THREE.Quaternion(), V(xb - xa, 0.06, 0.07)));
    for (let x = xa + 0.1; x < xb; x += 0.22 + rng() * 0.05) woodY.add(M(V(x, deckY + 0.5, pz), new THREE.Quaternion().setFromEuler(_e.set(0, 0, rr(rng, -0.02, 0.02))), V(0.045, 0.95, 0.045)));
  };
  railSeg(px0 + 0.1, -3.1);
  railSeg(0.6, px1 - 0.1);
  // lateral esquerda
  for (let z = hz + 0.3; z < pz; z += 0.3) woodY.add(M(V(px0 + 0.1, deckY + 0.5, z), new THREE.Quaternion(), V(0.045, 0.95, 0.045)));
  woodZ.add(M(V(px0 + 0.1, deckY + 0.95, (hz + pz) / 2), new THREE.Quaternion(), V(0.09, 0.07, pz - hz)));
  // degraus de pedra
  stoneB[0].add(M(V(hx - 0.9 - hx + 0.0, 0.1, pz + 0.38), new THREE.Quaternion(), V(1.8, 0.2, 0.55)), new THREE.Color(1.0, 0.98, 0.95));
  stoneB[3].add(M(V(-0.9, 0.0, pz + 0.85), new THREE.Quaternion().setFromEuler(_e.set(0, 0.03, 0)), V(1.7, 0.2, 0.55)), new THREE.Color(0.95, 0.95, 0.92));

  /* ---------------- chaminés de tijolo ---------------- */
  const chimneys: { x: number; z: number; top: number }[] = [
    { x: -1.9, z: 0, top: ridgeY + 1.25 },
    { x: 2.6, z: 0, top: ridgeY + 0.75 },
  ];
  chimneys.forEach((ch, ci) => {
    const w0 = 0.95;
    const h0 = ridgeY - 0.75;
    const rowsH = 0.0775;
    const nR = Math.floor((ch.top - h0) / rowsH);
    for (let r = 0; r < nR; r++) {
      const y = h0 + r * rowsH + rowsH / 2;
      const odd = r % 2;
      const flare = r > nR - 5 ? (r > nR - 3 ? 0.07 : 0.035) : 0;
      const w = w0 + flare * 2 + (r === nR - 5 ? 0.0 : 0);
      const bl = 0.225, nb = Math.max(3, Math.round(w / (bl + 0.01)));
      const step = (w - 0.1) / nb;
      for (let s = 0; s < 4; s++) {
        const a = (s * Math.PI) / 2;
        const dir = V(Math.cos(a), 0, Math.sin(a)); // normal da face
        const tan = V(-Math.sin(a), 0, Math.cos(a));
        for (let k = 0; k < nb; k++) {
          const t = -w / 2 + 0.05 + step * (k + 0.5) + (odd ? step * 0.25 : 0) * (k === nb - 1 ? -1 : 1);
          const pos = V(ch.x, y, ch.z).addScaledVector(dir, w / 2 - 0.05).addScaledVector(tan, t);
          pos.add(V(rr(rng, -0.006, 0.006), rr(rng, -0.003, 0.003), rr(rng, -0.006, 0.006)));
          const q = basisQuat(tan, UPV, dir).multiply(new THREE.Quaternion().setFromEuler(_e.set(rr(rng, -0.02, 0.02), rr(rng, -0.04, 0.04), rr(rng, -0.015, 0.015))));
          const col = new THREE.Color().setRGB(rr(rng, 0.75, 1.2), rr(rng, 0.7, 1.0), rr(rng, 0.65, 1.0));
          if (rng() < 0.04) continue; // tijolo faltando (nunca expõe o vazio: há núcleo)
          brickB.add(M(pos, q, V(step * 0.97, rowsH * 0.9, 0.11 + rr(rng, -0.01, 0.015))), col);
        }
      }
    }
    // núcleo e boca da chaminé
    mortarB.add(M(V(ch.x, (h0 + ch.top) / 2 - 0.04, ch.z), new THREE.Quaternion(), V(w0 - 0.14, ch.top - h0 - 0.12, w0 - 0.14)));
    woodDark.add(M(V(ch.x, ch.top - 0.02, ch.z), new THREE.Quaternion(), V(w0 - 0.35, 0.03, w0 - 0.35)));
    // lajes de cobertura (pedra) 
    stoneB[ci].add(M(V(ch.x, ch.top + 0.03, ch.z), new THREE.Quaternion().setFromEuler(_e.set(0, rr(rng, -0.05, 0.05), 0)), V(w0 + 0.22, 0.07, w0 + 0.22)), new THREE.Color(0.8, 0.8, 0.78));
  });

  /* ---------------- interior (evita ver o vazio) ---------------- */
  const interior = new THREE.Mesh(new THREE.BoxGeometry(2 * hx - 0.9, 3.2, 2 * hz - 0.9), mats.interior);
  interior.position.set(0, 1.6 + 0.3, 0);
  interior.name = "interior-escuro";
  g.add(interior);

  /* ---------------- hera na parede ---------------- */
  const ivy = new GeoBuilder();
  const ivyRng = mulberry32(seed + 5);
  const addIvy = (o: THREE.Vector3, u: THREE.Vector3, n: THREE.Vector3, u0: number, height: number) => {
    const crown = o.clone().addScaledVector(u, u0).addScaledVector(UPV, height * 0.5).addScaledVector(n, 0.5);
    const count = 90;
    for (let i = 0; i < count; i++) {
      const t = Math.pow(ivyRng(), 0.8);
      const y = 0.15 + t * height;
      const du = u0 + (ivyRng() - 0.5) * (0.5 + (1 - t) * 0.5) + Math.sin(y * 3) * 0.12;
      const c = o.clone().addScaledVector(u, du).addScaledVector(UPV, y).addScaledVector(n, 0.06 + ivyRng() * 0.1);
      ivy.addLeafCluster(c, 0.34 + ivyRng() * 0.2, 2, ivyRng, crown, 1.5, [0.8, 1.0, 0.65], 0.9);
    }
  };
  addIvy(V(hx, 0, hz), V(0, 0, -1), V(1, 0, 0), 0.45, 4.0); // junto à quina direita (empena)
  addIvy(V(-hx, 0, hz), V(1, 0, 0), V(0, 0, 1), 4.65, 2.2);
  const ivyMesh = new THREE.Mesh(ivy.build(), mats.leaf);
  ivyMesh.castShadow = true;
  ivyMesh.name = "hera";
  g.add(ivyMesh);

  /* ---------------- montagem ---------------- */
  const addBatches: [Batch, string][] = [
    ...stoneB.map((b, i) => [b, "pedras-" + i] as [Batch, string]),
    ...stoneBaseB.map((b, i) => [b, "pedras-base-" + i] as [Batch, string]),
    [brickB, "tijolos"], [mortarB, "argamassa"], [woodX, "madeira-x"], [woodY, "madeira-y"], [woodZ, "madeira-z"], [woodDark, "madeira-escura"], [ironB, "ferragens"], [tileB, "telhas"],
  ];
  const meshes: THREE.InstancedMesh[] = [];
  for (const [b, nm] of addBatches) {
    if (!b.items.length) continue;
    const im = b.build(nm);
    meshes.push(im);
    g.add(im);
  }
  return {
    group: g,
    meshes,
    info: {
      blocks: blockRecs,
      rows,
      openings: [...opensFront, ...opensBack, ...opensRight, ...opensLeft],
      tilesCount: tileB.items.length,
      stoneCount: stoneB.reduce((a, b) => a + b.items.length, 0) + stoneBaseB.reduce((a, b) => a + b.items.length, 0),
      brickCount: brickB.items.length,
      glass: glassMeshes,
      porch: { x0: px0, x1: px1, z0: hz, z1: pz },
    },
  };
}
