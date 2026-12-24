import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  SphereGeometry,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  WebGLRenderer,
  type Texture,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ROSTER } from '../roster.js';
import { moveData } from '../rules.js';
import {
  FIGHTER_KEYS,
  type BrawlEvent,
  type BrawlState,
  type Fighter,
  type FighterKey,
  type MoveKey,
  type SeatInfo,
  type Stage,
} from '../types.js';
import { photographRoom } from './backdrop.js';
import { FOV, Shake, follow, frame, type Shot } from './camera.js';
import { Effects } from './effects.js';
import { POSE_SIZE, cheerPose, clapPose, poseFor, stancePose, type MoveTicks } from './poses.js';
import { buildStage, paint, type StageView } from './stage.js';
import { Toy, loadToys, type ToyModels } from './toy.js';

/**
 * The fight, drawn. Reads the rules' state and the events of each tick, and
 * writes to neither.
 */

/** Degrees the toys turn towards the camera, so their faces can be seen. */
const THREE_QUARTER = 27;
const PORTRAIT = 320;

const TICKS = new Map<MoveKey, MoveTicks>();
function ticksOf(move: MoveKey): MoveTicks {
  let ticks = TICKS.get(move);
  if (!ticks) {
    ticks = moveData(move);
    TICKS.set(move, ticks);
  }
  return ticks;
}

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

class FighterView {
  readonly group = new Group();
  readonly toy: Toy;
  /** Where it was and is, for drawing between two ticks. */
  readonly from = { x: 0, y: 0 };
  readonly to = { x: 0, y: 0 };
  yaw = 0;
  stride = 0;
  flash = 0;
  flashColor = '#ffffff';
  squash = 1;
  squashSpeed = 0;
  smoke = 0;
  readonly bubble: Mesh;
  readonly ring: Mesh;
  readonly tag: Sprite;

  constructor(
    models: ToyModels,
    fighter: Fighter,
    readonly color: string,
    label: string,
  ) {
    const spec = ROSTER[fighter.key];
    this.toy = new Toy(models, fighter.key, spec.height * 1.14, color);
    this.group.add(this.toy.root);
    this.yaw = fighter.facing > 0 ? -THREE_QUARTER : -180 + THREE_QUARTER;

    this.bubble = new Mesh(new SphereGeometry(1, 28, 18), bubbleMaterial(color));
    this.bubble.position.y = spec.height * 0.52;
    this.bubble.visible = false;
    this.group.add(this.bubble);

    this.ring = new Mesh(
      new RingGeometry(0.62, 0.8, 32),
      new MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }),
    );
    this.ring.rotation.x = -Math.PI / 2;

    this.tag = new Sprite(
      new SpriteMaterial({ map: tagTexture(label, color), depthTest: false, transparent: true, toneMapped: false }),
    );
    this.tag.scale.set(1.15, 0.72, 1);
    this.tag.renderOrder = 30;
    this.group.add(this.tag);
    this.tag.position.y = spec.height + 0.78;
  }

  kick(amount: number): void {
    this.squashSpeed += amount;
  }

  dispose(): void {
    this.toy.dispose();
    for (const mesh of [this.bubble, this.ring]) {
      mesh.geometry.dispose();
      (mesh.material as MeshBasicMaterial).dispose();
      mesh.removeFromParent();
    }
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
    this.group.removeFromParent();
  }
}

export class BrawlView {
  /** Set once everything is loaded; until then tick() and render() do nothing. */
  ready = false;
  readonly portraits: Partial<Record<FighterKey, string>> = {};

  private readonly renderer: WebGLRenderer;
  private readonly low: boolean;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 16 / 9, 1, 160);
  private readonly effects = new Effects();
  private readonly shake = new Shake();
  private readonly fighters = new Map<number, FighterView>();
  private readonly shot: Shot = { x: 0, y: 3.4, distance: 30 };
  private readonly pose = new Float32Array(POSE_SIZE);
  private readonly observer: ResizeObserver;
  private readonly sun = new DirectionalLight('#ffd6a1', 3.5);
  private stage: StageView | null = null;
  private models: ToyModels | null = null;
  private environment: Texture | null = null;
  private room: Mesh | null = null;
  private platforms: Stage['platforms'] = [];
  private time = 0;
  /** Seconds left of leaning in on a finishing blow, and where. */
  private punch = 0;
  private readonly punchAt = { x: 0, y: 0 };
  private slowFrames = 0;
  private disposed = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly layout: Stage,
  ) {
    const { renderer, low } = makeRenderer(host);
    this.renderer = renderer;
    this.low = low;
    this.scene.background = new Color('#8a5a40');
    this.scene.fog = new Fog('#c98a5e', 48, 120);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
  }

  /** Fetch the toys and build the desk. Safe to call dispose() while it runs. */
  async load(onProgress: (done: number) => void): Promise<void> {
    const models = await loadToys((done) => onProgress(done * 0.8));
    if (this.disposed) return;
    this.models = models;

    const generator = new PMREMGenerator(this.renderer);
    const studio = new RoomEnvironment();
    this.environment = generator.fromScene(studio, 0.04).texture;
    studio.dispose();
    generator.dispose();
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.42;

    this.lights();
    this.room = photographRoom(this.renderer, this.low);
    this.scene.add(this.room);
    this.stage = buildStage(this.layout);
    this.platforms = this.layout.platforms;
    this.scene.add(this.stage.group, this.effects.mesh);
    onProgress(0.9);
    this.takePortraits(models);
    this.resize();
    onProgress(1);
    this.ready = true;
  }

  private lights(): void {
    const { sun } = this;
    // Low and from the right: the window is over there, in the photograph too.
    sun.position.set(11, 15, 12);
    sun.target.position.set(0, 1, 0);
    if (!this.low) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.left = -13;
      sun.shadow.camera.right = 13;
      sun.shadow.camera.top = 11;
      sun.shadow.camera.bottom = -9;
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 48;
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.03;
      sun.shadow.radius = 5;
    }
    const back = new DirectionalLight('#ff9a5a', 2.2);
    back.position.set(8, 7, -14);
    const cool = new DirectionalLight('#9dbdff', 0.7);
    cool.position.set(-12, 6, 9);
    this.scene.add(sun, sun.target, back, cool, new HemisphereLight('#ffe9cf', '#6b4a8a', 0.55));
  }

  /** Photograph each toy for the select screen and the damage cards. */
  private takePortraits(models: ToyModels): void {
    const { renderer } = this;
    const scene = new Scene();
    scene.environment = this.environment;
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
      this.portraits[fighter] = renderer.domElement.toDataURL('image/png');
      toy.dispose();
    }
    renderer.setPixelRatio(ratio);
  }

  /** Start a fight, or clear the stage with null for the select screen. */
  setFight(state: BrawlState | null, seats: readonly SeatInfo[]): void {
    for (const view of this.fighters.values()) view.dispose();
    this.fighters.clear();
    this.punch = 0;
    if (!state || !this.models) return;
    for (const fighter of state.fighters) {
      const seat = seats.find((other) => other.id === fighter.id);
      const label = fighter.cpu ? 'CPU' : `P${fighter.seat + 1}`;
      const view = new FighterView(this.models, fighter, seat?.color ?? '#ffffff', label);
      view.from.x = view.to.x = fighter.x;
      view.from.y = view.to.y = fighter.y;
      this.scene.add(view.group, view.ring);
      this.fighters.set(fighter.id, view);
    }
  }

  /** Call after every tick of the rules. */
  tick(state: BrawlState, events: readonly BrawlEvent[]): void {
    if (!this.ready) return;
    for (const fighter of state.fighters) {
      const view = this.fighters.get(fighter.id);
      if (!view) continue;
      const jumped = Math.hypot(fighter.x - view.to.x, fighter.y - view.to.y) > 3;
      view.from.x = jumped ? fighter.x : view.to.x;
      view.from.y = jumped ? fighter.y : view.to.y;
      view.to.x = fighter.x;
      view.to.y = fighter.y;
      if (fighter.hitstop === 0) view.stride += Math.abs(fighter.vx) / 60 / 0.42;
      this.trail(fighter, view);
    }
    for (const event of events) this.show(state, event);
  }

  /** What follows a body about: smoke behind a launch, light into a charge. */
  private trail(fighter: Fighter, view: FighterView): void {
    const { effects } = this;
    const { height } = ROSTER[fighter.key];
    const middle = fighter.y + height / 2;
    const speed = Math.hypot(fighter.vx, fighter.vy);
    if (fighter.action === 'tumble' && speed > 9 && fighter.hitstop === 0) {
      effects.add({ shape: 'puff', x: fighter.x, y: middle, z: -0.3, size: 0.9 + speed * 0.022, grow: 0.3, color: speed > 20 ? view.color : '#fff3e0', glow: speed > 20 ? 0.6 : 0, alpha: 0.75, life: 0.4, angle: speed });
    } else if (fighter.action === 'charge') {
      const angle = (fighter.actionTick * 2.4) % (Math.PI * 2);
      const reach = 1.5 + fighter.charge;
      if (fighter.actionTick % 2 === 0) {
        effects.add({ shape: 'streak', x: fighter.x + Math.cos(angle) * reach, y: middle + Math.sin(angle) * reach, vx: -Math.cos(angle) * reach * 5, vy: -Math.sin(angle) * reach * 5, size: 0.12, stretch: 6, color: fighter.charge > 0.95 ? '#ffffff' : '#ffc53d', life: 0.18 });
      }
      if (fighter.charge >= 1 && fighter.actionTick % 8 === 0) {
        effects.add({ shape: 'ring', x: fighter.x, y: middle, size: 1, grow: 3.2, color: '#ffd166', life: 0.25 });
      }
    } else if (fighter.action === 'run' && fighter.grounded && fighter.actionTick % 11 === 4) {
      effects.add({ shape: 'puff', x: fighter.x - fighter.facing * 0.4, y: fighter.y + 0.12, vx: -fighter.facing * 1.2, vy: 0.7, size: 0.22, grow: 0.62, color: '#fff1dc', glow: 0, alpha: 0.5, life: 0.35 });
    } else if (fighter.action === 'dizzy' && fighter.actionTick % 9 === 0) {
      const angle = fighter.actionTick * 0.21;
      effects.add({ shape: 'star', x: fighter.x + Math.cos(angle) * 0.6, y: fighter.y + height + 0.25 + Math.sin(angle) * 0.12, vx: -Math.sin(angle) * 1.4, size: 0.42, grow: 0.2, color: '#ffd23f', glow: 0.3, spin: 4, life: 0.5 });
    } else if (fighter.move === 'recovery' && fighter.movePhase === 'active') {
      effects.add({ shape: 'streak', x: fighter.x + Math.sin(fighter.actionTick * 5) * 0.4, y: fighter.y, vy: -5, vx: 0, size: 0.24, stretch: 5, color: view.color, life: 0.25 });
    }
  }

  private show(state: BrawlState, event: BrawlEvent): void {
    const { effects, shake } = this;
    const who = 'id' in event ? state.fighters.find((fighter) => fighter.id === event.id) : undefined;
    const view = who ? this.fighters.get(who.id) : undefined;
    switch (event.kind) {
      case 'hit': {
        const attacker = this.fighters.get(event.by);
        const color = attacker?.color ?? '#ffffff';
        const { x, y, weight } = event;
        const big = event.lethal ? 1.35 : 1;
        effects.add({ shape: 'burst', x, y, size: (0.7 + weight * 1.7) * big, grow: (1.2 + weight * 2.3) * big, angle: event.angle, color: event.lethal ? '#ff3b30' : '#ffb02e', life: 0.13 + weight * 0.12 });
        effects.add({ shape: 'dot', x, y, size: (1 + weight * 1.8) * big, grow: 0.3, color: '#ffe9a8', alpha: 0.8, life: 0.12 + weight * 0.08 });
        effects.add({ shape: 'ring', x, y, size: 0.5, grow: (1.8 + weight * 3.6) * big, color, life: 0.26 + weight * 0.14 });
        const sparks = Math.round((5 + weight * 20) * (this.low ? 0.5 : 1));
        for (let i = 0; i < sparks; i++) {
          const spread = ((i / sparks) * 2 - 1) * (0.5 + weight * 0.5) + Math.sin(i * 12.9) * 0.25;
          const speed = (8 + weight * 18) * (0.45 + 0.55 * Math.abs(Math.sin(i * 7.3 + x)));
          effects.add({ shape: 'streak', x, y, vx: Math.cos(event.angle + spread) * speed, vy: Math.sin(event.angle + spread) * speed, size: 0.1 + weight * 0.1, stretch: 7, color: i % 3 ? '#ffd166' : color, life: 0.2 + weight * 0.22, drag: 4, gravity: 12 });
        }
        if (view) {
          view.flash = 0.25 + weight * 0.55;
          view.flashColor = event.lethal ? '#ff6a4d' : '#fff3d6';
          view.kick(weight * 5 + 1.5);
        }
        shake.add(0.12 + weight * 0.5 + (event.lethal ? 0.25 : 0));
        if (event.lethal) {
          this.punch = 0.5;
          this.punchAt.x = x;
          this.punchAt.y = y;
          effects.add({ shape: 'beam', x, y, size: 0.7, stretch: 20, angle: event.angle, color: '#ff5436', alpha: 0.6, life: 0.26 });
        }
        break;
      }
      case 'swing': {
        if (!who || !view) break;
        const smash = event.move.startsWith('smash');
        const { height, reach } = ROSTER[who.key];
        const up = /up/i.test(event.move);
        const down = /down/i.test(event.move);
        if (event.move === 'jab' || event.move === 'recovery') break;
        const angle = up ? Math.PI / 2 : down && !who.grounded ? -Math.PI / 2 : who.facing > 0 ? 0 : Math.PI;
        const round = event.move === 'air' || event.move === 'smashDown';
        const { startup } = ticksOf(event.move);
        for (const turn of round ? [0, Math.PI] : [0]) {
          effects.add({ shape: 'arc', x: who.x + (round ? 0 : Math.cos(angle) * 0.35), y: who.y + height * (event.move === 'smashDown' || event.move === 'down' ? 0.3 : 0.55) + (round ? 0 : Math.sin(angle) * 0.3), size: (smash ? 3.1 : 2.2) * reach, grow: (smash ? 4 : 2.8) * reach, angle: angle + turn - 0.5 * who.facing, spin: 5 * who.facing, color: smash ? '#ffcf5c' : view.color, alpha: smash ? 0.95 : 0.7, life: smash ? 0.2 : 0.15, delay: Math.max(0, startup - 2) / 60 });
        }
        break;
      }
      case 'jump':
        if (!who || !view) break;
        view.kick(3);
        if (event.air) effects.add({ shape: 'ring', x: who.x, y: who.y, size: 0.5, grow: 2, stretch: 2.4, color: '#ffffff', alpha: 0.8, life: 0.25 });
        else this.dust(who.x, who.y, 4, 0.5);
        break;
      case 'land':
        if (!who || !view) break;
        view.kick(-Math.min(7, 2 + event.speed * 0.32));
        this.dust(who.x, who.y, 4 + Math.round(event.speed / 3), Math.min(1, event.speed / 16));
        if (who.action === 'tumble') shake.add(0.22);
        break;
      case 'shieldHit':
        effects.add({ shape: 'ring', x: event.x, y: event.y, size: 0.4, grow: 2.2, color: '#cfe8ff', life: 0.22 });
        effects.add({ shape: 'dot', x: event.x, y: event.y, size: 1.2, grow: 0.3, color: '#ffffff', life: 0.14 });
        shake.add(0.08);
        break;
      case 'shieldBreak': {
        if (!who || !view) break;
        const y = who.y + ROSTER[who.key].height / 2;
        for (let i = 0; i < 26; i++) {
          const angle = (i / 26) * Math.PI * 2;
          const speed = 5 + (i % 5) * 1.6;
          effects.add({ shape: 'chip', x: who.x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed + 2, size: 0.16 + (i % 3) * 0.07, spin: 9 - (i % 7) * 3, angle, color: i % 2 ? view.color : '#eaf6ff', glow: 0.4, life: 0.7, gravity: 16, drag: 1.5 });
        }
        effects.add({ shape: 'ring', x: who.x, y, size: 1, grow: 5, color: '#ffffff', life: 0.35 });
        shake.add(0.45);
        break;
      }
      case 'ledge':
        if (who) effects.add({ shape: 'dot', x: who.x, y: who.y + 1.6, size: 0.8, grow: 0.2, color: '#ffffff', life: 0.18 });
        break;
      case 'ko':
        this.blast(event, view?.color ?? '#ffffff');
        break;
      case 'respawn':
        if (!who || !view) break;
        view.from.x = view.to.x = who.x;
        view.from.y = view.to.y = who.y;
        effects.add({ shape: 'beam', x: who.x, y: who.y + 2.5, size: 2.4, stretch: 3.4, angle: -Math.PI / 2, color: view.color, alpha: 0.8, life: 0.7 });
        effects.add({ shape: 'ring', x: who.x, y: who.y + 0.8, size: 3, grow: 0.6, color: '#ffffff', life: 0.4 });
        break;
      default:
        break;
    }
  }

  private dust(x: number, y: number, count: number, strength: number): void {
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      this.effects.add({ shape: 'puff', x: x + side * 0.2, y: y + 0.1, z: 0.4 - (i % 3) * 0.3, vx: side * (1.6 + (i % 4)) * (0.7 + strength), vy: 0.5 + (i % 3) * 0.4, size: 0.25, grow: 0.55 + strength * 0.6, color: '#fff0da', glow: 0, alpha: 0.5, life: 0.32 + strength * 0.2, drag: 5 });
    }
  }

  /** Leaving the picture: a column of light from the edge that was crossed. */
  private blast(event: Extract<BrawlEvent, { kind: 'ko' }>, color: string): void {
    const { effects } = this;
    const angle = { left: 0, right: Math.PI, top: -Math.PI / 2, bottom: Math.PI / 2 }[event.side];
    // Drawn where the camera can see it, not out at the line itself.
    const x = Math.max(-11.5, Math.min(11.5, event.x));
    const y = Math.max(-3.4, Math.min(9.5, event.y));
    const cx = Math.cos(angle);
    const cy = Math.sin(angle);
    for (const [size, tint, alpha, life] of [[4.2, color, 0.85, 0.8], [1.7, '#fff6dd', 0.9, 0.5]] as const) {
      effects.add({ shape: 'beam', x: x + cx * 5, y: y + cy * 5, z: 1.4, size, grow: size * 0.35, stretch: 16 / size, angle, color: tint, alpha, life });
    }
    effects.add({ shape: 'ring', x, y, size: 1, grow: 7, color, life: 0.45 });
    effects.add({ shape: 'burst', x, y, size: 1.6, grow: 4, color: '#ffd45e', life: 0.28 });
    const party = [color, '#ffd166', '#ffffff', '#5ce1ff', '#ff6b8b'];
    const pieces = this.low ? 16 : 44;
    for (let i = 0; i < pieces; i++) {
      const spread = (i / pieces - 0.5) * 1.7;
      const speed = 7 + ((i * 37) % 11);
      effects.add({ shape: 'chip', x, y, z: 0.5 + (i % 4) * 0.4, vx: Math.cos(angle + spread) * speed, vy: Math.sin(angle + spread) * speed + 3, size: 0.13 + (i % 3) * 0.05, stretch: 1.7, spin: (i % 9) * 3 - 12, angle: i, color: party[i % party.length]!, glow: 0, life: 1.1 + (i % 5) * 0.12, gravity: 11, drag: 1.4 });
    }
    this.shake.add(0.7);
  }

  /**
   * Draw. `alpha` is how far between the last two ticks this frame falls;
   * `frozen` stops the clock for poses while the game is paused.
   */
  render(state: BrawlState | null, alpha: number, dt: number): void {
    if (!this.ready || this.disposed) return;
    const started = performance.now();
    this.time += dt;
    this.stage?.update(this.time);
    const subjects: Array<{ x: number; y: number }> = [];
    if (state) {
      const over = state.phase === 'over';
      for (const fighter of state.fighters) {
        const view = this.fighters.get(fighter.id);
        if (view && this.drawFighter(state, fighter, view, alpha, dt)) {
          if (!over || fighter.place === 1) subjects.push({ x: view.group.position.x, y: view.group.position.y + 0.8 });
        }
      }
    }
    this.effects.update(dt);
    this.aim(state, subjects, dt);
    this.renderer.render(this.scene, this.camera);
    this.adapt(performance.now() - started);
  }

  private drawFighter(state: BrawlState, fighter: Fighter, view: FighterView, alpha: number, dt: number): boolean {
    const gone = fighter.action === 'gone' || fighter.action === 'out';
    const over = state.phase === 'over';
    view.group.visible = !gone;
    view.ring.visible = !gone;
    if (gone) return false;

    const { group, toy } = view;
    const spec = ROSTER[fighter.key];
    let x = view.from.x + (view.to.x - view.from.x) * alpha;
    const y = view.from.y + (view.to.y - view.from.y) * alpha;
    // Held by a hit: the body rattles in place, which is most of what "heavy" is.
    if (fighter.hitstop > 0 && (fighter.action === 'hurt' || fighter.action === 'tumble')) {
      x += Math.sin(this.time * 130) * Math.min(0.13, fighter.hitstop * 0.012);
    }
    group.position.set(x, y, 0);

    const facing = fighter.facing > 0 ? -THREE_QUARTER : -180 + THREE_QUARTER;
    const turnRate = over ? 6 : 22;
    const yaw = over ? -78 : facing;
    view.yaw += (yaw - view.yaw) * (1 - Math.exp(-turnRate * dt));

    if (over) (fighter.place === 1 ? cheerPose : clapPose)(fighter.key, this.time, this.pose);
    else poseFor(fighter, ticksOf, this.time, view.stride, this.pose);

    // A spring back to full height after every knock and landing.
    view.squashSpeed += ((1 - view.squash) * 420 - view.squashSpeed * 20) * dt;
    view.squash = Math.min(1.45, Math.max(0.6, view.squash + view.squashSpeed * dt));

    const strike = fighter.action === 'attack' || fighter.action === 'jump' || fighter.action === 'charge';
    toy.pose(this.pose, {
      rate: fighter.hitstop > 0 ? 0 : fighter.action === 'tumble' ? 60 : strike ? 48 : 20,
      dt,
      yaw: view.yaw,
      stand: fighter.grounded && fighter.action !== 'tumble',
      squash: view.squash,
    });

    view.flash = Math.max(0, view.flash - dt * 5);
    const safe = fighter.invulnerable > 0 && Math.sin(this.time * 24) > 0;
    if (view.flash > 0) toy.setFlash(view.flashColor, view.flash);
    else if (fighter.action === 'charge') toy.setFlash('#ff9d2e', (0.12 + fighter.charge * 0.3) * (0.6 + 0.4 * Math.sin(this.time * 40)));
    else toy.setFlash('#ffffff', safe ? 0.3 : 0);
    toy.setRim(fighter.invulnerable > 0 ? 1.6 : 0.55);

    const shielding = fighter.action === 'shield';
    view.bubble.visible = shielding;
    if (shielding) {
      const size = spec.height * (0.42 + 0.36 * fighter.shield);
      view.bubble.scale.setScalar(size * (1 + Math.sin(this.time * 20) * 0.012));
      (view.bubble.material as ShaderMaterial).uniforms['health']!.value = fighter.shield;
    }

    // The ring lies on whatever is below, so a jump can be judged from the sofa.
    const floor = this.floorUnder(x, y);
    view.ring.visible = floor !== null && !over;
    if (floor !== null) {
      const height = Math.min(1, (y - floor) / 8);
      view.ring.position.set(x, floor + 0.02, 0);
      view.ring.scale.setScalar((spec.width / 0.9) * (1 - height * 0.45));
      (view.ring.material as MeshBasicMaterial).opacity = 0.9 - height * 0.5;
    }
    view.tag.visible = !over;
    return true;
  }

  private floorUnder(x: number, y: number): number | null {
    let best: number | null = null;
    for (const platform of this.platforms) {
      if (Math.abs(x - platform.x) > platform.width / 2 || platform.y > y + 0.1) continue;
      if (best === null || platform.y > best) best = platform.y;
    }
    return best;
  }

  private aim(state: BrawlState | null, subjects: ReadonlyArray<{ x: number; y: number }>, dt: number): void {
    const { camera, shot } = this;
    let target: Shot;
    let turn = 0;
    if (!state) {
      // Behind the select screen the camera drifts slowly past the empty desk.
      turn = Math.sin(this.time * 0.16) * 0.34;
      target = { x: 0, y: 2.7, distance: 27 };
    } else if (state.phase === 'over') {
      const winner = subjects[0] ?? { x: 0, y: 1 };
      target = { x: winner.x - 1.1, y: winner.y + 0.35, distance: 8.5 };
      turn = Math.sin(this.time * 0.3) * 0.12;
    } else {
      target = frame(subjects, camera.aspect);
    }
    if (this.punch > 0) {
      this.punch -= dt;
      const lean = 0.45;
      target.x += (this.punchAt.x - target.x) * lean;
      target.y += (this.punchAt.y - target.y) * lean;
      target.distance *= 0.7;
      // Straight there: easing into a finishing blow would arrive after it.
      follow(shot, target, dt * 3);
    } else {
      follow(shot, target, dt);
    }
    const shake = this.shake.update(dt);
    const reach = shot.distance;
    camera.position.set(
      shot.x + Math.sin(turn) * reach + shake.x,
      shot.y + reach * 0.085 + shake.y,
      Math.cos(turn) * reach,
    );
    camera.lookAt(shot.x + shake.x * 0.4, shot.y + shake.y * 0.4, 0);
    camera.rotation.z += shake.roll;
  }

  /** A slow machine gets a softer picture rather than a slow game. */
  private adapt(ms: number): void {
    if (this.low) return;
    this.slowFrames = ms > 15 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.25);
    if (this.slowFrames < 45) return;
    this.slowFrames = 0;
    const ratio = this.renderer.getPixelRatio();
    if (ratio > 1) this.renderer.setPixelRatio(Math.max(1, ratio * 0.75));
    else if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.enabled = false;
      this.sun.castShadow = false;
    } else if (ratio > 0.6) this.renderer.setPixelRatio(ratio * 0.8);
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
  stats(): { ready: boolean; fighters: number; particles: number; triangles: number; low: boolean } {
    return {
      ready: this.ready,
      fighters: this.fighters.size,
      particles: this.effects.count,
      triangles: this.renderer.info.render.triangles,
      low: this.low,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.observer.disconnect();
    for (const view of this.fighters.values()) view.dispose();
    this.fighters.clear();
    this.effects.dispose();
    this.stage?.dispose();
    this.environment?.dispose();
    if (this.room) {
      this.room.geometry.dispose();
      const material = this.room.material as MeshBasicMaterial;
      material.map?.dispose();
      material.dispose();
    }
    this.renderer.dispose();
    // Browsers allow only so many contexts; waiting for the collector to give
    // this one back would lose Phaser's after a few rematches.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

function bubbleMaterial(color: string): ShaderMaterial {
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
function tagTexture(label: string, color: string): Texture {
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
