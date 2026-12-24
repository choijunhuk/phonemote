import {
  BackSide,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type CanvasTexture,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { paint } from '../../brawl/view/stage.js';
import { inStretch, sampleAt, wrapAngle, type Sample, type Track } from '../track.js';
import type { ItemBox } from '../types.js';
import { Pile, pointOn, sweep, type RailPoint } from './build.js';
import { scatter } from './clutter.js';
import type { Theme } from './theme.js';

/**
 * A course, drawn from the same samples the rules drive on: the road, its rails,
 * everything lying on it, and the desk underneath.
 */

/** The desk lies this far below the lowest road, so the whole track is raised. */
export const GROUND = -9;
const KERB = 0.55;
const THICK = 0.55;
const RAIL_UP = 0.62;
const RAIL_RADIUS = 0.36;
const PENCIL = 6;
/** Metres along the side of one tile of scenery. */
const TILE = 70;
const RAMP = { length: 5, height: 1.25 } as const;
const FONT = "'Apple SD Gothic Neo', 'Pretendard', 'Malgun Gothic', sans-serif";

export interface Course {
  readonly group: Group;
  readonly track: Track;
  /** How far the ground is above the rules' height here: banking, and ramps. */
  lift(sample: Sample, at: number, offset: number): number;
  update(time: number, boxes: readonly ItemBox[] | null, lights: number): void;
  dispose(): void;
}

export function buildCourse(track: Track, theme: Theme, low: boolean): Course {
  const { def } = track;
  const group = new Group();
  const trash: Array<BufferGeometry | Material | CanvasTexture> = [];
  const keep = <T extends BufferGeometry | Material | CanvasTexture>(thing: T): T => {
    trash.push(thing);
    return thing;
  };
  const mesh = (geometry: BufferGeometry, material: Material, shadow = true): Mesh => {
    const made = new Mesh(keep(geometry), material);
    made.receiveShadow = shadow;
    group.add(made);
    return made;
  };

  const inGap = (sample: Sample): boolean => def.gaps.some((gap) => inStretch(sample.at, gap.from, gap.to));
  const isOpen = (sample: Sample, side: -1 | 1): boolean =>
    def.open.some((open) => open.side === side && inStretch(sample.at, open.from, open.to));
  const metres = (at: number): number => (at * track.length) / track.step;

  // ---- the road -----------------------------------------------------------
  const asphalt = keep(roadTexture(theme));
  const road = keep(
    new MeshStandardMaterial({
      map: asphalt,
      roughness: theme.neon ? 0.35 : 0.85,
      metalness: 0,
      ...(theme.neon ? { emissive: '#ffffff', emissiveMap: keep(glowTexture(theme)), emissiveIntensity: 1.1 } : {}),
    }),
  );
  mesh(
    sweep(track, {
      section: (sample) => {
        if (inGap(sample)) return null;
        const half = sample.width / 2 + KERB;
        return [
          { offset: -half, up: 0 },
          { offset: 0, up: 0 },
          { offset: half, up: 0 },
        ];
      },
    }),
    road,
  );
  const slab = mesh(
    sweep(track, {
      section: (sample) => {
        if (inGap(sample)) return null;
        const half = sample.width / 2 + KERB;
        return [
          { offset: half, up: 0 },
          { offset: half, up: -THICK },
          { offset: -half, up: -THICK },
          { offset: -half, up: 0 },
        ];
      },
    }),
    keep(new MeshStandardMaterial({ color: theme.slab, roughness: 0.8, side: DoubleSide })),
  );
  slab.castShadow = true;

  // ---- rails --------------------------------------------------------------
  const noRail = (sample: Sample, side: -1 | 1): boolean => inGap(sample) || isOpen(sample, side);
  const railOffset = (sample: Sample, side: -1 | 1): number => side * (sample.width / 2 + KERB + 0.1);
  if (theme.neon) {
    const tube = keep(new MeshBasicMaterial({ vertexColors: true, color: new Color(1.7, 1.7, 1.7) }));
    for (const side of [-1, 1] as const) {
      const strip = sweep(track, {
        painted: true,
        section: (sample, index) => {
          if (noRail(sample, side)) return null;
          const color = theme.rail[(Math.floor((index * track.step) / 24) + (side > 0 ? 2 : 0)) % theme.rail.length]!;
          return Array.from({ length: 7 }, (_, j): RailPoint => {
            // Clockwise from the left, as sweep() wants.
            const turn = Math.PI - (j / 6) * Math.PI * 2;
            return { offset: railOffset(sample, side) + Math.cos(turn) * 0.2, up: RAIL_UP + Math.sin(turn) * 0.2, color };
          });
        },
      });
      mesh(strip, tube);
    }
  }

  // ---- everything painted by vertex: posts, pillars, arch, clutter --------
  const pile = new Pile();
  const bright = new Pile();
  posts(track, theme, pile, noRail);
  if (!theme.neon) pencilRails(track, theme, pile, noRail, low);
  pillars(track, theme, pile, inGap);
  scatter(track, theme, pile, bright, GROUND, low);
  const bulbs = arch(track, theme, pile);
  const painted = keep(new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, envMapIntensity: 1 }));
  for (const tile of pile.tiles(TILE)) mesh(tile, painted).castShadow = true;
  const shining = keep(new MeshBasicMaterial({ vertexColors: true, color: new Color(1.5, 1.5, 1.5) }));
  for (const tile of bright.tiles(TILE)) mesh(tile, shining, false);

  // The banner over the start line, and the lights that count down.
  const first = sampleAt(track, 0);
  const banner = new Mesh(
    keep(new PlaneGeometry(first.width + 1.4, 1.9)),
    keep(new MeshStandardMaterial({ map: keep(bannerTexture(theme)), side: DoubleSide, roughness: 0.7 })),
  );
  pointOn(first, 0, 7.05, banner.position);
  banner.rotation.y = first.heading + Math.PI;
  group.add(banner);
  const bulbOff = new Color('#3a2320');
  const bulbOn = [new Color('#ff3b2f').multiplyScalar(2), new Color('#ff3b2f').multiplyScalar(2), new Color('#ff3b2f').multiplyScalar(2)];
  const bulbGo = new Color('#37e06a').multiplyScalar(2);
  const bulbMeshes = bulbs.map((at) => {
    const bulb = new Mesh(keep(new SphereGeometry(0.42, 16, 12)), keep(new MeshBasicMaterial({ color: bulbOff })));
    bulb.position.copy(at);
    group.add(bulb);
    return bulb;
  });

  // ---- paint on the road --------------------------------------------------
  const line = new Mesh(
    keep(patch(track, 0, 1.4, 0, first.width, 0.03)),
    keep(new MeshStandardMaterial({ map: keep(checkerTexture()), roughness: 0.8 })),
  );
  line.receiveShadow = true;
  group.add(line);

  const chevrons = keep(
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      uniforms: { time: { value: 0 } },
      vertexShader: `varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform float time;
        varying vec2 at;
        void main() {
          float v = at.y * 2.6 - abs(at.x - 0.5) * 1.5 - time * 2.4;
          float arrow = smoothstep(0.42, 0.5, fract(v)) * smoothstep(1.0, 0.92, fract(v));
          float edge = smoothstep(0.0, 0.05, at.x) * smoothstep(1.0, 0.95, at.x) * smoothstep(0.0, 0.05, at.y) * smoothstep(1.0, 0.95, at.y);
          vec3 color = mix(vec3(0.02, 0.32, 0.62), vec3(0.35, 1.0, 0.95), arrow);
          gl_FragColor = vec4(color, edge * (0.82 + arrow * 0.18));
          #include <colorspace_fragment>
        }`,
    }),
  );
  for (const pad of def.pads) {
    const index = Math.round(metres(pad.at));
    const offset = pad.side * (sampleAt(track, index).width / 2 - 1.2);
    group.add(new Mesh(keep(patch(track, index, 5, offset, 3.2, 0.05)), chevrons));
  }

  // A ruler, propped up: the ramp.
  for (const ramp of def.ramps) {
    const end = Math.floor(metres(ramp.at));
    const from = end - Math.round(RAMP.length / track.step);
    const wedge = sweep(track, {
      from,
      to: end,
      repeat: RAMP.length,
      section: (sample, index) => {
        const up = ((index - from) / (end - from)) * RAMP.height + 0.04;
        const half = sample.width / 2 - 0.2;
        return [
          { offset: -half, up },
          { offset: half, up },
        ];
      },
    });
    mesh(wedge, keep(new MeshStandardMaterial({ map: keep(rulerTexture()), roughness: 0.5, side: DoubleSide })));
    // Its underside, for whoever looks back at it.
    const lip = sweep(track, {
      from: end,
      to: end + 1,
      section: (sample, index) =>
        index === end
          ? [
              { offset: -sample.width / 2 + 0.2, up: RAMP.height },
              { offset: sample.width / 2 - 0.2, up: RAMP.height },
            ]
          : [
              { offset: -sample.width / 2 + 0.2, up: 0 },
              { offset: sample.width / 2 - 0.2, up: 0 },
            ],
    });
    mesh(lip, keep(new MeshStandardMaterial({ color: '#d99a1c', roughness: 0.6, side: DoubleSide })));
  }

  // Arrows on sticky notes round the outside of every sharp corner.
  const signs = cornerSigns(track, noRail);
  if (signs.length > 0) {
    const note = keep(new PlaneGeometry(2.3, 2.3));
    for (const side of [-1, 1] as const) {
      const mine = signs.filter((sign) => sign.side === side);
      if (mine.length === 0) continue;
      const texture = keep(arrowTexture(side > 0 ? -1 : 1, theme));
      const boards = new InstancedMesh(
        note,
        keep(
          theme.neon
            ? new MeshBasicMaterial({ map: texture, side: DoubleSide, color: new Color(1.3, 1.3, 1.3) })
            : new MeshStandardMaterial({ map: texture, side: DoubleSide, roughness: 0.8 }),
        ),
        mine.length,
      );
      mine.forEach((sign, i) => boards.setMatrixAt(i, sign.matrix));
      boards.castShadow = true;
      group.add(boards);
    }
  }

  // ---- item boxes ---------------------------------------------------------
  const boxCount = def.itemRows.length * 4;
  // Every crate is drawn wherever the camera looks, so on a slow machine they are plain boxes.
  const crate = keep(low ? new BoxGeometry(1.35, 1.35, 1.35) : new RoundedBoxGeometry(1.35, 1.35, 1.35, 3, 0.16));
  const crates = new InstancedMesh(
    crate,
    keep(
      new MeshStandardMaterial({
        map: keep(crateTexture()),
        emissive: '#ffffff',
        emissiveMap: keep(crateTexture()),
        emissiveIntensity: theme.neon ? 0.75 : 0.28,
        roughness: 0.4,
      }),
    ),
    boxCount,
  );
  crates.castShadow = true;
  crates.frustumCulled = false;
  group.add(crates);
  const shown = new Float32Array(boxCount).fill(1);

  // ---- the desk and the room ----------------------------------------------
  const wood = keep(woodTexture(theme));
  wood.wrapS = wood.wrapT = RepeatWrapping;
  wood.repeat.set(9, 9);
  const desk = mesh(
    new PlaneGeometry(1100, 1100),
    keep(new MeshStandardMaterial({ map: wood, roughness: 0.6, envMapIntensity: 0.6 })),
  );
  desk.rotation.x = -Math.PI / 2;
  desk.position.y = GROUND;
  const room = new Mesh(keep(new SphereGeometry(560, 40, 24)), keep(roomMaterial(theme)));
  room.renderOrder = -10;
  group.add(room);

  const matrix = new Matrix4();
  const spot = new Vector3();
  const spin = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const size = new Vector3();
  let last = 0;

  return {
    group,
    track,
    lift(sample, at, offset) {
      let height = -offset * Math.tan(sample.bank);
      for (const ramp of def.ramps) {
        const before = (((ramp.at - at + 1.5) % 1) - 0.5) * track.length;
        if (before >= 0 && before < RAMP.length) height += (1 - before / RAMP.length) * RAMP.height;
      }
      return height;
    },
    update(time, boxes, lights) {
      chevrons.uniforms['time']!.value = time % 1000;
      const dt = Math.min(0.1, Math.max(0, time - last));
      last = time;
      for (let i = 0; i < boxCount; i++) {
        const box = boxes?.[i];
        const row = def.itemRows[Math.floor(i / 4)]!;
        const sample = sampleAt(track, metres(row));
        const offset = [-0.3, -0.1, 0.1, 0.3][i % 4]! * sample.width;
        const want = box && box.gone > 0 ? 0 : 1;
        shown[i]! += (want - shown[i]!) * Math.min(1, dt * (want ? 7 : 30));
        pointOn(sample, offset, 1.35 + Math.sin(time * 2.2 + i) * 0.16, spot);
        spin.setFromAxisAngle(up, time * 1.3 + i * 0.7);
        size.setScalar(Math.max(0.0001, shown[i]!));
        crates.setMatrixAt(i, matrix.compose(spot, spin, size));
      }
      crates.instanceMatrix.needsUpdate = true;
      bulbMeshes.forEach((bulb, i) => {
        const on = lights >= 4 ? bulbGo : i < lights ? bulbOn[i]! : bulbOff;
        bulb.material.color.copy(on);
      });
    },
    dispose() {
      for (const thing of trash) thing.dispose();
      group.traverse((node) => {
        if (node instanceof InstancedMesh) node.dispose();
      });
      group.removeFromParent();
    },
  };
}

/**
 * By day the rails are pencils, laid end to end. Each is straight, so they are
 * short enough to follow a corner.
 */
function pencilRails(
  track: Track,
  theme: Theme,
  pile: Pile,
  none: (sample: Sample, side: -1 | 1) => boolean,
  low: boolean,
): void {
  const round = low ? 6 : 10;
  const stride = Math.max(2, Math.round(PENCIL / track.step));
  const [from, to] = [new Vector3(), new Vector3()];
  const along = new Vector3();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < track.samples.length; i += stride) {
    const [first, last] = [sampleAt(track, i), sampleAt(track, i + stride)];
    for (const side of [-1, 1] as const) {
      if (none(first, side) || none(last, side)) continue;
      pointOn(first, side * (first.width / 2 + KERB + 0.1), RAIL_UP, from);
      pointOn(last, side * (last.width / 2 + KERB + 0.1), RAIL_UP, to);
      const long = along.subVectors(to, from).length();
      turn.setFromUnitVectors(up, along.normalize());
      const color = theme.rail[(i / stride + (side > 0 ? 2 : 0)) % theme.rail.length]!;
      const pencil = new Pile();
      const part = (top: number, bottom: number, start: number, end: number, sides: number, paintIt: string): void => {
        pencil.add(new CylinderGeometry(top, bottom, end - start, sides), paintIt, [0, (start + end) / 2, 0]);
      };
      part(RAIL_RADIUS * 0.92, RAIL_RADIUS * 0.84, 0, 0.42, round, '#ff8fa6');
      part(RAIL_RADIUS * 0.98, RAIL_RADIUS * 0.98, 0.42, 0.95, round, '#cfd6e0');
      part(RAIL_RADIUS, RAIL_RADIUS, 0.95, long - 0.95, 6, color);
      part(RAIL_RADIUS * 0.32, RAIL_RADIUS, long - 0.95, long - 0.3, 6, '#f3cf9b');
      part(0.02, RAIL_RADIUS * 0.32, long - 0.3, long, 6, '#2c2a33');
      pile.take(pencil, new Matrix4().compose(from, turn, new Vector3(1, 1, 1)));
    }
  }
}

/** Little feet that hold the rails up. */
function posts(track: Track, theme: Theme, pile: Pile, none: (sample: Sample, side: -1 | 1) => boolean): void {
  const at = new Vector3();
  for (let i = 0; i < track.samples.length; i += 6) {
    const sample = sampleAt(track, i);
    for (const side of [-1, 1] as const) {
      if (none(sample, side)) continue;
      pointOn(sample, side * (sample.width / 2 + KERB + 0.1), 0.2, at);
      pile.add(new CylinderGeometry(0.12, 0.17, 0.62, 6), theme.neon ? '#544c8c' : '#fff4dc', [at.x, at.y, at.z]);
    }
  }
}

/** Building blocks from the desk up to the road, wherever nothing drives underneath. */
function pillars(track: Track, theme: Theme, pile: Pile, inGap: (sample: Sample) => boolean): void {
  const every = Math.round(21 / track.step);
  for (let i = Math.round(every / 2); i < track.samples.length; i += every) {
    const sample = sampleAt(track, i);
    if (inGap(sample)) continue;
    const blocked = track.samples.some(
      (other) => other.y < sample.y - 3 && Math.hypot(other.x - sample.x, other.z - sample.z) < other.width / 2 + 4,
    );
    if (blocked) continue;
    const top = sample.y - THICK;
    const blocks = Math.max(2, Math.round((top - GROUND) / 2.7));
    const height = (top - GROUND) / blocks;
    for (let j = 0; j < blocks; j++) {
      const color = theme.clutter[(i + j * 3) % theme.clutter.length]!;
      const wide = 4.4 - (j % 2) * 0.5;
      pile.add(
        new BoxGeometry(wide, height * 0.97, wide * 0.8),
        color,
        [sample.x, GROUND + height * (j + 0.5), sample.z],
        [0, sample.heading + (((i * 7 + j * 5) % 9) - 4) * 0.035, 0],
      );
    }
  }
}

/** Two pencils and a ruler over the start line. Returns where its lights hang. */
function arch(track: Track, theme: Theme, pile: Pile): Vector3[] {
  const sample = sampleAt(track, 0);
  const half = sample.width / 2 + 1.5;
  for (const side of [-1, 1] as const) {
    const foot = pointOn(sample, side * half, 0, new Vector3());
    const color = theme.rail[side > 0 ? 1 : 0]!;
    pile.add(new CylinderGeometry(0.62, 0.62, 9.4, 6), color, [foot.x, foot.y + 3.7, foot.z]);
    pile.add(new CylinderGeometry(0.64, 0.64, 0.7, 12), '#d8dde6', [foot.x, foot.y - 0.9, foot.z]);
    pile.add(new CylinderGeometry(0.12, 0.62, 1.7, 6), '#f3cf9b', [foot.x, foot.y + 9.2, foot.z]);
    pile.add(new CylinderGeometry(0.02, 0.2, 0.62, 6), '#2c2a33', [foot.x, foot.y + 9.8, foot.z]);
  }
  const middle = pointOn(sample, 0, 5.55, new Vector3());
  pile.add(new BoxGeometry(6.4, 1.15, 0.5), '#2c2a33', [middle.x, middle.y, middle.z], [0, sample.heading, 0]);
  const back = new Vector3(-Math.sin(sample.heading), 0, -Math.cos(sample.heading)).multiplyScalar(0.3);
  return [-2, 0, 2].map((offset) => pointOn(sample, offset, 5.55, new Vector3()).add(back));
}

interface Sign {
  readonly side: -1 | 1;
  readonly matrix: Matrix4;
}

function cornerSigns(track: Track, none: (sample: Sample, side: -1 | 1) => boolean): Sign[] {
  const signs: Sign[] = [];
  const reach = Math.round(9 / track.step);
  let since = 0;
  const at = new Vector3();
  const facing = new Quaternion();
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < track.samples.length; i++) {
    since += track.step;
    const turn = wrapAngle(sampleAt(track, i + reach).heading - sampleAt(track, i - reach).heading);
    if (Math.abs(turn) < 0.62 || since < 7.5) continue;
    since = 0;
    // Steering right makes the heading smaller, so the outside is the left then.
    const side = turn < 0 ? -1 : 1;
    const sample = sampleAt(track, i);
    if (none(sample, side)) continue;
    pointOn(sample, side * (sample.width / 2 + KERB + 0.75), 2.25, at);
    // Faces the kart coming into the corner, not the middle of the road.
    facing.setFromAxisAngle(up, sample.heading + Math.PI - side * 0.45);
    signs.push({ side, matrix: new Matrix4().compose(at, facing, new Vector3(1, 1, 1)) });
  }
  return signs;
}

/** A rectangle lying on the road, bent along with it; v runs 0 to 1 over its length. */
function patch(track: Track, middle: number, length: number, offset: number, width: number, up: number): BufferGeometry {
  const half = Math.max(1, Math.round(length / 2 / track.step));
  const geometry = sweep(track, {
    from: middle - half,
    to: middle + half,
    section: () => [
      { offset: offset - width / 2, up },
      { offset: offset + width / 2, up },
    ],
  });
  const uv = geometry.attributes['uv']!;
  for (let i = 0; i < uv.count; i++) uv.setY(i, Math.floor(i / 2) / (half * 2));
  return geometry;
}

// ---- textures -------------------------------------------------------------

function roadTexture(theme: Theme): CanvasTexture {
  const { base, speck, line, kerb } = theme.road;
  const texture = paint(512, 512, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = speck;
    for (let i = 0; i < 900; i++) {
      g.globalAlpha = 0.12 + ((i * 7) % 10) * 0.03;
      g.fillRect((i * 193) % 512, (i * 317) % 512, 2 + (i % 3), 2 + (i % 2));
    }
    // Two darker lanes where the tyres run.
    g.globalAlpha = 0.1;
    g.fillStyle = '#000000';
    for (const x of [120, 300]) g.fillRect(x, 0, 92, 512);
    g.globalAlpha = 1;
    // Kerbs, then a white line inside each.
    for (let i = 0; i < 8; i++) {
      g.fillStyle = kerb[i % 2]!;
      g.fillRect(0, i * 64, 22, 64);
      g.fillStyle = kerb[(i + 1) % 2]!;
      g.fillRect(490, i * 64, 22, 64);
    }
    g.fillStyle = line;
    g.fillRect(28, 0, 7, 512);
    g.fillRect(477, 0, 7, 512);
    for (let i = 0; i < 4; i++) g.fillRect(251, i * 128 + 20, 10, 68);
  });
  texture.wrapT = RepeatWrapping;
  return texture;
}

/** Only what shines at night: the kerbs and the lines. */
function glowTexture(theme: Theme): CanvasTexture {
  const texture = paint(512, 512, (g) => {
    g.fillStyle = '#000000';
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = theme.road.kerb[0];
    for (let i = 0; i < 8; i++) g.fillRect(i % 2 ? 490 : 0, i * 64, 22, 64);
    g.fillStyle = '#7a6a3a';
    for (let i = 0; i < 4; i++) g.fillRect(251, i * 128 + 20, 10, 68);
    g.fillStyle = '#2aa9c9';
    g.fillRect(28, 0, 7, 512);
    g.fillRect(477, 0, 7, 512);
  });
  texture.wrapT = RepeatWrapping;
  return texture;
}

function checkerTexture(): CanvasTexture {
  return paint(512, 64, (g) => {
    for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 2; y++) {
        g.fillStyle = (x + y) % 2 ? '#1d1a22' : '#fffaf0';
        g.fillRect(x * 32, y * 32, 32, 32);
      }
    }
  });
}

function bannerTexture(theme: Theme): CanvasTexture {
  return paint(1024, 144, (g) => {
    g.fillStyle = theme.neon ? '#1c1a3a' : '#fff4dc';
    g.fillRect(0, 0, 1024, 144);
    for (let x = 0; x < 32; x++) {
      for (let y = 0; y < 2; y++) {
        g.fillStyle = (x + y) % 2 ? '#24140f' : '#ffffff';
        g.fillRect(x * 32, y ? 126 : 0, 32, 18);
      }
    }
    g.fillStyle = theme.neon ? '#ff6fb5' : '#ee3b24';
    g.font = `900 84px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('폰모트 그랑프리', 512, 76);
  });
}

/** A yellow ruler, seen along its length. */
function rulerTexture(): CanvasTexture {
  return paint(512, 256, (g) => {
    g.fillStyle = '#ffc93c';
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#5a3a12';
    for (let i = 0; i <= 50; i++) {
      const long = i % 5 === 0;
      g.fillRect(i * 10.2, 0, long ? 4 : 2, long ? 54 : 30);
    }
    g.font = `800 40px ${FONT}`;
    g.textAlign = 'center';
    for (let i = 1; i < 10; i++) g.fillText(String(i), i * 51, 100);
    g.fillStyle = '#ee3b24';
    for (let i = 0; i < 4; i++) {
      const y = 246 - i * 34;
      g.globalAlpha = 1 - i * 0.2;
      g.beginPath();
      g.moveTo(156, y);
      g.lineTo(256, y - 40);
      g.lineTo(356, y);
      g.lineTo(356, y - 18);
      g.lineTo(256, y - 58);
      g.lineTo(156, y - 18);
      g.fill();
    }
  });
}

function arrowTexture(direction: -1 | 1, theme: Theme): CanvasTexture {
  return paint(256, 256, (g) => {
    g.fillStyle = theme.neon ? '#ff4fa3' : '#ffd84a';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(0,0,0,0.08)';
    g.fillRect(0, 0, 256, 34);
    g.translate(128, 138);
    g.scale(direction, 1);
    g.strokeStyle = theme.neon ? '#ffffff' : '#24140f';
    g.lineWidth = 34;
    g.lineCap = g.lineJoin = 'round';
    for (const x of [-46, 26]) {
      g.beginPath();
      g.moveTo(x - 18, -52);
      g.lineTo(x + 30, 0);
      g.lineTo(x - 18, 52);
      g.stroke();
    }
  });
}

function crateTexture(): CanvasTexture {
  return paint(256, 256, (g) => {
    const wash = g.createLinearGradient(0, 0, 256, 256);
    for (const [stop, color] of [
      [0, '#ff6fb5'],
      [0.35, '#ffb84a'],
      [0.65, '#45d6b5'],
      [1, '#5a8bff'],
    ] as const) {
      wash.addColorStop(stop, color);
    }
    g.fillStyle = wash;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 16;
    g.strokeRect(20, 20, 216, 216);
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#24140f';
    g.lineWidth = 18;
    g.lineJoin = 'round';
    g.font = `900 170px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.strokeText('?', 128, 138);
    g.fillText('?', 128, 138);
  });
}

function woodTexture(theme: Theme): CanvasTexture {
  const { wood, grain, edge } = theme.desk;
  return paint(1024, 1024, (g) => {
    g.fillStyle = wood;
    g.fillRect(0, 0, 1024, 1024);
    for (let plank = 0; plank < 4; plank++) {
      const y = plank * 256;
      g.fillStyle = grain;
      g.globalAlpha = 0.08 + (plank % 3) * 0.05;
      g.fillRect(0, y, 1024, 256);
      g.strokeStyle = grain;
      for (let i = 0; i < 22; i++) {
        const base = y + 8 + i * 11.4;
        g.globalAlpha = 0.16 + ((i * 7 + plank) % 5) * 0.06;
        g.lineWidth = 1 + ((i * 3) % 4);
        g.beginPath();
        for (let x = 0; x <= 1024; x += 64) {
          // Whole waves across the tile, so it repeats without a seam.
          const wave = Math.sin(((x / 1024) * (1 + (i % 2)) + plank * 0.27) * Math.PI * 2) * 5;
          if (x === 0) g.moveTo(x, base + wave);
          else g.lineTo(x, base + wave);
        }
        g.stroke();
      }
      g.globalAlpha = 0.8;
      g.fillStyle = edge;
      g.fillRect(0, y, 1024, 4);
      g.fillRect((plank * 337 + 120) % 1024, y, 4, 256);
    }
  });
}

/** The room far out of focus: a wash of colour and round lights. */
function roomMaterial(theme: Theme): ShaderMaterial {
  const { sky, bokeh } = theme;
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    uniforms: {
      top: { value: new Color(sky.top) },
      horizon: { value: new Color(sky.horizon) },
      below: { value: new Color(sky.below) },
      amount: { value: bokeh.amount },
      strength: { value: bokeh.strength },
      colorA: { value: new Color(bokeh.colors[0]) },
      colorB: { value: new Color(bokeh.colors[1]) },
      colorC: { value: new Color(bokeh.colors[2]) },
    },
    vertexShader: `varying vec3 dir; void main() { dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 horizon; uniform vec3 below;
      uniform vec3 colorA; uniform vec3 colorB; uniform vec3 colorC;
      uniform float amount; uniform float strength;
      varying vec3 dir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      vec3 discs(vec2 at, float size, float seed) {
        vec3 sum = vec3(0.0);
        vec2 cell = floor(at / size);
        for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
          vec2 id = cell + vec2(float(i), float(j));
          float roll = hash(id + seed);
          if (roll > amount) continue;
          vec2 middle = (id + 0.2 + 0.6 * vec2(hash(id + seed + 3.1), hash(id + seed + 7.7))) * size;
          float radius = size * (0.24 + 0.3 * hash(id + seed + 11.0));
          float d = length(at - middle) / radius;
          float disc = smoothstep(1.0, 0.86, d) * (0.55 + 0.45 * smoothstep(0.5, 1.0, d));
          float pick = hash(id + seed + 17.0);
          vec3 color = pick < 0.4 ? colorA : pick < 0.72 ? colorB : colorC;
          sum += color * disc * (0.25 + 0.75 * hash(id + seed + 23.0));
        }
        return sum;
      }
      void main() {
        vec3 d = normalize(dir);
        vec3 color = mix(horizon, top, smoothstep(0.02, 0.5, d.y));
        color = mix(color, below, smoothstep(0.0, -0.12, d.y));
        vec2 at = vec2(atan(d.z, d.x) * 6.0, d.y * 7.0);
        float band = smoothstep(-0.06, 0.04, d.y) * smoothstep(0.62, 0.1, d.y);
        color += (discs(at, 0.62, 0.0) * 0.5 + discs(at + 0.3, 0.34, 5.0) * 0.5) * strength * band * 0.5;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
