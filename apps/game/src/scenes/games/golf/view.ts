import {
  BoxGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import type { FighterKey } from '../brawl/types.js';
import { paint } from '../brawl/view/stage.js';
import { makePose, mix, type Pose } from '../brawl/view/poses.js';
import { dice, type Pile } from '../kart/view/build.js';
import type { Actor } from '../table/actor.js';
import { PaneCamera, type Rect } from '../table/panes.js';
import { LOOKS, type Look } from '../table/room.js';
import { ToyWorld } from '../table/world.js';
import {
  CUP_RADIUS_M,
  GIMME_RADIUS_M,
  RANGE_FLAGS_M,
  dispersionOf,
  distanceToPin,
  findPlayer,
  holeFor,
  refusalFor,
  shooter,
  type Club,
  type GolfHole,
  type GolfPlayer,
  type GolfState,
} from '../golfState.js';

/**
 * The course on the desk, to the rules' own metres.
 *
 * One world unit is one metre of golfState: x is across, and the pin is up the
 * desk at -z. The hole is centred on the origin so the longest one stays inside
 * the room. Everything the rules decide on (fairway width, bunkers, green, the
 * conceded circle) is drawn at exactly that size; water and trees are not in the
 * rules, so none stands where a ball can be.
 */

export interface GolferSeat {
  readonly id: number;
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
}

/** Fairway half width, as lieAt() has it. */
const FAIRWAY = 18;
/** The course board's half width; beyond it is bare desk. */
const BOARD = 64;
const DESK_Y = -1.2;
/** Seconds the drawn ball runs behind the rules, so the club can come down first. */
const LAG = 0.14;
const BALL_R = 0.17;
/** Seconds the camera stays on a ball that has stopped. */
const LINGER = 1.7;
/** Seconds of the look down a new hole. */
const FLYOVER = 3;

const LOOK: Look = { ...LOOKS.day, fog: { color: '#ffdcae', near: 260, far: 900 } };

const ARC: Record<Club, number> = { driver: 0.11, iron: 0.17, wedge: 0.27, putter: 0 };

// --- poses: the golfer faces the ball, its left side to the target ---------

const STAND = { legL: [4, 13] as const, legR: [-4, 13] as const, shinL: [-12] as const, shinR: [-12] as const };
const ADDRESS = makePose({ ...STAND, hips: [8], spine: [18], head: [14], armL: [38, -16], armR: [38, -16], foreL: [8], foreR: [8] });
const TOP = makePose({ ...STAND, turn: -42, spine: [12, 0, -16], head: [14, 0, 34], armL: [86, -66], armR: [30, 116], foreL: [14], foreR: [70] });
const FINISH = makePose({ ...STAND, turn: 66, spine: [-8, 0, 14], head: [-4, 0, -6], armL: [40, 122], armR: [112, -46], foreL: [70], foreR: [30], legR: [-10, 14], shinR: [-42] });
const PUTT = makePose({ ...STAND, spine: [24], head: [24], armL: [30, -15], armR: [30, -15], foreL: [18], foreR: [18] });
const PUTT_BACK = makePose({ armL: [30, -40], armR: [30, 14], turn: -8 }, PUTT);
const PUTT_THROUGH = makePose({ armL: [30, 16], armR: [30, -40], turn: 8 }, PUTT);
const IDLE = makePose({ ...STAND, spine: [4], armL: [10, 16], armR: [18, 6], foreL: [10], foreR: [20] });
const CHEER = makePose({ head: [14], armL: [20, 156], foreL: [6], armR: [20, 156], foreR: [6], legL: [0, 12], legR: [0, 12], stretch: 1.08 });
const SLUMP = makePose({ spine: [28], head: [34], armL: [14, 14], foreL: [8], armR: [14, 14], foreR: [8], legL: [6, 10], legR: [-4, 10], stretch: 0.93 });

interface Sample {
  t: number;
  x: number;
  h: number;
  y: number;
}

interface Golfer {
  readonly seat: GolferSeat;
  readonly actor: Actor;
  readonly anchor: Object3D;
  readonly club: Group;
  readonly heads: Readonly<Record<Club, Object3D>>;
  readonly ball: Mesh;
  readonly shadow: Mesh;
  readonly ring: Mesh;
  readonly aim: Group;
  readonly dots: Mesh[];
  readonly spread: Mesh;
  readonly cam: PaneCamera;
  readonly pose: Pose;
  readonly history: Sample[];
  /** Seconds since the club met the ball; large before the first time. */
  swung: number;
  wound: number;
  landed: number;
  putting: boolean;
  mood: 'cheer' | 'slump' | null;
  moodFor: number;
  linger: number;
  /** The ball was moved, not hit: the camera cuts to it. */
  cut: boolean;
  /** Where the ball is drawn now, in course metres. */
  shown: Sample;
}

const DOWN = new Vector3(0, -1, 0);
const a = new Vector3();
const b = new Vector3();
const UP = new Vector3(0, 1, 0);

function label(text: string, background: string, ink: string): ReturnType<typeof paint> {
  return paint(256, 160, (g) => {
    g.fillStyle = background;
    g.fillRect(0, 0, 256, 160);
    g.strokeStyle = '#24140f';
    g.lineWidth = 14;
    g.strokeRect(0, 0, 256, 160);
    g.fillStyle = ink;
    g.font = "900 100px 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 128, 86);
  });
}

function makeClub(): { club: Group; heads: Record<Club, Object3D> } {
  const club = new Group();
  const steel = new MeshStandardMaterial({ color: '#d5dde6', roughness: 0.3, metalness: 0.4 });
  const rubber = new MeshStandardMaterial({ color: '#2a2a33', roughness: 0.7 });
  const red = new MeshStandardMaterial({ color: '#ee3b24', roughness: 0.4 });
  const shaft = new Mesh(new CylinderGeometry(0.028, 0.028, 1, 8), steel);
  shaft.position.y = 0.5;
  const grip = new Mesh(new CylinderGeometry(0.046, 0.04, 0.3, 10), rubber);
  grip.position.y = 0.1;
  club.add(shaft, grip);
  const head = (w: number, h: number, d: number, material: MeshStandardMaterial): Mesh => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), material);
    mesh.position.set(0, 1, -w / 3);
    club.add(mesh);
    return mesh;
  };
  const driver = new Mesh(new SphereGeometry(0.16, 18, 12), red);
  driver.scale.set(0.8, 0.8, 1.25);
  driver.position.set(0, 1, -0.1);
  club.add(driver);
  return { club, heads: { driver, iron: head(0.24, 0.13, 0.07, steel), wedge: head(0.26, 0.19, 0.08, steel), putter: head(0.3, 0.09, 0.14, rubber) } };
}

/** The board, the fairway, the sand and everything that stands beside them. */
function paintCourse(pile: Pile, hole: GolfHole, z: (y: number) => number, seed: number, drillGreen: boolean): void {
  const die = dice(seed);
  const len = hole.lengthM;
  const near = -28;
  const far = len + 46;
  const slab = (w: number, h: number, x: number, y: number, top: number, color: string, thick = 0.02): void => {
    pile.add(new BoxGeometry(w, thick, h), color, [x, top - thick / 2, z(y)]);
  };
  const disc = (r: number, x: number, y: number, top: number, color: string, segments = 40): void => {
    pile.add(new CircleGeometry(r, segments), color, [x, top, z(y)], [-Math.PI / 2, 0, 0]);
  };
  // The board itself: rough felt on cardboard.
  slab(BOARD * 2, far - near, 0, (near + far) / 2, 0, '#3f9a4a', 0.5);
  slab(BOARD * 2 + 1.6, far - near + 1.6, 0, (near + far) / 2, -0.5, '#c8955c', 0.7);
  // Fairway: exactly where the rules call it one, mown in stripes.
  for (let y = -5, i = 0; y < len; y += 10, i++) {
    const h = Math.min(10, len - y);
    slab(FAIRWAY * 2, h, 0, y + h / 2, 0.02, i % 2 ? '#66c455' : '#74d162');
  }
  for (const side of [-1, 1]) slab(0.3, len + 5, side * (FAIRWAY + 0.15), (len - 5) / 2, 0.022, '#fdf6e3');
  // Tee, or on the putting drill the practice green under every rung.
  if (!drillGreen) {
    slab(7, 6, 0, 0, 0.03, '#4fb048');
    for (const side of [-1, 1]) pile.add(new SphereGeometry(0.22, 12, 8), '#ff5a45', [side * 2.6, 0.2, z(0.6)]);
  } else {
    disc(15.6, 0, 5, 0.042, '#4cae52', 64);
    disc(14.8, 0, 5, 0.05, '#93e27a', 64);
  }
  // Sand in a tray.
  for (const bunker of hole.bunkers) {
    disc(bunker.radiusM, bunker.x, bunker.y, 0.035, '#f4d58d');
    pile.add(new TorusGeometry(bunker.radiusM, 0.22, 6, 40), '#b98048', [bunker.x, 0.06, z(bunker.y)], [Math.PI / 2, 0, 0]);
    for (let i = 0; i < 70; i++) {
      const t = die() * Math.PI * 2;
      const r = Math.sqrt(die()) * (bunker.radiusM - 0.5);
      pile.add(new BoxGeometry(0.16, 0.05, 0.16), die() < 0.5 ? '#d9b46a' : '#fff0c2', [bunker.x + Math.cos(t) * r, 0.05, z(bunker.y + Math.sin(t) * r)]);
    }
  }
  // Green, over the sand as the rules have it.
  if (hole.greenRadiusM > 0) {
    disc(hole.greenRadiusM + 0.8, 0, len, 0.042, '#4cae52', 64);
    disc(hole.greenRadiusM, 0, len, 0.05, '#93e27a', 64);
  }
  // Tufts in the rough, never on anything that plays.
  for (let i = 0; i < 420; i++) {
    const x = (die() < 0.5 ? -1 : 1) * (FAIRWAY + 1.5 + die() * (BOARD - FAIRWAY - 3));
    const y = near + 2 + die() * (far - near - 4);
    if (Math.hypot(x, y - len) < hole.greenRadiusM + 2 || hole.bunkers.some((k) => Math.hypot(x - k.x, y - k.y) < k.radiusM + 1)) continue;
    pile.add(new ConeGeometry(0.28 + die() * 0.2, 0.5 + die() * 0.5, 5), die() < 0.5 ? '#2f7f3c' : '#57ad4e', [x, 0.25, z(y)]);
  }
  // Paper hills and card trees along the edges.
  for (let y = near + 12; y < far - 8; y += 26) {
    for (const side of [-1, 1]) {
      const x = side * (50 + die() * 8);
      if (die() < 0.6) {
        const r = 6 + die() * 6;
        pile.add(new SphereGeometry(r, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), die() < 0.5 ? '#7cc45c' : '#b4d66a', [x, 0, z(y + die() * 10)], [0, die() * 3, 0], [1, 0.45 + die() * 0.25, 1]);
      }
      for (let i = 0; i < 2; i++) {
        const tx = side * (36 + die() * 14);
        const ty = y + die() * 24;
        if (Math.hypot(tx, ty - len) < hole.greenRadiusM + 6) continue;
        const h = 4 + die() * 4;
        pile.add(new CylinderGeometry(0.32, 0.4, 1.6, 6), '#8a5a34', [tx, 0.8, z(ty)]);
        const leaf = die() < 0.5 ? '#2e8b57' : '#47a447';
        pile.add(new ConeGeometry(h * 0.36, h * 0.7, 8), leaf, [tx, 1.6 + h * 0.3, z(ty)]);
        pile.add(new ConeGeometry(h * 0.27, h * 0.55, 8), leaf, [tx, 1.6 + h * 0.65, z(ty)]);
      }
    }
  }
}

/** Desk things past the board's edge, big as they are next to a whole golf hole. */
function paintDesk(pile: Pile, len: number, z: (y: number) => number): void {
  const pencil = (color: string, x: number, y: number, length: number, turn: number): void => {
    const r = 2.2;
    const at = (d: number): [number, number, number] => [x + Math.sin(turn) * d, DESK_Y + r, z(y) - Math.cos(turn) * d];
    const lie: [number, number, number] = [-Math.PI / 2, 0, -turn];
    pile.add(new CylinderGeometry(r, r, length, 6), color, at(length / 2), lie);
    pile.add(new ConeGeometry(r, r * 3, 6), '#e9c28d', at(length + r * 1.5), lie);
    pile.add(new ConeGeometry(r * 0.34, r, 6), '#3a3a42', at(length + r * 2.5), lie);
    pile.add(new CylinderGeometry(r * 1.03, r * 1.03, r * 1.4, 12), '#c9d2da', at(-r * 0.7), lie);
    pile.add(new CylinderGeometry(r, r, r * 1.6, 12), '#ff8a9a', at(-r * 2.1), lie);
  };
  const mug = (x: number, y: number, color: string): void => {
    pile.add(new CylinderGeometry(11, 9.6, 25, 28), color, [x, DESK_Y + 12.5, z(y)]);
    pile.add(new CylinderGeometry(9.6, 9.6, 0.3, 28), '#4a2a1c', [x, DESK_Y + 25.1, z(y)]);
    pile.add(new TorusGeometry(6.4, 1.9, 10, 24), color, [x + Math.sign(x) * 12, DESK_Y + 13, z(y)]);
  };
  const books = (x: number, y: number, turn: number): void => {
    let at = DESK_Y;
    ['#4a7de0', '#f0b429', '#3caf7a'].forEach((color, i) => {
      const h = 4.5 + (i % 2) * 2;
      pile.add(new BoxGeometry(32 - i * 3, h, 22), color, [x, at + h / 2, z(y)], [0, turn + i * 0.12, 0]);
      pile.add(new BoxGeometry(30 - i * 3, h * 0.66, 22.2), '#fdf6e3', [x + 1.2, at + h / 2, z(y)], [0, turn + i * 0.12, 0]);
      at += h;
    });
  };
  pencil('#ffc61a', -BOARD - 8, len * 0.1, 62, 0.14);
  pencil('#ee3b24', BOARD + 9, len * 0.42, 54, -0.2);
  pencil('#3fb6ff', -BOARD - 12, len * 0.72, 58, -0.08);
  mug(BOARD + 26, len * 0.82, '#ee6a4d');
  mug(-BOARD - 30, len * 0.44, '#5a8dee');
  books(-34, len + 74, 0.3);
  books(BOARD + 34, len * 0.18, -0.25);
  pile.add(new TorusGeometry(10, 4, 12, 36), '#ffe08a', [40, DESK_Y + 4, z(len + 78)], [Math.PI / 2, 0, 0]);
  for (const [x, y, color] of [
    [BOARD + 16, len * 0.62, '#ffe66d'],
    [-BOARD - 18, len * 0.9, '#8fe3ff'],
    [BOARD + 14, -12, '#ff9ecb'],
    [-BOARD - 14, -10, '#ffe66d'],
  ] as const) {
    pile.add(new BoxGeometry(18, 0.4, 18), color, [x, DESK_Y + 0.2, z(y)], [0, x * 0.03, 0]);
  }
}

export class GolfView {
  private readonly world: ToyWorld;
  private golfers: Golfer[] = [];
  private course: Object3D[] = [];
  private courseKey = '';
  private readonly flag = new Group();
  private readonly cloth: Mesh;
  private readonly cup = new Group();
  private readonly breaks: Mesh[] = [];
  private readonly round = new PaneCamera();
  private centre = 0;
  private flyover = 0;
  private focus: number | null = null;
  private practice = false;

  constructor(host: HTMLElement) {
    this.world = new ToyWorld(host, LOOK);
    const pole = new Mesh(new CylinderGeometry(0.07, 0.07, 5, 8), new MeshStandardMaterial({ color: '#fdf6e3' }));
    pole.position.y = 2.5;
    this.cloth = new Mesh(new PlaneGeometry(1.9, 1.2), new MeshBasicMaterial({ side: DoubleSide, toneMapped: false }));
    this.flag.add(pole, this.cloth);
    this.world.scene.add(this.flag);
    const flatOn = (geometry: CircleGeometry | RingGeometry, color: string, y: number): void => {
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ color, toneMapped: false }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = y;
      this.cup.add(mesh);
    };
    flatOn(new CircleGeometry(CUP_RADIUS_M * 3.2, 24), '#1c2e1c', 0.062);
    flatOn(new RingGeometry(GIMME_RADIUS_M - 0.045, GIMME_RADIUS_M, 48), '#ffffff', 0.064);
    this.world.scene.add(this.cup);
    // Which way the ball bends on the green: chevrons beside the line.
    const chevron = new ConeGeometry(0.16, 0.34, 3);
    chevron.rotateX(-Math.PI / 2);
    chevron.scale(1, 0.2, 1);
    const paintOn = new MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false, toneMapped: false });
    for (let i = 0; i < 8; i++) {
      const mesh = new Mesh(chevron, paintOn);
      this.breaks.push(mesh);
      this.world.scene.add(mesh);
    }
  }

  async load(keys: readonly FighterKey[], onProgress: (done: number) => void): Promise<void> {
    await this.world.load(keys, onProgress);
  }

  get portraits(): ToyWorld['portraits'] {
    return this.world.portraits;
  }

  /** Who is playing, again whenever that changes. */
  build(seats: readonly GolferSeat[], practice: boolean): void {
    this.clearGolfers();
    this.practice = practice;
    const { world } = this;
    this.golfers = seats.map((seat) => {
      const actor = world.cast(seat.key, { color: seat.color });
      actor.rate = 22;
      actor.turnRate = 14;
      const anchor = new Object3D();
      actor.hold(anchor, 'R');
      const { club, heads } = makeClub();
      world.scene.add(club);
      const solid = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.3, emissive: '#555555' });
      const ball = new Mesh(new SphereGeometry(BALL_R, 18, 12), solid);
      ball.castShadow = true;
      const flat = (geometry: CircleGeometry | RingGeometry, color: string, opacity: number): Mesh => {
        const mesh = new Mesh(geometry, new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false }));
        mesh.rotation.x = -Math.PI / 2;
        world.scene.add(mesh);
        return mesh;
      };
      const shadow = flat(new CircleGeometry(BALL_R * 1.5, 16), '#17301a', 0.45);
      const ring = flat(new RingGeometry(0.28, 0.4, 32), seat.color, 0.95);
      const aim = new Group();
      const stripe = new MeshBasicMaterial({ color: seat.color, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false });
      const dash = new PlaneGeometry(0.16, 0.55);
      dash.rotateX(-Math.PI / 2);
      for (let i = 0; i < 14; i++) {
        const mesh = new Mesh(dash, stripe);
        aim.add(mesh);
      }
      world.scene.add(ball, aim);
      const dots = Array.from({ length: 15 }, () => flat(new CircleGeometry(0.9, 20), seat.color, 0.8));
      const spread = flat(new RingGeometry(0.93, 1, 56), '#ffffff', 0.9);
      return {
        seat, actor, anchor, club, heads, ball, shadow, ring, aim, dots, spread, cam: new PaneCamera(), pose: makePose(), history: [],
        swung: 99, wound: 0, landed: 99, putting: false, mood: null, moodFor: 0, linger: 0, cut: true, shown: { t: 0, x: 0, h: 0, y: 0 },
      } satisfies Golfer;
    });
  }

  /** Panes for practice: halves for two, quarters for more. */
  rects(): Rect[] {
    const n = this.golfers.length;
    if (!this.practice || n <= 1) return this.golfers.map(() => ({ x: 0, y: 0, w: 1, h: 1 }));
    if (n === 2) return [0, 1].map((i) => ({ x: i / 2, y: 0, w: 0.5, h: 1 }));
    return this.golfers.map((_, i) => ({ x: (i % 2) / 2, y: Math.floor(i / 2) / 2, w: 0.5, h: 0.5 }));
  }

  /** The hole the rules are on; drawn again only when it is another one. */
  private layCourse(state: GolfState): void {
    const range = this.practice && state.drill === 'range';
    const player = state.players[0];
    if (!player) return;
    // The ladder greens differ per player; the longest one's board serves all.
    const hole = this.practice && !range ? { ...holeFor(state, player), lengthM: 10, greenRadiusM: 0, bunkers: [] } : holeFor(state, player);
    const key = this.practice ? state.drill : `${state.seed}:${state.hole}`;
    if (key === this.courseKey) return;
    this.courseKey = key;
    for (const object of this.course) this.world.remove(object);
    this.centre = hole.lengthM / 2;
    const z = (y: number): number => this.centre - y;
    const board = this.world.pile((pile) => {
      paintCourse(pile, hole, z, 500 + state.hole * 7, this.practice && !range);
      paintDesk(pile, hole.lengthM, z);
    });
    board.castShadow = false;
    const desk = this.world.desk(DESK_Y, 1200);
    const wood = (desk.material as MeshStandardMaterial).map;
    wood?.repeat.set(16, 16);
    this.course = [board, desk];
    if (range) {
      for (const metres of RANGE_FLAGS_M) {
        const post = this.world.add(new Mesh(new CylinderGeometry(0.16, 0.16, 6, 8), new MeshStandardMaterial({ color: '#fdf6e3' })));
        post.position.set(-6, 3, z(metres));
        const sign = this.world.add(new Mesh(new PlaneGeometry(6, 3.6), new MeshBasicMaterial({ map: label(`${metres}`, '#ffc61a', '#24140f'), toneMapped: false })));
        sign.position.set(-6, 6.6, z(metres));
        const line = this.world.add(new Mesh(new BoxGeometry(FAIRWAY * 2, 0.02, 0.6), new MeshStandardMaterial({ color: '#fdf6e3' })));
        line.position.set(0, 0.03, z(metres));
        this.course.push(post, sign, line);
      }
    }
    const cloth = this.cloth.material as MeshBasicMaterial;
    cloth.map?.dispose();
    cloth.map = label(String(state.hole), '#ee3b24', '#ffffff');
    cloth.needsUpdate = true;
    for (const golfer of this.golfers) {
      golfer.history.length = 0;
      golfer.swung = golfer.landed = 99;
      golfer.mood = null;
      golfer.linger = 0;
    }
    this.focus = null;
    if (!this.practice) this.flyover = FLYOVER;
  }

  private golfer(id: number): Golfer | undefined {
    return this.golfers.find((g) => g.seat.id === id);
  }

  /** Whose shot the one camera of a round is on. */
  get focused(): number | null {
    return this.focus;
  }

  /** Where the tag over a far flag goes on the screen, or null if it needs none. */
  pinMarker(state: GolfState): { x: number; y: number } | null {
    const player = this.focus === null ? undefined : findPlayer(state, this.focus);
    if (this.practice || !player || this.flyover > 0 || player.flight || state.phase !== 'aim') return null;
    if (distanceToPin(state, player) < 45) return null;
    const at = this.round.onScreen([0, 6.4, this.centre - holeFor(state, player).lengthM]);
    return at.x > 0.05 && at.x < 0.95 && at.y > 0.05 && at.y < 0.8 ? { x: at.x, y: Math.max(at.y, 0.23) } : null;
  }

  struck(id: number, putting: boolean): void {
    const golfer = this.golfer(id);
    if (!golfer) return;
    golfer.swung = 0;
    golfer.landed = 99;
    golfer.putting = putting;
    golfer.mood = null;
    golfer.linger = 0;
    golfer.history.length = 0;
    this.focus = id;
    this.flyover = 0;
  }

  landed(id: number, lie: string): void {
    const golfer = this.golfer(id);
    if (!golfer) return;
    golfer.landed = 0;
    const { x, y } = golfer.shown;
    const color = lie === 'bunker' ? '#f4d58d' : lie === 'rough' ? '#57ad4e' : '#ffffff';
    for (let i = 0; i < (this.world.low ? 5 : lie === 'bunker' ? 22 : 10); i++) {
      const angle = i * 2.399;
      this.world.effects.add({
        shape: 'chip', x, y: 0.2, z: this.centre - y, vx: Math.cos(angle) * 2.4, vy: 3 + (i % 4), vz: Math.sin(angle) * 2.4,
        size: 0.22, angle, spin: 8, color, life: 0.7, gravity: 12,
      });
    }
    golfer.cam.shake.add(0.15);
    this.round.shake.add(0.15);
  }

  rested(id: number): void {
    const golfer = this.golfer(id);
    if (golfer) golfer.linger = LINGER;
  }

  react(id: number, good: boolean): void {
    const golfer = this.golfer(id);
    if (!golfer) return;
    golfer.mood = good ? 'cheer' : 'slump';
    golfer.moodFor = 2.2;
  }

  holed(id: number): void {
    const golfer = this.golfer(id);
    if (!golfer) return;
    const { x, y } = golfer.shown;
    this.world.confetti(x, 1.4, this.centre - y, 70);
  }

  pop(id: number, text: string, color: string): void {
    const golfer = this.golfer(id);
    if (!golfer) return;
    const { x, y } = golfer.shown;
    this.world.pop(text, [x, 2.3, this.centre - y], color, 0.75);
  }

  /** Bearing from the ball to the cup with the aim on it, radians, + right. */
  private bearing(state: GolfState, player: GolfPlayer, aim: boolean): number {
    const hole = holeFor(state, player);
    const toPin = Math.atan2(-player.ball.x, hole.lengthM - player.ball.y);
    // Within a metre of the cup the bearing swings wildly: look up the hole.
    const steady = Math.hypot(player.ball.x, hole.lengthM - player.ball.y) < 0.6 ? 0 : toPin;
    return steady + (aim ? (player.aimDeg * Math.PI) / 180 : 0);
  }

  private trackBall(golfer: Golfer, player: GolfPlayer, dt: number): void {
    const time = this.world.time;
    const { flight, plan } = player;
    let h = 0;
    if (flight?.airborne && plan && plan.carryM > 0) {
      const p = 1 - Math.max(0, flight.carryLeft) / plan.carryM;
      h = Math.sin(Math.min(1, p) * Math.PI) * plan.carryM * (plan.kind === 'half' ? 0.12 : ARC[plan.club]);
    } else if (flight && golfer.landed < 1.2 && !golfer.putting) {
      h = Math.abs(Math.sin(golfer.landed * 9)) * 2 * Math.exp(-golfer.landed * 3.5);
    }
    golfer.landed += dt;
    golfer.history.push({ t: time, x: player.ball.x, h, y: player.ball.y });
    while (golfer.history.length > 2 && golfer.history[1]!.t <= time - LAG) golfer.history.shift();
    const lagging = golfer.swung < 0.6 || flight !== null;
    const before = golfer.shown;
    golfer.shown = lagging ? golfer.history[0]! : { t: time, x: player.ball.x, h, y: player.ball.y };
    if (!flight && Math.hypot(golfer.shown.x - before.x, golfer.shown.y - before.y) > 15) {
      golfer.cut = true;
      golfer.linger = 0;
    }
    if (golfer.swung < LAG && golfer.history[0]!.t > time - LAG && plan) golfer.shown = { t: time, x: plan.startX, h: 0, y: plan.startY };
  }

  private place(golfer: Golfer, state: GolfState, player: GolfPlayer, addressing: boolean, index: number, dt: number): void {
    const { actor, pose } = golfer;
    const hole = holeFor(state, player);
    this.trackBall(golfer, player, dt);
    const { x, h, y } = golfer.shown;
    const bz = this.centre - y;
    const lift = 0.06 + BALL_R;
    golfer.ball.position.set(x, lift + h, bz);
    golfer.shadow.position.set(x, 0.07, bz);
    golfer.shadow.scale.setScalar(1 + h * 0.06);
    golfer.ring.position.set(x, 0.075, bz);
    golfer.ring.visible = h < 0.2;
    // Kept the size of a few pixels far off, so it can be followed.
    const far = (this.practice ? golfer.cam : this.round).camera.position.distanceTo(golfer.ball.position);
    golfer.ball.scale.setScalar(Math.max(1, far / 26));
    if (h > 0.4 || (player.flight && golfer.swung > LAG)) {
      this.world.effects.add({ shape: 'dot', x, y: lift + h, z: bz, size: 0.22 * Math.max(1, far / 30), grow: 0.2, color: golfer.seat.color, alpha: 0.75, life: 0.45, glow: 0.3 });
    }

    golfer.swung += dt;
    golfer.moodFor -= dt;
    if (golfer.moodFor <= 0) golfer.mood = null;
    const swinging = golfer.swung < 2 || player.flight !== null;
    const putting = swinging ? golfer.putting : player.lie === 'green';
    const bearing = this.bearing(state, player, addressing);

    // Where the body stands: beside the ball it struck, facing it, left side up the line.
    if (!swinging || golfer.swung > 2.2) {
      const right = a.set(Math.cos(bearing), 0, Math.sin(bearing));
      const forward = b.set(Math.sin(bearing), 0, -Math.cos(bearing));
      const beside = putting ? 0.72 : 1.02;
      actor.group.position.set(x, 0.05, bz).addScaledVector(right, -beside);
      if (index > 0) actor.group.position.addScaledVector(right, -0.6 - index * 1.1).addScaledVector(forward, -0.6 - index * 0.4);
      actor.face(right.x, right.z);
    }

    // The wind-up follows the hand; the strike is the rules' own moment.
    const moving = player.pending !== null ? 1 : Math.min(1, player.sweptDeg / (putting ? 45 : 110));
    golfer.wound += ((addressing && !swinging ? moving : 0) - golfer.wound) * (1 - Math.exp(-12 * dt));
    let free = golfer.wound;
    if (golfer.mood) {
      pose.set(golfer.mood === 'cheer' ? CHEER : SLUMP);
      free = 1;
    } else if (swinging && golfer.swung < 2.2) {
      const t = golfer.swung;
      if (golfer.putting) {
        if (t < LAG) mix(PUTT_BACK, PUTT, t / LAG, pose);
        else mix(PUTT, PUTT_THROUGH, Math.min(1, (t - LAG) / 0.25), pose);
        free = 0;
      } else if (t < LAG) {
        mix(TOP, ADDRESS, (t / LAG) ** 2, pose);
        free = 1 - t / LAG;
      } else {
        const k = Math.min(1, (t - LAG) / 0.2);
        mix(ADDRESS, FINISH, 1 - (1 - k) ** 3, pose);
        free = k;
      }
    } else if (addressing) {
      mix(putting ? PUTT : ADDRESS, putting ? PUTT_BACK : TOP, golfer.wound, pose);
      // A waggle while it waits.
      pose[1 * 3]! += Math.sin(this.world.time * 2.6) * 1.2;
    } else {
      pose.set(IDLE);
      free = 0;
    }
    actor.pose = pose;
    actor.rate = golfer.swung < 0.5 ? 60 : 14;

    // The club: its head on the ball at address, along the forearm once it swings.
    const club: Club = swinging && player.plan ? player.plan.club : golfer.putting && swinging ? 'putter' : player.club;
    for (const key of Object.keys(golfer.heads) as Club[]) golfer.heads[key].visible = key === club;
    golfer.club.visible = (addressing || swinging) && golfer.mood === null;
    if (golfer.club.visible) {
      const hand = a.copy(golfer.anchor.position).add(actor.group.position);
      const startX = swinging && player.plan ? player.plan.startX : x;
      const startY = swinging && player.plan ? player.plan.startY : y;
      const toBall = b.set(startX, lift, this.centre - startY).sub(hand);
      if (swinging && !player.plan) toBall.copy(DOWN);
      const reach = Math.max(0.6, Math.min(1.25, toBall.length()));
      toBall.normalize();
      const along = new Vector3(0, 1, 0).applyQuaternion(golfer.anchor.quaternion);
      const k = golfer.putting && swinging ? 0 : Math.min(1, free * 1.4);
      toBall.lerp(along, k).normalize();
      golfer.club.position.copy(hand);
      golfer.club.quaternion.setFromUnitVectors(UP, toBall);
      golfer.club.scale.setScalar(reach + (1 - reach) * k);
    }

    // The intended line, only while this player may actually hit.
    golfer.aim.visible = addressing && refusalFor(state, player) === null;
    if (golfer.aim.visible) {
      const length = Math.max(1.5, Math.min(60, distanceToPin(state, player)));
      const putt = player.lie === 'green';
      const step = putt ? Math.min(0.75, length / 14) : length / 14;
      golfer.aim.position.set(x, 0.085, bz);
      golfer.aim.rotation.y = -bearing;
      golfer.aim.children.forEach((dash, i) => {
        dash.position.z = -(i + 0.8) * step;
        dash.scale.set(putt ? 0.5 : 1.4, 1, putt ? 0.5 : Math.max(1, step / 1.3));
      });
    }

    // Practice: where the last shots finished, and what they scatter into.
    const range = this.practice && state.drill === 'range';
    golfer.dots.forEach((dot, i) => {
      const shot = range ? player.shots[i] : undefined;
      dot.visible = shot !== undefined;
      if (!shot) return;
      const across = shot.lineErrorM;
      const along = Math.sqrt(Math.max(0, shot.distanceM ** 2 - across ** 2));
      dot.position.set(shot.startX + shot.aimX * along + shot.aimY * across, 0.08, this.centre - (shot.startY + shot.aimY * along - shot.aimX * across));
      dot.scale.setScalar(i === player.shots.length - 1 ? 1.5 : 0.8);
    });
    const scatter = dispersionOf(player);
    golfer.spread.visible = range && scatter.count >= 3;
    if (golfer.spread.visible) {
      golfer.spread.position.set(scatter.meanLine, 0.09, this.centre - scatter.meanDistance);
      golfer.spread.scale.set(Math.max(2, 2 * scatter.sdLine), Math.max(2, 2 * scatter.sdDistance), 1);
    }
    // On the putting drill each player has their own cup.
    if (this.practice && state.drill === 'putting') this.setPin(state, player, hole, bearing);
  }

  private setPin(state: GolfState, player: GolfPlayer, hole: GolfHole, bearing: number): void {
    this.flag.visible = this.cup.visible = hole.greenRadiusM > 0;
    this.flag.position.set(0, 0, this.centre - hole.lengthM);
    this.cup.position.copy(this.flag.position);
    const d = distanceToPin(state, player);
    // Out of the way of a short putt's camera, and never bigger than the putt.
    this.flag.scale.setScalar(player.lie === 'green' ? Math.min(0.8, Math.max(0.3, d / 9)) : 1);
    // It flies the way the wind would push this shot: right or left of the line.
    const side = hole.wind >= 0 ? 1 : -1;
    const flap = Math.sin(this.world.time * (3 + Math.abs(hole.wind))) * 0.18;
    const yaw = -bearing + (side > 0 ? 0 : Math.PI) + flap;
    this.cloth.position.set(Math.cos(yaw) * 0.97, 4.35, -Math.sin(yaw) * 0.97);
    this.cloth.rotation.y = yaw;

    const bend = hole.slopeDegPerM;
    const show = Math.abs(bend) > 0.05 && player.lie === 'green' && player.flight === null;
    this.breaks.forEach((mesh, i) => {
      mesh.visible = show;
      if (!show) return;
      const dirX = Math.sin(bearing);
      const dirY = Math.cos(bearing);
      const along = (d * (Math.floor(i / 2) + 1)) / 5;
      // Slide across the line the way it breaks, faster for a steeper green.
      const slide = ((this.world.time * Math.abs(bend) * 0.9 + i * 0.5) % 1) * 1.2 - 0.6;
      const off = Math.sign(bend) * slide;
      mesh.position.set(player.ball.x + dirX * along + dirY * off, 0.09, this.centre - (player.ball.y + dirY * along - dirX * off));
      mesh.rotation.y = -(bearing + (Math.sign(bend) * Math.PI) / 2);
      mesh.scale.setScalar(Math.min(1, 0.35 + d / 12));
    });
  }

  /** Where the camera should be for this player, and how fast it should get there. */
  private shoot(camera: PaneCamera, golfer: Golfer, state: GolfState, player: GolfPlayer, dt: number): void {
    const { x, h, y } = golfer.shown;
    const bz = this.centre - y;
    const flying = player.flight !== null;
    const bearing = this.bearing(state, player, !flying);
    const moving = flying || golfer.swung < 0.5;
    const putt = moving ? golfer.putting : player.lie === 'green';
    const dx = Math.sin(bearing);
    const dz = -Math.cos(bearing);
    const rx = -dz;
    const rz = dx;
    const narrow = this.practice && this.golfers.length === 2 ? -0.75 : 0;
    const at = (back: number, side: number, up: number): [number, number, number] => [x - dx * back + rx * (side + narrow), up, bz - dz * back + rz * (side + narrow)];
    camera.lit = [x, bz, putt ? 7 : 16];
    const cut = golfer.cut;
    golfer.cut = false;
    const ease = (rate: number): number => (cut ? 0 : rate);
    if (moving && !putt && golfer.swung > LAG + 0.18) {
      const plan = player.plan;
      const heading = plan ? Math.atan2(plan.aimX, plan.aimY) : bearing;
      camera.aim([x - Math.sin(heading) * 11, 3.8 + h * 0.85, bz + Math.cos(heading) * 11], [x + Math.sin(heading) * 6, h * 0.8, bz - Math.cos(heading) * 6], ease(7), dt, 42);
    } else if (moving && putt) {
      const from = player.plan ?? { startX: x, startY: y };
      camera.aim([from.startX - dx * 3.4 + rx * 1.4, 2.5, this.centre - from.startY - dz * 3.4 + rz * 1.4], [x, 0.2, bz], ease(3.5), dt, 40);
    } else if (golfer.linger > 0) {
      // It has just stopped: look at it, and at what is still to do.
      camera.aim(at(6, 2.4, 3.4), [x + dx * 1.5, 0.3, bz + dz * 1.5], ease(2.5), dt, 38);
    } else if (putt) {
      const d = Math.max(0.6, distanceToPin(state, player));
      const long = Math.min(1, d / 10);
      camera.aim(at(6 + long * 1.6, 1.3, 3.8 + long), [x + dx * Math.min(d, 8) * 0.45, 0.3 + long * 0.9, bz + dz * Math.min(d, 8) * 0.45], ease(4), dt, 38);
    } else {
      const reach = Math.min(34, distanceToPin(state, player));
      const ahead = Math.min(5.5, Math.max(2, reach * 0.3));
      const near = this.practice && this.golfers.length > 1 ? 0.8 : 1;
      camera.aim(at(8.2 * near, 1.2, 3.8 * near), [x + dx * ahead + rx * narrow, 0.5, bz + dz * ahead + rz * narrow], ease(3.5), dt, 42);
    }
  }

  render(state: GolfState, dt: number): void {
    if (!this.world.ready) return;
    this.layCourse(state);
    const rects = this.rects();
    const onTurn = shooter(state);
    for (const golfer of this.golfers) golfer.linger = Math.max(0, golfer.linger - dt);

    if (this.practice) {
      this.golfers.forEach((golfer, i) => {
        const player = findPlayer(state, golfer.seat.id);
        if (!player) return;
        golfer.cam.rect = rects[i]!;
        this.place(golfer, state, player, player.flight === null && golfer.linger === 0, 0, dt);
        this.shoot(golfer.cam, golfer, state, player, dt);
        // Each pane sees its own golfer, ball and marks on the one range.
        golfer.cam.before = () => {
          for (const other of this.golfers) this.show(other, other === golfer);
          const hole = holeFor(state, player);
          if (state.drill === 'putting') this.setPin(state, player, hole, this.bearing(state, player, true));
          else {
            this.flag.visible = this.cup.visible = false;
            for (const mesh of this.breaks) mesh.visible = false;
          }
        };
      });
      this.world.renderPanes(dt, this.golfers.map((g) => g.cam));
      return;
    }

    // One camera: on whoever is striking, then on whoever is next.
    const held = this.focus === null ? undefined : this.golfer(this.focus);
    const heldPlayer = this.focus === null ? undefined : findPlayer(state, this.focus);
    const busy = held && heldPlayer && (heldPlayer.flight !== null || held.linger > 0 || (held.swung < LAG && heldPlayer.plan !== null));
    if (!busy) this.focus = onTurn ?? this.focus ?? this.golfers[0]?.seat.id ?? null;
    let behind = 0;
    for (const golfer of this.golfers) {
      const player = findPlayer(state, golfer.seat.id);
      if (!player) continue;
      const up = golfer.seat.id === this.focus;
      const done = player.holedOut || player.pickedUp || player.abandoned;
      this.place(golfer, state, player, up && !done && golfer.linger === 0 && state.phase !== 'over', up ? 0 : ++behind, dt);
      this.show(golfer, true);
      // Somebody else's ball is only a ball; a finished one has left the cup.
      golfer.actor.group.visible = up || !done || golfer.mood !== null;
      // Everybody tees off from one spot: only the player up shows a ball there.
      golfer.ball.visible = golfer.shadow.visible = !player.holedOut && (up || player.strokes > 0);
      golfer.ring.visible = golfer.ring.visible && up && !player.holedOut;
    }

    const player = this.focus === null ? undefined : findPlayer(state, this.focus);
    const golfer = this.focus === null ? undefined : this.golfer(this.focus);
    if (player && golfer) {
      const hole = holeFor(state, player);
      this.setPin(state, player, hole, this.bearing(state, player, false));
      const pin = this.centre - hole.lengthM;
      if (this.flyover > 0) {
        this.flyover -= dt;
        const k = 1 - Math.max(0, this.flyover) / FLYOVER;
        const ease = k * k * (3 - 2 * k);
        const y = hole.lengthM * (1 - ease);
        this.round.lit = [0, this.centre - y, 40];
        this.round.aim([12 * (1 - ease), 26 - ease * 18, this.centre - y + 34], [0, 0, this.centre - y - 14], k < 0.05 ? 0 : 6, dt, 44);
      } else if (state.phase === 'hole_over' || state.phase === 'over') {
        const t = this.world.time * 0.14;
        this.round.lit = [0, pin, 24];
        this.round.aim([Math.sin(t) * 16, 11, pin + Math.cos(t) * 16], [0, 0.5, pin], 2, dt, 40);
      } else {
        this.shoot(this.round, golfer, state, player, dt);
      }
    }
    this.round.before = () => {};
    this.world.renderPanes(dt, [this.round]);
  }

  private show(golfer: Golfer, on: boolean): void {
    golfer.actor.group.visible = on;
    golfer.ball.visible = golfer.shadow.visible = on;
    if (!on) {
      golfer.club.visible = golfer.aim.visible = golfer.ring.visible = golfer.spread.visible = false;
      for (const dot of golfer.dots) dot.visible = false;
      return;
    }
    golfer.ring.visible = golfer.shown.h < 0.2;
  }

  private clearGolfers(): void {
    for (const golfer of this.golfers) {
      const shared = new Set<{ dispose(): void }>();
      for (const root of [golfer.club, golfer.ball, golfer.shadow, golfer.ring, golfer.aim, golfer.spread, ...golfer.dots]) {
        root.traverse((node) => {
          if (!(node instanceof Mesh)) return;
          shared.add(node.geometry);
          shared.add(node.material as { dispose(): void });
        });
        root.removeFromParent();
      }
      for (const thing of shared) thing.dispose();
      this.world.dismiss(golfer.actor);
    }
    this.golfers = [];
  }

  stats(): ReturnType<ToyWorld['stats']> {
    return this.world.stats();
  }

  dispose(): void {
    this.clearGolfers();
    for (const object of this.course) this.world.remove(object);
    this.course = [];
    this.courseKey = '';
    const cloth = this.cloth.material as MeshBasicMaterial;
    cloth.map?.dispose();
    for (const root of [this.flag, this.cup, ...this.breaks]) {
      root.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        node.geometry.dispose();
        (node.material as MeshBasicMaterial).dispose();
      });
      root.removeFromParent();
    }
    this.world.dispose();
  }
}
