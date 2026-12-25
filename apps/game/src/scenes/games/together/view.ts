import {
  AdditiveBlending,
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector3,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { FighterKey } from '../brawl/types.js';
import { cheapen } from '../brawl/view/parts.js';
import { makePose } from '../brawl/view/poses.js';
import { paint } from '../brawl/view/stage.js';
import { Pile } from '../kart/view/build.js';
import type { Actor } from '../table/actor.js';
import { wordTexture, type ToyWorld } from '../table/world.js';
import { playerAt } from '../seats.js';
import { BALL_RADIUS, type Hole, type TableState } from '../tableState.js';

/**
 * The tray on the desk, and everybody round it.
 *
 * Board units are the rules' own, stretched to `SIZE` metres: x to the right,
 * y towards the camera. The tray is turned by exactly the rules' angles, so
 * what the marble does is what the picture shows it should.
 */

const SIZE = 10;
/** Height of the tray's floor when level: enough that 25 degrees clears the desk. */
const LIFT = 2.9;
const MARBLE = Math.max(BALL_RADIUS * SIZE, 0.34);
const DEG = Math.PI / 180;
const STALLED = '#8b93a3';
/** Top of the books a toy stands on, so that its hands reach the rim. */
const STAND = 2.3;

const local = (x: number): number => (x - 0.5) * SIZE;

export interface Entrant {
  readonly id: number;
  readonly key: FighterKey;
  readonly color: string;
  readonly name: string;
  readonly tag: string;
}

interface Hand {
  readonly id: number;
  readonly color: string;
  readonly actor: Actor;
  readonly stand: Mesh;
  /** Its own lean, on the floor of its stand. */
  readonly lean: Group;
  /** Its pull on the marble, on the tray. */
  pull: Group;
  /** Where round the tray it stands, in metres. */
  x: number;
  z: number;
}

interface Tray {
  readonly root: Group;
  readonly rails: readonly Mesh[];
  readonly glows: Mesh[];
  readonly pulls: Group;
  readonly tower: Block[];
  age: number;
}

interface Block {
  readonly mesh: Mesh;
  readonly home: Vector3;
  velocity: Vector3 | null;
}

/** Where the toys stand, by corner: back left, back right, front left, front right. */
const CORNERS = [
  [-7.9, -3.7],
  [7.9, -3.7],
  [-9, 2.9],
  [9, 2.9],
] as const;

export class TrayView {
  private tray: Tray | null = null;
  private leaving: Tray | null = null;
  private readonly hands: Hand[] = [];
  private readonly marble: Mesh;
  private readonly shadow: Mesh;
  private readonly mean: Group;
  private sinking = 0;
  private readonly sunkAt = new Vector3();
  private dip = 0;
  private cheer = 0;
  private slump = 0;
  private last = { x: 0.5, y: 0.5 };
  private built = -1;
  private seats = '';
  private readonly names = new Map<number, string>();

  constructor(private readonly world: ToyWorld) {
    world.desk();
    world.light(0, 0, 14);
    this.scenery();
    this.marble = new Mesh(
      new SphereGeometry(MARBLE, 40, 28),
      new MeshStandardMaterial({ map: swirl(), roughness: 0.06, metalness: 0.15, envMapIntensity: 1.8 }),
    );
    this.marble.castShadow = true;
    this.shadow = new Mesh(
      new CircleGeometry(MARBLE * 1.15, 24),
      new MeshBasicMaterial({ color: '#3a2008', transparent: true, opacity: 0.35, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.mean = arrow('#ffffff', 0.5);
  }

  private scenery(): void {
    this.world.pile((p) => {
      // What the tray rocks on: a spool of red thread.
      p.add(new CylinderGeometry(1.5, 1.5, 0.3, 28), '#c99a5b', [0, 0.15, 0]);
      p.add(new CylinderGeometry(1.05, 1.05, 1.7, 28), '#ee3b24', [0, 1.15, 0]);
      p.add(new CylinderGeometry(1.4, 1.4, 0.26, 28), '#c99a5b', [0, 2.1, 0]);
      p.add(new SphereGeometry(0.42, 20, 14), '#c9ced8', [0, 2.3, 0]);
      const books = ['#3f6fd1', '#ee6b3b', '#2c9563', '#8b5cf6'];
      books.forEach((color, i) => {
        const turn = (i % 2 ? 1 : -1) * 0.08 * (i + 1);
        p.add(new RoundedBoxGeometry(5 - i * 0.35, 0.62, 3.2, 2, 0.1), color, [-11.5, 0.32 + i * 0.66, -10], [0, turn, 0]);
        p.add(new BoxGeometry(4.8 - i * 0.35, 0.44, 3.22), '#fff7e8', [-11.45, 0.32 + i * 0.66, -9.98], [0, turn, 0]);
      });
      p.add(new CylinderGeometry(1.7, 1.5, 3.4, 28), '#2f9bff', [11.5, 1.7, -9.5]);
      p.add(new CylinderGeometry(1.45, 1.45, 0.06, 28), '#5a3420', [11.5, 3.41, -9.5]);
      p.add(new TorusGeometry(0.95, 0.26, 10, 24), '#2f9bff', [13.3, 1.75, -9.5]);
      for (let i = 0; i < 4; i++) p.add(new BoxGeometry(2.4, 0.16, 2.4), i % 2 ? '#ffe36b' : '#ffd23f', [-4, 0.09 + i * 0.16, -10.5], [0, 0.3 + i * 0.06, 0]);
      p.add(new TorusGeometry(1.2, 0.45, 12, 28), '#8fd3c4', [4.5, 0.45, -10.4], [Math.PI / 2, 0, 0]);
      p.add(new CylinderGeometry(0.24, 0.24, 6, 6), '#ffc61a', [0, 0.24, -9], [0, 0, Math.PI / 2]);
      p.add(new CylinderGeometry(0.05, 0.24, 0.8, 6), '#f3cf9b', [3.4, 0.24, -9], [0, 0, -Math.PI / 2]);
      p.add(new BoxGeometry(8, 0.14, 1), '#f2c94c', [-9, 0.08, 7.6], [0, 0.16, 0]);
      for (let i = 0; i < 24; i++) p.add(new BoxGeometry(0.05, 0.02, i % 5 ? 0.24 : 0.46), '#4a3214', [-12.6 + i * 0.31, 0.16, 7.75 - i * 0.05]);
      p.add(new RoundedBoxGeometry(2.2, 0.85, 1.2, 3, 0.2), '#ff7a9c', [9.3, 0.43, 7.4], [0, -0.5, 0]);
      p.add(new RoundedBoxGeometry(0.8, 0.87, 1.22, 3, 0.2), '#3f6fd1', [8.64, 0.44, 7.04], [0, -0.5, 0]);
      for (const [x, z, color] of [[5.6, 8, '#2f9bff'], [6.6, 8.5, '#2ed573'], [-4.6, 8.3, '#ee3b24']] as const) {
        p.add(new SphereGeometry(0.42, 20, 14), color, [x, 0.42, z]);
      }
    });
  }

  setCast(entrants: readonly Entrant[]): void {
    for (const hand of this.hands) {
      this.world.dismiss(hand.actor);
      this.world.remove(hand.stand);
      this.world.remove(hand.lean);
      hand.pull.removeFromParent();
      discardArrow(hand.pull);
    }
    this.hands.length = 0;
    this.names.clear();
    for (const entrant of entrants) this.names.set(entrant.id, entrant.name);
    entrants.forEach((entrant, i) => {
      const books = new Pile();
      ['#8b5cf6', '#2ed573', '#ee6b3b', '#ffc61a', entrant.color].forEach((color, level) => {
        books.add(new RoundedBoxGeometry(2.7, 0.44, 2.4, 2, 0.1), color, [0, 0.23 + level * 0.46, 0], [0, (level - 2) * 0.09, 0]);
      });
      const stand = this.world.add(new Mesh(books.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.5 })));
      const actor = this.world.cast(entrant.key, { color: entrant.color, label: entrant.tag, height: 3.1 });
      actor.pose = HOLD;
      const lean = this.world.add(arrow(entrant.color, 0.34));
      for (const part of lean.children) part.castShadow = false;
      const pull = arrow(entrant.color, 0.24);
      for (const part of pull.children) part.renderOrder += 2;
      this.hands.push({ id: entrant.id, color: entrant.color, actor, stand, lean, pull, x: 0, z: 0 });
      this.place(this.hands[i]!, CORNERS[i % 4]!);
      actor.snap();
    });
    this.built = -1;
    this.seats = '';
  }

  private place(hand: Hand, at: readonly [number, number]): void {
    [hand.x, hand.z] = at;
    hand.stand.position.set(hand.x, 0, hand.z);
    hand.actor.group.position.set(hand.x, STAND, hand.z);
    hand.lean.position.set(hand.x, STAND + 0.08, hand.z);
    hand.actor.face(-hand.x, -hand.z * 0.4 + 1.6);
  }

  /** In a tug of war everybody stands by their own hole. */
  private seatAround(state: TableState): void {
    const seats = state.seats.join();
    if (seats === this.seats) return;
    this.seats = seats;
    const taken = new Set<number>();
    const free = (x: number, y: number): number => {
      const order = [0, 1, 2, 3]
        .filter((i) => !taken.has(i))
        .sort((a, b) => distance(a) - distance(b));
      function distance(i: number): number {
        return Math.hypot(CORNERS[i]![0] - local(x) * 2, CORNERS[i]![1] - local(y) * 2);
      }
      const pick = order[0] ?? 0;
      taken.add(pick);
      return pick;
    };
    const seated = state.holes.filter((hole) => hole.seat !== null);
    for (const hand of this.hands) {
      const hole = seated.find((other) => playerAt(state.seats, other.seat!) === hand.id);
      if (!hole) continue;
      // Two players stand at the sides, not at corners.
      if (seated.length === 2) this.place(hand, [hole.x < 0.5 ? -8.2 : 8.2, 0]);
      else this.place(hand, CORNERS[free(hole.x, hole.y)]!);
    }
  }

  private buildTray(state: TableState): Tray {
    const root = new Group();
    const { course } = state;
    const wood = new MeshStandardMaterial({ map: floorTexture(state.config.showNumbers), roughness: 0.42 });
    const floor = new Mesh(new PlaneGeometry(SIZE, SIZE), wood);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    root.add(floor);

    const trim = new Pile();
    trim.add(new RoundedBoxGeometry(SIZE + 1, 0.5, SIZE + 1, 3, 0.16), '#8a4b23', [0, -0.27, 0]);
    for (const wall of course.walls) {
      const w = wall.w * SIZE;
      const d = wall.h * SIZE;
      const at: [number, number, number] = [local(wall.x + wall.w / 2), 0.32, local(wall.y + wall.h / 2)];
      trim.add(new RoundedBoxGeometry(w, 0.64, d, 2, 0.08), '#2f74d0', at);
      trim.add(new BoxGeometry(Math.max(0.1, w - 0.24), 0.04, Math.max(0.1, d - 0.24)), '#62a8ff', [at[0], 0.65, at[2]]);
    }
    const trimMesh = new Mesh(trim.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.45 }));
    trimMesh.castShadow = trimMesh.receiveShadow = true;
    root.add(trimMesh);

    const railMaterial = new MeshStandardMaterial({ color: '#c96a2b', roughness: 0.35 });
    const rails = [0, 1, 2, 3].map(() => {
      const rail = new Mesh(new BoxGeometry(1, 0.75, 1), railMaterial);
      rail.castShadow = rail.receiveShadow = true;
      root.add(rail);
      return rail;
    });

    const glows: Mesh[] = [];
    for (const hole of state.holes) this.cutHole(root, glows, state, hole);

    if (state.config.ringRadius > 0) {
      const r = state.config.ringRadius * SIZE;
      const ring = new Mesh(new TorusGeometry(r, 0.09, 8, 72), new MeshBasicMaterial({ color: '#2ed573', toneMapped: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(local(course.start.x), 0.06, local(course.start.y));
      root.add(ring);
    }

    const pulls = new Group();
    pulls.position.y = 0.09;
    root.add(pulls);

    const tower: Block[] = [];
    if (state.config.collapseDegPerSecond > 0) {
      const colors = ['#ee3b24', '#ffc61a', '#2f9bff', '#2ed573', '#a55eea', '#ff8ad4'];
      colors.forEach((color, i) => {
        const mesh = new Mesh(new RoundedBoxGeometry(0.5, 0.42, 0.5, 2, 0.07), new MeshStandardMaterial({ color, roughness: 0.4 }));
        mesh.castShadow = true;
        const home = new Vector3(-SIZE / 2 - 0.25, 0.96 + i * 0.42, SIZE / 2 + 0.25);
        mesh.position.copy(home);
        mesh.rotation.y = i * 0.3;
        root.add(mesh);
        tower.push({ mesh, home, velocity: null });
      });
    }
    if (this.world.low) cheapen(root);
    this.world.scene.add(root);
    return { root, rails, glows, pulls, tower, age: 0 };
  }

  private cutHole(root: Group, glows: Mesh[], state: TableState, hole: Hole): void {
    const r = hole.r * SIZE;
    const x = local(hole.x);
    const z = local(hole.y);
    const seatId = hole.seat === null ? null : playerAt(state.seats, hole.seat);
    const trap = hole.kind === 'trap';
    const owner = seatId === null ? undefined : this.hands.find((hand) => hand.id === seatId);
    const color = trap ? '#ff4757' : (owner?.color ?? '#2ed573');

    const well = new Mesh(new CircleGeometry(r, 40), new MeshBasicMaterial({ map: wellTexture(), toneMapped: false }));
    well.rotation.x = -Math.PI / 2;
    well.position.set(x, 0.012, z);
    root.add(well);
    const lip = new Mesh(
      new TorusGeometry(r + 0.05, 0.1, 10, 48),
      new MeshStandardMaterial({ color, roughness: 0.3, emissive: color, emissiveIntensity: trap ? 0.25 : 0.7 }),
    );
    lip.rotation.x = -Math.PI / 2;
    lip.position.set(x, 0.05, z);
    root.add(lip);
    if (trap) {
      // A cross, because from a sofa "the red ones" is not a distinction.
      for (const turn of [-1, 1]) {
        const bar = new Mesh(new BoxGeometry(r * 1.25, 0.04, 0.12), new MeshBasicMaterial({ color: '#ff4757', toneMapped: false }));
        bar.position.set(x, 0.035, z);
        bar.rotation.y = (turn * Math.PI) / 4;
        root.add(bar);
      }
      return;
    }
    const glow = new Mesh(
      new CylinderGeometry(r * 1.05, r, 1.1, 32, 1, true),
      new MeshBasicMaterial({ color, map: fade(), transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, toneMapped: false }),
    );
    glow.position.set(x, 0.56, z);
    root.add(glow);
    glows.push(glow);

    const name = (seatId === null ? undefined : this.names.get(seatId)) ?? '골';
    const map = wordTexture(name, color);
    const label = new Sprite(new SpriteMaterial({ map, depthTest: false, transparent: true, toneMapped: false }));
    const image = map.image as HTMLCanvasElement;
    label.scale.set((1.3 * image.width) / image.height, 1.3, 1);
    label.position.set(x, 1.75, z);
    label.renderOrder = 28;
    root.add(label);
  }

  /** The marble went down a hole: a goal, or a trap. */
  sink(state: TableState, kind: 'goal' | 'trap'): void {
    let best: Hole | null = null;
    let near = Infinity;
    for (const hole of state.holes) {
      if (hole.kind !== kind) continue;
      const d = Math.hypot(this.last.x - hole.x, this.last.y - hole.y);
      if (d < near) [near, best] = [d, hole];
    }
    if (!best) return;
    this.sinking = 0.8;
    this.sunkAt.set(local(best.x), 0, local(best.y));
    this.dip = kind === 'trap' ? 1 : 0.5;
    const at = this.sunkAt.clone();
    this.tray?.root.localToWorld(at);
    const { effects, shake } = this.world;
    effects.add({ shape: 'ring', x: at.x, y: at.y + 0.2, z: at.z, size: 0.6, grow: 3, color: kind === 'trap' ? '#ff5a45' : '#6be35a', life: 0.5 });
    for (let i = 0; i < 10; i++) {
      const angle = i * 2.399;
      effects.add({ shape: 'star', x: at.x, y: at.y + 0.3, z: at.z, vx: Math.cos(angle) * 2.4, vy: 3 + (i % 3), vz: Math.sin(angle) * 2.4, size: 0.34, color: kind === 'trap' ? '#ff8a75' : '#ffe36b', life: 0.7, gravity: 9 });
    }
    if (kind === 'trap') shake.add(0.4);
    else this.cheer = 2;
  }

  knock(speed: number): void {
    const at = this.marble.position.clone();
    this.marble.parent?.localToWorld(at);
    this.world.effects.add({ shape: 'burst', x: at.x, y: at.y + 0.1, z: at.z, size: 0.2, grow: 0.5 + speed * 0.9, color: '#fff3b0', life: 0.18 });
  }

  collapse(): void {
    this.world.shake.add(0.7);
    this.slump = 1.6;
    this.tray?.tower.forEach((block, i) => {
      block.velocity = new Vector3(-2 - (i % 3), 2 + i * 0.5, 1 - (i % 4) * 0.8);
    });
  }

  win(winner: number | null): void {
    this.cheer = 999;
    for (const hand of this.hands) {
      if (winner === null || hand.id === winner) this.world.confetti(hand.x, 4, hand.z, 90);
    }
    this.world.confetti(0, 5, 0, 80);
  }

  lose(): void {
    this.slump = 999;
  }

  reset(): void {
    this.cheer = 0;
    this.slump = 0;
    this.sinking = 0;
    this.built = -1;
  }

  update(state: TableState, dt: number): void {
    this.seatAround(state);
    const key = state.courseIndex * 100 + state.holes.length;
    if (key !== this.built) this.change(state, key);
    const tray = this.tray!;
    tray.age += dt;
    // A new tray drops in and settles with a bounce.
    const fall = Math.max(0, 1 - tray.age / 0.45);
    const settle = tray.age > 0.45 ? Math.max(0, Math.sin((tray.age - 0.45) * 14)) * Math.exp(-(tray.age - 0.45) * 8) : 0;
    tray.root.position.y = LIFT + fall * fall * 11 + settle * 0.5;
    tray.root.rotation.set(state.table.y * DEG, 0, -state.table.x * DEG);
    this.flipOld(dt);
    this.fitRails(tray, state);
    tray.glows.forEach((glow, i) => {
      (glow.material as MeshBasicMaterial).opacity = 0.55 + Math.sin(this.world.time * 4 + i) * 0.3;
      glow.rotation.y += dt;
    });
    this.roll(tray, state, dt);
    this.showPulls(state);
    this.pose(state, dt);
    this.shake(tray, state, dt);
    this.camera(state.config.showNumbers, dt);
  }

  private change(state: TableState, key: number): void {
    const first = this.tray === null;
    if (this.leaving) this.discard(this.leaving);
    // A tray that only gained its seats' holes is the same tray.
    const swap = !first && Math.floor(key / 100) !== Math.floor(this.built / 100) && this.built >= 0;
    if (this.tray) {
      this.tray.root.remove(this.marble, this.shadow, this.mean);
      for (const hand of this.hands) hand.pull.removeFromParent();
      if (swap) {
        this.leaving = this.tray;
        this.leaving.age = 0;
      } else this.discard(this.tray);
    }
    this.built = key;
    const tray = this.buildTray(state);
    if (!swap) tray.age = 9;
    this.tray = tray;
    tray.root.add(this.marble, this.shadow);
    tray.pulls.add(this.mean);
    for (const hand of this.hands) tray.pulls.add(hand.pull);
  }

  private flipOld(dt: number): void {
    const old = this.leaving;
    if (!old) return;
    old.age += dt;
    old.root.position.y += dt * (16 - old.age * 30);
    old.root.position.z -= dt * 22 * old.age;
    old.root.rotation.x -= dt * 9;
    if (old.age < 0.8) return;
    this.discard(old);
    this.leaving = null;
  }

  private discard(tray: Tray): void {
    tray.root.remove(this.marble, this.shadow);
    tray.pulls.clear();
    tray.root.removeFromParent();
    tray.root.traverse((node) => {
      if (!(node instanceof Mesh) && !(node instanceof Sprite)) return;
      if (node instanceof Mesh) node.geometry.dispose();
      const material = node.material as MeshBasicMaterial;
      material.map?.dispose();
      (material as Material).dispose();
    });
  }

  private fitRails(tray: Tray, state: TableState): void {
    const { minX, minY, maxX, maxY } = state.bounds;
    const width = (maxX - minX) * SIZE;
    const depth = (maxY - minY) * SIZE;
    const cx = local((minX + maxX) / 2);
    const cz = local((minY + maxY) / 2);
    const thick = 0.45;
    const [left, right, back, front] = tray.rails as [Mesh, Mesh, Mesh, Mesh];
    left.position.set(local(minX) - thick / 2, 0.3, cz);
    right.position.set(local(maxX) + thick / 2, 0.3, cz);
    back.position.set(cx, 0.3, local(minY) - thick / 2);
    front.position.set(cx, 0.3, local(maxY) + thick / 2);
    for (const rail of [left, right]) rail.scale.set(thick, 1, depth);
    for (const rail of [back, front]) rail.scale.set(width + thick * 2, 1, thick);
  }

  private roll(tray: Tray, state: TableState, dt: number): void {
    const { marble, shadow } = this;
    const { ball } = state;
    const x = local(ball.x);
    const z = local(ball.y);
    this.sinking = Math.max(0, this.sinking - dt);
    const over = state.phase === 'cleared' || state.phase === 'failed';
    if (this.sinking > 0) {
      // Round the lip and down: the rules have already put the ball back.
      const t = 1 - this.sinking / 0.8;
      marble.position.set(this.sunkAt.x, MARBLE - t * 1.6, this.sunkAt.z);
      marble.scale.setScalar(Math.max(0.2, 1 - t * 0.8));
      marble.visible = t < 0.55;
      shadow.visible = false;
      return;
    }
    this.last = { x: ball.x, y: ball.y };
    const dx = x - marble.position.x;
    const dz = z - marble.position.z;
    const travel = Math.hypot(dx, dz);
    if (travel > 1e-5 && travel < 1) marble.rotateOnWorldAxis(axis.set(dz, 0, -dx).normalize(), travel / MARBLE);
    // Dropped back on the board after a fall.
    const drop = state.phase === 'play' ? Math.min(1, state.pause / 0.9) : 0;
    marble.position.set(x, MARBLE + drop * drop * 2.4, z);
    marble.scale.setScalar(1);
    marble.visible = !over && tray.age > 0.45;
    shadow.visible = marble.visible;
    shadow.position.set(x, 0.02, z);
  }

  private showPulls(state: TableState): void {
    const gain = state.config.arrowGain;
    for (const hand of this.hands) {
      const player = state.players.find((other) => other.id === hand.id);
      if (!player?.grip) {
        hand.pull.visible = hand.lean.visible = false;
        continue;
      }
      const color = player.stalled ? STALLED : hand.color;
      tint(hand.pull, color);
      // Each pull is its lean times its share, so the arrows add up to the white one.
      stretch(hand.pull, player.tilt.x * player.share, player.tilt.y * player.share, (gain * SIZE * 0.44) / 60);
      stretch(hand.lean, player.tilt.x, player.tilt.y, (gain * 2.2) / 60, 2.2);
      hand.pull.position.y = 0.03;
    }
    stretch(this.mean, state.table.x, state.table.y, (gain * SIZE * 0.44) / 60);
    this.mean.position.y = 0;
  }

  private pose(state: TableState, dt: number): void {
    this.cheer = Math.max(0, this.cheer - dt);
    this.slump = Math.max(0, this.slump - dt);
    for (const hand of this.hands) {
      const { actor } = hand;
      const player = state.players.find((other) => other.id === hand.id);
      // They lean the way their phone does, so the room sees who is pulling where.
      const tx = player?.grip ? player.tilt.x : 0;
      const ty = player?.grip ? player.tilt.y : 0;
      const lean = (degrees: number): number => Math.max(-32, Math.min(32, degrees * 1.3)) * DEG;
      const k = 1 - Math.exp(-12 * dt);
      actor.group.rotation.x += (lean(ty) - actor.group.rotation.x) * k;
      actor.group.rotation.z += (-lean(tx) - actor.group.rotation.z) * k;
      const won = this.cheer > 0 && (state.winner === null || state.winner === hand.id);
      actor.pose = won ? null : this.slump > 0 ? SLUMP : player?.grip ? HOLD : null;
      actor.act = won ? 'cheer' : 'idle';
    }
  }

  private shake(tray: Tray, state: TableState, dt: number): void {
    const limit = state.config.collapseDegPerSecond;
    if (limit <= 0) return;
    const risk = Math.min(1.2, state.tableRate / limit);
    tray.tower.forEach((block, i) => {
      const { mesh, velocity } = block;
      if (!velocity) {
        // The tower sways as the tray gets rougher: the warning before the fall.
        const sway = Math.sin(this.world.time * 17 + i * 0.5) * risk * risk * 0.06 * i;
        mesh.position.set(block.home.x + sway, block.home.y, block.home.z);
        return;
      }
      velocity.y -= 18 * dt;
      mesh.position.addScaledVector(velocity, dt);
      mesh.rotation.x += dt * 7;
      mesh.rotation.z += dt * (4 + i);
      if (mesh.position.y < -12) {
        block.velocity = null;
        mesh.rotation.set(0, i * 0.3, 0);
      }
    });
  }

  private camera(numbers: boolean, dt: number): void {
    this.dip = Math.max(0, this.dip - dt * 1.4);
    const dip = Math.sin(this.dip * Math.PI) * 0.8;
    const x = this.marble.position.x;
    const z = this.marble.position.z;
    // Practice has a panel of numbers on the right, so the tray makes room.
    const side = numbers ? 1.7 : 0;
    const back = Math.max(1, 1.7 / this.world.camera.aspect) * (numbers ? 1.13 : 1);
    this.world.aim(
      // High enough that a tray tipped away is still seen into.
      [side + x * 0.14, (20.5 - dip * 2) * back, (16.5 - dip) * back],
      [side + x * 0.18, 1.6 - dip * 0.8, 0.9 + z * 0.1],
      3,
      dt,
      36,
    );
  }

  /** Before the scene lets go of the world. */
  dispose(): void {
    if (this.leaving) this.discard(this.leaving);
    if (this.tray) this.discard(this.tray);
    this.leaving = this.tray = null;
  }
}

const axis = new Vector3();

/** A flat arrow along +x, one long: a shaft and a head, on a dark backing. */
function arrow(color: string, width: number): Group {
  const group = new Group();
  const paintMaterial = new MeshBasicMaterial({ color, toneMapped: false, depthWrite: false, transparent: true });
  const ink = new MeshBasicMaterial({ color: '#24140f', toneMapped: false, depthWrite: false, transparent: true, opacity: 0.7 });
  for (const [material, grow, y, order] of [[ink, 0.14, 0, 3], [paintMaterial, 0, 0.004, 4]] as const) {
    const shaft = new Mesh(new PlaneGeometry(1, width + grow), material);
    const head = new Mesh(new CircleGeometry(width * 1.25 + grow, 3), material);
    for (const mesh of [shaft, head]) {
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = y;
      mesh.renderOrder = order;
      group.add(mesh);
    }
  }
  group.visible = false;
  return group;
}

/** Point it along (x, y) of the board and make it `size * scale` metres long. */
function stretch(group: Group, x: number, y: number, scale: number, max = SIZE * 0.44): void {
  const size = Math.hypot(x, y);
  const length = Math.min(size * scale, max);
  group.visible = length > 0.18;
  if (!group.visible) return;
  group.rotation.y = -Math.atan2(y, x);
  group.children.forEach((mesh, i) => {
    const head = i % 2 === 1;
    const reach = Math.min(length, 0.55);
    if (head) mesh.position.x = length - reach * 0.6;
    else {
      mesh.scale.x = Math.max(0.01, length - reach * 0.7);
      mesh.position.x = mesh.scale.x / 2;
    }
  });
}

function tint(group: Group, color: string): void {
  ((group.children[2] as Mesh).material as MeshBasicMaterial).color.set(color);
}

function discardArrow(group: Group): void {
  for (const node of group.children) {
    const mesh = node as Mesh;
    mesh.geometry.dispose();
    (mesh.material as Material).dispose();
  }
}

/** Arms out to the rim. */
const HOLD = makePose({
  spine: [10],
  head: [-6],
  armL: [72, 16],
  armR: [72, 16],
  foreL: [18],
  foreR: [18],
  legL: [6, 12],
  legR: [6, 12],
  shinL: [-10],
  shinR: [-10],
});
const SLUMP = makePose({ spine: [34], head: [34], armL: [6, 10], armR: [6, 10], legL: [4, 8], legR: [4, 8] });

function floorTexture(grid: boolean) {
  return paint(1024, 1024, (g) => {
    g.fillStyle = '#d9a764';
    g.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 60; i++) {
      g.strokeStyle = '#a86f34';
      g.globalAlpha = 0.18 + (i % 4) * 0.07;
      g.lineWidth = 1 + (i % 3) * 2;
      g.beginPath();
      for (let x = 0; x <= 1024; x += 64) {
        const y = i * 17.5 + Math.sin(x / 170 + i * 1.7) * 7;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
    if (!grid) return;
    g.strokeStyle = '#8a5a2b';
    g.lineWidth = 3;
    for (let i = 1; i < 8; i++) {
      g.strokeRect(i * 128, 0, 0, 1024);
      g.strokeRect(0, i * 128, 1024, 0);
    }
  });
}

/** Dark in the middle, with the lit far wall of the hole showing. */
function wellTexture() {
  return paint(256, 256, (g) => {
    g.fillStyle = '#6b3d1c';
    g.fillRect(0, 0, 256, 256);
    const gradient = g.createRadialGradient(128, 150, 20, 128, 140, 122);
    gradient.addColorStop(0, '#0c0503');
    gradient.addColorStop(0.75, '#1c0d05');
    gradient.addColorStop(1, 'rgba(28,13,5,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, 256, 256);
  });
}

function fade() {
  return paint(8, 128, (g) => {
    const gradient = g.createLinearGradient(0, 0, 0, 128);
    gradient.addColorStop(0, '#000000');
    gradient.addColorStop(1, '#ffffff');
    g.fillStyle = gradient;
    g.fillRect(0, 0, 8, 128);
  });
}

/** Glass with coloured ribbons in it, so that it can be seen to roll. */
function swirl() {
  const texture = paint(512, 256, (g) => {
    g.fillStyle = '#bfeeff';
    g.fillRect(0, 0, 512, 256);
    ['#1570ef', '#ffffff', '#ff5a45', '#1570ef', '#ffc61a'].forEach((color, i) => {
      g.strokeStyle = color;
      g.lineWidth = i % 2 ? 12 : 30;
      g.beginPath();
      for (let x = 0; x <= 512; x += 16) {
        const y = 40 + i * 44 + Math.sin((x / 512) * Math.PI * 4 + i * 1.4) * 34;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    });
  });
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
