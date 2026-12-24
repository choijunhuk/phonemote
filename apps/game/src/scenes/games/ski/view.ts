import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SphereGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { FighterKey } from '../brawl/types.js';
import { makePose, mix } from '../brawl/view/poses.js';
import { paint } from '../brawl/view/stage.js';
import { Pile, dice } from '../kart/view/build.js';
import type { Actor } from '../table/actor.js';
import { LOOKS, woodTexture } from '../table/room.js';
import { ToyWorld } from '../table/world.js';
import { CARVE, idealX, type SkiConfig, type SkiState } from '../skiState.js';

/**
 * The hill: a duvet slope on the desk. The camera stays near the origin and the
 * hill slides up past it, so the room and the sun's shadow never have to move.
 */

/** Drop per metre of hill. */
const GRADE = 0.22;
const PITCH = -Math.atan(GRADE);
/** How far behind the leader the camera still follows the last racer, metres. */
const PACK = 24;
/** Metres down the hill to the starting banner. */
const START_AT = 24;
/** Seconds a finished racer takes to coast to a stop. */
const COAST = 2.2;
const TRACK_POINTS = 220;

export interface Skier {
  readonly id: number;
  readonly key: FighterKey;
  readonly color: string;
  readonly label: string;
}

const TUCK = makePose({
  turn: 0, hips: [30], spine: [28], head: [-38], armL: [34, 20], armR: [34, 20], foreL: [74], foreR: [74],
  legL: [54, 12], legR: [54, 12], shinL: [-84], shinR: [-84], stretch: 0.96,
});
const STAND = makePose({
  turn: 0, hips: [10], spine: [10], head: [-10], armL: [30, 24], armR: [30, 24], foreL: [50], foreR: [50],
  legL: [20, 12], legR: [20, 12], shinL: [-30], shinR: [-30],
});

interface Runner {
  readonly actor: Actor;
  readonly skis: Group;
  readonly poles: readonly Group[];
  readonly track: Mesh;
  readonly positions: Float32Array;
  points: number;
  lastX: number;
  lastY: number;
  /** Seconds since crossing the line, null before. */
  coast: number | null;
  coastSpeed: number;
  fallen: boolean;
  cheering: boolean;
}

interface GateView {
  readonly root: Group;
  readonly poles: readonly [Group, Group];
  readonly material: MeshStandardMaterial;
  rattle: number;
  lit: number;
}

export class SkiView {
  readonly world: ToyWorld;
  private hill: Group | null = null;
  private config: SkiConfig | null = null;
  private gates: GateView[] = [];
  private start: Group | null = null;
  private readonly runners = new Map<number, Runner>();
  private ghost: Actor | null = null;
  private ghostSkis: Group | null = null;
  private focus = 0;
  private eyeX = 0;
  private spread = 0;
  /** 0 behind the racers, 1 round in front of them at the finish. */
  private swing = 0;
  private readonly said = new Map<string, number>();
  private fast = 0;
  private streak = 0;
  private far = 1;

  constructor(host: HTMLElement) {
    this.world = new ToyWorld(host, LOOKS.winter);
  }

  load(keys: readonly FighterKey[], onProgress: (done: number) => void): Promise<void> {
    return this.world.load(keys, onProgress);
  }

  /** Start the hill over: a new run, or a different drill. */
  reset(config: SkiConfig): void {
    if (this.config !== config) this.build(config);
    for (const runner of this.runners.values()) {
      runner.points = 0;
      runner.lastX = runner.lastY = 1e9;
      runner.coast = null;
      runner.fallen = false;
      runner.cheering = false;
      runner.track.geometry.setDrawRange(0, 0);
      runner.actor.pose = TUCK;
      runner.actor.act = 'idle';
    }
    for (const gate of this.gates) {
      gate.rattle = gate.lit = 0;
      gate.material.emissive.set('#000000');
    }
    this.focus = 0;
    this.eyeX = 0;
    this.spread = 0;
    this.swing = 0;
  }

  gate(index: number, passed: boolean, playerId: number): void {
    const view = this.gates[index];
    const config = this.config;
    if (!view || !config) return;
    const gate = config.gates[index]!;
    const runner = this.runners.get(playerId);
    if (passed) {
      view.lit = 1;
      for (const side of [-1, 1]) {
        const [x, y, z] = this.at(gate.x + side * gate.halfWidth, gate.y);
        this.world.effects.add({ shape: 'burst', x, y: y + 2.4, z, size: 0.4, grow: 2.2, color: '#ffd23f', life: 0.45 });
        this.world.effects.add({ shape: 'ring', x, y: y + 0.4, z, size: 0.5, grow: 3, color: '#fff1a8', life: 0.5 });
      }
    } else {
      view.rattle = 1;
      runner?.actor.kick(4);
      runner?.actor.flash(0.8, '#ff6a4d');
    }
  }

  /** Words over a racer's head. */
  say(playerId: number, text: string, color: string, size = 0.9): void {
    const runner = this.runners.get(playerId);
    if (!runner) return;
    // Racers side by side get one word between them, not a smear of four.
    const now = performance.now();
    if (now - (this.said.get(text) ?? -1e9) < 500) return;
    this.said.set(text, now);
    const { x, y, z } = runner.actor.group.position;
    this.world.pop(text, [x, y + 2.9, z], color, size * this.far);
  }

  finish(playerId: number, speed: number): void {
    const runner = this.runners.get(playerId);
    if (!runner) return;
    runner.coast = 0;
    runner.coastSpeed = speed;
    const { x, y, z } = runner.actor.group.position;
    this.world.confetti(x, y + 2.5, z, 70);
    this.world.shake.add(0.25);
  }

  retire(playerId: number): void {
    const runner = this.runners.get(playerId);
    if (!runner) return;
    runner.fallen = true;
    runner.actor.pose = null;
    runner.actor.act = 'dizzy';
    this.puff(runner.actor.group.position, 26, 3);
    this.world.shake.add(0.35);
  }

  update(state: SkiState, skiers: readonly Skier[], dt: number): void {
    const { world } = this;
    if (!world.ready) return;
    if (this.config !== state.config) this.reset(state.config);
    this.roster(skiers);

    // Follow those still skiing, but never let their leader get further than
    // PACK ahead. Once everyone is down, the finish.
    const skiing = state.racers.some((racer) => !racer.dnf && !racer.finished);
    let lead = 0;
    let back = Number.POSITIVE_INFINITY;
    for (const racer of state.racers) {
      if (racer.dnf || (skiing && racer.finished)) continue;
      lead = Math.max(lead, racer.y);
      back = Math.min(back, racer.y);
    }
    if (!Number.isFinite(back)) back = lead = this.focus;
    const focus = Math.max(back, lead - PACK);
    this.focus += (focus - this.focus) * (state.t === 0 ? 1 : 1 - Math.exp(-10 * dt));
    if (Math.abs(focus - this.focus) > 30) this.focus = focus;
    this.hill!.position.set(0, this.focus * GRADE, this.focus);

    const count = state.racers.length;
    let middle = 0;
    let speed = 0;
    let shown = 0;
    let across = 0;
    state.racers.forEach((racer, i) => {
      const runner = this.runners.get(racer.id);
      if (!runner) return;
      const { actor } = runner;
      // Everyone starts on the same spot by the rules; stand them side by side
      // and keep them a shoulder apart after, so equal lines do not stack.
      const lane = (i - (count - 1) / 2) * 2 * Math.max(0.45, 1 - racer.y / 24);
      let x = racer.x + lane;
      let y = racer.y;
      let heading = Math.atan(racer.edge * CARVE);
      let edge = racer.edge;
      if (racer.finished) {
        runner.coast = Math.min(COAST, (runner.coast ?? COAST) + dt);
        const t = runner.coast / COAST;
        y = state.config.courseLength + runner.coastSpeed * COAST * 0.4 * (1 - (1 - t) ** 2);
        x += (i - (count - 1) / 2) * 2.4 * t;
        heading = t * (i % 2 ? -1.2 : 1.2);
        edge = Math.sin(t * Math.PI) * (i % 2 ? -1 : 1);
        if (t >= 1 && !runner.cheering) {
          runner.cheering = true;
          actor.pose = null;
          actor.act = 'cheer';
          actor.yaw = -90;
        }
      }
      // Too far behind to be in shot: held at the bottom of the screen.
      const behind = Math.max(0, this.focus - y);
      const drawn = Math.max(y, this.focus);
      const [px, py, pz] = this.at(x, drawn);
      actor.group.position.set(px, py, pz);
      runner.track.position.copy(this.hill!.position);
      const moving = state.phase === 'run' && !racer.finished && !racer.dnf;
      if (!runner.cheering && !runner.fallen) {
        actor.yaw = 90 - (heading * 180) / Math.PI;
        actor.pose = mix(STAND, TUCK, Math.min(1, racer.speed / 14), pose);
      }
      actor.group.rotation.set(runner.cheering ? 0 : PITCH, 0, -edge * 0.42);
      runner.skis.rotation.y = -heading;
      runner.skis.visible = true;
      actor.rim = behind > 0.5 ? 0.15 : 0.6;
      if (actor.tag) actor.tag.visible = !runner.cheering;

      if (moving) {
        this.trace(runner, x, racer.y);
        this.spray(racer.speed, edge, px, py, pz, heading, dt);
      }
      if (!racer.dnf && behind < 1 && !(skiing && racer.finished)) {
        middle += x;
        across += x * x;
        speed = Math.max(speed, moving ? racer.speed : 0);
        shown++;
      }
    });
    if (shown > 0) {
      middle /= shown;
      across = Math.sqrt(Math.max(0, across / shown - middle * middle));
    }

    this.updateGates(dt);
    this.updateGhost(state);
    this.fast += (speed - this.fast) * (1 - Math.exp(-2.5 * dt));
    const rush = Math.min(1, this.fast / 22);
    this.wind(rush, dt);

    const spread = Math.min(PACK, Math.max(0, lead - this.focus));
    this.spread += (spread - this.spread) * (1 - Math.exp(-2 * dt));
    this.eyeX += (middle - this.eyeX) * (1 - Math.exp(-5 * dt));
    const done = state.phase === 'finish';
    const dist = (state.phase === 'ready' ? 6 : 5.2 + rush * 1.8) + this.spread * 0.3 + across * 1.1;
    const height = 3.1 + rush * 0.6 + this.spread * 0.18 + across * 0.2;
    // Backed off to hold a scattered field, the camera would look at it through
    // the starting banner.
    if (this.start) this.start.visible = this.focus < START_AT + 2 || dist < 9;
    // Name tags stay the same size on screen however far the camera backs off.
    const far = Math.max(1, dist / 7);
    for (const { actor } of this.runners.values()) actor.tag?.scale.set(actor.height * 0.62 * far, actor.height * 0.39 * far, 1);
    this.far = far;
    if (done) {
      // Round to the front, to see who made it, low enough on screen to clear
      // the score sheet.
      centre.set(0, 0, 0);
      let n = 0;
      let wide = 0;
      for (const { actor, coast } of this.runners.values()) {
        if (coast === null) continue;
        centre.add(actor.group.position);
        n++;
      }
      if (n === 0) centre.set(...this.at(this.eyeX, this.focus));
      else centre.divideScalar(n);
      for (const { actor, coast } of this.runners.values()) {
        if (coast !== null) wide = Math.max(wide, Math.abs(actor.group.position.x - centre.x));
      }
      const off = 7 + wide * 1.6;
      // Orbit: a straight line from behind to in front would pass through them.
      this.swing = Math.min(1, this.swing + dt / 1.8);
      const t = this.swing * this.swing * (3 - 2 * this.swing);
      const angle = t * (Math.PI - Math.atan2(2.5, off));
      const radius = Math.hypot(2.5, off);
      world.aim(
        [centre.x + Math.sin(angle) * radius, centre.y + 3.2 + wide * 0.3, centre.z + Math.cos(angle) * radius],
        [centre.x, centre.y - 0.4 + 3.1 * t, centre.z - 6 * (1 - t)],
        8,
        dt,
        40,
      );
    } else {
      world.aim(
        [this.eyeX * 0.82, height + dist * GRADE, dist],
        [this.eyeX * 0.94, -0.4 - 7 * GRADE, -7],
        state.t === 0 ? 3 : 12,
        dt,
        40 + rush * 16,
      );
    }
    world.light(0, -10, 24);
    world.render(dt);
  }

  private at(x: number, y: number): [number, number, number] {
    return [x, (this.focus - y) * GRADE, this.focus - y];
  }

  private roster(skiers: readonly Skier[]): void {
    for (const [id, runner] of this.runners) {
      if (skiers.some((skier) => skier.id === id)) continue;
      this.drop(runner);
      this.runners.delete(id);
    }
    for (const skier of skiers) {
      if (!this.runners.has(skier.id)) this.runners.set(skier.id, this.runner(skier, skiers.length > 1));
    }
  }

  private runner(skier: Skier, tagged: boolean): Runner {
    const actor = this.world.cast(skier.key, {
      color: skier.color,
      ...(tagged ? { label: skier.label } : {}),
    });
    actor.pose = TUCK;
    actor.yaw = 90;
    actor.turnRate = 30;
    actor.snap();
    const skis = this.skis(skier.color);
    actor.group.add(skis);
    const poles = (['L', 'R'] as const).map((side) => {
      const pole = this.pole(skier.color);
      actor.hold(pole, side);
      return pole;
    });

    const positions = new Float32Array(TRACK_POINTS * 2 * 2 * 3);
    const index: number[] = [];
    for (let i = 0; i < TRACK_POINTS - 1; i++) {
      for (let lane = 0; lane < 2; lane++) {
        const a = (i * 2 + lane) * 2;
        const b = ((i + 1) * 2 + lane) * 2;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage));
    geometry.setIndex(index);
    geometry.setDrawRange(0, 0);
    const track = new Mesh(geometry, new MeshBasicMaterial({ color: '#8fb2d8', transparent: true, opacity: 0.7, depthWrite: false, side: DoubleSide }));
    track.frustumCulled = false;
    this.world.add(track);
    track.castShadow = false;
    return { actor, skis, poles, track, positions, points: 0, lastX: 1e9, lastY: 1e9, coast: null, coastSpeed: 0, fallen: false, cheering: false };
  }

  private skis(color: string): Group {
    const group = new Group();
    const material = new MeshStandardMaterial({ color, roughness: 0.3 });
    for (const x of [-0.27, 0.27]) {
      const ski = new Mesh(new RoundedBoxGeometry(0.19, 0.07, 2.3, 2, 0.035), material);
      ski.position.set(x, 0.05, -0.15);
      const tip = new Mesh(new RoundedBoxGeometry(0.19, 0.07, 0.34, 2, 0.035), material);
      tip.position.set(x, 0.12, -1.4);
      tip.rotation.x = 0.55;
      ski.castShadow = tip.castShadow = true;
      group.add(ski, tip);
    }
    return group;
  }

  /** A pencil in a fist, pointing down and back. */
  private pole(color: string): Group {
    const group = new Group();
    const pile = new Pile();
    pile.add(new CylinderGeometry(0.035, 0.035, 1.05, 6), '#ffc61a', [0, -0.45, 0]);
    pile.add(new ConeGeometry(0.035, 0.14, 6), '#f3cf9b', [0, -1.04, 0], [Math.PI, 0, 0]);
    pile.add(new SphereGeometry(0.06, 8, 6), color, [0, 0.1, 0]);
    pile.add(new CylinderGeometry(0.1, 0.1, 0.02, 10), '#ee3b24', [0, -0.9, 0]);
    const mesh = new Mesh(pile.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
    mesh.rotation.x = -0.7;
    group.add(mesh);
    return group;
  }

  private drop(runner: Runner): void {
    for (const own of [runner.skis, ...runner.poles]) scrap(own);
    this.world.dismiss(runner.actor);
    this.world.remove(runner.track);
  }

  private trace(runner: Runner, x: number, y: number): void {
    if (Math.hypot(x - runner.lastX, y - runner.lastY) < 0.7) return;
    runner.lastX = x;
    runner.lastY = y;
    const { positions } = runner;
    const stride = 12;
    if (runner.points === TRACK_POINTS) {
      positions.copyWithin(0, stride);
      runner.points--;
    }
    const at = runner.points * stride;
    let n = at;
    for (const ski of [-0.27, 0.27]) {
      for (const edge of [-0.07, 0.07]) {
        positions[n++] = x + ski + edge;
        positions[n++] = -y * GRADE + 0.03;
        positions[n++] = -y;
      }
    }
    runner.points++;
    const { geometry } = runner.track;
    geometry.attributes['position']!.needsUpdate = true;
    geometry.setDrawRange(0, Math.max(0, runner.points - 1) * 12);
  }

  private spray(speed: number, edge: number, x: number, y: number, z: number, heading: number, dt: number): void {
    const { effects, low } = this.world;
    const bite = Math.abs(edge);
    const want = (bite * 70 + 8) * Math.min(1, speed / 12) * (low ? 0.25 : 1) * dt;
    for (let i = Math.floor(want + Math.random()); i > 0; i--) {
      // Thrown off the outside edge, and left behind by a skier going away.
      const out = -Math.sign(edge || Math.random() - 0.5);
      effects.add({
        shape: 'puff',
        x: x + out * 0.4 + Math.sin(heading) * -0.4,
        y: y + 0.15,
        z: z + 0.5 + Math.random() * 0.4,
        vx: out * (0.6 + bite * 5 * Math.random()),
        vy: 0.6 + bite * 3.5 * Math.random(),
        vz: speed * 0.35,
        size: 0.1 + bite * 0.14,
        grow: 0.22 + bite * 0.3,
        color: i % 2 ? '#e4f0ff' : '#a9c8f2',
        alpha: 0.55,
        life: 0.3 + Math.random() * 0.25,
        gravity: 6,
        drag: 2.5,
      });
    }
  }

  /** Lines in the air at the edges of the picture, once it is quick. */
  private wind(rush: number, dt: number): void {
    const { effects, low } = this.world;
    if (low || rush < 0.62) return;
    this.streak += dt * (rush - 0.62) * 60;
    while (this.streak >= 1) {
      this.streak--;
      const side = Math.random() < 0.5 ? -1 : 1;
      const x = this.eyeX + side * (3.5 + Math.random() * 4);
      const y = 0.8 + Math.random() * 4;
      effects.add({
        shape: 'streak', x, y, z: -6 - Math.random() * 8, vx: side * 9, vy: (y - 2.4) * 4, vz: 24,
        size: 0.07, stretch: 16, color: '#ffffff', alpha: 0.7, life: 0.3,
      });
    }
  }

  private puff(at: { x: number; y: number; z: number }, count: number, spread: number): void {
    const { effects, low } = this.world;
    for (let i = 0; i < (low ? count / 3 : count); i++) {
      const angle = i * 2.399;
      effects.add({
        shape: 'puff', x: at.x, y: at.y + 0.4, z: at.z, vx: Math.cos(angle) * spread * (0.3 + (i % 5) / 6), vy: 1 + (i % 4),
        vz: Math.sin(angle) * spread * 0.7, size: 0.5, grow: 1.7, color: i % 3 ? '#ffffff' : '#d6e8ff', life: 0.9, gravity: 3, drag: 2,
      });
    }
  }

  private updateGates(dt: number): void {
    const config = this.config!;
    this.gates.forEach((gate, i) => {
      const y = config.gates[i]!.y;
      gate.root.visible = y - this.focus > -8 && y - this.focus < 150;
      if (gate.rattle > 0) gate.rattle = Math.max(0, gate.rattle - dt * 0.9);
      if (gate.lit > 0) gate.lit = Math.max(0.35, gate.lit - dt * 0.8);
      const swing = Math.sin(this.world.time * 38) * gate.rattle * 0.3;
      gate.poles[0].rotation.z = swing;
      gate.poles[1].rotation.z = -swing * 0.8;
      if (gate.rattle > 0) gate.material.emissive.setRGB(gate.rattle * 0.6, 0, 0);
      else gate.material.emissive.setRGB(gate.lit * 0.9, gate.lit * 0.62, 0);
    });
  }

  private updateGhost(state: SkiState): void {
    const at = state.phase === 'run' ? state.ghostPos : null;
    if (!state.ghost) {
      if (this.ghost) this.ghost.group.visible = false;
      return;
    }
    if (!this.ghost) {
      const ghost = this.world.cast(this.runners.values().next().value?.actor.key ?? 'bolt', { color: '#7fd4ff', label: '고스트' });
      ghost.pose = TUCK;
      ghost.yaw = 90;
      ghost.rim = 1.6;
      ghost.snap();
      this.ghostSkis = this.skis('#bfe9ff');
      ghost.group.add(this.ghostSkis);
      ghost.group.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        const material = node.material as MeshStandardMaterial;
        material.transparent = true;
        material.opacity = 0.34;
        node.castShadow = false;
      });
      this.ghost = ghost;
    }
    this.ghost.group.visible = at !== null && at.y - this.focus > -1;
    if (at) {
      this.ghost.group.position.set(...this.at(at.x, at.y));
      this.ghost.group.rotation.x = PITCH;
    }
  }

  private build(config: SkiConfig): void {
    const { world } = this;
    if (this.hill) world.remove(this.hill);
    this.config = config;
    const hill = new Group();
    const length = config.courseLength;
    const from = -50;
    const to = length + 110;
    const half = config.laneHalfWidth + 1.4;
    const drop = (y: number): number => -y * GRADE;
    const roll = dice(7);

    const snow = new Mesh(slopeStrip(from, to, half), new MeshStandardMaterial({ map: quiltTexture(), roughness: 0.92, envMapIntensity: 0.4 }));
    hill.add(snow);

    const wood = woodTexture(LOOKS.winter);
    wood.wrapS = wood.wrapT = RepeatWrapping;
    wood.repeat.set(12, (to - from + 200) / 22);
    const desk = new Mesh(new PlaneGeometry(240, Math.hypot(1, GRADE) * (to - from + 200)), new MeshStandardMaterial({ map: wood, roughness: 0.7 }));
    desk.rotation.x = -Math.PI / 2 + PITCH;
    desk.position.set(0, drop((from + to) / 2) - 6, -(from + to) / 2);
    hill.add(desk);

    // Scenery in slices, so that what is behind the camera is not drawn.
    const paintable = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
    const scenery = new Pile();
    for (let y = -20; y < to - 20; y += 7) {
      for (const side of [-1, 1]) {
        const x = side * (config.laneHalfWidth + 0.5 + roll() * 0.8);
        const at = y + roll() * 5;
        if (roll() < 0.68) pine(scenery, x, drop(at), -at, 0.8 + roll() * 0.7, roll);
        else snowman(scenery, x, drop(at), -at, 0.7 + roll() * 0.4);
        // And the things on the desk that the duvet lies over.
        if (roll() < 0.3) books(scenery, side * (half + 6 + roll() * 9), drop(at) - 6, -at, roll);
        else if (roll() < 0.4) pine(scenery, side * (half + 3 + roll() * 12), drop(at) - 6, -at, 2 + roll(), roll);
        // A short marker every few metres, for the sense of speed.
        scenery.add(new CylinderGeometry(0.06, 0.06, 1, 5), '#8a94a6', [side * config.laneHalfWidth, drop(y) + 0.5, -y]);
        scenery.add(new SphereGeometry(0.17, 8, 6), '#ff7a1a', [side * config.laneHalfWidth, drop(y) + 1.05, -y]);
      }
    }
    for (const gate of config.gates) {
      const inward = gate.side === 'right' ? 1 : -1;
      const color = gate.side === 'right' ? '#ff5a45' : '#2f8fe8';
      // Chevrons on the snow: which way the course turns here.
      for (let n = 0; n < 3; n++) {
        const x = gate.x + inward * (n * 0.85 - 0.6);
        for (const arm of [-1, 1]) {
          scenery.add(new BoxGeometry(0.22, 0.05, 0.95), color, [x, drop(gate.y) + 0.05, -gate.y + arm * 0.3], [PITCH, arm * inward * 0.75, 0]);
        }
      }
    }
    if (config.showsLine) {
      for (let y = 2; y < length; y += 2.6) {
        const x = idealX(config, y);
        const turn = Math.atan((idealX(config, y + 1) - idealX(config, y - 1)) / 2);
        scenery.add(new BoxGeometry(0.28, 0.04, 1.5), '#4f7bff', [x, drop(y) + 0.04, -y], [PITCH, -turn, 0]);
      }
    }
    for (const geometry of scenery.tiles(70)) hill.add(new Mesh(geometry, paintable));

    this.start = this.arch(hill, START_AT, 8, '출발', '#2f8fe8');
    this.arch(hill, length, 9.5, '결승', '#ee3b24');
    const checks = new Pile();
    for (let x = -config.laneHalfWidth, i = 0; x < config.laneHalfWidth; x++, i++) {
      for (const row of [0, 1]) {
        checks.add(new BoxGeometry(1, 0.05, 0.8), (i + row) % 2 ? '#24140f' : '#ffffff', [x + 0.5, drop(length + row * 0.8) + 0.05, -length - row * 0.8], [PITCH, 0, 0]);
      }
    }
    hill.add(new Mesh(checks.build(), paintable));

    this.gates = config.gates.map((gate) => {
      const root = new Group();
      const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, side: DoubleSide });
      const color = gate.side === 'right' ? '#ff4330' : '#1d7fe0';
      const poles = [-1, 1].map((side) => {
        const pole = new Group();
        const pile = new Pile();
        pile.add(new CylinderGeometry(0.075, 0.075, 2.9, 7), '#d7dde6', [0, 1.45, 0]);
        pile.add(new SphereGeometry(0.27, 14, 10), color, [0, 3, 0], [0, 0, 0], [1, 0.9, 1]);
        pile.add(new CylinderGeometry(0.34, 0.4, 0.18, 14), color, [0, 0.09, 0]);
        pile.add(new BoxGeometry(1.5, 0.95, 0.07), color, [-side * 0.8, 2.15, 0]);
        pile.add(new BoxGeometry(1.5, 0.2, 0.09), '#ffffff', [-side * 0.8, 2.15, 0]);
        pole.add(new Mesh(pile.build(), material));
        pole.position.set(side * gate.halfWidth, 0, 0);
        root.add(pole);
        return pole;
      }) as [Group, Group];
      root.position.set(gate.x, drop(gate.y), -gate.y);
      hill.add(root);
      return { root, poles, material, rattle: 0, lit: 0 };
    });

    world.add(hill);
    snow.castShadow = desk.castShadow = false;
    this.hill = hill;
    // Tracks and the ghost belong to the old hill.
    for (const runner of this.runners.values()) runner.points = 0;
  }

  /** Two giant pencils and a strip of paper between them. */
  private arch(hill: Group, y: number, reach: number, word: string, color: string): Group {
    const pile = new Pile();
    for (const side of [-1, 1]) {
      const x = side * reach;
      pile.add(new CylinderGeometry(0.42, 0.42, 5.6, 6), '#ffc61a', [x, 2.8, 0]);
      pile.add(new CylinderGeometry(0.44, 0.44, 0.35, 6), '#c9d1da', [x, 5.7, 0]);
      pile.add(new CylinderGeometry(0.42, 0.42, 0.6, 6), '#ff8ab3', [x, 6.15, 0]);
    }
    const posts = new Mesh(pile.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
    const map = paint(1024, 128, (g) => {
      g.fillStyle = color;
      g.fillRect(0, 0, 1024, 128);
      g.fillStyle = '#fff4dc';
      for (let i = 0; i < 1024; i += 64) {
        g.fillRect(i, 0, 32, 14);
        g.fillRect(i + 32, 114, 32, 14);
      }
      g.font = "900 84px 'Apple SD Gothic Neo', 'Pretendard', 'Malgun Gothic', sans-serif";
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const x of [220, 512, 804]) g.fillText(word, x, 68);
    });
    const banner = new Mesh(new PlaneGeometry(reach * 2, reach / 4), new MeshBasicMaterial({ map, toneMapped: false, side: DoubleSide }));
    banner.position.set(0, 4.9, 0);
    const group = new Group();
    group.add(posts, banner);
    group.position.set(0, -y * GRADE, -y);
    hill.add(group);
    return group;
  }

  dispose(): void {
    for (const runner of this.runners.values()) this.drop(runner);
    this.runners.clear();
    if (this.ghostSkis) scrap(this.ghostSkis);
    this.ghost = this.ghostSkis = null;
    this.gates = [];
    this.hill = null;
    this.config = null;
    this.world.dispose();
  }
}

const pose = makePose();
const centre = new Vector3();

/** Meshes hung on an actor are not the world's to throw away. */
function scrap(root: Group): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    (node.material as MeshStandardMaterial).dispose();
  });
}

/** The duvet: flat where it is skied, rolled over at both edges down to the desk. */
function slopeStrip(from: number, to: number, half: number): BufferGeometry {
  const section: ReadonlyArray<readonly [number, number]> = [
    [-half - 2.2, -6], [-half - 2, -2.4], [-half - 1.2, -0.7], [-half, 0], [0, 0], [half, 0], [half + 1.2, -0.7], [half + 2, -2.4], [half + 2.2, -6],
  ];
  const rows = Math.ceil((to - from) / 8);
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let row = 0; row <= rows; row++) {
    const y = from + ((to - from) * row) / rows;
    for (const [x, lift] of section) {
      position.push(x, -y * GRADE + lift, -y);
      uv.push(x / 8, y / 8);
    }
  }
  const width = section.length;
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < width - 1; i++) {
      const a = row * width + i;
      const b = a + width;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** White cloth with a stitched diamond, so the snow is seen to move. */
function quiltTexture() {
  const map = paint(256, 256, (g) => {
    g.fillStyle = '#eef5fd';
    g.fillRect(0, 0, 256, 256);
    const roll = dice(3);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = roll() > 0.5 ? '#ffffff' : '#d8e6f6';
      g.beginPath();
      g.arc(roll() * 256, roll() * 256, 0.6 + roll() * 1.8, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = '#a9c4e8';
    g.lineWidth = 3;
    g.setLineDash([9, 7]);
    for (let k = -256; k <= 256; k += 128) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k + 256, 256);
      g.moveTo(k + 256, 0);
      g.lineTo(k, 256);
      g.stroke();
    }
  });
  map.wrapS = map.wrapT = RepeatWrapping;
  map.anisotropy = 8;
  return map;
}

/** A pine made of green pencils: a stubby trunk and three sharpened tiers. */
function pine(pile: Pile, x: number, y: number, z: number, s: number, roll: () => number): void {
  const greens = ['#2e8f57', '#3aa866', '#257a4b'];
  const green = greens[Math.floor(roll() * greens.length)]!;
  pile.add(new CylinderGeometry(0.22 * s, 0.22 * s, 0.9 * s, 6), '#a8693c', [x, y + 0.45 * s, z]);
  for (let tier = 0; tier < 3; tier++) {
    const wide = (1.15 - tier * 0.27) * s;
    pile.add(new ConeGeometry(wide, 1.35 * s, 6), green, [x, y + (1.35 + tier * 0.72) * s, z], [0, tier * 0.5, 0]);
    pile.add(new ConeGeometry(wide * 0.45, 0.6 * s, 6), '#ffffff', [x, y + (1.75 + tier * 0.72) * s, z], [0, tier * 0.5, 0]);
  }
  pile.add(new ConeGeometry(0.11 * s, 0.34 * s, 6), '#2c2a33', [x, y + 3.55 * s, z]);
}

function snowman(pile: Pile, x: number, y: number, z: number, s: number): void {
  pile.add(new SphereGeometry(0.62 * s, 12, 9), '#fbfdff', [x, y + 0.5 * s, z]);
  pile.add(new SphereGeometry(0.42 * s, 12, 9), '#fbfdff', [x, y + 1.3 * s, z]);
  pile.add(new ConeGeometry(0.08 * s, 0.4 * s, 6), '#ff7a1a', [x, y + 1.3 * s, z + 0.55 * s], [Math.PI / 2, 0, 0]);
  for (const eye of [-0.14, 0.14]) pile.add(new SphereGeometry(0.055 * s, 6, 5), '#24140f', [x + eye * s, y + 1.44 * s, z + 0.38 * s]);
  pile.add(new CylinderGeometry(0.3 * s, 0.34 * s, 0.34 * s, 10), '#ee3b24', [x, y + 1.82 * s, z]);
}

function books(pile: Pile, x: number, y: number, z: number, roll: () => number): void {
  const colors = ['#ee3b24', '#2f8fe8', '#ffc61a', '#7a58c9', '#2ed573'];
  let top = y;
  for (let n = 0; n < 2 + Math.floor(roll() * 3); n++) {
    const w = 5 + roll() * 2;
    const turn = (roll() - 0.5) * 0.6;
    pile.add(new BoxGeometry(w, 0.9, w * 0.7), '#fff6e4', [x, top + 0.55, z], [0, turn, 0]);
    pile.add(new BoxGeometry(w + 0.3, 0.3, w * 0.7 + 0.3), colors[Math.floor(roll() * colors.length)]!, [x, top + 1.15, z], [0, turn, 0]);
    top += 1.2;
  }
}
