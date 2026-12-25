import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SkinnedMesh,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  type BufferGeometry,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { bubbleMaterial, tagTexture } from '../../brawl/view/parts.js';
import { Spring } from '../../brawl/view/camera.js';
import { makePose, mix, AT, POSE_SIZE, type Pose } from '../../brawl/view/poses.js';
import { Toy, type ToyModels } from '../../brawl/view/toy.js';
import type { DriverKey, Kart } from '../types.js';
import { Pile } from './build.js';

/**
 * One kart and the toy in it. Built facing +x with its wheels on y = 0, in the
 * player's colour, with a body that says whose it is from behind.
 */

const TOY_HEIGHT = 1.85;
const SEAT_UP = -0.02;
const FRONT = 0.92;
const REAR = -0.82;
const TRACK = 0.8;
export const EXHAUSTS = [
  [-1.42, 0.62, 0.36],
  [-1.42, 0.62, -0.36],
] as const;
const DARK = '#2a2833';
const STEEL = '#cfd6e0';

function bodyOf(key: DriverKey, color: string): { body: BufferGeometry; glow: BufferGeometry } {
  const pile = new Pile();
  const glow = new Pile();
  // The part every kart has: floor, seat, bumpers, engine, column.
  pile.add(new RoundedBoxGeometry(2.5, 0.26, 1.16, 2, 0.1), DARK, [0, 0.36, 0]);
  pile.add(new RoundedBoxGeometry(0.26, 0.86, 0.96, 3, 0.12), DARK, [-0.72, 0.86, 0], [0, 0, 0.16]);
  pile.add(new RoundedBoxGeometry(0.52, 0.42, 0.9, 2, 0.1), '#8d95a6', [-1.12, 0.66, 0]);
  for (const [x, y, z] of EXHAUSTS) {
    pile.add(new CylinderGeometry(0.13, 0.16, 0.5, 12), STEEL, [x + 0.12, y, z], [0, 0, Math.PI / 2 - 0.25]);
    pile.add(new CylinderGeometry(0.1, 0.1, 0.08, 12), '#1a1820', [x - 0.12, y + 0.06, z], [0, 0, Math.PI / 2 - 0.25]);
  }
  pile.add(new CylinderGeometry(0.045, 0.045, 0.62, 8), STEEL, [0.62, 0.86, 0], [0, 0, 0.9]);
  pile.add(new CylinderGeometry(0.07, 0.07, 1.7, 8), STEEL, [FRONT, 0.36, 0], [Math.PI / 2, 0, 0]);
  pile.add(new CylinderGeometry(0.08, 0.08, 1.7, 8), STEEL, [REAR, 0.42, 0], [Math.PI / 2, 0, 0]);

  if (key === 'bolt') {
    // Two batteries for side pods, and headlights that are bulbs.
    pile.add(new RoundedBoxGeometry(1.05, 0.44, 1.02, 3, 0.18), color, [0.98, 0.58, 0]);
    pile.add(new RoundedBoxGeometry(0.3, 0.3, 1.5, 3, 0.12), color, [1.45, 0.42, 0]);
    for (const side of [-1, 1]) {
      pile.add(new CylinderGeometry(0.25, 0.25, 0.86, 16), color, [-0.02, 0.55, side * 0.76], [0, 0, Math.PI / 2]);
      pile.add(new CylinderGeometry(0.252, 0.252, 0.3, 16), '#ffb52e', [0.5, 0.55, side * 0.76], [0, 0, Math.PI / 2]);
      pile.add(new CylinderGeometry(0.09, 0.09, 0.12, 10), STEEL, [0.7, 0.55, side * 0.76], [0, 0, Math.PI / 2]);
      glow.add(new SphereGeometry(0.15, 12, 10), '#fff3b0', [1.5, 0.66, side * 0.36]);
    }
  } else if (key === 'mochi') {
    // A rice bowl with a bumper all the way round.
    pile.add(new CylinderGeometry(1.04, 0.72, 0.5, 26), color, [0.08, 0.5, 0], [0, 0, 0], [1.3, 1, 0.82]);
    pile.add(new TorusGeometry(1.04, 0.13, 10, 30), '#fff6ea', [0.08, 0.76, 0], [Math.PI / 2, 0, 0], [1.3, 0.82, 1]);
    pile.add(new TorusGeometry(0.95, 0.045, 6, 30), '#fff6ea', [0.08, 0.56, 0], [Math.PI / 2, 0, 0], [1.3, 0.82, 1]);
    for (const side of [-1, 1]) {
      pile.add(new CylinderGeometry(0.045, 0.03, 2.5, 6), '#ee5a4a', [-0.1, 0.98, side * 0.93], [0, side * 0.05, Math.PI / 2 - 0.08]);
      glow.add(new SphereGeometry(0.12, 12, 10), '#fff3b0', [1.36, 0.62, side * 0.36]);
    }
  } else if (key === 'pepper') {
    // Long, low and pointed, with a stalk for a wing.
    pile.add(new ConeGeometry(0.62, 1.7, 4, 1), color, [1.22, 0.52, 0], [0, 0, -Math.PI / 2], [0.55, 1, 1.05]);
    pile.add(new RoundedBoxGeometry(1.1, 0.34, 0.34, 2, 0.1), color, [-0.02, 0.52, 0.72], [0, 0.1, 0]);
    pile.add(new RoundedBoxGeometry(1.1, 0.34, 0.34, 2, 0.1), color, [-0.02, 0.52, -0.72], [0, -0.1, 0]);
    for (const side of [-1, 1]) {
      pile.add(new BoxGeometry(0.1, 0.62, 0.08), '#2f9e55', [-1.18, 1.08, side * 0.42], [0, 0, 0.3]);
      glow.add(new SphereGeometry(0.1, 10, 8), '#fff3b0', [1.18, 0.62, side * 0.4]);
    }
    pile.add(new RoundedBoxGeometry(0.46, 0.09, 1.72, 2, 0.04), '#3fbf6a', [-1.3, 1.4, 0], [0, 0, -0.16]);
  } else if (key === 'prickle') {
    // A flowerpot, and the horns off a longhorn.
    pile.add(new CylinderGeometry(0.78, 0.56, 0.62, 24), color, [0.72, 0.6, 0], [0, 0, 0], [1.12, 1, 0.84]);
    pile.add(new CylinderGeometry(0.88, 0.88, 0.17, 24), '#c96f3f', [0.72, 0.9, 0], [0, 0, 0], [1.12, 1, 0.84]);
    pile.add(new RoundedBoxGeometry(1.7, 0.26, 0.3, 2, 0.1), '#c96f3f', [-0.1, 0.5, 0.74]);
    pile.add(new RoundedBoxGeometry(1.7, 0.26, 0.3, 2, 0.1), '#c96f3f', [-0.1, 0.5, -0.74]);
    for (const side of [-1, 1]) {
      pile.add(new CylinderGeometry(0.09, 0.12, 0.5, 10), '#fff6ea', [1.52, 0.72, side * 0.42], [side * 1.25, 0, 0]);
      pile.add(new ConeGeometry(0.09, 0.44, 10), '#fff6ea', [1.52, 0.94, side * 0.7], [side * 0.35, 0, 0]);
      glow.add(new SphereGeometry(0.11, 12, 10), '#fff3b0', [1.55, 0.58, side * 0.3]);
    }
  } else if (key === 'scoop') {
    // A waffle boat with cream piped round the edge and a cherry on the nose.
    pile.add(new RoundedBoxGeometry(2.3, 0.46, 1.32, 4, 0.2), '#e0a04a', [0.42, 0.56, 0]);
    for (const x of [-0.3, 0.2, 0.7, 1.2]) pile.add(new BoxGeometry(0.05, 0.47, 1.34), '#b97830', [x, 0.56, 0], [0, 0, 0.35]);
    for (let i = 0; i < 9; i++) {
      const t = (i / 8) * Math.PI - Math.PI / 2;
      pile.add(new SphereGeometry(0.2, 12, 8), color, [0.95 + Math.cos(t) * 0.55, 0.84, Math.sin(t) * 0.62], [0, 0, 0], [1, 0.8, 1]);
    }
    pile.add(new SphereGeometry(0.2, 14, 10), '#e8263c', [1.52, 1.06, 0]);
    for (const side of [-1, 1]) glow.add(new SphereGeometry(0.11, 12, 10), '#fff3b0', [1.6, 0.6, side * 0.38]);
  } else if (key === 'waddle') {
    // A frying pan: the handle sticks out behind, and breakfast rides in front.
    pile.add(new CylinderGeometry(1, 0.84, 0.4, 28), '#3a3d4a', [0.42, 0.56, 0], [0, 0, 0], [1.2, 1, 0.82]);
    pile.add(new TorusGeometry(1, 0.07, 8, 30), color, [0.42, 0.76, 0], [Math.PI / 2, 0, 0], [1.2, 0.82, 1]);
    pile.add(new RoundedBoxGeometry(0.95, 0.16, 0.26, 2, 0.07), color, [-1.62, 0.92, 0], [0, 0, -0.28]);
    pile.add(new CylinderGeometry(0.44, 0.48, 0.07, 20), '#fffaf0', [1.1, 0.8, 0], [0, 0, 0], [1, 1, 1.15]);
    pile.add(new SphereGeometry(0.19, 14, 10), '#ffb52e', [1.1, 0.84, 0], [0, 0, 0], [1, 0.7, 1]);
    for (const side of [-1, 1]) glow.add(new SphereGeometry(0.12, 12, 10), '#fff3b0', [1.52, 0.6, side * 0.36]);
  } else if (key === 'rex') {
    // An amplifier on wheels with a spine of its own.
    pile.add(new RoundedBoxGeometry(1.3, 0.62, 1.24, 3, 0.14), color, [0.9, 0.64, 0]);
    for (const side of [-1, 1]) {
      pile.add(new CylinderGeometry(0.25, 0.25, 0.08, 18), DARK, [1.56, 0.62, side * 0.31], [0, 0, Math.PI / 2]);
      glow.add(new CylinderGeometry(0.11, 0.13, 0.1, 14), '#fff3b0', [1.6, 0.62, side * 0.31], [0, 0, Math.PI / 2]);
      pile.add(new RoundedBoxGeometry(1.2, 0.36, 0.3, 2, 0.1), color, [-0.1, 0.52, side * 0.74]);
    }
    for (const [x, size] of [[0.5, 0.2], [0.86, 0.26], [1.22, 0.2]] as const) {
      pile.add(new ConeGeometry(size * 0.72, size * 1.7, 10), '#d3e84a', [x, 0.94 + size * 0.8, 0], [0, 0, -0.15]);
    }
  } else if (key === 'ginger') {
    // A pirate ship, small sail well forward where it hides nobody.
    pile.add(new RoundedBoxGeometry(2.1, 0.5, 1.2, 4, 0.2), '#8f5a33', [0.36, 0.56, 0]);
    pile.add(new ConeGeometry(0.62, 0.8, 4, 1), '#8f5a33', [1.68, 0.62, 0], [0, 0, -Math.PI / 2], [0.55, 1, 0.98]);
    for (const side of [-1, 1]) {
      pile.add(new RoundedBoxGeometry(2.3, 0.14, 0.12, 2, 0.05), color, [0.3, 0.84, side * 0.6]);
      for (const x of [0.1, 0.62]) pile.add(new CylinderGeometry(0.09, 0.11, 0.3, 10), DARK, [x, 0.6, side * 0.7], [Math.PI / 2, 0, 0]);
      glow.add(new SphereGeometry(0.11, 12, 10), '#ffe08a', [1.42, 0.92, side * 0.34]);
    }
    pile.add(new CylinderGeometry(0.04, 0.05, 0.86, 8), '#6b4022', [1.3, 1.16, 0]);
    pile.add(new RoundedBoxGeometry(0.05, 0.42, 0.72, 2, 0.02), '#fff6ea', [1.34, 1.32, 0]);
    pile.add(new BoxGeometry(0.06, 0.12, 0.72), color, [1.345, 1.3, 0]);
  } else if (key === 'carton') {
    // A small castle: battlements on the bonnet and a shield on the nose.
    pile.add(new RoundedBoxGeometry(1.3, 0.56, 1.22, 2, 0.08), '#dfe6f0', [0.86, 0.62, 0]);
    for (const x of [0.36, 0.86, 1.36]) {
      for (const side of [-1, 1]) pile.add(new BoxGeometry(0.26, 0.2, 0.2), '#dfe6f0', [x, 0.98, side * 0.5]);
    }
    pile.add(new RoundedBoxGeometry(1.34, 0.16, 1.26, 2, 0.05), color, [0.86, 0.58, 0]);
    pile.add(new CylinderGeometry(0.34, 0.34, 0.1, 6), color, [1.54, 0.66, 0], [0, 0, Math.PI / 2], [1.15, 1, 1]);
    pile.add(new CylinderGeometry(0.2, 0.2, 0.12, 6), '#fff6ea', [1.55, 0.66, 0], [0, 0, Math.PI / 2], [1.15, 1, 1]);
    for (const side of [-1, 1]) {
      pile.add(new RoundedBoxGeometry(1.3, 0.3, 0.28, 2, 0.08), color, [-0.1, 0.5, side * 0.74]);
      glow.add(new SphereGeometry(0.11, 12, 10), '#fff3b0', [1.52, 0.84, side * 0.46]);
    }
  } else {
    // A diving bell's worth of brass, and a propeller nobody needs.
    pile.add(new CylinderGeometry(0.56, 0.56, 1.5, 20), color, [0.35, 0.56, 0], [0, 0, Math.PI / 2], [0.7, 1, 1.18]);
    pile.add(new SphereGeometry(0.56, 20, 14), color, [1.1, 0.56, 0], [0, 0, 0], [0.8, 0.7, 1.18]);
    for (const x of [-0.3, 0.98]) pile.add(new TorusGeometry(0.57, 0.07, 8, 26), '#d9a441', [x, 0.56, 0], [0, Math.PI / 2, 0], [1.18, 0.7, 1]);
    pile.add(new TorusGeometry(0.22, 0.07, 8, 18), '#d9a441', [1.5, 0.58, 0], [0, Math.PI / 2, 0]);
    glow.add(new SphereGeometry(0.2, 14, 10), '#bff3ff', [1.47, 0.58, 0], [0, 0, 0], [0.4, 1, 1]);
    for (const side of [-1, 1]) pile.add(new TorusGeometry(0.27, 0.09, 8, 18), '#fff6ea', [0.2, 0.62, side * 0.84]);
  }
  return { body: pile.build(), glow: glow.build() };
}

function wheel(radius: number, width: number): BufferGeometry {
  return new Pile()
    .add(new TorusGeometry(radius - width * 0.36, width * 0.36, 8, 20), '#26242e', [0, 0, 0], [0, 0, 0], [1, 1, 1.35])
    .add(new CylinderGeometry(radius * 0.62, radius * 0.62, width * 0.7, 16), '#f4efe4', [0, 0, 0], [Math.PI / 2, 0, 0])
    .add(new BoxGeometry(radius * 1.1, radius * 0.2, width * 0.8), '#8d95a6')
    .add(new BoxGeometry(radius * 0.2, radius * 1.1, width * 0.8), '#8d95a6')
    .build();
}

// Sitting: hips where the seat is, legs out in front, hands on the wheel.
const DRIVE = makePose({
  hips: [-8],
  spine: [6],
  legL: [82, 14],
  legR: [82, 14],
  shinL: [-26],
  shinR: [-26],
  armL: [62, 10],
  armR: [62, 10],
  foreL: [22],
  foreR: [22],
  flat: 0,
});
const LEAN_IN = makePose({ spine: [26], head: [-14], hips: [4] }, DRIVE);
const LEAN_BACK = makePose({ spine: [-14], head: [8], armL: [78, 16], armR: [78, 16], stretch: 1.06 }, DRIVE);
const DIZZY = makePose({ spine: [-10], head: [0, 24], armL: [130, 60], armR: [130, 60], foreL: [30], foreR: [30] }, DRIVE);
const CHEER = makePose({ spine: [-10], head: [-10], armL: [168, 26], armR: [168, 26], foreL: [12], foreR: [12], stretch: 1.05 }, DRIVE);
const JOINT = { spineRoll: 4, headRoll: 7, armL: 9, armR: 12 } as const;

export class KartModel {
  /** On the road, turned to where the nose points. */
  readonly group = new Group();
  /** What leans and bounces on its springs. */
  readonly chassis = new Group();
  readonly toy: Toy;
  readonly tag: Sprite;
  private readonly wheels: Array<{ mesh: Mesh; pivot: Group; front: boolean }> = [];
  private readonly flames: Mesh[] = [];
  private readonly bubble: Mesh;
  private readonly magnet: Group;
  private readonly propeller: Mesh | null = null;
  private readonly trash: Array<BufferGeometry | Material> = [];
  private readonly pose: Pose = new Float32Array(POSE_SIZE);
  private rolled = 0;
  private lean = 0;
  private readonly dip = new Spring(190, 15);
  private yaw = 0;
  private boost = 0;
  private shown = 1;

  constructor(
    models: ToyModels,
    key: DriverKey,
    readonly color: string,
    label: string,
    bright: boolean,
  ) {
    const keep = <T extends BufferGeometry | Material>(thing: T): T => {
      this.trash.push(thing);
      return thing;
    };
    const shapes = bodyOf(key, color);
    const paint = keep(new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.05, envMapIntensity: 1.3 }));
    const body = new Mesh(keep(shapes.body), paint);
    body.castShadow = body.receiveShadow = true;
    const lights = new Mesh(
      keep(shapes.glow),
      keep(new MeshBasicMaterial({ vertexColors: true, color: new Color(1, 1, 1).multiplyScalar(bright ? 2 : 1.1) })),
    );
    this.chassis.add(body, lights);

    const front = keep(wheel(0.36, 0.34));
    const rear = keep(wheel(0.43, 0.42));
    for (const [x, big] of [[FRONT, false], [REAR, true]] as const) {
      for (const side of [-1, 1]) {
        const pivot = new Group();
        const mesh = new Mesh(big ? rear : front, paint);
        mesh.castShadow = true;
        pivot.position.set(x, big ? 0.43 : 0.36, side * TRACK);
        pivot.add(mesh);
        this.group.add(pivot);
        this.wheels.push({ mesh, pivot, front: !big });
      }
    }

    const wheelRim = new Mesh(keep(new TorusGeometry(0.24, 0.045, 8, 22)), keep(new MeshStandardMaterial({ color: DARK, roughness: 0.5 })));
    wheelRim.position.set(0.42, 1.08, 0);
    wheelRim.rotation.set(0, Math.PI / 2, 0.5);
    this.chassis.add(wheelRim);

    if (key === 'anchor') {
      const propeller = new Mesh(
        keep(
          new Pile()
            .add(new BoxGeometry(0.06, 0.92, 0.17), '#d9a441', [0, 0, 0], [0, 0.4, 0])
            .add(new BoxGeometry(0.06, 0.17, 0.92), '#d9a441', [0, 0, 0], [0, 0.4, 0])
            .add(new SphereGeometry(0.12, 10, 8), '#d9a441')
            .build(),
        ),
        paint,
      );
      propeller.position.set(-1.5, 0.95, 0);
      this.chassis.add(propeller);
      this.propeller = propeller;
    }

    const fire = keep(
      new MeshBasicMaterial({ color: '#ff7a1f', transparent: true, opacity: 0.82, depthWrite: false, toneMapped: false }),
    );
    const heart = keep(new MeshBasicMaterial({ color: '#ffe45c', transparent: true, depthWrite: false, toneMapped: false }));
    const cone = keep(new ConeGeometry(0.24, 1, 12, 1, true).rotateZ(Math.PI / 2).translate(-0.5, 0, 0));
    for (const [x, y, z] of EXHAUSTS) {
      const flame = new Mesh(cone, fire);
      const core = new Mesh(cone, heart);
      core.scale.set(0.55, 0.5, 0.5);
      flame.add(core);
      flame.position.set(x - 0.16, y + 0.08, z);
      flame.visible = false;
      this.chassis.add(flame);
      this.flames.push(flame);
    }

    this.toy = new Toy(models, key, TOY_HEIGHT, color);
    this.toy.root.position.set(-0.28, SEAT_UP, 0);
    this.chassis.add(this.toy.root);
    // A brawler is always on screen; a driver is behind most of the four cameras.
    // Half as big again as at rest, for arms thrown up at the finish.
    this.toy.root.updateMatrixWorld(true);
    this.toy.root.traverse((node) => {
      if (!(node instanceof SkinnedMesh)) return;
      node.computeBoundingSphere();
      node.boundingSphere!.radius *= 1.5;
      node.frustumCulled = true;
    });

    this.bubble = new Mesh(keep(new SphereGeometry(1.95, 30, 20)), keep(bubbleMaterial('#bfefff')));
    this.bubble.position.y = 0.95;
    this.bubble.visible = false;
    this.group.add(this.bubble);

    this.magnet = new Group();
    const horseshoe = new Mesh(
      keep(
        new Pile()
          .add(new TorusGeometry(0.42, 0.16, 10, 20, Math.PI), '#ee3b24', [0, 0, 0], [0, 0, -Math.PI / 2])
          .add(new CylinderGeometry(0.16, 0.16, 0.34, 12), '#ee3b24', [0.16, 0.42, 0], [0, 0, Math.PI / 2])
          .add(new CylinderGeometry(0.16, 0.16, 0.34, 12), '#ee3b24', [0.16, -0.42, 0], [0, 0, Math.PI / 2])
          .add(new CylinderGeometry(0.165, 0.165, 0.24, 12), '#f4f6fa', [0.42, 0.42, 0], [0, 0, Math.PI / 2])
          .add(new CylinderGeometry(0.165, 0.165, 0.24, 12), '#f4f6fa', [0.42, -0.42, 0], [0, 0, Math.PI / 2])
          .build(),
      ),
      paint,
    );
    horseshoe.rotation.x = Math.PI / 2;
    this.magnet.add(horseshoe);
    this.magnet.position.set(1.9, 0.8, 0);
    this.magnet.visible = false;
    this.group.add(this.magnet);

    const texture = tagTexture(label, color);
    this.tag = new Sprite(keep(new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false })));
    this.tag.scale.set(1.5, 0.94, 1);
    this.tag.position.y = 3;
    this.tag.renderOrder = 30;
    this.group.add(this.tag);
    this.group.add(this.chassis);
  }

  /** A push on the springs: landing, a bump, a boost. */
  kick(amount: number): void {
    this.dip.kick(amount);
  }

  /** Steer, lean, roll the wheels and move the driver. */
  animate(kart: Kart, time: number, dt: number, finished: boolean): void {
    const ease = (rate: number): number => 1 - Math.exp(-rate * dt);
    const slide = kart.drift;
    const steer = Math.max(-1, Math.min(1, kart.steer));
    // Karts roll out of a corner; a drift leans into it, which is what sells it.
    this.lean += ((slide !== 0 ? slide * 0.13 : -steer * 0.05 * Math.min(1, kart.speed / 12)) - this.lean) * ease(9);
    this.yaw += (slide * 0.34 - this.yaw) * ease(slide !== 0 ? 9 : 6);
    this.boost += ((kart.boost > 0 ? 1 : 0) - this.boost) * ease(10);
    const dip = this.dip.update(dt);

    const { chassis, wheels } = this;
    const hum = kart.speed > 1 ? Math.sin(time * 47 + kart.seat) * 0.008 : Math.sin(time * 31) * 0.012;
    chassis.position.y = Math.max(-0.2, dip) + hum;
    chassis.rotation.x = this.lean;
    chassis.rotation.z = this.boost * 0.07 + dip * 0.2;
    // Right is a smaller heading, and the group turns with the heading.
    const spinning = kart.spin > 0 ? (kart.spin / 75) * Math.PI * 4 : 0;
    this.group.children.forEach((child) => {
      if (child !== this.tag && child !== this.bubble) child.rotation.y = -this.yaw + spinning;
    });
    wheels.forEach(({ pivot }, i) => {
      // The pivots turn round the kart's middle with it, not each on its own.
      const [x, z] = [i < 2 ? FRONT : REAR, i % 2 ? TRACK : -TRACK];
      const turn = -this.yaw + spinning;
      pivot.position.x = x * Math.cos(turn) + z * Math.sin(turn);
      pivot.position.z = -x * Math.sin(turn) + z * Math.cos(turn);
    });
    this.rolled -= (kart.speed * dt) / 0.4;
    for (const { mesh, pivot, front } of wheels) {
      mesh.rotation.z = this.rolled;
      if (front) pivot.rotation.y -= (slide !== 0 ? -slide * 0.4 : steer * 0.42) * (kart.spin > 0 ? 0 : 1);
    }
    if (this.propeller) this.propeller.rotation.x = time * (6 + Math.abs(kart.speed));

    for (const [i, flame] of this.flames.entries()) {
      flame.visible = this.boost > 0.04;
      const flicker = 0.75 + Math.sin(time * 61 + i * 2) * 0.16 + Math.sin(time * 97 + i) * 0.1;
      flame.scale.set(this.boost * (0.9 + flicker * 0.7), 0.7 + this.boost * 0.5, 0.7 + this.boost * 0.5);
    }

    this.bubble.visible = kart.bubble > 0;
    if (this.bubble.visible) {
      const blink = kart.bubble < 90 && Math.floor(kart.bubble / 8) % 2 === 0;
      this.bubble.scale.setScalar((blink ? 0.94 : 1) + Math.sin(time * 5) * 0.02);
    }
    this.magnet.visible = kart.magnet > 0;
    this.magnet.position.y = 0.95 + Math.sin(time * 18) * 0.08;

    this.drive(kart, time, dt, finished, steer);

    // Untouchable: blinking, the way the genre says it.
    const visible = kart.respawnIn > 0 ? 0 : kart.safe > 0 && Math.floor(time * 12) % 2 === 0 ? 0.0001 : 1;
    this.shown = visible;
    this.chassis.visible = this.shown > 0.001;
    for (const { pivot } of wheels) pivot.visible = this.chassis.visible;
    this.tag.visible = this.tag.visible && kart.respawnIn === 0;
  }

  private drive(kart: Kart, time: number, dt: number, finished: boolean, steer: number): void {
    const { pose } = this;
    if (kart.spin > 0) {
      pose.set(DIZZY);
      pose[JOINT.headRoll] = Math.sin(time * 9) * 26;
    } else if (finished) {
      pose.set(CHEER);
      const wave = Math.sin(time * 9) * 14;
      pose[JOINT.armL] = pose[JOINT.armL]! + wave;
      pose[JOINT.armR] = pose[JOINT.armR]! - wave;
    } else {
      mix(DRIVE, kart.grounded ? LEAN_IN : LEAN_BACK, kart.grounded ? 0.35 + this.boost * -0.35 : 1, pose);
      if (this.boost > 0.05) mix(pose, LEAN_BACK, this.boost, pose);
      // Shoulders and head go into the corner; the hands turn the wheel.
      const into = kart.drift !== 0 ? kart.drift : steer * 0.7;
      pose[JOINT.spineRoll] = into * 13;
      pose[JOINT.headRoll] = into * 12;
      pose[JOINT.armL] = pose[JOINT.armL]! + into * 17;
      pose[JOINT.armR] = pose[JOINT.armR]! - into * 17;
    }
    pose[AT.stretch] = pose[AT.stretch]! * (1 + this.dip.at * 0.25);
    this.toy.pose(pose, { rate: 14, dt, yaw: 0, stand: false, squash: 1 });
  }

  dispose(): void {
    this.toy.dispose();
    for (const thing of this.trash) thing.dispose();
    this.tag.material.map?.dispose();
    this.group.removeFromParent();
  }
}
