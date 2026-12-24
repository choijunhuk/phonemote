import {
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { ToyWorld } from '../table/world.js';

/**
 * The caller: an owl figurine taller than anybody, standing on two books past
 * the finish. Its front is one huge face and its back is a dark coat with a
 * wind-up key, so which way it is turned reads from the far end of a sofa.
 * Built facing +z. The head turns ahead of the body: that is the warning.
 */
export class Owl {
  readonly group = new Group();
  private readonly body = new Group();
  private readonly head = new Group();
  private readonly lids = new Group();
  private readonly glare = new Group();
  private readonly key = new Group();
  private bodyAt = Math.PI;
  private headAt = Math.PI;
  private squash = 0;
  private speed = 0;
  private time = 0;

  constructor(private readonly world: ToyWorld) {
    const { group, body, head } = this;
    world.add(group);
    const paint = (into: Group, draw: Parameters<ToyWorld['pile']>[0]): void => {
      into.add(world.pile(draw));
    };

    paint(group, (p) => {
      p.add(new RoundedBoxGeometry(5.6, 0.62, 4.2, 3, 0.18), '#ee5a3b', [0, 0.31, 0], [0, 0.08, 0]);
      p.add(new RoundedBoxGeometry(5.3, 0.4, 3.9, 2, 0.08), '#fff4dc', [0.16, 0.31, 0.06], [0, 0.08, 0]);
      p.add(new RoundedBoxGeometry(4.8, 0.58, 3.7, 3, 0.16), '#2f86d6', [-0.1, 0.92, 0], [0, -0.12, 0]);
      p.add(new RoundedBoxGeometry(4.5, 0.36, 3.4, 2, 0.08), '#fff4dc', [0.04, 0.92, 0.1], [0, -0.12, 0]);
    });
    group.add(body);
    body.position.y = 1.2;
    body.add(head);
    head.position.y = 3.2;

    paint(body, (p) => {
      p.add(new SphereGeometry(1.65, 24, 18), '#7b4fb0', [0, 1.75, 0], [0, 0, 0], [1, 1.12, 0.94]);
      // Belly in front only; a darker coat and tail behind.
      p.add(new SphereGeometry(1.2, 20, 14), '#ffe8bd', [0, 1.5, 0.72], [0, 0, 0], [0.98, 1.12, 0.62]);
      for (let row = 0; row < 3; row++) {
        for (let i = -1; i <= 1; i++) {
          p.add(new SphereGeometry(0.2, 8, 6), '#f0b45c', [i * 0.52 + (row % 2) * 0.18 - 0.09, 2.1 - row * 0.52, 1.44 - row * 0.02], [0, 0, 0], [1, 0.55, 0.3]);
        }
      }
      p.add(new SphereGeometry(1.4, 20, 14), '#4b2a78', [0, 1.8, -0.42], [0, 0, 0], [1.02, 1.14, 0.84]);
      p.add(new ConeGeometry(0.9, 1.7, 4), '#3a1f60', [0, 0.55, -1.4], [-2.35, 0, 0], [1.2, 1, 0.45]);
      for (const side of [-1, 1]) {
        p.add(new SphereGeometry(0.62, 14, 10), '#5a3590', [side * 1.55, 1.65, -0.06], [0, 0, side * 0.3], [0.55, 1.75, 0.95]);
        for (const toe of [-1, 0, 1]) p.add(new SphereGeometry(0.2, 10, 8), '#ff9f1c', [side * 0.66 + toe * 0.25, 0.1, 1.2], [0, 0, 0], [0.8, 0.6, 1.6]);
      }
    });

    paint(this.key, (p) => {
      p.add(new CylinderGeometry(0.16, 0.16, 0.9, 10), '#ffc61a', [0, 0, -0.35], [Math.PI / 2, 0, 0]);
      // Two open loops, not discs: discs on a back read as a second pair of eyes.
      for (const side of [-1, 1]) p.add(new TorusGeometry(0.42, 0.13, 8, 20), '#ffc61a', [side * 0.5, 0, -0.85], [0, 0, 0], [1.15, 0.85, 1]);
    });
    this.key.position.set(0, 1.7, -1.55);
    this.key.scale.setScalar(0.72);
    body.add(this.key);

    paint(head, (p) => {
      p.add(new SphereGeometry(1.45, 24, 18), '#7b4fb0', [0, 0.6, 0], [0, 0, 0], [1.1, 0.94, 0.95]);
      p.add(new SphereGeometry(1.32, 20, 14), '#4b2a78', [0, 0.66, -0.3], [0, 0, 0], [1.14, 0.96, 0.86]);
      for (const side of [-1, 1]) {
        p.add(new ConeGeometry(0.42, 1.15, 10), '#4b2a78', [side * 1.05, 1.85, 0], [0, 0, -side * 0.5]);
        p.add(new SphereGeometry(0.72, 18, 12), '#ffe8bd', [side * 0.62, 0.68, 0.92], [0, 0, 0], [1, 1, 0.55]);
        p.add(new SphereGeometry(0.5, 18, 12), '#ffffff', [side * 0.62, 0.7, 1.22], [0, 0, 0], [1, 1, 0.4]);
        p.add(new SphereGeometry(0.25, 14, 10), '#24140f', [side * 0.55, 0.68, 1.44], [0, 0, 0], [1, 1, 0.45]);
        p.add(new SphereGeometry(0.08, 8, 6), '#ffffff', [side * 0.5, 0.79, 1.55]);
      }
      p.add(new ConeGeometry(0.3, 0.7, 8), '#ff9f1c', [0, 0.18, 1.45], [2.75, 0, 0], [1.1, 1, 0.8]);
      // Feathers on the back of the head, so turned away is never a blank ball.
      for (let i = -1; i <= 1; i++) p.add(new ConeGeometry(0.22, 0.8, 8), '#9a6cd0', [i * 0.55, 0.9 - Math.abs(i) * 0.2, -1.42], [Math.PI + 0.35, 0, 0], [1, 1, 0.4]);
    });

    // Shut happy eyes while its back is turned or it is singing.
    paint(this.lids, (p) => {
      for (const side of [-1, 1]) {
        p.add(new SphereGeometry(0.53, 18, 12), '#9a6cd0', [side * 0.62, 0.7, 1.26], [0, 0, 0], [1, 1, 0.5]);
        p.add(new RoundedBoxGeometry(0.66, 0.1, 0.1, 1, 0.04), '#24140f', [side * 0.62, 0.62, 1.54], [0, 0, side * 0.12]);
      }
    });
    head.add(this.lids);

    // Red rings and heavy brows while it looks.
    const red = new MeshBasicMaterial({ color: '#ff2a2a', toneMapped: false });
    for (const side of [-1, 1]) {
      const ring = new Mesh(new CircleGeometry(0.36, 24), red);
      ring.position.set(side * 0.6, 0.69, 1.43);
      const dot = new Mesh(new CircleGeometry(0.13, 16), new MeshBasicMaterial({ color: '#ffec6e', toneMapped: false }));
      dot.position.set(side * 0.57, 0.69, 1.58);
      const brow = new Mesh(new RoundedBoxGeometry(0.95, 0.2, 0.2, 1, 0.08), new MeshBasicMaterial({ color: '#24140f' }));
      brow.position.set(side * 0.62, 1.24, 1.42);
      brow.rotation.z = side * 0.42;
      this.glare.add(ring, dot, brow);
    }
    head.add(this.glare);
    this.glare.visible = false;
  }

  /** Where the eyes are, for whatever it shoots from them. */
  get eyes(): [number, number, number] {
    const { x, z } = this.group.position;
    const s = this.group.scale.x;
    return [x, (1.2 + 3.2 + 0.7) * s, z + 1.6 * s];
  }

  /** A hop: the moment it has turned round. */
  stomp(): void {
    this.speed = -3.2;
    const { x, z } = this.group.position;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.world.effects.add({ shape: 'puff', x: x + Math.cos(a) * 1.8, y: 1.3, z: z + Math.sin(a) * 1.4, vx: Math.cos(a) * 3, vz: Math.sin(a) * 2, size: 0.8, grow: 1.6, color: '#fff4dc', life: 0.5, drag: 3 });
    }
  }

  /** `looking` turns it round; `alarmed` is the quarter second before it looks. */
  update(dt: number, looking: boolean, alarmed: boolean): void {
    this.time += dt;
    const target = looking || alarmed ? 0 : Math.PI;
    this.headAt += (target - this.headAt) * (1 - Math.exp(-(looking || alarmed ? 16 : 7) * dt));
    this.bodyAt += (target - this.bodyAt) * (1 - Math.exp(-(looking ? 22 : alarmed ? 5 : 5) * dt));
    this.body.rotation.y = this.bodyAt;
    this.head.rotation.y = this.headAt - this.bodyAt;
    this.speed += (-this.squash * 260 - this.speed * 14) * Math.min(dt, 1 / 30);
    this.squash += this.speed * Math.min(dt, 1 / 30);
    // Turned away it sways to its own song; looking, it is dead still.
    const hum = looking || alarmed ? 0 : Math.sin(this.time * 5);
    this.body.rotation.z = hum * 0.07;
    this.head.rotation.z = hum * -0.05 + (alarmed ? 0.16 : 0);
    this.body.scale.set(1 - this.squash * 0.5, 1 + this.squash + (alarmed ? 0.07 : 0), 1 - this.squash * 0.5);
    this.key.rotation.z += dt * (looking || alarmed ? 0 : 3.4);
    this.lids.visible = !looking && !alarmed;
    this.glare.visible = looking;
  }
}
