import * as THREE from "three";
import { fbm, ridged, smoothstep, lerp, clamp } from "./noise";

/* ----------------------------------------------------------------------
   Dados do mundo: riacho, casa, horta, clareira. Tudo em metros.
   ---------------------------------------------------------------------- */
export const streamZ = (x: number) => -27 + 4.2 * Math.sin(x * 0.07 + 0.6) + 1.8 * Math.sin(x * 0.19 + 1.0);
export const streamHalfW = (x: number) => 2.7 + 0.9 * Math.sin(x * 0.11 + 2.0);
export const waterY = (x: number) =>
  -0.05 - 0.0022 * x - 0.5 * smoothstep(-23.6, -22.7, x) - 0.62 * smoothstep(13.1, 14.1, x) - 0.35 * smoothstep(39.3, 40.3, x);

/** GLSL equivalente (para molhar pedras/lama perto do riacho) */
export const STREAM_GLSL = `
float streamZ(float x){ return -27.0 + 4.2*sin(x*0.07+0.6) + 1.8*sin(x*0.19+1.0); }
float streamHalfW(float x){ return 2.7 + 0.9*sin(x*0.11+2.0); }
float ss_(float a,float b,float x){ float t=clamp((x-a)/(b-a),0.,1.); return t*t*(3.-2.*t); }
float waterY(float x){ return -0.05 - 0.0022*x - 0.5*ss_(-23.6,-22.7,x) - 0.62*ss_(13.1,14.1,x) - 0.35*ss_(39.3,40.3,x); }
`;

export const HOUSE = { x: 7.5, z: -8.5, rotY: -0.07 };
export const GARDEN = { x0: 15.5, x1: 29, z0: -5, z1: 10 };
export const CLEARING = { cx: 6, cz: 8, rx: 46, rz: 40 };

export function houseLocal(wx: number, wz: number) {
  const dx = wx - HOUSE.x, dz = wz - HOUSE.z;
  const c = Math.cos(HOUSE.rotY), s = Math.sin(HOUSE.rotY);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}
export function houseToWorld(lx: number, lz: number) {
  const c = Math.cos(HOUSE.rotY), s = Math.sin(HOUSE.rotY);
  return { x: HOUSE.x + lx * c + lz * s, z: HOUSE.z - lx * s + lz * c };
}

/* trilhas de terra batida */
export const PATHS: [number, number][][] = [
  [[-16, 36], [-9, 24], [-4, 13], [1.5, 3.5], [5.6, -3.4]],
  [[1.5, 3.5], [-6, -6], [-9.5, -18], [-9, -23]],
  [[3.5, 6.5], [10, 12], [16, 14], [22, 13]],
];
function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const abx = bx - ax, abz = bz - az;
  const t = clamp(((px - ax) * abx + (pz - az) * abz) / (abx * abx + abz * abz));
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}
export function pathDist(x: number, z: number) {
  let d = 99;
  for (const p of PATHS) for (let i = 0; i < p.length - 1; i++) d = Math.min(d, segDist(x, z, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]));
  return d;
}

/** quanto é "mata fechada" (0 = pasto aberto, 1 = floresta) */
export function forestness(x: number, z: number) {
  const dx = (x - CLEARING.cx) / CLEARING.rx, dz = (z - CLEARING.cz) / CLEARING.rz;
  const r = Math.hypot(dx, dz) + (fbm(x * 0.045, z * 0.045, 3, 77) - 0.5) * 0.45;
  return smoothstep(0.78, 1.12, r);
}

/* ---------------------------------------------------------------------- */
function meadow(x: number, z: number) {
  return 0.55 + (fbm(x * 0.028, z * 0.028, 4, 11) - 0.5) * 1.5 + (fbm(x * 0.11, z * 0.11, 3, 12) - 0.5) * 0.32 + (fbm(x * 0.5, z * 0.5, 2, 13) - 0.5) * 0.06;
}
function rising(x: number, z: number) {
  const rd = Math.hypot(x, z < 0 ? z : z * 0.5);
  let h = Math.pow(smoothstep(46, 210, rd), 1.6) * 52;
  // encosta atrás do riacho sobe mais cedo (mata de fundo)
  h += smoothstep(-38, -120, z) * 18;
  const mask = smoothstep(130, 430, Math.hypot(x, z < 0 ? z : z * 0.6));
  const r = ridged(x * 0.0042 + 3.1, z * 0.0042 - 1.7, 5, 21);
  const r2 = fbm(x * 0.009, z * 0.009, 3, 22);
  h += mask * (40 + 215 * r * (0.55 + r2 * 0.7));
  return h;
}
const flat = (cx: number, cz: number, hx: number, hz: number) => ({ cx, cz, hx, hz, level: meadow(cx, cz) });
const HOUSE_FLAT = { ...flat(HOUSE.x + 0.5, HOUSE.z + 1.5, 7.5, 8.2), level: meadow(HOUSE.x, HOUSE.z + 2) + 0.18 };
const GARDEN_FLAT = flat((GARDEN.x0 + GARDEN.x1) / 2, (GARDEN.z0 + GARDEN.z1) / 2, 8, 9);
function flattenAmt(f: typeof HOUSE_FLAT, x: number, z: number) {
  const d = Math.pow(Math.pow(Math.abs(x - f.cx) / f.hx, 4) + Math.pow(Math.abs(z - f.cz) / f.hz, 4), 0.25);
  return 1 - smoothstep(1.0, 1.9, d);
}
export const HOUSE_GROUND = HOUSE_FLAT.level;
export const GARDEN_GROUND = GARDEN_FLAT.level;

/** altura final do terreno (inclui leito do riacho) */
export function H(x: number, z: number) {
  let h = meadow(x, z) + rising(x, z);
  h = lerp(h, HOUSE_FLAT.level, flattenAmt(HOUSE_FLAT, x, z));
  h = lerp(h, GARDEN_FLAT.level, flattenAmt(GARDEN_FLAT, x, z));
  // riacho
  const carveFade = 1 - smoothstep(54, 68, Math.abs(x));
  if (carveFade > 0) {
    const ds = Math.abs(z - streamZ(x));
    const hw = streamHalfW(x);
    if (ds < hw + 5.5) {
      const wy = waterY(x);
      const bump = (fbm(x * 0.9, z * 0.9, 3, 31) - 0.5) * 0.28;
      const channel = wy - 0.2 - 0.95 * Math.max(0, 1 - (ds / hw) * (ds / hw)) + bump;
      const bank = Math.max(h, wy + 0.55 + (fbm(x * 0.2, z * 0.2, 3, 32) - 0.5) * 0.35);
      const t = smoothstep(hw * 0.88, hw + 4.8, ds) * carveFade + (1 - carveFade);
      h = lerp(channel, bank, Math.pow(t, 0.9));
    }
  }
  return h;
}
export function normalAt(x: number, z: number, e = 0.35) {
  const hl = H(x - e, z), hr = H(x + e, z), hd = H(x, z - e), hu = H(x, z + e);
  return new THREE.Vector3(hl - hr, 2 * e, hd - hu).normalize();
}

/* ---------------------------------------------------------------------- */
export const NEAR_SIZE = 140;
export function buildNearTerrain() {
  const seg = 320;
  const g = new THREE.PlaneGeometry(NEAR_SIZE, NEAR_SIZE, seg, seg);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const splat = new Float32Array(n * 4);
  const tint = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const y = H(x, z);
    pos.setY(i, y);
    const ds = Math.abs(z - streamZ(x));
    const hw = streamHalfW(x);
    const fo = forestness(x, z);
    const nz1 = fbm(x * 0.11 + 5, z * 0.11 - 3, 3, 5);
    const nz2 = fbm(x * 0.35 + 9, z * 0.35, 3, 6);
    const stream = 1 - smoothstep(0.1, 1, Math.min(1, Math.abs(x) / 66));
    let pebble = (1 - smoothstep(hw * 0.7, hw * 1.05 + 0.5, ds)) * (0.4 + stream * 0.6);
    pebble = clamp(pebble + (1 - smoothstep(hw + 0.4, hw + 2.2, ds)) * smoothstep(0.55, 0.8, nz2) * 0.7);
    const mud = clamp((1 - smoothstep(hw + 0.1, hw + 2.8, ds)) * (0.45 + nz2 * 0.7) + smoothstep(0.7, 0.8, nz1) * (1 - fo) * 0.8, 0, 1) * (1 - pebble * 0.9);
    const pd = pathDist(x, z);
    const trail = (1 - smoothstep(0.3, 1.05 + nz2 * 0.6, pd)) * 0.92;
    const houseSurround = (1 - smoothstep(5.5, 7.5, Math.hypot((x - HOUSE.x) / 1.35, z - HOUSE.z - 1))) * 0.55;
    const gardenSurround = flattenAmt(GARDEN_FLAT, x, z) > 0.9 ? 0.5 : 0;
    let dirt = clamp(trail + houseSurround + gardenSurround + smoothstep(0.58, 0.72, nz1) * 0.55 * (1 - fo) + fo * 0.35 * (0.4 + nz2));
    const slope = 1 - normalAtCheap(x, z);
    dirt = clamp(dirt + smoothstep(0.1, 0.3, slope) * 0.5);
    let grass = Math.max(0.02, 1 - dirt * 0.9 - mud - pebble);
    const sum = grass + dirt + mud + pebble;
    splat[i * 4] = grass / sum;
    splat[i * 4 + 1] = dirt / sum;
    splat[i * 4 + 2] = mud / sum;
    splat[i * 4 + 3] = pebble / sum;
    tint[i] = fbm(x * 0.05, z * 0.05, 3, 9);
  }
  g.setAttribute("aSplat", new THREE.BufferAttribute(splat, 4));
  g.setAttribute("aTint", new THREE.BufferAttribute(tint, 1));
  g.computeVertexNormals();
  // normais analíticas mais suaves
  const nor = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n; i++) {
    const v = normalAt(pos.getX(i), pos.getZ(i), 0.5);
    nor.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeBoundingSphere();
  return g;
}
function normalAtCheap(x: number, z: number) {
  const e = 0.6;
  const dx = H(x + e, z) - H(x - e, z), dz = H(x, z + e) - H(x, z - e);
  return 1 / Math.sqrt(1 + (dx * dx + dz * dz) / (4 * e * e));
}

export const FAR_SIZE = 1500;
export const FAR_HOLE = 66;
export function buildFarTerrain() {
  const seg = 250;
  const step = FAR_SIZE / seg;
  const verts: number[] = [], cols: number[] = [], idx: number[] = [];
  const grid = seg + 1;
  const c = new THREE.Color();
  for (let j = 0; j < grid; j++)
    for (let i = 0; i < grid; i++) {
      const x = -FAR_SIZE / 2 + i * step, z = -FAR_SIZE / 2 + j * step;
      let y = H(x, z);
      const d = Math.max(Math.abs(x), Math.abs(z));
      y -= 0.7 * (1 - smoothstep(64, 71, d));
      verts.push(x, y, z);
      const e = 4;
      const sl = Math.hypot(H(x + e * 3, z) - H(x - e * 3, z), H(x, z + e * 3) - H(x, z - e * 3)) / (e * 6);
      const alt = y;
      const n1 = fbm(x * 0.02, z * 0.02, 4, 41);
      const n2 = fbm(x * 0.006, z * 0.006, 3, 42);
      // floresta: verde escuro, mais clara e seca em cima
      c.setRGB(0.045 + n1 * 0.05, 0.09 + n1 * 0.07 + n2 * 0.03, 0.03 + n1 * 0.02);
      const meadowMix = smoothstep(150, 90, alt) * smoothstep(60, 90, Math.hypot(x, z)) * (1 - smoothstep(0.35, 0.6, n1)) * 0.0;
      c.lerp(new THREE.Color(0.14, 0.2, 0.07), meadowMix);
      const rock = clamp(smoothstep(0.35, 0.75, sl) + smoothstep(120, 190, alt + (n1 - 0.5) * 60) * 0.8);
      c.lerp(new THREE.Color(0.25, 0.24, 0.22).multiplyScalar(0.8 + n1 * 0.6), rock);
      cols.push(c.r, c.g, c.b);
    }
  for (let j = 0; j < seg; j++)
    for (let i = 0; i < seg; i++) {
      const a = j * grid + i, b = a + 1, cc = a + grid, d = cc + 1;
      const cx = -FAR_SIZE / 2 + (i + 0.5) * step, cz = -FAR_SIZE / 2 + (j + 0.5) * step;
      if (Math.abs(cx) < FAR_HOLE - step * 0.5 && Math.abs(cz) < FAR_HOLE - step * 0.5) continue;
      idx.push(a, cc, b, b, cc, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
