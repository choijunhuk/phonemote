import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import type { FighterKey } from '../brawl/types.js';
import { paint } from '../brawl/view/stage.js';
import { makePose, mix, type Pose } from '../brawl/view/poses.js';
import { Pile, dice } from '../kart/view/build.js';
import type { Actor } from '../table/actor.js';
import { PaneCamera, type Rect } from '../table/panes.js';
import { LOOKS } from '../table/room.js';
import { ToyWorld } from '../table/world.js';
import {
  RING_WIDTH,
  TARGET_RADIUS,
  UNDERDRAW_DROP,
  aimRadius,
  shotsThisEnd,
  type Archer,
  type ArcheryShot,
  type ArcheryState,
} from '../archeryState.js';

/**
 * The range on the desk: one lane and one camera per archer.
 *
 * The rules give every archer their own face and resolve a shot the instant the
 * string goes. So the flight here is a replay of a result that already exists:
 * it starts on the loose and calls back when the arrow arrives, which is when
 * the scene makes the noise and shows the number.
 */

export interface ArcherSeat {
  readonly id: number;
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
}

/** Metres between lanes: far enough that no pane sees the neighbour's. */
const LANE = 24;
const FACE_R = 1.3;
/** World metres per aim unit, so the face is exactly the rules' face. */
const SCALE = FACE_R / TARGET_RADIUS;
const FACE_Y = 2.25;
const FACE_Z = -10;
const FLY_S = 0.55;
/** How long the arrow is looked at from behind before the camera closes on the face. */
const LAND_S = 0.35;
const ARROW_LENGTH = 1.25;
/** The archer stands on a block, so the camera sees all of the toy under the target. */
const PERCH = 0.45;
/** The bow is a size up from the toy, to be read from a sofa. */
const BOW = 1.25;
/** World Archery colours, outermost band first, two rings each. */
const BANDS = ['#f6f0e2', '#2a2a33', '#2f9fe0', '#e8463c', '#ffc928'] as const;

// --- poses ----------------------------------------------------------------

/** Side on, bow arm to the target, head turned after it. */
const BASE = {
  turn: 0,
  hips: [2] as const,
  head: [-2, 0, 62] as const,
  legL: [2, 17] as const,
  legR: [-2, 17] as const,
};
const REST = makePose({ ...BASE, spine: [4], head: [-2, 0, 30], armL: [30, 45], foreL: [15], armR: [20, 30], foreR: [50] });
const NOCKED = makePose({ ...BASE, spine: [0], armL: [8, 92], foreL: [2], armR: [66, 34], foreR: [70] });
const DRAWN = makePose({ ...BASE, spine: [-4], armL: [6, 96], foreL: [0], armR: [4, 92], foreR: [158] });
const LOOSED = makePose({ ...BASE, spine: [-6], armL: [-4, 92], foreL: [6], armR: [-34, 104], foreR: [104] });
const CHEER = makePose({ turn: -18, head: [14, 0, 6], armL: [20, 156], foreL: [6], armR: [20, 156], foreR: [6], legL: [0, 12], legR: [0, 12], stretch: 1.06 });
const SLUMP = makePose({ turn: 10, spine: [26], head: [34], armL: [14, 14], foreL: [8], armR: [14, 14], foreR: [8], legL: [6, 10], legR: [-4, 10], stretch: 0.94 });

interface Flight {
  readonly shot: ArcheryShot;
  t: number;
  readonly from: Vector3;
  readonly to: Vector3;
  landed: boolean;
}

interface Lane {
  readonly seat: ArcherSeat;
  readonly x: number;
  readonly group: Group;
  readonly actor: Actor;
  readonly block: Group;
  readonly cam: PaneCamera;
  readonly anchorL: Object3D;
  readonly anchorR: Object3D;
  readonly bow: Group;
  readonly limbs: readonly [Object3D, Object3D];
  readonly strings: readonly [Mesh, Mesh];
  readonly nocked: Mesh;
  readonly stuck: Mesh[];
  readonly reticle: Group;
  readonly circle: Mesh;
  readonly trace: Line;
  readonly replay: Mesh;
  readonly pose: Pose;
  readonly pennant: Mesh;
  draw: number;
  flight: Flight | null;
  /** Seconds since the arrow landed; large before the first one. */
  since: number;
  replayS: number;
  narrow: boolean;
}

/** Where an aim-unit point is on a lane's face. Kept on the screen like the rules keep it drawable. */
function facePoint(laneX: number, x: number, y: number, limit = 1.6): Vector3 {
  const reach = FACE_R * limit;
  const clamp = (v: number): number => Math.min(reach, Math.max(-reach, v * SCALE));
  return new Vector3(laneX + clamp(x), Math.max(0.12, FACE_Y - clamp(y)), FACE_Z);
}

function faceTexture(): ReturnType<typeof paint> {
  return paint(1024, 1024, (g) => {
    const bands = Math.round(TARGET_RADIUS / RING_WIDTH);
    for (let band = 0; band < bands; band++) {
      const r = 506 * ((bands - band) / bands);
      g.fillStyle = BANDS[Math.floor(band / 2)]!;
      g.beginPath();
      g.arc(512, 512, r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = band === 2 || band === 3 ? '#8b8b96' : '#24140f';
      g.lineWidth = 4;
      g.stroke();
      g.fillStyle = band === 2 || band === 3 || band === 4 || band === 5 ? '#ffffff' : '#24140f';
      g.font = "900 30px 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      if (band < 9) g.fillText(String(band + 1), 512 + r - 506 / bands / 2, 512);
    }
    g.fillStyle = '#24140f';
    g.fillRect(500, 510, 24, 4);
    g.fillRect(510, 500, 4, 24);
  });
}

/** A pencil lying along +y from the origin, sharpened at the top. */
function pencil(pile: Pile, color: string, at: readonly [number, number, number], turn: readonly [number, number, number], length: number, r: number): void {
  const holder = new Object3D();
  holder.position.set(...at);
  holder.rotation.set(...turn);
  holder.updateMatrix();
  const part = new Pile();
  part.add(new CylinderGeometry(r, r, length, 6), color, [0, length / 2, 0]);
  part.add(new ConeGeometry(r, r * 3.2, 6), '#e9c28d', [0, length + r * 1.6, 0]);
  part.add(new ConeGeometry(r * 0.34, r * 1.1, 6), '#3a3a42', [0, length + r * 2.66, 0]);
  part.add(new CylinderGeometry(r * 1.04, r * 1.04, r * 1.3, 12), '#c9d2da', [0, -r * 0.6, 0]);
  part.add(new CylinderGeometry(r, r, r * 1.5, 12), '#ff8a9a', [0, -r * 1.9, 0]);
  pile.take(part, holder.matrix);
}

function scenery(pile: Pile, x: number, index: number): void {
  const die = dice(91 + index);
  // The stand: two pencils leaning back against the board, a ruler across.
  for (const side of [-1, 1]) {
    pencil(pile, '#ffc61a', [x + side * 2.15, 0, FACE_Z + 0.4], [-0.12, 0, side * 0.2], 3.3, 0.13);
  }
  pencil(pile, '#3fb6ff', [x, 0, FACE_Z - 1.7], [0.42, 0, 0], 3.4, 0.13);
  pile.add(new BoxGeometry(4.2, 0.16, 0.5), '#f2e3b3', [x, FACE_Y - 1.86, FACE_Z + 0.05]);
  for (let i = -9; i <= 9; i++) {
    pile.add(new BoxGeometry(0.03, i % 3 === 0 ? 0.1 : 0.06, 0.02), '#6b4a2a', [x + i * 0.2, FACE_Y - 1.82, FACE_Z + 0.31]);
  }
  // The straw butt behind the face, coiled.
  pile.add(new CylinderGeometry(1.72, 1.72, 0.44, 48), '#d9a94e', [x, FACE_Y, FACE_Z - 0.28], [Math.PI / 2, 0, 0]);
  for (const r of [1.38, 1.5, 1.63]) pile.add(new TorusGeometry(r, 0.055, 6, 48), r === 1.5 ? '#c08c38' : '#e8bf66', [x, FACE_Y, FACE_Z - 0.06]);
  for (let i = 0; i < 46; i++) {
    const a = die() * Math.PI * 2;
    const r = 1.34 + die() * 0.34;
    pile.add(new BoxGeometry(0.22, 0.025, 0.02), die() < 0.5 ? '#f4d488' : '#b98431', [x + Math.cos(a) * r, FACE_Y + Math.sin(a) * r, FACE_Z - 0.05], [0, 0, a + 1.57 + (die() - 0.5)]);
  }
  // Distance lines of tape across the desk, and the line the archer stands on.
  pile.add(new BoxGeometry(3.4, 0.02, 0.26), '#fff4dc', [x, 0.012, 1.0], [0, 0.02, 0]);
  for (const z of [-3, -6]) pile.add(new BoxGeometry(2.4, 0.02, 0.14), '#e2b183', [x, 0.01, z]);
  // Things that were already on the desk.
  const side = index % 2 === 0 ? 1 : -1;
  pencil(pile, '#ee3b24', [x - side * 3.7, 0.2, -2], [-Math.PI / 2, 0, 0.16], 4.2, 0.2);
  pencil(pile, '#2ed573', [x + side * 4.3, 0.2, -6], [-Math.PI / 2, 0, -0.22], 3.6, 0.2);
  // A mug.
  const mx = x + side * 4.4;
  pile.add(new CylinderGeometry(1.15, 1.0, 2.5, 28), '#ee6a4d', [mx, 1.25, -12.5]);
  pile.add(new CylinderGeometry(1.0, 1.0, 0.05, 28), '#4a2a1c', [mx, 2.5, -12.5]);
  pile.add(new TorusGeometry(1.15, 0.13, 8, 28), '#ff8a6a', [mx, 2.5, -12.5], [Math.PI / 2, 0, 0]);
  pile.add(new TorusGeometry(0.62, 0.2, 10, 24), '#ee6a4d', [mx + side * 1.2, 1.3, -12.5]);
  // Books for a backstop.
  const bx = x - side * 3.6;
  const covers = ['#4a7de0', '#f0b429', '#3caf7a', '#a55eea'];
  let y = 0;
  for (let i = 0; i < 4; i++) {
    const h = 0.5 + die() * 0.28;
    const turn = (die() - 0.5) * 0.3;
    pile.add(new BoxGeometry(4.2 - i * 0.3, h, 2.6), covers[(i + index) % covers.length]!, [bx, y + h / 2, -13.6], [0, turn, 0]);
    pile.add(new BoxGeometry(4.0 - i * 0.3, h * 0.66, 2.62), '#fdf6e3', [bx + 0.16, y + h / 2, -13.58], [0, turn, 0]);
    y += h;
  }
  // Sticky notes and erasers.
  pile.add(new BoxGeometry(1.5, 0.05, 1.5), '#ffe66d', [x + side * 2.7, 0.03, -3.4], [0, 0.35, 0]);
  pile.add(new BoxGeometry(1.5, 0.05, 1.5), '#8fe3ff', [x - side * 2.9, 0.03, -8], [0, -0.5, 0]);
  pile.add(new BoxGeometry(0.9, 0.42, 0.5), '#ff8a9a', [x - side * 2.4, 0.22, -4.6], [0, 0.7, 0]);
  pile.add(new BoxGeometry(0.5, 0.44, 0.52), '#5a8dee', [x - side * 2.4 - 0.2, 0.22, -4.43], [0, 0.7, 0]);
}

/** Tip at the origin, flying along -z. */
function arrowGeometry(color: string): BufferGeometry {
  const pile = new Pile();
  pile.add(new CylinderGeometry(0.028, 0.028, ARROW_LENGTH - 0.14, 8), '#f3dfae', [0, 0, 0.14 + (ARROW_LENGTH - 0.14) / 2], [Math.PI / 2, 0, 0]);
  pile.add(new ConeGeometry(0.055, 0.16, 8), '#5b626e', [0, 0, 0.08], [-Math.PI / 2, 0, 0]);
  for (let i = 0; i < 3; i++) {
    const roll = (i * Math.PI * 2) / 3;
    const off = 0.085;
    pile.add(new BoxGeometry(0.014, 0.13, 0.3), i === 0 ? '#fff4dc' : color, [-Math.sin(roll) * off, Math.cos(roll) * off, ARROW_LENGTH - 0.2], [0, 0, roll]);
  }
  pile.add(new SphereGeometry(0.045, 8, 6), color, [0, 0, ARROW_LENGTH]);
  return pile.build();
}

/** One limb from the grip upwards, bellied towards the archer, recurved at the tip. */
function limbGeometry(up: 1 | -1): TubeGeometry {
  const curve = new CatmullRomCurve3(
    [new Vector3(0, 0, 0), new Vector3(0, 0.3 * up, 0.015), new Vector3(0, 0.62 * up, 0.13), new Vector3(0, 0.82 * up, 0.08)],
  );
  return new TubeGeometry(curve, 14, 0.042, 8);
}

const TIP: readonly [number, number] = [0.82, 0.08];
const UNIT = new Vector3(0, 1, 0);
const FORWARD = new Vector3(0, 0, -1);
const a = new Vector3();
const b = new Vector3();
const c = new Vector3();

/** Stretch a unit cylinder from one point to another. */
function span(mesh: Mesh, from: Vector3, to: Vector3): void {
  mesh.position.addVectors(from, to).multiplyScalar(0.5);
  c.subVectors(to, from);
  const length = c.length();
  mesh.scale.set(1, length, 1);
  if (length > 1e-6) mesh.quaternion.setFromUnitVectors(UNIT, c.divideScalar(length));
}

export class ArcheryView {
  private readonly world: ToyWorld;
  private lanes: Lane[] = [];
  private scenery: Object3D[] = [];
  /** Called when a replayed arrow reaches the face. */
  onImpact: (id: number, shot: ArcheryShot) => void = () => {};

  constructor(host: HTMLElement) {
    this.world = new ToyWorld(host, LOOKS.day);
  }

  async load(keys: readonly FighterKey[], onProgress: (done: number) => void): Promise<void> {
    await this.world.load(keys, onProgress);
  }

  get portraits(): ToyWorld['portraits'] {
    return this.world.portraits;
  }

  /** Lay out one lane per archer, again whenever who is playing changes. */
  build(seats: readonly ArcherSeat[]): void {
    this.clear();
    const { world } = this;
    const desk = world.desk(0, 320);
    desk.position.x = (LANE * (seats.length - 1)) / 2;
    const faceMaterial = new MeshStandardMaterial({ map: faceTexture(), roughness: 0.8 });
    const faceGeometry = new CircleGeometry(FACE_R, 72);

    this.scenery = [desk];
    if (seats.length > 0) this.scenery.push(world.pile((pile) => seats.forEach((_, i) => scenery(pile, i * LANE, i))));

    this.lanes = seats.map((seat, i) => {
      const x = i * LANE;
      const group = new Group();
      world.scene.add(group);

      const face = world.add(new Mesh(faceGeometry.clone(), faceMaterial));
      face.position.set(x, FACE_Y, FACE_Z);
      face.castShadow = false;
      this.scenery.push(face);

      const actor = world.cast(seat.key, { color: seat.color });
      // The block the archer stands on; it goes where the archer goes.
      const block = new Group();
      const blue = new Mesh(new BoxGeometry(0.85, PERCH, 1.2), new MeshStandardMaterial({ color: '#5a8dee', roughness: 0.6 }));
      const pink = new Mesh(new BoxGeometry(0.45, PERCH + 0.01, 1.21), new MeshStandardMaterial({ color: '#ff8a9a', roughness: 0.6 }));
      blue.position.x = -0.2;
      pink.position.x = 0.45;
      for (const mesh of [blue, pink]) mesh.castShadow = mesh.receiveShadow = true;
      block.add(blue, pink);
      block.rotation.y = 0.2;
      group.add(block);
      actor.yaw = 48;
      actor.snap();
      actor.rate = 18;
      const anchorL = new Object3D();
      const anchorR = new Object3D();
      actor.hold(anchorL, 'L');
      actor.hold(anchorR, 'R');

      // The bow: two limbs that bend about the grip, and a string in two halves.
      const bow = new Group();
      const wood = new MeshStandardMaterial({ color: '#9c5a2c', roughness: 0.35 });
      const upper = new Mesh(limbGeometry(1), wood);
      const lower = new Mesh(limbGeometry(-1), wood);
      const grip = new Mesh(new CylinderGeometry(0.062, 0.062, 0.26, 10), new MeshStandardMaterial({ color: seat.color, roughness: 0.5 }));
      bow.add(upper, lower, grip);
      for (const mesh of [upper, lower, grip]) mesh.castShadow = true;
      const cord = new MeshBasicMaterial({ color: '#fdf8ec', toneMapped: false });
      const strings = [new Mesh(new CylinderGeometry(0.008, 0.008, 1, 5), cord), new Mesh(new CylinderGeometry(0.008, 0.008, 1, 5), cord)] as const;
      bow.scale.setScalar(BOW);
      group.add(bow, ...strings);

      const arrow = arrowGeometry(seat.color);
      const arrowMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.45 });
      const nocked = new Mesh(arrow, arrowMaterial);
      nocked.castShadow = true;
      nocked.frustumCulled = false;
      group.add(nocked);
      const stuck = [0, 1, 2].map(() => {
        const mesh = new Mesh(arrow, arrowMaterial);
        mesh.castShadow = true;
        mesh.visible = false;
        group.add(mesh);
        return mesh;
      });

      // The sight: a ring exactly the rules' aim circle, and a dot at its centre.
      const reticle = new Group();
      const mark = (color: string): MeshBasicMaterial =>
        new MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, side: DoubleSide });
      const ink = mark('#24140f');
      const tone = mark(seat.color);
      const circle = new Mesh(new RingGeometry(0.86, 1, 48), tone);
      const halo = new Mesh(new RingGeometry(1, 1.12, 48), ink);
      circle.add(halo);
      reticle.add(circle);
      for (let k = 0; k < 4; k++) {
        const arm = new Group();
        const under = new Mesh(new BoxGeometry(0.075, 0.26, 0.001), ink);
        const over = new Mesh(new BoxGeometry(0.036, 0.22, 0.001), tone);
        under.position.y = over.position.y = 0.25;
        under.renderOrder = 20;
        over.renderOrder = 21;
        arm.add(under, over);
        arm.rotation.z = (k * Math.PI) / 2;
        reticle.add(arm);
      }
      const dot = new Mesh(new CircleGeometry(0.052, 16), ink);
      const core = new Mesh(new CircleGeometry(0.032, 16), tone);
      dot.renderOrder = 22;
      core.renderOrder = 23;
      reticle.add(dot, core);
      circle.renderOrder = 21;
      halo.renderOrder = 20;
      reticle.visible = false;
      group.add(reticle);

      const traceGeometry = new BufferGeometry();
      traceGeometry.setAttribute('position', new BufferAttribute(new Float32Array(480 * 3), 3));
      const trace = new Line(traceGeometry, new LineBasicMaterial({ color: seat.color, depthTest: false, transparent: true, toneMapped: false }));
      trace.renderOrder = 18;
      trace.frustumCulled = false;
      trace.visible = false;
      const replay = new Mesh(new CircleGeometry(0.085, 20), mark(seat.color));
      replay.renderOrder = 19;
      replay.visible = false;
      group.add(trace, replay);

      // A pennant on a toothpick in the archer's colour: whose target this is.
      const flag = new BufferGeometry();
      flag.setAttribute('position', new BufferAttribute(new Float32Array([0, 0.3, 0, 0, -0.3, 0, 1, 0, 0]), 3));
      flag.computeVertexNormals();
      const pennant = new Mesh(flag, new MeshStandardMaterial({ color: seat.color, side: DoubleSide, roughness: 0.6 }));
      pennant.position.set(x + 1.6, FACE_Y + 1.9, FACE_Z);
      const pole = new Mesh(new CylinderGeometry(0.035, 0.035, 2.1, 6), new MeshStandardMaterial({ color: '#f2d9a6' }));
      pole.position.set(x + 1.6, FACE_Y + 1.15, FACE_Z - 0.02);
      group.add(pennant, pole);

      return {
        seat, x, group, actor, cam: new PaneCamera(), anchorL, anchorR, bow, limbs: [upper, lower], strings, nocked, stuck,
        reticle, circle, trace, replay, block, pose: makePose(), pennant, draw: 0, flight: null, since: 99, replayS: 0, narrow: false,
      } satisfies Lane;
    });
    faceGeometry.dispose();
  }

  /** Columns, one per archer. */
  rects(): Rect[] {
    const n = Math.max(1, this.lanes.length);
    return this.lanes.map((_, i) => ({ x: i / n, y: 0, w: 1 / n, h: 1 }));
  }

  loose(id: number, shot: ArcheryShot): void {
    const lane = this.lanes.find((l) => l.seat.id === id);
    if (!lane) return;
    const from = lane.nocked.position.clone();
    // A miss goes where it went: past the butt and into the desk behind.
    const missed = shot.radius > FACE_R * 1.3 / SCALE;
    const to = facePoint(lane.x, shot.x, shot.y, 1.9);
    if (missed) {
      to.sub(from).multiplyScalar(1.45).add(from);
      to.y = Math.max(0.05, to.y);
    }
    lane.flight = { shot, t: 0, from, to, landed: false };
    lane.since = 0;
    lane.replayS = 0;
    lane.actor.kick(1.5);
    lane.cam.shake.add(0.12);
  }

  beginDraw(id: number): void {
    const lane = this.lanes.find((l) => l.seat.id === id);
    if (!lane) return;
    lane.flight = null;
    lane.since = 99;
    lane.replayS = 0;
  }

  /** The shot still in the air, which nothing on screen may give away yet. */
  inFlight(id: number): ArcheryShot | null {
    const flight = this.lanes.find((l) => l.seat.id === id)?.flight;
    return flight && !flight.landed ? flight.shot : null;
  }

  celebrate(id: number): void {
    const lane = this.lanes.find((l) => l.seat.id === id);
    if (lane) this.world.confetti(lane.x, 4, FACE_Z + 0.6, 70);
  }

  private fly(lane: Lane, dt: number): void {
    const { flight } = lane;
    if (!flight || flight.landed) {
      lane.since += dt;
      return;
    }
    flight.t += dt / FLY_S;
    if (flight.t < 1) return;
    flight.t = 1;
    flight.landed = true;
    lane.since = 0;
    const { shot, to } = flight;
    lane.cam.shake.add(shot.ring >= 9 ? 0.4 : 0.22);
    this.world.effects.add({ shape: 'burst', x: to.x, y: to.y, z: to.z + 0.1, size: 0.3, grow: 1.6, color: shot.ring >= 9 ? '#ffc61a' : '#ffffff', life: 0.28 });
    for (let i = 0; i < (this.world.low ? 4 : 12); i++) {
      const angle = i * 2.399;
      this.world.effects.add({
        shape: 'chip', x: to.x, y: to.y, z: to.z + 0.1, vx: Math.cos(angle) * 2, vy: Math.sin(angle) * 2 + 1, vz: 1 + (i % 3),
        size: 0.07, stretch: 2.4, angle, spin: 9, color: shot.ring > 0 ? '#e8bf66' : '#c98a55', life: 0.5, gravity: 9,
      });
    }
    // A wide miss lands outside the picture; the word for it stays inside.
    const wordX = Math.max(lane.x - FACE_R, Math.min(lane.x + FACE_R, to.x));
    this.world.pop(shot.ring > 0 ? (shot.ring === 10 ? '한가운데 10점!' : `${shot.ring}점`) : '빗나감', [wordX, to.y - 0.75, to.z + 0.5], shot.ring >= 9 ? '#ffc61a' : shot.ring > 0 ? '#ffffff' : '#ff8a7a', 0.5);
    this.onImpact(lane.seat.id, shot);
  }

  private place(lane: Lane, archer: Archer, state: ArcheryState, dt: number): void {
    const { actor, pose } = lane;
    const time = this.world.time;
    const flying = lane.flight !== null && !lane.flight.landed;
    const gripped = archer.present && archer.grip !== null && (archer.phase === 'nock' || archer.phase === 'draw');
    lane.draw += ((archer.phase === 'draw' ? archer.draw : 0) - lane.draw) * (1 - Math.exp(-30 * dt));

    // Pose.
    const shot = lane.flight?.shot;
    if (state.phase === 'over' && archer.present && this.winner(state) === archer.id) {
      pose.set(CHEER);
      actor.air = false;
    } else if (flying) pose.set(LOOSED);
    else if (archer.phase === 'score' && shot) {
      if (lane.since < 0.3) pose.set(LOOSED);
      else pose.set(shot.ring >= 8 ? CHEER : shot.ring <= 4 ? SLUMP : LOOSED);
    } else if (archer.phase === 'draw') mix(NOCKED, DRAWN, Math.min(1, lane.draw * 1.25), pose);
    else if (gripped) pose.set(NOCKED);
    else pose.set(REST);
    // The hand that is shaking shows in the arms.
    if (archer.phase === 'draw') {
      const tremble = Math.min(5, archer.wobble * 0.22 + (archer.announcedOverhold ? 2.5 : 0));
      // Degrees on the bow arm and the body.
      pose[3 * 3]! += Math.sin(time * 47) * tremble;
      pose[1 * 3]! += Math.sin(time * 39) * tremble * 0.3;
    } else pose[1 * 3]! += Math.sin(time * 2.4 + archer.id) * 1.2;
    actor.pose = pose;

    // Bow in the left fist, pointed where the sight is.
    const aimY = archer.aim.y + (archer.phase === 'draw' ? (1 - archer.draw) * UNDERDRAW_DROP : 0);
    const target = facePoint(lane.x, archer.aim.x, aimY);
    const gripAt = a.copy(lane.anchorL.position).add(actor.group.position);
    const holding = gripped || flying;
    if (!holding) target.set(gripAt.x, gripAt.y - 1.4, gripAt.z - 3);
    const dir = b.subVectors(target, gripAt).normalize();
    lane.bow.position.copy(gripAt);
    lane.bow.quaternion.setFromUnitVectors(FORWARD, dir);
    const bend = lane.draw * 0.3;
    lane.limbs[0].rotation.x = bend;
    lane.limbs[1].rotation.x = -bend;
    lane.bow.updateMatrixWorld(true);
    const tip = (up: 1 | -1, out: Vector3): Vector3 => {
      const [ty, tz] = TIP;
      const cos = Math.cos(up * bend);
      const sin = Math.sin(up * bend);
      return out.set(0, ty * up * cos - tz * sin, ty * up * sin + tz * cos).applyMatrix4(lane.bow.matrixWorld);
    };
    const onString = gripped;
    const nock = onString
      ? new Vector3().copy(gripAt).addScaledVector(dir, -(0.2 + lane.draw * 0.62))
      : new Vector3(0, 0, 0.14).applyMatrix4(lane.bow.matrixWorld);
    // Twang: the string rings for a moment after the loose.
    if (!onString && lane.flight && lane.flight.t < 0.7) nock.x += Math.sin(time * 90) * 0.06 * (1 - lane.flight.t);
    const top = tip(1, new Vector3());
    const bottom = tip(-1, new Vector3());
    span(lane.strings[0], top, nock);
    span(lane.strings[1], nock, bottom);

    // The arrow: on the string, or in the air.
    if (flying && lane.flight) {
      const { from, to, t } = lane.flight;
      const ahead = Math.min(1, t + 0.05);
      const at = (k: number, out: Vector3): Vector3 => out.lerpVectors(from, to, k).setY(from.y + (to.y - from.y) * k + Math.sin(k * Math.PI) * 0.35);
      at(t, lane.nocked.position);
      at(ahead, c);
      const heading = c.sub(lane.nocked.position);
      if (heading.lengthSq() > 1e-6) lane.nocked.quaternion.setFromUnitVectors(FORWARD, heading.normalize());
      lane.nocked.visible = true;
      this.world.effects.add({ shape: 'streak', x: lane.nocked.position.x, y: lane.nocked.position.y, z: lane.nocked.position.z + 0.5, size: 0.05, stretch: 8, angle: 1.57, color: '#ffffff', alpha: 0.45, life: 0.16 });
    } else {
      lane.nocked.visible = onString;
      lane.nocked.position.copy(nock).addScaledVector(dir, ARROW_LENGTH);
      lane.nocked.quaternion.setFromUnitVectors(FORWARD, dir);
    }

    // The arrows of this end, where the rules put them.
    const shots = shotsThisEnd(archer, state.end);
    lane.stuck.forEach((mesh, i) => {
      const s = shots[i];
      const hidden = !s || s.timedOut || s.radius > (FACE_R * 1.3) / SCALE || (flying && s === lane.flight?.shot);
      mesh.visible = !hidden;
      if (!s || hidden) return;
      mesh.position.copy(facePoint(lane.x, s.x, s.y));
      mesh.position.z -= 0.06;
      // Each leans its own way, the way arrows do, so three in one hole read as three.
      mesh.rotation.set(0.1 + i * 0.05, (i - 1) * 0.16, 0);
      const quiver = lane.flight?.shot === s && lane.since < 0.6 ? Math.sin(lane.since * 60) * 0.09 * (1 - lane.since / 0.6) : 0;
      mesh.rotation.x += quiver;
    });

    // The sight.
    lane.reticle.visible = gripped && state.phase === 'shooting';
    if (lane.reticle.visible) {
      lane.reticle.position.copy(target);
      lane.reticle.position.z += 0.12;
      const radius = Math.max(0.09, aimRadius(archer, state.config) * SCALE);
      lane.circle.scale.setScalar(radius);
      (lane.circle.material as MeshBasicMaterial).color.set(archer.announcedOverhold ? '#ff7a1a' : lane.seat.color);
    }
    this.replayTrace(lane, archer, state, dt);
    lane.pennant.rotation.y = Math.sin(time * 3 + lane.x) * 0.25;
  }

  /** Practice: the path of the aim through the last hold, played again slowly. */
  private replayTrace(lane: Lane, archer: Archer, state: ArcheryState, dt: number): void {
    const samples = archer.phase === 'draw' ? archer.trace : (archer.lastShot?.trace ?? []);
    const shown = state.config.trace && samples.length > 1 && !(lane.flight && !lane.flight.landed);
    lane.trace.visible = shown;
    lane.replay.visible = shown && archer.phase !== 'draw';
    if (!shown) return;
    const position = lane.trace.geometry.getAttribute('position') as BufferAttribute;
    const count = Math.min(samples.length, 480);
    for (let i = 0; i < count; i++) {
      const p = facePoint(lane.x, samples[i]!.x, samples[i]!.y);
      position.setXYZ(i, p.x, p.y, FACE_Z + 0.1);
    }
    position.needsUpdate = true;
    lane.trace.geometry.setDrawRange(0, count);
    lane.replayS += dt;
    const last = samples[count - 1]!.atMs;
    const at = last > 0 ? (lane.replayS * 1000 * 0.35) % last : 0;
    let head = samples[0]!;
    for (const sample of samples) {
      if (sample.atMs > at) break;
      head = sample;
    }
    lane.replay.position.copy(facePoint(lane.x, head.x, head.y));
    lane.replay.position.z += 0.11;
  }

  private winner(state: ArcheryState): number | null {
    let best: Archer | null = null;
    let score = -1;
    for (const archer of state.archers) {
      const total = archer.shots.reduce((sum, s) => sum + s.ring, 0);
      if (total > score) {
        score = total;
        best = archer;
      }
    }
    return best?.id ?? null;
  }

  private shoot(lane: Lane, archer: Archer, state: ArcheryState, dt: number): void {
    const { cam, x } = lane;
    const aspect = (lane.cam.rect.w * 16) / (lane.cam.rect.h * 9);
    const narrow = aspect < 1.2;
    const fov = narrow ? 44 : 34;
    cam.lit = [x, -5, 9];
    // A thin pane has no room to the side, so the archer steps in under the target.
    const stand = x - (narrow ? (aspect < 0.55 ? 0.45 : 0.7) : 0.95);
    lane.actor.group.position.set(stand, PERCH, 0.2);
    lane.block.position.set(stand - 0.05, PERCH / 2, 0.2);
    // Far enough back that the whole butt fits the pane, however thin it is.
    const fit = Math.max(4.6, 2.1 / (Math.tan((34 * Math.PI) / 360) * Math.min(aspect, 1.6)));
    const flight = lane.flight;
    const flying = flight !== null && !flight.landed;
    const close = state.phase !== 'shooting' || archer.phase === 'done' || (archer.phase === 'score' && !flying && lane.since > LAND_S);

    if (flying && flight) {
      const p = lane.nocked.position;
      const k = Math.min(1, flight.t * 1.3);
      cam.aim([p.x + 0.9 - k * 0.5, p.y + 0.55, p.z + 2.6], [flight.to.x, flight.to.y, FACE_Z], 14, dt, fov);
    } else if (close) {
      cam.aim([x + 0.5, FACE_Y + 0.35, FACE_Z + fit], [x, FACE_Y - (narrow ? 0.05 : 0.12), FACE_Z], 5, dt, 34);
    } else if (archer.phase === 'score' && flight) {
      const back = narrow ? fit * 0.62 : 3.9;
      cam.aim([x + 0.5, flight.to.y + 0.3, FACE_Z + back], [flight.to.x * 0.6 + x * 0.4, flight.to.y - 0.25, FACE_Z], 6, dt, 34);
    } else {
      // Over the shoulder; the draw leans in a little.
      const lean = lane.draw;
      if (narrow) {
        cam.aim([x + 0.15, 3.6 - lean * 0.1, 6.8 - lean * 0.4], [x - 0.05, state.config.trace && this.lanes.length > 1 ? 0.15 : 0.55, -6], 4, dt, 44);
      } else {
        cam.aim([x + 0.7 - lean * 0.2, 3.25 - lean * 0.1, 6.4 - lean * 0.5], [x - 0.12, 0.98, -6], 4, dt, 32);
      }
    }
  }

  render(state: ArcheryState, dt: number): void {
    if (!this.world.ready) return;
    const rects = this.rects();
    this.lanes.forEach((lane, i) => {
      lane.cam.rect = rects[i]!;
      const archer = state.archers.find((other) => other.id === lane.seat.id);
      if (!archer) return;
      lane.group.visible = true;
      this.fly(lane, dt);
      this.place(lane, archer, state, dt);
      this.shoot(lane, archer, state, dt);
    });
    this.world.renderPanes(dt, this.lanes.map((lane) => lane.cam));
  }

  stats(): ReturnType<ToyWorld['stats']> {
    return this.world.stats();
  }

  private clear(): void {
    for (const lane of this.lanes) {
      const shared = new Set<{ dispose(): void }>();
      lane.group.traverse((node) => {
        if (!(node instanceof Mesh) && !(node instanceof Line)) return;
        shared.add(node.geometry);
        shared.add(node.material as { dispose(): void });
      });
      for (const thing of shared) thing.dispose();
      lane.group.removeFromParent();
      this.world.dismiss(lane.actor);
    }
    for (const object of this.scenery) this.world.remove(object);
    this.scenery = [];
    this.lanes = [];
  }

  dispose(): void {
    this.clear();
    this.world.dispose();
  }
}
