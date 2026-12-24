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
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { makePose, type Pose } from '../brawl/view/poses.js';
import type { FighterKey } from '../brawl/types.js';
import { Pile } from '../kart/view/build.js';
import type { Actor } from '../table/actor.js';
import type { ToyWorld } from '../table/world.js';
import { HIT_ZONE, OUT_STRIP, swingPower, type Side, type TennisState } from '../tennisState.js';

/**
 * The court on the desk.
 *
 * Seen from the side, so the rules' x is the screen's x and both players read
 * their timing at once. The rules have no height: the ball's arc is made up
 * here from how far it has flown, with its one bounce just before the hit zone
 * so that "it bounced" means "soon".
 */

const LENGTH = 16;
const WIDTH = 8;
const BALL = 0.31;
/** Where the ball bounces, as a fraction of the court in front of the receiver. */
const BOUNCE = HIT_ZONE + 0.06;

const back = new Quaternion();
const toEye = new Vector3();

export const worldX = (x: number): number => (x - 0.5) * LENGTH;
export const worldZ = (y: number): number => (y - 0.5) * WIDTH;

export interface Entrant {
  readonly id: number;
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
}

type Stroke = 'drive' | 'smash' | 'lob' | 'serve';

interface Player {
  readonly actor: Actor;
  readonly side: Side | null;
  readonly id: number;
  stroke: Stroke;
  /** Seconds since the last swing; large when there was none. */
  since: number;
  x: number;
  z: number;
  cheering: number;
  slumping: number;
}

interface Flight {
  x0: number;
  h0: number;
  dir: 1 | -1;
  peak: number;
  power: number;
}

export class CourtView {
  private readonly players: Player[] = [];
  private readonly ball = new Group();
  private readonly shell: Mesh;
  private readonly shadow: Mesh;
  private readonly ring: Mesh;
  private readonly zones: Mesh[] = [];
  private readonly crowd: Mesh[] = [];
  private wall: Group | null = null;
  private flight: Flight = { x0: 0.2, h0: 1.2, dir: 1, peak: 2, power: 0.4 };
  private height = 1.2;
  private squash = 0;
  private wallKick = 0;
  private trail = 0;
  private hop = 0;
  private punch = 0;
  private punchAt = 0;
  private lastX = 0;
  private lastH = 0;
  private readonly rackets: Group[] = [];

  constructor(
    private readonly world: ToyWorld,
    private readonly practice: boolean,
  ) {
    world.desk(-0.06);
    world.light(0, 0, 13);
    this.court();
    if (practice) this.backboard();
    else this.net();
    this.scenery();

    this.shell = new Mesh(
      new SphereGeometry(BALL, 24, 18),
      new MeshStandardMaterial({ color: '#d9f522', roughness: 0.7, emissive: '#5d6b00', emissiveIntensity: 0.6 }),
    );
    this.shell.castShadow = true;
    this.ball.add(this.shell);
    const seam = new MeshBasicMaterial({ color: '#ffffff' });
    for (const turn of [-1, 1]) {
      const line = new Mesh(new TorusGeometry(BALL * 0.8, BALL * 0.07, 6, 32), seam);
      line.position.x = turn * BALL * 0.62;
      line.rotation.y = Math.PI / 2;
      this.shell.add(line);
    }
    world.scene.add(this.ball);

    this.shadow = new Mesh(
      new CircleGeometry(BALL * 1.15, 24),
      new MeshBasicMaterial({ color: '#0d2416', transparent: true, opacity: 0.5, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.ring = new Mesh(
      new RingGeometry(BALL * 1.45, BALL * 1.8, 40),
      new MeshBasicMaterial({ color: '#ffffff', transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: DoubleSide }),
    );
    this.ring.renderOrder = 25;
    world.scene.add(this.shadow, this.ring);
  }

  private court(): void {
    const { world } = this;
    world.pile((p) => {
      p.add(new RoundedBoxGeometry(LENGTH + 3.6, 0.1, WIDTH + 2.4, 2, 0.05), '#1f6b49', [0, -0.07, 0]);
      p.add(new BoxGeometry(LENGTH, 0.02, WIDTH), '#2c9563', [0, -0.012, 0]);
      // The cutting mat's own grid, faint.
      for (let x = -7; x <= 7; x++) p.add(new BoxGeometry(0.02, 0.004, WIDTH), '#46ac79', [x, 0.001, 0]);
      for (let z = -3; z <= 3; z++) p.add(new BoxGeometry(LENGTH, 0.004, 0.02), '#46ac79', [0, 0.001, z]);
      // White tape.
      const tape = '#fdf6e3';
      for (const z of [-WIDTH / 2, WIDTH / 2]) p.add(new BoxGeometry(LENGTH + 0.18, 0.02, 0.18), tape, [0, 0.008, z]);
      for (const x of [-LENGTH / 2, LENGTH / 2]) p.add(new BoxGeometry(0.18, 0.02, WIDTH), tape, [x, 0.009, 0]);
      for (const x of [-LENGTH / 4, LENGTH / 4]) p.add(new BoxGeometry(0.1, 0.02, WIDTH), tape, [x, 0.007, 0]);
      p.add(new BoxGeometry(LENGTH / 2, 0.02, 0.1), tape, [0, 0.006, 0]);
    });
    // The part of the court a swing reaches from, lit in its player's colour.
    for (const side of [1, 2] as const) {
      const zone = new Mesh(
        new PlaneGeometry(LENGTH * HIT_ZONE - 0.2, WIDTH - 0.2),
        new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
      );
      zone.rotation.x = -Math.PI / 2;
      zone.position.set(worldX(side === 1 ? HIT_ZONE / 2 : 1 - HIT_ZONE / 2), 0.03, 0);
      this.zones.push(zone);
      world.scene.add(zone);
    }
  }

  private net(): void {
    const { world } = this;
    world.pile((p) => {
      for (const z of [-WIDTH / 2 - 0.55, WIDTH / 2 + 0.55]) {
        // A pencil stood in an eraser at each end.
        p.add(new RoundedBoxGeometry(0.8, 0.4, 0.8, 2, 0.12), '#ff7a9c', [0, 0.2, z]);
        p.add(new CylinderGeometry(0.17, 0.17, 1.35, 6), '#ffc61a', [0, 1, z]);
        p.add(new CylinderGeometry(0.18, 0.18, 0.14, 12), '#c9ced8', [0, 1.72, z]);
        p.add(new CylinderGeometry(0.17, 0.17, 0.22, 12), '#ff7a9c', [0, 1.9, z]);
      }
      const span = WIDTH + 1.1;
      p.add(new BoxGeometry(0.12, 0.16, span), '#fdf6e3', [0, 1.14, 0]);
      for (const y of [0.34, 0.56, 0.78, 0.98]) p.add(new BoxGeometry(0.03, 0.025, span), '#e8e2d2', [0, y, 0]);
      for (let z = -span / 2; z <= span / 2; z += 0.32) p.add(new BoxGeometry(0.03, 0.9, 0.025), '#e8e2d2', [0, 0.65, z]);
    });
  }

  /** Practice: what returns the ball is a wall, so a wall is what stands there. */
  private backboard(): void {
    const pile = new Pile();
    const colors = ['#ee3b24', '#ffc61a', '#2f9bff', '#2ed573', '#a55eea'];
    const brick = 1.5;
    for (let row = 0; row < 4; row++) {
      const shift = row % 2 ? brick / 2 : 0;
      for (let z = -4.5 + shift, i = 0; z < 4.6; z += brick, i++) {
        const color = colors[(row * 2 + i) % colors.length]!;
        pile.add(new RoundedBoxGeometry(0.8, 0.82, brick - 0.04, 2, 0.14), color, [0, 0.42 + row * 0.84, z]);
        if (row === 3) {
          for (const dz of [-0.36, 0.36]) pile.add(new CylinderGeometry(0.24, 0.24, 0.2, 14), color, [0, 3.45, z + dz]);
        }
      }
    }
    for (const [radius, color] of [[1.15, '#fdf6e3'], [0.8, '#ee3b24'], [0.45, '#fdf6e3'], [0.18, '#ee3b24']] as const) {
      pile.add(new CylinderGeometry(radius, radius, 0.05 + (1.2 - radius) * 0.04, 32), color, [-0.42, 1.65, 0], [0, 0, Math.PI / 2]);
    }
    const mesh = new Mesh(pile.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }));
    this.wall = new Group();
    this.wall.add(mesh);
    this.wall.position.x = LENGTH / 2 + 0.45;
    this.world.add(this.wall);
  }

  private scenery(): void {
    const { world } = this;
    world.pile((p) => {
      const pencil = (x: number, z: number, color: string, lean: number): void => {
        p.add(new CylinderGeometry(0.22, 0.22, 4.4, 6), color, [x, 3, z], [0, 0, lean]);
        p.add(new ConeGeometry(0.22, 0.6, 6), '#f3cf9b', [x - Math.sin(lean) * 2.5, 3 + Math.cos(lean) * 2.5, z], [0, 0, lean]);
      };
      // Books, lying in a stack at the back left.
      const books = ['#3f6fd1', '#ee6b3b', '#2c9563', '#8b5cf6'];
      books.forEach((color, i) => {
        const turn = (i % 2 ? 1 : -1) * 0.07 * (i + 1);
        p.add(new RoundedBoxGeometry(5.2 - i * 0.35, 0.62, 3.2, 2, 0.1), color, [-9.6, 0.32 + i * 0.66, -8.2], [0, turn, 0]);
        p.add(new BoxGeometry(5 - i * 0.35, 0.44, 3.22), '#fff7e8', [-9.55, 0.32 + i * 0.66, -8.18], [0, turn, 0]);
      });
      // A mug.
      p.add(new CylinderGeometry(1.5, 1.35, 3, 28), '#ee3b24', [9.4, 1.5, -8.4]);
      p.add(new CylinderGeometry(1.28, 1.28, 0.06, 28), '#5a3420', [9.4, 3.01, -8.4]);
      p.add(new TorusGeometry(0.85, 0.24, 10, 24), '#ee3b24', [11, 1.55, -8.4]);
      // A cup of pencils.
      p.add(new CylinderGeometry(1.2, 1.05, 2.4, 24), '#2f9bff', [4.6, 1.2, -9.4]);
      pencil(4.2, -9.4, '#ffc61a', 0.2);
      pencil(4.9, -9.2, '#2ed573', -0.14);
      pencil(4.6, -9.8, '#a55eea', 0.02);
      // Sticky notes, a roll of tape, a ruler.
      for (let i = 0; i < 4; i++) p.add(new BoxGeometry(2.1, 0.14, 2.1), i % 2 ? '#ffe36b' : '#ffd23f', [-3.6, 0.08 + i * 0.14, -9], [0, 0.3 + i * 0.06, 0]);
      p.add(new TorusGeometry(1.05, 0.4, 12, 28), '#8fd3c4', [0.4, 0.4, -9.2], [Math.PI / 2, 0, 0]);
      p.add(new BoxGeometry(9, 0.12, 0.9), '#f2c94c', [-4.5, 0.08, 7], [0, 0.06, 0]);
      for (let i = 0; i < 28; i++) p.add(new BoxGeometry(0.04, 0.02, i % 5 ? 0.22 : 0.42), '#4a3214', [-8.7 + i * 0.31, 0.15, 6.7 + i * -0.019]);
      p.add(new RoundedBoxGeometry(1.8, 0.7, 1, 3, 0.18), '#ff7a9c', [7.4, 0.35, 6.6], [0, -0.4, 0]);
      p.add(new RoundedBoxGeometry(0.7, 0.72, 1.02, 3, 0.18), '#3f6fd1', [6.83, 0.36, 6.36], [0, -0.4, 0]);
    });

    // The crowd: erasers with eyes, who hop when something happens.
    const colors = ['#ff7a9c', '#8fd3c4', '#ffc61a', '#c5a3ff', '#ffffff', '#7ec8ff', '#ff9f43', '#b8e86b'];
    const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
    colors.forEach((color, i) => {
      const pile = new Pile();
      const tall = 0.7 + (i % 3) * 0.2;
      pile.add(new RoundedBoxGeometry(0.8, tall, 0.6, 3, 0.2), color, [0, tall / 2, 0]);
      for (const x of [-0.17, 0.17]) {
        pile.add(new SphereGeometry(0.14, 12, 8), '#ffffff', [x, tall - 0.22, 0.29]);
        pile.add(new SphereGeometry(0.075, 8, 6), '#24140f', [x, tall - 0.22, 0.41]);
      }
      const mesh = new Mesh(pile.build(), material);
      mesh.position.set(-7 + i * 2 + (i % 2) * 0.3, 0, -5.9 - (i % 2) * 0.55);
      world.add(mesh);
      this.crowd.push(mesh);
    });
  }

  /** Who is in the room: the first two play, the rest sit and watch. */
  setCast(entrants: readonly Entrant[]): void {
    for (const player of this.players) this.world.dismiss(player.actor);
    this.players.length = 0;
    // An actor does not own what it holds.
    for (const held of this.rackets) {
      const mesh = held.children[0] as Mesh;
      mesh.geometry.dispose();
      (mesh.material as MeshStandardMaterial).dispose();
    }
    this.rackets.length = 0;
    entrants.forEach((entrant, i) => {
      const side: Side | null = i === 0 ? 1 : i === 1 && !this.practice ? 2 : null;
      const actor = this.world.cast(entrant.key, {
        color: entrant.color,
        label: `P${i + 1}`,
        ring: side !== null,
        height: side === null ? 1.5 : 2.5,
      });
      const player: Player = { actor, side, id: entrant.id, stroke: 'drive', since: 9, x: 0, z: 0, cheering: 0, slumping: 0 };
      if (side !== null) {
        // The racket arm is the one the camera sees.
        const held = racket(entrant.color);
        this.rackets.push(held);
        actor.hold(held, side === 1 ? 'R' : 'L');
        actor.yaw = side === 1 ? -14 : 194;
        player.x = side === 1 ? -7.4 : 7.4;
      } else {
        actor.yaw = -90;
        player.x = -3 + (i - 1) * 3;
        player.z = -4.9;
      }
      actor.group.position.set(player.x, 0, player.z);
      actor.snap();
      this.players.push(player);
    });
  }

  private playerOn(side: Side): Player | undefined {
    return this.players.find((player) => player.side === side);
  }

  /** A shot left a racket (or the strike replaced its backswing). */
  hit(state: TennisState, side: Side, peakRate: number, served: boolean): void {
    const power = swingPower(peakRate);
    const stroke: Stroke = served ? 'serve' : power > 0.75 ? 'smash' : power < 0.25 ? 'lob' : 'drive';
    const player = this.playerOn(side);
    if (player) {
      player.stroke = stroke;
      player.since = 0;
      player.actor.kick(2 + power * 3);
      player.actor.flash(0.25 + power * 0.5);
    }
    this.flight = {
      x0: state.commitFrom,
      h0: stroke === 'smash' ? 2.2 : stroke === 'lob' ? 0.7 : 1.35,
      dir: side === 1 ? 1 : -1,
      peak: stroke === 'smash' ? 1.1 : stroke === 'lob' ? 4.2 : 2.4 - power,
      power,
    };
    this.squash = 1;
    const [x, y, z] = this.ballAt();
    const { effects, shake } = this.world;
    effects.add({ shape: 'burst', x, y, z: z + 0.2, size: 0.6, grow: 1.4 + power * 2, color: power > 0.75 ? '#ff6a2b' : power < 0.25 ? '#8fe0ff' : '#ffd23f', life: 0.22 });
    effects.add({ shape: 'ring', x, y, z, size: 0.4, grow: 1.6 + power * 2, color: '#ffffff', life: 0.3 });
    for (let i = 0; i < 4 + power * 10; i++) {
      const angle = i * 2.399;
      effects.add({ shape: 'streak', x, y, z, vx: Math.cos(angle) * (3 + power * 6), vy: Math.sin(angle) * (3 + power * 6), size: 0.1, stretch: 5, color: '#fff3b0', life: 0.28 });
    }
    if (power > 0.6) shake.add(power * 0.35);
  }

  /** A swing at nothing still swings. */
  whiff(side: Side): void {
    const player = this.playerOn(side);
    if (!player) return;
    player.stroke = 'drive';
    player.since = 0;
  }

  wallHit(): void {
    this.wallKick = 1;
    this.flight = { x0: 1, h0: this.height, dir: -1, peak: 1.6, power: 0.3 };
    const [x, y, z] = this.ballAt();
    this.world.effects.add({ shape: 'ring', x: x + 0.1, y, z, size: 0.4, grow: 2, color: '#ffffff', life: 0.3 });
  }

  /** The point is over: `to` took it, or null for a practice miss. */
  point(to: Side | null): void {
    this.punch = 1.1;
    this.punchAt = this.ball.position.x;
    this.hop = 1.4;
    for (const player of this.players) {
      if (player.side === null) continue;
      if (to !== null && player.side === to) player.cheering = 1;
      else player.slumping = 1;
    }
    const { x } = this.ball.position;
    const z = this.ball.position.z;
    for (let i = 0; i < 6; i++) {
      this.world.effects.add({ shape: 'puff', x: x + (i - 2.5) * 0.2, y: 0.2, z, size: 0.4, grow: 1.1, color: '#e9dcc0', alpha: 0.8, life: 0.5 });
    }
  }

  over(winner: Side | null): void {
    this.hop = 8;
    for (const player of this.players) {
      if (player.side === null) continue;
      const won = winner === null || player.side === winner;
      player.cheering = won ? 999 : 0;
      player.slumping = won ? 0 : 999;
      if (won) this.world.confetti(player.x, 2.5, player.z, 110);
    }
  }

  reset(): void {
    this.punch = 0;
    this.hop = 0;
    for (const player of this.players) player.cheering = player.slumping = 0;
  }

  private ballAt(): [number, number, number] {
    const { x, y, z } = this.ball.position;
    return [x, y, z];
  }

  /** The arc of the current shot, at court position x. */
  private heightAt(x: number): number {
    const { x0, h0, dir, peak } = this.flight;
    // Everything below is written for a ball travelling towards +x.
    const from = dir === 1 ? x0 : 1 - x0;
    const at = dir === 1 ? x : 1 - x;
    if (this.practice && dir === 1) {
      const u = Math.min(1, Math.max(0, (at - from) / Math.max(0.05, 1 - from)));
      return h0 + (1.65 - h0) * u + peak * 4 * u * (1 - u);
    }
    const bounce = Math.max(from + 0.1, 1 - BOUNCE);
    if (at <= bounce) {
      const u = Math.min(1, Math.max(0, (at - from) / (bounce - from)));
      return h0 * (1 - u) + peak * 4 * u * (1 - u);
    }
    const v = (at - bounce) / (1 + OUT_STRIP - bounce);
    // Up off the bounce, at the best height in the middle of the zone, and down.
    return Math.abs(Math.sin(v * Math.PI * 0.82)) * 1.7;
  }

  private placeBall(state: TennisState, dt: number): void {
    const { ball, shadow } = this;
    let height: number;
    if (state.phase === 'serve') {
      // Tossed and caught while the server makes up their mind.
      height = 1.3 + Math.abs(Math.sin(this.world.time * 2.6)) * 1.3;
      this.flight = { x0: state.ball.x, h0: height, dir: state.server === 1 ? 1 : -1, peak: 2, power: 0.4 };
    } else {
      height = this.heightAt(state.ball.x);
    }
    const x = worldX(state.ball.x);
    const z = worldZ(Math.min(1, Math.max(0, state.ball.y)));
    const y = Math.max(BALL, height + BALL);
    const moved = x - ball.position.x;
    // The bounce: the arc touched the mat.
    if (state.phase !== 'serve' && y < BALL + 0.12 && this.lastH >= BALL + 0.12) {
      this.squash = 1;
      this.world.effects.add({ shape: 'ring', x, y: 0.1, z, size: 0.3, grow: 1.3, color: '#ffffff', alpha: 0.7, life: 0.25 });
    }
    this.lastH = y;
    this.height = height;
    ball.position.set(x, y, z);
    ball.visible = state.phase !== 'gameover';
    this.squash = Math.max(0, this.squash - dt * 7);
    this.shell.scale.set(1 + this.squash * 0.25, 1 - this.squash * 0.3, 1 + this.squash * 0.25);
    this.shell.rotation.z -= moved / BALL / 3;
    this.shell.rotation.x += dt * 3;
    shadow.visible = ball.visible;
    shadow.position.set(x, 0.04, z);
    shadow.scale.setScalar(Math.max(0.55, 1.15 - height * 0.12));

    this.trail += Math.abs(x - this.lastX);
    this.lastX = x;
    if (state.phase === 'rally' && this.trail > 0.28 && !this.world.low) {
      this.trail = 0;
      const hot = this.flight.power > 0.75;
      this.world.effects.add({ shape: 'dot', x, y, z, size: BALL * (hot ? 2.6 : 1.7), grow: 0.05, color: hot ? '#ff7a2b' : '#e8ff6a', alpha: 0.55, life: hot ? 0.34 : 0.22 });
    }
  }

  /** The ring closes on the ball and is at its tightest the moment a swing counts. */
  private timing(state: TennisState): void {
    const material = this.ring.material as MeshBasicMaterial;
    this.zones.forEach((zone, i) => {
      const side = (i + 1) as Side;
      const player = this.playerOn(side);
      zone.visible = player !== undefined;
      if (!player) return;
      const paint = zone.material as MeshBasicMaterial;
      paint.color.set(player.actor.color);
      paint.opacity = this.inZone(state, side) ? 0.38 + Math.sin(this.world.time * 18) * 0.08 : 0.1;
    });

    this.ring.visible = false;
    if (state.phase !== 'rally') return;
    const side: Side = state.ball.vx < 0 ? 1 : 2;
    const player = this.playerOn(side);
    if (!player) return;
    const gap = side === 1 ? state.ball.x - HIT_ZONE : 1 - HIT_ZONE - state.ball.x;
    const until = gap / Math.max(0.05, Math.abs(state.ball.vx));
    if (until > 1.1) return;
    this.ring.visible = true;
    this.ring.position.copy(this.ball.position);
    this.ring.quaternion.copy(this.world.camera.quaternion);
    const now = this.inZone(state, side);
    this.ring.scale.setScalar(now ? 1.12 + Math.sin(this.world.time * 22) * 0.1 : 1.1 + Math.max(0, until) * 3.2);
    material.color.set(now ? '#5cff6a' : player.actor.color);
    material.opacity = now ? 1 : 0.45 + 0.5 * (1 - until / 1.1);
  }

  private inZone(state: TennisState, side: Side): boolean {
    if (state.phase !== 'rally') return false;
    return side === 1
      ? state.ball.vx < 0 && state.ball.x <= HIT_ZONE
      : state.ball.vx > 0 && state.ball.x >= 1 - HIT_ZONE;
  }

  /** Roll each racket about the arm so that its strings face the camera, not its edge. */
  private showStrings(): void {
    for (const held of this.rackets) {
      const head = held.children[0]!;
      back.copy(held.quaternion).invert();
      toEye.copy(this.world.camera.position).sub(held.position).applyQuaternion(back);
      head.rotation.y = Math.atan2(toEye.x, toEye.z);
    }
  }

  private movePlayer(player: Player, state: TennisState, dt: number): void {
    const { actor, side } = player;
    player.since += dt;
    player.cheering = Math.max(0, player.cheering - dt);
    player.slumping = Math.max(0, player.slumping - dt);
    if (side === null) {
      actor.act = state.phase === 'point' || state.phase === 'gameover' ? 'cheer' : 'idle';
      return;
    }
    const toward = side === 1 ? 1 : -1;
    const hand = side === 1 ? 'R' : 'L';
    const coming = state.phase === 'rally' && state.ball.vx * toward < 0;
    const serving = state.phase === 'serve' && state.server === side;
    // Home is the middle of the hit zone. A ball on the way is met a racket's
    // length behind it, all the way through the zone.
    let tx = -toward * 6.9;
    let tz = 0;
    if (serving || coming) {
      tx = this.ball.position.x - toward * 1.35;
      // Not up to the net for a ball that is still far off.
      tx = toward * Math.min(toward * tx, -(LENGTH / 2 - LENGTH * HIT_ZONE) - 0.4);
      tx = toward * Math.max(toward * tx, -9.3);
      tz = this.ball.position.z - 0.55;
    }
    const busy = state.phase === 'point' || state.phase === 'gameover';
    const k = busy ? 0 : 1 - Math.exp(-9 * dt);
    const dx = (tx - player.x) * k;
    const dz = (tz - player.z) * k;
    player.x += dx;
    player.z += dz;
    actor.group.position.set(player.x, 0, player.z);
    const speed = Math.hypot(dx, dz) / Math.max(dt, 1e-3);

    const swinging = player.since < 0.5;
    let pose: Pose | null = POSES[hand].ready;
    let act: 'idle' | 'run' | 'cheer' | 'hurt' = 'idle';
    actor.rate = 16;
    if (swinging) {
      actor.rate = 46;
      pose = POSES[hand][player.stroke][player.since < 0.14 ? 0 : 1];
    } else if (player.cheering > 0) {
      pose = null;
      act = 'cheer';
    } else if (player.slumping > 0) {
      pose = POSES[hand].slump;
    } else if (serving) {
      pose = POSES[hand].toss;
    } else if (coming && Math.abs(this.ball.position.x - player.x) < 4.5) {
      pose = POSES[hand].back;
    } else if (speed > 3.5) {
      pose = null;
      act = 'run';
      actor.speed = Math.min(9, speed);
    }
    actor.pose = pose;
    actor.act = act;
  }

  update(state: TennisState, dt: number): void {
    this.placeBall(state, dt);
    for (const player of this.players) this.movePlayer(player, state, dt);
    this.timing(state);
    this.showStrings();

    this.hop = Math.max(0, this.hop - dt);
    this.crowd.forEach((mesh, i) => {
      const beat = this.world.time * 9 + i * 1.3;
      mesh.position.y = this.hop > 0 ? Math.abs(Math.sin(beat)) * 0.6 * Math.min(1, this.hop) : 0;
      // They follow the ball with their whole bodies.
      mesh.rotation.y = Math.atan2(this.ball.position.x - mesh.position.x, 8);
    });
    if (this.wall) {
      this.wallKick = Math.max(0, this.wallKick - dt * 5);
      this.wall.position.x = LENGTH / 2 + 0.45 + Math.sin(this.wallKick * Math.PI) * 0.18;
    }

    this.punch = Math.max(0, this.punch - dt);
    const close = Math.min(1, this.punch * 2.5);
    const aspect = this.world.camera.aspect;
    // A narrow window backs off rather than losing a player.
    const back = Math.max(1, 1.72 / aspect);
    const eyeX = this.practice ? -4.2 : -1.4;
    // At the end the eye goes to whoever won, not to where the ball went.
    const winner = state.phase === 'gameover' ? this.players.find((player) => player.cheering > 0) : undefined;
    const look = winner ? winner.x * 0.35 : this.ball.position.x * 0.06;
    const lean = winner ? 0 : close * this.punchAt;
    this.world.aim(
      [eyeX + look + lean * 0.12, (9.6 - close * 0.9) * back, (15.4 - close * 1.5) * back],
      [(this.practice ? 0.3 : 0) + look + lean * 0.28, 0.4, 0.9],
      5,
      dt,
      38 - close * 2 - (winner ? 4 : 0),
    );
  }
}

/** Frame, strings, throat and a taped grip, +y along the arm. */
function racket(color: string): Group {
  const pile = new Pile();
  pile.add(new CylinderGeometry(0.075, 0.085, 0.52, 10), '#24140f', [0, 0.1, 0]);
  pile.add(new CylinderGeometry(0.1, 0.1, 0.07, 10), color, [0, -0.17, 0]);
  for (const side of [-1, 1]) pile.add(new CylinderGeometry(0.038, 0.038, 0.36, 6), color, [side * 0.1, 0.5, 0], [0, 0, -side * 0.5]);
  pile.add(new TorusGeometry(0.36, 0.055, 8, 32), color, [0, 1, 0], [0, 0, 0], [1, 1.18, 1]);
  for (let i = -3; i <= 3; i++) {
    const at = i * 0.095;
    const reach = Math.sqrt(0.36 ** 2 - at ** 2) * 2;
    pile.add(new BoxGeometry(0.014, reach * 1.18, 0.014), '#fff7e0', [at, 1, 0]);
    pile.add(new BoxGeometry(reach, 0.014, 0.014), '#fff7e0', [0, 1 + at * 1.18, 0]);
  }
  const mesh = new Mesh(pile.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.35 }));
  mesh.castShadow = true;
  const group = new Group();
  group.add(mesh);
  group.scale.setScalar(1.15);
  return group;
}

interface Kit {
  readonly ready: Pose;
  readonly back: Pose;
  readonly toss: Pose;
  readonly slump: Pose;
  /** Contact, then follow-through. */
  readonly drive: readonly [Pose, Pose];
  readonly smash: readonly [Pose, Pose];
  readonly lob: readonly [Pose, Pose];
  readonly serve: readonly [Pose, Pose];
}

type Spec = NonNullable<Parameters<typeof makePose>[0]>;

function kit(hand: 'R' | 'L'): Kit {
  const other = hand === 'R' ? 'L' : 'R';
  const flip = hand === 'R' ? 1 : -1;
  const pose = (
    arm: readonly [number, number],
    fore: number,
    free: readonly [number, number],
    body: { lean?: number; twist?: number; extra?: Spec } = {},
  ): Pose =>
    makePose({
      hips: [6],
      spine: [body.lean ?? 12, 0, (body.twist ?? 0) * flip],
      head: [-8],
      [`arm${hand}`]: arm,
      [`fore${hand}`]: [fore],
      [`arm${other}`]: free,
      [`fore${other}`]: [45],
      legL: [26, 14],
      shinL: [-38],
      legR: [-2, 14],
      shinR: [-26],
      ...body.extra,
    } as Spec);
  return {
    ready: pose([42, 16], 48, [35, 28]),
    back: pose([-55, 55], 25, [70, 30], { twist: -35 }),
    toss: pose([-20, 40], 35, [130, 20], { lean: 4 }),
    slump: pose([8, 12], 6, [8, 12], { lean: 30, extra: { head: [32] } }),
    drive: [pose([75, 45], 8, [30, 50], { lean: 18, twist: 10 }), pose([115, -10], 55, [-10, 50], { lean: 14, twist: 40 })],
    smash: [pose([165, 25], 5, [60, 40], { lean: -10, extra: { dy: 0.14 } }), pose([40, 5], 25, [-30, 45], { lean: 34, twist: 30 })],
    lob: [pose([35, 45], 10, [50, 45], { lean: 28 }), pose([160, 20], 20, [30, 55], { lean: -12 })],
    serve: [pose([170, 20], 0, [50, 40], { lean: -6, extra: { dy: 0.08 } }), pose([50, -5], 30, [-20, 40], { lean: 26, twist: 30 })],
  };
}

const POSES = { R: kit('R'), L: kit('L') } as const;
