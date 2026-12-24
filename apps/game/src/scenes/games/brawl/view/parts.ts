import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
  type Texture,
} from 'three';
import { FIGHTER_KEYS, type FighterKey } from '../types.js';
import { stancePose } from './poses.js';
import { paint } from './stage.js';
import { Toy, type ToyModels } from './toy.js';

/** What the brawl's view and the kart race's both need. */

const PORTRAIT = 320;

/** A browser drawing in software cannot afford shadows, and neither can CI. */
export function drawsInSoftware(renderer: WebGLRenderer): boolean {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}

export function makeRenderer(host: HTMLElement): { renderer: WebGLRenderer; low: boolean } {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const low = drawsInSoftware(renderer);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.setPixelRatio(low ? 0.5 : Math.min(2, window.devicePixelRatio));
  const canvas = renderer.domElement;
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  host.appendChild(canvas);
  return { renderer, low };
}

export function bubbleMaterial(color: string): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: { tint: { value: new Color(color) }, health: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 n;
      varying vec3 v;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        n = normalize(normalMatrix * normal);
        v = normalize(-view.xyz);
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      uniform float health;
      varying vec3 n;
      varying vec3 v;
      void main() {
        float edge = pow(1.0 - abs(dot(n, v)), 2.0);
        float shine = pow(max(0.0, dot(n, normalize(vec3(-0.4, 0.7, 0.6)))), 24.0);
        vec3 body = mix(vec3(1.0, 0.25, 0.2), tint, smoothstep(0.1, 0.55, health));
        gl_FragColor = vec4(body + edge * 0.5 + shine, 0.2 + edge * 0.7 + shine * 0.7);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** The label over a head: who this is, with a tail pointing at them. */
export function tagTexture(label: string, color: string): Texture {
  return paint(256, 160, (g) => {
    g.fillStyle = '#24140f';
    g.beginPath();
    g.roundRect(14, 10, 228, 104, 30);
    g.fill();
    g.beginPath();
    g.moveTo(92, 108);
    g.lineTo(164, 108);
    g.lineTo(128, 154);
    g.fill();
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(24, 20, 208, 84, 22);
    g.fill();
    g.beginPath();
    g.moveTo(106, 100);
    g.lineTo(150, 100);
    g.lineTo(128, 138);
    g.fill();
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#24140f';
    g.lineWidth = 12;
    g.lineJoin = 'round';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = "900 70px 'Apple SD Gothic Neo', 'Pretendard', 'Malgun Gothic', sans-serif";
    g.strokeText(label, 128, 65);
    g.fillText(label, 128, 65);
  });
}

/** Photograph each toy for the select screens and the score cards. */
export function photographToys(
  renderer: WebGLRenderer,
  models: ToyModels,
  environment: Texture | null,
): Partial<Record<FighterKey, string>> {
  const portraits: Partial<Record<FighterKey, string>> = {};
  const scene = new Scene();
  scene.environment = environment;
  scene.environmentIntensity = 0.6;
  const key = new DirectionalLight('#fff0dc', 3);
  key.position.set(3, 4, 5);
  const rim = new DirectionalLight('#ffb27a', 2.4);
  rim.position.set(-4, 3, -4);
  scene.add(key, rim, new HemisphereLight('#ffffff', '#a58bd0', 0.8));
  const camera = new PerspectiveCamera(24, 1, 0.1, 30);
  const ratio = renderer.getPixelRatio();
  renderer.setPixelRatio(1);
  renderer.setSize(PORTRAIT, PORTRAIT, false);
  renderer.setClearColor(0x000000, 0);
  for (const fighter of FIGHTER_KEYS) {
    const toy = new Toy(models, fighter, 1.7, '#ffffff');
    toy.pose(stancePose(fighter), { rate: 1e6, dt: 1, yaw: -52, stand: true, squash: 1 });
    scene.add(toy.root);
    camera.position.set(0.1, 1.3, 3.75);
    camera.lookAt(0.05, 1.08, 0);
    renderer.render(scene, camera);
    portraits[fighter] = renderer.domElement.toDataURL('image/png');
    toy.dispose();
  }
  renderer.setPixelRatio(ratio);
  return portraits;
}
