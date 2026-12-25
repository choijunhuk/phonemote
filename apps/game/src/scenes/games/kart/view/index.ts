import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Shake } from '../../brawl/view/camera.js';
import { Effects } from '../../brawl/view/effects.js';
import { cheapen, makeRenderer, photographToys } from '../../brawl/view/parts.js';
import { loadToys, type ToyModels } from '../../brawl/view/toy.js';
import type { SeatInfo } from '../../brawl/types.js';
import { viewports } from '../hud.js';
import { locate, sampleAt, trackOf, wrapAngle } from '../track.js';
import type { DriverKey, Kart, Projectile, RaceEvent, RaceState, TrackKey } from '../types.js';
import { Pile } from './build.js';
import { AHEAD, BACK, EYE_LINE, UP, createChase, follow, type Chase } from './camera.js';
import { buildCourse, type Course } from './course.js';
import { KartModel } from './kart.js';
import { THEMES, type Theme } from './theme.js';

/**
 * The race, drawn: once per person, each in their own part of the screen.
 *
 * Reads the rules' state and the events of each tick, and writes to neither.
 */

/** Drift sparks: blue, then orange, then pink. The HUD's gauge uses the same three. */
export const SPARKS = ['#cfe6ff', '#3fb6ff', '#ff9a2e', '#ff4fc3'] as const;
const FLAME = ['#ff7a1f', '#ffe45c', '#ff9a2e'] as const;
const CONFETTI = ['#ff5a4f', '#ffc21f', '#48c774', '#3fb6ff', '#ff8fc0'] as const;
const SKIDS = 700;

interface Pose3 {
  x: number;
  y: number;
  z: number;
  heading: number;
}

class KartView {
  readonly from: Pose3;
  readonly to: Pose3;
  /** Between the two, this frame. */
  readonly now: Pose3;
  readonly tilt = new Quaternion();
  readonly chase: Chase = createChase();
  readonly shake = new Shake();
  /** Sample index, the hint for the next search. */
  index = -1;
  smoke = 0;
  skidding = false;
  finishedFor = 0;

  constructor(
    readonly model: KartModel,
    kart: Kart,
  ) {
    this.from = { x: kart.x, y: kart.y, z: kart.z, heading: kart.heading };
    this.to = { ...this.from };
    this.now = { ...this.from };
  }
}

interface World {
  readonly theme: Theme;
  readonly course: Course;
  readonly lights: Group;
  readonly sun: DirectionalLight;
}

export class RaceView {
  /** Set once everything is loaded; until then tick() and render() do nothing. */
  ready = false;
  readonly portraits: Partial<Record<DriverKey, string>> = {};

  private readonly renderer: WebGLRenderer;
  private readonly low: boolean;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(62, 16 / 9, 0.3, 900);
  private readonly effects = new Effects();
  private readonly karts = new Map<number, KartView>();
  private readonly thrown = new Map<number, Mesh>();
  private readonly worlds = new Map<TrackKey, World>();
  private readonly observer: ResizeObserver;
  private readonly rush: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly skids = new Skids(SKIDS);
  private readonly shapes: { eraser: BufferGeometry; jelly: BufferGeometry; paint: Material; wobble: Material };
  private world: World | null = null;
  private people: readonly number[] = [];
  private models: ToyModels | null = null;
  private environment: Texture | null = null;
  private time = 0;
  private lights = 0;
  private slowFrames = 0;
  private disposed = false;

  constructor(private readonly host: HTMLElement) {
    const { renderer, low } = makeRenderer(host);
    this.renderer = renderer;
    this.low = low;
    renderer.setScissorTest(true);
    this.rush = new Mesh(new PlaneGeometry(2, 2), rushMaterial());
    this.rush.frustumCulled = false;
    this.rush.renderOrder = 40;
    this.shapes = {
      eraser: new Pile()
        .add(new RoundedBoxGeometry(1.7, 0.62, 0.95, 3, 0.16), '#fffaf0', [0, 0.36, 0])
        .add(new RoundedBoxGeometry(1.02, 0.66, 0.99, 2, 0.08), '#3f8be0', [-0.28, 0.36, 0])
        .add(new RoundedBoxGeometry(0.14, 0.67, 1, 1, 0.03), '#24140f', [0.24, 0.36, 0])
        .build(),
      jelly: new SphereGeometry(0.95, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
      paint: new MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }),
      wobble: new MeshPhysicalMaterial({
        color: '#ff5fb0',
        roughness: 0.08,
        clearcoat: 1,
        transparent: true,
        opacity: 0.8,
        emissive: '#ff2f90',
        emissiveIntensity: 0.25,
      }),
    };
    this.scene.add(this.effects.mesh, this.skids.mesh, this.rush);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
  }

  /** Fetch the toys and build both courses. Safe to call dispose() while it runs. */
  async load(onProgress: (done: number) => void): Promise<void> {
    const models = await loadToys((done) => onProgress(done * 0.6));
    if (this.disposed) return;
    this.models = models;
    const generator = new PMREMGenerator(this.renderer);
    const studio = new RoomEnvironment();
    this.environment = generator.fromScene(studio, 0.04).texture;
    studio.dispose();
    generator.dispose();
    // Reflections cost software a texture lookup per pixel; Lambert ignores them anyway.
    if (!this.low) this.scene.environment = this.environment;
    this.renderer.setScissorTest(false);
    Object.assign(this.portraits, photographToys(this.renderer, models, this.environment));
    this.renderer.setScissorTest(true);
    this.resize();
    for (const [i, key] of (['desk', 'night'] as const).entries()) {
      onProgress(0.7 + i * 0.15);
      // Let the bar move: each course takes a moment to build.
      await new Promise((next) => setTimeout(next, 0));
      if (this.disposed) return;
      this.build(key);
    }
    this.show('desk');
    onProgress(1);
    this.ready = true;
  }

  private build(key: TrackKey): void {
    const theme = THEMES[key];
    const course = buildCourse(trackOf(key), theme, this.low);
    if (this.low) cheapen(course.group);
    const lights = new Group();
    const sun = new DirectionalLight(theme.sun.color, theme.sun.strength);
    if (!this.low) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const reach = 46;
      sun.shadow.camera.left = sun.shadow.camera.bottom = -reach;
      sun.shadow.camera.right = sun.shadow.camera.top = reach;
      sun.shadow.camera.near = 10;
      sun.shadow.camera.far = 260;
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 0.08;
      sun.shadow.radius = 4;
    }
    lights.add(sun, sun.target, new HemisphereLight(theme.fill.sky, theme.fill.ground, theme.fill.strength * (this.low ? 2.3 : 1)));
    course.group.visible = lights.visible = false;
    this.scene.add(course.group, lights);
    this.worlds.set(key, { theme, course, lights, sun });
  }

  /** Put this course on the desk. */
  show(key: TrackKey): void {
    const world = this.worlds.get(key);
    if (!world || world === this.world) return;
    for (const other of this.worlds.values()) other.course.group.visible = other.lights.visible = other === world;
    this.world = world;
    const { theme } = world;
    this.scene.fog = new Fog(theme.fog.color, theme.fog.near, theme.fog.far);
    this.scene.background = new Color(theme.sky.horizon);
    this.scene.environmentIntensity = theme.environment;
    this.renderer.toneMappingExposure = theme.exposure;
  }

  /** Line up for a race, or clear the grid with null for the select screen. */
  setRace(state: RaceState | null, seats: readonly SeatInfo[], people: readonly number[]): void {
    for (const view of this.karts.values()) view.model.dispose();
    this.karts.clear();
    for (const mesh of this.thrown.values()) mesh.removeFromParent();
    this.thrown.clear();
    this.skids.clear();
    this.people = people;
    this.lights = 0;
    if (!state || !this.models) return;
    this.show(state.track.key);
    for (const kart of state.karts) {
      const seat = seats.find((other) => other.id === kart.id);
      const label = kart.cpu ? 'CPU' : `P${kart.seat + 1}`;
      const model = new KartModel(this.models, kart.key, seat?.color ?? '#ffffff', label, this.world?.theme.neon ?? false);
      if (this.low) cheapen(model.group);
      this.scene.add(model.group);
      this.karts.set(kart.id, new KartView(model, kart));
    }
  }

  /** Call after every tick of the rules. */
  tick(state: RaceState, events: readonly RaceEvent[]): void {
    if (!this.ready) return;
    for (const kart of state.karts) {
      const view = this.karts.get(kart.id);
      if (!view) continue;
      const jumped = Math.hypot(kart.x - view.to.x, kart.z - view.to.z) > 6;
      Object.assign(view.from, jumped ? { x: kart.x, y: kart.y, z: kart.z, heading: kart.heading } : view.to);
      Object.assign(view.to, { x: kart.x, y: kart.y, z: kart.z, heading: kart.heading });
      if (jumped) view.index = -1;
      this.trail(kart, view);
    }
    for (const event of events) this.react(event, state);
  }

  // ---- effects ------------------------------------------------------------

  /** A point on the kart, `back` metres behind its middle and `side` to its right. */
  private spot(view: KartView, back: number, side: number, up: number): { x: number; y: number; z: number } {
    const { x, y, z, heading } = view.now;
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    return { x: x - sin * back - cos * side, y: y + up, z: z - cos * back + sin * side };
  }

  private trail(kart: Kart, view: KartView): void {
    const { effects } = this;
    view.smoke += 1;
    if (kart.respawnIn > 0) return;
    const sliding = kart.drift !== 0 && kart.grounded;
    if (sliding) {
      const color = SPARKS[kart.driftLevel];
      for (const side of [-0.85, 0.85]) {
        const at = this.spot(view, 1, side, 0.15);
        if (kart.driftLevel > 0) {
          for (let i = 0; i < 1 + (kart.driftLevel > 1 ? 1 : 0); i++) {
            effects.add({
              shape: 'dot', ...at, color, life: 0.26 + Math.random() * 0.16, size: 0.34 + kart.driftLevel * 0.07, grow: 0.05,
              vx: (Math.random() - 0.5) * 6 + kart.vx * 0.35, vy: 2 + Math.random() * 4, vz: (Math.random() - 0.5) * 6 + kart.vz * 0.35,
              gravity: 16,
            });
          }
          if (view.smoke % 4 === 0) {
            // Carried along, or the camera drives into it.
            effects.add({
              shape: 'burst', ...at, vx: kart.vx * 0.9, vz: kart.vz * 0.9, color, life: 0.12, size: 0.4 + kart.driftLevel * 0.13, grow: 0.7,
              angle: Math.random() * 6,
            });
          }
        }
        if (view.smoke % 3 === 0) {
          effects.add({ shape: 'puff', ...at, y: at.y + 0.2, color: '#f1e8dc', alpha: 0.5, life: 0.5, size: 0.6, grow: 1.7, vy: 0.9, spin: 1 });
        }
      }
    }
    // Rubber on the road, while it slides or spins.
    const marks = (sliding || kart.spin > 0) && kart.grounded && this.world !== null;
    if (marks) {
      const lift = (side: number): { x: number; y: number; z: number } => {
        const at = this.spot(view, 0.8, side, 0);
        return at;
      };
      this.skids.add(kart.id, lift(-0.8), lift(0.8), view.now.heading, view.skidding, this.time);
    }
    view.skidding = marks;
    if (kart.boost > 0 && view.smoke % 2 === 0) {
      for (const side of [-0.36, 0.36]) {
        effects.add({
          shape: 'dot', ...this.spot(view, 1.9, side, 0.7), vx: kart.vx * 0.55, vz: kart.vz * 0.55, vy: 0.6,
          color: FLAME[view.smoke % 3]!, life: 0.2, size: 0.42, grow: 0.08,
        });
      }
    }
    if (kart.magnet > 0 && view.smoke % 7 === 0) {
      const target = kart.magnetTarget === null ? undefined : this.karts.get(kart.magnetTarget);
      const at = this.spot(view, -2.6, 0, 1);
      const pull = target ? { vx: (target.now.x - at.x) * 1.4, vz: (target.now.z - at.z) * 1.4 } : {};
      effects.add({ shape: 'ring', ...at, ...pull, color: '#ff5a4f', life: 0.45, size: 0.8, grow: 2.6 });
    }
  }

  private react(event: RaceEvent, state: RaceState): void {
    const { effects } = this;
    const viewOf = (id: number): KartView | undefined => this.karts.get(id);
    switch (event.kind) {
      case 'count':
        this.lights = 4 - event.value;
        break;
      case 'go':
        this.lights = 4;
        break;
      case 'driftStart':
        viewOf(event.id)?.model.kick(2.2);
        break;
      case 'driftLevel': {
        const view = viewOf(event.id);
        if (!view) break;
        for (const side of [-0.85, 0.85]) {
          effects.add({ shape: 'burst', ...this.spot(view, 1, side, 0.3), vx: Math.sin(view.now.heading) * 20, vz: Math.cos(view.now.heading) * 20, color: SPARKS[event.level], life: 0.2, size: 0.7, grow: 1.6 });
        }
        break;
      }
      case 'rocketStart':
      case 'boost': {
        const view = viewOf(event.id);
        if (!view) break;
        const at = this.spot(view, 1.9, 0, 0.8);
        view.model.kick(-1.6);
        // Most of the kart's own speed, or it ends up in front of the camera.
        const along = { vx: Math.sin(view.now.heading) * 20, vz: Math.cos(view.now.heading) * 20 };
        effects.add({ shape: 'ring', ...at, ...along, color: '#ffb52e', life: 0.28, size: 0.6, grow: 2.6 });
        effects.add({ shape: 'burst', ...at, ...along, color: '#ff7a1f', life: 0.16, size: 0.8, grow: 1.6 });
        if (event.kind === 'boost' && event.from === 'cola') this.fizz(at);
        break;
      }
      case 'land': {
        const view = viewOf(event.id);
        if (!view) break;
        view.model.kick(-Math.min(7, 1.5 + event.speed * 0.45));
        view.shake.add(Math.min(0.5, event.speed * 0.035));
        for (let i = 0; i < 8; i++) {
          const angle = (i / 8) * Math.PI * 2;
          effects.add({
            shape: 'puff', ...this.spot(view, 0, 0, 0.3), vx: Math.cos(angle) * 5, vz: Math.sin(angle) * 5, vy: 0.8, drag: 4,
            color: '#f1e8dc', alpha: 0.7, life: 0.5, size: 0.7, grow: 1.8,
          });
        }
        break;
      }
      case 'wall':
        viewOf(event.id)?.shake.add(Math.min(0.55, event.speed * 0.03));
        this.clank(event, Math.min(8, 2 + event.speed * 0.4));
        break;
      case 'bump':
        for (const id of [event.a, event.b]) {
          viewOf(id)?.shake.add(Math.min(0.4, event.speed * 0.04));
          viewOf(id)?.model.kick(1.6);
        }
        this.clank(event, 6);
        effects.add({ shape: 'burst', x: event.x, y: event.y + 0.8, z: event.z, color: '#fff2b0', life: 0.16, size: 0.9, grow: 2.2 });
        break;
      case 'box':
        effects.add({ shape: 'ring', x: event.x, y: event.y + 1.3, z: event.z, color: '#ffe27a', life: 0.3, size: 0.7, grow: 2.6, glow: 0 });
        this.confetti({ x: event.x, y: event.y + 1.3, z: event.z }, 16, 6);
        break;
      case 'itemUsed': {
        const view = viewOf(event.id);
        if (!view || event.item === 'cola') break;
        effects.add({ shape: 'ring', ...this.spot(view, 0, 0, 1), color: event.item === 'popup' ? '#ffd23f' : '#ffffff', life: 0.4, size: 1, grow: 5 });
        break;
      }
      case 'hit': {
        const view = viewOf(event.id);
        if (!view) break;
        const at = this.spot(view, 0, 0, 1);
        view.shake.add(0.75);
        view.model.kick(5);
        effects.add({ shape: 'burst', ...at, color: event.with === 'jelly' ? '#ff5fb0' : '#ffd23f', life: 0.3, size: 1.6, grow: 5 });
        for (let i = 0; i < 9; i++) {
          const angle = (i / 9) * Math.PI * 2;
          effects.add({
            shape: event.with === 'jelly' ? 'dot' : 'star', ...at, vx: Math.cos(angle) * 6, vy: 5 + Math.random() * 3, vz: Math.sin(angle) * 6,
            gravity: 15, color: event.with === 'jelly' ? '#ff5fb0' : '#ffe27a', life: 0.7, size: 0.7, grow: 0.2, spin: 6, glow: 0,
          });
        }
        break;
      }
      case 'blocked': {
        const view = viewOf(event.id);
        if (!view) break;
        const at = this.spot(view, 0, 0, 1);
        effects.add({ shape: 'ring', ...at, color: '#bfefff', life: 0.35, size: 3, grow: 6 });
        for (let i = 0; i < 10; i++) {
          effects.add({
            shape: 'dot', ...at, vx: (Math.random() - 0.5) * 12, vy: Math.random() * 7, vz: (Math.random() - 0.5) * 12, gravity: 9,
            color: '#dff8ff', life: 0.45, size: 0.4, grow: 0.1,
          });
        }
        break;
      }
      case 'respawn': {
        const view = viewOf(event.id);
        if (view) {
          view.chase.ready = false;
          effects.add({ shape: 'ring', ...this.spot(view, 0, 0, 1), color: '#ffffff', life: 0.5, size: 5, grow: 1 });
        }
        break;
      }
      case 'lap':
      case 'finish': {
        const view = viewOf(event.id);
        if (view && (event.kind === 'finish' || state.config.mode !== 'practice')) {
          this.confetti(this.spot(view, 0, 0, 2), event.kind === 'finish' ? 46 : 10, event.kind === 'finish' ? 12 : 6);
        }
        break;
      }
      default:
        break;
    }
  }

  private fizz(at: { x: number; y: number; z: number }): void {
    for (let i = 0; i < 14; i++) {
      this.effects.add({
        shape: 'puff', ...at, vx: (Math.random() - 0.5) * 5, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5) * 5,
        color: i % 3 ? '#fff4dc' : '#8a4a2a', alpha: 0.9, life: 0.5 + Math.random() * 0.3, size: 0.4, grow: 1.1, gravity: 6,
      });
    }
  }

  private clank(at: { x: number; y: number; z: number }, speed: number): void {
    for (let i = 0; i < 7; i++) {
      this.effects.add({
        shape: 'star', x: at.x, y: at.y + 0.7, z: at.z,
        vx: (Math.random() - 0.5) * speed * 2, vy: 2 + Math.random() * speed * 0.6, vz: (Math.random() - 0.5) * speed * 2,
        gravity: 14, color: i % 2 ? '#ffe27a' : '#ffffff', life: 0.4, size: 0.42, grow: 0.1, spin: 8,
      });
    }
  }

  private confetti(at: { x: number; y: number; z: number }, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      this.effects.add({
        shape: 'chip', ...at,
        vx: (Math.random() - 0.5) * speed * 1.6, vy: Math.random() * speed, vz: (Math.random() - 0.5) * speed * 1.6,
        gravity: 9, drag: 1.2, color: CONFETTI[i % CONFETTI.length]!, life: 0.8 + Math.random() * 0.7, size: 0.22, grow: 0.16, stretch: 1.7,
        spin: (Math.random() - 0.5) * 18, angle: Math.random() * 6,
      });
    }
  }

  // ---- drawing ------------------------------------------------------------

  render(state: RaceState | null, alpha: number, dt: number): void {
    if (!this.ready || this.disposed || !this.world) return;
    const started = performance.now();
    this.time += dt;
    this.effects.update(dt);
    this.skids.update(this.time);
    this.world.course.update(this.time, state?.boxes ?? null, this.lights);
    if (state) {
      for (const kart of state.karts) this.place(kart, alpha, dt);
      this.throwThings(state.projectiles);
    }

    const { clientWidth: width, clientHeight: height } = this.host;
    if (width === 0 || height === 0) return;
    const drivers = state ? this.people.filter((id) => this.karts.has(id)) : [];
    if (!state || drivers.length === 0) {
      this.flyover(width, height);
    } else {
      const windows = viewports(drivers.length);
      drivers.forEach((id, i) => {
        const area = windows[i];
        const kart = state.karts.find((other) => other.id === id);
        if (area && kart) this.window(kart, area, width, height, drivers.length, dt);
      });
      // Three people leave a corner of the screen: whoever leads is shown there.
      if (drivers.length === 3) {
        const leader = state.karts.reduce((best, kart) => (kart.place < best.place ? kart : best));
        this.fourth(leader, width, height);
      }
    }
    this.adapt(performance.now() - started);
  }

  /** Between the last tick and the next, on the road as it is drawn. */
  private place(kart: Kart, alpha: number, dt: number): void {
    const view = this.karts.get(kart.id);
    if (!view || !this.world) return;
    const { from, to, now, model } = view;
    now.x = from.x + (to.x - from.x) * alpha;
    now.z = from.z + (to.z - from.z) * alpha;
    now.heading = from.heading + wrapAngle(to.heading - from.heading) * alpha;
    const { course } = this.world;
    const here = locate(course.track, now.x, now.z, view.index);
    view.index = here.index;
    const sample = sampleAt(course.track, here.index);
    // The rules drive on a flat ribbon; the road is drawn banked, with ramps.
    const height = from.y + (to.y - from.y) * alpha;
    const above = Math.max(0, height - here.y);
    now.y = height + course.lift(sample, here.at, here.offset) * Math.max(0, 1 - above / 2.5);

    const { group } = model;
    group.position.set(now.x, now.y, now.z);
    heading.setFromAxisAngle(UPWARDS, now.heading - Math.PI / 2);
    if (kart.grounded && here.road) {
      slope.set(
        Math.cos(sample.heading) * -Math.tan(sample.bank) - Math.sin(sample.heading) * Math.tan(sample.pitch),
        1,
        Math.sin(sample.heading) * Math.tan(sample.bank) - Math.cos(sample.heading) * Math.tan(sample.pitch),
      );
      tilting.setFromUnitVectors(UPWARDS, slope.normalize());
    } else {
      // In the air the nose follows the flight.
      const pitch = Math.max(-0.5, Math.min(0.45, (kart.vy / Math.max(8, Math.abs(kart.speed))) * 0.7));
      slope.set(-Math.sin(now.heading) * pitch, 1, -Math.cos(now.heading) * pitch);
      tilting.setFromUnitVectors(UPWARDS, slope.normalize());
    }
    view.tilt.slerp(tilting, 1 - Math.exp(-14 * dt));
    group.quaternion.copy(view.tilt).multiply(heading);
    if (kart.finishedAt !== null) view.finishedFor += dt;
    model.tag.visible = true;
    model.animate(kart, this.time, dt, kart.finishedAt !== null);
  }

  private throwThings(projectiles: readonly Projectile[]): void {
    const here = new Set(projectiles.map((thing) => thing.id));
    for (const [id, mesh] of this.thrown) {
      if (here.has(id)) continue;
      mesh.removeFromParent();
      this.thrown.delete(id);
    }
    for (const thing of projectiles) {
      let mesh = this.thrown.get(thing.id);
      if (!mesh) {
        const { eraser, jelly, paint, wobble } = this.shapes;
        mesh = thing.kind === 'eraser' ? new Mesh(eraser, paint) : new Mesh(jelly, wobble);
        mesh.castShadow = true;
        this.scene.add(mesh);
        this.thrown.set(thing.id, mesh);
      }
      let y = thing.y;
      if (this.world) {
        const { course } = this.world;
        const at = locate(course.track, thing.x, thing.z, -1);
        const near = sampleAt(course.track, at.index);
        if (Math.abs(near.y - thing.y) < 2) y += course.lift(near, at.at, at.offset);
      }
      mesh.position.set(thing.x, y, thing.z);
      if (thing.kind === 'eraser') {
        mesh.rotation.y = this.time * 14;
        if (Math.random() < 0.6) {
          this.effects.add({ shape: 'puff', x: thing.x, y: y + 0.3, z: thing.z, color: '#ffffff', alpha: 0.6, life: 0.4, size: 0.4, grow: 1 });
        }
      } else {
        const wobble = Math.sin(this.time * 7 + thing.id) * 0.07;
        mesh.scale.set(1 + wobble, 1 - wobble, 1 + wobble);
      }
    }
  }

  private window(kart: Kart, area: { x: number; y: number; w: number; h: number }, width: number, height: number, count: number, dt: number): void {
    const view = this.karts.get(kart.id)!;
    const { camera, rush } = this;
    const w = area.w * width;
    const h = area.h * height;
    const { chase, now } = view;
    follow(chase, { ...now, vx: kart.vx, vz: kart.vz, speed: kart.speed, boost: kart.boost, spin: kart.spin }, w / h, dt);

    // Over the line, the camera comes round to look at the driver's face.
    const round = Math.min(1, view.finishedFor / 1.4);
    const swing = chase.heading + round * round * (3 - 2 * round) * (Math.PI * 0.86 + Math.sin(this.time * 0.5) * 0.25);
    const [sin, cos] = [Math.sin(swing), Math.cos(swing)];
    // Low and looking up a little, so the face is under the finish banner.
    const back = BACK - round * 0.8;
    camera.position.set(chase.x - sin * back, chase.y + UP - round * 1.2, chase.z - cos * back);
    const ahead = AHEAD * (1 - round);
    camera.lookAt(chase.x + sin * ahead, chase.y + EYE_LINE + round * 1.75, chase.z + cos * ahead);
    const shake = view.shake.update(dt);
    camera.translateX(shake.x * 0.6);
    camera.translateY(shake.y * 0.6);
    camera.rotateZ(shake.roll - kart.steer * 0.015);

    rush.visible = kart.boost > 0 || kart.speed > 26;
    rush.material.uniforms['time']!.value = this.time;
    rush.material.uniforms['strength']!.value = kart.boost > 0 ? 0.75 : 0.25;
    rush.material.uniforms['aspect']!.value = w / h;
    for (const [id, other] of this.karts) {
      const far = Math.hypot(other.now.x - now.x, other.now.z - now.z);
      const { tag } = other.model;
      // About the same size on the glass at any distance, and out of the way up close.
      const away = Math.hypot(other.now.x - camera.position.x, other.now.z - camera.position.z);
      tag.visible = id !== kart.id && far < 60 && away > 7.5 && other.model.chassis.visible;
      const size = Math.min(2.6, 0.32 + away * 0.034);
      tag.scale.set(1.5 * size, 0.94 * size, 1);
      tag.position.y = 2.5 + size * 0.5;
    }
    this.draw(area.x * width, area.y * height, w, h, chase.fov, now, count);
  }

  private draw(x: number, y: number, w: number, h: number, fov: number, focus: { x: number; y: number; z: number }, count: number): void {
    const { renderer, camera, world } = this;
    const height = this.host.clientHeight;
    camera.aspect = w / h;
    camera.fov = fov;
    camera.updateProjectionMatrix();
    // three counts y from the bottom.
    renderer.setViewport(x, height - y - h, w, h);
    renderer.setScissor(x, height - y - h, w, h);
    if (world) {
      const { sun, theme } = world;
      const [dx, dy, dz] = theme.sun.from;
      // Snapped, so shadows do not crawl as the light follows the kart.
      const [fx, fy, fz] = [Math.round(focus.x / 2) * 2, Math.round(focus.y), Math.round(focus.z / 2) * 2];
      sun.position.set(fx + dx, fy + dy, fz + dz);
      sun.target.position.set(fx, fy, fz);
      const size = count > 2 ? 1024 : 2048;
      if (sun.castShadow && sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    }
    renderer.render(this.scene, camera);
  }

  /** The select screen's backdrop: a slow flight round the course. */
  private flyover(width: number, height: number): void {
    if (!this.world) return;
    const { track } = this.world.course;
    const s = (this.time * 13) / track.step;
    const here = sampleAt(track, s);
    const next = sampleAt(track, s + 1);
    const part = s - Math.floor(s);
    const smooth = (a: number, b: number): number => a + (b - a) * part;
    const ahead = sampleAt(track, s + 34 / track.step);
    this.camera.position.set(
      smooth(here.x, next.x) + Math.cos(here.heading) * 7,
      smooth(here.y, next.y) + 10,
      smooth(here.z, next.z) - Math.sin(here.heading) * 7,
    );
    chaseTarget.lerp(new Vector3(ahead.x, ahead.y + 1, ahead.z), 0.06);
    this.camera.lookAt(chaseTarget);
    this.rush.visible = false;
    this.draw(0, 0, width, height, 55, here, 1);
  }

  private fourth(leader: Kart, width: number, height: number): void {
    const view = this.karts.get(leader.id);
    if (!view) return;
    const { now } = view;
    const angle = this.time * 0.25;
    this.camera.position.set(now.x + Math.cos(angle) * 15, now.y + 8, now.z + Math.sin(angle) * 15);
    this.camera.lookAt(now.x, now.y + 1, now.z);
    this.rush.visible = false;
    for (const other of this.karts.values()) other.model.tag.visible = other.model.chassis.visible;
    this.draw(width / 2, height / 2, width / 2, height / 2, 50, now, 3);
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
  }

  /** Give up resolution before giving up frames. */
  private adapt(ms: number): void {
    this.slowFrames = ms > 14 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.5);
    const ratio = this.renderer.getPixelRatio();
    if (this.slowFrames < 45 || ratio <= 0.75 || this.low) return;
    this.slowFrames = 0;
    this.renderer.setPixelRatio(Math.max(0.75, ratio * 0.8));
    this.resize();
  }

  stats(): { ready: boolean; karts: number; particles: number; calls: number; triangles: number; low: boolean } {
    const { calls, triangles } = this.renderer.info.render;
    return { ready: this.ready, karts: this.karts.size, particles: this.effects.count, calls, triangles, low: this.low };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    this.observer.disconnect();
    this.setRace(null, [], []);
    for (const { course, sun } of this.worlds.values()) {
      course.dispose();
      sun.dispose();
    }
    this.effects.dispose();
    this.skids.dispose();
    this.rush.geometry.dispose();
    this.rush.material.dispose();
    for (const shape of Object.values(this.shapes)) shape.dispose();
    this.environment?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

const UPWARDS = new Vector3(0, 1, 0);
const heading = new Quaternion();
const tilting = new Quaternion();
const slope = new Vector3();
const chaseTarget = new Vector3();

/** Streaks round the edge of the window while boosting. */
function rushMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: AdditiveBlending,
    uniforms: { time: { value: 0 }, strength: { value: 0 }, aspect: { value: 1.78 } },
    vertexShader: `varying vec2 at; void main() { at = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform float time; uniform float strength; uniform float aspect;
      varying vec2 at;
      float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
      void main() {
        vec2 p = vec2(at.x * max(1.0, aspect * 0.7), at.y - 0.05);
        float r = length(p);
        float slot = floor((atan(p.y, p.x) / 6.28318 + 0.5) * 96.0);
        float across = fract((atan(p.y, p.x) / 6.28318 + 0.5) * 96.0) - 0.5;
        float phase = fract(hash(slot) + time * (1.6 + hash(slot + 9.0)));
        float line = smoothstep(0.5, 0.0, abs(across) * (2.0 + hash(slot + 3.0) * 3.0));
        float run = smoothstep(phase, phase + 0.12, r - 0.62) * smoothstep(phase + 0.75, phase + 0.3, r - 0.62);
        float a = line * run * step(0.45, hash(slot + 5.0)) * smoothstep(0.62, 1.1, r) * strength;
        gl_FragColor = vec4(vec3(1.0, 0.97, 0.88) * a, a);
      }`,
  });
}

/** Tyre marks: a ring of short strips that fade by themselves. */
class Skids {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly place: BufferAttribute;
  private readonly born: BufferAttribute;
  private next = 0;
  private readonly last = new Map<number, [Vector3, Vector3, Vector3, Vector3]>();

  constructor(private readonly count: number) {
    const geometry = new BufferGeometry();
    this.place = new BufferAttribute(new Float32Array(count * 4 * 3), 3).setUsage(DynamicDrawUsage) as BufferAttribute;
    this.born = new BufferAttribute(new Float32Array(count * 4).fill(-100), 1).setUsage(DynamicDrawUsage) as BufferAttribute;
    geometry.setAttribute('position', this.place);
    geometry.setAttribute('born', this.born);
    const index = new Uint16Array(count * 6);
    for (let i = 0; i < count; i++) index.set([0, 1, 2, 1, 3, 2].map((n) => n + i * 4), i * 6);
    geometry.setIndex(new BufferAttribute(index, 1));
    this.mesh = new Mesh(
      geometry,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        uniforms: { time: { value: 0 } },
        vertexShader: `attribute float born; uniform float time; varying float a;
          void main() { a = clamp(1.0 - (time - born) / 5.0, 0.0, 1.0); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying float a; void main() { if (a <= 0.0) discard; gl_FragColor = vec4(0.05, 0.04, 0.08, a * 0.42); }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Join the last pair of points to these, unless the mark starts here. */
  add(
    id: number,
    left: { x: number; y: number; z: number },
    right: { x: number; y: number; z: number },
    facing: number,
    joined: boolean,
    time: number,
  ): void {
    const half = 0.16;
    const [cos, sin] = [Math.cos(facing) * half, Math.sin(facing) * half];
    const edges = [left, right].flatMap(({ x, y, z }) => [
      new Vector3(x + cos, y + 0.045, z - sin),
      new Vector3(x - cos, y + 0.045, z + sin),
    ]) as [Vector3, Vector3, Vector3, Vector3];
    const before = this.last.get(id);
    this.last.set(id, edges);
    if (!before || !joined || before[0].distanceTo(edges[0]) > 3) return;
    for (const wheel of [0, 2]) {
      const strip = this.next;
      this.next = (this.next + 1) % this.count;
      [before[wheel]!, before[wheel + 1]!, edges[wheel]!, edges[wheel + 1]!].forEach((point, i) => {
        this.place.setXYZ(strip * 4 + i, point.x, point.y, point.z);
        this.born.setX(strip * 4 + i, time);
      });
    }
    this.place.needsUpdate = true;
    this.born.needsUpdate = true;
  }

  update(time: number): void {
    this.mesh.material.uniforms['time']!.value = time;
  }

  clear(): void {
    (this.born.array as Float32Array).fill(-100);
    this.born.needsUpdate = true;
    this.last.clear();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
