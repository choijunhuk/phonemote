import { Matrix4, Quaternion, Vector3, type Bone, type Object3D } from 'three';
import { AT, JOINTS, POSE_SIZE, nearestTurn, type Joint, type Pose } from './poses.js';

/**
 * Puts a pose (poses.ts) onto one generated model's skeleton.
 *
 * The skeletons share bone names and nothing else: a T-pose here, an A-pose
 * there, bones rolled every which way. So nothing is read from a bone's own
 * axes. At rest, each limb's direction in the model is measured, and the turn
 * that would hang it straight down is kept; a pose is then applied on top, in
 * the model's axes, and only at the end converted back to what the bone wants.
 */

const BONE: Readonly<Record<Joint, string>> = {
  hips: 'Hip',
  spine: 'Spine01',
  head: 'Head',
  armL: 'L_Upperarm',
  armR: 'R_Upperarm',
  foreL: 'L_Forearm',
  foreR: 'R_Forearm',
  legL: 'L_Thigh',
  legR: 'R_Thigh',
  shinL: 'L_Calf',
  shinR: 'R_Calf',
};
/** The bone each limb points at; the body and head already stand upright. */
const TIP: Partial<Record<Joint, string>> = {
  armL: 'L_Forearm',
  armR: 'R_Forearm',
  foreL: 'L_Hand',
  foreR: 'R_Hand',
  legL: 'L_Calf',
  legR: 'R_Calf',
  shinL: 'L_Foot',
  shinR: 'R_Foot',
};
const PARENT: Partial<Record<Joint, Joint>> = {
  spine: 'hips',
  head: 'spine',
  armL: 'spine',
  armR: 'spine',
  foreL: 'armL',
  foreR: 'armR',
  legL: 'hips',
  legR: 'hips',
  shinL: 'legL',
  shinR: 'legR',
};
/** Limbs on the left spread the other way about the same axis. */
const SIDE: Partial<Record<Joint, 1 | -1>> = { armL: 1, foreL: 1, legL: 1, shinL: 1 };
const BODY: ReadonlySet<Joint> = new Set(['hips', 'spine', 'head']);

const FEET = [
  { bone: 'L_Foot', toe: 'L_ToeBase', shin: 'shinL', swell: AT.footL },
  { bone: 'R_Foot', toe: 'R_ToeBase', shin: 'shinR', swell: AT.footR },
] as const;

const DOWN = new Vector3(0, -1, 0);
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const RAD = Math.PI / 180;

interface Driven {
  readonly bone: Bone;
  readonly joint: Joint;
  readonly at: number;
  readonly parent: Driven | null;
  /** World rotation at rest, of the bone and of the bone above it. */
  readonly rest: Quaternion;
  readonly restAbove: Quaternion;
  /** What hangs this limb straight down. */
  readonly neutral: Quaternion;
  /** This frame: the pose alone, down the chain, then with the neutral. */
  readonly posed: Quaternion;
  readonly delta: Quaternion;
}

interface Foot {
  readonly bone: Bone;
  readonly toe: Bone;
  readonly shin: Driven;
  readonly rest: Quaternion;
  readonly restAbove: Quaternion;
  /** Heights at rest, when the model stands on its floor. */
  readonly heel: number;
  readonly tip: number;
  readonly swell: number;
}

const q = new Quaternion();
const step = new Quaternion();
const point = new Vector3();
const LEVEL = new Quaternion();

export class Rig {
  /** What is on screen now: eased towards the pose asked for. */
  readonly current: Pose = new Float32Array(POSE_SIZE);
  private readonly driven: Driven[] = [];
  private readonly feet: Foot[] = [];
  private readonly fists: Readonly<Record<'L' | 'R', Bone>>;
  private started = false;

  constructor(private readonly model: Object3D) {
    model.updateMatrixWorld(true);
    const bones = new Map<string, Bone>();
    model.traverse((node) => {
      if ((node as Bone).isBone) bones.set(node.name, node as Bone);
    });
    // Turns measured inside the model, whatever it is standing in.
    const inverse = new Matrix4().copy(model.matrixWorld).invert();
    const place = (name: string): Vector3 => {
      const bone = bones.get(name);
      if (!bone) throw new Error(`the model has no bone called ${name}`);
      return bone.getWorldPosition(new Vector3()).applyMatrix4(inverse);
    };
    const root = model.getWorldQuaternion(new Quaternion()).invert();
    const turn = (node: Object3D): Quaternion =>
      node.getWorldQuaternion(new Quaternion()).premultiply(root);

    JOINTS.forEach((joint, i) => {
      const bone = bones.get(BONE[joint]);
      if (!bone?.parent) throw new Error(`the model has no bone called ${BONE[joint]}`);
      const tip = TIP[joint];
      const neutral = new Quaternion();
      if (tip) {
        const direction = place(tip).sub(place(BONE[joint])).normalize();
        neutral.setFromUnitVectors(direction, DOWN);
      }
      const above = PARENT[joint];
      this.driven.push({
        bone,
        joint,
        at: i * 3,
        parent: this.driven.find((other) => other.joint === above) ?? null,
        rest: turn(bone),
        restAbove: turn(bone.parent),
        neutral,
        posed: new Quaternion(),
        delta: new Quaternion(),
      });
    });
    const [left, right] = [bones.get('L_Hand'), bones.get('R_Hand')];
    if (!left || !right) throw new Error('the model has no hands');
    this.fists = { L: left, R: right };
    for (const { bone: name, toe: toeName, shin, swell } of FEET) {
      const bone = bones.get(name);
      const toe = bones.get(toeName);
      const above = this.driven.find((other) => other.joint === shin);
      if (!bone?.parent || !toe || !above) throw new Error(`the model has no bone called ${name}`);
      this.feet.push({
        bone,
        toe,
        shin: above,
        rest: turn(bone),
        restAbove: turn(bone.parent),
        heel: place(name).y,
        tip: place(toeName).y,
        swell,
      });
    }
  }

  /**
   * Ease towards `target` and move the bones.
   *
   * `rate` is how much of the gap closes per second, as an exponent: a strike
   * wants to be there on the frame the rules say, breathing does not care.
   */
  apply(target: Pose, rate: number, dt: number): void {
    const { current } = this;
    if (!this.started) {
      current.set(target);
      this.started = true;
    }
    const k = 1 - Math.exp(-rate * dt);
    for (let i = 0; i < POSE_SIZE; i++) {
      const spins = i === AT.turn || i === AT.spin;
      // A turn that has wrapped comes the short way back.
      if (spins) current[i] = nearestTurn(current[i]!, target[i]!);
      current[i] = current[i]! + (target[i]! - current[i]!) * k;
    }

    for (const joint of this.driven) {
      const pitch = current[joint.at]! * RAD;
      const spread = current[joint.at + 1]! * RAD;
      const yaw = current[joint.at + 2]! * RAD;
      const body = BODY.has(joint.joint);
      const side = SIDE[joint.joint] ?? -1;
      // Leaning forwards takes the top of a body to +x, which is a negative
      // turn; swinging a hanging limb forwards takes its end there, a positive.
      step.setFromAxisAngle(Y, yaw);
      step.multiply(q.setFromAxisAngle(Z, body ? -pitch : pitch));
      step.multiply(q.setFromAxisAngle(X, body ? spread : spread * side));

      if (joint.parent) joint.posed.copy(joint.parent.posed).multiply(step);
      else joint.posed.copy(step);
      joint.delta.copy(joint.posed).multiply(joint.neutral);

      const above = joint.parent ? joint.parent.delta : null;
      const local = joint.bone.quaternion;
      local.copy(joint.restAbove);
      if (above) local.premultiply(above);
      local.invert().multiply(joint.delta).multiply(joint.rest);
      if (joint.joint === 'foreL') joint.bone.scale.setScalar(1 + current[AT.fistL]!);
      if (joint.joint === 'foreR') joint.bone.scale.setScalar(1 + current[AT.fistR]!);
    }

    for (const foot of this.feet) {
      step.copy(foot.shin.posed).slerp(LEVEL, Math.min(1, Math.max(0, current[AT.flat]!)));
      const local = foot.bone.quaternion;
      local.copy(foot.restAbove).premultiply(foot.shin.delta).invert().multiply(step).multiply(foot.rest);
      foot.bone.scale.setScalar(1 + current[foot.swell]!);
    }
  }

  /** A fist, and a point one forearm further on, in the world. */
  hand(side: 'L' | 'R', at: Vector3, beyond: Vector3): void {
    const fore = this.driven.find((other) => other.joint === (side === 'L' ? 'foreL' : 'foreR'))!;
    this.fists[side].getWorldPosition(at);
    fore.bone.getWorldPosition(beyond);
    beyond.subVectors(at, beyond).add(at);
  }

  /**
   * How far the lowest foot is from where it stands at rest, in model units.
   *
   * Taking this off the body's height puts that foot on the floor, whatever the
   * knees and hips are doing. The caller has to have placed the model first.
   */
  footDrop(): number {
    this.model.updateWorldMatrix(false, true);
    const scale = this.model.matrixWorld.getMaxScaleOnAxis();
    const floor = this.model.matrixWorld.elements[13]!;
    let lowest = Infinity;
    for (const foot of this.feet) {
      const heel = (point.setFromMatrixPosition(foot.bone.matrixWorld).y - floor) / scale - foot.heel;
      const tip = (point.setFromMatrixPosition(foot.toe.matrixWorld).y - floor) / scale - foot.tip;
      lowest = Math.min(lowest, heel, tip);
    }
    return lowest;
  }
}
