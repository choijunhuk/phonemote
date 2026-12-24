import {
  BoxGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Track } from '../track.js';
import { Pile, dice } from './build.js';
import type { Theme } from './theme.js';

/**
 * What else is on the desk, seen from a toy's height.
 *
 * Each thing is built standing on y = 0 and dropped wherever the road leaves
 * room for it, so moving a corner in the track data moves the furniture too.
 */

interface Thing {
  /** Metres from its middle that nothing else may enter. */
  readonly radius: number;
  readonly height: number;
  readonly make: (pile: Pile, bright: Pile, roll: () => number, theme: Theme) => void;
}

const pick = <T>(list: readonly T[], roll: () => number): T => list[Math.floor(roll() * list.length)]!;

const mug: Thing = {
  radius: 13,
  height: 17,
  make: (pile, _bright, roll, theme) => {
    const color = pick(theme.clutter, roll);
    pile.add(new CylinderGeometry(8, 7.4, 16, 28, 1, true), color, [0, 8, 0]);
    pile.add(new CylinderGeometry(7.3, 7, 15.4, 28, 1, true), '#fff4dc', [0, 8.3, 0], [0, 0, 0], [-1, 1, 1]);
    pile.add(new TorusGeometry(7.7, 0.5, 8, 28), color, [0, 16, 0], [Math.PI / 2, 0, 0]);
    pile.add(new CylinderGeometry(7.2, 7.2, 0.3, 28), '#4a2413', [0, 13.8, 0]);
    pile.add(new TorusGeometry(4.4, 1.15, 10, 20), color, [9, 8.2, 0], [0, 0, 0], [1, 1.15, 1]);
    pile.add(new CylinderGeometry(7.45, 7.45, 1.4, 28), '#ffffff', [0, 5, 0], [0, 0, 0], [1.045, 1, 1.045]);
  },
};

const books: Thing = {
  radius: 13,
  height: 14,
  make: (pile, _bright, roll, theme) => {
    let y = 0;
    const count = 3 + Math.floor(roll() * 3);
    for (let i = 0; i < count; i++) {
      const w = 17 + roll() * 4;
      const d = 12 + roll() * 3;
      const h = 2.2 + roll() * 1.4;
      const turn = (roll() - 0.5) * 0.5;
      const color = pick(theme.clutter, roll);
      pile.add(new BoxGeometry(w, 0.4, d), color, [0, y + 0.2, 0], [0, turn, 0]);
      pile.add(new BoxGeometry(w, 0.4, d), color, [0, y + h - 0.2, 0], [0, turn, 0]);
      pile.add(new BoxGeometry(w - 0.7, h - 0.8, d - 0.7), '#fff6e4', [0, y + h / 2, 0], [0, turn, 0]);
      // The spine, along the edge that turns with the book.
      pile.add(
        new BoxGeometry(w, h, 0.5),
        color,
        [Math.sin(turn) * (d / 2), y + h / 2, Math.cos(turn) * (d / 2)],
        [0, turn, 0],
      );
      y += h;
    }
  },
};

const pencils: Thing = {
  radius: 9,
  height: 30,
  make: (pile, _bright, roll, theme) => {
    pile.add(new CylinderGeometry(6, 5.6, 15, 6, 1, true), pick(theme.clutter, roll), [0, 7.5, 0]);
    pile.add(new CylinderGeometry(5.6, 5.4, 14.6, 6, 1, true), '#2c2a33', [0, 7.6, 0], [0, 0, 0], [-1, 1, 1]);
    pile.add(new CylinderGeometry(5.6, 5.6, 0.4, 6), '#2c2a33', [0, 1, 0]);
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const lean = 0.12 + roll() * 0.1;
      const long = 21 + roll() * 6;
      const matrix = new Matrix4().compose(
        new Vector3(Math.cos(angle) * 2.6, 1, Math.sin(angle) * 2.6),
        new Quaternion().setFromAxisAngle(new Vector3(Math.sin(angle), 0, -Math.cos(angle)), lean),
        new Vector3(1, 1, 1),
      );
      const pencil = new Pile();
      const color = pick(theme.rail, roll);
      pencil.add(new CylinderGeometry(0.85, 0.85, long, 6), color, [0, long / 2, 0]);
      pencil.add(new CylinderGeometry(0.22, 0.85, 2.4, 6), '#f3cf9b', [0, long + 1.2, 0]);
      pencil.add(new ConeGeometry(0.24, 0.8, 6), '#2c2a33', [0, long + 2.8, 0]);
      pile.take(pencil, matrix);
    }
  },
};

const cactus: Thing = {
  radius: 9,
  height: 24,
  make: (pile, _bright, roll) => {
    pile.add(new CylinderGeometry(6.4, 4.6, 8, 20), '#d9663b', [0, 4, 0]);
    pile.add(new CylinderGeometry(6.9, 6.9, 1.8, 20), '#e87a4c', [0, 8, 0]);
    pile.add(new CylinderGeometry(6, 6, 0.4, 20), '#5a3422', [0, 8.9, 0]);
    pile.add(new CapsuleGeometry(3.3, 9, 6, 14), '#4fa561', [0, 15, 0]);
    const side = roll() > 0.5 ? 1 : -1;
    pile.add(new CapsuleGeometry(1.4, 3, 5, 10), '#58b06a', [side * 4.6, 16.4, 0]);
    pile.add(new CapsuleGeometry(1.2, 2, 5, 10), '#58b06a', [side * 3.4, 14, 0], [0, 0, Math.PI / 2]);
    pile.add(new IcosahedronGeometry(1.7, 1), '#ff7fb0', [0.6, 23, 0.4]);
    pile.add(new IcosahedronGeometry(1, 1), '#ffd23f', [0.6, 24, 0.4]);
  },
};

const notes: Thing = {
  radius: 8,
  height: 4,
  make: (pile, _bright, roll, theme) => {
    for (let i = 0; i < 7; i++) {
      pile.add(
        new BoxGeometry(10, 0.5, 10),
        i === 6 ? pick(theme.clutter, roll) : '#ffe67a',
        [0, 0.25 + i * 0.5, 0],
        [0, (roll() - 0.5) * 0.12, 0],
      );
    }
  },
};

const rubber: Thing = {
  radius: 7,
  height: 4,
  make: (pile, _bright, roll) => {
    const blue = roll() > 0.5 ? '#3f8be0' : '#ee3b24';
    pile.add(new RoundedBoxGeometry(10, 3.6, 5.4, 3, 0.7), '#fffaf0', [0, 1.8, 0]);
    pile.add(new BoxGeometry(6.4, 3.75, 5.55), blue, [-1.5, 1.8, 0]);
    pile.add(new BoxGeometry(0.7, 3.8, 5.6), '#1d1a22', [1.4, 1.8, 0]);
  },
};

const dicePair: Thing = {
  radius: 7,
  height: 6,
  make: (pile, _bright, roll) => {
    for (const [x, z, color] of [
      [-2.6, 0, '#fffaf0'],
      [3.4, 1.6, '#ee3b24'],
    ] as const) {
      const turn = roll() * 3;
      pile.add(new RoundedBoxGeometry(4.6, 4.6, 4.6, 3, 0.7), color, [x, 2.3, z], [0, turn, 0]);
      const dot = color === '#fffaf0' ? '#24140f' : '#ffffff';
      for (const [dx, dz] of [[-1.1, -1.1], [1.1, 1.1], [0, 0]] as const) {
        const c = Math.cos(turn);
        const s = Math.sin(turn);
        pile.add(new SphereGeometry(0.45, 8, 6), dot, [x + dx * c + dz * s, 4.55, z - dx * s + dz * c], [0, 0, 0], [1, 0.3, 1]);
      }
    }
  },
};

const tape: Thing = {
  radius: 8,
  height: 13,
  make: (pile, _bright, roll, theme) => {
    const color = pick(theme.clutter, roll);
    pile.add(new TorusGeometry(4.6, 1.6, 4, 28), color, [0, 6.2, 0], [0, 0, 0], [1, 1, 2]);
    pile.add(new CylinderGeometry(3.5, 3.5, 3.6, 24, 1, true), '#fff4dc', [0, 6.2, 0], [Math.PI / 2, 0, 0]);
  },
};

const can: Thing = {
  radius: 6,
  height: 16,
  make: (pile, _bright, roll, theme) => {
    const color = roll() > 0.4 ? '#e23b2e' : pick(theme.clutter, roll);
    pile.add(new CylinderGeometry(4.2, 4.2, 12.4, 24), color, [0, 7.2, 0]);
    pile.add(new CylinderGeometry(3.4, 4.2, 1.2, 24), '#cfd6e0', [0, 14, 0]);
    pile.add(new CylinderGeometry(4.2, 3.4, 1, 24), '#cfd6e0', [0, 0.5, 0]);
    pile.add(new CylinderGeometry(4.28, 4.28, 3, 24), '#fffaf0', [0, 7.6, 0]);
    pile.add(new TorusGeometry(0.8, 0.2, 6, 12), '#aab4c2', [0.8, 14.8, 0], [Math.PI / 2, 0, 0]);
  },
};

const calculator: Thing = {
  radius: 12,
  height: 5,
  make: (pile, bright, roll, theme) => {
    const body = theme.neon ? '#2a2848' : '#39405c';
    pile.add(new RoundedBoxGeometry(14, 3, 19, 3, 0.8), body, [0, 1.5, 0]);
    bright.add(new BoxGeometry(11, 0.4, 4), theme.neon ? '#7dffcf' : '#bfe8c8', [0, 3.05, -6]);
    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 4; column++) {
        const color = column === 3 ? '#ff8a3d' : '#f4efe4';
        pile.add(
          new RoundedBoxGeometry(2.3, 1, 2.3, 2, 0.35),
          roll() < 0.06 ? '#ee3b24' : color,
          [-4.2 + column * 2.8, 3.3, -1.6 + row * 2.9],
        );
      }
    }
  },
};

const keyboard: Thing = {
  radius: 25,
  height: 6,
  make: (pile, bright, roll, theme) => {
    pile.add(new RoundedBoxGeometry(46, 2.4, 19, 3, 0.8), theme.neon ? '#211f3d' : '#e9e2d3', [0, 1.4, 0], [0.06, 0, 0]);
    if (theme.neon) bright.add(new BoxGeometry(45, 0.5, 18), '#8b3fd6', [0, 2.5, 0], [0.06, 0, 0]);
    for (let row = 0; row < 5; row++) {
      let x = -21.4;
      const shift = [0, 0.8, 1.4, 2.2, 0][row]!;
      if (row === 4) {
        for (const [w, color] of [[4, ''], [4, ''], [20, '#fffaf0'], [4, ''], [4, ''], [4, '']] as const) {
          pile.add(new RoundedBoxGeometry(w, 2, 3, 2, 0.4), color || '#b7bfd4', [x + w / 2, 3.6 - row * 0.2, 7.2]);
          x += w + 0.45;
        }
        continue;
      }
      while (x + shift < 20.5) {
        const hot = roll() < 0.07;
        pile.add(
          new RoundedBoxGeometry(2.9, 2, 2.9, 2, 0.4),
          hot ? pick(theme.clutter, roll) : theme.neon ? '#4a4678' : '#fffaf0',
          [x + shift + 1.45, 3.9 - row * 0.2, -6.4 + row * 3.4],
        );
        x += 3.3;
      }
    }
  },
};

const lamp: Thing = {
  radius: 14,
  height: 60,
  make: (pile, bright, _roll, theme) => {
    const metal = theme.neon ? '#e6a92e' : '#ff6b4a';
    pile.add(new CylinderGeometry(9, 10, 2.4, 28), metal, [0, 1.2, 0]);
    pile.add(new CylinderGeometry(0.9, 0.9, 32, 10), '#cfd6e0', [-3, 17, 0], [0, 0, 0.2]);
    pile.add(new SphereGeometry(1.8, 14, 10), metal, [-6.2, 33, 0]);
    pile.add(new CylinderGeometry(0.9, 0.9, 28, 10), '#cfd6e0', [3.6, 42.5, 0], [0, 0, -0.8]);
    pile.add(new SphereGeometry(1.6, 14, 10), metal, [13.6, 52, 0]);
    pile.add(new ConeGeometry(8.4, 10, 28, 1, true), metal, [16.6, 49, 0], [0, 0, 0.35]);
    pile.add(new ConeGeometry(8.1, 9.6, 28, 1, true), '#fff4dc', [16.6, 48.9, 0], [0, 0, 0.35], [-1, 1, 1]);
    bright.add(new SphereGeometry(3.6, 18, 12), '#fff0b8', [17.6, 46, 0]);
  },
};

const clock: Thing = {
  radius: 9,
  height: 18,
  make: (pile, bright, roll, theme) => {
    const color = pick(theme.clutter, roll);
    pile.add(new CylinderGeometry(7, 7, 4, 32), color, [0, 8.6, 0], [Math.PI / 2, 0, 0]);
    (theme.neon ? bright : pile).add(new CylinderGeometry(6, 6, 4.2, 32), theme.neon ? '#ffe9b0' : '#fffaf0', [0, 8.6, 0], [Math.PI / 2, 0, 0]);
    pile.add(new BoxGeometry(0.6, 4.4, 4.6), '#24140f', [0, 10.4, 0]);
    pile.add(new BoxGeometry(3.4, 0.6, 4.6), '#24140f', [1.4, 8.6, 0]);
    for (const side of [-1, 1]) {
      pile.add(new SphereGeometry(2.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#e6b93a', [side * 4.4, 14.4, 0], [0, 0, -side * 0.6]);
      pile.add(new CylinderGeometry(0.6, 0.5, 3.6, 8), '#e6b93a', [side * 4.4, 1.5, 0], [0, 0, side * 0.4]);
    }
  },
};

const pins: Thing = {
  radius: 5,
  height: 5,
  make: (pile, _bright, roll, theme) => {
    for (let i = 0; i < 3; i++) {
      const angle = roll() * Math.PI * 2;
      const [x, z] = [Math.cos(angle) * 2.6 * i, Math.sin(angle) * 2.6 * i];
      const color = pick(theme.clutter, roll);
      pile.add(new CylinderGeometry(1.5, 1.8, 0.7, 16), color, [x, 1.6, z]);
      pile.add(new CylinderGeometry(0.8, 1, 2.2, 14), color, [x, 2.9, z]);
      pile.add(new CylinderGeometry(1.4, 1.2, 0.7, 16), color, [x, 4.2, z]);
      pile.add(new CylinderGeometry(0.1, 0.02, 1.6, 6), '#cfd6e0', [x, 0.8, z]);
    }
  },
};

const ORDINARY = [mug, books, pencils, cactus, notes, rubber, dicePair, tape, can, calculator, clock, pins, books, can];

/** A monitor: too big to be anywhere but at the back of the desk. */
function monitor(pile: Pile, bright: Pile, theme: Theme): void {
  pile.add(new RoundedBoxGeometry(168, 96, 5, 3, 2), theme.neon ? '#15142a' : '#2c2f3c', [0, 74, 0]);
  bright.add(new BoxGeometry(160, 87, 0.6), theme.neon ? '#16234d' : '#2f6fae', [0, 75, 2.6]);
  pile.add(new BoxGeometry(16, 34, 5), '#8d95a6', [0, 16, -4]);
  pile.add(new CylinderGeometry(32, 34, 2.4, 40), '#8d95a6', [0, 1.2, 0]);
  // A window full of code, and an afternoon that is not going to finish it.
  bright.add(new BoxGeometry(148, 5, 0.3), theme.neon ? '#26346b' : '#5b97cf', [0, 114, 3]);
  const inks = theme.neon ? ['#ff5fa8', '#5fd0ff', '#ffd23f', '#7dffcf'] : ['#fff4dc', '#ffd23f', '#bfe9ff', '#ff9d8a'];
  const roll = dice(11);
  for (let row = 0; row < 11; row++) {
    let x = -70 + Math.floor(roll() * 4) * 7;
    const words = 2 + Math.floor(roll() * 5);
    for (let i = 0; i < words && x < 60; i++) {
      const long = 6 + roll() * 18;
      bright.add(new BoxGeometry(long, 2.6, 0.3), pick(inks, roll), [x + long / 2, 106 - row * 6.4, 3]);
      x += long + 3;
    }
  }
}

/** `sparse` leaves the small things out, for a machine that draws in software. */
export function scatter(track: Track, theme: Theme, pile: Pile, bright: Pile, ground: number, sparse: boolean): void {
  const roll = dice(theme.neon ? 90210 : 4242);
  const samples = track.samples.filter((_, i) => i % 3 === 0);
  let [left, right, near, far] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { x, z } of samples) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    near = Math.min(near, z);
    far = Math.max(far, z);
  }
  const placed: Array<{ x: number; z: number; radius: number }> = [];
  const fits = (x: number, z: number, thing: Thing): boolean =>
    samples.every((sample) => {
      const gap = Math.hypot(sample.x - x, sample.z - z) - thing.radius - sample.width / 2;
      // Low things may lie under a high road.
      return gap > 3 || (thing.height + ground < sample.y - 2.5 && gap > -thing.radius);
    }) && placed.every((other) => Math.hypot(other.x - x, other.z - z) > other.radius + thing.radius + 1);

  const drop = (thing: Thing, x: number, z: number, turn: number): void => {
    placed.push({ x, z, radius: thing.radius });
    const matrix = new Matrix4().compose(
      new Vector3(x, ground, z),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn),
      new Vector3(1, 1, 1),
    );
    const solid = new Pile();
    const light = new Pile();
    thing.make(solid, light, roll, theme);
    pile.take(solid, matrix);
    bright.take(light, matrix);
  };

  // The big pieces first, while there is still room.
  const place = (thing: Thing, tries: number, margin: number): void => {
    for (let i = 0; i < tries; i++) {
      const x = left - margin + roll() * (right - left + margin * 2);
      const z = near - margin + roll() * (far - near + margin * 2);
      if (!fits(x, z, thing)) continue;
      drop(thing, x, z, roll() * Math.PI * 2);
      return;
    }
  };
  if (!sparse) place(keyboard, 400, 30);
  place(lamp, 200, 20);
  place(lamp, 200, 20);
  for (let i = 0; i < (sparse ? 16 : 58); i++) place(ORDINARY[i % ORDINARY.length]!, 24, i % 3 === 0 ? 8 : 42);

  const screen = new Pile();
  const lit = new Pile();
  monitor(screen, lit, theme);
  const back = new Matrix4().makeTranslation((left + right) / 2, ground, near - 95);
  pile.take(screen, back);
  bright.take(lit, back);
}
