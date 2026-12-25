import {
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { expectedUp, type NamedPose } from '../../../input/pose.js';
import type { CanonicalVector } from '../../../input/types.js';
import type { FighterKey } from '../brawl/types.js';
import { makePose } from '../brawl/view/poses.js';
import type { Actor } from '../table/actor.js';
import type { ToyWorld } from '../table/world.js';
import type { FreezePlayer, FreezeState } from '../freezeState.js';

/**
 * The photo booth on the desk. Every toy holds a giant phone over its head,
 * turned exactly as the player's own is turned from the grip they calibrated,
 * which is all the rules know. A pale frame around it is where it should be.
 */

const HOLD = makePose({ armL: [168, 30], armR: [168, 30], foreL: [8], foreR: [8], legL: [4, 14], legR: [-4, 14] });
const PROUD = makePose({ turn: 20, spine: [-10], head: [-14], armL: [160, 40], armR: [160, 40], legL: [50, 8], shinL: [-80], legR: [-6, 10] });
const SHAMED = makePose({ hips: [10], spine: [30], head: [32], armL: [2, 10], armR: [2, 10], legL: [10, 6], legR: [-6, 6] });
/** The direction a roll turns about, for the one turn the shortest way cannot name. */
const FORWARD = new Vector3(0, 0, -1);
const from = new Vector3();
const to = new Vector3();

export interface Sitter {
  readonly id: number;
  readonly key: FighterKey;
  readonly color: string;
}

interface Station {
  readonly actor: Actor;
  readonly phone: Group;
  readonly frame: Group;
  readonly frameMaterial: MeshBasicMaterial;
  readonly pedestal: Mesh;
  x: number;
  y: number;
  z: number;
  scale: number;
}

/** How far the phone has turned from its grip: what carries `now` back onto `grip`. */
function turnOf(grip: CanonicalVector, now: CanonicalVector, out: Quaternion): Quaternion {
  from.set(now.x, now.y, now.z).normalize();
  to.set(grip.x, grip.y, grip.z).normalize();
  if (from.dot(to) < -0.97) return out.setFromAxisAngle(FORWARD, Math.PI);
  return out.setFromUnitVectors(from, to);
}

const UPRIGHT: CanonicalVector = { x: 0, y: 1, z: 0 };
const wanted = new Quaternion();
const side = new Quaternion();

/**
 * Everything is seen a little from the side, and a lot when the pose tips the
 * phone towards the screen: head on, that is only a shorter phone.
 */
function viewFrom(pose: NamedPose): Quaternion {
  return side.setFromAxisAngle(to.set(0, 1, 0), Math.abs(pose.axis.x) > 0.5 ? 0.95 : 0.32);
}

export class FreezeView {
  private readonly stations = new Map<number, Station>();
  private readonly target: Group;
  private readonly easel: Group;
  private signature = '';
  private shelf: Mesh | null = null;
  private since = 0;
  private round = -1;
  private time = 0;
  private cut = true;
  private bounds = { left: -8, right: 8, top: 7, targetX: -6, rows: 1 };

  constructor(private readonly world: ToyWorld) {
    world.desk(0);
    this.scenery();
    this.easel = new Group();
    world.add(this.easel);
    this.easel.add(
      world.pile((p) => {
        // A photo print on a stand: the pose to copy.
        p.add(new RoundedBoxGeometry(5.2, 6, 0.24, 3, 0.1), '#fff9ec', [0, 3.7, -0.9]);
        p.add(new RoundedBoxGeometry(4.6, 4.9, 0.1, 2, 0.04), '#3a6df0', [0, 4, -0.74]);
        p.add(new CylinderGeometry(0.16, 0.16, 4.4, 8), '#c98a55', [0, 2, -1.8], [0.4, 0, 0]);
        p.add(new RoundedBoxGeometry(5.6, 0.7, 1.6, 3, 0.2), '#ffc61a', [0, 0.35, -0.6]);
        p.add(new CylinderGeometry(0.34, 0.34, 0.3, 16), '#ee3b24', [0, 6.7, -0.7], [Math.PI / 2, 0, 0]);
      }),
    );
    this.target = this.phone('#ffc61a');
    this.target.position.set(0, 4, 0.3);
    this.target.scale.setScalar(1.95);
    this.easel.add(this.target);
  }

  /** A phone the size of the toys: screen +z, top +y, lenses on the back. */
  private phone(color: string): Group {
    const group = new Group();
    this.world.add(group);
    group.add(
      this.world.pile((p) => {
        p.add(new RoundedBoxGeometry(1.06, 1.96, 0.2, 3, 0.09), '#2b2f3a');
        p.add(new RoundedBoxGeometry(0.92, 1.8, 0.04, 2, 0.02), color, [0, 0, 0.095]);
        p.add(new RoundedBoxGeometry(0.34, 0.09, 0.03, 1, 0.012), '#2b2f3a', [0, 0.8, 0.118]);
        // A fat arrow to the top, so upside down cannot be mistaken.
        p.add(new CylinderGeometry(0.34, 0.34, 0.03, 3), '#fff9ec', [0, 0.22, 0.12], [-Math.PI / 2, 0, 0]);
        p.add(new RoundedBoxGeometry(0.2, 0.46, 0.03, 1, 0.012), '#fff9ec', [0, -0.18, 0.12]);
        // The back: a case in the same colour and two lenses.
        p.add(new RoundedBoxGeometry(0.98, 1.88, 0.06, 2, 0.03), color, [0, 0, -0.1]);
        for (const y of [0.66, 0.36]) p.add(new CylinderGeometry(0.13, 0.13, 0.08, 16), '#2b2f3a', [-0.26, y, -0.15], [Math.PI / 2, 0, 0]);
      }),
    );
    return group;
  }

  private scenery(): void {
    this.world.pile((p) => {
      p.add(new CylinderGeometry(1.8, 1.6, 3.6, 24), '#ee5a3b', [14.5, 1.8, -10]);
      p.add(new CylinderGeometry(1.5, 1.5, 0.1, 24), '#5a3218', [14.5, 3.62, -10]);
      for (let i = 0; i < 5; i++) p.add(new RoundedBoxGeometry(6.4 - i * 0.5, 0.9, 4.6, 2, 0.2), ['#ee5a3b', '#ffc61a', '#3a6df0', '#2ed573', '#a55eea'][i]!, [-13, 0.45 + i * 0.92, -12], [0, i * 0.13 - 0.2, 0]);
      for (const [x, z, t, c] of [[-13, 3, 1.2, '#2ed573'], [13.6, 2, 1.9, '#ffc61a'], [12.4, 3.4, 1.7, '#a55eea']] as const) {
        p.add(new CylinderGeometry(0.34, 0.34, 6, 6), c, [x, 0.34, z], [0, t, Math.PI / 2]);
      }
      // Bunting across the back of the booth.
      for (let i = 0; i <= 26; i++) {
        const x = -13 + i;
        const y = 11.6 - Math.sin((i / 26) * Math.PI) * 1.1;
        p.add(new CylinderGeometry(0.42, 0.02, 0.8, 3), ['#ee3b24', '#ffc61a', '#3fb6ff', '#2ed573', '#ff8ad4'][i % 5]!, [x, y, -7], [0, 0, 0], [1, 1, 0.15]);
      }
    });
  }

  cast(sitters: readonly Sitter[]): void {
    const signature = sitters.map((s) => `${s.id}:${s.key}`).join();
    if (signature === this.signature) return;
    this.signature = signature;
    for (const station of this.stations.values()) {
      this.world.dismiss(station.actor);
      this.world.remove(station.phone);
      this.world.remove(station.frame);
      this.world.remove(station.pedestal);
      station.frameMaterial.dispose();
    }
    this.stations.clear();
    this.cut = true;

    const n = Math.max(1, sitters.length);
    const rows = n > 5 ? 2 : 1;
    const columns = Math.ceil(n / rows);
    const scale = n > 5 ? 1 : n > 3 ? 1.15 : 1.4;
    const wide = Math.min(3.1 * scale, 14 / columns);
    const stage = wide * columns;
    const targetX = -(stage / 2 + 3.3);
    const middle = 0.6;
    this.bounds = { left: targetX - 3, right: middle + stage / 2 + 0.6, rows, top: rows === 2 ? 8.5 : Math.max(7.2, 3.7 * scale + 0.6), targetX };
    this.easel.position.set(targetX, 0, 0.4);

    if (this.shelf) this.world.remove(this.shelf);
    this.shelf =
      rows === 1
        ? null
        : this.world.pile((p) => {
            p.add(new RoundedBoxGeometry(stage + 0.8, 0.3, 1.8, 2, 0.1), '#c98a55', [middle, 3.99, -2.6]);
            for (const side of [-1, 1]) p.add(new CylinderGeometry(0.22, 0.22, 3.9, 8), '#a4673a', [middle + side * (stage / 2 + 0.15), 1.95, -2.9]);
          });

    sitters.forEach((sitter, i) => {
      // The back row stands on a shelf, half a place along, so nobody is hidden.
      const back = rows === 2 && i >= columns;
      const column = back ? i - columns : i;
      const inRow = back ? n - columns : columns;
      const x = middle + (column - (inRow - 1) / 2) * wide + (rows === 2 ? (back ? -0.22 : 0.22) * wide : 0);
      const y = back ? 4.7 : 0.55;
      const z = back ? -2.6 : 1;
      const actor = this.world.cast(sitter.key, { color: sitter.color, height: 1.5 * scale });
      actor.group.position.set(x, y, z);
      actor.snap();
      // A block in the player's colour; the back row's sit on a shelf.
      const pedestal = this.world.pile((p) => {
        p.add(new RoundedBoxGeometry(wide * 0.82, 0.55, 1.4 * scale, 3, 0.18), sitter.color, [x, y - 0.28, z]);
        p.add(new RoundedBoxGeometry(wide * 0.86, 0.12, 1.46 * scale, 2, 0.05), '#fff4dc', [x, y - 0.05, z]);
      });
      const phone = this.phone(sitter.color);
      phone.scale.setScalar(0.82 * scale);
      const frameMaterial = new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false });
      const frame = new Group();
      for (const side of [-1, 1]) {
        const upright = new Mesh(new RoundedBoxGeometry(0.09, 2.26, 0.09, 1, 0.04), frameMaterial);
        upright.position.x = side * 0.68;
        const flat = new Mesh(new RoundedBoxGeometry(1.45, 0.09, 0.09, 1, 0.04), frameMaterial);
        flat.position.y = side * 1.13;
        frame.add(upright, flat);
      }
      // A notch in the frame's top edge: which way up it wants the phone.
      const notch = new Mesh(new RoundedBoxGeometry(0.4, 0.22, 0.09, 1, 0.04), frameMaterial);
      notch.position.y = 1.2;
      frame.add(notch);
      this.world.add(frame);
      frame.traverse((node) => {
        node.castShadow = false;
      });
      frame.scale.copy(phone.scale);
      const at = y + 2.72 * scale;
      phone.position.set(x, at, z + 0.15);
      frame.position.set(x, at, z + 0.15);
      this.stations.set(sitter.id, { actor, phone, frame, frameMaterial, pedestal, x, y, z, scale });
    });
  }

  /** Where a player's little gauge is stuck: the front of their block. */
  anchor(id: number): [number, number, number] | null {
    const s = this.stations.get(id);
    return s ? [s.x, s.y - 0.08, s.z + 0.75 * s.scale] : null;
  }

  head(id: number): [number, number, number] | null {
    const s = this.stations.get(id);
    return s ? [s.x, s.y + 2.9 * s.scale, s.z + 1] : null;
  }

  locked(id: number, points: number): void {
    const s = this.stations.get(id);
    const at = this.head(id);
    if (!s || !at) return;
    this.world.pop(`+${points}`, at, '#6be35a', 1.2);
    this.world.effects.add({ shape: 'ring', x: at[0], y: at[1], z: at[2], size: 1, grow: 3.4, color: '#6be35a', life: 0.4 });
    s.actor.kick(3);
    s.actor.flash(0.7, '#b8ffb0');
  }

  missed(id: number, out: boolean): void {
    const s = this.stations.get(id);
    const at = this.head(id);
    if (!s || !at) return;
    // The phone is gone, so the word takes its place, clear of the row behind.
    this.world.pop(out ? '탈락!' : '꽝!', [at[0], at[1] - 1.1 * s.scale, at[2]], '#ff5a45', 1.1);
    s.actor.kick(5);
    s.actor.flash(0.8, '#ff6b5a');
  }

  celebrate(): void {
    this.world.shake.add(0.3);
    this.world.confetti(0, 6, 1, 110);
  }

  update(dt: number, state: FreezeState): void {
    this.time += dt;
    if (state.round !== this.round) {
      this.round = state.round;
      this.since = 0;
    }
    this.since += dt;
    this.demonstrate(state);
    for (const player of state.players) {
      const station = this.stations.get(player.id);
      if (station) this.station(station, player, state, dt);
    }
    this.frameShot(dt);
  }

  /** The big phone shows the movement, again and again: from a level grip into the pose. */
  private demonstrate(state: FreezeState): void {
    const beat = this.since % 2.2;
    const t = state.phase === 'holding' ? Math.min(1, Math.max(0, (beat - 0.25) / 0.45)) : state.phase === 'ready' ? 0 : 1;
    const eased = t * t * (3 - 2 * t);
    const { axis, angleDeg }: NamedPose = state.pose;
    from.set(axis.x, axis.y, axis.z).normalize();
    this.target.quaternion.setFromAxisAngle(from, (angleDeg * eased * Math.PI) / 180);
    this.target.quaternion.premultiply(viewFrom(state.pose));
  }

  private station(s: Station, player: FreezePlayer, state: FreezeState, dt: number): void {
    const { phase } = state;
    const newest = player.recent[player.recent.length - 1];
    const k = 1 - Math.exp(-18 * dt);
    // Judged: the picture is taken, so it stays as it was.
    if (newest && phase !== 'reveal' && phase !== 'over' && player.present) {
      const turn = turnOf(player.reference ?? UPRIGHT, newest, new Quaternion()).premultiply(viewFrom(state.pose));
      s.phone.quaternion.slerp(turn, k);
    }
    const show = phase === 'holding' && !player.out && player.reference !== null;
    s.frame.visible = show;
    if (show) {
      const grip = player.reference!;
      const up = expectedUp(state.pose, grip);
      if (state.pose.angleDeg === 180) s.frame.quaternion.setFromAxisAngle(FORWARD, Math.PI);
      else turnOf(grip, up, s.frame.quaternion);
      s.frame.quaternion.premultiply(viewFrom(state.pose));
    }
    const good = player.held || player.locked;
    s.frameMaterial.color.set(good ? '#4dff6a' : '#ffffff');
    s.frameMaterial.opacity = good ? 0.95 : 0.55;

    const { actor } = s;
    actor.pose = null;
    actor.group.rotation.z = 0;
    const gone = player.out || !player.present;
    s.phone.visible = !gone;
    if (gone) {
      actor.pose = SHAMED;
    } else if (phase === 'reveal') {
      actor.pose = player.locked ? PROUD : SHAMED;
      s.phone.visible = player.locked;
    } else if (phase === 'over') {
      actor.act = 'cheer';
      s.phone.visible = false;
    } else {
      actor.pose = HOLD;
      // The toy leans with what it is holding, and trembles while it holds still.
      from.set(0, 1, 0).applyQuaternion(wanted.copy(s.phone.quaternion).premultiply(viewFrom(state.pose).invert()));
      actor.group.rotation.z = -Math.max(-1, Math.min(1, from.x)) * 0.16;
      if (player.held && !player.locked) actor.group.rotation.z += Math.sin(this.time * 40) * 0.025;
      if (player.locked) {
        const sparkle = Math.floor(this.time * 8 + player.id);
        if (sparkle % 4 === 0) this.world.effects.add({ shape: 'star', x: s.x + Math.cos(sparkle) * s.scale, y: s.phone.position.y + Math.sin(sparkle * 2) * s.scale, z: s.z + 0.7, size: 0.28, color: '#ffe25a', life: 0.3 });
      }
    }
  }

  private frameShot(dt: number): void {
    const { left, right, top, rows } = this.bounds;
    const fov = 30;
    const tan = Math.tan((fov * Math.PI) / 360);
    const aspect = this.world.camera.aspect;
    // The banner and the clock have the top fifth and the cards the bottom
    // fifth; the toys and their phones go between.
    const bottom = -0.3;
    const distance = Math.max((right - left) / (2 * tan * aspect * 0.95), (top - bottom) / (2 * tan * 0.56));
    const height = 2 * distance * tan;
    const centre = (left + right) / 2;
    // Two rows reach lower, and the front one's gauges must clear the cards.
    const look = top - height * (rows === 2 ? 0.33 : 0.3);
    this.world.aim([centre, look + distance * 0.22, distance], [centre, look, 0], this.cut ? 0 : 3, dt, fov);
    this.cut = false;
    this.world.light(0, 0, 13);
  }

  targetAnchor(): [number, number, number] {
    return [this.bounds.targetX - 1.7, 6.5, 0];
  }

  dispose(): void {
    for (const station of this.stations.values()) station.frameMaterial.dispose();
  }
}
