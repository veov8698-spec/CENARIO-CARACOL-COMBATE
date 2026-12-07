import * as THREE from "three";
import { STREAM_GLSL } from "./terrain";
import type { PBRSet } from "./textures";

/** uniformes compartilhados por todos os shaders customizados */
export const SHARED = {
  uTime: { value: 0 },
  uSunView: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color(1, 0.9, 0.7) },
  uNoise: { value: null as THREE.Texture | null },
};

/** registro de materiais para o agente de auditoria */
export interface MaterialRecord {
  name: string;
  cls: "pedra" | "tijolo" | "telha" | "madeira" | "casca" | "terra" | "lama" | "grama" | "folha" | "rocha" | "argamassa" | "cascalho";
  material: THREE.Material;
  set?: PBRSet;
  metersPerTile: number;
  /** distância típica de observação (m) para estimar densidade de texels na tela */
  viewDist: number;
}
export const MATERIAL_REGISTRY: MaterialRecord[] = [];

const FIX_FACE = (src: string) =>
  src.replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;", "float faceDirection = 1.0;"));

const PERTURB = /* glsl */ `
vec3 gPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy){
  vec3 vSigmaX = normalize(dFdx(surf_pos)); vec3 vSigmaY = normalize(dFdy(surf_pos));
  vec3 R1 = cross(vSigmaY, surf_norm); vec3 R2 = cross(surf_norm, vSigmaX);
  float fDet = dot(vSigmaX, R1);
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surf_norm - vGrad);
}`;

export interface PatchOpts {
  boxUV?: { metersPerTile: number; along?: 0 | 1 | 2 };
  triplanar?: { tex: THREE.Texture; metersPerTile: number; bump: number };
  weather?: { mossH: number; mossUp: number; damp: number; stain: number; instanceBase?: boolean; baseY?: number; wet?: boolean; mossAmount?: number };
  flat?: boolean;
}

/** injeta UV por caixa (densidade de texels constante em metros), triplanar, musgo, umidade e manchas */
export function patchMaterial(mat: THREE.MeshStandardMaterial, o: PatchOpts) {
  mat.userData.patchOpts = o;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNoise = SHARED.uNoise;
    shader.uniforms.uBaseY = { value: o.weather?.baseY ?? 0 };
    if (o.triplanar) shader.uniforms.uTri = { value: o.triplanar.tex };
    let vs = shader.vertexShader;
    let fs = shader.fragmentShader;
    vs = vs.replace(
      "#include <common>",
      `#include <common>
      varying vec3 vWPos; varying vec3 vWN; varying float vBaseY; uniform float uBaseY;
      vec2 gBoxUv(vec3 sp, vec3 an, int ax){
        int n = (an.x>an.y && an.x>an.z)?0:((an.y>an.z)?1:2);
        vec2 pq; int pi;
        if(n==0){pq=sp.yz; pi=1;} else if(n==1){pq=sp.xz; pi=0;} else {pq=sp.xy; pi=0;}
        if(pi==ax) pq=pq.yx;
        return pq;
      }`
    );
    if (o.boxUV) {
      vs = vs.replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
            vec3 ip = instanceMatrix[3].xyz;
          #else
            vec3 sc = vec3(1.0); vec3 ip = vec3(0.0);
          #endif
          vec2 jit = vec2(fract(sin(dot(ip, vec3(12.9898,78.233,37.719)))*43758.5453), fract(sin(dot(ip, vec3(39.346,11.135,83.155)))*24634.6345));
          vec2 buv = gBoxUv(position*sc, abs(normal), ${o.boxUV.along ?? 1}) / ${o.boxUV.metersPerTile.toFixed(3)} + jit;
          #ifdef USE_MAP
            vMapUv = buv;
          #endif
          #ifdef USE_NORMALMAP
            vNormalMapUv = buv;
          #endif
          #ifdef USE_ROUGHNESSMAP
            vRoughnessMapUv = buv;
          #endif
          #ifdef USE_AOMAP
            vAoMapUv = buv;
          #endif
        }`
      );
    }
    vs = vs.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      {
        vec4 wp4 = vec4(transformed, 1.0); vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4; wn = mat3(instanceMatrix) * wn;
          vBaseY = ${o.weather?.instanceBase ? "(modelMatrix * instanceMatrix * vec4(0.,0.,0.,1.)).y" : "uBaseY"};
        #else
          vBaseY = uBaseY;
        #endif
        wp4 = modelMatrix * wp4; vWN = normalize(mat3(modelMatrix) * wn); vWPos = wp4.xyz;
      }`
    );
    // fragment
    let fpars = `varying vec3 vWPos; varying vec3 vWN; varying float vBaseY; uniform sampler2D uNoise; ${STREAM_GLSL} ${PERTURB}`;
    if (o.triplanar) fpars += ` uniform sampler2D uTri; float gH = 0.5;`;
    fs = fs.replace("#include <common>", `#include <common>\n${fpars}`);
    if (o.triplanar) {
      const T = o.triplanar;
      fs = fs.replace(
        "#include <map_fragment>",
        `{
          vec3 w = pow(abs(vWN), vec3(4.0)); w /= (w.x+w.y+w.z);
          float s = 1.0/${T.metersPerTile.toFixed(3)};
          vec4 tx = texture2D(uTri, vWPos.zy*s + 0.13); vec4 ty = texture2D(uTri, vWPos.xz*s*0.93 + 0.51); vec4 tz = texture2D(uTri, vWPos.xy*s*1.07 + 0.77);
          vec4 t = tx*w.x + ty*w.y + tz*w.z;
          diffuseColor.rgb *= pow(t.rgb, vec3(1.0)) ;
          gH = t.a;
          diffuseColor.rgb *= 0.65 + 0.55*gH;
        }`
      );
      fs = fs.replace(
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
        normal = gPerturb(-vViewPosition, normal, vec2(dFdx(gH), dFdy(gH)) * ${T.bump.toFixed(3)});`
      );
    }
    if (o.weather) {
      const W = o.weather;
      fs = fs.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float gMoss = 0.0; float gWet = 0.0;
        {
          vec3 an = abs(vWN);
          vec2 nuv = an.x > an.z ? vWPos.zy : vWPos.xy;
          if (an.y > an.x && an.y > an.z) nuv = vWPos.xz;
          float n1 = texture2D(uNoise, nuv*0.29).r; float n2 = texture2D(uNoise, nuv*1.7 + 0.37).g;
          float n3 = texture2D(uNoise, vec2(nuv.x*1.3, nuv.y*0.06)).b;
          float hRel = vWPos.y - vBaseY;
          float low = 1.0 - smoothstep(0.0, ${W.mossH.toFixed(3)}, hRel);
          float up = clamp(vWN.y, 0.0, 1.0);
          float m = smoothstep(0.5, 0.74, n1*0.62 + n2*0.38 + low*0.5 + up*${W.mossUp.toFixed(3)} - 0.28 + ${(W.mossAmount ?? 0).toFixed(3)});
          vec3 mossC = mix(vec3(0.05,0.10,0.025), vec3(0.17,0.27,0.06), n2);
          float damp = (1.0 - smoothstep(0.0, 1.2, hRel)) * ${W.damp.toFixed(3)} * (0.4 + n1);
          diffuseColor.rgb *= 1.0 - damp*0.5;
          diffuseColor.rgb *= 1.0 - ${W.stain.toFixed(3)} * smoothstep(0.55, 0.85, n3) * smoothstep(0.5, 3.0, hRel) * 0.55;
          diffuseColor.rgb = mix(diffuseColor.rgb, mossC, m * 0.88);
          gMoss = m;
          ${
            W.wet
              ? `{ float ds = abs(vWPos.z - streamZ(vWPos.x)); float hw = streamHalfW(vWPos.x);
                 gWet = (1.0 - smoothstep(hw+0.6, hw+2.6, ds)) * (1.0 - smoothstep(0.0, 0.7, vWPos.y - waterY(vWPos.x)));
                 diffuseColor.rgb *= 1.0 - gWet*0.42; }`
              : ""
          }
        }`
      );
      fs = fs.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.96, gMoss);
        roughnessFactor = mix(roughnessFactor, 0.16, gWet*(1.0-gMoss));`
      );
    }
    if (o.flat === false) fs = FIX_FACE(fs);
    shader.vertexShader = vs;
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => JSON.stringify(o, (k, v) => (k === "tex" ? undefined : v));
  return mat;
}

/* ----------------------------- construtores ----------------------------- */
export function pbrMaterial(
  name: string,
  cls: MaterialRecord["cls"],
  set: PBRSet,
  metersPerTile: number,
  opts: { normalScale?: number; roughness?: number; side?: THREE.Side; viewDist?: number; color?: number; vertexColors?: boolean } = {}
) {
  const m = new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normalMap,
    roughnessMap: set.roughnessMap,
    aoMap: set.aoMap,
    roughness: opts.roughness ?? 1,
    metalness: 0,
    side: opts.side ?? THREE.FrontSide,
    color: opts.color ?? 0xffffff,
    vertexColors: opts.vertexColors ?? false,
  });
  m.normalMap = set.normalMap;
  m.normalScale.set(opts.normalScale ?? 1, opts.normalScale ?? 1);
  m.name = name;
  MATERIAL_REGISTRY.push({ name, cls, material: m, set, metersPerTile, viewDist: opts.viewDist ?? 6 });
  return m;
}

/* ------------------------------ terreno ------------------------------- */
export function terrainMaterial(tex: { grass: PBRSet; dirt: PBRSet; mud: PBRSet; pebble: PBRSet; rock: PBRSet }) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  m.name = "terreno-splat";
  m.onBeforeCompile = (shader) => {
    shader.uniforms.tGrass = { value: tex.grass.map };
    shader.uniforms.tDirt = { value: tex.dirt.map };
    shader.uniforms.tMud = { value: tex.mud.map };
    shader.uniforms.tPebble = { value: tex.pebble.map };
    shader.uniforms.tRock = { value: tex.rock.map };
    shader.uniforms.tNoise = SHARED.uNoise;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 aSplat; attribute float aTint;
        varying vec4 vSplat; varying float vTint; varying vec3 vWPos; varying vec3 vWN;`
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vSplat = aSplat; vTint = aTint; vWPos = (modelMatrix*vec4(transformed,1.0)).xyz; vWN = normalize(mat3(modelMatrix)*objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D tGrass,tDirt,tMud,tPebble,tRock,tNoise;
        varying vec4 vSplat; varying float vTint; varying vec3 vWPos; varying vec3 vWN;
        ${STREAM_GLSL} ${PERTURB}
        float gH = 0.5;
        vec4 aT(sampler2D t, vec2 p, float s){
          vec4 a = texture2D(t, p*s);
          vec4 b = texture2D(t, mat2(0.8,0.6,-0.6,0.8)*p*s*0.37 + 17.3);
          float w = texture2D(tNoise, p*0.017).r;
          return mix(a, b, smoothstep(0.32, 0.68, w));
        }`
      )
      .replace(
        "#include <map_fragment>",
        `
        vec2 p = vWPos.xz;
        vec4 g = aT(tGrass, p, 0.5);
        vec4 d = aT(tDirt, p, 0.4);
        vec4 mu = aT(tMud, p, 0.4);
        vec4 pb = aT(tPebble, p, 0.62);
        vec4 hh = vSplat*1.25 + vec4(g.a, d.a, mu.a, pb.a)*0.5;
        float mx = max(max(hh.x,hh.y), max(hh.z,hh.w));
        vec4 w = max(hh - (mx - 0.3), 0.0); w /= (w.x+w.y+w.z+w.w);
        vec3 col = g.rgb*w.x + d.rgb*w.y + mu.rgb*w.z + pb.rgb*w.w;
        gH = dot(w, vec4(g.a, d.a, mu.a, pb.a));
        // rocha por inclinação (triplanar)
        vec3 tw = pow(abs(vWN), vec3(4.0)); tw /= (tw.x+tw.y+tw.z);
        vec4 rx = texture2D(tRock, vWPos.zy*0.33), ry = texture2D(tRock, vWPos.xz*0.31+0.3), rz = texture2D(tRock, vWPos.xy*0.35+0.6);
        vec4 rk = rx*tw.x + ry*tw.y + rz*tw.z;
        float rockW = smoothstep(0.80, 0.58, vWN.y);
        col = mix(col, rk.rgb, rockW); gH = mix(gH, rk.a, rockW);
        // variação macro (evita repetição)
        float mac = texture2D(tNoise, p*0.0125).g;
        float mac2 = texture2D(tNoise, p*0.047 + 0.5).r;
        col *= 0.78 + 0.5*mac;
        col *= mix(vec3(1.0), vec3(1.22,1.1,0.72), smoothstep(0.45,0.75,mac2)*w.x*0.7);
        col *= 0.88 + 0.25*vTint;
        // umidade perto do riacho
        float ds = abs(vWPos.z - streamZ(vWPos.x)); float hw = streamHalfW(vWPos.x);
        float wet = (1.0 - smoothstep(hw+0.4, hw+3.0, ds)) * (1.0 - smoothstep(0.0, 0.5, vWPos.y - waterY(vWPos.x)));
        col *= 1.0 - 0.38*wet;
        diffuseColor.rgb *= col * vec3(1.55, 1.5, 1.35);
        float gWetMud = w.z; float gWetAll = wet;
        `
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `float roughnessFactor = roughness;
         roughnessFactor = dot(w, vec4(0.92, 0.94, mix(0.22, 0.8, smoothstep(0.35,0.6,gH)), 0.5));
         roughnessFactor = mix(roughnessFactor, 0.9, rockW*0.5);
         roughnessFactor = mix(roughnessFactor, 0.2, gWetAll*0.8);`
      )
      .replace(
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
         normal = gPerturb(-vViewPosition, normal, vec2(dFdx(gH), dFdy(gH)) * 0.55);`
      );
  };
  return m;
}

/* ------------------------------- folhagem ------------------------------ */
export function foliageMaterial(map: THREE.Texture, opts: { alphaTest?: number; trans?: number; sway?: number; roughness?: number; tintDark?: number } = {}) {
  const m = new THREE.MeshStandardMaterial({
    map,
    side: THREE.DoubleSide,
    alphaTest: opts.alphaTest ?? 0.5,
    roughness: opts.roughness ?? 0.72,
    metalness: 0,
  });
  const sway = opts.sway ?? 1;
  const trans = opts.trans ?? 0.35;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED.uTime;
    shader.uniforms.uSunView = SHARED.uSunView;
    shader.uniforms.uSunColor = SHARED.uSunColor;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uTime; varying float vHgt;`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 ip = instanceMatrix[3].xyz;
          #else
            vec3 ip = vec3(0.0);
          #endif
          float ph = ip.x*0.37 + ip.z*0.53;
          float k = clamp(position.y*0.05, 0.0, 1.0);
          float w1 = sin(uTime*1.3 + ph + position.x*0.9 + position.z*0.7);
          float w2 = sin(uTime*2.7 + ph*1.7 + position.y*1.3 + position.x*2.1);
          transformed.x += (w1*0.07 + w2*0.03) * ${sway.toFixed(2)} * (0.25 + k*1.2);
          transformed.z += (w1*0.04 + w2*0.04) * ${sway.toFixed(2)} * (0.25 + k*1.2);
          vHgt = position.y;
        }`
      );
    shader.fragmentShader = FIX_FACE(shader.fragmentShader)
      .replace("#include <common>", `#include <common>\nuniform vec3 uSunView; uniform vec3 uSunColor; varying float vHgt;`)
      .replace(
        "#include <opaque_fragment>",
        `{
          vec3 V = normalize(vViewPosition);
          float back = pow(clamp(dot(-V, uSunView)*0.5+0.5, 0.0, 1.0), 3.0);
          float occl = clamp(0.25 + vHgt*0.04, 0.2, 1.0);
          outgoingLight += diffuseColor.rgb * uSunColor * back * ${trans.toFixed(2)} * occl * 0.5;
        }
        #include <opaque_fragment>`
      );
  };
  m.customProgramCacheKey = () => `fol${sway}${trans}`;
  MATERIAL_REGISTRY.push({ name: "folhagem", cls: "folha", material: m, metersPerTile: 1.2, viewDist: 8 });
  return m;
}

export function grassMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uTime;`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 ip = instanceMatrix[3].xyz;
          #else
            vec3 ip = vec3(0.0);
          #endif
          float hk = position.y * position.y;
          float ph = ip.x*0.31 + ip.z*0.47;
          transformed.x += (sin(uTime*1.7 + ph) * 0.06 + sin(uTime*3.1 + ph*2.3)*0.02) * hk * 2.0;
          transformed.z += (sin(uTime*1.3 + ph*1.3) * 0.04) * hk * 2.0;
        }`
      );
    shader.fragmentShader = FIX_FACE(shader.fragmentShader);
  };
  m.customProgramCacheKey = () => "grass";
  return m;
}
