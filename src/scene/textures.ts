import * as THREE from "three";
import { pfbm, pnoise, hash2, mulberry32, clamp, lerp, smoothstep } from "./noise";

export interface PBRSet {
  map: THREE.DataTexture; // albedo (sRGB) — alfa = altura
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  /** metadados usados pelo agente de auditoria */
  meta: { name: string; size: number; texelsPerMeter: number; normalStrength: number; baseRoughness: number; tileable: boolean; rebuild: (size: number) => PBRSet };
}

type Sample = { r: number; g: number; b: number; h: number; rough: number };
type Fn = (u: number, v: number) => Sample;

function mkTex(data: Uint8Array, size: number, srgb: boolean) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

export function buildPBR(
  name: string,
  size: number,
  fn: Fn,
  opts: { normalStrength?: number; aoStrength?: number; texelsPerMeter?: number } = {}
): PBRSet {
  const ns = opts.normalStrength ?? 3;
  const as = opts.aoStrength ?? 0.6;
  const N = size * size;
  const H = new Float32Array(N);
  const alb = new Uint8Array(N * 4);
  const rgh = new Uint8Array(N * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = fn(x / size, y / size);
      const i = y * size + x;
      H[i] = s.h;
      alb[i * 4] = clamp(s.r) * 255;
      alb[i * 4 + 1] = clamp(s.g) * 255;
      alb[i * 4 + 2] = clamp(s.b) * 255;
      alb[i * 4 + 3] = clamp(s.h) * 255;
      const r = clamp(s.rough) * 255;
      rgh[i * 4] = r; rgh[i * 4 + 1] = r; rgh[i * 4 + 2] = r; rgh[i * 4 + 3] = 255;
    }
  }
  const nor = new Uint8Array(N * 4);
  const ao = new Uint8Array(N * 4);
  const m = (v: number) => (v + size) % size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = (H[y * size + m(x + 1)] - H[y * size + m(x - 1)]) * size * 0.5 / 64;
      const dy = (H[m(y + 1) * size + x] - H[m(y - 1) * size + x]) * size * 0.5 / 64;
      let nx = -dx * ns, ny = -dy * ns, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      nor[i * 4] = (nx * 0.5 + 0.5) * 255;
      nor[i * 4 + 1] = (ny * 0.5 + 0.5) * 255;
      nor[i * 4 + 2] = (nz * 0.5 + 0.5) * 255;
      nor[i * 4 + 3] = 255;
      // AO por cavidade: média local vs altura
      let sum = 0;
      for (let k = -2; k <= 2; k += 2) for (let j = -2; j <= 2; j += 2) sum += H[m(y + k) * size + m(x + j)];
      const cav = clamp((sum / 9 - H[i]) * 6 + 0.5);
      const a = clamp(1 - as * (1 - Math.pow(H[i], 0.7)) * 0.7 - as * cav * 0.5);
      ao[i * 4] = a * 255; ao[i * 4 + 1] = a * 255; ao[i * 4 + 2] = a * 255; ao[i * 4 + 3] = 255;
    }
  }
  return {
    map: mkTex(alb, size, true),
    normalMap: mkTex(nor, size, false),
    roughnessMap: mkTex(rgh, size, false),
    aoMap: mkTex(ao, size, false),
    meta: { name, size, texelsPerMeter: opts.texelsPerMeter ?? 256, normalStrength: ns, baseRoughness: 0.8, tileable: true, rebuild: (sz: number) => buildPBR(name, sz, fn, opts) },
  };
}

/* ---------- voronoi periódico ---------- */
function voronoi(u: number, v: number, n: number, seed: number, sx = 1, jitter = 0.9) {
  const x = u * n, y = v * n;
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0, cx = 0, cy = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const gx = ix + i, gy = iy + j;
      const wx = ((gx % n) + n) % n, wy = ((gy % n) + n) % n;
      const px = gx + 0.5 + (hash2(wx, wy, seed) - 0.5) * jitter;
      const py = gy + 0.5 + (hash2(wx, wy, seed + 99) - 0.5) * jitter;
      const dx = (x - px) / sx, dy = y - py;
      const d = Math.hypot(dx, dy);
      if (d < f1) { f2 = f1; f1 = d; id = hash2(wx, wy, seed + 7); cx = px; cy = py; }
      else if (d < f2) f2 = d;
    }
  }
  return { f1, f2, id, edge: f2 - f1, cx, cy };
}

const mix3 = (a: number[], b: number[], t: number) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const S = (c: number[], h: number, rough: number, k = 1): Sample => ({ r: c[0] * k, g: c[1] * k, b: c[2] * k, h, rough });

/* ---------- materiais ---------- */

export function stoneTexture() {
  // pedra calcária/granítica envelhecida, grão fino, estratos, poros
  return buildPBR("pedra-antiga", 512, (u, v) => {
    const n1 = pfbm(u, v, 3, 5, 1);
    const n2 = pfbm(u, v, 14, 4, 2);
    const grain = pnoise(u * 160, v * 160, 160, 160, 3);
    const strata = pnoise(u * 2, v * 22, 2, 22, 4);
    const pit = smoothstep(0.7, 0.9, pfbm(u, v, 30, 2, 5));
    const h = clamp(0.35 + n1 * 0.4 + n2 * 0.25 + grain * 0.08 - pit * 0.35 + strata * 0.06);
    const warm = pfbm(u, v, 4, 3, 6);
    let c = mix3([0.36, 0.34, 0.31], [0.55, 0.5, 0.42], warm);
    c = mix3(c, [0.28, 0.27, 0.26], pfbm(u, v, 9, 3, 8) * 0.5);
    const k = 0.75 + h * 0.5 - pit * 0.25 + (grain - 0.5) * 0.12;
    return S(c, h, 0.82 + pit * 0.1 - (n2 - 0.5) * 0.1, k);
  }, { normalStrength: 4, aoStrength: 0.7, texelsPerMeter: 256 });
}

export function brickTexture() {
  return buildPBR("tijolo-envelhecido", 512, (u, v) => {
    const n1 = pfbm(u, v, 4, 4, 11);
    const grain = pnoise(u * 180, v * 180, 180, 180, 12);
    const pit = smoothstep(0.62, 0.85, pfbm(u, v, 24, 3, 13));
    const burn = pfbm(u, v, 3, 3, 14);
    const h = clamp(0.5 + n1 * 0.3 + grain * 0.12 - pit * 0.5);
    let c = mix3([0.5, 0.2, 0.12], [0.66, 0.31, 0.19], burn);
    c = mix3(c, [0.36, 0.17, 0.12], smoothstep(0.55, 0.8, pfbm(u, v, 7, 3, 15)) * 0.7);
    const k = 0.8 + h * 0.35 - pit * 0.3 + (grain - 0.5) * 0.18;
    return S(c, h, 0.88 - pit * 0.0, k);
  }, { normalStrength: 3.5, aoStrength: 0.6, texelsPerMeter: 256 });
}

export function mortarTexture() {
  return buildPBR("argamassa", 256, (u, v) => {
    const g = pnoise(u * 90, v * 90, 90, 90, 21);
    const n = pfbm(u, v, 6, 4, 22);
    const h = clamp(0.3 + n * 0.5 + g * 0.2);
    const c = mix3([0.33, 0.3, 0.26], [0.5, 0.46, 0.39], n);
    return S(c, h, 0.95, 0.75 + g * 0.3);
  }, { normalStrength: 5, aoStrength: 0.8, texelsPerMeter: 128 });
}

export function roofTileTexture() {
  return buildPBR("telha-ceramica", 512, (u, v) => {
    const n1 = pfbm(u, v, 3, 4, 31);
    const grain = pnoise(u * 150, v * 150, 150, 150, 32);
    const streak = pnoise(u * 28, v * 2, 28, 2, 33);
    const lichen = smoothstep(0.62, 0.82, pfbm(u, v, 12, 4, 34));
    const h = clamp(0.5 + n1 * 0.25 + grain * 0.1 + (streak - 0.5) * 0.1);
    let c = mix3([0.55, 0.2, 0.1], [0.72, 0.32, 0.18], n1);
    c = mix3(c, [0.32, 0.15, 0.1], smoothstep(0.4, 0.9, streak) * 0.35);
    c = mix3(c, [0.42, 0.45, 0.28], lichen * 0.55);
    c = mix3(c, [0.62, 0.58, 0.48], lichen * 0.25);
    return S(c, h, 0.7 + lichen * 0.25 + (grain - 0.5) * 0.12, 0.8 + (grain - 0.5) * 0.2);
  }, { normalStrength: 3, aoStrength: 0.4, texelsPerMeter: 256 });
}

/** madeira envelhecida: veios ao longo de V */
export function woodTexture(tone = 0) {
  const seed = 40 + tone * 10;
  return buildPBR("madeira-desgastada" + tone, 512, (u, v) => {
    const warp = pfbm(u, v, 3, 3, seed) * 0.8;
    const fibre = pnoise((u + warp * 0.04) * 64, v * 4, 64, 4, seed + 1);
    const fibre2 = pnoise(u * 160, v * 6, 160, 6, seed + 2);
    const rings = Math.abs(Math.sin((u * 6 + warp * 3) * Math.PI * 2 * 0.5 + pfbm(u, v, 4, 3, seed + 3) * 4));
    const crack = smoothstep(0.035, 0.0, Math.abs(pnoise(u * 9, v * 1.5, 9, 2, seed + 4) - 0.5)) * smoothstep(0.35, 0.6, pfbm(u, v, 3, 2, seed + 5));
    const grey = pfbm(u, v, 5, 4, seed + 6);
    const h = clamp(0.5 + (fibre - 0.5) * 0.35 + (fibre2 - 0.5) * 0.15 - crack * 0.6 + rings * 0.05);
    let c = mix3([0.3, 0.2, 0.12], [0.5, 0.36, 0.23], fibre * 0.7 + rings * 0.3);
    c = mix3(c, [0.5, 0.48, 0.43], smoothstep(0.45, 0.8, grey) * (0.35 + tone * 0.15));
    c = mix3(c, [0.08, 0.06, 0.04], crack);
    return S(c, h, 0.86 - crack * 0.0 + (fibre2 - 0.5) * 0.1, 0.8 + fibre2 * 0.3);
  }, { normalStrength: 4, aoStrength: 0.6, texelsPerMeter: 256 });
}

export type BarkKind = "oak" | "pine" | "birch" | "ancient";
export function barkTexture(kind: BarkKind) {
  const seedBase = { oak: 50, pine: 60, birch: 70, ancient: 80 }[kind];
  return buildPBR("casca-" + kind, 512, (u, v) => {
    if (kind === "pine") {
      // placas escamosas alongadas, sulcos profundos
      const vo = voronoi(u, v, 6, seedBase, 0.45, 0.8);
      const plate = smoothstep(0.0, 0.2, vo.edge);
      const grain = pnoise(u * 90, v * 30, 90, 30, seedBase + 1);
      const h = clamp(0.1 + plate * 0.6 + grain * 0.12 + vo.id * 0.1);
      let c = mix3([0.2, 0.13, 0.09], [0.48, 0.28, 0.17], plate * (0.5 + vo.id * 0.5));
      c = mix3(c, [0.4, 0.3, 0.22], pfbm(u, v, 4, 3, seedBase + 2) * 0.4);
      return S(c, h, 0.92, 0.7 + grain * 0.5 * plate + 0.2);
    }
    if (kind === "birch") {
      const lens = smoothstep(0.7, 0.88, pnoise(u * 5, v * 36, 5, 36, seedBase));
      const lens2 = smoothstep(0.78, 0.9, pnoise(u * 9 + 3, v * 70, 9, 70, seedBase + 1));
      const mark = clamp(lens * 0.9 + lens2 * 0.6);
      const peel = pfbm(u, v, 5, 4, seedBase + 2);
      const h = clamp(0.6 + peel * 0.25 - mark * 0.4);
      let c = mix3([0.78, 0.76, 0.7], [0.9, 0.88, 0.82], peel);
      c = mix3(c, [0.45, 0.42, 0.36], smoothstep(0.55, 0.9, pfbm(u, v, 3, 3, seedBase + 3)) * 0.4);
      c = mix3(c, [0.08, 0.07, 0.06], mark);
      return S(c, h, 0.7 + mark * 0.2, 1);
    }
    // oak / ancient: sulcos verticais profundos e entrelaçados
    const w = pfbm(u, v, 3, 3, seedBase) * 0.12;
    const f = kind === "ancient" ? 7 : 10;
    const ridge1 = 1 - Math.abs(pnoise((u + w) * f, v * 2.2, f, 2, seedBase + 1) * 2 - 1);
    const ridge2 = 1 - Math.abs(pnoise((u + w * 2) * f * 2, v * 5, f * 2, 5, seedBase + 2) * 2 - 1);
    const frac = smoothstep(0.6, 0.85, pnoise(u * f * 1.2, v * 16, Math.round(f * 1.2) || 1, 16, seedBase + 3)) * 0.0;
    const ridge = Math.pow(ridge1, 1.6) * 0.65 + Math.pow(ridge2, 2) * 0.35 - frac;
    const grain = pnoise(u * 120, v * 60, 120, 60, seedBase + 4);
    const h = clamp(ridge * 0.9 + grain * 0.1);
    const moss = smoothstep(0.55, 0.78, pfbm(u, v, 4, 4, seedBase + 5)) * (kind === "ancient" ? 0.85 : 0.35);
    let c = mix3([0.1, 0.075, 0.055], [0.38, 0.29, 0.22], Math.pow(h, 1.3));
    c = mix3(c, [0.3, 0.32, 0.28], smoothstep(0.7, 0.9, pfbm(u, v, 9, 3, seedBase + 6)) * 0.3);
    c = mix3(c, [0.12, 0.2, 0.06], moss * (0.4 + h * 0.6));
    return S(c, h, 0.9 - moss * 0.0, 0.7 + grain * 0.3);
  }, { normalStrength: kind === "pine" ? 5 : 6, aoStrength: 0.85, texelsPerMeter: 512 });
}

/* ---- texturas de terreno (alfa = altura) ---- */
export function grassGroundTexture() {
  return buildPBR("grama-solo", 512, (u, v) => {
    const blades = pnoise(u * 120, v * 120, 120, 120, 91);
    const blades2 = pnoise(u * 60 + 5, v * 200, 60, 200, 92);
    const low = pfbm(u, v, 4, 4, 93);
    const dry = smoothstep(0.55, 0.8, pfbm(u, v, 6, 3, 94));
    const h = clamp(0.4 + blades * 0.3 + blades2 * 0.25 + low * 0.2);
    let c = mix3([0.07, 0.15, 0.04], [0.2, 0.32, 0.08], blades * 0.6 + low * 0.4);
    c = mix3(c, [0.34, 0.3, 0.12], dry * 0.55);
    return S(c, h, 0.88, 0.7 + h * 0.5);
  }, { normalStrength: 2, texelsPerMeter: 128 });
}
export function dirtGroundTexture() {
  return buildPBR("terra-exposta", 512, (u, v) => {
    const n = pfbm(u, v, 5, 5, 101);
    const grain = pnoise(u * 140, v * 140, 140, 140, 102);
    const vo = voronoi(u, v, 16, 103, 1, 0.9);
    const stone = smoothstep(0.13, 0.08, vo.f1) * (vo.id > 0.7 ? 1 : 0);
    const h = clamp(0.35 + n * 0.4 + grain * 0.1 + stone * 0.4);
    let c = mix3([0.22, 0.15, 0.1], [0.42, 0.31, 0.21], n);
    c = mix3(c, [0.45, 0.42, 0.38], stone * 0.8);
    return S(c, h, 0.93 - stone * 0.15, 0.75 + grain * 0.35);
  }, { normalStrength: 3, texelsPerMeter: 128 });
}
export function mudTexture() {
  return buildPBR("lama", 512, (u, v) => {
    const n = pfbm(u, v, 3, 5, 111);
    const clods = pfbm(u, v, 12, 3, 112);
    const smooth = smoothstep(0.35, 0.6, n);
    const h = clamp(0.3 + clods * 0.3 * (1 - smooth * 0.7) + smooth * 0.1);
    let c = mix3([0.1, 0.07, 0.05], [0.26, 0.19, 0.13], clods);
    c = mix3(c, [0.17, 0.14, 0.11], smooth * 0.4);
    return S(c, h, lerp(0.85, 0.22, smooth), 0.8 + clods * 0.25);
  }, { normalStrength: 2.5, texelsPerMeter: 128 });
}
export function pebbleTexture() {
  return buildPBR("cascalho-molhado", 512, (u, v) => {
    const vo = voronoi(u, v, 18, 121, 1.1, 1.0);
    const dome = clamp(vo.edge * 1.8, 0, 1);
    const d2 = Math.sqrt(dome);
    const grain = pnoise(u * 160, v * 160, 160, 160, 122);
    const h = clamp(d2 * 0.9 + grain * 0.06);
    const pick = vo.id;
    let c = pick < 0.35 ? [0.42, 0.4, 0.37] : pick < 0.6 ? [0.3, 0.3, 0.3] : pick < 0.85 ? [0.5, 0.44, 0.34] : [0.34, 0.3, 0.26];
    c = mix3(c, [0.08, 0.07, 0.06], 1 - smoothstep(0.0, 0.25, dome));
    const k = 0.65 + d2 * 0.45 + (grain - 0.5) * 0.15;
    return S(c, h, 0.35 + (1 - d2) * 0.5 + grain * 0.1, k);
  }, { normalStrength: 5, texelsPerMeter: 128 });
}
/** rocha de blocos / penhascos / seixos grandes */
export function rockTexture() {
  return buildPBR("rocha-molhada", 512, (u, v) => {
    const n1 = pfbm(u, v, 3, 5, 131);
    const vein = smoothstep(0.03, 0.0, Math.abs(pfbm(u, v, 4, 4, 132) - 0.5));
    const fract = 1 - Math.abs(pfbm(u, v, 6, 5, 133) * 2 - 1);
    const grain = pnoise(u * 150, v * 150, 150, 150, 134);
    const h = clamp(0.3 + n1 * 0.4 + Math.pow(fract, 3) * 0.3 + grain * 0.06 - vein * 0.1);
    let c = mix3([0.28, 0.28, 0.27], [0.5, 0.49, 0.46], pfbm(u, v, 5, 4, 135));
    c = mix3(c, [0.58, 0.56, 0.5], vein * 0.6);
    c = mix3(c, [0.22, 0.21, 0.2], smoothstep(0.5, 0.8, pfbm(u, v, 8, 3, 136)) * 0.4);
    return S(c, h, 0.7 + (grain - 0.5) * 0.2 + Math.pow(1 - h, 2) * 0.2, 0.7 + h * 0.5 + (grain - 0.5) * 0.15);
  }, { normalStrength: 5, aoStrength: 0.7, texelsPerMeter: 256 });
}
export function tilledSoilTexture() {
  return buildPBR("terra-horta", 512, (u, v) => {
    const n = pfbm(u, v, 6, 5, 141);
    const clods = pfbm(u, v, 24, 3, 142);
    const grain = pnoise(u * 150, v * 150, 150, 150, 143);
    const wet = smoothstep(0.45, 0.75, pfbm(u, v, 3, 3, 144));
    const h = clamp(0.3 + clods * 0.45 + n * 0.2 + grain * 0.06);
    let c = mix3([0.1, 0.07, 0.05], [0.24, 0.16, 0.1], n * 0.6 + clods * 0.4);
    c = mix3(c, [0.06, 0.045, 0.035], wet * 0.5);
    return S(c, h, lerp(0.9, 0.5, wet), 0.7 + clods * 0.4);
  }, { normalStrength: 4, aoStrength: 0.7, texelsPerMeter: 192 });
}

/** ruído tileável genérico (RGBA aleatório suave) para máscaras de musgo/umidade */
export function noiseTexture(size = 256) {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const i = (y * size + x) * 4;
      d[i] = pfbm(u, v, 4, 5, 201) * 255;
      d[i + 1] = pfbm(u, v, 9, 4, 202) * 255;
      d[i + 2] = pfbm(u, v, 2, 3, 203) * 255;
      d[i + 3] = pnoise(u * 128, v * 128, 128, 128, 204) * 255;
    }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** normal map de ondulação para a água (tileável) */
export function waterNormalTexture(size = 256) {
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const a = pfbm(u, v, 6, 5, 301);
      const b = 1 - Math.abs(pfbm(u + 0.3, v, 10, 4, 302) * 2 - 1);
      H[y * size + x] = a * 0.6 + b * 0.4;
    }
  const d = new Uint8Array(size * size * 4);
  const m = (v: number) => (v + size) % size;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (H[y * size + m(x + 1)] - H[y * size + m(x - 1)]) * size * 0.25;
      const dy = (H[m(y + 1) * size + x] - H[m(y - 1) * size + x]) * size * 0.25;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      d[i] = (-dx / l * 0.5 + 0.5) * 255;
      d[i + 1] = (-dy / l * 0.5 + 0.5) * 255;
      d[i + 2] = (1 / l * 0.5 + 0.5) * 255;
      d[i + 3] = H[y * size + x] * 255;
    }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/* ---------- texturas de folhas (canvas com alfa) ---------- */
function canvasTex(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
const hsl = (h: number, s: number, l: number) => `hsl(${h},${s}%,${l}%)`;

function drawLeaf(ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, len: number, wid: number, col: [number, number, number], lobes = 0, rng: () => number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  const g = ctx.createLinearGradient(-wid, 0, wid, 0);
  g.addColorStop(0, hsl(col[0], col[1], col[2] - 7));
  g.addColorStop(0.5, hsl(col[0] + 4, col[1], col[2] + 5));
  g.addColorStop(1, hsl(col[0] - 2, col[1], col[2] - 4));
  ctx.fillStyle = g;
  ctx.beginPath();
  if (lobes > 0) {
    const steps = 28;
    const pts: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const w = Math.sin(Math.PI * Math.pow(t, 0.8)) * wid * (1 + 0.28 * Math.sin(t * Math.PI * 2 * lobes));
      pts.push([w, -t * len]);
    }
    ctx.moveTo(0, 0);
    pts.forEach((p) => ctx.lineTo(p[0], p[1]));
    for (let i = steps; i >= 0; i--) ctx.lineTo(-pts[i][0], pts[i][1]);
  } else {
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(wid * 1.1, -len * 0.2, wid * 0.9, -len * 0.75, 0, -len);
    ctx.bezierCurveTo(-wid * 0.9, -len * 0.75, -wid * 1.1, -len * 0.2, 0, 0);
  }
  ctx.fill();
  ctx.strokeStyle = hsl(col[0] + 10, col[1] - 10, col[2] + 14);
  ctx.lineWidth = Math.max(1, len * 0.025);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * 0.95); ctx.stroke();
  ctx.lineWidth = Math.max(0.6, len * 0.01);
  ctx.strokeStyle = hsl(col[0] + 8, col[1] - 8, col[2] + 8);
  for (let i = 1; i < 6; i++) {
    const t = i / 6.5;
    ctx.beginPath(); ctx.moveTo(0, -t * len); ctx.lineTo(wid * 0.8 * Math.sin(Math.PI * t) , -t * len - len * 0.12);
    ctx.moveTo(0, -t * len); ctx.lineTo(-wid * 0.8 * Math.sin(Math.PI * t), -t * len - len * 0.12);
    ctx.stroke();
  }
  // manchas / bordas secas
  if (rng() < 0.4) {
    ctx.fillStyle = hsl(45, 50, 30) + "";
    ctx.globalAlpha = 0.25;
    ctx.beginPath(); ctx.arc((rng() - 0.5) * wid, -len * (0.3 + rng() * 0.5), wid * 0.18, 0, 7); ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

export type LeafKind = "oak" | "broad" | "birch" | "pine" | "fir" | "fern" | "fallen" | "shrub";
export function leafTexture(kind: LeafKind): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d")!;
  const rng = mulberry32({ oak: 1, broad: 2, birch: 3, pine: 4, fir: 5, fern: 6, fallen: 7, shrub: 8 }[kind]);
  ctx.clearRect(0, 0, S, S);
  if (kind === "pine" || kind === "fir") {
    // raminho com agulhas
    const stem = (t: number) => ({ x: S / 2 + Math.sin(t * 2.2) * 14, y: S - 10 - t * (S - 40) });
    ctx.strokeStyle = hsl(25, 30, 20);
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (let t = 0; t <= 1.01; t += 0.05) { const p = stem(t); t === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y); }
    ctx.stroke();
    const n = kind === "pine" ? 300 : 420;
    for (let i = 0; i < n; i++) {
      const t = Math.pow(rng(), 0.9);
      const p = stem(t);
      const side = rng() < 0.5 ? -1 : 1;
      const spread = (kind === "pine" ? 1.1 : 1.25) + rng() * 0.2;
      const ang = -Math.PI / 2 + side * (spread - t * 0.5) + (rng() - 0.5) * 0.35;
      const len = (kind === "pine" ? 60 : 40) * (1 - t * 0.55) * (0.6 + rng() * 0.6);
      const x2 = p.x + Math.cos(ang) * len, y2 = p.y + Math.sin(ang) * len;
      const light = kind === "pine" ? 22 + rng() * 14 : 15 + rng() * 12;
      ctx.strokeStyle = hsl(kind === "pine" ? 100 + rng() * 25 : 130 + rng() * 15, 38 + rng() * 15, light + (t > 0.85 ? 10 : 0));
      ctx.lineWidth = kind === "pine" ? 3.6 : 4.4;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(x2, y2); ctx.stroke();
    }
  } else if (kind === "fern") {
    ctx.strokeStyle = hsl(95, 40, 22);
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(S / 2, S); ctx.quadraticCurveTo(S / 2 + 20, S / 2, S / 2 + 10, 20); ctx.stroke();
    for (let i = 0; i < 34; i++) {
      const t = i / 34;
      const y = S - 8 - t * (S - 40);
      const x = S / 2 + Math.sin(t * 3) * 14;
      const l = (1 - t * 0.85) * 150;
      for (const sd of [-1, 1]) {
        ctx.strokeStyle = hsl(95 + rng() * 15, 45, 26 + rng() * 10);
        ctx.lineWidth = 7 * (1 - t * 0.6);
        ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + sd * l * 0.6, y - l * 0.25, x + sd * l, y - l * 0.1 + 14); ctx.stroke();
      }
    }
  } else if (kind === "fallen") {
    const cols: [number, number, number][] = [[28, 62, 30], [18, 55, 26], [38, 55, 34], [10, 40, 22]];
    for (let i = 0; i < 4; i++) {
      const cx = (i % 2) * 256 + 128, cy = Math.floor(i / 2) * 256 + 150;
      drawLeaf(ctx, cx, cy + 90, (rng() - 0.5) * 1.2, 190, 70, cols[i], i % 2 ? 4 : 0, rng);
    }
  } else {
    // folhagem: ramos com várias folhas
    const base: Record<string, [number, number, number]> = { oak: [98, 42, 24], broad: [105, 45, 27], birch: [88, 52, 33], shrub: [110, 40, 22] };
    const lobes = kind === "oak" ? 3 : 0;
    const lenBase = kind === "birch" ? 70 : kind === "oak" ? 110 : 100;
    const widBase = kind === "birch" ? 34 : kind === "oak" ? 38 : 40;
    const twigs = 4;
    for (let k = 0; k < twigs; k++) {
      const sx = S * (0.2 + 0.6 * (k / (twigs - 1)));
      const ex = S / 2 + (sx - S / 2) * 0.35 + (rng() - 0.5) * 60;
      ctx.strokeStyle = hsl(28, 30, 22);
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(S / 2, S + 5); ctx.quadraticCurveTo(sx, S * 0.55, ex, 40 + rng() * 80); ctx.stroke();
      const nl = 9;
      for (let i = 0; i < nl; i++) {
        const t = (i + 1) / (nl + 0.5);
        // ponto na curva
        const a = 1 - t;
        const px = a * a * S / 2 + 2 * a * t * sx + t * t * ex;
        const py = a * a * (S + 5) + 2 * a * t * S * 0.55 + t * t * (60);
        const side = i % 2 ? 1 : -1;
        const ang = side * (0.7 + rng() * 0.5) + (ex - S / 2) * 0.001;
        const col: [number, number, number] = [base[kind][0] + (rng() - 0.5) * 18, base[kind][1] + (rng() - 0.5) * 12, base[kind][2] + (rng() - 0.5) * 8];
        drawLeaf(ctx, px, py, ang, lenBase * (0.7 + rng() * 0.5) * (1 - t * 0.2), widBase * (0.8 + rng() * 0.4), col, lobes, rng);
      }
      drawLeaf(ctx, ex, 60 + rng() * 40, (rng() - 0.5) * 0.4, lenBase * 0.8, widBase * 0.8, [base[kind][0], base[kind][1], base[kind][2] + 4], lobes, rng);
    }
  }
  return canvasTex(c);
}
