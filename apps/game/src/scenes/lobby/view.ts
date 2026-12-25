import type { CanvasTexture} from 'three';
import { CylinderGeometry, Mesh, MeshBasicMaterial, PlaneGeometry, SphereGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { FighterKey } from '../games/brawl/types.js';
import { paint } from '../games/brawl/view/stage.js';
import type { Actor } from '../games/table/actor.js';
import { LOOKS } from '../games/table/room.js';
import { ToyWorld } from '../games/table/world.js';

/**
 * Who is here: everybody's toy on a school ruler, one centimetre each.
 *
 * The menu lies over the upper two thirds, so the ruler runs along the bottom.
 */

const SEATS = 10;
const GAP = 1.62;
const TOP = 0.3;
/** Before a toy that failed to download is asked for again. */
const RETRY_MS = 5000;
/** Metres of the row that must fit across the screen. */
const WIDTH = SEATS * GAP + 1.5;
const FOV = 26;

export interface Sitter {
  readonly id: number;
  readonly key: FighterKey;
  readonly color: string;
  readonly present: boolean;
}

interface Seated {
  readonly actor: Actor;
  readonly key: FighterKey;
  /** Metres above the ruler, and how fast it is coming down. */
  y: number;
  fall: number;
  hop: number;
}

export const seatX = (id: number): number => (id - 1 - (SEATS - 1) / 2) * GAP;

export class LobbyView {
  readonly world: ToyWorld;
  private readonly seated = new Map<number, Seated>();
  private readonly fetching = new Set<FighterKey>();
  private sinceDraw = 0;

  constructor(
    private readonly host: HTMLElement,
    /** A toy came down on the ruler. */
    private readonly onLand: () => void,
  ) {
    this.world = new ToyWorld(host, LOOKS.day);
  }

  async load(keys: readonly FighterKey[]): Promise<void> {
    const { world } = this;
    await world.load(keys);
    if (!world.ready) return;
    world.desk(0, 200);
    world.light(0, 1, 12);
    world.pile((pile) => {
      pile.add(new RoundedBoxGeometry(WIDTH + 0.7, TOP, 2.7, 3, 0.1), '#ffd34d', [0, TOP / 2, 0.1]);
      // Centimetres and millimetres along the front edge.
      for (let i = 0; i <= SEATS * 10; i++) {
        const long = i % 10 === 0 ? 0.42 : i % 5 === 0 ? 0.3 : 0.18;
        pile.add(new RoundedBoxGeometry(0.035, 0.012, long, 1, 0.004), '#24140f', [(i / 10 - SEATS / 2) * GAP, TOP + 0.002, 1.42 - long / 2]);
      }
      // What else is on the desk, behind the menu and at its edges.
      const stand = (x: number, z: number, height: number, radius: number, color: string): void => {
        pile.add(new CylinderGeometry(radius, radius, height, 28), color, [x, height / 2, z]);
      };
      stand(-12.4, -5, 3.4, 1.7, '#ee3b24');
      ['#3fb6ff', '#ffc61a', '#2ed573', '#a55eea'].forEach((color, i) => {
        pile.add(new CylinderGeometry(0.17, 0.17, 5, 6), color, [-13.2 + i * 0.6, 4, -5.3 + (i % 2) * 0.7], [0.1 - i * 0.06, 0, 0.18 - i * 0.12]);
      });
      ['#3742fa', '#ff8ad4', '#fff4dc', '#2ed573'].forEach((color, i) => {
        pile.add(new RoundedBoxGeometry(6.4 - i * 0.5, 0.8, 4.6, 2, 0.12), color, [12.8 - i * 0.2, 0.4 + i * 0.82, -5.5], [0, 0.12 - i * 0.13, 0]);
      });
      pile.add(new SphereGeometry(0.85, 24, 18), '#ff6b4a', [9.4, 0.85, -3.4]);
    });
    for (let id = 1; id <= SEATS; id++) {
      const label = new Mesh(new PlaneGeometry(0.5, 0.5), new MeshBasicMaterial({ map: numberTexture(id), transparent: true, depthWrite: false }));
      label.rotation.x = -Math.PI / 2;
      label.position.set(seatX(id), TOP + 0.012, 0.86);
      world.add(label);
      label.castShadow = false;
    }
    // The names are placed by this camera, before the first picture is drawn.
    this.aim(0);
    world.render(0);
  }

  /** Who should be sitting there now; toys come and go to match. */
  seat(sitters: readonly Sitter[]): void {
    const { world, seated } = this;
    if (!world.ready) return;
    const here = new Map(sitters.map((sitter) => [sitter.id, sitter]));
    for (const [id, toy] of seated) {
      const sitter = here.get(id);
      if (sitter?.key === toy.key && sitter.color === toy.actor.color) continue;
      this.puff(seatX(id));
      world.dismiss(toy.actor);
      seated.delete(id);
    }
    for (const { id, key, color, present } of sitters) {
      let toy = seated.get(id);
      if (!toy) {
        if (!world.portraits[key]) {
          this.fetch(key);
          continue;
        }
        const actor = world.cast(key, { color });
        actor.yaw = -90;
        actor.snap();
        actor.air = true;
        actor.act = 'fall';
        toy = { actor, key, y: 7, fall: 0, hop: 0 };
        seated.set(id, toy);
      }
      if (toy.y === 0) toy.actor.act = present ? 'idle' : 'dizzy';
    }
  }

  private fetch(key: FighterKey): void {
    if (this.fetching.has(key)) return;
    this.fetching.add(key);
    // seat() is called again all the time: it finds the toy, or after a failed
    // download asks for it once more, but not at once.
    this.world.fetch(key).then(
      () => this.fetching.delete(key),
      () => setTimeout(() => this.fetching.delete(key), RETRY_MS),
    );
  }

  /** Somebody pressed something: their toy answers. */
  greet(id: number): void {
    const toy = this.seated.get(id);
    if (!toy || toy.y > 0) return;
    toy.fall = 4.4;
    toy.y = 0.001;
    toy.actor.flash(0.25);
  }

  private puff(x: number): void {
    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * Math.PI * 2;
      this.world.effects.add({ shape: 'puff', x, y: TOP + 0.4, z: 0.2, vx: Math.cos(angle) * 2.4, vy: 0.8 + Math.sin(angle), vz: Math.sin(angle), size: 0.35, grow: 0.9, color: '#fff1dc', alpha: 0.75, life: 0.45, drag: 3 });
    }
  }

  draw(dt: number): void {
    const { world } = this;
    if (!world.ready) return;
    this.sinceDraw += dt;
    // Software cannot draw ten toys and run a game at once; a menu can wait.
    if (world.low && this.sinceDraw < 0.1) return;
    const step = Math.min(0.1, this.sinceDraw);
    this.sinceDraw = 0;
    for (const [id, toy] of this.seated) {
      if (toy.y > 0) {
        toy.fall -= 26 * step;
        toy.y = Math.max(0, toy.y + toy.fall * step);
        toy.actor.air = toy.y > 0;
        if (toy.y === 0) {
          toy.actor.kick(-Math.min(6, -toy.fall * 0.45));
          toy.actor.again('land');
          if (toy.fall < -8) this.puff(seatX(id));
          this.onLand();
        }
      }
      toy.actor.group.position.set(seatX(id), TOP + toy.y, 0.1);
    }
    this.aim(step);
    world.render(step);
  }

  private aim(step: number): void {
    const { world } = this;
    const aspect = Math.max(0.6, this.host.clientWidth / Math.max(1, this.host.clientHeight));
    const reach = WIDTH / 2 / (Math.tan((FOV / 2) * (Math.PI / 180)) * Math.min(aspect, 16 / 9));
    const drift = Math.sin(world.time * 0.18) * 0.5;
    // Aimed over their heads, which leaves the toys along the bottom edge.
    const height = 2 * reach * Math.tan((FOV / 2) * (Math.PI / 180));
    world.aim([drift, height * 0.66, reach], [0, height * 0.378, 0], 0, step, FOV);
  }

  /** Where the feet of a seat are on the screen, 0..1. */
  feet(id: number): { x: number; y: number } {
    return this.world.onScreen([seatX(id), TOP, 1.45]);
  }

  dispose(): void {
    this.seated.clear();
    this.world.dispose();
  }
}

function numberTexture(n: number): CanvasTexture {
  return paint(128, 128, (g) => {
    g.fillStyle = '#24140f';
    g.font = "900 84px 'Apple SD Gothic Neo', 'Pretendard', 'Malgun Gothic', sans-serif";
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(n), 64, 70);
  });
}
