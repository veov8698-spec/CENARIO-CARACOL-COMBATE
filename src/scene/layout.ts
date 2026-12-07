import * as THREE from "three";
import { GARDEN, houseLocal, pathDist, streamZ, streamHalfW } from "./terrain";
import { HOUSE_DIMS } from "./house";

/** Registro de ativos posicionados — consumido pelo agente de auditoria */
export interface Placed {
  id: number;
  type: "tree" | "rock" | "shrub" | "post" | "bed";
  kind: string;
  x: number;
  z: number;
  y: number; // y da base (já com enterramento)
  r: number; // raio de ocupação no plano
  scale: THREE.Vector3;
  yaw: number;
  tilt: THREE.Vector2;
  /** altura do tronco/raiz relativa à base */
  meta?: Record<string, any>;
  inst: { mesh: THREE.InstancedMesh; index: number; localY?: number }[];
}
export const REGISTRY: Placed[] = [];
let _id = 1;
export function register(p: Omit<Placed, "id">): Placed {
  const rec = { ...p, id: _id++ } as Placed;
  REGISTRY.push(rec);
  return rec;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
export function recMatrix(p: Placed, out = _m) {
  _e.set(p.tilt.x, p.yaw, p.tilt.y, "YXZ");
  _q.setFromEuler(_e);
  return out.compose(new THREE.Vector3(p.x, p.y, p.z), _q, p.scale);
}
export function applyRec(p: Placed) {
  recMatrix(p);
  for (const it of p.inst) {
    it.mesh.setMatrixAt(it.index, _m);
    it.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ----------- exclusões ----------- */
export function inHouse(x: number, z: number, m = 0) {
  const l = houseLocal(x, z);
  return Math.abs(l.x) < HOUSE_DIMS.hx + 0.7 + m && l.z > -HOUSE_DIMS.hz - 0.7 - m && l.z < HOUSE_DIMS.hz + 3.4 + m;
}
export function inGarden(x: number, z: number, m = 0) {
  return x > GARDEN.x0 - 1.4 - m && x < GARDEN.x1 + 1.4 + m && z > GARDEN.z0 - 1.4 - m && z < GARDEN.z1 + 1.4 + m;
}
export function streamDist(x: number, z: number) {
  return Math.abs(z - streamZ(x)) - streamHalfW(x);
}
export function onPath(x: number, z: number, w = 0.9) {
  return pathDist(x, z) < w;
}
