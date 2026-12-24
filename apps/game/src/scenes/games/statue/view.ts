import { ConeGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry, type Object3D } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { FighterKey } from '../brawl/types.js';
import type { Actor } from '../table/actor.js';
import type { ToyWorld } from '../table/world.js';
import { ghostProgress, type StatueRacer, type StatueState } from '../statueState.js';
import { Owl } from './owl.js';
import { SILLY, SLUMPED } from './poses.js';

/** Metres of desk the whole track takes. */
const LENGTH = 26;
const radians = (d: number): number => (d * Math.PI) / 180;
const degrees = (r: number): number => (r * 180) / Math.PI;
/** Seconds a caught toy is in the air on its way back. */
const ZAP = 0.6;

export interface Entrant {
  readonly id: number;
  readonly key: FighterKey;
  readonly color: string;
}

interface Runner {
  readonly actor: Actor;
  x: number;
  /** Track units it is drawn at; the rules' number is where it is. */
  shown: number;
  zap: number;
  zapFrom: number;
}

/** The desk, the track, the runners and the caller. Reads the state, never writes it. */
export class StatueView {
  private readonly owl: Owl;
  private readonly runners = new Map<number, Runner>();
  private readonly track = new Group();
  private readonly lamps: MeshBasicMaterial[] = [];
  private ghost: Group | null = null;
  private lanes = 0;
  private laneWidth = 2;
  private sinceNote = 0;
  private time = 0;
  private sinceSweat = 0;
  private cut = true;

  constructor(private readonly world: ToyWorld) {
    world.desk(-0.02);
    world.add(this.track);
    this.owl = new Owl(world);
    this.scenery();
  }

  /** Lane x of a player, or of the ghost after the last of them. */
  private laneX(index: number): number {
    return (index - (this.lanes - 1) / 2) * this.laneWidth;
  }

  private z(progress: number, length: number): number {
    return -(progress / length) * LENGTH;
  }

  cast(entrants: readonly Entrant[], state: StatueState): void {
    const raced = state.config.raced;
    const ghost = raced && state.config.ghost && state.ghostSeconds !== null;
    const lanes = Math.max(1, entrants.length + (ghost ? 1 : 0));
    for (const [id, runner] of this.runners) {
      if (entrants.some((e) => e.id === id && e.key === runner.actor.key)) continue;
      this.world.dismiss(runner.actor);
      this.runners.delete(id);
    }
    if (lanes !== this.lanes || (ghost && !this.ghost)) {
      this.lanes = lanes;
      this.laneWidth = Math.min(3.2, 17.6 / lanes);
      this.cut = true;
      this.buildTrack(raced);
      this.owl.group.position.set(0, 0, raced ? -LENGTH - 5.4 : -12);
      this.owl.group.scale.setScalar(raced ? 1.5 : 1.3);
      if (this.ghost) this.world.remove(this.ghost);
      this.ghost = ghost ? this.buildGhost() : null;
    }
    entrants.forEach((entrant, i) => {
      let runner = this.runners.get(entrant.id);
      if (!runner) {
        const actor = this.world.cast(entrant.key, { color: entrant.color, label: `P${entrant.id}`, ring: true, height: 1.8 });
        actor.yaw = 90;
        actor.snap();
        runner = { actor, x: 0, shown: 0, zap: 0, zapFrom: 0 };
        this.runners.set(entrant.id, runner);
      }
      runner.x = this.laneX(i);
    });
  }

  private buildTrack(raced: boolean): void {
    for (const child of [...this.track.children]) this.world.remove(child);
    this.lamps.length = 0;
    const width = Math.max(7, this.lanes * this.laneWidth);
    const length = raced ? LENGTH + 4.6 : 7;
    const middle = raced ? -LENGTH / 2 + 0.3 : -0.6;
    const half = width / 2;
    const mat = this.world.pile((p) => {
      p.add(new RoundedBoxGeometry(width + 1.2, 0.08, length, 2, 0.04), '#2f9e73', [0, -0.01, middle]);
      // A cutting mat's grid.
      for (let z = 2; z > -(raced ? LENGTH + 2 : 4); z -= 2) p.add(new RoundedBoxGeometry(width + 0.6, 0.012, 0.035, 1, 0.005), '#7fd0ac', [0, 0.035, z]);
      for (let i = 0; i <= this.lanes; i++) {
        const x = this.laneX(i) - this.laneWidth / 2;
        p.add(new RoundedBoxGeometry(0.09, 0.02, length - 0.6, 1, 0.008), '#d6f5e6', [x, 0.04, middle]);
      }
      // Masking tape across the start.
      p.add(new RoundedBoxGeometry(width + 0.9, 0.03, 0.34, 1, 0.012), '#ffe9a8', [0, 0.055, raced ? 0.55 : 0.9]);
      if (!raced) return;
      const cells = Math.round(width / 0.55);
      for (let i = 0; i < cells; i++) {
        for (let row = 0; row < 2; row++) {
          p.add(new RoundedBoxGeometry(width / cells, 0.03, 0.55, 1, 0.01), (i + row) % 2 ? '#24140f' : '#fff4dc', [-half + (i + 0.5) * (width / cells), 0.055, -LENGTH - row * 0.55]);
        }
      }
      // Finish posts: two pencils with pennants.
      for (const side of [-1, 1]) {
        const x = side * (half + 1.1);
        p.add(new CylinderGeometry(0.3, 0.3, 4.2, 6), '#ffc61a', [x, 2.1, -LENGTH]);
        p.add(new CylinderGeometry(0.32, 0.32, 0.45, 12), '#ff7ea8', [x, 0.22, -LENGTH]);
        p.add(new ConeGeometry(0.3, 0.7, 6), '#f0c48a', [x, 4.55, -LENGTH]);
        p.add(new ConeGeometry(0.1, 0.24, 6), '#24140f', [x, 4.82, -LENGTH]);
        p.add(new ConeGeometry(0.55, 1.5, 3), '#ee3b24', [x - side * 0.85, 3.6, -LENGTH], [0, 0, side * Math.PI / 2], [1, 1, 0.18]);
      }
      // A ruler down one side to read the distance by.
      p.add(new RoundedBoxGeometry(1.1, 0.16, LENGTH + 2, 2, 0.05), '#ffd34d', [half + 1.35, 0.08, -LENGTH / 2]);
      for (let i = 0; i <= 40; i++) {
        const long = i % 10 === 0;
        p.add(new RoundedBoxGeometry(long ? 0.8 : 0.36, 0.02, long ? 0.12 : 0.05, 1, 0.008), '#24140f', [half + 1.85 - (long ? 0.4 : 0.18), 0.17, -(i / 40) * LENGTH]);
      }
    });
    this.track.add(mat);

    // A toy traffic light beside the caller.
    const at: [number, number] = raced ? [Math.min(half, 6.4), -LENGTH - 3.4] : [Math.min(half + 0.4, 6.6), -9];
    const post = this.world.pile((p) => {
      p.add(new CylinderGeometry(0.16, 0.2, 2.2, 10), '#5b6472', [at[0], 1.1, at[1]]);
      p.add(new RoundedBoxGeometry(1.1, 2.9, 0.7, 3, 0.24), '#2b2f3a', [at[0], 3.5, at[1]]);
    });
    this.track.add(post);
    ['#ff4757', '#ffa502', '#2ed573'].forEach((_, i) => {
      const material = new MeshBasicMaterial({ color: '#111111', toneMapped: false });
      const lamp = new Mesh(new SphereGeometry(0.36, 16, 12), material);
      lamp.position.set(at[0], 4.4 - i * 0.9, at[1] + 0.3);
      this.track.add(lamp);
      this.lamps.push(material);
    });
  }

  /** Desk things either side of the track. */
  private scenery(): void {
    this.world.pile((p) => {
      const mug = (x: number, z: number, color: string): void => {
        p.add(new CylinderGeometry(1.7, 1.5, 3.4, 24), color, [x, 1.7, z]);
        p.add(new CylinderGeometry(1.4, 1.4, 0.1, 24), '#5a3218', [x, 3.42, z]);
      };
      mug(-13.4, -20, '#ee5a3b');
      mug(14.2, -31, '#3fb6ff');
      const eraser = (x: number, z: number, turn: number): void => {
        p.add(new RoundedBoxGeometry(2.6, 1.1, 1.4, 3, 0.3), '#ff8fb3', [x, 0.55, z], [0, turn, 0]);
        p.add(new RoundedBoxGeometry(1.3, 1.16, 1.46, 3, 0.2), '#3a6df0', [x, 0.56, z], [0, turn, 0]);
      };
      eraser(12.4, -8, 0.5);
      eraser(-12, -34, -0.4);
      const pencil = (x: number, z: number, turn: number, color: string): void => {
        const dx = Math.cos(turn);
        const dz = -Math.sin(turn);
        p.add(new CylinderGeometry(0.34, 0.34, 7, 6), color, [x, 0.34, z], [0, turn, Math.PI / 2]);
        p.add(new ConeGeometry(0.34, 0.9, 6), '#f0c48a', [x - dx * 3.95, 0.34, z - dz * 3.95], [0, turn, Math.PI / 2]);
      };
      pencil(-13, -6, 1.3, '#2ed573');
      pencil(-14.5, -7, 1.45, '#ffc61a');
      pencil(13.5, -19, 1.75, '#a55eea');
      // Books and a stack of sticky notes far back.
      for (let i = 0; i < 4; i++) p.add(new RoundedBoxGeometry(6 - i * 0.4, 0.8, 4.4, 2, 0.2), ['#ee5a3b', '#ffc61a', '#3a6df0', '#2ed573'][i]!, [-11.5, 0.4 + i * 0.82, -41], [0, i * 0.14 - 0.2, 0]);
      for (let i = 0; i < 6; i++) p.add(new RoundedBoxGeometry(2.6, 0.16, 2.6, 1, 0.03), i % 2 ? '#fff06a' : '#ffd94a', [10.5, 0.1 + i * 0.17, -40], [0, i * 0.06, 0]);
    });
  }

  private buildGhost(): Group {
    const group = new Group();
    this.world.add(group);
    const material = new MeshStandardMaterial({ color: '#eef6ff', transparent: true, opacity: 0.62, roughness: 0.4 });
    const part = (mesh: Mesh, x: number, y: number, z: number): void => {
      mesh.position.set(x, y, z);
      group.add(mesh);
    };
    part(new Mesh(new SphereGeometry(0.55, 18, 14), material), 0, 1.2, 0);
    part(new Mesh(new CylinderGeometry(0.55, 0.68, 0.8, 18, 1, true), material), 0, 0.8, 0);
    const ink = new MeshBasicMaterial({ color: '#24140f' });
    for (const side of [-1, 1]) part(new Mesh(new SphereGeometry(0.09, 8, 6), ink), side * 0.2, 1.3, 0.5);
    group.traverse((node: Object3D) => {
      node.castShadow = false;
    });
    return group;
  }

  /** The caller caught somebody: a beam of sparks, and they are thrown back. */
  zap(id: number): void {
    const runner = this.runners.get(id);
    if (!runner) return;
    runner.zap = ZAP;
    runner.zapFrom = runner.shown;
    const [ex, ey, ez] = this.owl.eyes;
    const { x, z } = runner.actor.group.position;
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      this.world.effects.add({ shape: i % 3 ? 'dot' : 'star', x: ex + (x - ex) * t, y: ey + (1 - ey) * t, z: ez + (z - ez) * t, size: 0.5, color: i % 2 ? '#ff4757' : '#ffec6e', life: 0.4, delay: t * 0.1, glow: 0.5 });
    }
    this.world.effects.add({ shape: 'burst', x, y: 1.1, z, size: 1.4, grow: 2, color: '#ff5a45', life: 0.3, delay: 0.1 });
    runner.actor.flash(0.9, '#ff6b5a');
    this.world.pop('딱 걸렸어!', [x, 2.4, z], '#ff5a45', 1.1);
    this.world.shake.add(0.45);
  }

  turned(): void {
    this.owl.stomp();
    this.world.shake.add(0.18);
  }

  finish(id: number, rank: number): void {
    const runner = this.runners.get(id);
    if (!runner) return;
    const { x, z } = runner.actor.group.position;
    this.world.confetti(x, 2, z, 50);
    this.world.pop(`${rank}등!`, [x, 2.8, z], rank === 1 ? '#ffc61a' : '#6fd3ff', 1.6);
  }

  update(dt: number, state: StatueState, placeOf: (id: number) => number): void {
    this.time += dt;
    const { world } = this;
    const { phase, config } = state;
    const red = phase === 'red';
    const amber = phase === 'amber';
    this.owl.update(dt, red, amber);
    const lit = red ? 0 : amber ? 1 : phase === 'green' ? 2 : -1;
    this.lamps.forEach((lamp, i) => lamp.color.set(i === lit ? ['#ff3b3b', '#ffb51a', '#35e67c'][i]! : ['#4a2026', '#4a3a1c', '#1d4530'][i]!));

    this.sinceNote += dt;
    if (phase === 'green' && this.sinceNote > 0.55) {
      this.sinceNote = 0;
      const { x, z } = this.owl.group.position;
      const side = Math.floor(this.time * 2) % 2 ? 1 : -1;
      world.pop('♪', [x + side * 2.6, 4.6, z + 1], '#6fd3ff', 1.1);
    }

    this.sinceSweat += dt;
    const sweat = this.sinceSweat > 0.18;
    if (sweat) this.sinceSweat = 0;
    let near = -Infinity;
    let far = Infinity;
    for (const racer of state.racers) {
      const runner = this.runners.get(racer.id);
      if (!runner) continue;
      this.runner(runner, racer, state, dt, sweat, placeOf(racer.id));
      const { z } = runner.actor.group.position;
      if (racer.present && racer.finishedAt === null) near = Math.max(near, z);
      far = Math.min(far, z);
    }

    if (this.ghost) {
      const progress = ghostProgress(state);
      this.ghost.position.set(this.laneX(this.lanes - 1), Math.sin(this.time * 4) * 0.1 + 0.15, this.z(progress ?? 0, config.trackLength));
    }
    this.frame(dt, state, Number.isFinite(near) ? near : Number.isFinite(far) ? far : 0);
  }

  private runner(runner: Runner, racer: StatueRacer, state: StatueState, dt: number, sweat: boolean, place: number): void {
    const { actor } = runner;
    const { config, phase } = state;
    const raced = config.raced;
    const done = racer.finishedAt !== null;
    runner.zap = Math.max(0, runner.zap - dt);
    let y = 0.04;
    if (runner.zap > 0) {
      const t = 1 - runner.zap / ZAP;
      runner.shown = runner.zapFrom + (racer.progress - runner.zapFrom) * t;
      y += Math.sin(t * Math.PI) * 2.4;
    } else {
      runner.shown += (racer.progress - runner.shown) * (1 - Math.exp(-18 * dt));
    }
    // Finishers hop past the line and spread out under the caller.
    const past = done ? Math.min(1, (state.clock - racer.finishedAt!) / 0.6) : 0;
    const z = raced ? this.z(runner.shown, config.trackLength) - past * (1.2 + (place % 2)) : 0;
    actor.group.position.set(runner.x, y, z);
    actor.group.rotation.z = 0;
    actor.air = runner.zap > 0;

    const red = phase === 'red';
    const careful = red || phase === 'amber';
    const running = phase === 'green' && !racer.stalled && racer.rate > 8 && racer.frozenFor === 0 && !done;
    const moving = !racer.stalled && racer.rate > config.catchRateDegPerSec;
    actor.pose = null;
    actor.yaw = 90;
    actor.rate = 20;
    if (!racer.present) {
      actor.pose = SLUMPED;
      actor.yaw = -90;
    } else if (runner.zap > 0) {
      actor.act = 'tumble';
    } else if (racer.frozenFor > 0) {
      actor.act = 'dizzy';
      actor.yaw = -90;
    } else if (done || (phase === 'finish' && place === 1)) {
      actor.act = 'cheer';
      actor.yaw = -90;
    } else if (running) {
      actor.act = 'run';
      actor.speed = 2 + (Math.min(racer.rate, config.maxRateDegPerSec) / config.maxRateDegPerSec) * 9;
    } else if (careful) {
      // Stuck in a silly shape, a different one each red.
      actor.pose = SILLY[(racer.id + Math.floor(state.segment / 3)) % SILLY.length]!;
      actor.rate = 34;
      actor.yaw = 90 + (runner.x > 0 ? -34 : 34);
      // Still moving, or nearly: it totters.
      if (racer.rate > config.catchRateDegPerSec * 0.4) {
        const amount = Math.min(1, racer.rate / (config.catchRateDegPerSec * (red ? 1 : 4)));
        actor.group.rotation.z = Math.sin(this.time * 26 + racer.id) * 0.22 * amount;
        if (sweat) {
          this.world.effects.add({ shape: 'dot', x: runner.x + (racer.id % 2 ? 0.6 : -0.6), y: 2.1, z, vx: (racer.id % 2 ? 1 : -1) * 1.4, vy: 1.8, size: 0.24, color: '#8fe0ff', life: 0.5, gravity: 9, glow: 0.2 });
        }
      }
    } else {
      actor.act = 'idle';
    }
    if (running && sweat && moving) {
      this.world.effects.add({ shape: 'puff', x: runner.x, y: 0.2, z: z + 0.4, vx: 0, vy: 0.6, vz: 1.4, size: 0.4, grow: 1.4, color: '#fff4dc', alpha: 0.8, life: 0.4 });
    }
  }

  private frame(dt: number, state: StatueState, last: number): void {
    const ease = this.cut ? 0 : 1.8;
    this.cut = false;
    const { world } = this;
    const wide = Math.max(9, this.lanes * this.laneWidth);
    if (!state.config.raced) {
      // Drilling on the spot: the row of toys above their cards, the caller over them.
      const down = Math.atan2(6.5, 12.5);
      const up = Math.atan2(6.5 - 9, 24.5);
      const fov = degrees(down - up) / 0.6;
      world.aim([0, 6.5, 12.5], [0, 6.5 - Math.tan(up + radians(fov) * 0.43) * 20, -7.5], ease, dt, fov);
      world.light(0, -5, 14);
      return;
    }
    // Behind the last one still running, so the pack and the caller are both
    // in the picture, and closer in as the whole field gets near the line.
    const owl = this.owl.group.position.z;
    const run = Math.min(1, Math.max(0, (last - owl - 8) / (-owl - 8)));
    const back = 9 + wide * 0.34 + run * 4;
    const height = 8.2 + run * 2;
    // The angles down to that runner's feet and to the tips of the caller's
    // ears fix both the lens and the tilt: feet above the cards, ears on screen.
    const feet = Math.atan2(height, back);
    const ears = Math.atan2(height - 9.4, last + back - owl);
    const fov = Math.min(50, Math.max(34, degrees(feet - ears) / 0.69));
    const pitch = ears + radians(fov) * 0.44;
    const eye: [number, number, number] = [run * 1.2, height, last + back];
    world.aim(eye, [0, height - Math.tan(pitch) * 20, last + back - 20], ease, dt, fov);
    world.light(0, (last + owl) / 2, 19);
  }
}
