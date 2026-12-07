import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

import * as TX from "./textures";
import { SHARED, MATERIAL_REGISTRY, pbrMaterial, patchMaterial, terrainMaterial, foliageMaterial } from "./materials";
import { H, HOUSE, HOUSE_GROUND, buildNearTerrain, buildFarTerrain, houseLocal, waterY } from "./terrain";
import { createSky, bakeEnvironment, farTerrainMaterial, SUN_DIR, HORIZON } from "./sky";
import { buildHouse } from "./house";
import { createForest } from "./forest";
import { createGrass, createFlowers, createLitter, createRocks } from "./flora";
import { createFences, createGarden, createProps, createHens, createPuddles, createContactShadows } from "./farm";
import { createWater, PlanarReflection } from "./water";
import { AuditAgent } from "./audit";
import { REGISTRY } from "./layout";

export type Mode = "caminhar" | "voo" | "cinema";
export type Quality = "alta" | "media" | "baixa";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const FOG_DENSITY = 0.0027;

export interface WorldHandle {
  audit: AuditAgent;
  setMode(m: Mode): void;
  setQuality(q: Quality): void;
  toggle(k: "rays" | "reflect" | "grass" | "bloom", v: boolean): void;
  info(): { fps: number; tris: number; calls: number; mode: Mode };
  reaudit(): void;
  pause(v: boolean): void;
  snap(): string;
  dispose(): void;
  setView(x: number, z: number, yaw: number, pitch: number, eye?: number): void;
  stats: Record<string, number>;
}

export async function createWorld(host: HTMLElement, onProgress: (p: number, msg: string) => void): Promise<WorldHandle> {
  const t0 = performance.now();
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "none";
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(HORIZON.getHex(), FOG_DENSITY);
  (scene.fog as THREE.FogExp2).color.copy(HORIZON);
  const camera = new THREE.PerspectiveCamera(58, host.clientWidth / host.clientHeight, 0.15, 4000);
  camera.layers.enable(1);

  SHARED.uNoise.value = TX.noiseTexture(256);

  /* ---------------- texturas PBR ---------------- */
  const steps: [string, () => any][] = [
    ["pedra antiga", TX.stoneTexture], ["tijolo envelhecido", TX.brickTexture], ["argamassa", TX.mortarTexture], ["telha cerâmica", TX.roofTileTexture],
    ["madeira desgastada", () => TX.woodTexture(0)], ["madeira acinzentada", () => TX.woodTexture(1)],
    ["casca de carvalho", () => TX.barkTexture("oak")], ["casca de pinheiro", () => TX.barkTexture("pine")], ["casca de bétula", () => TX.barkTexture("birch")], ["casca ancestral", () => TX.barkTexture("ancient")],
    ["grama", TX.grassGroundTexture], ["terra", TX.dirtGroundTexture], ["lama", TX.mudTexture], ["cascalho molhado", TX.pebbleTexture], ["rocha molhada", TX.rockTexture], ["terra arada", TX.tilledSoilTexture],
  ];
  const T: any[] = [];
  for (let i = 0; i < steps.length; i++) {
    onProgress((i / steps.length) * 0.4, `Gerando material PBR: ${steps[i][0]}`);
    await tick();
    T.push(steps[i][1]());
  }
  const [stoneT, brickT, mortarT, tileT, wood0, wood1, barkOak, barkPine, barkBirch, barkAncient, grassT, dirtT, mudT, pebbleT, rockT, tilledT] = T as TX.PBRSet[];
  onProgress(0.42, "Folhagem e vegetação");
  await tick();
  const leaf = {
    oak: TX.leafTexture("oak"), broad: TX.leafTexture("broad"), birch: TX.leafTexture("birch"), pine: TX.leafTexture("pine"), fir: TX.leafTexture("fir"),
    fern: TX.leafTexture("fern"), fallen: TX.leafTexture("fallen"), shrub: TX.leafTexture("shrub"),
  };

  /* ---------------- materiais ---------------- */
  const GY = HOUSE_GROUND;
  const wx = (set: TX.PBRSet, name: string, along: 0 | 1 | 2, extra: any = {}) => {
    const m = pbrMaterial(name, "madeira", set, 0.9, { normalScale: 1.1, viewDist: 3.5 });
    patchMaterial(m, { boxUV: { metersPerTile: 0.9, along }, weather: { mossH: 0.6, mossUp: 0.0, damp: 0.7, stain: 0.35, baseY: GY, ...extra } });
    return m;
  };
  const stoneMat = pbrMaterial("pedra-parede", "pedra", stoneT, 0.9, { normalScale: 1.15, viewDist: 4 });
  patchMaterial(stoneMat, { boxUV: { metersPerTile: 0.9 }, weather: { mossH: 1.2, mossUp: 0.12, damp: 0.9, stain: 0.7, baseY: GY } });
  const stoneBaseMat = pbrMaterial("pedra-base", "pedra", stoneT, 0.9, { normalScale: 1.2, viewDist: 4 });
  patchMaterial(stoneBaseMat, { boxUV: { metersPerTile: 1.1 }, weather: { mossH: 1.8, mossUp: 0.2, damp: 1.0, stain: 0.2, baseY: GY, mossAmount: 0.1 } });
  const brickMat = pbrMaterial("tijolo-parede", "tijolo", brickT, 0.7, { normalScale: 1.1, viewDist: 4 });
  patchMaterial(brickMat, { boxUV: { metersPerTile: 0.7 }, weather: { mossH: 1.0, mossUp: 0.1, damp: 0.9, stain: 0.6, baseY: GY } });
  const mortarMat = pbrMaterial("argamassa-parede", "argamassa", mortarT, 0.6, { normalScale: 1.3, viewDist: 4 });
  patchMaterial(mortarMat, { boxUV: { metersPerTile: 0.6 }, weather: { mossH: 1.2, mossUp: 0.1, damp: 1.0, stain: 0.8, baseY: GY } });
  [stoneMat, stoneBaseMat, brickMat].forEach((m) => (m as THREE.MeshStandardMaterial).color.setScalar(1.55));
  mortarMat.color.setScalar(1.5);
  const tileMat = pbrMaterial("telha", "telha", tileT, 0.8, { normalScale: 1.0, viewDist: 8 });
  patchMaterial(tileMat, { boxUV: { metersPerTile: 0.8, along: 2 } });
  const woodX = wx(wood0, "madeira-x", 0), woodY = wx(wood0, "madeira-y", 1), woodZ = wx(wood0, "madeira-z", 2), woodDark = wx(wood1, "madeira-escura", 0);
  const iron = new THREE.MeshStandardMaterial({ color: 0x2a2826, metalness: 0.85, roughness: 0.55 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9db4bc, roughness: 0.03, metalness: 0.0, transparent: true, opacity: 0.32, envMapIntensity: 2.0 });
  const interior = new THREE.MeshStandardMaterial({ color: 0x241a12, roughness: 1, side: THREE.BackSide, emissive: 0x3a2008, emissiveIntensity: 0.5 });
  const fenceWood = (set: TX.PBRSet, name: string, along: 0 | 1 | 2) => {
    const m = pbrMaterial(name, "madeira", set, 0.9, { normalScale: 1.2, viewDist: 3 });
    patchMaterial(m, { boxUV: { metersPerTile: 0.9, along }, weather: { mossH: 0.25, mossUp: 0.0, damp: 0.5, stain: 0.0, instanceBase: true, mossAmount: -0.2 } });
    return m;
  };
  const fenceY = fenceWood(wood1, "cerca-poste", 1), fenceX = fenceWood(wood1, "cerca-travessa", 0);
  const barkMat = (set: TX.PBRSet, name: string, mpt: number, moss = 0.12) => {
    const m = pbrMaterial(name, "casca", set, mpt, { normalScale: 1.3, vertexColors: true, viewDist: 3 });
    patchMaterial(m, { weather: { mossH: 1.4, mossUp: 0.05, damp: 0.5, stain: 0, instanceBase: true, mossAmount: moss } });
    return m;
  };
  const bark = { oak: barkMat(barkOak, "casca-carvalho", 1.4), pine: barkMat(barkPine, "casca-pinheiro", 1.6, 0.05), birch: barkMat(barkBirch, "casca-betula", 1.4, 0.0), ancient: barkMat(barkAncient, "casca-ancestral", 1.8, 0.25) };
  const foliage = {
    spruce: foliageMaterial(leaf.fir, { trans: 0.25, sway: 0.7, alphaTest: 0.3 }), pine: foliageMaterial(leaf.pine, { trans: 0.3, sway: 0.8, alphaTest: 0.3 }), oak: foliageMaterial(leaf.oak, { trans: 0.45, sway: 1.0 }),
    beech: foliageMaterial(leaf.broad, { trans: 0.45, sway: 1.0 }), birch: foliageMaterial(leaf.birch, { trans: 0.5, sway: 1.3 }), ancient: foliageMaterial(leaf.oak, { trans: 0.45, sway: 0.8 }),
    shrub: foliageMaterial(leaf.shrub, { trans: 0.3, sway: 0.9 }), fern: foliageMaterial(leaf.fern, { trans: 0.35, sway: 0.7, alphaTest: 0.4 }),
  };
  const farMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  const rockMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0 });
  patchMaterial(rockMat, { triplanar: { tex: rockT.map, metersPerTile: 2.2, bump: 0.8 }, weather: { mossH: 0.5, mossUp: 0.75, damp: 0.5, stain: 0, instanceBase: true, wet: true, mossAmount: 0.0 } });
  MATERIAL_REGISTRY.push({ name: "rocha-triplanar", cls: "rocha", material: rockMat, set: rockT, metersPerTile: 2.2, viewDist: 3 });
  const soilMat = pbrMaterial("terra-arada", "terra", tilledT, 1.6, { normalScale: 1.4, vertexColors: true, viewDist: 2.5 });
  const terrMat = terrainMaterial({ grass: grassT, dirt: dirtT, mud: mudT, pebble: pebbleT, rock: rockT });
  [["grama-solo", "grama", grassT, 2, 2.5], ["terra-exposta", "terra", dirtT, 2.5, 3], ["lama", "lama", mudT, 2.5, 3], ["cascalho", "cascalho", pebbleT, 1.6, 3]].forEach(([n, c, s, m, d]) =>
    MATERIAL_REGISTRY.push({ name: n as string, cls: c as any, material: terrMat, set: s as TX.PBRSet, metersPerTile: m as number, viewDist: d as number })
  );

  /* ---------------- céu e luz ---------------- */
  onProgress(0.5, "Céu atmosférico e iluminação global");
  await tick();
  const sky = createSky();
  scene.add(sky.mesh);
  scene.environment = bakeEnvironment(renderer, sky);
  scene.environmentIntensity = 1.0;
  const sun = new THREE.DirectionalLight(0xffdcae, 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera;
  sc.left = -58; sc.right = 58; sc.top = 58; sc.bottom = -58; sc.near = 1; sc.far = 320;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.06;
  sun.shadow.radius = 2.2;
  scene.add(sun, sun.target);
  SHARED.uSunColor.value.set(0xffd9a8).multiplyScalar(1.1);

  /* ---------------- terreno ---------------- */
  onProgress(0.55, "Modelando terreno, riacho e montanhas");
  await tick();
  const nearT = new THREE.Mesh(buildNearTerrain(), terrMat);
  nearT.receiveShadow = true;
  nearT.name = "terreno-proximo";
  const farT = new THREE.Mesh(buildFarTerrain(), farTerrainMaterial());
  farT.name = "montanhas";
  scene.add(nearT, farT);

  /* ---------------- casa ---------------- */
  onProgress(0.6, "Construindo a casa: pedra por pedra, telha por telha");
  await tick();
  const house = buildHouse({ stone: stoneMat, brick: brickMat, mortar: mortarMat, tile: tileMat, woodX, woodY, woodZ, woodDark, iron, glass, interior, leaf: foliage.shrub, stoneBase: stoneBaseMat });
  house.group.position.set(HOUSE.x, GY, HOUSE.z);
  house.group.rotation.y = HOUSE.rotY;
  scene.add(house.group);

  /* ---------------- floresta ---------------- */
  onProgress(0.68, "Plantando a floresta (espécies, raízes, galhos e folhas)");
  await tick();
  const forest = createForest({ bark, foliage, stem: bark.oak, far: farMat });
  forest.meshes.forEach((m) => scene.add(m));

  onProgress(0.78, "Pasto, flores, folhas caídas e pedras");
  await tick();
  const grass = createGrass(30000);
  grass.meshes.forEach((m) => scene.add(m));
  const flowers = createFlowers(2200);
  flowers.meshes.forEach((m) => scene.add(m));
  const litter = createLitter(leaf.fallen, 4200);
  litter.meshes.forEach((m) => scene.add(m));
  const rocks = createRocks(rockMat);
  rocks.meshes.forEach((m) => scene.add(m));

  onProgress(0.85, "Cercas, horta, galinhas e detalhes");
  await tick();
  const fences = createFences({ woodY: fenceY, woodX: fenceX });
  scene.add(fences.group);
  const garden = createGarden({ soil: soilMat, woodX: fenceX, woodZ: woodZ, foliageFern: foliage.fern, foliageShrub: foliage.shrub, rock: rockMat });
  scene.add(garden.group);
  const props = createProps({ woodX: woodX, woodY: woodY, iron, bark: bark.pine });
  scene.add(props.group);
  const hens = createHens();
  scene.add(hens.group);
  scene.add(createPuddles().group);

  /* ---------------- água ---------------- */
  onProgress(0.9, "Água cristalina: reflexos, refração e cáusticas");
  await tick();
  const refl = new PlanarReflection(Math.floor(host.clientWidth * 0.5), Math.floor(host.clientHeight * 0.5), -0.5);
  const water = createWater(refl, HORIZON, FOG_DENSITY);
  scene.add(water.mesh);

  /* ---------------- agente de auditoria ---------------- */
  onProgress(0.94, "Agente de auditoria analisando texturas e geometria");
  await tick();
  const audit = new AuditAgent({
    renderer, camera, materials: MATERIAL_REGISTRY, fences, blocks: house.info.blocks,
    openings: house.info.openings.map((o) => ({ u0: o.u0, u1: o.u1, y0: o.y0, y1: o.y1, id: o.id })), scene,
  });
  audit.runFull(forest.variants as any);
  const contact = createContactShadows();
  scene.add(contact);

  /* ---------------- partículas de poeira/pólen no feixe de sol ---------------- */
  const NP = 900;
  const pg = new THREE.BufferGeometry();
  const pp = new Float32Array(NP * 3);
  const ps = new Float32Array(NP);
  for (let i = 0; i < NP; i++) { pp[i * 3] = Math.random() * 60; pp[i * 3 + 1] = Math.random() * 14; pp[i * 3 + 2] = Math.random() * 60; ps[i] = Math.random(); }
  pg.setAttribute("position", new THREE.BufferAttribute(pp, 3));
  pg.setAttribute("aSeed", new THREE.BufferAttribute(ps, 1));
  const motes = new THREE.Points(pg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: SHARED.uTime, uSun: { value: SUN_DIR }, uPix: { value: 1 } },
    vertexShader: `uniform float uTime; uniform float uPix; uniform vec3 uSun; attribute float aSeed; varying float vA; varying float vS;
      void main(){ vec3 R = vec3(30.0, 7.0, 30.0);
        vec3 p = position + vec3(sin(uTime*0.2+aSeed*30.0)*1.5, uTime*0.05*(0.5+aSeed), cos(uTime*0.17+aSeed*20.0)*1.5);
        vec3 rel = mod(p - cameraPosition + R*vec3(1.,0.5,1.), R*2.0*vec3(1.,0.5,1.)) - R*vec3(1.,0.5,1.);
        vec3 wp = cameraPosition + rel; wp.y = max(wp.y, 0.3) ;
        vec4 mv = viewMatrix*vec4(wp,1.0); gl_Position = projectionMatrix*mv;
        float d = -mv.z; gl_PointSize = clamp(uPix*(2.0+aSeed*2.0)*18.0/max(d,1.0), 1.0, 4.0);
        vec3 dir = normalize(wp - cameraPosition); vA = (0.25+0.75*pow(max(dot(dir, uSun),0.0), 2.5)) * (0.35+0.65*sin(uTime*1.3+aSeed*50.0)*0.5+0.5) * smoothstep(60.0, 8.0, d); vS = aSeed; }`,
    fragmentShader: `varying float vA; varying float vS; void main(){ vec2 c = gl_PointCoord-0.5; float a = smoothstep(0.5,0.0,length(c)); gl_FragColor = vec4(vec3(1.0,0.85,0.6)*1.4, a*vA*0.3); }`,
  }));
  motes.frustumCulled = false;
  motes.layers.set(1);
  scene.add(motes);


  /* ---------------- feixes de luz volumétricos atravessando as copas ---------------- */
  {
    const c = document.createElement("canvas");
    c.width = 64; c.height = 256;
    const g = c.getContext("2d")!;
    const lg = g.createLinearGradient(0, 0, 64, 0);
    lg.addColorStop(0, "rgba(255,255,255,0)"); lg.addColorStop(0.5, "rgba(255,255,255,1)"); lg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = lg; g.fillRect(0, 0, 64, 256);
    g.globalCompositeOperation = "destination-in";
    const vg = g.createLinearGradient(0, 0, 0, 256);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(0.12, "rgba(0,0,0,1)"); vg.addColorStop(0.7, "rgba(0,0,0,0.7)"); vg.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = vg; g.fillRect(0, 0, 64, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.0, 0.78, 0.45).multiplyScalar(0.11), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const dirL = SUN_DIR.clone().negate();
    const qd = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirL.clone().negate());
    const rngS = (i: number) => { const x = Math.sin(i * 91.7) * 43758.5; return x - Math.floor(x); };
    for (let i = 0; i < 12; i++) {
      const P = new THREE.Vector3(-34 + rngS(i) * 30, 17 + rngS(i + 40) * 8, -34 + rngS(i + 80) * 42);
      const len = 32 + rngS(i + 5) * 10, wid = 1.8 + rngS(i + 9) * 3.8;
      for (const rot of [0, Math.PI / 2]) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(wid, len), mat);
        m.position.copy(P).addScaledVector(dirL, len * 0.5);
        m.quaternion.copy(qd).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot));
        m.renderOrder = 8;
        m.name = "feixe-de-luz";
        scene.add(m);
      }
    }
  }

  /* ---------------- pós-processamento ---------------- */
  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size);
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.28, 0.7, 1.4);
  composer.addPass(bloom);
  const rays = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uSunPos: { value: new THREE.Vector2(0.2, 0.8) }, uVis: { value: 0 }, uStrength: { value: 0.55 }, uAspect: { value: 1 }, uColor: { value: new THREE.Color(1.0, 0.82, 0.55) } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uSunPos; uniform float uVis; uniform float uStrength; uniform vec3 uColor; varying vec2 vUv;
      float luma(vec3 c){ return dot(c, vec3(0.2126,0.7152,0.0722)); }
      void main(){
        vec4 base = texture2D(tDiffuse, vUv);
        vec3 col = base.rgb;
        if (uVis > 0.001) {
          vec2 d = (vUv - uSunPos);
          float dist = length(d);
          vec2 stepv = d / 56.0 * 0.92;
          vec2 uv = vUv; float w = 1.0; float acc = 0.0;
          float jitter = fract(sin(dot(vUv, vec2(12.9898,78.233)))*43758.5453);
          uv -= stepv*jitter;
          for (int i = 0; i < 56; i++) {
            uv -= stepv;
            vec3 s = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
            float m = smoothstep(0.55, 1.5, luma(s));
            acc += m * w;
            w *= 0.972;
          }
          acc /= 56.0;
          float fall = exp(-dist*1.35);
          col += uColor * acc * uStrength * uVis * fall * 2.2;
        }
        gl_FragColor = vec4(col, base.a);
      }`,
  });
  composer.addPass(rays);
  composer.addPass(new OutputPass());
  const finish = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: SHARED.uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; varying vec2 vUv;
      void main(){
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        float l = dot(c, vec3(0.299,0.587,0.114));
        c = mix(vec3(l), c, 0.9);                       // saturação contida
        c = mix(c*vec3(0.97,1.0,1.04), c*vec3(1.04,1.0,0.95), smoothstep(0.2,0.8,l)); // split-tone sutil
        c = (c - 0.5)*1.05 + 0.5;
        vec2 q = vUv - 0.5; float v = 1.0 - dot(q,q)*0.9; c *= clamp(v, 0.0, 1.0);
        float g = fract(sin(dot(vUv*vec2(1920.,1080.) + fract(uTime)*100.0, vec2(12.9898,78.233)))*43758.5453);
        c += (g-0.5)*0.022;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  composer.addPass(finish);

  /* ---------------- câmera / controles ---------------- */
  let mode: Mode = "caminhar";
  const st = { x: -1, z: 11.5, yaw: -0.36, pitch: 0.05, y: 0, vy: 0, eye: 1.7 };
  st.y = H(st.x, st.z) + st.eye;
  const keys = new Set<string>();
  let dragging = false, lx = 0, ly = 0;
  const colliders = new Map<string, { x: number; z: number; r: number }[]>();
  const ck = (x: number, z: number) => `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
  for (const r of REGISTRY) {
    if (r.scale.x < 0.001) continue;
    if (r.type === "tree" || (r.type === "rock" && r.r > 0.45)) {
      const k = ck(r.x, r.z);
      (colliders.get(k) ?? colliders.set(k, []).get(k)!).push({ x: r.x, z: r.z, r: r.type === "tree" ? r.r * 1.05 + 0.2 : r.r * 0.8 });
    }
  }
  const collide = (x: number, z: number) => {
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const c of colliders.get(`${Math.floor(x / 8) + i},${Math.floor(z / 8) + j}`) ?? []) {
          const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), m = c.r + 0.3;
          if (d < m && d > 0.001) { x = c.x + (dx / d) * m; z = c.z + (dz / d) * m; }
        }
    // casa (paredes)
    const l = houseLocal(x, z);
    const hx = 4.5 + 0.45, hz = 3.0 + 0.45;
    if (Math.abs(l.x) < hx && l.z > -hz && l.z < hz) {
      const px = hx - Math.abs(l.x), pz = Math.min(l.z + hz, hz - l.z);
      const c = Math.cos(HOUSE.rotY), s = Math.sin(HOUSE.rotY);
      let nx = l.x, nz = l.z;
      if (px < pz) nx = Math.sign(l.x || 1) * hx; else nz = l.z > 0 ? hz : -hz;
      x = HOUSE.x + nx * c + nz * s; z = HOUSE.z - nx * s + nz * c;
    }
    return { x, z };
  };
  const dom = renderer.domElement;
  const onDown = (e: PointerEvent) => { dragging = true; lx = e.clientX; ly = e.clientY; dom.setPointerCapture(e.pointerId); };
  const onUp = (e: PointerEvent) => { dragging = false; try { dom.releasePointerCapture(e.pointerId); } catch { /* */ } };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    st.yaw -= (e.clientX - lx) * 0.0032;
    st.pitch = Math.max(-1.3, Math.min(1.3, st.pitch - (e.clientY - ly) * 0.0032));
    lx = e.clientX; ly = e.clientY;
  };
  const onKey = (e: KeyboardEvent, down: boolean) => {
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift", "q", "e"].includes(k)) {
      down ? keys.add(k) : keys.delete(k);
      if (k.startsWith("arrow")) e.preventDefault();
    }
  };
  const kd = (e: KeyboardEvent) => onKey(e, true), ku = (e: KeyboardEvent) => onKey(e, false);
  dom.addEventListener("pointerdown", onDown);
  dom.addEventListener("pointerup", onUp);
  dom.addEventListener("pointermove", onMove);
  window.addEventListener("keydown", kd);
  window.addEventListener("keyup", ku);
  const wheel = (e: WheelEvent) => { camera.fov = Math.max(28, Math.min(80, camera.fov + e.deltaY * 0.02)); camera.updateProjectionMatrix(); };
  dom.addEventListener("wheel", wheel, { passive: true });

  let cinemaT = 0;
  const cinemaPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-8, 0, 24), new THREE.Vector3(-2, 0, 16), new THREE.Vector3(6, 0, 12), new THREE.Vector3(12, 0, 8), new THREE.Vector3(20, 0, 16), new THREE.Vector3(10, 0, 22), new THREE.Vector3(-4, 0, 6), new THREE.Vector3(-12, 0, -4), new THREE.Vector3(-12, 0, 16),
  ], true);

  /* ---------------- laço ---------------- */
  const q = { wantRefl: true, wantRays: true, wantGrass: true, wantBloom: true, quality: "alta" as Quality };
  const clock = new THREE.Clock();
  let raf = 0, fpsAcc = 0, fpsN = 0, fps = 60;
  const fwd = new THREE.Vector3(), tmp = new THREE.Vector3();
  const camQ = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const sunProj = new THREE.Vector3();

  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const f = q.quality === "alta" ? 0.5 : 0.35;
    refl.resize(Math.floor(w * f), Math.floor(h * f));
    (motes.material as THREE.ShaderMaterial).uniforms.uPix.value = renderer.getPixelRatio();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  let paused = false;
  const step = () => {
    const dt = Math.min(0.05, clock.getDelta());
    const t = clock.elapsedTime;
    SHARED.uTime.value = t;
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }

    // movimento
    const run = keys.has("shift") ? 2.6 : 1;
    const sp = (mode === "voo" ? 10 : 3.0) * run * dt;
    const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
    let mx = 0, mz = 0;
    if (mode !== "cinema") {
      if (keys.has("w") || keys.has("arrowup")) { mx += fx; mz += fz; }
      if (keys.has("s") || keys.has("arrowdown")) { mx -= fx; mz -= fz; }
      if (keys.has("a") || keys.has("arrowleft")) { mx += fz; mz -= fx; }
      if (keys.has("d") || keys.has("arrowright")) { mx -= fz; mz += fx; }
      const l = Math.hypot(mx, mz);
      if (l > 0) {
        let nx = st.x + (mx / l) * sp, nz = st.z + (mz / l) * sp;
        if (mode === "caminhar") { const c = collide(nx, nz); nx = c.x; nz = c.z; }
        st.x = Math.max(-62, Math.min(62, nx)); st.z = Math.max(-30, Math.min(66, nz));
      }
      if (mode === "voo") {
        if (keys.has("e")) st.eye += 6 * dt * run;
        if (keys.has("q")) st.eye -= 6 * dt * run;
        st.eye = Math.max(1.0, Math.min(60, st.eye));
      }
      const g = H(st.x, st.z);
      const wl = waterY(st.x);
      const bed = g;
      const eyeTarget = mode === "voo" ? Math.max(g + st.eye, wl + 0.6) : Math.max(bed, 0) + 1.7 + (bed < wl ? 0 : 0);
      st.y += (eyeTarget - st.y) * Math.min(1, dt * (mode === "voo" ? 4 : 9));
    } else {
      cinemaT += dt * 0.012;
      const p = cinemaPath.getPointAt(cinemaT % 1);
      const p2 = cinemaPath.getPointAt((cinemaT + 0.02) % 1);
      st.x = p.x; st.z = p.z;
      st.y = H(p.x, p.z) + 1.8 + Math.sin(t * 0.2) * 0.1;
      const target = new THREE.Vector3(HOUSE.x - 2 + Math.sin(t * 0.05) * 6, st.y + 1.2, HOUSE.z + 2);
      st.yaw = Math.atan2(-(target.x - st.x), -(target.z - st.z));
      st.pitch = Math.atan2(target.y - st.y, Math.hypot(target.x - st.x, target.z - st.z)) * 0.8 + 0.05;
      void p2;
    }
    camera.position.set(st.x, st.y, st.z);
    euler.set(st.pitch, st.yaw, 0);
    camQ.setFromEuler(euler);
    camera.quaternion.copy(camQ);
    camera.updateMatrixWorld(true);

    // sol: sombra acompanha o jogador, alinhada ao grid de texels
    const snap = 2.0;
    const tx = Math.round(st.x / snap) * snap, tz = Math.round(st.z / snap) * snap;
    sun.target.position.set(tx, 0, tz);
    sun.position.set(tx + SUN_DIR.x * 140, SUN_DIR.y * 140, tz + SUN_DIR.z * 140);
    sun.target.updateMatrixWorld();
    SHARED.uSunView.value.copy(SUN_DIR).transformDirection(camera.matrixWorldInverse);
    sky.mesh.position.copy(camera.position);
    motes.visible = true;

    hens.update(dt, t);
    audit.step(dt);

    // raios de luz
    camera.getWorldDirection(fwd);
    const vis = THREE.MathUtils.smoothstep(fwd.dot(SUN_DIR), -0.1, 0.45);
    sunProj.copy(camera.position).addScaledVector(SUN_DIR, 1000).project(camera);
    rays.uniforms.uSunPos.value.set(sunProj.x * 0.5 + 0.5, sunProj.y * 0.5 + 0.5);
    rays.uniforms.uVis.value = q.wantRays ? vis : 0;
    rays.enabled = q.wantRays;
    bloom.enabled = q.wantBloom;

    // reflexo planar
    renderer.shadowMap.needsUpdate = false;
    if (q.wantRefl && sun.shadow.map && camera.position.y > -0.5) {
      refl.update(renderer, scene, camera, [water.mesh]);
      water.mat.uniforms.uReflOn.value = 1;
    }
    renderer.shadowMap.needsUpdate = true;
    camera.layers.enable(1);
    composer.render();
    void tmp;
  };
  const frame = () => {
    raf = requestAnimationFrame(frame);
    if (!paused) step();
  };
  frame();

  const setQuality = (lv: Quality) => {
    q.quality = lv;
    const pr = lv === "alta" ? Math.min(window.devicePixelRatio || 1, 1.5) : lv === "media" ? 1 : 0.75;
    renderer.setPixelRatio(pr);
    const sz = lv === "alta" ? 4096 : lv === "media" ? 2048 : 1024;
    sun.shadow.mapSize.set(sz, sz);
    sun.shadow.map?.dispose();
    (sun.shadow as any).map = null;
    bloom.enabled = lv !== "baixa";
    q.wantBloom = lv !== "baixa";
    q.wantRefl = lv !== "baixa";
    resize();
    composer.setPixelRatio(pr);
  };

  onProgress(1, "Pronto");
  const handle: WorldHandle = {
    audit,
    setMode: (m) => { mode = m; if (m === "voo") st.eye = Math.max(st.eye, 4); if (m === "caminhar") st.y = H(st.x, st.z) + 1.7; },
    setQuality,
    toggle: (k, v) => {
      if (k === "rays") q.wantRays = v;
      if (k === "reflect") q.wantRefl = v;
      if (k === "bloom") q.wantBloom = v;
      if (k === "grass") { camera.layers.set(0); if (v) camera.layers.enable(1); q.wantGrass = v; }
    },
    info: () => ({ fps, tris: renderer.info.render.triangles, calls: renderer.info.render.calls, mode }),
    reaudit: () => audit.runFull(forest.variants as any),
    pause: (v) => { paused = v; },
    snap: () => { step(); return renderer.domElement.toDataURL("image/jpeg", 0.92); },
    dispose: () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      dom.removeEventListener("pointerdown", onDown);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      renderer.dispose();
      host.removeChild(dom);
    },
    setView: (x, z, yaw, pitch, eye = 1.7) => { st.x = x; st.z = z; st.yaw = yaw; st.pitch = pitch; st.eye = eye; st.y = H(x, z) + eye; },
    stats: {
      arvores: forest.stats.trees, arbustos: forest.stats.shrubs, samambaias: forest.stats.ferns, arvoresDistantes: forest.stats.farTrees, tufosDeGrama: grass.count, flores: flowers.count,
      folhasCaidas: litter.count, pedras: rocks.count, blocosDaCasa: house.info.stoneCount + house.info.brickCount, telhas: house.info.tilesCount, tempoDeCarga: Math.round(performance.now() - t0),
    },
  };
  (handle as any)._scene = scene;
  (window as any).__world = handle;
  return handle;
}
