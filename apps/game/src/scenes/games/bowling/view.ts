import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { FighterKey } from '../brawl/types.js';
import { makePose, mix } from '../brawl/view/poses.js';
import { paint } from '../brawl/view/stage.js';
import { Pile } from '../kart/view/build.js';
import type { Actor } from '../table/actor.js';
import { LOOKS } from '../table/room.js';
import { ToyWorld } from '../table/world.js';
import {
  GUTTER_LEFT,
  GUTTER_RIGHT,
  HARD_RATE,
  PIN_HEAD_Y,
  PIN_SPOTS,
  SOFT_RATE,
  seededRandom,
  type BowlingPlayer,
  type BowlingState,
  type LanePoint,
} from '../bowlingState.js';
import { PIN_HEIGHT, standingPin, stepPins, strikePin, type PinBody } from './pins.js';

/**
 * The lane on the desk. One lane for a match, where the toys take turns; one
 * each in practice, where they all roll at once. It draws what the rules hold.
 */

/** Metres across the whole 0..1 the rules measure, gutters included. */
const WIDE = 6;
/** Foul line to head pin. */
const LONG = 17;
const BALL = 0.3;
/** The rules judge the pins when the ball reaches this; it is drawn arriving. */
const DECK_END = PIN_HEAD_Y + 4 * 0.085 * Math.cos(Math.PI / 6);
/** Past the back row: where the floor stops. */
const PIT = -LONG - 2;
const GAP = 2.4;

export interface Bowler {
  readonly id: number;
  readonly key: FighterKey;
  readonly color: string;
  readonly label: string;
}

const laneX = (x: number): number => (x - 0.5) * WIDE;
const laneZ = (y: number): number => -(y / DECK_END) * LONG;

const HOLD = makePose({
  turn: 0, hips: [4], spine: [8], head: [-6], armR: [34, 8], foreR: [66], armL: [44, -6], foreL: [70],
  legL: [10, 8], legR: [-10, 8], shinL: [-12], shinR: [-14],
});
const BACK = makePose({
  turn: -12, hips: [14], spine: [30], head: [-30], armR: [-84, 10], foreR: [4], armL: [66, 40], foreL: [20],
  legL: [42, 6], legR: [-26, 8], shinL: [-52], shinR: [-30],
});
const THROUGH = makePose({
  turn: 14, hips: [16], spine: [22], head: [-30], armR: [128, 0], foreR: [18], armL: [-34, 46], foreL: [20],
  legL: [58, 6], legR: [-44, 12], shinL: [-68], shinR: [-20],
});

interface Lane {
  readonly root: Group;
  readonly pins: Array<{ body: PinBody; readonly mesh: Mesh; up: boolean; drop: number }>;
  readonly ball: Mesh;
  /** The same ball while it is still in the fist. */
  readonly held: Mesh;
  readonly ballMaterial: MeshStandardMaterial;
  readonly guide: Group;
  readonly guideMaterial: MeshBasicMaterial;
  readonly trail: Mesh;
  readonly sweep: Mesh;
  /** Whose pins are standing on it. */
  tenant: number;
  /** Seconds left before the lane is handed over, so a fall can be watched. */
  hold: number;
  throws: number;
  /** The ball after the rules have finished with it, rolling into the pit. */
  after: { x: number; z: number; speed: number } | null;
  /** Seconds since the last delivery. */
  since: number;
  sweeping: number;
  traced: string;
}

interface Toy {
  readonly actor: Actor;
  z: number;
  x: number;
  mood: number;
  act: 'cheer' | 'dizzy' | null;
}

export class BowlingView {
  readonly world: ToyWorld;
  private readonly lanes: Lane[] = [];
  private readonly toys = new Map<number, Toy>();
  private readonly pinGeometry = pinShape();
  private readonly pinMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.25 });
  private built = 0;
  private props: Mesh | null = null;
  private camera = '';

  constructor(host: HTMLElement) {
    this.world = new ToyWorld(host, LOOKS.evening);
    this.world.desk(-0.75);
  }

  load(keys: readonly FighterKey[], onProgress: (done: number) => void): Promise<void> {
    return this.world.load(keys, onProgress);
  }

  /** Words over a bowler's head, or over the pins when there is no toy. */
  say(playerId: number, text: string, color: string, size = 0.8): void {
    const toy = this.toys.get(playerId);
    if (!toy) return;
    const { x, y, z } = toy.actor.group.position;
    this.world.pop(text, [x, y + 2.5, z], color, size);
  }

  /** The party for a strike or a spare. */
  cheer(playerId: number, big: boolean): void {
    const toy = this.toys.get(playerId);
    const lane = this.laneOf(playerId);
    if (toy) {
      toy.act = 'cheer';
      toy.mood = 2.4;
    }
    if (!lane) return;
    const x = lane.root.position.x;
    this.world.confetti(x, 2, -LONG - 1, big ? 80 : 40);
    this.world.shake.add(big ? 0.8 : 0.4);
  }

  slump(playerId: number): void {
    const toy = this.toys.get(playerId);
    if (!toy) return;
    toy.act = 'dizzy';
    toy.mood = 2;
  }

  update(state: BowlingState, bowlers: readonly Bowler[], dt: number): number {
    const { world } = this;
    if (!world.ready) return 0;
    const shared = state.config.turnBased;
    const count = shared ? 1 : Math.max(1, state.players.length);
    if (count !== this.built) this.build(count);
    this.roster(bowlers);

    const turn = state.turn ? (state.turn.seats[state.turn.index] ?? -1) : -1;
    let knocks = 0;
    this.lanes.forEach((lane, i) => {
      const wanted = shared ? (state.over ? lane.tenant : turn) : (state.players[i]?.id ?? -1);
      this.tenancy(state, lane, wanted, dt);
      const player = state.players.find((entry) => entry.id === lane.tenant);
      if (player) this.follow(lane, player, this.colorOf(bowlers, player.id), dt);
      knocks += this.stepLane(lane, dt);
    });
    this.stand(state, bowlers, dt);
    this.shoot(state, dt);
    // Push the picture down from under the score sheet.
    const rows = state.config.diagnostics ? 4 : state.players.length;
    const { camera } = world;
    camera.setViewOffset(camera.aspect, 1, 0, -(state.over ? 0 : 0.035 + rows * 0.027), camera.aspect, 1);
    world.render(dt);
    return knocks;
  }

  private colorOf(bowlers: readonly Bowler[], id: number): string {
    return bowlers.find((bowler) => bowler.id === id)?.color ?? '#98a0b3';
  }

  private laneOf(playerId: number): Lane | undefined {
    return this.lanes.find((lane) => lane.tenant === playerId);
  }

  private tenancy(state: BowlingState, lane: Lane, wanted: number, dt: number): void {
    if (wanted === lane.tenant) {
      lane.hold = 1;
      return;
    }
    const next = state.players.find((entry) => entry.id === wanted);
    if (!next) return;
    lane.hold -= dt;
    // Never make a ball wait: whoever has already thrown gets the lane at once.
    if (lane.tenant >= 0 && lane.hold > 0 && next.phase !== 'roll' && next.phase !== 'pins') return;
    const first = lane.tenant < 0;
    lane.tenant = wanted;
    lane.throws = next.phase === 'pins' ? next.throws - 1 : next.throws;
    lane.after = null;
    lane.traced = '';
    this.rack(lane, next.pins, !first);
  }

  /** Stand these pins up, lowered in behind the sweeper. */
  private rack(lane: Lane, standing: readonly boolean[], lowered: boolean): void {
    lane.pins.forEach((pin, i) => {
      pin.body = standingPin(pin.body.homeX, pin.body.homeZ);
      pin.up = standing[i] === true;
      pin.drop = lowered ? 1 : 0;
    });
    lane.sweeping = lowered ? 1 : 0;
  }

  private follow(lane: Lane, player: BowlingPlayer, color: string, dt: number): void {
    if (player.throws !== lane.throws) {
      // The rules have had their say: send flying whatever they took down.
      const thrown = player.lastThrow;
      const path = player.traces[0]?.path ?? player.path;
      const last = path[path.length - 1];
      const speed = thrown?.speed ?? 0.6;
      const power = (speed - 0.45) / 0.55;
      const rng = seededRandom(player.throws * 97 + player.id);
      const gutter = player.traces[0]?.gutter === true;
      lane.pins.forEach((pin, i) => {
        if (!pin.up || player.pins[i] === true || pin.body.struck) return;
        const spot = PIN_SPOTS[i]!;
        const line = laneX(last?.x ?? 0.5);
        const delay = spot.row * 0.07 + Math.abs(pin.body.homeX - line) * 0.08 + rng() * 0.03;
        strikePin(pin.body, line, power, delay, rng);
      });
      lane.throws = player.throws;
      if (last) {
        const x = gutter ? Math.sign(last.x - 0.5) * (WIDE / 2 - 0.15) : laneX(last.x);
        lane.after = { x, z: laneZ(last.y), speed: (speed * LONG) / DECK_END };
      }
    } else if (player.phase === 'aim' || player.phase === 'armed') {
      // A new rack the rules stood up while this player keeps the lane.
      if (lane.pins.some((pin, i) => player.pins[i] === true && (!pin.up || pin.body.struck))) this.rack(lane, player.pins, true);
    }

    lane.ballMaterial.color.set(color);
    lane.guideMaterial.color.set(color);
    this.trace(lane, player, color);

    const { ball, guide } = lane;
    const rolling = player.ball;
    guide.visible = player.phase === 'aim' || player.phase === 'armed';
    guide.position.x = laneX(player.standX);
    lane.since += dt;

    if (rolling) {
      lane.since = player.path.length < 2 ? 0 : lane.since;
      const gutter = rolling.x <= GUTTER_LEFT || rolling.x >= GUTTER_RIGHT;
      this.roll(lane, gutter ? Math.sign(rolling.x - 0.5) * (WIDE / 2 - 0.15) : laneX(rolling.x), laneZ(rolling.y), rolling.hook);
      // Out of the hand and down onto the wood over the first metre.
      const out = Math.min(1, -ball.position.z / 1.4);
      ball.position.y = gutter ? BALL - 0.14 : BALL + (1 - out) * 0.55;
    } else if (lane.after) {
      const after = lane.after;
      after.z -= after.speed * dt;
      if (after.z > PIT - 0.8) this.roll(lane, after.x, after.z, 0);
      else lane.after = null;
      if (after.z < PIT) ball.position.y = BALL - (PIT - after.z) * 1.4;
    } else {
      ball.visible = false;
    }
  }

  private roll(lane: Lane, x: number, z: number, hook: number): void {
    const { ball } = lane;
    const travel = ball.visible ? ball.position.z - z : 0;
    ball.visible = true;
    ball.position.set(x, BALL, z);
    // Spinning forwards, with its axis leaning the way it will hook.
    ball.rotateOnWorldAxis(axis.set(-1, 0, -hook * 1.2).normalize(), travel / BALL);
  }

  private stepLane(lane: Lane, dt: number): number {
    const knocks = stepPins(lane.pins.map((pin) => pin.body), dt, PIT + 0.5);
    lane.sweeping = Math.max(0, lane.sweeping - dt * 1.8);
    lane.sweep.visible = lane.sweeping > 0;
    lane.sweep.position.y = 0.35 + Math.abs(lane.sweeping - 0.5) * 3;
    lane.sweep.position.z = -LONG + 0.8 - (1 - lane.sweeping) * 2.4;
    for (const pin of lane.pins) {
      const { body, mesh } = pin;
      pin.drop = Math.max(0, pin.drop - dt * 2.2);
      mesh.visible = pin.up;
      mesh.position.set(body.x, body.y + pin.drop * pin.drop * 2.2, body.z);
      // Tip about the level axis across the way it is falling.
      mesh.quaternion.setFromAxisAngle(axis.set(Math.sin(body.heading), 0, -Math.cos(body.heading)), body.tilt);
    }
    return knocks;
  }

  private trace(lane: Lane, player: BowlingPlayer, color: string): void {
    const paths: Array<{ path: readonly LanePoint[]; gutter: boolean }> = player.traces.length > 1 || player.phase === 'aim' ? [...player.traces] : [];
    const key = `${player.throws}:${paths.length}:${color}`;
    if (key === lane.traced) return;
    lane.traced = key;
    const position: number[] = [];
    const tint: number[] = [];
    const index: number[] = [];
    paths.forEach((trace, age) => {
      const wide = 0.07 - age * 0.01;
      const rgb = trace.gutter ? [1, 0.2, 0.15] : age === 0 ? [1, 0.82, 0.1] : [1, 1, 1];
      trace.path.forEach((point, i) => {
        const at = position.length / 3;
        for (const side of [-wide, wide]) {
          position.push(laneX(point.x) + side, 0.02 + (4 - age) * 0.002, laneZ(point.y));
          tint.push(...rgb);
        }
        if (i > 0) index.push(at - 2, at - 1, at, at - 1, at + 1, at);
      });
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(tint), 3));
    geometry.setIndex(index);
    lane.trail.geometry.dispose();
    lane.trail.geometry = geometry;
  }

  private roster(bowlers: readonly Bowler[]): void {
    for (const bowler of bowlers) {
      if (this.toys.has(bowler.id)) continue;
      const actor = this.world.cast(bowler.key, { color: bowler.color, ring: true, ...(bowlers.length > 1 ? { label: bowler.label } : {}) });
      actor.yaw = 90;
      actor.snap();
      this.toys.set(bowler.id, { actor, x: 0, z: 3, mood: 0, act: null });
    }
  }

  /** Where every toy stands and what it is doing with its arms. */
  private stand(state: BowlingState, bowlers: readonly Bowler[], dt: number): void {
    let waiting = 0;
    for (const bowler of bowlers) {
      const toy = this.toys.get(bowler.id);
      const player = state.players.find((entry) => entry.id === bowler.id);
      if (!toy || !player) continue;
      const { actor } = toy;
      const lane = this.laneOf(bowler.id);
      toy.mood = Math.max(0, toy.mood - dt);
      actor.group.visible = player.present || lane !== undefined;
      actor.pose = null;
      actor.yaw = 90;
      let x: number;
      let z: number;
      let y = 0;
      if (state.over) {
        const best = Math.max(...state.players.map((entry) => entry.score));
        const n = bowlers.indexOf(bowler);
        // Either side of the score sheet in the middle of the screen.
        x = (n % 2 === 0 ? -1 : 1) * (2.5 + Math.floor(n / 2) * 1.3);
        z = 0.2 - Math.floor(n / 2) * 0.6;
        actor.act = player.score === best ? 'cheer' : 'clap';
        actor.yaw = -90;
      } else if (lane) {
        const thrown = player.phase === 'roll' || player.phase === 'pins';
        x = lane.root.position.x + laneX(thrown ? player.lockedStandX : player.standX) - 0.42;
        z = 1.9;
        actor.act = 'idle';
        if (player.phase === 'aim') {
          actor.pose = HOLD;
        } else if (player.phase === 'armed') {
          z = 1.3;
          const swing = Math.min(1, Math.max(0, (player.swingRate - 40) / 400));
          const peak = Math.min(1, Math.max(0, (player.swingPeak - SOFT_RATE) / (HARD_RATE - SOFT_RATE)));
          actor.pose = mix(HOLD, BACK, Math.max(0.55, peak, swing), pose);
        } else if (lane.since < 1.3 && thrown) {
          z = 0.75;
          actor.pose = lane.since < 0.08 ? BACK : THROUGH;
          actor.rate = 34;
        }
        if (toy.act && toy.mood > 0) {
          actor.pose = null;
          actor.act = toy.act;
          if (toy.act === 'cheer') actor.yaw = -90;
        }
      } else {
        // Waiting their turn, at the side.
        // Left of the lane: the ball return has the right.
        x = -(WIDE / 2 + 0.9 + (waiting % 2) * 0.7);
        z = 0.2 - waiting * 2;
        y = -0.75;
        actor.yaw = 62;
        actor.act = this.lanes.some((other) => this.toys.get(other.tenant)?.act === 'cheer' && this.toys.get(other.tenant)!.mood > 0) ? 'clap' : 'idle';
        waiting++;
      }
      const jump = Math.hypot(x - toy.x, z - toy.z) > 4;
      const k = jump ? 1 : 1 - Math.exp(-9 * dt);
      toy.x += (x - toy.x) * k;
      toy.z += (z - toy.z) * k;
      actor.group.position.set(toy.x, y, toy.z);
      if (actor.tag) actor.tag.visible = !state.over && (!lane || !state.config.turnBased);

      // The ball in the hand, until it leaves it.
      if (!lane) continue;
      lane.held.visible = !state.over && (player.phase === 'aim' || player.phase === 'armed');
      if (lane.held.visible) {
        actor.toy.hand('R', hand, forearm);
        lane.held.position.copy(actor.group.position).add(hand).addScaledVector(forearm.normalize(), BALL * 0.8);
      }
    }
  }

  private shoot(state: BowlingState, dt: number): void {
    const { world } = this;
    const lane = this.lanes[0]!;
    const player = state.players.find((entry) => entry.id === lane.tenant);
    let mode = 'aim';
    if (state.over) mode = 'over';
    else if (this.lanes.length > 1) mode = 'wide';
    else if (player?.phase === 'roll') mode = 'roll';
    else if (player?.phase === 'pins' || lane.hold < 1) mode = 'pins';
    const cut = this.camera === '';
    this.camera = mode;
    let reach = 10;
    if (mode === 'over') {
      world.aim([0, 4.6, -8], [0, 1.6, 1], 2, dt, 40);
    } else if (mode === 'wide') {
      const n = this.lanes.length;
      world.aim([0, 1.5 + n * 3, 6 + n * 4.5], [0, -1, -7], cut ? 0 : 3, dt, 40);
      reach = 8 + n * 4;
    } else if (mode === 'roll') {
      const ball = lane.ball.position;
      const z = Math.max(ball.z, -LONG + 4.2);
      // Up and to one side while the thrower is still in the way.
      const near = Math.max(0, 1 + ball.z / 6);
      world.aim([ball.x * 0.55 + near * 1.7, 2.3 + near * 1.7, z + 4.8 + near * 2], [ball.x * 0.45, 0.2, z - 4], 7, dt, 40);
    } else if (mode === 'pins') {
      world.aim([1.5, 3.6, -LONG + 6], [0, 0.1, -LONG - 0.8], 3.5, dt, 38);
    } else {
      const x = player ? laneX(player.standX) : 0;
      world.aim([x * 0.55 + 1.5, 4.6, 9.4], [x * 0.3 + 0.1, -0.7, -6], cut ? 0 : 3.5, dt, 36);
    }
    world.light(0, mode === 'pins' || mode === 'roll' ? -LONG + 4 : -5, reach);
  }

  private build(count: number): void {
    const { world } = this;
    for (const lane of this.lanes) {
      world.remove(lane.root);
      world.remove(lane.held);
    }
    this.lanes.length = 0;
    this.built = count;
    // Everything else on the desk stands clear of however many lanes there are.
    if (this.props) world.remove(this.props);
    this.props = this.clutter(((count - 1) / 2) * (WIDE + GAP));
    for (let i = 0; i < count; i++) this.lanes.push(this.lane((i - (count - 1) / 2) * (WIDE + GAP)));
    this.camera = '';
  }

  /** What else is on the desk, far enough out to clear four lanes' worth of camera. */
  private clutter(out: number): Mesh {
    return this.world.pile((pile) => {
      const books = (x: number, z: number, turn: number): void => {
        ['#2f8fe8', '#ffc61a', '#ee3b24'].forEach((color, i) => {
          pile.add(new BoxGeometry(5, 0.8, 3.6), '#fff6e4', [x, -0.25 + i, z], [0, turn + i * 0.12, 0]);
          pile.add(new BoxGeometry(5.25, 0.22, 3.85), color, [x, 0.22 + i, z], [0, turn + i * 0.12, 0]);
        });
      };
      const mug = (x: number, z: number, color: string): void => {
        pile.add(new CylinderGeometry(1.5, 1.35, 3, 24), color, [x, 0.75, z]);
        pile.add(new CylinderGeometry(1.3, 1.3, 0.1, 24), '#4a2413', [x, 2.28, z]);
        pile.add(new TorusGeometry(0.85, 0.24, 8, 18), color, [x + 1.6, 0.8, z]);
      };
      const cup = (x: number, z: number): void => {
        pile.add(new CylinderGeometry(1.2, 1.1, 2.4, 6), '#7a58c9', [x, 0.45, z]);
        ['#ffc61a', '#ee3b24', '#2ed573', '#2f8fe8'].forEach((color, i) => {
          const lean = (i - 1.5) * 0.2;
          pile.add(new CylinderGeometry(0.17, 0.17, 4, 6), color, [x + (i - 1.5) * 0.45, 2.3, z + (i % 2) * 0.4], [0, 0, -lean]);
          pile.add(new CylinderGeometry(0, 0.17, 0.5, 6), '#f3cf9b', [x + (i - 1.5) * 0.45 + lean * 2.2, 4.5, z + (i % 2) * 0.4], [0, 0, -lean]);
        });
      };
      books(-(out + 11), -19, 0.4);
      mug(-(out + 10), -10, '#2ed573');
      cup((out + 9.5), -11);
      books((out + 11), -23, -0.3);
      mug((out + 9), -21, '#ff7a5c');
      cup(-(out + 9), -28);
    });
  }

  private lane(at: number): Lane {
    const { world } = this;
    const root = new Group();
    root.position.x = at;
    const length = LONG + 2.2;
    const inner = WIDE * (GUTTER_RIGHT - GUTTER_LEFT);

    const wood = new Mesh(new PlaneGeometry(inner, length + 3.6), new MeshStandardMaterial({ map: laneTexture(), roughness: 0.22, envMapIntensity: 0.9 }));
    wood.rotation.x = -Math.PI / 2;
    wood.position.z = 3.6 / 2 - length / 2;
    root.add(wood);

    const pile = new Pile();
    const gutter = (WIDE - inner) / 2 + 0.24;
    for (const side of [-1, 1]) {
      const x = side * (inner / 2 + gutter / 2);
      pile.add(new BoxGeometry(gutter, 0.4, length + 3.6), '#8a5a36', [x, -0.55, 3.6 / 2 - length / 2]);
      pile.add(new BoxGeometry(gutter, 0.2, length + 3.6), '#5a4660', [x, -0.25, 3.6 / 2 - length / 2]);
      // A giant pencil for a rail.
      const rail = side * (inner / 2 + gutter + 0.2);
      pile.add(new CylinderGeometry(0.22, 0.22, length + 2, 6), side < 0 ? '#ffc61a' : '#2f8fe8', [rail, 0, -length / 2 + 1], [Math.PI / 2, 0, 0]);
      pile.add(new CylinderGeometry(0.23, 0.23, 0.5, 6), '#ff8ab3', [rail, 0, 2.25], [Math.PI / 2, 0, 0]);
    }
    // The box the lane is built on.
    pile.add(new BoxGeometry(inner, 0.72, length + 3.6), '#8a5a36', [0, -0.38, 3.6 / 2 - length / 2]);
    // Behind the deck: the pit, its cushion and the masking board.
    const back = -length - 1.6;
    pile.add(new BoxGeometry(WIDE + 1.4, 0.1, 1.8), '#14101c', [0, -1.9, -length - 0.7]);
    pile.add(new BoxGeometry(WIDE + 1.4, 3.4, 0.4), '#24182f', [0, 0, back]);
    for (const side of [-1, 1]) pile.add(new RoundedBoxGeometry(0.5, 3.6, 4.4, 2, 0.16), '#ee3b24', [side * (WIDE / 2 + 0.6), 0.1, -LONG - 1]);
    pile.add(new RoundedBoxGeometry(WIDE + 1.7, 1.5, 0.6, 3, 0.2), '#2f8fe8', [0, 2.5, back + 0.3]);
    for (let i = 0; i < 13; i++) {
      pile.add(new SphereGeometry(0.11, 8, 6), i % 2 ? '#ffd23f' : '#fff4dc', [(i - 6) * 0.56, 1.86, back + 0.66]);
    }
    // The ball return, with the spares waiting on it.
    const home = WIDE / 2 + 1.3;
    for (const side of [-0.18, 0.18]) pile.add(new CylinderGeometry(0.07, 0.07, 6, 8), '#c9d1da', [home + side, -0.25, 0], [Math.PI / 2, 0, 0]);
    pile.add(new TorusGeometry(0.34, 0.09, 8, 16), '#c9d1da', [home, -0.28, 2.9], [Math.PI / 2, 0, 0]);
    ['#7a58c9', '#2ed573', '#ff7a1a'].forEach((color, i) => pile.add(new SphereGeometry(BALL, 20, 14), color, [home, 0.06, 2.3 - i * 0.66]));
    root.add(new Mesh(pile.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.4 })));

    const sign = new Mesh(new PlaneGeometry(4.6, 1.15), new MeshBasicMaterial({ map: signTexture(), toneMapped: false, transparent: true }));
    sign.position.set(0, 2.5, back + 0.66);
    root.add(sign);

    const ballMaterial = new MeshStandardMaterial({ color: '#ff4757', roughness: 0.12, envMapIntensity: 1.3 });
    const ball = new Mesh(new SphereGeometry(BALL, 24, 18), ballMaterial);
    ball.visible = false;
    for (const [x, y, z] of [[0.1, 0.27, 0.08], [-0.1, 0.27, 0.08], [0, 0.29, -0.09]] as const) {
      const hole = new Mesh(new SphereGeometry(0.055, 10, 8), new MeshStandardMaterial({ color: '#1d1420', roughness: 0.6 }));
      hole.position.set(x, y, z);
      ball.add(hole);
    }
    const stripe = new Mesh(new TorusGeometry(BALL * 0.92, 0.03, 8, 32), new MeshStandardMaterial({ color: '#fff4dc', roughness: 0.3 }));
    stripe.position.x = 0.09;
    stripe.rotation.y = Math.PI / 2;
    ball.add(stripe);
    root.add(ball);

    const guide = new Group();
    const guideMaterial = new MeshBasicMaterial({ color: '#ff4757', toneMapped: false, transparent: true, opacity: 0.85 });
    for (let i = 0; i < 9; i++) {
      const dash = new BoxGeometry(0.09, 0.02, 0.45);
      const mesh = new Mesh(dash, guideMaterial);
      mesh.position.set(0, 0.02, -0.5 - i * 0.8);
      guide.add(mesh);
    }
    const head = new Mesh(new CylinderGeometry(0, 0.24, 0.6, 3), guideMaterial);
    head.rotation.x = -Math.PI / 2;
    head.scale.z = 0.08;
    head.position.set(0, 0.04, -7.9);
    guide.add(head);
    root.add(guide);

    const trail = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, side: DoubleSide, depthWrite: false, toneMapped: false }));
    trail.frustumCulled = false;
    root.add(trail);

    const sweep = new Mesh(new RoundedBoxGeometry(WIDE, 0.35, 0.22, 2, 0.08), new MeshStandardMaterial({ color: '#ffc61a', roughness: 0.4 }));
    sweep.visible = false;
    root.add(sweep);

    const pins = PIN_SPOTS.map((spot) => {
      const body = standingPin(laneX(spot.x), -LONG - (spot.y - PIN_HEAD_Y) * WIDE);
      const mesh = new Mesh(this.pinGeometry, this.pinMaterial);
      root.add(mesh);
      return { body, mesh, up: true, drop: 0 };
    });

    world.add(root);
    for (const flat of [wood, sign, trail, ...guide.children]) flat.castShadow = false;
    const held = world.add(new Mesh(new SphereGeometry(BALL, 24, 18), ballMaterial));
    held.visible = false;
    return { root, pins, ball, held, ballMaterial, guide, guideMaterial, trail, sweep, tenant: -1, hold: 1, throws: 0, after: null, since: 9, sweeping: 0, traced: '' };
  }

  dispose(): void {
    this.lanes.length = 0;
    this.toys.clear();
    this.pinGeometry.dispose();
    this.pinMaterial.dispose();
    this.world.dispose();
  }
}

const pose = makePose();
const hand = new Vector3();
const forearm = new Vector3();
const axis = new Vector3();

/** A vinyl pin, centred on its middle, with two red neck bands. */
function pinShape(): BufferGeometry {
  const h = PIN_HEIGHT;
  const profile: ReadonlyArray<readonly [number, number]> = [
    [0.001, 0], [0.11, 0.005], [0.165, 0.12], [0.18, 0.28], [0.14, 0.48], [0.075, 0.62],
    [0.072, 0.69], [0.078, 0.74], [0.095, 0.82], [0.105, 0.9], [0.085, 0.97], [0.001, 1],
  ];
  const points = profile.map(([r, y]) => new Vector2(r, (y - 0.5) * h));
  const geometry = new LatheGeometry(points, 16).toNonIndexed();
  const position = geometry.attributes['position']!;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const up = position.getY(i) / h + 0.5;
    const red = (up > 0.615 && up < 0.695) || (up > 0.705 && up < 0.745);
    colors.set(red ? [0.85, 0.06, 0.03] : [0.96, 0.93, 0.85], i * 3);
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  return geometry;
}

/** Boards, the aiming arrows, the dots and the foul line. */
function laneTexture() {
  // The plane runs from 3.6 m behind the foul line to 2.2 m past the head pin.
  const total = LONG + 2.2 + 3.6;
  const W = 512;
  const H = 2048;
  const down = (metres: number): number => H - ((metres + 3.6) / total) * H;
  const map = paint(W, H, (g) => {
    for (let i = 0; i < 27; i++) {
      g.fillStyle = ['#e9b46a', '#dfa45a', '#f0c07a'][(i * 5) % 3]!;
      g.fillRect((i * W) / 27, 0, W / 27 + 1, H);
      g.fillStyle = 'rgb(90 50 20 / 0.25)';
      g.fillRect((i * W) / 27, 0, 1.5, H);
    }
    // The approach and the pin deck in darker wood.
    g.fillStyle = 'rgb(120 60 30 / 0.28)';
    g.fillRect(0, down(0), W, H - down(0));
    g.fillStyle = 'rgb(255 240 210 / 0.4)';
    g.fillRect(0, 0, W, down(LONG - 0.8));
    g.fillStyle = '#c23b22';
    g.fillRect(0, down(0) - 5, W, 10);
    for (let i = -3; i <= 3; i++) {
      const x = W / 2 + i * W * 0.12;
      const y = down(5.4 - Math.abs(i) * 0.55);
      g.beginPath();
      g.moveTo(x, y - 46);
      g.lineTo(x - 15, y);
      g.lineTo(x + 15, y);
      g.fill();
      g.beginPath();
      g.arc(x, down(-1.2), 7, 0, Math.PI * 2);
      g.fill();
    }
  });
  map.anisotropy = 8;
  return map;
}

function signTexture() {
  return paint(1024, 256, (g) => {
    g.font = "900 170px 'Apple SD Gothic Neo', 'Pretendard', 'Malgun Gothic', sans-serif";
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 34;
    g.strokeStyle = '#24140f';
    g.strokeText('데스크 볼링', 512, 136);
    g.fillStyle = '#ffd23f';
    g.fillText('데스크 볼링', 512, 136);
  });
}
