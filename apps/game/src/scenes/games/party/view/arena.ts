import {
  BoxGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  Euler,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { paint } from '../../brawl/view/stage.js';
import { dice } from '../../kart/view/build.js';
import type { ToyWorld } from '../../table/world.js';
import { SHAKE } from '../games/tiles.js';
import { CELL_SIZE, COIN_BLINK, SEATS, TILE_SIZE, TRAY, type PartyGameKey, type PartyState } from '../types.js';

/**
 * The biscuit tin every game is played in, the desk round it, and the six
 * floors that go inside. The tin stands on the desk and is open underneath, so
 * a floor that breaks drops whoever was on it into the glow at the bottom.
 */

/** How deep the tin is: the desk is this far under the floor. */
export const DEPTH = 4;
export const RIM = 0.45;
/** The biscuits reach past the rules' circle, so the tin is a size up. */
export const WALL = TRAY + 1.3;

const MAX_COINS = 64;
const CHUNKS = 36;
const COLORS_TILE = ['#e9a85b', '#f4bd6b', '#d9914a', '#f7c97d'];

const dummy = new Object3D();
const tint = new Color();

function standard(color: string, roughness = 0.5, metalness = 0): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, roughness, metalness });
}

/** A disc with a picture on it, `radius` metres. */
function disc(radius: number, draw: (g: CanvasRenderingContext2D, size: number) => void, y = 0): Mesh {
  const size = 1024;
  const map = paint(size, size, (g) => draw(g, size));
  const mesh = new Mesh(new CircleGeometry(radius, 72), new MeshStandardMaterial({ map, roughness: 0.75 }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  return mesh;
}

export interface Floor {
  readonly group: Group;
  /** Called every frame with the state; `alpha` is between the last two ticks. */
  update(state: PartyState, time: number, dt: number): void;
}

export function buildTin(world: ToyWorld): void {
  world.desk(-DEPTH);
  const tin = new Group();
  // Red enamel with a gold band: a christmas biscuit tin, emptied.
  const band = paint(1024, 256, (g) => {
    g.fillStyle = '#d92f2a';
    g.fillRect(0, 0, 1024, 256);
    g.fillStyle = '#ffd24a';
    g.fillRect(0, 22, 1024, 16);
    g.fillRect(0, 216, 1024, 16);
    g.fillStyle = '#fff4dc';
    for (let i = 0; i < 16; i++) {
      const x = i * 64 + 32;
      g.beginPath();
      for (let k = 0; k < 10; k++) {
        const r = k % 2 ? 14 : 32;
        const a = (k * Math.PI) / 5;
        g.lineTo(x + Math.sin(a) * r, 128 - Math.cos(a) * r);
      }
      g.fill();
    }
  });
  band.wrapS = 1000;
  band.repeat.set(4, 1);
  const wall = new Mesh(
    new CylinderGeometry(WALL + 0.4, WALL + 0.25, DEPTH + RIM, 72, 1, true),
    new MeshStandardMaterial({ map: band, roughness: 0.28, metalness: 0.25 }),
  );
  wall.position.y = (RIM - DEPTH) / 2;
  const inside = new Mesh(
    new CylinderGeometry(WALL, WALL, DEPTH + RIM, 72, 1, true),
    new MeshStandardMaterial({ color: '#7a3550', roughness: 0.4, metalness: 0.3, side: DoubleSide }),
  );
  inside.position.y = wall.position.y;
  const lip = new Mesh(new TorusGeometry(WALL + 0.2, 0.26, 12, 96), standard('#ffcf4a', 0.22, 0.7));
  lip.rotation.x = Math.PI / 2;
  lip.position.y = RIM;
  tin.add(wall, inside, lip);
  world.add(tin);

  // What is down there: warm light, brighter in the middle.
  const glow = paint(512, 512, (g) => {
    const fade = g.createRadialGradient(256, 256, 10, 256, 256, 256);
    fade.addColorStop(0, '#fff2b0');
    fade.addColorStop(0.35, '#ff9c3f');
    fade.addColorStop(0.7, '#b8316c');
    fade.addColorStop(1, '#3a0f3f');
    g.fillStyle = fade;
    g.fillRect(0, 0, 512, 512);
  });
  const pool = new Mesh(new CircleGeometry(WALL, 64), new MeshBasicMaterial({ map: glow, toneMapped: false }));
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = -DEPTH + 0.05;
  world.add(pool);
  pool.castShadow = false;

  clutter(world);
}

/** Desk things round the tin. Tall ones only at the back, where they hide nothing. */
function clutter(world: ToyWorld): void {
  const roll = dice(11);
  const at = (angle: number, radius: number, up: number): [number, number, number] => [
    Math.cos(angle) * radius,
    -DEPTH + up,
    Math.sin(angle) * radius,
  ];
  /** Where the best of a round take their bow: nothing may stand there. */
  const stage = (angle: number, radius: number): boolean => Math.sin(angle) > 0 && Math.abs(Math.cos(angle) * radius) < 7.5;
  world.pile((pile) => {
    // Pencils lying about.
    for (const [angle, radius, color] of [[2.6, 17, '#ffc61a'], [0.5, 18, '#2ed573'], [3.9, 21, '#3fb6ff'], [5.6, 19, '#ee3b24'], [1.9, 20, '#a55eea']] as const) {
      const turn = angle + 1.9;
      const [x, y, z] = at(angle, radius, 0.55);
      const dx = Math.cos(turn);
      const dz = Math.sin(turn);
      pile.add(new CylinderGeometry(0.55, 0.55, 11, 6), color, [x, y, z], [0, -turn, Math.PI / 2]);
      pile.add(new ConeGeometry(0.55, 1.4, 6), '#f1c99a', [x + dx * 6.2, y, z + dz * 6.2], [0, -turn, -Math.PI / 2]);
      pile.add(new ConeGeometry(0.19, 0.5, 6), '#24140f', [x + dx * 6.75, y, z + dz * 6.75], [0, -turn, -Math.PI / 2]);
      pile.add(new CylinderGeometry(0.58, 0.58, 1, 10), '#ff8ad4', [x - dx * 6, y, z - dz * 6], [0, -turn, Math.PI / 2]);
    }
    // Dice, erasers and marbles.
    for (let i = 0; i < 18; i++) {
      const angle = i * 2.399 + 0.3;
      const radius = 14.2 + roll() * 9;
      if (stage(angle, radius)) continue;
      const color = ['#fff4dc', '#ff4757', '#3742fa', '#2ed573', '#ffc61a', '#18dcff'][i % 6]!;
      if (i % 3 === 0) pile.add(new SphereGeometry(0.55, 16, 12), color, at(angle, radius, 0.55));
      else if (i % 3 === 1) pile.add(new RoundedBoxGeometry(2.2, 1, 1.3, 3, 0.25), color, at(angle, radius, 0.5), [0, roll() * 3, 0]);
      else {
        const turn = roll() * 3;
        const spot = at(angle, radius, 0.6);
        pile.add(new RoundedBoxGeometry(1.2, 1.2, 1.2, 3, 0.22), '#fff4dc', spot, [0, turn, 0]);
        pile.add(new SphereGeometry(0.17, 8, 6), '#ee3b24', [spot[0], spot[1] + 0.6, spot[2]]);
      }
    }
    // Sticky notes.
    for (let i = 0; i < 9; i++) {
      const color = ['#ffe45c', '#ff9ecb', '#9be7ff', '#b7f28a'][i % 4]!;
      const radius = 15 + roll() * 12;
      if (stage(i * 0.83 + 1.1, radius)) continue;
      pile.add(new BoxGeometry(3.2, 0.12, 3.2), color, at(i * 0.83 + 1.1, radius, 0.08 + i * 0.004), [0, roll() * 3, 0]);
    }
    // A mug of something, a stack of books and a tape roll, behind.
    pile.add(new CylinderGeometry(2.6, 2.4, 6, 32, 1, true), '#ffffff', at(4.15, 17, 3));
    pile.add(new CylinderGeometry(2.45, 2.25, 6, 32, 1, true), '#e8e0d2', at(4.15, 17, 3));
    pile.add(new CylinderGeometry(2.4, 2.4, 0.2, 32), '#7a4326', at(4.15, 17, 5.2));
    pile.add(new TorusGeometry(2.6, 0.22, 8, 40), '#ffffff', at(4.15, 17, 6), [Math.PI / 2, 0, 0]);
    pile.add(new TorusGeometry(1.7, 0.45, 10, 24), '#ffffff', [Math.cos(4.15) * 17 - 2.7, -DEPTH + 3, Math.sin(4.15) * 17]);
    [['#3742fa', 8], ['#ee3b24', 7.2], ['#2ed573', 7.6], ['#ffc61a', 6.4]].forEach(([color, wide], i) => {
      const [x, y, z] = at(5.2, 19, 0.7 + i * 1.35);
      pile.add(new RoundedBoxGeometry(wide as number, 1.2, 5.4, 2, 0.15), color as string, [x, y, z], [0, 0.5 + i * 0.13, 0]);
      pile.add(new BoxGeometry((wide as number) - 0.3, 0.9, 5.2), '#fff4dc', [x + 0.25, y, z + 0.25], [0, 0.5 + i * 0.13, 0]);
    });
    pile.add(new TorusGeometry(2.1, 0.9, 12, 36), '#18dcff', at(3.3, 16.5, 0.9), [Math.PI / 2, 0, 0]);
  });
}

/** Floor vanishes under feet: hexagonal biscuits over the drop. */
export function tilesFloor(state: PartyState): Floor {
  const group = new Group();
  const game = state.game;
  if (game.key !== 'tiles') return { group, update: () => {} };
  const tiles = game.tiles;
  const biscuit = new CylinderGeometry(TILE_SIZE * 0.95, TILE_SIZE * 0.88, 0.5, 6);
  const dot = new CircleGeometry(TILE_SIZE * 0.45, 6);
  const mesh = new InstancedMesh(biscuit, standard('#ffffff', 0.6), tiles.length);
  const icing = new InstancedMesh(dot, standard('#ffffff', 0.35), tiles.length);
  group.add(mesh, icing);
  /** Seconds since each one broke, or -1. */
  const fallen = tiles.map(() => -1);
  const left = tiles.map((tile) => tile.left);
  const worn = tiles.map(() => 0);
  return {
    group,
    update(now, time, dt) {
      if (now.game.key !== 'tiles') return;
      now.game.tiles.forEach((tile, i) => {
        if (tile.mood === 'gone' && fallen[i]! < 0) fallen[i] = 0;
        if (tile.mood !== 'gone') fallen[i] = -1;
        const t = fallen[i]!;
        if (t >= 0) fallen[i] = t + dt;
        // Frames run faster than ticks: a worn tile stays lit for a few.
        worn[i] = tile.left < left[i]! ? 0.12 : Math.max(0, worn[i]! - dt);
        left[i] = tile.left;
        const cracked = tile.mood === 'shaking';
        const shaking = cracked && worn[i]! > 0;
        const jx = shaking ? Math.sin(time * 55 + i) * 0.07 : 0;
        const jz = shaking ? Math.cos(time * 47 + i * 3) * 0.07 : 0;
        const y = t >= 0 ? -0.25 - 9 * t * t : -0.25 - (shaking ? 0.06 : 0);
        const size = t >= 0 ? Math.max(0, 1 - t * 1.1) : 1;
        dummy.position.set(tile.x + jx, y, tile.z + jz);
        dummy.rotation.set(t > 0 ? t * ((i % 5) - 2) : 0, 0, t > 0 ? t * ((i % 3) - 1) * 2 : 0);
        dummy.scale.setScalar(size);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        // Browner the more it is worn, red and warm under somebody's feet.
        tint.set(COLORS_TILE[(i * 7) % COLORS_TILE.length]!);
        if (cracked) tint.lerp(new Color('#7a3a1e'), 0.7 - 0.45 * Math.min(1, tile.left / SHAKE));
        if (shaking) tint.lerp(new Color('#ff3b30'), 0.55 + 0.45 * Math.sin(time * 18));
        mesh.setColorAt(i, tint);
        dummy.position.y = y + 0.26;
        dummy.rotation.set(-Math.PI / 2, 0, Math.PI / 6);
        dummy.updateMatrix();
        icing.setMatrixAt(i, dummy.matrix);
        tint.set(cracked ? '#5a2a18' : ['#fff4dc', '#ff9ecb', '#8a4b2a', '#fff4dc', '#ffe45c'][(i * 3) % 5]!);
        icing.setColorAt(i, tint);
      });
      for (const each of [mesh, icing]) {
        each.instanceMatrix.needsUpdate = true;
        if (each.instanceColor) each.instanceColor.needsUpdate = true;
        each.frustumCulled = false;
      }
    },
  };
}

/** A plain round mat to stand on: the pattern tells the games apart at a glance. */
function mat(draw: (g: CanvasRenderingContext2D, size: number) => void): Group {
  const group = new Group();
  const top = disc(WALL - 0.05, draw, 0);
  const under = new Mesh(new CylinderGeometry(WALL - 0.05, WALL - 0.05, 0.4, 72, 1, true), standard('#8a3a2c'));
  under.position.y = -0.21;
  group.add(top, under);
  return group;
}

export function bombFloor(): Floor {
  const group = mat((g, s) => {
    g.fillStyle = '#fff4dc';
    g.fillRect(0, 0, s, s);
    // A picnic cloth: gingham.
    g.fillStyle = 'rgba(238,59,36,0.38)';
    for (let i = 0; i < s; i += 128) {
      g.fillRect(i, 0, 64, s);
      g.fillRect(0, i, s, 64);
    }
  });
  return { group, update: () => {} };
}

export function plainFloor(): Floor {
  const group = mat((g, s) => {
    const c = s / 2;
    g.fillStyle = '#7fd3c4';
    g.fillRect(0, 0, s, s);
    for (let i = 10; i > 0; i--) {
      g.beginPath();
      g.arc(c, c, (c / 10) * i, 0, Math.PI * 2);
      g.fillStyle = i % 2 ? '#8fe0d0' : '#74c9ba';
      g.fill();
    }
  });
  return { group, update: () => {} };
}

export function coinsFloor(): Floor {
  const group = mat((g, s) => {
    const c = s / 2;
    g.fillStyle = '#2e8f5b';
    g.fillRect(0, 0, s, s);
    const roll = dice(5);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = roll() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)';
      g.fillRect(roll() * s, roll() * s, 5, 5);
    }
    g.strokeStyle = '#ffd24a';
    g.lineWidth = 14;
    for (const r of [0.93, 0.62, 0.2]) {
      g.beginPath();
      g.arc(c, c, c * r, 0, Math.PI * 2);
      g.stroke();
    }
  });
  return { group, update: () => {} };
}

export function ropeFloor(state: PartyState): Floor {
  const group = mat((g, s) => {
    const c = s / 2;
    g.fillStyle = '#f4e7c8';
    g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(55,66,250,0.25)';
    g.lineWidth = 3;
    for (let i = 0; i < s; i += 56) {
      g.beginPath();
      g.moveTo(0, i);
      g.lineTo(s, i);
      g.moveTo(i, 0);
      g.lineTo(i, s);
      g.stroke();
    }
    g.strokeStyle = 'rgba(238,59,36,0.6)';
    g.lineWidth = 10;
    for (const r of [0.33, 0.66, 0.95]) {
      g.beginPath();
      g.arc(c, c, c * r, 0, Math.PI * 2);
      g.stroke();
    }
  });
  const post = new Mesh(new CylinderGeometry(0.75, 0.95, 2.4, 24), standard('#3742fa', 0.3));
  post.position.y = 1.2;
  const knob = new Mesh(new SphereGeometry(0.62, 20, 16), standard('#ffc61a', 0.25, 0.4));
  knob.position.y = 2.6;
  group.add(post, knob);

  const halos = new InstancedMesh(
    new TorusGeometry(1.4, 0.07, 8, 40),
    new MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
    SEATS,
  );
  halos.count = 0;
  halos.frustumCulled = false;
  group.add(halos);
  const bars: Array<{ arm: Group; ghosts: Mesh[]; height: number }> = [];
  const marks = paint(1024, 64, (g) => {
    g.fillStyle = '#ffd24a';
    g.fillRect(0, 0, 1024, 64);
    g.fillStyle = '#24140f';
    for (let i = 0; i < 64; i++) g.fillRect(i * 16, 0, 3, i % 4 ? 18 : 34);
  });
  const addBar = (length: number, height: number): (typeof bars)[number] => {
    const high = height > 1;
    const arm = new Group();
    const solid = high
      ? new Mesh(new CylinderGeometry(0.28, 0.28, length * 2, 6), standard('#ee3b24', 0.35))
      : new Mesh(new BoxGeometry(length * 2, 0.34, 0.6), new MeshStandardMaterial({ map: marks, roughness: 0.35 }));
    if (high) solid.rotation.z = Math.PI / 2;
    arm.add(solid);
    if (high) {
      for (const side of [-1, 1]) {
        const tip = new Mesh(new ConeGeometry(0.28, 0.7, 6), standard('#f1c99a'));
        tip.rotation.z = (-side * Math.PI) / 2;
        tip.position.x = side * (length + 0.35);
        arm.add(tip);
      }
    }
    // Where it was a moment ago, fading.
    const ghosts = [1, 2, 3, 4].map((i) => {
      const ghost = new Mesh(
        new BoxGeometry(length * 2, 0.18, 0.5),
        new MeshBasicMaterial({ color: high ? '#ff5a45' : '#ffd24a', transparent: true, opacity: 0.36 - i * 0.075, depthWrite: false }),
      );
      group.add(ghost);
      ghost.castShadow = false;
      return ghost;
    });
    arm.position.y = height;
    arm.traverse((node) => (node.castShadow = true));
    group.add(arm);
    for (const ghost of ghosts) ghost.position.y = height;
    const view = { arm, ghosts, height };
    bars.push(view);
    return view;
  };
  if (state.game.key === 'rope') for (const bar of state.game.bars) addBar(bar.length, bar.height);
  return {
    group,
    update(now) {
      if (now.game.key !== 'rope') return;
      // Bars come and go: each of ours serves whichever of theirs has its height.
      const spare = now.game.spare ?? [];
      let n = 0;
      for (const runner of now.runners) {
        if (runner.out || !spare.includes(runner.id)) continue;
        dummy.position.set(runner.x, 0.14, runner.z);
        dummy.rotation.set(Math.PI / 2, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        halos.setMatrixAt(n++, dummy.matrix);
      }
      halos.count = n;
      halos.instanceMatrix.needsUpdate = true;
      const used = new Set<(typeof bars)[number]>();
      now.game.bars.forEach((bar) => {
        let view = bars.find((other) => !used.has(other) && other.height === bar.height);
        if (!view) view = addBar(bar.length, bar.height);
        used.add(view);
        view.arm.rotation.y = -bar.angle;
        view.arm.visible = true;
        const faint = (bar.ghost ?? 0) > 0;
        view.arm.traverse((node) => {
          if (!(node instanceof Mesh)) return;
          const material = node.material as MeshStandardMaterial;
          if (material.transparent !== faint) material.needsUpdate = true;
          material.transparent = faint;
          material.opacity = faint ? 0.3 : 1;
        });
        view.ghosts.forEach((ghost, k) => (ghost.rotation.y = -(bar.angle - bar.speed * (k + 1) * 3)));
      });
      for (const view of bars) {
        if (!used.has(view)) view.arm.visible = false;
        for (const ghost of view.ghosts) ghost.visible = view.arm.visible && view.arm.position.y > 0 && !faintBar(now, view.height);
      }
    },
  };
}

/** No trail behind a bar that is not biting yet. */
function faintBar(state: PartyState, height: number): boolean {
  return state.game.key === 'rope' && state.game.bars.some((bar) => bar.height === height && (bar.ghost ?? 0) > 0);
}

/** A clay ring that crumbles from the edge. */
export function sumoFloor(state: PartyState): Floor {
  const group = new Group();
  if (state.game.key !== 'sumo') return { group, update: () => {} };
  const full = state.game.radius;
  const top = disc(1, (g, s) => {
    const c = s / 2;
    g.fillStyle = '#d9a066';
    g.fillRect(0, 0, s, s);
    const roll = dice(9);
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = roll() > 0.5 ? 'rgba(255,240,200,0.16)' : 'rgba(90,40,10,0.14)';
      g.beginPath();
      g.arc(roll() * s, roll() * s, 2 + roll() * 6, 0, 7);
      g.fill();
    }
    g.fillStyle = '#fff4dc';
    g.fillRect(c - 130, c - 110, 40, 220);
    g.fillRect(c + 90, c - 110, 40, 220);
  });
  const body = new Mesh(new CylinderGeometry(1, 0.96, 1.2, 72, 1, true), standard('#b9754a', 0.85));
  body.position.y = -0.61;
  const rope = new Mesh(new TorusGeometry(0.965, 0.028, 10, 96), standard('#ffe2a0', 0.7));
  rope.rotation.x = Math.PI / 2;
  rope.position.y = 0.03;
  const warn = new Mesh(
    new RingGeometry(0.93, 1, 96),
    new MeshBasicMaterial({ color: '#ff2d20', transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
  );
  warn.rotation.x = -Math.PI / 2;
  warn.position.y = 0.015;
  const pillar = new Mesh(new CylinderGeometry(2, 2.6, DEPTH, 24), standard('#8a5436', 0.9));
  pillar.position.y = -DEPTH / 2 - 0.6;
  const chunks = new InstancedMesh(new RoundedBoxGeometry(1, 0.7, 0.8, 1, 0.12), standard('#c98a58', 0.8), CHUNKS);
  chunks.frustumCulled = false;
  group.add(top, body, rope, warn, pillar, chunks);
  const falling: Array<{ x: number; z: number; t: number }> = [];
  let shown = full;
  let edge = 0;
  let cut = 0.93;
  let next = 0;
  dummy.scale.setScalar(0);
  dummy.updateMatrix();
  for (let i = 0; i < CHUNKS; i++) chunks.setMatrixAt(i, dummy.matrix);
  return {
    group,
    update(now, time, dt) {
      if (now.game.key !== 'sumo') return;
      const radius = now.game.radius;
      // A step down throws off a ring of clay; a slow creep throws it bit by bit.
      edge += Math.max(0, shown - radius);
      if (edge > 0.12) {
        const count = edge > 0.5 ? 16 : 3;
        for (let i = 0; i < count; i++) {
          const angle = (next * 2.399) % (Math.PI * 2);
          falling[next % CHUNKS] = { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius, t: 0 };
          next++;
        }
        edge = 0;
      }
      shown = radius;
      top.scale.set(radius, radius, 1);
      body.scale.set(radius, 1, radius);
      rope.scale.set(radius, radius, 1);
      warn.scale.set(radius, radius, 1);
      // Flashes over exactly what is about to go.
      const { warn: left, next: after } = now.game;
      const about = (left ?? 0) > 0;
      (warn.material as MeshBasicMaterial).opacity = about && Math.sin(time * 16) > 0 ? 0.75 : 0.1;
      const inner = about ? Math.max(0.1, (after ?? radius) / radius) : 0.93;
      if (Math.abs(inner - cut) > 0.001) {
        cut = inner;
        warn.geometry.dispose();
        warn.geometry = new RingGeometry(inner, 1, 96);
      }
      falling.forEach((chunk, i) => {
        chunk.t += dt;
        const out = 1 + chunk.t * 0.18;
        dummy.position.set(chunk.x * out, -0.3 - 8 * chunk.t * chunk.t, chunk.z * out);
        dummy.rotation.set(chunk.t * 3 + i, i, chunk.t * 2);
        dummy.scale.setScalar(Math.max(0, 1 - chunk.t));
        dummy.updateMatrix();
        chunks.setMatrixAt(i, dummy.matrix);
      });
      chunks.instanceMatrix.needsUpdate = true;
    },
  };
}

/** Cells that take the walker's colour, popping as they do. */
export function paintFloor(state: PartyState, colorOf: (id: number) => string): Floor {
  const group = mat((g, s) => {
    g.fillStyle = '#cfc6b8';
    g.fillRect(0, 0, s, s);
  });
  const cells = state.game.key === 'paint' ? state.game.cells : [];
  const mesh = new InstancedMesh(new RoundedBoxGeometry(CELL_SIZE * 0.94, 0.16, CELL_SIZE * 0.94, 2, 0.07), new MeshStandardMaterial({ color: '#ffffff', roughness: 0.75, envMapIntensity: 0.25 }), cells.length);
  mesh.frustumCulled = false;
  group.add(mesh);
  const owner = cells.map(() => -1);
  const since = cells.map(() => 1);
  return {
    group,
    update(now, _time, dt) {
      if (now.game.key !== 'paint') return;
      now.game.cells.forEach((cell, i) => {
        if (cell.owner !== owner[i]) {
          owner[i] = cell.owner;
          since[i] = 0;
          tint.set(cell.owner === 0 ? '#f6f1e6' : colorOf(cell.owner));
          mesh.setColorAt(i, tint);
        }
        since[i] = Math.min(1, since[i]! + dt * 4);
        const pop = cell.owner === 0 ? 1 : 1 + Math.sin(since[i]! * Math.PI) * 0.14;
        dummy.position.set(cell.x, -0.05 + (cell.owner === 0 ? 0 : Math.sin(since[i]! * Math.PI) * 0.18), cell.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(pop, 1, pop);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}

/** Coins and the shadows that say where they will land. */
export class Coins {
  readonly group = new Group();
  private readonly meshes: InstancedMesh[];
  private readonly shadows: InstancedMesh;
  private readonly matrix = new Matrix4();
  private readonly spot = new Vector3();
  private readonly quat = new Quaternion();
  private readonly euler = new Euler();
  private readonly size = new Vector3();

  /** `low`: software draws these, and the world's cheaper swap skips a coin's three materials. */
  constructor(low: boolean) {
    const face = (color: string, radius: number): InstancedMesh => {
      // A rim and a star on each side, so that it reads as a coin and not a pill.
      const map = paint(128, 128, (g) => {
        g.fillStyle = color;
        g.fillRect(0, 0, 128, 128);
        g.strokeStyle = '#24140f';
        g.lineWidth = 9;
        g.beginPath();
        g.arc(64, 64, 58, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = '#ffffff';
        g.lineWidth = 5;
        g.beginPath();
        for (let k = 0; k < 10; k++) {
          const r = k % 2 ? 17 : 38;
          const a = (k * Math.PI) / 5;
          g.lineTo(64 + Math.sin(a) * r, 64 - Math.cos(a) * r);
        }
        g.closePath();
        g.fill();
        g.stroke();
      });
      const caps = low
        ? new MeshBasicMaterial({ map })
        : new MeshStandardMaterial({ map, roughness: 0.25, metalness: 0.3, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.25 });
      const edge = low
        ? new MeshBasicMaterial({ color })
        : new MeshStandardMaterial({ color, roughness: 0.2, metalness: 0.6, emissive: color, emissiveIntensity: 0.2 });
      return new InstancedMesh(new CylinderGeometry(radius, radius, 0.16, 24), [edge, caps, caps], MAX_COINS);
    };
    this.meshes = [face('#b9d4f2', 0.46), face('#ffc61a', 0.7)];
    this.shadows = new InstancedMesh(
      new CircleGeometry(0.5, 20),
      new MeshBasicMaterial({ color: '#10301f', transparent: true, opacity: 0.45, depthWrite: false }),
      MAX_COINS,
    );
    for (const mesh of [...this.meshes, this.shadows]) mesh.frustumCulled = false;
    this.group.add(...this.meshes, this.shadows);
    this.clear();
  }

  clear(): void {
    for (const mesh of [...this.meshes, this.shadows]) mesh.count = 0;
  }

  /** `fall` is how much of the last tick's drop has not been drawn yet. */
  update(state: PartyState, time: number, alpha: number): void {
    if (state.game.key !== 'coins') {
      this.clear();
      return;
    }
    const counts = [0, 0];
    let shade = 0;
    for (const coin of state.game.coins) {
      const kind = coin.worth > 1 ? 1 : 0;
      const mesh = this.meshes[kind]!;
      const n = counts[kind]!;
      // Blinks before it goes.
      if (n >= MAX_COINS || (coin.left < COIN_BLINK && Math.floor(coin.left / 8) % 2 === 0)) continue;
      const y = Math.max(0.45, coin.y + coin.vy * (alpha - 1) / 60);
      // Tipped to the camera, rocking: the face is always in view.
      this.euler.set(0.75, Math.sin(time * 4 + coin.id) * 0.7, 0, 'YXZ');
      this.matrix.compose(this.spot.set(coin.x, y + (coin.vy === 0 ? Math.sin(time * 5 + coin.id) * 0.08 + 0.1 : 0), coin.z), this.quat.setFromEuler(this.euler), this.size.set(1, 1, 1));
      mesh.setMatrixAt(n, this.matrix);
      counts[kind] = n + 1;
      const wide = (kind ? 1.3 : 0.9) * Math.max(0.45, 1 - y / 14);
      this.euler.set(-Math.PI / 2, 0, 0);
      this.matrix.compose(this.spot.set(coin.x, 0.03 + shade * 0.0002, coin.z), this.quat.setFromEuler(this.euler), this.size.set(wide, wide, 1));
      this.shadows.setMatrixAt(shade++, this.matrix);
    }
    this.meshes.forEach((mesh, i) => {
      mesh.count = counts[i]!;
      mesh.instanceMatrix.needsUpdate = true;
    });
    this.shadows.count = shade;
    this.shadows.instanceMatrix.needsUpdate = true;
  }
}

export function floorFor(state: PartyState, colorOf: (id: number) => string): Floor {
  const key: PartyGameKey = state.game.key;
  switch (key) {
    case 'tiles':
      return tilesFloor(state);
    case 'bomb':
      return bombFloor();
    case 'sumo':
      return sumoFloor(state);
    case 'coins':
      return coinsFloor();
    case 'rope':
      return ropeFloor(state);
    case 'paint':
      return paintFloor(state, colorOf);
  }
}
