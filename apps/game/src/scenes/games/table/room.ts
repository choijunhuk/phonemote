import { BackSide, Color, ShaderMaterial, type CanvasTexture } from 'three';
import { paint } from '../brawl/view/stage.js';

/** What makes one desk a morning and another an all-nighter. */
export interface Look {
  readonly sky: { readonly top: string; readonly horizon: string; readonly below: string };
  /** Out-of-focus lights in the room: how many, how strong, and their colours. */
  readonly bokeh: { readonly amount: number; readonly strength: number; readonly colors: readonly [string, string, string] };
  readonly fog: { readonly color: string; readonly near: number; readonly far: number };
  readonly sun: { readonly color: string; readonly strength: number; readonly from: readonly [number, number, number] };
  readonly fill: { readonly sky: string; readonly ground: string; readonly strength: number };
  readonly environment: number;
  readonly desk: { readonly wood: string; readonly grain: string; readonly edge: string };
  readonly exposure: number;
}

const day: Look = {
  sky: { top: '#6cc4ff', horizon: '#ffe0b0', below: '#d99a62' },
  bokeh: { amount: 0.16, strength: 0.5, colors: ['#ffffff', '#ffe2a8', '#bfe9ff'] },
  fog: { color: '#ffdcae', near: 90, far: 420 },
  sun: { color: '#ffecc6', strength: 3.1, from: [6, 10, 5] },
  fill: { sky: '#bfe4ff', ground: '#c98a55', strength: 0.85 },
  environment: 0.32,
  desk: { wood: '#d59a63', grain: '#b87a47', edge: '#a4673a' },
  exposure: 1,
};

export const LOOKS = {
  day,
  /** Low orange sun, long shadows: the brawl's hour. */
  evening: {
    ...day,
    sky: { top: '#5a63b8', horizon: '#ffb27a', below: '#b86a4a' },
    bokeh: { amount: 0.24, strength: 0.9, colors: ['#ffd08a', '#ff9d6b', '#ffe9c4'] },
    fog: { color: '#f0a878', near: 80, far: 380 },
    sun: { color: '#ffd2a0', strength: 3.2, from: [9, 7, 6] },
    fill: { sky: '#c9b8ff', ground: '#a0603f', strength: 0.8 },
    exposure: 1.06,
  },
  night: {
    ...day,
    sky: { top: '#0b1030', horizon: '#3a2a6b', below: '#120d26' },
    bokeh: { amount: 0.26, strength: 1.15, colors: ['#ffb14a', '#5fd0ff', '#ff5fa8'] },
    fog: { color: '#271d4f', near: 60, far: 320 },
    sun: { color: '#ffd9a8', strength: 2.3, from: [-4, 10, 5] },
    fill: { sky: '#6f7cff', ground: '#3a1f55', strength: 1.15 },
    environment: 0.24,
    desk: { wood: '#5a3f58', grain: '#432c48', edge: '#2a1a34' },
    exposure: 1.15,
  },
  /** A cold bright morning, for snow and ice. */
  winter: {
    ...day,
    sky: { top: '#3f9be8', horizon: '#dff3ff', below: '#a9cbe6' },
    bokeh: { amount: 0.14, strength: 0.45, colors: ['#ffffff', '#d6f1ff', '#fff2cf'] },
    fog: { color: '#d8eefc', near: 70, far: 420 },
    sun: { color: '#fff6e2', strength: 3, from: [6, 9, 4] },
    fill: { sky: '#cfeaff', ground: '#9db8d8', strength: 1 },
    desk: { wood: '#c9d6e2', grain: '#a9bccd', edge: '#8fa5b8' },
  },
} as const satisfies Record<string, Look>;

export type LookKey = keyof typeof LOOKS;

export function woodTexture(theme: Pick<Look, 'desk'>): CanvasTexture {
  const { wood, grain, edge } = theme.desk;
  return paint(1024, 1024, (g) => {
    g.fillStyle = wood;
    g.fillRect(0, 0, 1024, 1024);
    for (let plank = 0; plank < 4; plank++) {
      const y = plank * 256;
      g.fillStyle = grain;
      g.globalAlpha = 0.08 + (plank % 3) * 0.05;
      g.fillRect(0, y, 1024, 256);
      g.strokeStyle = grain;
      for (let i = 0; i < 22; i++) {
        const base = y + 8 + i * 11.4;
        g.globalAlpha = 0.16 + ((i * 7 + plank) % 5) * 0.06;
        g.lineWidth = 1 + ((i * 3) % 4);
        g.beginPath();
        for (let x = 0; x <= 1024; x += 64) {
          // Whole waves across the tile, so it repeats without a seam.
          const wave = Math.sin(((x / 1024) * (1 + (i % 2)) + plank * 0.27) * Math.PI * 2) * 5;
          if (x === 0) g.moveTo(x, base + wave);
          else g.lineTo(x, base + wave);
        }
        g.stroke();
      }
      g.globalAlpha = 0.8;
      g.fillStyle = edge;
      g.fillRect(0, y, 1024, 4);
      g.fillRect((plank * 337 + 120) % 1024, y, 4, 256);
    }
  });
}

/** The room far out of focus: a wash of colour and round lights. */
export function roomMaterial(theme: Pick<Look, 'sky' | 'bokeh'>): ShaderMaterial {
  const { sky, bokeh } = theme;
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    uniforms: {
      top: { value: new Color(sky.top) },
      horizon: { value: new Color(sky.horizon) },
      below: { value: new Color(sky.below) },
      amount: { value: bokeh.amount },
      strength: { value: bokeh.strength },
      colorA: { value: new Color(bokeh.colors[0]) },
      colorB: { value: new Color(bokeh.colors[1]) },
      colorC: { value: new Color(bokeh.colors[2]) },
    },
    vertexShader: `varying vec3 dir; void main() { dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 horizon; uniform vec3 below;
      uniform vec3 colorA; uniform vec3 colorB; uniform vec3 colorC;
      uniform float amount; uniform float strength;
      varying vec3 dir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      vec3 discs(vec2 at, float size, float seed) {
        vec3 sum = vec3(0.0);
        vec2 cell = floor(at / size);
        for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
          vec2 id = cell + vec2(float(i), float(j));
          float roll = hash(id + seed);
          if (roll > amount) continue;
          vec2 middle = (id + 0.2 + 0.6 * vec2(hash(id + seed + 3.1), hash(id + seed + 7.7))) * size;
          float radius = size * (0.24 + 0.3 * hash(id + seed + 11.0));
          float d = length(at - middle) / radius;
          float disc = smoothstep(1.0, 0.86, d) * (0.55 + 0.45 * smoothstep(0.5, 1.0, d));
          float pick = hash(id + seed + 17.0);
          vec3 color = pick < 0.4 ? colorA : pick < 0.72 ? colorB : colorC;
          sum += color * disc * (0.25 + 0.75 * hash(id + seed + 23.0));
        }
        return sum;
      }
      void main() {
        vec3 d = normalize(dir);
        vec3 color = mix(horizon, top, smoothstep(0.02, 0.5, d.y));
        color = mix(color, below, smoothstep(0.0, -0.12, d.y));
        vec2 at = vec2(atan(d.z, d.x) * 6.0, d.y * 7.0);
        float band = smoothstep(-0.06, 0.04, d.y) * smoothstep(0.62, 0.1, d.y);
        color += (discs(at, 0.62, 0.0) * 0.5 + discs(at + 0.3, 0.34, 5.0) * 0.5) * strength * band * 0.5;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
