import {
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { FighterKey } from '../brawl/types.js';
import { Shake } from '../brawl/view/camera.js';
import { Effects } from '../brawl/view/effects.js';
import { cheapen, makeRenderer, photographToys } from '../brawl/view/parts.js';
import { paint } from '../brawl/view/stage.js';
import { loadToys, type ToyModels } from '../brawl/view/toy.js';
import { Pile } from '../kart/view/build.js';
import { Actor, type ActorOptions } from './actor.js';
import type { PaneCamera } from './panes.js';
import { LOOKS, roomMaterial, woodTexture, type Look } from './room.js';

/**
 * The desk every game is played on: a renderer, light, the room far out of
 * focus, the toys and the sparks. A game adds what it needs and moves it.
 *
 * Metres, y up. A toy stands 1.7 high.
 */

type Spot = readonly [number, number, number];

interface Popup {
  readonly sprite: Sprite;
  readonly from: number;
  age: number;
}

const FONT = "'Apple SD Gothic Neo', 'Pretendard', 'Noto Sans KR', 'Malgun Gothic', sans-serif";

export class ToyWorld {
  /** Set once everything is loaded; until then render() does nothing. */
  ready = false;
  /** Drawn by software: leave out what is only pretty. */
  readonly low: boolean;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(36, 16 / 9, 0.3, 700);
  readonly effects = new Effects();
  readonly shake = new Shake();
  /** Pictures of the toys that were loaded, for the score cards. */
  readonly portraits: Partial<Record<FighterKey, string>> = {};
  /** Seconds of presentation time. */
  time = 0;

  private readonly renderer: WebGLRenderer;
  private readonly observer: ResizeObserver;
  private readonly sun: DirectionalLight;
  private readonly props = new Group();
  private readonly actors = new Set<Actor>();
  private readonly popups: Popup[] = [];
  private readonly eye = new Vector3(0, 6, 14);
  private readonly target = new Vector3(0, 1, 0);
  private placed = false;
  private models: ToyModels = {};
  private environment: Texture | null = null;
  private slowFrames = 0;
  private disposed = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly look: Look = LOOKS.day,
  ) {
    const { renderer, low } = makeRenderer(host);
    this.renderer = renderer;
    this.low = low;
    renderer.toneMappingExposure = look.exposure;
    const { fog, sun, fill } = look;
    this.scene.background = new Color(look.sky.horizon);
    this.scene.fog = new Fog(fog.color, fog.near, fog.far);
    this.sun = new DirectionalLight(sun.color, sun.strength);
    if (!low) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.03;
      this.sun.shadow.radius = 5;
    }
    const room = new Mesh(new SphereGeometry(560, 40, 24), roomMaterial(look));
    room.frustumCulled = false;
    this.props.add(room);
    this.scene.add(this.sun, this.sun.target, new HemisphereLight(fill.sky, fill.ground, fill.strength), this.props, this.effects.mesh);
    this.light(0, 0, 14);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
  }

  /** Fetch these toys and take their pictures. Safe to call dispose() while it runs. */
  async load(keys: readonly FighterKey[], onProgress: (done: number) => void = () => {}): Promise<void> {
    const models = await loadToys((done) => onProgress(done * 0.85), keys);
    if (this.disposed) return;
    this.models = models;
    const generator = new PMREMGenerator(this.renderer);
    const studio = new RoomEnvironment();
    this.environment = generator.fromScene(studio, 0.04).texture;
    studio.dispose();
    generator.dispose();
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = this.look.environment;
    Object.assign(this.portraits, photographToys(this.renderer, models, this.environment, keys));
    this.resize();
    onProgress(1);
    this.ready = true;
  }

  /** Fetch one more toy, for somebody who came later or changed their mind. */
  async fetch(key: FighterKey): Promise<void> {
    if (this.models[key]) return;
    const more = await loadToys(undefined, [key]);
    if (this.disposed) return;
    this.models = { ...this.models, ...more };
    Object.assign(this.portraits, photographToys(this.renderer, more, this.environment, [key]));
    this.resize();
  }

  /** The wooden desk, `size` metres across with its top at `y`. */
  desk(y = 0, size = 260): Mesh {
    const wood = woodTexture(this.look);
    wood.wrapS = wood.wrapT = RepeatWrapping;
    wood.repeat.set(size / 16, size / 16);
    const top = new Mesh(new PlaneGeometry(size, size), new MeshStandardMaterial({ map: wood, roughness: 0.6, envMapIntensity: 0.6 }));
    top.rotation.x = -Math.PI / 2;
    top.position.y = y;
    this.add(top);
    top.castShadow = false;
    return top;
  }

  /**
   * Put scenery in. Everything under it is thrown away with the world, and
   * drawn with cheaper materials where software does the drawing.
   */
  add<T extends Object3D>(object: T): T {
    object.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.castShadow = true;
      node.receiveShadow = true;
    });
    if (this.low) cheapen(object);
    this.props.add(object);
    return object;
  }

  /** Painted shapes, melted into one mesh: the way to build anything that does not move by itself. */
  pile(draw: (pile: Pile) => void, material: Material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 })): Mesh {
    const pile = new Pile();
    draw(pile);
    return this.add(new Mesh(pile.build(), material));
  }

  remove(object: Object3D): void {
    object.removeFromParent();
    discard(object);
  }

  cast(key: FighterKey, options: ActorOptions): Actor {
    const actor = new Actor(this.models, key, this.actors.size, options);
    this.actors.add(actor);
    this.scene.add(actor.group);
    return actor;
  }

  dismiss(actor: Actor): void {
    this.actors.delete(actor);
    actor.dispose();
  }

  /** Move the sun's shadow to where the play is: `reach` metres each way. */
  light(x: number, z: number, reach: number): void {
    const { sun } = this;
    const [dx, dy, dz] = this.look.sun.from;
    const far = (reach * 2 + 12) / Math.hypot(dx, dy, dz);
    sun.target.position.set(x, 0, z);
    sun.position.set(x + dx * far, dy * far, z + dz * far);
    const box = sun.shadow.camera;
    if (box.right === reach) return;
    box.left = box.bottom = -reach;
    box.right = box.top = reach;
    box.near = 1;
    box.far = reach * 4 + 30;
    box.updateProjectionMatrix();
  }

  /**
   * Point the camera. Call it every frame with where it should be: it closes
   * `ease` of the gap per second, as an exponent, and with 0 it cuts.
   */
  aim(eye: Spot, target: Spot, ease: number, dt: number, fov = 36): void {
    const k = ease > 0 && this.placed ? 1 - Math.exp(-ease * dt) : 1;
    this.placed = true;
    this.eye.lerp(point.set(...eye), k);
    this.target.lerp(point.set(...target), k);
    const { camera } = this;
    const next = camera.fov + (fov - camera.fov) * k;
    if (Math.abs(next - camera.fov) > 1e-3) {
      camera.fov = next;
      camera.updateProjectionMatrix();
    }
  }

  /** Words that float up from a spot and fade: +10, 스트라이크!, 아깝다. */
  pop(text: string, at: Spot, color = '#ffc61a', size = 1): void {
    const map = wordTexture(text, color);
    const sprite = new Sprite(new SpriteMaterial({ map, depthTest: false, transparent: true, toneMapped: false }));
    const { width, height } = map.image as HTMLCanvasElement;
    sprite.scale.set((size * width) / height, size, 1);
    sprite.position.set(...at);
    sprite.renderOrder = 35;
    this.scene.add(sprite);
    this.popups.push({ sprite, from: at[1], age: 0 });
  }

  /** Paper in every colour, for a win. */
  confetti(x: number, y: number, z: number, count = 60): void {
    const colors = ['#ff4757', '#ffc61a', '#2ed573', '#3fb6ff', '#a55eea', '#ff8ad4'];
    for (let i = 0; i < (this.low ? count / 3 : count); i++) {
      const angle = i * 2.399;
      const speed = 2 + (i % 7) * 0.7;
      this.effects.add({
        shape: 'chip', x, y, z, vx: Math.cos(angle) * speed, vy: 5 + (i % 5) * 1.3, vz: Math.sin(angle) * speed,
        size: 0.12, stretch: 1.7, angle, spin: 8 - (i % 5) * 4, color: colors[i % colors.length]!, life: 1.6 + (i % 4) * 0.3, gravity: 9, drag: 1.4,
      });
    }
  }

  render(dt: number): void {
    if (!this.ready || this.disposed) return;
    const started = performance.now();
    this.advance(dt);
    const { camera } = this;
    const shake = this.shake.update(dt);
    camera.position.set(this.eye.x + shake.x, this.eye.y + shake.y, this.eye.z);
    camera.lookAt(this.target.x + shake.x * 0.4, this.target.y + shake.y * 0.4, this.target.z);
    camera.rotateZ(shake.roll);
    this.renderer.render(this.scene, camera);
    this.adapt(performance.now() - started);
  }

  /**
   * The same desk seen by several cameras at once, one per part of the screen:
   * for players who act at the same time and each have to see their own.
   */
  renderPanes(dt: number, panes: readonly PaneCamera[]): void {
    if (!this.ready || this.disposed) return;
    const started = performance.now();
    this.advance(dt);
    const { renderer } = this;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    // Counted over the whole frame, so stats() still means a frame.
    renderer.info.autoReset = false;
    renderer.info.reset();
    renderer.setScissorTest(true);
    for (const pane of panes) {
      const { x, y, w, h } = pane.rect;
      const bottom = (1 - y - h) * height;
      renderer.setViewport(x * width, bottom, w * width, h * height);
      renderer.setScissor(x * width, bottom, w * width, h * height);
      pane.before();
      this.light(...pane.lit);
      renderer.render(this.scene, pane.frame(dt, (w * width) / (h * height)));
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    this.adapt(performance.now() - started);
  }

  private advance(dt: number): void {
    this.time += dt;
    for (const actor of this.actors) if (actor.group.visible) actor.update(this.time, dt);
    this.effects.update(dt);
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const popup = this.popups[i]!;
      popup.age += dt;
      const t = popup.age / 1.3;
      popup.sprite.position.y = popup.from + 1.1 * (1 - (1 - Math.min(1, t)) ** 3);
      popup.sprite.material.opacity = Math.min(1, (1 - t) * 3);
      if (t < 1) continue;
      this.popups.splice(i, 1);
      discard(popup.sprite);
      popup.sprite.removeFromParent();
    }
  }

  /** Where a spot is on the screen, 0..1 from the top left, for DOM that points at it. */
  onScreen(at: Spot): { x: number; y: number } {
    point.set(...at).project(this.camera);
    return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 };
  }

  /** A slow machine gets a softer picture rather than a slow game. */
  private adapt(ms: number): void {
    if (this.low) return;
    this.slowFrames = ms > 15 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.25);
    if (this.slowFrames < 45) return;
    this.slowFrames = 0;
    const { renderer } = this;
    const ratio = renderer.getPixelRatio();
    if (ratio > 1) renderer.setPixelRatio(Math.max(1, ratio * 0.75));
    else if (renderer.shadowMap.enabled) {
      renderer.shadowMap.enabled = false;
      this.sun.castShadow = false;
    } else if (ratio > 0.6) renderer.setPixelRatio(ratio * 0.8);
    this.resize();
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** For the end-to-end tests. */
  stats(): { ready: boolean; actors: number; particles: number; calls: number; triangles: number; low: boolean } {
    const { calls, triangles } = this.renderer.info.render;
    return { ready: this.ready, actors: this.actors.size, particles: this.effects.count, calls, triangles, low: this.low };
  }

  /** What the card holds: growing across rematches is a leak. */
  memory(): { geometries: number; textures: number } {
    return { ...this.renderer.info.memory };
  }

  dispose(): void {
    this.disposed = true;
    this.ready = false;
    this.observer.disconnect();
    for (const actor of this.actors) actor.dispose();
    this.actors.clear();
    for (const { sprite } of this.popups) discard(sprite);
    this.popups.length = 0;
    this.effects.dispose();
    discard(this.props);
    this.environment?.dispose();
    this.renderer.dispose();
    // Browsers allow only so many contexts; waiting for the collector to give
    // this one back would lose Phaser's after a few rematches.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

const point = new Vector3();

function discard(root: Object3D): void {
  root.traverse((node) => {
    if (node instanceof Mesh) node.geometry.dispose();
    if (!(node instanceof Mesh) && !(node instanceof Sprite)) return;
    const materials: Material[] = Array.isArray(node.material) ? node.material : [node.material as Material];
    for (const material of materials) {
      (material as MeshStandardMaterial).map?.dispose();
      material.dispose();
    }
  });
}

/** Heavy outlined words, cut to their own width. */
export function wordTexture(text: string, color: string): Texture {
  const font = `900 110px ${FONT}`;
  const ruler = document.createElement('canvas').getContext('2d');
  if (ruler) ruler.font = font;
  const width = Math.ceil((ruler?.measureText(text).width ?? 300) + 60);
  return paint(width, 170, (g) => {
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 28;
    g.strokeStyle = '#24140f';
    g.strokeText(text, width / 2, 90);
    g.fillStyle = color;
    g.fillText(text, width / 2, 90);
  });
}
