import * as THREE from "three";
import { H, streamZ, streamHalfW, waterY } from "./terrain";
import { SHARED } from "./materials";
import { SUN_DIR } from "./sky";
import { waterNormalTexture } from "./textures";

/** reflexo planar (espelha a câmera em relação ao plano d'água) */
export class PlanarReflection {
  rt: THREE.WebGLRenderTarget;
  cam = new THREE.PerspectiveCamera();
  texMat = new THREE.Matrix4();
  planeY: number;
  private rot = new THREE.Matrix4();
  private view = new THREE.Vector3();
  private look = new THREE.Vector3();
  private target = new THREE.Vector3();
  private clip = new THREE.Vector4();
  private q = new THREE.Vector4();
  private plane = new THREE.Plane();
  private camPos = new THREE.Vector3();
  constructor(w: number, h: number, planeY: number) {
    this.planeY = planeY;
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, samples: 0 });
    this.rt.texture.generateMipmaps = false;
    this.rt.texture.minFilter = THREE.LinearFilter;
    this.cam.layers.set(0);
  }
  resize(w: number, h: number) {
    this.rt.setSize(w, h);
  }
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    camera.updateMatrixWorld();
    this.camPos.setFromMatrixPosition(camera.matrixWorld);
    const n = new THREE.Vector3(0, 1, 0);
    const rp = new THREE.Vector3(0, this.planeY, 0);
    this.view.subVectors(rp, this.camPos);
    if (this.view.dot(n) > 0) return;
    this.view.reflect(n).negate().add(rp);
    this.rot.extractRotation(camera.matrixWorld);
    this.look.set(0, 0, -1).applyMatrix4(this.rot).add(this.camPos);
    this.target.subVectors(rp, this.look).reflect(n).negate().add(rp);
    const c = this.cam;
    c.position.copy(this.view);
    c.up.set(0, 1, 0).applyMatrix4(this.rot).reflect(n);
    c.lookAt(this.target);
    c.far = camera.far;
    c.near = camera.near;
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);
    this.texMat.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.texMat.multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // plano de corte oblíquo
    this.plane.setFromNormalAndCoplanarPoint(n, rp).applyMatrix4(c.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const pm = c.projectionMatrix;
    this.q.x = (Math.sign(this.clip.x) + pm.elements[8]) / pm.elements[0];
    this.q.y = (Math.sign(this.clip.y) + pm.elements[9]) / pm.elements[5];
    this.q.z = -1;
    this.q.w = (1 + pm.elements[10]) / pm.elements[14];
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    pm.elements[2] = this.clip.x;
    pm.elements[6] = this.clip.y;
    pm.elements[10] = this.clip.z + 1 - 0.003;
    pm.elements[14] = this.clip.w;

    const vis = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    const prevAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const prevT = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(prevT);
    renderer.shadowMap.autoUpdate = prevAuto;
    hide.forEach((o, i) => (o.visible = vis[i]));
  }
}

export function createWater(refl: PlanarReflection, fogColor: THREE.Color, fogDensity: number) {
  // fita seguindo a curva do riacho
  const X0 = -62, X1 = 62, dx = 0.3;
  const cols = Math.round((X1 - X0) / dx) + 1;
  const rows = 34;
  const pos: number[] = [], depth: number[] = [], foam: number[] = [], slope: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < cols; i++) {
    const x = X0 + i * dx;
    const zc = streamZ(x), hw = streamHalfW(x) + 1.6;
    const wy = waterY(x);
    const sl = (waterY(x + 0.08) - waterY(x - 0.08)) / 0.16;
    for (let j = 0; j < rows; j++) {
      const t = j / (rows - 1);
      const z = zc + (t * 2 - 1) * hw;
      pos.push(x, wy, z);
      depth.push(wy - H(x, z));
      foam.push(THREE.MathUtils.smoothstep(Math.abs(sl), 0.06, 0.45));
      slope.push(sl);
      uv.push(x, z - zc);
    }
  }
  for (let i = 0; i < cols - 1; i++)
    for (let j = 0; j < rows - 1; j++) {
      const a = i * rows + j, b = a + 1, c = a + rows, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aDepth", new THREE.Float32BufferAttribute(depth, 1));
  g.setAttribute("aFoam", new THREE.Float32BufferAttribute(foam, 1));
  g.setAttribute("aSlope", new THREE.Float32BufferAttribute(slope, 1));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();

  const nTex = waterNormalTexture(256);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uTime: SHARED.uTime,
      tRefl: { value: refl.rt.texture },
      tNorm: { value: nTex },
      uTexMat: { value: refl.texMat },
      uSun: { value: SUN_DIR },
      uSunColor: SHARED.uSunColor,
      uFogColor: { value: fogColor },
      uFogDensity: { value: fogDensity },
      uReflOn: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aDepth; attribute float aFoam; attribute float aSlope;
      varying vec3 vW; varying float vDepth; varying float vFoam; varying float vSlope; varying vec2 vUv; varying float vDist;
      void main(){
        vec4 wp = modelMatrix*vec4(position,1.0);
        vW = wp.xyz; vDepth = aDepth; vFoam = aFoam; vSlope = aSlope; vUv = uv;
        vec4 mv = viewMatrix*wp; vDist = length(mv.xyz);
        gl_Position = projectionMatrix*mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform sampler2D tRefl; uniform sampler2D tNorm; uniform mat4 uTexMat;
      uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uFogColor; uniform float uFogDensity; uniform float uReflOn;
      varying vec3 vW; varying float vDepth; varying float vFoam; varying float vSlope; varying vec2 vUv; varying float vDist;
      float caustic(vec2 p){
        float t = uTime*0.35;
        vec2 a = texture2D(tNorm, p*0.21 + vec2(t*0.3, t*0.1)).xy*2.0-1.0;
        vec2 b = texture2D(tNorm, p*0.33 - vec2(t*0.2, -t*0.25) + a*0.12).xy*2.0-1.0;
        float c = 1.0 - abs(dot(a,b))*2.0;
        return pow(clamp(c,0.0,1.0), 5.0);
      }
      void main(){
        float speed = 0.55 + vFoam*2.4;
        vec2 f = vec2(-uTime*speed, 0.0);
        vec3 n1 = texture2D(tNorm, vUv*vec2(0.55,0.75) + f*0.55).xyz*2.0-1.0;
        vec3 n2 = texture2D(tNorm, vUv*vec2(1.45,1.9) + vec2(-uTime*speed*0.9, uTime*0.03) + 0.37).xyz*2.0-1.0;
        vec3 n3 = texture2D(tNorm, vUv*vec2(3.7,4.6) + vec2(-uTime*speed*1.4, -uTime*0.05) + 0.71).xyz*2.0-1.0;
        float amp = 0.5 + vFoam*1.8;
        vec2 nn = (n1.xy*0.7 + n2.xy*0.5 + n3.xy*0.28) * amp * 0.55;
        // turbulência em águas rasas (rochas)
        float shallow = 1.0 - smoothstep(0.0, 0.5, vDepth);
        nn *= 1.0 + shallow*0.9;
        vec3 N = normalize(vec3(-vSlope + nn.x, 1.0, nn.y));
        vec3 V = normalize(cameraPosition - vW);
        float ndv = max(dot(N, V), 0.0);
        float F = 0.02 + 0.98*pow(1.0 - ndv, 5.0);
        F = clamp(F, 0.02, 1.0);
        // reflexo planar com distorção
        vec4 rc = uTexMat*vec4(vW,1.0);
        vec2 ruv = rc.xy/rc.w + nn*0.035;
        vec3 refl = texture2D(tRefl, clamp(ruv, 0.001, 0.999)).rgb;
        // absorção + espalhamento
        float dep = max(vDepth, 0.0);
        float opac = 1.0 - exp(-dep*1.75);
        opac = max(opac, 0.07);
        vec3 shallowC = vec3(0.05, 0.17, 0.13);
        vec3 deepC = vec3(0.004, 0.06, 0.075);
        vec3 body = mix(shallowC, deepC, smoothstep(0.1, 1.15, dep));
        float sunL = clamp(dot(vec3(0.,1.,0.), uSun), 0.0, 1.0);
        body *= (0.45 + 1.5*sunL*0.9);
        vec3 col = refl*F + body*(1.0-F)*opac;
        float a = F + (1.0-F)*opac;
        // brilho especular do sol
        vec3 Hh = normalize(uSun + V);
        float spec = pow(max(dot(N, Hh), 0.0), 900.0)*14.0 + pow(max(dot(N,Hh),0.0), 120.0)*0.5;
        col += uSunColor*spec*F*2.0 * (1.0 - 0.5*shallow);
        a = clamp(a + spec*0.1, 0.0, 1.0);
        // cáusticas no leito (luz refratada)
        float cs = caustic(vW.xz)*0.8 + caustic(vW.xz*1.7+3.0)*0.5;
        col += uSunColor*cs*0.38*(1.0 - smoothstep(0.1, 1.0, dep))*(1.0-opac*0.4)*smoothstep(0.02,0.2,dep);
        // partículas em suspensão (brilhos)
        float sp = texture2D(tNorm, vUv*7.0 + vec2(-uTime*0.25, uTime*0.03)).a;
        float sparkle = smoothstep(0.78, 0.84, sp) * step(0.2, dep) * (1.0 - smoothstep(0.5, 1.2, dep));
        col += uSunColor*sparkle*0.08;
        // espuma: quedas, turbulência ao redor de pedras e margens
        float fn = texture2D(tNorm, vUv*vec2(1.2,1.6) + vec2(-uTime*speed*0.8, 0.0)).a;
        float fn2 = texture2D(tNorm, vUv*vec2(3.1,3.7) + vec2(-uTime*speed*1.1, 0.4)).a;
        float edge = (1.0 - smoothstep(0.0, 0.16, vDepth)) * smoothstep(0.0, 0.03, vDepth);
        float foam = smoothstep(0.52, 0.78, fn*0.6 + fn2*0.5 + vFoam*0.65 + edge*0.4 - 0.1) * (vFoam*0.95 + edge*0.55 + shallow*0.06);
        vec3 foamC = vec3(0.82, 0.86, 0.88) * (0.35 + 0.9*sunL);
        col = mix(col, foamC*a, foam);
        a = max(a, foam*0.92);
        // transparência nas margens
        float shore = smoothstep(0.0, 0.035, vDepth);
        col *= shore; a *= shore;
        // névoa
        float ff = 1.0 - exp(-pow(uFogDensity*vDist, 2.0));
        col = mix(col, uFogColor*a, ff);
        gl_FragColor = vec4(col, a);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "agua-riacho";
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return { mesh, mat };
}
