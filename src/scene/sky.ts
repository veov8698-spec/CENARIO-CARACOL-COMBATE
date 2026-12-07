import * as THREE from "three";
import { SHARED } from "./materials";

export const SUN_DIR = new THREE.Vector3(-0.7, 0.45, 0.45).normalize();
export const HORIZON = new THREE.Color().setRGB(0.50, 0.60, 0.70); // linear — também usado na névoa
export const ZENITH = new THREE.Color().setRGB(0.08, 0.26, 0.62);

const NOISE_GLSL = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm5(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*vn(p); p=p*2.03+vec2(7.1,3.7); a*=.5; } return s; }
`;

export function createSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: {
      uSun: { value: SUN_DIR },
      uTime: SHARED.uTime,
      uHorizon: { value: HORIZON },
      uZenith: { value: ZENITH },
      uDisc: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir; uniform vec3 uSun; uniform float uTime; uniform vec3 uHorizon; uniform vec3 uZenith; uniform float uDisc;
      ${NOISE_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        float mu = max(dot(d, uSun), 0.0);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uZenith, pow(h, 0.5));
        // espalhamento Mie perto do sol
        col += vec3(1.0,0.74,0.46) * (pow(mu, 6.0)*0.22 + pow(mu, 40.0)*0.5);
        col = mix(col, uHorizon*1.05, (1.0-smoothstep(0.0, 0.12, h))*0.55);
        // nuvens
        float alpha = 0.0; vec3 ccol = vec3(0.0);
        if (d.y > 0.0) {
          vec2 p = d.xz/(d.y*0.85 + 0.2) * 1.15 + vec2(uTime*0.012, uTime*0.004);
          float n = fbm5(p*0.75);
          float det = fbm5(p*3.1 + 4.0);
          float dens = smoothstep(0.56, 0.84, n + (det-0.5)*0.34);
          vec2 sp = p + normalize(uSun.xz)*0.07;
          float n2 = fbm5(sp*0.75) + (fbm5(sp*3.1+4.0)-0.5)*0.34;
          float lightT = clamp((n + (det-0.5)*0.34 - n2)*5.0 + 0.55, 0.0, 1.0);
          vec3 lit = vec3(1.0, 0.94, 0.84) * 1.55;
          vec3 shade = vec3(0.32, 0.38, 0.5) * 0.9;
          ccol = mix(shade, lit, lightT);
          ccol = mix(ccol, shade*0.75, smoothstep(0.7, 1.0, dens)*0.45*(1.0-lightT));
          float edge = (1.0 - dens) * smoothstep(0.02, 0.3, dens);
          ccol += vec3(1.0, 0.85, 0.65) * pow(mu, 5.0) * edge * 2.2;
          alpha = dens * smoothstep(0.0, 0.2, d.y);
          ccol = mix(ccol, uHorizon*1.1, (1.0 - smoothstep(0.0, 0.35, d.y)) * 0.55);
        }
        col = mix(col, ccol, alpha);
        // disco solar (HDR) — alimenta bloom e raios de luz
        float disc = smoothstep(0.99955, 0.99985, mu) * uDisc;
        col += vec3(1.0, 0.88, 0.7) * disc * 55.0 * (1.0 - alpha*0.85);
        // hemisfério inferior (apenas ambiente refletido): luz rebatida do solo
        if (d.y < 0.0) col = mix(col, vec3(0.07,0.09,0.045)*1.3, smoothstep(0.0, -0.25, d.y));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1800, 48, 24), mat);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.name = "ceu";
  return { mesh, mat };
}

/** captura o céu em um PMREM para IBL (iluminação indireta e reflexos) */
export function bakeEnvironment(renderer: THREE.WebGLRenderer, sky: ReturnType<typeof createSky>) {
  const s = new THREE.Scene();
  const m = sky.mesh.clone();
  s.add(m);
  const prevDisc = sky.mat.uniforms.uDisc.value;
  sky.mat.uniforms.uDisc.value = 0;
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0, 1, 4000);
  sky.mat.uniforms.uDisc.value = prevDisc;
  pm.dispose();
  return rt.texture;
}

/** material para montanhas distantes: cor por vértice + sombras de nuvens deslizando */
export function farTerrainMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP2;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWP2 = (modelMatrix*vec4(transformed,1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWP2; uniform float uTime;\n${NOISE_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          vec2 q = vWP2.xz*0.0022 + vec2(uTime*0.004, uTime*0.0015);
          float cs = fbm5(q*1.4);
          float sh = smoothstep(0.45, 0.68, cs);
          diffuseColor.rgb *= mix(0.55, 1.08, sh);
          // textura de dossel (floresta) em escala de montanha
          float can = fbm5(vWP2.xz*0.055) * 0.6 + fbm5(vWP2.xz*0.21)*0.4;
          diffuseColor.rgb *= 0.65 + 0.7*can;
        }`
      );
  };
  return m;
}
