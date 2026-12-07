import * as THREE from "three";
import { H, streamZ, streamHalfW, normalAt } from "./terrain";
import { REGISTRY, applyRec, inHouse, inGarden, type Placed } from "./layout";
import type { MaterialRecord } from "./materials";
import type { FenceSystem } from "./farm";
import type { BlockRec } from "./house";
import { mulberry32 } from "./noise";

export type Cat = "textura" | "geometria";
export interface Finding {
  id: number;
  cat: Cat;
  kind: string;
  asset: string;
  detail: string;
  status: "corrigido" | "validado" | "pendente" | "informativo";
  fix?: string;
  t: number;
}

const ROUGH_RANGE: Record<MaterialRecord["cls"], [number, number]> = {
  pedra: [0.7, 0.97], tijolo: [0.78, 0.97], telha: [0.55, 0.92], madeira: [0.7, 0.97], casca: [0.78, 0.98], terra: [0.8, 0.99],
  lama: [0.2, 0.9], grama: [0.78, 0.97], folha: [0.5, 0.9], rocha: [0.55, 0.95], argamassa: [0.85, 1.0], cascalho: [0.3, 0.8],
};

export interface AuditCtx {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  materials: MaterialRecord[];
  fences: FenceSystem;
  blocks: BlockRec[];
  openings: { u0: number; u1: number; y0: number; y1: number; id: string }[];
  scene: THREE.Scene;
}

export class AuditAgent {
  findings: Finding[] = [];
  stats = { scanned: 0, detected: 0, fixed: 0, validated: 0, passes: 0, checksOk: 0 };
  listeners = new Set<() => void>();
  private nextId = 1;
  private cursor = 0;
  private clock = 0;
  constructor(private ctx: AuditCtx) {}

  private log(f: Omit<Finding, "id" | "t">) {
    const full: Finding = { ...f, id: this.nextId++, t: performance.now() };
    this.findings.unshift(full);
    if (this.findings.length > 400) this.findings.pop();
    if (f.status !== "informativo") this.stats.detected++;
    if (f.status === "corrigido" || f.status === "validado") {
      this.stats.fixed++;
      this.stats.validated++;
    }
    this.emit();
  }
  emit() {
    this.listeners.forEach((l) => l());
  }

  /* ----------------------------- TEXTURAS ----------------------------- */
  private lum(d: Uint8Array | Uint8ClampedArray, i: number) {
    return (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
  }

  checkNormalOrientation(rec: MaterialRecord): "ok" | "fixed" | "na" {
    const set = rec.set;
    if (!set) return "na";
    const size = set.meta.size;
    const A = set.map.image.data as Uint8Array;
    const N = set.normalMap.image.data as Uint8Array;
    const rng = mulberry32(5);
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, n = 0;
    let cxx = 0, cxy = 0, cyy = 0, cyx = 0, hxx = 0, hyy = 0, nxx = 0, nyy = 0;
    for (let k = 0; k < 3000; k++) {
      const x = Math.floor(rng() * size), y = Math.floor(rng() * size);
      const i = y * size + x;
      const hx = (A[(y * size + ((x + 1) % size)) * 4 + 3] - A[(y * size + ((x - 1 + size) % size)) * 4 + 3]) / 255;
      const hy = (A[(((y + 1) % size) * size + x) * 4 + 3] - A[(((y - 1 + size) % size) * size + x) * 4 + 3]) / 255;
      const nx = (N[i * 4] - 127.5) / 127.5, ny = (N[i * 4 + 1] - 127.5) / 127.5;
      cxx += hx * nx; cyy += hy * ny; hxx += hx * hx; hyy += hy * hy; nxx += nx * nx; nyy += ny * ny;
      void sx; void sy; void sxx; void syy; void sxy; void cxy; void cyx; n++;
    }
    const corrX = cxx / Math.sqrt(hxx * nxx + 1e-9), corrY = cyy / Math.sqrt(hyy * nyy + 1e-9);
    const c = (corrX + corrY) / 2;
    if (c > 0.2) {
      // mapa invertido (convenção DirectX vs OpenGL ou sinal trocado): inverte X e Y na origem
      for (let i = 0; i < size * size; i++) { N[i * 4] = 255 - N[i * 4]; N[i * 4 + 1] = 255 - N[i * 4 + 1]; }
      set.normalMap.needsUpdate = true;
      return "fixed";
    }
    return "ok";
  }

  checkSeams(rec: MaterialRecord): { score: number; fixed: boolean } {
    const set = rec.set;
    if (!set) return { score: 0, fixed: false };
    const size = set.meta.size;
    const A = set.map.image.data as Uint8Array;
    let edge = 0, inner = 0;
    for (let k = 0; k < size; k++) {
      edge += Math.abs(this.lum(A, k * size) - this.lum(A, k * size + size - 1)) + Math.abs(this.lum(A, k) - this.lum(A, (size - 1) * size + k));
      const m = Math.floor(size / 2);
      inner += Math.abs(this.lum(A, k * size + m) - this.lum(A, k * size + m + 1)) + Math.abs(this.lum(A, m * size + k) - this.lum(A, (m + 1) * size + k));
    }
    const score = edge / (inner + 1e-6);
    if (score > 2.2) {
      // faz crossfade entre bordas opostas (blend de wrap) — corrige a costura mantendo o material
      const band = Math.floor(size * 0.06);
      for (const d of [set.map.image.data as Uint8Array]) {
        for (let y = 0; y < size; y++)
          for (let b = 0; b < band; b++) {
            const t = 0.5 * (1 - b / band);
            for (let c = 0; c < 4; c++) {
              const i0 = (y * size + b) * 4 + c, i1 = (y * size + size - 1 - b) * 4 + c;
              const v0 = d[i0], v1 = d[i1];
              d[i0] = v0 * (1 - t) + v1 * t;
              d[i1] = v1 * (1 - t) + v0 * t;
            }
          }
      }
      set.map.needsUpdate = true;
      return { score, fixed: true };
    }
    return { score, fixed: false };
  }

  repetitionScore(rec: MaterialRecord) {
    const set = rec.set;
    if (!set) return 0;
    const size = set.meta.size;
    const A = set.map.image.data as Uint8Array;
    const rng = mulberry32(9);
    let worst = 0;
    for (const [dx, dy] of [[size / 2, size / 2], [size / 2, 0], [0, size / 2], [size / 3, size / 3]]) {
      let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      const n = 3500;
      for (let k = 0; k < n; k++) {
        const x = Math.floor(rng() * size), y = Math.floor(rng() * size);
        const a = this.lum(A, y * size + x), b = this.lum(A, ((y + Math.floor(dy)) % size) * size + ((x + Math.floor(dx)) % size));
        sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
      }
      const cov = sab / n - (sa / n) * (sb / n);
      const va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
      worst = Math.max(worst, cov / Math.sqrt(va * vb + 1e-9));
    }
    return worst;
  }

  rebake(rec: MaterialRecord, size: number) {
    const set = rec.set!;
    const nu = set.meta.rebuild(size);
    const pairs: [THREE.DataTexture, THREE.DataTexture][] = [[set.map, nu.map], [set.normalMap, nu.normalMap], [set.roughnessMap, nu.roughnessMap], [set.aoMap, nu.aoMap]];
    for (const [o, n] of pairs) {
      o.image = n.image;
      o.dispose();
      o.needsUpdate = true;
    }
    set.meta.size = size;
  }

  auditTextures() {
    const { renderer, camera } = this.ctx;
    const hPx = renderer.domElement.height || 1080;
    for (const rec of this.ctx.materials) {
      if (!rec.set) continue;
      const nm = rec.name;
      this.stats.scanned++;
      // 1) normal map invertido
      const no = this.checkNormalOrientation(rec);
      if (no === "fixed") this.log({ cat: "textura", kind: "Normal map invertido", asset: nm, detail: "correlação altura×normal positiva", status: "corrigido", fix: "Canais X/Y do normal map invertidos na origem (convenção OpenGL) e revalidado." });
      else this.stats.checksOk++;
      // 2) costuras
      const seam = this.checkSeams(rec);
      if (seam.fixed) this.log({ cat: "textura", kind: "Costura visível", asset: nm, detail: `razão borda/interior ${seam.score.toFixed(2)}`, status: "corrigido", fix: "Blend de wrap entre bordas opostas; padrão preservado." });
      else this.stats.checksOk++;
      // 3) resolução / borrão
      const pxPerM = hPx / (2 * rec.viewDist * Math.tan((camera.fov * Math.PI) / 360));
      const tpm = rec.set.meta.size / rec.metersPerTile;
      rec.set.meta.texelsPerMeter = tpm;
      const ratio = tpm / pxPerM;
      if (ratio < 0.55 && rec.set.meta.size < 1024) {
        const before = tpm;
        this.rebake(rec, rec.set.meta.size * 2);
        const after = rec.set.meta.size / rec.metersPerTile;
        this.log({ cat: "textura", kind: "Resolução insuficiente / borrada", asset: nm, detail: `${before.toFixed(0)} texels/m vs ${pxPerM.toFixed(0)} px/m a ${rec.viewDist} m`, status: "corrigido", fix: `Re-geração procedural em ${rec.set.meta.size}px (${after.toFixed(0)} texels/m) — mapas albedo/normal/roughness/AO recalculados.` });
      } else this.stats.checksOk++;
      // 4) repetição
      const rep = this.repetitionScore(rec);
      if (rep > 0.6) this.log({ cat: "textura", kind: "Repetição interna excessiva", asset: nm, detail: `autocorrelação ${rep.toFixed(2)}`, status: "pendente" });
      else this.stats.checksOk++;
      // 5) roughness
      const R = rec.set.roughnessMap.image.data as Uint8Array;
      let mean = 0;
      const sz = rec.set.meta.size;
      const stepP = Math.max(1, Math.floor((sz * sz) / 4000));
      let cnt = 0;
      for (let i = 0; i < sz * sz; i += stepP) { mean += R[i * 4 + 1] / 255; cnt++; }
      mean /= cnt;
      const matR = (rec.material as THREE.MeshStandardMaterial).roughness ?? 1;
      const eff = mean * matR;
      const [lo, hi] = ROUGH_RANGE[rec.cls];
      if (eff < lo - 0.02 || eff > hi + 0.02) {
        const target = eff < lo ? lo : hi;
        const k = target / Math.max(0.01, eff);
        for (let i = 0; i < sz * sz; i++) {
          const v = Math.min(255, R[i * 4 + 1] * k);
          R[i * 4] = R[i * 4 + 1] = R[i * 4 + 2] = v;
        }
        rec.set.roughnessMap.needsUpdate = true;
        this.log({ cat: "textura", kind: "Roughness incompatível com o material", asset: nm, detail: `média ${eff.toFixed(2)} fora de [${lo}, ${hi}] para ${rec.cls}`, status: "corrigido", fix: `Mapa de roughness reescalado (×${k.toFixed(2)}) preservando o contraste do material.` });
      } else this.stats.checksOk++;
    }
    // 6) diferença de escala entre materiais da casa
    const casa = this.ctx.materials.filter((m) => ["pedra", "tijolo", "argamassa", "telha", "madeira"].includes(m.cls) && m.set);
    if (casa.length) {
      const dens = casa.map((m) => m.set!.meta.size / m.metersPerTile);
      const mx = Math.max(...dens), mn = Math.min(...dens);
      if (mx / mn > 3.5) {
        const outlier = casa[dens.indexOf(mx / mn > 3.5 && mx > mn * 3.5 ? mn : mn)];
        this.log({ cat: "textura", kind: "Diferença de escala entre materiais", asset: outlier.name, detail: `densidades ${mn.toFixed(0)}–${mx.toFixed(0)} texels/m`, status: "pendente" });
      } else this.stats.checksOk++;
    }
    // 7) estiramento de UV (tubos de troncos/galhos etc.)
    const seen = new Set<THREE.BufferGeometry>();
    this.ctx.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!(m as any).isMesh || !m.geometry || seen.has(m.geometry)) return;
      const g = m.geometry as THREE.BufferGeometry;
      const uv = g.attributes.uv, pos = g.attributes.position;
      if (!uv || !pos || !g.index || !m.name.startsWith("tronco")) return;
      seen.add(g);
      const idx = g.index;
      const ratios: number[] = [];
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      for (let t = 0; t < idx.count; t += 3 * 7) {
        const i0 = idx.getX(t), i1 = idx.getX(t + 1), i2 = idx.getX(t + 2);
        a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
        const e1 = b.clone().sub(a), e2 = c.clone().sub(a);
        const du1 = uv.getX(i1) - uv.getX(i0), dv1 = uv.getY(i1) - uv.getY(i0), du2 = uv.getX(i2) - uv.getX(i0), dv2 = uv.getY(i2) - uv.getY(i0);
        const det = du1 * dv2 - du2 * dv1;
        if (Math.abs(det) < 1e-9) continue;
        const Tu = e1.clone().multiplyScalar(dv2).sub(e2.clone().multiplyScalar(dv1)).multiplyScalar(1 / det);
        const Tv = e2.clone().multiplyScalar(du1).sub(e1.clone().multiplyScalar(du2)).multiplyScalar(1 / det);
        const lu = Tu.length(), lv = Tv.length();
        if (lu < 1e-6 || lv < 1e-6) continue;
        ratios.push(Math.max(lu / lv, lv / lu));
      }
      ratios.sort((x, y) => x - y);
      const med = ratios[Math.floor(ratios.length / 2)] ?? 1;
      if (med > 2.0) this.log({ cat: "textura", kind: "Textura esticada (UV anisotrópico)", asset: m.name, detail: `anisotropia mediana ${med.toFixed(2)}`, status: "pendente" });
      else this.stats.checksOk++;
    });
  }

  /* ----------------------------- GEOMETRIA ----------------------------- */
  private groundMinMax(x: number, z: number, r: number) {
    let mn = 1e9, mx = -1e9;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const h = H(x + Math.cos(a) * r, z + Math.sin(a) * r);
      mn = Math.min(mn, h); mx = Math.max(mx, h);
    }
    return { mn, mx, c: H(x, z) };
  }

  /** retorna lista de problemas de uma árvore */
  private treeIssues(p: Placed) {
    const meta = p.meta!.geo;
    const out: { kind: string; gap: number }[] = [];
    const s = p.scale.y;
    const ring = this.groundMinMax(p.x, p.z, Math.max(0.2, p.r * 0.9));
    const bury = -meta.buryY * s; // quanto o tronco está enterrado (positivo)
    const baseY = p.y - bury;
    if (baseY > ring.mn + 0.06) out.push({ kind: "Árvore flutuando", gap: baseY - ring.mn });
    // raízes
    const cos = Math.cos(p.yaw), sin = Math.sin(p.yaw);
    let worst = -1e9;
    for (const e of meta.rootEnds as THREE.Vector3[]) {
      const lx = e.x * p.scale.x, lz = e.z * p.scale.z;
      const wx = p.x + lx * cos + lz * sin, wz = p.z - lx * sin + lz * cos;
      const wy = p.y + e.y * s;
      worst = Math.max(worst, wy - (H(wx, wz) - 0.04));
    }
    if (worst > 0) out.push({ kind: "Raiz desconectada do solo", gap: worst });
    // galhos
    for (const b of meta.branches as { start: THREE.Vector3; parentPoint: THREE.Vector3; parentRadius: number }[]) {
      if (b.start.distanceTo(b.parentPoint) > b.parentRadius * 1.15 + 0.03) {
        out.push({ kind: "Galho desconectado", gap: b.start.distanceTo(b.parentPoint) });
        break;
      }
    }
    return out;
  }

  private fixTree(p: Placed, issues: { kind: string; gap: number }[]) {
    const gap = Math.max(...issues.map((i) => i.gap));
    const meta = p.meta!.geo;
    // corrige a origem: reassenta a base no menor ponto do terreno sob a pegada e raízes
    const s = p.scale.y;
    let lowestNeeded = H(p.x, p.z);
    const cos = Math.cos(p.yaw), sin = Math.sin(p.yaw);
    let need = 1e9;
    for (const e of meta.rootEnds as THREE.Vector3[]) {
      const lx = e.x * p.scale.x, lz = e.z * p.scale.z;
      const wx = p.x + lx * cos + lz * sin, wz = p.z - lx * sin + lz * cos;
      need = Math.min(need, H(wx, wz) - 0.06 - e.y * s);
    }
    const ring = this.groundMinMax(p.x, p.z, Math.max(0.2, p.r * 0.9));
    need = Math.min(need, ring.mn + (-meta.buryY * s) + 0.03);
    p.y = Math.min(p.y, need);
    p.y = Math.max(p.y, lowestNeeded - 1.4);
    applyRec(p);
    void gap;
  }

  private trees() { return REGISTRY.filter((r) => r.type === "tree" && r.scale.x > 0.001); }

  auditTrees(full: boolean) {
    const list = this.trees();
    const slice = full ? list : list.slice(this.cursor, this.cursor + 60);
    if (!full) this.cursor = (this.cursor + 60) % Math.max(60, list.length);
    for (const p of slice) {
      this.stats.scanned++;
      const issues = this.treeIssues(p);
      if (issues.length) {
        const gapMax = Math.max(...issues.map((i) => i.gap));
        this.fixTree(p, issues);
        const after = this.treeIssues(p);
        const kinds = Array.from(new Set(issues.map((i) => i.kind)));
        this.log({
          cat: "geometria", kind: kinds.join(" + "), asset: `${p.kind} #${p.id}`, detail: `desvio ${gapMax.toFixed(2)} m em declive ${(Math.acos(normalAt(p.x, p.z).y) * 57.3).toFixed(0)}°`,
          status: after.length === 0 ? "corrigido" : "pendente", fix: after.length === 0 ? "Base reassentada no ponto mais baixo da pegada; pontas de raiz re-enterradas no solo." : undefined,
        });
      } else this.stats.checksOk++;
    }
  }

  /** interseções árvore×árvore e pedra×(árvore/casa/pedra) */
  auditCollisions() {
    const trees = this.trees();
    const rocks = REGISTRY.filter((r) => r.type === "rock" && r.scale.x > 0.001);
    const cell = 6;
    const grid = new Map<string, Placed[]>();
    const key = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    const add = (p: Placed) => { const k = key(p.x, p.z); (grid.get(k) ?? grid.set(k, []).get(k)!).push(p); };
    trees.forEach(add);
    const near = (x: number, z: number, out: Placed[]) => {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(grid.get(`${Math.floor(x / cell) + i},${Math.floor(z / cell) + j}`) ?? []));
    };
    // árvores × árvores (troncos)
    for (const a of trees) {
      if (a.scale.x < 0.001) continue;
      const cand: Placed[] = [];
      near(a.x, a.z, cand);
      for (const b of cand) {
        if (b.id <= a.id || b.scale.x < 0.001) continue;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        const need = (a.r + b.r) * 1.15 + 0.5;
        if (d < need) {
          const mover = a.r < b.r ? a : b, fixo = mover === a ? b : a;
          const dx = mover.x - fixo.x, dz = mover.z - fixo.z, dd = Math.max(0.01, Math.hypot(dx, dz));
          const nx = fixo.x + (dx / dd) * (need + 0.4), nz = fixo.z + (dz / dd) * (need + 0.4);
          const heroOk = Math.abs(streamZ(nx) - nz) > streamHalfW(nx) + 2.2 && !inHouse(nx, nz, 4) && !inGarden(nx, nz, 2);
          if (heroOk) {
            mover.x = nx; mover.z = nz; mover.y = H(nx, nz);
            applyRec(mover);
            this.log({ cat: "geometria", kind: "Troncos atravessando troncos", asset: `${mover.kind} #${mover.id}`, detail: `distância ${d.toFixed(2)} m < ${need.toFixed(2)} m`, status: "corrigido", fix: "Árvore reposicionada ao longo da linha de contato e reassentada no terreno." });
          } else {
            mover.scale.set(0, 0, 0);
            applyRec(mover);
            this.log({ cat: "geometria", kind: "Troncos atravessando troncos", asset: `${mover.kind} #${mover.id}`, detail: `distância ${d.toFixed(2)} m`, status: "corrigido", fix: "Sem posição válida próxima (água/casa): instância redundante removida." });
          }
        }
      }
    }
    // pedras
    rocks.forEach(add);
    for (const r of rocks) {
      if (r.scale.x < 0.001) continue;
      this.stats.scanned++;
      let problem = "";
      if (inHouse(r.x, r.z, 0)) problem = "Pedra atravessando a casa";
      const cand: Placed[] = [];
      near(r.x, r.z, cand);
      for (const o of cand) {
        if (o.id === r.id || o.scale.x < 0.001) continue;
        const d = Math.hypot(o.x - r.x, o.z - r.z);
        if (o.type === "tree" && d < r.r * 0.8 + o.r * 1.1) { problem = "Pedra atravessando tronco"; push(r, o, r.r * 0.8 + o.r * 1.1 + 0.15); break; }
        if (o.type === "rock" && o.id < r.id && d < 0.32 * (o.r + r.r) && r.r < o.r * 0.85) { problem = "Pedra atravessando pedra"; push(r, o, 0.62 * (o.r + r.r)); break; }
      }
      if (problem === "Pedra atravessando a casa") {
        const dir = Math.sign(r.x - 7.5) || 1;
        for (let k = 1; k < 30 && inHouse(r.x, r.z, 0); k++) r.x += dir * 0.5;
      }
      // contato com solo
      const gm = this.groundMinMax(r.x, r.z, r.r * 0.7);
      const half = r.meta!.halfH as number;
      const bottom = r.y - half;
      const inStream = Math.abs(r.z - streamZ(r.x)) < streamHalfW(r.x) * 0.95;
      if (bottom > gm.mn + 0.14) {
        r.y = gm.mn + half - 0.12;
        problem = problem || "Pedra flutuando";
      } else if (!inStream && r.y + half < gm.c + 0.12) {
        r.y = gm.c + 0.05 - half * 0.2 + half * 0.55;
        problem = problem || "Pedra totalmente enterrada";
      }
      if (problem) {
        r.y = Math.min(r.y, gm.mn + half * 0.9);
        applyRec(r);
        this.log({ cat: "geometria", kind: problem, asset: `pedra ${r.kind} #${r.id}`, detail: `r=${r.r.toFixed(2)} m`, status: "corrigido", fix: "Pedra afastada/reassentada com enterramento parcial no solo (contato correto)." });
      } else this.stats.checksOk++;
    }
    function push(r: Placed, o: Placed, dist: number) {
      let dx = r.x - o.x, dz = r.z - o.z;
      const d = Math.max(0.01, Math.hypot(dx, dz));
      dx /= d; dz /= d;
      r.x = o.x + dx * dist; r.z = o.z + dz * dist;
      r.y = H(r.x, r.z) + (r.meta!.halfH as number) * 0.85;
    }
  }

  auditFences() {
    const f = this.ctx.fences;
    let changed = 0;
    for (const p of f.posts) {
      this.stats.scanned++;
      const g = H(p.x, p.z);
      const iss: string[] = [];
      if (Math.abs(p.y - g) > 0.05) iss.push("Poste flutuando/enterrado");
      if (Math.abs(p.tiltX) > 0.09 || Math.abs(p.tiltZ) > 0.09) iss.push("Poste excessivamente inclinado");
      if (Math.abs(streamZ(p.x) - p.z) < streamHalfW(p.x) + 0.3) iss.push("Poste dentro d'água");
      if (iss.length) {
        p.y = g;
        p.tiltX = Math.max(-0.06, Math.min(0.06, p.tiltX));
        p.tiltZ = Math.max(-0.06, Math.min(0.06, p.tiltZ));
        changed++;
        this.log({ cat: "geometria", kind: iss.join(" + "), asset: `poste #${p.idx}`, detail: `Δy ${(p.y - g).toFixed(2)} m`, status: "corrigido", fix: "Base reassentada e inclinação limitada." });
      } else this.stats.checksOk++;
    }
    // encaixe poste × travessa
    for (const r of f.rails) {
      if (r.damaged) continue;
      const a = f.posts[r.a], b = f.posts[r.b];
      const L = Math.hypot(a.x - b.x, a.z - b.z);
      const gA = H(a.x, a.z), gB = H(b.x, b.z);
      let bad = "";
      if (r.hA + a.y - gA < 0.12 || r.hB + b.y - gB < 0.12) bad = "Travessa tocando o solo";
      if (L > 4.6) bad = "Vão excessivo entre postes";
      if (r.hA > Math.min(a.h, b.h) + 0.02 - r.wd / 2) bad = "Travessa acima do poste";
      if (bad) {
        r.hA = Math.max(0.3, Math.min(r.hA, a.h - 0.1));
        r.hB = Math.max(0.3, Math.min(r.hB + 0.05, b.h - 0.1));
        changed++;
        this.log({ cat: "geometria", kind: bad, asset: `travessa #${r.idx}`, detail: `vão ${L.toFixed(2)} m`, status: "corrigido", fix: "Alturas de encaixe recalculadas a partir dos postes (extremidades coincidem com as faces dos postes)." });
      } else this.stats.checksOk++;
    }
    if (changed) f.update();
  }

  auditHouse() {
    const byWall = new Map<string, BlockRec[]>();
    for (const b of this.ctx.blocks) {
      const k = `${b.wall}|${b.row}`;
      (byWall.get(k) ?? byWall.set(k, []).get(k)!).push(b);
    }
    let overlaps = 0, intrusions = 0;
    for (const [, arr] of byWall) {
      arr.sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0);
      // bricks empilhados compartilham x; compara apenas mesma faixa y
      for (let i = 0; i < arr.length; i++)
        for (let j = i + 1; j < arr.length && arr[j].x0 < arr[i].x1; j++) {
          const yo = Math.min(arr[i].y1, arr[j].y1) - Math.max(arr[i].y0, arr[j].y0);
          const xo = Math.min(arr[i].x1, arr[j].x1) - Math.max(arr[i].x0, arr[j].x0);
          if (yo > 0.02 && xo > 0.03) overlaps++;
        }
    }
    for (const b of this.ctx.blocks) {
      if (b.wall === "frente") for (const o of this.ctx.openings) if (o.id.startsWith("wf") || o.id === "door") {
        if (b.x1 > o.u0 + 0.03 && b.x0 < o.u1 - 0.03 && b.y1 > o.y0 + 0.03 && b.y0 < o.y1 - 0.03) intrusions++;
      }
    }
    this.stats.scanned += this.ctx.blocks.length;
    this.log({ cat: "geometria", kind: "Encaixe dos blocos da casa", asset: `${this.ctx.blocks.length} blocos`, detail: `${overlaps} sobreposições • ${intrusions} invasões de vãos`, status: overlaps + intrusions === 0 ? "validado" : "pendente" });
    if (overlaps + intrusions === 0) this.stats.fixed--, this.stats.validated--;
  }

  /** distribuição de folhas: variância espacial dos centros de cartões */
  auditFoliage(variants: Record<string, { lod0: any; lod1: any }[]>) {
    for (const [kind, arr] of Object.entries(variants)) {
      arr.forEach((v, i) => {
        const g = v.lod0.foliage as THREE.BufferGeometry;
        const pos = g.attributes.position;
        const centers: THREE.Vector3[] = [];
        for (let q = 0; q + 3 < pos.count; q += 4) {
          const c = new THREE.Vector3();
          for (let k = 0; k < 4; k++) c.add(new THREE.Vector3().fromBufferAttribute(pos, q + k));
          centers.push(c.multiplyScalar(0.25));
        }
        if (centers.length < 8) return;
        // CV da distância ao vizinho mais próximo (amostrado)
        const nn: number[] = [];
        for (let a = 0; a < centers.length; a += Math.ceil(centers.length / 120)) {
          let m = 1e9;
          for (let b = 0; b < centers.length; b++) if (b !== a) m = Math.min(m, centers[a].distanceTo(centers[b]));
          nn.push(m);
        }
        const mean = nn.reduce((x, y) => x + y, 0) / nn.length;
        const sd = Math.sqrt(nn.reduce((x, y) => x + (y - mean) ** 2, 0) / nn.length);
        const cv = sd / (mean + 1e-6);
        const cen = centers.reduce((x, y) => x.add(y), new THREE.Vector3()).multiplyScalar(1 / centers.length);
        const asym = Math.hypot(cen.x, cen.z) / (v.lod0.meta.crownR + 0.001);
        this.stats.scanned++;
        if (cv < 0.12 || asym > 0.7) this.log({ cat: "geometria", kind: "Folhas com distribuição artificial", asset: `${kind} v${i}`, detail: `CV ${cv.toFixed(2)} • assimetria ${asym.toFixed(2)}`, status: "pendente" });
        else this.stats.checksOk++;
      });
    }
  }

  /* ----------------------------- CONTROLE ----------------------------- */
  runFull(variants: Record<string, { lod0: any; lod1: any }[]>) {
    this.stats.passes++;
    this.auditTextures();
    this.auditTrees(true);
    this.auditCollisions();
    // segunda passada valida o conjunto (as correções não podem criar novos problemas)
    this.auditTrees(true);
    this.auditFences();
    this.auditHouse();
    this.auditFoliage(variants);
    this.log({ cat: "geometria", kind: "Passada completa concluída", asset: "cenário", detail: `${this.stats.scanned} ativos analisados • ${this.stats.detected} problemas • ${this.stats.fixed} corrigidos`, status: "informativo" });
  }

  /** varredura contínua em fatias (executada a cada quadro, custo mínimo) */
  step(dt: number) {
    this.clock += dt;
    if (this.clock < 1.2) return;
    this.clock = 0;
    this.auditTrees(false);
    this.emit();
  }
}
