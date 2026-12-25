import type { Fighter, FighterKey, MoveKey } from '../types.js';

/**
 * How a toy stands, runs and hits, as numbers.
 *
 * The generated models came with retargeted motion capture, and on bodies this
 * short it looked wrong: gloves sank into legs and feet folded under. It also
 * could not be timed, and in this kind of game the frame an arm is straight has
 * to be the frame the hit lands. So the motion is posed by hand, the way toys
 * are photographed: a few strong key poses, snapped between.
 *
 * A pose is written against a neutral body that faces +x with arms and legs
 * hanging straight down. rig.ts works out how each model gets to that neutral,
 * so one set of poses fits them all.
 */

export const JOINTS = [
  'hips',
  'spine',
  'head',
  'armL',
  'armR',
  'foreL',
  'foreR',
  'legL',
  'legR',
  'shinL',
  'shinR',
] as const;
export type Joint = (typeof JOINTS)[number];

/**
 * Degrees: pitch, spread, yaw.
 *
 * Pitch swings a limb forwards (a knee bends with a negative one) and leans the
 * body forwards. Spread lifts a limb out to its own side and tilts the body
 * towards the camera. Yaw turns about the vertical, away from the camera.
 */
type Angles = readonly [pitch: number, spread?: number, yaw?: number];

interface PoseSpec extends Partial<Record<Joint, Angles>> {
  /**
   * Offset of the body, in body heights. On the ground the lowest foot is put on
   * the floor first (rig.ts), so bending the knees is what lowers a body and dy
   * is only ever for leaving the floor.
   */
  readonly dx?: number;
  readonly dy?: number;
  /** Whole-body turn about the vertical, degrees, away from the camera. */
  readonly turn?: number;
  /** Whole-body roll about the axis towards the camera, degrees, forwards. */
  readonly spin?: number;
  /** Height multiplier; width makes up for it. */
  readonly stretch?: number;
  /**
   * How much bigger a striking forearm or shin is drawn, 0 for as modelled.
   *
   * Toy arms are short. For the few frames a hit is out, the limb that carries
   * it swells, the way a cartoon draws it, or nobody sees what hit them.
   */
  readonly fistL?: number;
  readonly fistR?: number;
  readonly footL?: number;
  readonly footR?: number;
  /** 1 keeps the soles level with the floor, 0 lets the feet follow the shins. */
  readonly flat?: number;
}

const EXTRAS = [
  'dx',
  'dy',
  'turn',
  'spin',
  'stretch',
  'fistL',
  'fistR',
  'footL',
  'footR',
  'flat',
] as const;
/** Every pose is one flat array: eleven joints by three, then the extras in order. */
export const POSE_SIZE = JOINTS.length * 3 + EXTRAS.length;
export type Pose = Float32Array;
export const EXTRA_AT = JOINTS.length * 3;
/** Where each extra lives in a pose. */
export const AT = Object.fromEntries(
  EXTRAS.map((key, i) => [key, EXTRA_AT + i]),
) as Readonly<Record<(typeof EXTRAS)[number], number>>;

export function makePose(spec: PoseSpec = {}, base?: Pose): Pose {
  const pose = base ? Float32Array.from(base) : new Float32Array(POSE_SIZE);
  if (!base) {
    pose[AT.stretch] = 1;
    pose[AT.flat] = 1;
  }
  JOINTS.forEach((joint, i) => {
    const angles = spec[joint];
    if (!angles) return;
    pose[i * 3] = angles[0];
    pose[i * 3 + 1] = angles[1] ?? 0;
    pose[i * 3 + 2] = angles[2] ?? 0;
  });
  EXTRAS.forEach((key, i) => {
    const value = spec[key];
    if (value !== undefined) pose[EXTRA_AT + i] = value;
  });
  return pose;
}

/** out = a + (b - a) * t. `out` may be `a`. */
export function mix(a: Pose, b: Pose, t: number, out: Pose): Pose {
  for (let i = 0; i < POSE_SIZE; i++) out[i] = a[i]! + (b[i]! - a[i]!) * t;
  return out;
}

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
const easeOut = (t: number): number => 1 - (1 - t) ** 3;
const easeIn = (t: number): number => t * t * t;
const easeInOut = (t: number): number => t * t * (3 - 2 * t);

/** How each of them stands when nothing is happening. */
const STANCE: Readonly<Record<FighterKey, Pose>> = {
  // A boxer: side on, gloves up.
  bolt: makePose({
    turn: 18,
    hips: [4],
    spine: [8],
    head: [-6, 0, -14],
    armL: [48, 14],
    armR: [30, 20],
    foreL: [70],
    foreR: [84],
    legL: [24, 8],
    legR: [-20, 8],
    shinL: [-18],
    shinR: [-22],
  }),
  // A wrestler: wide, low, open hands.
  mochi: makePose({
    turn: 0,
    hips: [8],
    spine: [10],
    head: [-10],
    armL: [34, 34],
    armR: [34, 34],
    foreL: [44],
    foreR: [44],
    legL: [16, 16],
    legR: [-12, 16],
    shinL: [-20],
    shinR: [-20],
  }),
  // A ninja: crouched, one hand forward and one trailing.
  pepper: makePose({
    turn: 24,
    hips: [14],
    spine: [16],
    head: [-24, 0, -18],
    armL: [74, 10],
    armR: [-34, 22],
    foreL: [34],
    foreR: [30],
    legL: [46, 6],
    legR: [-34, 8],
    shinL: [-58],
    shinR: [-26],
  }),
  // A diver: upright, arms floating as if in water.
  anchor: makePose({
    turn: 6,
    hips: [0],
    spine: [2],
    head: [-2],
    armL: [26, 40],
    armR: [10, 40],
    foreL: [34],
    foreR: [30],
    legL: [10, 8],
    legR: [-8, 8],
    shinL: [-8],
    shinR: [-10],
  }),
  // A sheriff at noon: side on, legs apart, hands hanging by the hips, ready to draw.
  prickle: makePose({
    turn: 14, hips: [2], spine: [-4], head: [6, 0, -10],
    armL: [16, 46], armR: [-14, 46], foreL: [46], foreR: [50],
    legL: [14, 18], legR: [-14, 18], shinL: [-12], shinR: [-14],
  }),
  // A skater: one foot leading, arms out for balance.
  scoop: makePose({
    turn: 34, hips: [6], spine: [6], head: [-8, 0, -26],
    armL: [30, 62], armR: [-10, 68], foreL: [18], foreR: [18],
    legL: [34, 6], legR: [-26, 8], shinL: [-34], shinR: [-30],
  }),
  // A proud cook: belly out, flippers back, toes apart.
  waddle: makePose({
    turn: 4, hips: [-6], spine: [-8], head: [8],
    armL: [-22, 40], armR: [-22, 40], foreL: [12], foreR: [12],
    legL: [6, 14], legR: [-4, 14], shinL: [-6], shinR: [-6],
  }),
  // A rocker: leaning in, one fist up.
  rex: makePose({
    turn: 16, hips: [10], spine: [14], head: [-20, 0, -12],
    armL: [112, 18], armR: [20, 34], foreL: [52], foreR: [64],
    legL: [26, 14], legR: [-22, 14], shinL: [-28], shinR: [-24],
  }),
  // A cat about to pounce: low, paws up.
  ginger: makePose({
    turn: 20, hips: [12], spine: [12], head: [-20, 0, -14],
    armL: [66, 22], armR: [44, 26], foreL: [66], foreR: [82],
    legL: [36, 10], legR: [-28, 10], shinL: [-46], shinR: [-28],
  }),
  // A knight: straight-backed, forearm up as if behind a shield.
  carton: makePose({
    turn: 22, hips: [2], spine: [4], head: [-4, 0, -18],
    armL: [62, 8], armR: [-6, 24], foreL: [80], foreR: [40],
    legL: [20, 10], legR: [-18, 10], shinL: [-16], shinR: [-18],
  }),
};

/** A move: where it gathers, where it lands, and where it ends up. */
interface Swing {
  readonly wind: Pose;
  readonly hit: Pose;
  readonly follow: Pose;
}

const swing = (wind: PoseSpec, hit: PoseSpec, follow: PoseSpec = {}): Swing => {
  const landed = makePose(hit);
  return { wind: makePose(wind), hit: landed, follow: makePose(follow, landed) };
};

const MOVES: Readonly<Record<MoveKey, Swing>> = {
  jab: swing(
    { turn: 40, spine: [2], head: [-4, 0, -30], armL: [30, 24, -20], foreL: [120], armR: [40, 16], foreR: [90], legL: [22], legR: [-20], shinL: [-16], shinR: [-20], dx: -0.03 },
    { turn: -34, spine: [14], head: [-8, 0, 26], armL: [92, 0, 34], foreL: [0], armR: [20, 24], foreR: [110], legL: [38], legR: [-36], shinL: [-30], shinR: [-10], dx: 0.12, fistL: 0.45 },
    { dx: 0.08, fistL: 0.2 },
  ),
  side: swing(
    { turn: -40, spine: [-8], head: [0, 0, 30], armR: [-70, 24], foreR: [70], armL: [60, 14, 20], foreL: [70], legL: [18], legR: [-26], shinL: [-14], shinR: [-34], dx: -0.08 },
    { turn: 56, spine: [18], head: [-12, 0, -40], armR: [94, 0, -56], foreR: [0], armL: [-30, 34], foreL: [80], legL: [46], legR: [-46], shinL: [-42], shinR: [-6], dx: 0.2, fistR: 0.6 },
    { dx: 0.16, turn: 70, armR: [90, 0, -58], fistR: 0.3 },
  ),
  up: swing(
    { spine: [22], head: [-6], armR: [-30, 14], foreR: [60], armL: [20, 20], foreL: [60], legL: [40], legR: [-14], shinL: [-80], shinR: [-60], stretch: 0.9 },
    { turn: 24, spine: [-12], head: [-26, 0, -20], armR: [160, 0, -10], foreR: [0], armL: [-30, 30], foreL: [40], legL: [14], legR: [-22], shinL: [-4], shinR: [-6], stretch: 1.1, fistR: 0.6, flat: 0.3 },
    { spine: [-20], armR: [204, 0, -10], fistR: 0.3 },
  ),
  down: swing(
    { spine: [10], armL: [20, 36], armR: [-10, 36], foreL: [40], foreR: [40], legL: [60], legR: [10], shinL: [-116], shinR: [-96] },
    { turn: 26, hips: [-28], spine: [-6], head: [20, 0, -20], armL: [-50, 30], armR: [-66, 30], foreL: [10], foreR: [10], legL: [112, 0, -20], legR: [58, 6], shinL: [0], shinR: [-128], dx: 0.06, footL: 0.5, flat: 0.4 },
    { footL: 0.25 },
  ),
  // Spread out like a star and spin: it hits all round.
  air: swing(
    { spine: [24], armL: [50, 10], armR: [50, 10], foreL: [90], foreR: [90], legL: [70], legR: [60], shinL: [-100], shinR: [-100], flat: 0 },
    { spine: [0], armL: [90, 40], armR: [-90, 40], foreL: [0], foreR: [0], legL: [76, 16], legR: [-66, 16], shinL: [0], shinR: [0], turn: -200, fistL: 0.35, fistR: 0.35, footL: 0.3, footR: 0.3, flat: 0 },
    { turn: -420 },
  ),
  // A somersault that leads with the boot.
  airUp: swing(
    { spine: [26], armL: [20, 20], armR: [20, 20], foreL: [60], foreR: [60], legL: [10], legR: [40], shinL: [-40], shinR: [-90], spin: 24, flat: 0 },
    { spine: [-10], head: [-10], armL: [-40, 40], armR: [-50, 40], foreL: [10], foreR: [10], legL: [130], legR: [20], shinL: [0], shinR: [-60], spin: -60, footL: 0.6, flat: 0 },
    { spin: -300, footL: 0.3 },
  ),
  airDown: swing(
    { spine: [-10], armL: [170, 14], armR: [170, 14], foreL: [20], foreR: [20], legL: [70], legR: [80], shinL: [-120], shinR: [-120], dy: 0.08, stretch: 0.92, flat: 0 },
    { spine: [24], head: [20], armL: [150, 24], armR: [150, 24], foreL: [0], foreR: [0], legL: [6, 2], legR: [-2, 2], shinL: [0], shinR: [0], dy: -0.08, stretch: 1.18, footL: 0.5, footR: 0.5, flat: 0.6 },
    {},
  ),
  smashSide: swing(
    { turn: -64, spine: [-14], head: [4, 0, 46], armR: [-110, 20], foreR: [40], armL: [80, 10, 40], foreL: [40], legL: [10], legR: [-40], shinL: [-30], shinR: [-56], dx: -0.16, stretch: 0.94, fistR: 0.25 },
    { turn: 66, spine: [26], head: [-16, 0, -50], armR: [96, 0, -66], foreR: [0], armL: [-64, 34], foreL: [40], legL: [62], legR: [-60], shinL: [-62], shinR: [-2], dx: 0.36, stretch: 1.03, fistR: 1.1 },
    { turn: 92, spine: [34], armR: [84, 0, -80], dx: 0.34, fistR: 0.5 },
  ),
  smashUp: swing(
    { spine: [34], head: [10], armL: [-40, 16], armR: [-40, 16], foreL: [40], foreR: [40], legL: [64], legR: [30], shinL: [-124], shinR: [-112], stretch: 0.84, fistL: 0.2, fistR: 0.2 },
    { spine: [-14], head: [-34], armL: [168, 4], armR: [168, 4], foreL: [0], foreR: [0], legL: [6], legR: [-12], shinL: [0], shinR: [0], dy: 0.12, stretch: 1.22, fistL: 0.9, fistR: 0.9, flat: 0 },
    { spine: [-22], armL: [204, 20], armR: [204, 20], dy: 0.06, stretch: 1.05, fistL: 0.4, fistR: 0.4 },
  ),
  smashDown: swing(
    { spine: [-12], head: [14], armL: [176, 12], armR: [176, 12], foreL: [30], foreR: [30], legL: [8], legR: [-8], shinL: [-6], shinR: [-6], dy: 0.12, stretch: 1.12, fistL: 0.3, fistR: 0.3, flat: 0.4 },
    { spine: [30], head: [-20], armL: [30, 70], armR: [30, 70], foreL: [0], foreR: [0], legL: [70, 34], legR: [10, 34], shinL: [-110], shinR: [-100], stretch: 0.8, fistL: 0.8, fistR: 0.8 },
    { stretch: 0.92, fistL: 0.3, fistR: 0.3 },
  ),
  recovery: swing(
    { spine: [20], armL: [-20, 20], armR: [-20, 20], foreL: [50], foreR: [50], legL: [70], legR: [70], shinL: [-120], shinR: [-120], stretch: 0.82, flat: 0 },
    { spine: [0], head: [-24], armR: [174, 0], armL: [-24, 14], foreL: [10], foreR: [0], legL: [-10], legR: [-24], shinL: [-10], shinR: [-20], stretch: 1.22, turn: -360, fistR: 0.8, flat: 0 },
    { turn: -720, stretch: 1.1, fistR: 0.3 },
  ),
};

/** The bear hits with its whole front, the diver with both hands together. */
const OWN: Partial<Record<FighterKey, Partial<Record<MoveKey, Swing>>>> = {
  mochi: {
    side: swing(
      { turn: 0, spine: [-16], armL: [-50, 40], armR: [-50, 40], foreL: [50], foreR: [50], legL: [30], legR: [-20], shinL: [-40], shinR: [-24], dx: -0.1 },
      { turn: 0, spine: [24], head: [-18], armL: [90, 4], armR: [90, 4], foreL: [0], foreR: [0], legL: [50], legR: [-48], shinL: [-44], shinR: [-4], dx: 0.2, fistL: 0.4, fistR: 0.4 },
      { dx: 0.16, fistL: 0.2, fistR: 0.2 },
    ),
    smashSide: swing(
      { turn: 0, hips: [16], spine: [18], head: [-20], armL: [-60, 50], armR: [-60, 50], foreL: [30], foreR: [30], legL: [40], legR: [-30], shinL: [-80], shinR: [-60], dx: -0.2, stretch: 0.88 },
      // A belly charge: the belt arrives first and the arms fly back.
      { turn: 0, hips: [-24], spine: [-18], head: [24], armL: [-60, 60], armR: [-60, 60], foreL: [10], foreR: [10], legL: [66], legR: [-46], shinL: [-46], shinR: [-2], dx: 0.5, stretch: 0.98, flat: 0.5 },
      { hips: [6], spine: [12], dx: 0.46 },
    ),
  },
  // Head first, spikes and all.
  rex: {
    smashSide: swing(
      { turn: 0, hips: [-10], spine: [-20], head: [-30], armL: [-50, 40], armR: [-50, 40], foreL: [40], foreR: [40], legL: [30], legR: [-36], shinL: [-50], shinR: [-40], dx: -0.18, stretch: 0.94 },
      { turn: 0, hips: [16], spine: [26], head: [-14], armL: [-70, 40], armR: [-70, 40], foreL: [10], foreR: [10], legL: [60], legR: [-56], shinL: [-60], shinR: [-2], dx: 0.42, stretch: 1.04 },
      { hips: [10], spine: [18], dx: 0.38 },
    ),
  },
  anchor: {
    smashSide: swing(
      { turn: 30, spine: [-14], head: [0, 0, -20], armL: [150, 4], armR: [150, 4], foreL: [30], foreR: [30], legL: [14], legR: [-36], shinL: [-30], shinR: [-50], dx: -0.14, fistL: 0.2, fistR: 0.2 },
      { turn: 0, spine: [30], head: [-24], armL: [84, 0], armR: [84, 0], foreL: [0], foreR: [0], legL: [60], legR: [-58], shinL: [-58], shinR: [-2], dx: 0.32, fistL: 0.9, fistR: 0.9 },
      { spine: [44], armL: [50, 0], armR: [50, 0], fistL: 0.4, fistR: 0.4 },
    ),
  },
};

const CROUCH = makePose({ hips: [6], spine: [22], head: [-10], armL: [10, 40], armR: [-10, 40], foreL: [30], foreR: [30], legL: [54, 10], legR: [36, 10], shinL: [-108], shinR: [-100], stretch: 0.88 });
const RISE = makePose({ spine: [-6], head: [-14], armL: [150, 20], armR: [-40, 30], foreL: [20], foreR: [40], legL: [60, 4], legR: [-26, 4], shinL: [-80], shinR: [-20], stretch: 1.1, flat: 0 });
const DROP = makePose({ spine: [12], head: [10], armL: [110, 50], armR: [80, 60], foreL: [20], foreR: [20], legL: [34, 8], legR: [-16, 8], shinL: [-50], shinR: [-34], stretch: 1.03, flat: 0 });
const SHIELD = makePose({ turn: 10, hips: [8], spine: [18], head: [6], armL: [88, 6], armR: [80, 6], foreL: [64], foreR: [70], legL: [30, 10], legR: [-20, 10], shinL: [-46], shinR: [-34], stretch: 0.95 });
const FLINCH = makePose({ hips: [-10], spine: [-24], head: [-26], armL: [40, 40], armR: [20, 50], foreL: [30], foreR: [30], legL: [30], legR: [-14], shinL: [-24], shinR: [-30], dx: -0.05 });
const LAUNCHED = makePose({ hips: [-14], spine: [-26], head: [-30], armL: [130, 50], armR: [110, 60], foreL: [16], foreR: [16], legL: [70, 16], legR: [40, 20], shinL: [-30], shinR: [-50], flat: 0 });
const HANG = makePose({ turn: 0, spine: [6], head: [-20], armL: [172, 6], armR: [172, 6], foreL: [0], foreR: [0], legL: [10], legR: [-14], shinL: [-20], shinR: [-30], stretch: 1.06, flat: 0 });
const SLUMP = makePose({ hips: [10], spine: [26], head: [24], armL: [4, 12], armR: [4, 12], foreL: [14], foreR: [14], legL: [18, 8], legR: [-10, 8], shinL: [-34], shinR: [-26] });
const CHEER = makePose({ spine: [-10], head: [-14], armL: [160, 26], armR: [160, 26], foreL: [16], foreR: [16], legL: [6, 10], legR: [-6, 10], shinL: [-4], shinR: [-4] });

/** Set one joint's angle by addition, for the parts that move all the time. */
function add(pose: Pose, joint: Joint, pitch: number, spread = 0, yaw = 0): void {
  const at = JOINTS.indexOf(joint) * 3;
  pose[at] = pose[at]! + pitch;
  pose[at + 1] = pose[at + 1]! + spread;
  pose[at + 2] = pose[at + 2]! + yaw;
}

/** Startup, active and recovery ticks of a move, from the rules. */
export interface MoveTicks {
  readonly startup: number;
  readonly active: number;
  readonly recovery: number;
}

const scratch = new Float32Array(POSE_SIZE);

/**
 * The pose a fighter should be in now, written into `out`.
 *
 * `time` is seconds of presentation time, for breathing and running; everything
 * that has to agree with the rules is read from the fighter's own counters.
 */
export function poseFor(
  fighter: Readonly<Fighter>,
  ticks: (move: MoveKey) => MoveTicks,
  time: number,
  stride: number,
  out: Pose,
): Pose {
  const stance = STANCE[fighter.key];
  const seatTime = time + fighter.seat * 0.7;
  switch (fighter.action) {
    case 'run': {
      const swingLeg = Math.sin(stride);
      const lift = Math.cos(stride);
      out.set(stance);
      const speed = Math.min(1, Math.abs(fighter.vx) / 6);
      set(out, 'hips', 10 * speed);
      set(out, 'spine', 14 * speed, 0, swingLeg * 12);
      set(out, 'head', -14 * speed);
      set(out, 'legL', 8 + swingLeg * 58, 4);
      set(out, 'legR', 8 - swingLeg * 58, 4);
      set(out, 'shinL', -34 - Math.max(0, lift) * 66);
      set(out, 'shinR', -34 - Math.max(0, -lift) * 66);
      // The ninja runs with its arms behind it. Everybody knows why.
      if (fighter.key === 'pepper') {
        set(out, 'armL', -62, 26);
        set(out, 'armR', -62, 26);
        set(out, 'foreL', 6);
        set(out, 'foreR', 6);
        add(out, 'spine', 16);
      } else {
        set(out, 'armL', -swingLeg * 52, 16);
        set(out, 'armR', swingLeg * 52, 16);
        set(out, 'foreL', 66);
        set(out, 'foreR', 66);
      }
      // Legs that short do not stride: the whole penguin rocks from foot to foot.
      if (fighter.key === 'waddle') {
        set(out, 'hips', 6 * speed, swingLeg * 13);
        set(out, 'armL', -30, 46);
        set(out, 'armR', -30, 46);
      }
      out[AT.dy] = Math.abs(lift) * 0.05;
      out[AT.turn] = 0;
      out[AT.flat] = 0.35;
      return out;
    }
    case 'jump': {
      // The first ticks are the crouch that sells the leap.
      if (fighter.actionTick < 3) return mix(CROUCH, RISE, fighter.actionTick / 3, out);
      const falling = clamp01(0.5 - fighter.vy / 14);
      mix(RISE, DROP, easeInOut(falling), out);
      // The second jump is a somersault.
      if (fighter.jumpsLeft === 0) {
        out[AT.spin] = 360 * easeOut(clamp01(fighter.actionTick / 22));
      }
      return out;
    }
    case 'fall':
      out.set(DROP);
      add(out, 'armL', Math.sin(seatTime * 16) * 14);
      add(out, 'armR', -Math.sin(seatTime * 16) * 14);
      return out;
    case 'land':
      return mix(CROUCH, stance, easeInOut(clamp01(fighter.actionTick / 8)), out);
    case 'charge': {
      const move = fighter.move ?? 'smashSide';
      out.set((OWN[fighter.key]?.[move] ?? MOVES[move]).wind);
      // Trembling harder as it fills: the charge has to be readable from the sofa.
      const shake = Math.sin(seatTime * 70) * (1.5 + fighter.charge * 5);
      add(out, 'spine', shake);
      add(out, 'armR', -shake * 1.5);
      out[AT.dy] = out[AT.dy]! - fighter.charge * 0.02;
      return out;
    }
    case 'attack': {
      if (!fighter.move || !fighter.movePhase) return out.set(stance), out;
      const { wind, hit, follow } = OWN[fighter.key]?.[fighter.move] ?? MOVES[fighter.move];
      const t = phaseProgress(fighter, ticks(fighter.move));
      if (fighter.movePhase === 'startup') {
        return t < 0.6
          ? mix(stance, wind, easeOut(t / 0.6), out)
          : mix(wind, hit, easeIn((t - 0.6) / 0.4), out);
      }
      if (fighter.movePhase === 'active') return mix(hit, follow, easeOut(t), out);
      // Turns are whole circles at the end, so unwinding them would spin back.
      scratch.set(follow);
      scratch[AT.turn] = nearestTurn(follow[AT.turn]!, stance[AT.turn]!);
      scratch[AT.spin] = nearestTurn(follow[AT.spin]!, 0);
      return mix(scratch, fighter.grounded ? stance : DROP, easeInOut(clamp01((t - 0.25) / 0.75)), out);
    }
    case 'shield':
      return out.set(SHIELD), out;
    case 'hurt':
      return mix(FLINCH, stance, easeInOut(clamp01(fighter.actionTick / 16 - 0.3)), out);
    case 'tumble': {
      out.set(LAUNCHED);
      const speed = Math.hypot(fighter.vx, fighter.vy);
      out[AT.spin] = -fighter.actionTick * Math.min(26, 5 + speed * 0.9);
      add(out, 'armL', Math.sin(seatTime * 22) * 26);
      add(out, 'armR', Math.cos(seatTime * 24) * 26);
      add(out, 'legL', Math.cos(seatTime * 20) * 20);
      add(out, 'legR', Math.sin(seatTime * 21) * 20);
      return out;
    }
    case 'dizzy':
      out.set(SLUMP);
      add(out, 'hips', Math.sin(seatTime * 5) * 7, Math.cos(seatTime * 5) * 9);
      add(out, 'head', 0, Math.sin(seatTime * 5 + 1) * 16);
      return out;
    case 'ledge':
      out.set(HANG);
      add(out, 'legL', Math.sin(seatTime * 4) * 12);
      add(out, 'legR', Math.sin(seatTime * 4 + 0.6) * 12);
      return out;
    default: {
      out.set(stance);
      // Breathing, and each of them has its own rhythm.
      const beat = fighter.key === 'pepper' ? 5.2 : fighter.key === 'bolt' ? 6.4 : 2.6;
      const breath = Math.sin(seatTime * beat);
      const float = fighter.key === 'anchor' ? 9 : 4;
      out[AT.dy] = out[AT.dy]! + (fighter.key === 'bolt' ? Math.abs(breath) * 0.022 : breath * 0.01);
      add(out, 'spine', breath * 2);
      add(out, 'armL', breath * float, breath * float * 0.5);
      add(out, 'armR', -breath * float, breath * float * 0.5);
      return out;
    }
  }
}

/** The winner's dance, on the results screen. */
export function cheerPose(key: FighterKey, time: number, out: Pose): Pose {
  out.set(CHEER);
  const hop = Math.abs(Math.sin(time * 5));
  out[AT.dy] = hop * 0.16;
  out[AT.stretch] = 0.94 + hop * 0.12;
  add(out, 'armL', Math.sin(time * 10) * 16);
  add(out, 'armR', -Math.sin(time * 10) * 16);
  add(out, 'legL', hop * 30);
  add(out, 'shinL', -hop * 50);
  if (key === 'pepper') out[AT.spin] = 360 * easeInOut(clamp01((time % 2.4) / 0.6));
  if (key === 'anchor') out[AT.turn] = time * 160;
  return out;
}

/** Everybody else, on the results screen: a polite, slightly bitter clap. */
export function clapPose(key: FighterKey, time: number, out: Pose): Pose {
  out.set(STANCE[key]);
  const clap = Math.sin(time * 9) * 12;
  out[AT.turn] = 0;
  set(out, 'spine', 6);
  set(out, 'head', 10);
  set(out, 'armL', 62, clap - 2);
  set(out, 'armR', 62, clap - 2);
  set(out, 'foreL', 40);
  set(out, 'foreR', 40);
  return out;
}

export function stancePose(key: FighterKey): Pose {
  return STANCE[key];
}

function set(pose: Pose, joint: Joint, pitch: number, spread = 0, yaw = 0): void {
  const at = JOINTS.indexOf(joint) * 3;
  pose[at] = pitch;
  pose[at + 1] = spread;
  pose[at + 2] = yaw;
}

/** 0..1 through the current phase, from progress through the whole move. */
export function phaseProgress(fighter: Readonly<Fighter>, move: MoveTicks): number {
  const total = move.startup + move.active + move.recovery;
  const at = fighter.moveProgress * total;
  if (fighter.movePhase === 'startup') return clamp01(at / move.startup);
  if (fighter.movePhase === 'active') return clamp01((at - move.startup) / move.active);
  return clamp01((at - move.startup - move.active) / move.recovery);
}

/** `angle` moved by whole turns until it is within half a turn of `target`. */
export function nearestTurn(angle: number, target: number): number {
  return angle - Math.round((angle - target) / 360) * 360;
}
