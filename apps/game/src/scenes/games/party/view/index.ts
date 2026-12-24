import {
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  SphereGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FIGHTER_KEYS, type FighterKey } from '../../brawl/types.js';
import { makePose, mix } from '../../brawl/view/poses.js';
import { paint } from '../../brawl/view/stage.js';
import type { Actor } from '../../table/actor.js';
import { LOOKS } from '../../table/room.js';
import { ToyWorld } from '../../table/world.js';
import { TRAY, type PartyEvent, type PartyState, type Runner } from '../types.js';
import { Coins, DEPTH, RIM, WALL, buildTin, floorFor, plainFloor, type Floor } from './arena.js';

/**
 * Desk Party, drawn. Reads the rules' state and the events of each tick, and
 * writes to neither.
 */

export interface Player {
  readonly id: number;
  readonly key: FighterKey;
  readonly color: string;
  readonly label: string;
  readonly cpu: boolean;
}

const PITCH = 0.92;
const FOV = 34;

const LUNGE = makePose({
  spine: [34], head: [-18], armL: [92, 8], armR: [92, 8], foreL: [8], foreR: [8],
  legL: [42], legR: [-46], shinL: [-22], shinR: [-30], dx: 0.08, stretch: 0.92,
});
const CARRY = [1, -1].map((side) =>
  makePose({
    spine: [6], head: [-4], armL: [166, 14], armR: [166, 14], foreL: [8], foreR: [8],
    legL: [34 * side, 6], legR: [-34 * side, 6], shinL: [-30], shinR: [-30],
  }),
);

interface Spot {
  x: number;
  y: number;
  z: number;
}

interface Fling extends Spot {
  vx: number;
  vy: number;
  vz: number;
  t: number;
}

interface Body {
  actor: Actor;
  readonly from: Spot;
  readonly to: Spot;
  fling: Fling | null;
  /** Its place on the rim once it is out, or -1. */
  seat: number;
  /** Its own, because the two bomb holders swing differently. */
  readonly carry: Float32Array;
}

export class PartyView {
  ready = false;
  readonly world: ToyWorld;
  private readonly bodies = new Map<number, Body>();
  private readonly actors = new Map<string, Actor>();
  private floor: Floor | null = null;
  private shown: object | null = null;
  private readonly coins: Coins;
  private readonly bombs: Array<{ group: Group; fuse: Mesh[]; body: MeshStandardMaterial; ring: Mesh }> = [];
  private podium: Group | null = null;
  private mode: 'select' | 'play' | 'podium' = 'select';
  private since = 0;
  /** Seconds since the round was decided. */
  private decided = 0;
  private out = 0;
  private sparks = 0;

  constructor(host: HTMLElement) {
    this.world = new ToyWorld(host, LOOKS.day);
    this.coins = new Coins(this.world.low);
  }

  get portraits(): ToyWorld['portraits'] {
    return this.world.portraits;
  }

  async load(onProgress: (done: number) => void): Promise<void> {
    await this.world.load(FIGHTER_KEYS, onProgress);
    if (!this.world.ready) return;
    buildTin(this.world);
    this.world.add(this.coins.group);
    this.coins.group.traverse((node) => (node.castShadow = false));
    for (let i = 0; i < 3; i++) this.bombs.push(this.makeBomb());
    this.world.light(0, 0, TRAY + 3);
    this.ready = true;
  }

  // ---- what is on the floor ----------------------------------------------

  private setFloor(floor: Floor | null): void {
    if (this.floor) {
      this.floor.group.traverse((node) => {
        if (node instanceof InstancedMesh) node.dispose();
      });
      this.world.remove(this.floor.group);
    }
    this.floor = floor;
    if (!floor) return;
    this.world.add(floor.group);
    floor.group.traverse((node) => {
      if (node instanceof Mesh && node.material instanceof MeshBasicMaterial) node.castShadow = false;
    });
  }

  private makeBomb(): (typeof this.bombs)[number] {
    const group = new Group();
    const body = new MeshStandardMaterial({ color: '#23213a', roughness: 0.22, metalness: 0.4 });
    const ball = new Mesh(new SphereGeometry(0.66, 24, 18), body);
    const cap = new Mesh(new CylinderGeometry(0.2, 0.24, 0.24, 16), new MeshStandardMaterial({ color: '#ffc61a', roughness: 0.3, metalness: 0.6 }));
    cap.position.y = 0.68;
    const cord = new MeshStandardMaterial({ color: '#f4e7c8', roughness: 0.9 });
    const fuse = Array.from({ length: 9 }, (_, i) => {
      const bead = new Mesh(new SphereGeometry(0.075, 8, 6), cord);
      bead.position.set(Math.sin(i * 0.22) * 0.55, 0.84 + Math.sin(i * 0.3) * 0.34, 0);
      return bead;
    });
    const eyes = [-0.2, 0.2].map((x) => {
      const eye = new Mesh(new SphereGeometry(0.11, 10, 8), new MeshBasicMaterial({ color: '#ffffff' }));
      eye.position.set(x, 0.1, 0.62);
      return eye;
    });
    group.add(ball, cap, ...fuse, ...eyes);
    const ring = new Mesh(
      new RingGeometry(0.85, 1.35, 40),
      new MeshBasicMaterial({ color: '#ff1f12', transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    this.world.add(group);
    this.world.add(ring);
    ring.castShadow = false;
    group.visible = ring.visible = false;
    return { group, fuse, body, ring };
  }

  // ---- who is here ----------------------------------------------------------

  private actorOf(player: Player): Actor {
    // Kept for the life of the picture: a toy is not cheap to make again.
    const key = `${player.id}:${player.key}:${player.color}`;
    let actor = this.actors.get(key);
    if (!actor) {
      actor = this.world.cast(player.key, { color: player.color, label: player.label, ring: true, height: TOY });
      actor.rim = 1.3;
      // Over the paint cells and the biscuit icing.
      if (actor.ring) actor.ring.position.y = 0.12;
      const scale = player.cpu ? 0.74 : 1.04;
      actor.tag?.scale.multiplyScalar(scale);
      if (actor.tag) actor.tag.position.y = actor.height * (player.cpu ? 1.3 : 1.42);
      this.actors.set(key, actor);
    }
    return actor;
  }

  /** Exactly these toys are in the game from now on. */
  setPlayers(players: readonly Player[]): void {
    const wanted = new Set<Actor>();
    const gone = new Set(this.bodies.keys());
    for (const player of players) {
      const actor = this.actorOf(player);
      wanted.add(actor);
      gone.delete(player.id);
      const body = this.bodies.get(player.id);
      if (body?.actor === actor) continue;
      const at = body ? body.to : { x: 0, y: 0, z: 0 };
      // A new toy drops in from above.
      actor.group.position.set(at.x, 9, at.z);
      actor.kick(2);
      if (body) body.actor = actor;
      else this.bodies.set(player.id, { actor, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 }, fling: null, seat: -1, carry: makePose() });
    }
    for (const id of gone) this.bodies.delete(id);
    for (const actor of this.actors.values()) actor.group.visible = wanted.has(actor);
  }

  // ---- select -----------------------------------------------------------------

  select(players: ReadonlyArray<Player & { readonly ready: boolean }>): void {
    if (this.mode !== 'select' || !this.floor) {
      this.mode = 'select';
      this.since = 0;
      this.shown = null;
      this.clearStage();
      this.setFloor(plainFloor());
    }
    this.setPlayers(players);
    players.forEach((player, i) => {
      const body = this.bodies.get(player.id)!;
      const x = (i - (players.length - 1) / 2) * 1.85;
      Object.assign(body.to, { x, y: 0, z: 4.2 - (x * x) / 26 });
      Object.assign(body.from, body.to);
      body.actor.pose = null;
      body.actor.air = false;
      body.actor.act = player.ready ? 'cheer' : 'idle';
      body.actor.yaw = -90 + x * 2.5;
    });
  }

  private clearStage(): void {
    this.coins.clear();
    for (const bomb of this.bombs) bomb.group.visible = bomb.ring.visible = false;
    if (this.podium) this.world.remove(this.podium);
    this.podium = null;
    this.out = 0;
    for (const body of this.bodies.values()) {
      body.fling = null;
      body.seat = -1;
    }
  }

  // ---- play -------------------------------------------------------------------

  /** A new game on the floor, if this state has one that is not there yet. */
  private sync(state: PartyState, colorOf: (id: number) => string): void {
    if (this.mode === 'play' && this.shown === state.game) return;
    this.mode = 'play';
    this.shown = state.game;
    this.since = 0;
    this.clearStage();
    this.setFloor(floorFor(state, colorOf));
    for (const runner of state.runners) {
      const body = this.bodies.get(runner.id);
      if (!body) continue;
      Object.assign(body.to, { x: runner.x, y: runner.y, z: runner.z });
      Object.assign(body.from, body.to);
      body.actor.group.position.set(runner.x, runner.y + 6, runner.z);
      body.actor.yaw = (-runner.facing * 180) / Math.PI;
      body.actor.snap();
    }
  }

  tick(state: PartyState, events: readonly PartyEvent[], colorOf: (id: number) => string): void {
    if (!this.ready) return;
    this.sync(state, colorOf);
    // Before the loop: it seats whoever is out, and they have to be thrown first.
    for (const event of events) this.react(event, state);
    for (const runner of state.runners) {
      const body = this.bodies.get(runner.id);
      if (!body) continue;
      Object.assign(body.from, body.to);
      Object.assign(body.to, { x: runner.x, y: runner.y, z: runner.z });
      if (Math.hypot(body.to.x - body.from.x, body.to.z - body.from.z) > 3) Object.assign(body.from, body.to);
      // Back in: practice brings everybody back.
      if (!runner.out && (body.fling || body.seat >= 0)) {
        body.fling = null;
        body.seat = -1;
        this.out = Math.max(0, this.out - 1);
        body.actor.group.position.set(runner.x, 6, runner.z);
      }
      // Somebody already out when this picture was made.
      if (runner.out && !body.fling && body.seat < 0) body.seat = this.out++;
    }
  }

  private react(event: PartyEvent, state: PartyState): void {
    const { world } = this;
    const who = (id: number): Runner | undefined => state.runners.find((runner) => runner.id === id);
    switch (event.kind) {
      case 'jump':
        this.bodies.get(event.id)?.actor.kick(2.4);
        break;
      case 'land': {
        const runner = who(event.id);
        this.bodies.get(event.id)?.actor.kick(-Math.min(4, 1 + event.speed * 0.3));
        if (runner) this.dust(runner.x, runner.z, 4);
        break;
      }
      case 'lunge': {
        const runner = who(event.id);
        if (runner) this.dust(runner.x, runner.z, 6);
        break;
      }
      case 'bump': {
        const big = Math.min(1, event.force / 12);
        world.effects.add({ shape: 'burst', x: event.x, y: 1.1, z: event.z, size: 0.8 + big, grow: 1.8 + big * 2, color: '#ffe45c', life: 0.22 });
        this.bodies.get(event.id)?.actor.flash(0.7);
        this.bodies.get(event.id)?.actor.kick(5);
        world.shake.add(0.08 + big * 0.22);
        break;
      }
      case 'out': {
        const runner = who(event.id);
        const body = this.bodies.get(event.id);
        if (!runner || !body || body.fling || body.seat >= 0) break;
        const by = event.by === null ? undefined : who(event.by);
        const dx = runner.x - (by?.x ?? 0);
        const dz = runner.z - (by?.z ?? 0);
        const length = Math.hypot(dx, dz) || 1;
        const key = state.game.key;
        const push = key === 'tiles' ? 0.4 : key === 'bomb' ? 2 : 7;
        // A bar leaves its blow on the runner; fly with that.
        const struck = key === 'rope' && Math.hypot(runner.vx, runner.vz) > 1;
        body.fling = {
          x: runner.x, y: runner.y, z: runner.z, t: 0,
          vx: struck ? runner.vx : (dx / length) * push,
          vz: struck ? runner.vz : (dz / length) * push,
          vy: key === 'tiles' ? Math.min(1, runner.vy) : key === 'bomb' ? 15 : Math.max(8, runner.vy),
        };
        world.pop('아웃!', [runner.x, 2.6, runner.z], '#ff5a45', 1.7);
        break;
      }
      case 'boom': {
        const { x, z } = event;
        world.shake.add(0.85);
        world.effects.add({ shape: 'burst', x, y: 1.6, z, size: 2, grow: 9, color: '#ffd23f', life: 0.45, glow: 0.7 });
        world.effects.add({ shape: 'ring', x, y: 0.6, z, size: 1, grow: 11, color: '#ffffff', life: 0.5 });
        for (let i = 0; i < (world.low ? 8 : 22); i++) {
          const a = i * 2.399;
          world.effects.add({ shape: 'puff', x, y: 1, z, vx: Math.cos(a) * (2 + (i % 4)), vy: 1 + (i % 5), vz: Math.sin(a) * (2 + (i % 4)), size: 1, grow: 2.6, color: i % 3 ? '#4a4258' : '#ff8a2b', life: 0.9, drag: 2 });
        }
        world.pop('펑!', [x, 3.6, z], '#ffc61a', 2.6);
        break;
      }
      case 'pass': {
        const to = who(event.to);
        if (to) world.pop('받아라!', [to.x, 3.6, to.z], '#ff5a45', 1.2);
        this.bodies.get(event.to)?.actor.kick(4);
        break;
      }
      case 'coin':
        world.effects.add({ shape: 'star', x: event.x, y: 1.4, z: event.z, size: event.worth > 1 ? 1.2 : 0.6, grow: 0.2, color: '#ffe45c', life: 0.35, spin: 6, glow: 0.6 });
        if (event.worth > 1) world.pop(`+${event.worth}`, [event.x, 2.4, event.z], '#ffc61a', 1.3);
        break;
      case 'spill': {
        const runner = who(event.id);
        if (runner) world.pop(`-${event.count}`, [runner.x, 2.6, runner.z], '#ff5a45', 1.2);
        break;
      }
      case 'whack': {
        const runner = who(event.id);
        if (!runner) break;
        world.effects.add({ shape: 'burst', x: runner.x, y: 1.2, z: runner.z, size: 1.5, grow: 3.4, color: '#ffffff', life: 0.25 });
        world.shake.add(0.3);
        world.pop(runner.out ? '딱!' : '한 번 봐줌!', [runner.x, 3.2, runner.z], '#ffffff', 1.3);
        break;
      }
      default:
        break;
    }
  }

  private dust(x: number, z: number, count: number): void {
    for (let i = 0; i < (this.world.low ? 2 : count); i++) {
      const a = i * 2.399 + x;
      this.world.effects.add({ shape: 'puff', x, y: 0.15, z, vx: Math.cos(a) * 2, vy: 0.6, vz: Math.sin(a) * 2, size: 0.25, grow: 0.7, color: '#fff4dc', alpha: 0.7, life: 0.35, drag: 4 });
    }
  }

  /** The round's best, on the desk in front of the tin while the points count up. */
  private bow(state: PartyState): readonly Runner[] {
    if (state.phase !== 'scored' || state.mode === 'practice' || this.decided < BOW_AFTER) return [];
    return state.runners.filter((runner) => runner.place === 1);
  }

  private bodyOf(runner: Runner, body: Body, alpha: number, dt: number, state: PartyState, best: readonly Runner[]): void {
    const { actor, from, to, fling } = body;
    const at = actor.group.position;
    if (actor.ring) actor.ring.visible = true;
    const bow = best.indexOf(runner);
    if (bow >= 0) {
      const spot = bowSpot(bow, best.length);
      const t = Math.min(1, (this.decided - BOW_AFTER - bow * 0.04) / 0.4);
      // Up out of sight and down in front, rather than through the tin.
      at.set(spot.x, spot.y + 9 * (1 - Math.max(0, t)) ** 2, spot.z);
      actor.pose = null;
      actor.air = t < 1;
      actor.act = t < 1 ? 'fall' : 'cheer';
      actor.yaw = -90;
      return;
    }
    if (fling) {
      fling.t += dt;
      fling.vy -= 26 * dt;
      fling.x += fling.vx * dt;
      fling.y += fling.vy * dt;
      fling.z += fling.vz * dt;
      at.set(fling.x, fling.y, fling.z);
      actor.pose = null;
      actor.air = true;
      actor.act = 'tumble';
      actor.speed = 9;
      if (actor.ring) actor.ring.visible = false;
      if (fling.t > 1.3 || fling.y < -DEPTH_OUT) {
        body.fling = null;
        body.seat = this.out++;
        at.y = 8;
      }
      return;
    }
    if (body.seat >= 0) {
      // Watching from the back of the rim.
      const side = body.seat % 2 ? 1 : -1;
      const angle = -Math.PI / 2 + side * Math.ceil(body.seat / 2) * 0.23;
      const x = Math.cos(angle) * (WALL + 0.2);
      const z = Math.sin(angle) * (WALL + 0.2);
      at.set(x, at.y + (RIM + 0.26 - at.y) * Math.min(1, dt * 10), z);
      actor.pose = null;
      actor.air = false;
      actor.act = state.phase === 'play' ? 'idle' : 'clap';
      actor.face(-x, -z);
      return;
    }
    const x = from.x + (to.x - from.x) * alpha;
    const y = from.y + (to.y - from.y) * alpha;
    const z = from.z + (to.z - from.z) * alpha;
    // Drops in at the start of a round, then stays where the rules have it.
    at.set(x, at.y > y + 1 && runner.grounded ? Math.max(y, at.y - 18 * dt) : y, z);
    const speed = Math.hypot(runner.vx, runner.vz);
    actor.yaw = (-runner.facing * 180) / Math.PI;
    actor.speed = Math.max(3, speed);
    actor.air = !runner.grounded;
    actor.pose = null;
    if (state.phase === 'scored') {
      actor.air = false;
      actor.act = runner.place === 1 ? 'cheer' : runner.place <= 3 ? 'clap' : 'dizzy';
      actor.yaw = -90;
    } else if (runner.stun > 0) actor.act = speed > 4 ? 'tumble' : 'dizzy';
    else if (runner.lunge > 0) actor.pose = LUNGE;
    else if (!runner.grounded) actor.act = runner.vy > 0 ? 'jump' : 'fall';
    else actor.act = speed > 0.6 ? 'run' : 'idle';
    if (state.game.key === 'bomb' && state.phase !== 'scored' && state.game.bombs.some((bomb) => bomb.holder === runner.id)) {
      const swing = speed > 0.6 ? (Math.sin(this.world.time * 16) + 1) / 2 : 0.5;
      actor.pose = mix(CARRY[0]!, CARRY[1]!, swing, body.carry);
      actor.flash(0.34 + 0.22 * Math.sin(this.world.time * 14), '#ff2010');
    }
  }

  private drawBombs(state: PartyState, dt: number): void {
    const bombs = state.game.key === 'bomb' && state.phase !== 'scored' && state.phase !== 'over' ? state.game.bombs : [];
    this.sparks += dt;
    const spark = this.sparks > 0.03;
    if (spark) this.sparks = 0;
    this.bombs.forEach((view, i) => {
      const bomb = bombs[i];
      const body = bomb && this.bodies.get(bomb.holder);
      view.group.visible = view.ring.visible = !!body && !body.fling && body.seat < 0;
      if (!bomb || !body || !view.group.visible) return;
      const at = body.actor.group.position;
      const fraction = Math.max(0, Math.min(1, bomb.left / bomb.fuse));
      const hot = 1 - Math.min(1, bomb.left / 180);
      const pulse = Math.max(0, Math.sin(this.world.time * (6 + (1 - fraction) * 22)));
      view.group.position.set(at.x, at.y + TOY * 2.05, at.z);
      view.group.scale.setScalar(1 + pulse * 0.14 * (0.4 + hot));
      view.body.color.set('#23213a').lerp(RED, pulse * hot);
      view.ring.position.set(at.x, 0.06, at.z);
      view.ring.scale.setScalar(1 + pulse * 0.22);
      const beads = Math.max(1, Math.ceil(fraction * view.fuse.length));
      view.fuse.forEach((bead, k) => (bead.visible = k < beads));
      if (!spark) return;
      const tip = view.fuse[beads - 1]!.position;
      const a = Math.random() * 6.28;
      this.world.effects.add({
        shape: 'streak', x: view.group.position.x + tip.x, y: view.group.position.y + tip.y, z: view.group.position.z,
        vx: Math.cos(a) * 3, vy: Math.sin(a) * 3, size: 0.16, stretch: 3, color: Math.random() > 0.5 ? '#ffd23f' : '#ff8a2b', life: 0.22, gravity: 6,
      });
      this.world.effects.add({ shape: 'star', x: view.group.position.x + tip.x, y: view.group.position.y + tip.y, z: view.group.position.z, size: 0.55, grow: 0.2, color: '#fff2b0', life: 0.08, glow: 0.8 });
    });
  }

  // ---- podium -----------------------------------------------------------------

  /** Three stacks of books for the best three, everybody else round them. */
  showPodium(order: readonly number[], places: readonly number[]): void {
    this.mode = 'podium';
    this.since = 0;
    this.shown = null;
    this.clearStage();
    this.setFloor(plainFloor());
    const steps = [
      { x: 0, height: 2.6, color: '#ffc61a' },
      { x: -2.9, height: 1.8, color: '#cfd8e3' },
      { x: 2.9, height: 1.2, color: '#e08a4a' },
    ];
    const podium = new Group();
    steps.forEach((step, i) => {
      if (i >= order.length) return;
      const block = new Mesh(new RoundedBoxGeometry(2.7, step.height, 2.4, 3, 0.2), new MeshStandardMaterial({ color: step.color, roughness: 0.35, metalness: 0.25 }));
      block.position.set(step.x, step.height / 2, 0);
      const map = paint(128, 128, (g) => {
        g.fillStyle = '#24140f';
        g.font = "900 100px 'Apple SD Gothic Neo', sans-serif";
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        // A shared place is written as what it is.
        g.fillText(String(places[i]), 64, 70);
      });
      const number = new Mesh(new RoundedBoxGeometry(1, 1, 0.04, 1, 0.01), new MeshBasicMaterial({ map, transparent: true }));
      number.position.set(step.x, step.height / 2, 1.23);
      podium.add(block, number);
    });
    this.podium = this.world.add(podium);
    order.forEach((id, i) => {
      const body = this.bodies.get(id);
      if (!body) return;
      const step = steps[i];
      let x: number;
      let y = 0;
      let z = 0;
      if (step) {
        x = step.x;
        y = step.height;
      } else {
        const k = i - 3;
        const side = k % 2 ? 1 : -1;
        const row = Math.floor(k / 2);
        x = side * (5.2 + (row % 2) * 1.6);
        z = 3.4 - row * 1.9;
      }
      Object.assign(body.to, { x, y, z });
      body.actor.group.position.set(x, y + 7 + i * 0.6, z);
      body.actor.yaw = -90 + x * 4;
      body.actor.pose = null;
      body.actor.air = false;
      body.actor.act = places[i] === 1 ? 'cheer' : 'clap';
      body.actor.snap();
    });
  }

  // ---- every frame ------------------------------------------------------------

  render(state: PartyState | null, alpha: number, dt: number): void {
    if (!this.ready) return;
    const { world } = this;
    this.since += dt;
    if (this.mode === 'play' && state) {
      this.decided = state.phase === 'scored' ? this.decided + dt : 0;
      const best = this.bow(state);
      for (const runner of state.runners) {
        const body = this.bodies.get(runner.id);
        if (body) this.bodyOf(runner, body, state.phase === 'play' ? alpha : 1, dt, state, best);
      }
      this.floor?.update(state, world.time, dt);
      this.coins.update(state, world.time, alpha);
      this.drawBombs(state, dt);
      if (best.length > 0) this.closeUp(best.length, dt);
      else this.follow(state, dt);
    } else {
      const drop = Math.min(1, dt * 9);
      for (const body of this.bodies.values()) {
        const at = body.actor.group.position;
        at.set(body.to.x, at.y + (body.to.y - at.y) * drop, body.to.z);
        if (body.actor.ring) body.actor.ring.visible = true;
      }
      if (this.mode === 'podium') {
        const swing = Math.sin(this.since * 0.22) * 2.2;
        world.aim([swing + 2.6, 7.6, 19], [2.6, 2.1, 0], 2.4, dt, FOV);
        if (this.since % 1.6 < dt) world.confetti(Math.sin(this.since * 3) * 3, 3, 0, 46);
      } else {
        world.aim([0, 11.5, 25], [0, 1.7, 2.2], 3, dt, FOV);
      }
    }
    world.render(dt);
  }

  /** The best of the round, left of the table of points. */
  private closeUp(count: number, dt: number): void {
    const distance = Math.max(11, Math.min(BOW_ROW, count) * 3);
    const x = distance * 0.17;
    const z = bowSpot(0, count).z;
    this.world.aim([x, -DEPTH + 4.4, z + distance], [x, -DEPTH + 1.7, z], this.decided < BOW_AFTER + 0.1 ? 0 : 3, dt, FOV);
  }

  /** Everybody who is still in, as large as they can be. */
  private follow(state: PartyState, dt: number): void {
    const alive = state.runners.filter((runner) => !runner.out);
    let x = 0;
    let z = 0;
    for (const runner of alive) {
      x += runner.x / alive.length;
      z += runner.z / alive.length;
    }
    let reach = alive.length === 0 ? TRAY : 0;
    for (const runner of alive) reach = Math.max(reach, Math.hypot(runner.x - x, runner.z - z) + 1);
    // How much of the tray the picture holds: all of it until the field thins.
    const thin = state.runners.length > 1 ? alive.length / state.runners.length : 1;
    const floor = state.game.key === 'paint' || state.game.key === 'coins' || thin > 0.6 ? TRAY : 6;
    reach = Math.min(TRAY, Math.max(floor, reach));
    if (state.phase === 'intro' || state.phase === 'count') reach = TRAY;
    const pull = 1 - reach / TRAY;
    x *= pull;
    z *= pull;
    const distance = 10.5 + reach * 2.4;
    const turn = state.phase === 'intro' ? Math.sin(Math.min(1, this.since / 3) * Math.PI) * 0.42 : 0;
    const flat = Math.cos(PITCH) * distance;
    // The cards take the bottom of the screen: the floor has to sit above them.
    const back = 1 + reach * 0.21;
    this.world.aim([x + Math.sin(turn) * flat, Math.sin(PITCH) * distance, z + back + Math.cos(turn) * flat], [x, 0, z + back], 2.6, dt, FOV);
  }

  stats(): ReturnType<ToyWorld['stats']> & { geometries: number; textures: number } {
    return { ...this.world.stats(), ...this.world.memory() };
  }

  dispose(): void {
    this.ready = false;
    this.setFloor(null);
    this.coins.group.traverse((node) => {
      if (node instanceof InstancedMesh) node.dispose();
    });
    this.bodies.clear();
    this.actors.clear();
    this.world.dispose();
  }
}

/** Toys are drawn a little over their size in the rules: ten of them are small. */
const TOY = 2.15;
/** Seconds from the end of a round to its best stepping forward, with the table of points. */
const BOW_AFTER = 0.8;
const BOW_ROW = 5;
function bowSpot(i: number, count: number): Spot {
  const row = Math.floor(i / BOW_ROW);
  const inRow = Math.min(BOW_ROW, count - row * BOW_ROW);
  return { x: ((i % BOW_ROW) - (inRow - 1) / 2) * 2.1, y: -DEPTH, z: WALL + 4.4 - row * 2.2 };
}
/** Below this a falling toy is gone from sight. */
const DEPTH_OUT = 5.5;
const RED = new Color('#ff2a18');
