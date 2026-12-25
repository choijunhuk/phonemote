import {
  Color,
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';

/**
 * Every spark, puff, ring and beam, in one draw call.
 *
 * Each particle is a quad facing the camera whose shape the fragment shader
 * draws, so there is not one texture to load. The blend is premultiplied with a
 * per-particle share of "additive", which lets a glowing spark and a dull puff
 * of dust live in the same buffer without sorting them into two.
 */

const SHAPES = { dot: 0, ring: 1, streak: 2, burst: 3, puff: 4, arc: 5, beam: 6, chip: 7, star: 8 } as const;
export type ParticleShape = keyof typeof SHAPES;
/**
 * How much each shape adds light rather than covering, unless told otherwise.
 * The room behind is bright: pure light on top of it burns out to white and
 * hides the two people it is about.
 */
const GLOW: Readonly<Record<ParticleShape, number>> = {
  dot: 0.6,
  ring: 0.35,
  streak: 0.55,
  burst: 0.2,
  puff: 0,
  arc: 0.35,
  beam: 0.45,
  chip: 0,
  star: 0.1,
};

export interface Particle {
  readonly shape: ParticleShape;
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  readonly vx?: number;
  readonly vy?: number;
  readonly vz?: number;
  /** Metres across at birth and at death. */
  readonly size: number;
  readonly grow?: number;
  /** Length over width; a streak is long along its own direction. */
  readonly stretch?: number;
  readonly angle?: number;
  readonly spin?: number;
  readonly color: string;
  readonly alpha?: number;
  /** 1 adds light, 0 covers; each shape has its own default. */
  readonly glow?: number;
  readonly life: number;
  /** Seconds before it appears. */
  readonly delay?: number;
  readonly gravity?: number;
  /** Speed lost per second, as an exponent. */
  readonly drag?: number;
}

const MAX = 640;
const FLOATS = { place: 3, look: 4, tint: 4, more: 2 } as const;

interface Live extends Required<Omit<Particle, 'color' | 'shape'>> {
  age: number;
}

const colour = new Color();

export class Effects {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly buffers: Record<keyof typeof FLOATS, InstancedBufferAttribute>;
  private readonly live: Array<{ p: { -readonly [K in keyof Live]: Live[K] }; shape: number; r: number; g: number; b: number }> = [];

  constructor() {
    const quad = new PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.attributes['position']!);
    this.geometry.setAttribute('uv', quad.attributes['uv']!);
    const buffer = (name: keyof typeof FLOATS): InstancedBufferAttribute => {
      const attribute = new InstancedBufferAttribute(new Float32Array(MAX * FLOATS[name]), FLOATS[name]);
      attribute.setUsage(DynamicDrawUsage);
      this.geometry.setAttribute(name, attribute);
      return attribute;
    };
    this.buffers = { place: buffer('place'), look: buffer('look'), tint: buffer('tint'), more: buffer('more') };
    this.geometry.instanceCount = 0;
    this.mesh = new Mesh(
      this.geometry,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
        toneMapped: false,
        vertexShader: /* glsl */ `
          attribute vec3 place;
          attribute vec4 look;   // width, length, angle, shape
          attribute vec4 tint;
          attribute vec2 more;   // glow, age 0..1
          varying vec2 at;
          varying vec4 color4;
          varying float shape;
          varying vec2 extra;
          void main() {
            at = uv * 2.0 - 1.0;
            color4 = tint;
            shape = look.w;
            extra = more;
            vec2 corner = position.xy * vec2(look.y, look.x);
            float c = cos(look.z), s = sin(look.z);
            vec4 view = modelViewMatrix * vec4(place, 1.0);
            view.xy += vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c);
            gl_Position = projectionMatrix * view;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec2 at;
          varying vec4 color4;
          varying float shape;
          varying vec2 extra;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          float noise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
          }
          void main() {
            float r = length(at);
            float a = 0.0;
            float hot = 0.0;
            if (shape < 0.5) {
              a = smoothstep(1.0, 0.0, r);
              a *= a;
              hot = a;
            } else if (shape < 1.5) {
              float width = mix(0.34, 0.05, extra.y);
              a = smoothstep(width, 0.0, abs(r - 0.94 + width));
            } else if (shape < 2.5) {
              float along = 1.0 - abs(at.x);
              a = smoothstep(0.0, 0.5, along) * smoothstep(1.0, 0.0, abs(at.y) / max(0.05, along));
              hot = a;
            } else if (shape < 3.5) {
              // A comic-book bang: spikes of uneven length.
              float angle = atan(at.y, at.x);
              float spikes = 0.52 + 0.3 * abs(sin(angle * 4.0 + color4.r * 9.0)) + 0.16 * abs(sin(angle * 7.0));
              a = smoothstep(spikes, spikes - 0.12, r);
              hot = smoothstep(spikes * 0.75, 0.0, r);
            } else if (shape < 4.5) {
              float n = noise(at * 2.6 + color4.g * 20.0);
              a = smoothstep(1.0, 0.35, r + n * 0.4 - 0.1) * 0.9;
            } else if (shape < 5.5) {
              // A slash: a crescent, thick in the middle and gone at both ends.
              float angle = atan(at.y, at.x) / 3.14159;
              float reach = 1.0 - smoothstep(0.32, 0.62, abs(angle));
              float inner = 0.5 + 0.34 * abs(angle) * 1.6;
              a = smoothstep(inner, inner + 0.3, r) * smoothstep(1.0, 0.93, r) * reach;
              hot = a * smoothstep(0.7, 0.95, r);
            } else if (shape < 6.5) {
              float edge = 1.0 - abs(at.y);
              float fade = smoothstep(-1.0, -0.4, at.x) * smoothstep(1.0, 0.1, at.x);
              float lines = 0.6 + 0.4 * noise(vec2(at.x * 3.0 - extra.y * 14.0, at.y * 9.0));
              a = smoothstep(0.0, 0.6, edge) * fade * lines;
              hot = smoothstep(0.55, 1.0, edge) * fade;
            } else if (shape < 7.5) {
              a = step(abs(at.x), 0.9) * step(abs(at.y), 0.9);
            } else {
              float angle = atan(at.x, at.y);
              float spoke = 0.62 + 0.3 * cos(angle * 5.0);
              a = smoothstep(spoke, spoke - 0.1, r);
              hot = a * 0.4;
            }
            a *= color4.a;
            if (a < 0.004) discard;
            vec3 rgb = mix(color4.rgb, vec3(1.0), clamp(hot, 0.0, 1.0) * 0.8);
            gl_FragColor = vec4(rgb * a, a * (1.0 - extra.x));
            #include <colorspace_fragment>
          }
        `,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  get count(): number {
    return this.live.length;
  }

  add(particle: Particle): void {
    // A full buffer drops the oldest: the newest hit is the one to see.
    if (this.live.length >= MAX) this.live.shift();
    colour.set(particle.color);
    this.live.push({
      shape: SHAPES[particle.shape],
      r: colour.r,
      g: colour.g,
      b: colour.b,
      p: {
        z: 0.6,
        vx: 0,
        vy: 0,
        vz: 0,
        grow: particle.size,
        stretch: 1,
        angle: 0,
        spin: 0,
        alpha: 1,
        glow: GLOW[particle.shape],
        delay: 0,
        gravity: 0,
        drag: 0,
        ...particle,
        age: 0,
      },
    });
  }

  update(dt: number): void {
    const { place, look, tint, more } = this.buffers;
    let n = 0;
    for (let i = this.live.length - 1; i >= 0; i--) {
      if (this.live[i]!.p.age - this.live[i]!.p.delay >= this.live[i]!.p.life) this.live.splice(i, 1);
    }
    for (const { p, shape, r, g, b } of this.live) {
      p.age += dt;
      const t = (p.age - p.delay) / p.life;
      if (t < 0 || t >= 1) continue;
      const slow = Math.exp(-p.drag * dt);
      p.vx *= slow;
      p.vy = p.vy * slow - p.gravity * dt;
      p.vz *= slow;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.angle += p.spin * dt;
      const ease = 1 - (1 - t) * (1 - t);
      const size = p.size + (p.grow - p.size) * ease;
      // Streaks point where they are going, and shorten as they slow down.
      const streak = shape === SHAPES.streak;
      const angle = streak ? Math.atan2(p.vy, p.vx) : p.angle;
      const length = size * (streak ? p.stretch * (1 - t * 0.7) : p.stretch);
      place.setXYZ(n, p.x, p.y, p.z);
      look.setXYZW(n, size, length, angle, shape);
      tint.setXYZW(n, r, g, b, p.alpha * (1 - t * t));
      more.setXY(n, p.glow, t);
      n++;
    }
    this.geometry.instanceCount = n;
    for (const attribute of [place, look, tint, more]) attribute.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}
