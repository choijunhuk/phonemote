import {
  Group,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  RingGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Object3D,
} from 'three';
import type { Fighter, FighterKey } from '../brawl/types.js';
import { Spring } from '../brawl/view/camera.js';
import { tagTexture } from '../brawl/view/parts.js';
import { POSE_SIZE, cheerPose, clapPose, poseFor, type Pose } from '../brawl/view/poses.js';
import { Toy, type ToyModels } from '../brawl/view/toy.js';

/** What a toy can be told to do without anybody writing a pose for it. */
export type Act =
  | 'idle'
  | 'run'
  | 'jump'
  | 'fall'
  | 'land'
  | 'shield'
  | 'hurt'
  | 'tumble'
  | 'dizzy'
  | 'cheer'
  | 'clap';

export interface ActorOptions {
  readonly color: string;
  /** Metres; the toys stand 1.7 high next to everything else here. */
  readonly height?: number;
  /** Over its head: P1, CPU, a name of four letters at most. */
  readonly label?: string;
  /** A ring on the floor in its colour. */
  readonly ring?: boolean;
}

const MOVE = { startup: 1, active: 1, recovery: 1 };
const UP = new Vector3(0, 1, 0);
const along = new Vector3();
const turn = new Quaternion();

/**
 * One toy on the stage. A scene moves `group`, says what it is doing with `act`
 * (or hands it a `pose`), and the world does the rest every frame.
 */
export class Actor {
  readonly group = new Group();
  readonly toy: Toy;
  readonly color: string;
  readonly height: number;
  readonly tag: Sprite | null = null;
  readonly ring: Mesh | null = null;
  /** Degrees it faces: 0 along +x, 90 along -z (away from a camera at +z), -90 towards one. */
  yaw = -90;
  /** Overrides the act. Made with `makePose` and `mix` from brawl/view/poses.ts. */
  pose: Pose | null = null;
  /** Metres a second, for how fast the legs go while it runs. */
  speed = 5;
  /** Off the floor: its feet hang where the pose puts them. */
  air = false;
  /** How quickly it takes a new pose, per second. 20 is easy, 48 a strike. */
  rate = 20;
  /** How quickly it turns round, per second. */
  turnRate = 12;
  /** Light along its outline; 0.55 is everyday, 1.6 a halo. */
  rim = 0.55;

  private doing: Act = 'idle';
  private since = 0;
  private shownYaw: number | null = null;
  private stride = 0;
  private flashing = 0;
  private flashColor = '#ffffff';
  private readonly squash = new Spring(420, 20);
  private readonly out = new Float32Array(POSE_SIZE);
  private readonly held: Array<{ object: Object3D; side: 'L' | 'R' }> = [];

  constructor(
    models: ToyModels,
    readonly key: FighterKey,
    private readonly seat: number,
    options: ActorOptions,
  ) {
    this.color = options.color;
    this.height = options.height ?? 1.7;
    this.toy = new Toy(models, key, this.height, options.color);
    this.group.add(this.toy.root);
    if (options.ring) {
      this.ring = new Mesh(
        new RingGeometry(0.36 * this.height, 0.47 * this.height, 32),
        new MeshBasicMaterial({ color: options.color, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }),
      );
      this.ring.rotation.x = -Math.PI / 2;
      this.ring.position.y = 0.02;
      this.group.add(this.ring);
    }
    if (options.label !== undefined) {
      this.tag = new Sprite(
        new SpriteMaterial({ map: tagTexture(options.label, options.color), depthTest: false, transparent: true, toneMapped: false }),
      );
      this.tag.scale.set(this.height * 0.62, this.height * 0.39, 1);
      this.tag.renderOrder = 30;
      this.tag.position.y = this.height * 1.36;
      this.group.add(this.tag);
    }
  }

  get act(): Act {
    return this.doing;
  }

  /** Saying the same thing again does not start it over; `again` does. */
  set act(act: Act) {
    if (act !== this.doing) this.again(act);
  }

  again(act: Act): void {
    this.doing = act;
    this.since = 0;
  }

  /** Squash and stretch: a landing is about 3, a knock 6. */
  kick(amount: number): void {
    this.squash.kick(amount);
  }

  /** Light up for a moment: 0.4 is noticed, 0.8 is a hit. */
  flash(strength: number, color = '#fff3d6'): void {
    this.flashing = strength;
    this.flashColor = color;
  }

  /** Face where it is going. */
  face(dx: number, dz: number): void {
    if (dx !== 0 || dz !== 0) this.yaw = (Math.atan2(-dz, dx) * 180) / Math.PI;
  }

  /** Turn at once, for a cut or a new round. */
  snap(): void {
    this.shownYaw = this.yaw;
  }

  /** Put something in a fist. Its +y points on from the forearm. */
  hold(object: Object3D, side: 'L' | 'R' = 'R'): void {
    this.held.push({ object, side });
    this.group.add(object);
  }

  update(time: number, dt: number): void {
    const { toy, out, doing } = this;
    this.since += dt;
    this.stride += (this.speed * dt) / (0.25 * this.height);

    if (this.shownYaw === null) this.shownYaw = this.yaw;
    const gap = ((((this.yaw - this.shownYaw) % 360) + 540) % 360) - 180;
    this.shownYaw += gap * (1 - Math.exp(-this.turnRate * dt));

    if (this.pose) out.set(this.pose);
    else if (doing === 'cheer') cheerPose(this.key, time + this.seat * 0.13, out);
    else if (doing === 'clap') clapPose(this.key, time + this.seat * 0.13, out);
    else poseFor(this.standIn(doing), () => MOVE, time, this.stride, out);

    this.squash.at = Math.min(0.45, Math.max(-0.4, this.squash.update(dt)));
    toy.pose(out, {
      rate: doing === 'tumble' ? 60 : this.rate,
      dt,
      yaw: this.shownYaw,
      stand: !this.air && doing !== 'tumble',
      squash: 1 + this.squash.at,
    });
    this.flashing = Math.max(0, this.flashing - dt * 2.5);
    toy.setFlash(this.flashColor, this.flashing);
    toy.setRim(this.rim);

    for (const { object, side } of this.held) {
      toy.hand(side, object.position, along);
      object.quaternion.copy(turn.setFromUnitVectors(UP, along));
    }
  }

  /** The brawl's poses read a fighter; this is one with nothing else going on. */
  private standIn(action: Exclude<Act, 'cheer' | 'clap'>): Fighter {
    return {
      key: this.key,
      seat: this.seat,
      action,
      actionTick: this.since * 60,
      vx: this.speed,
      vy: action === 'jump' ? 9 - this.since * 30 : -8,
      grounded: !this.air,
      jumpsLeft: 1,
      move: null,
      movePhase: null,
      moveProgress: 0,
      charge: 0,
    } as unknown as Fighter;
  }

  dispose(): void {
    this.toy.dispose();
    if (this.ring) {
      this.ring.geometry.dispose();
      (this.ring.material as MeshBasicMaterial).dispose();
    }
    this.tag?.material.map?.dispose();
    this.tag?.material.dispose();
    this.group.removeFromParent();
  }
}
