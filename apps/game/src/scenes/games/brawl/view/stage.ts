import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  SRGBColorSpace,
  Shape,
  ShapeGeometry,
  type BufferGeometry,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Stage } from '../types.js';

/**
 * A phone lying on a stack of books, with three notifications hovering over it.
 *
 * Everything a fighter can stand on is placed from the rules' own stage, so what
 * is drawn and what is solid cannot drift apart.
 */

/** How far the phone and the cards reach towards the camera and away from it. */
const PHONE_DEPTH = 7.6;
const PHONE_THICK = 1;
const CARD_DEPTH = 2.3;
const CARD_THICK = 0.56;
/** Pushed back, so a card hides as little as it can of whoever is under it. */
const CARD_Z = -0.6;
const FONT = "'Apple SD Gothic Neo', 'Pretendard', 'Malgun Gothic', sans-serif";

/** What the cards say. The one at the top is the most urgent, as on any phone. */
const NOTICES = [
  { icon: '✉', color: '#2ecc71', title: '엄마', text: '밥 먹어라' },
  { icon: '▮', color: '#ff4757', title: '배터리', text: '3% 남음' },
  { icon: '◷', color: '#ffa502', title: '알람', text: '5분만 더' },
] as const;

const BOOKS = [
  { color: '#c8452f', title: '라면의 역사', w: 11.2, h: 1.7, d: 7.4, turn: 0.03 },
  { color: '#2c6e8e', title: '수학의 함정', w: 10.2, h: 2.1, d: 7, turn: -0.05 },
  { color: '#e3a92f', title: '3일 완성 외계어', w: 11.8, h: 1.5, d: 7.6, turn: 0.02 },
  { color: '#3f7f57', title: '아무도 안 읽은 책', w: 10.6, h: 2.3, d: 7.2, turn: -0.02 },
] as const;

export interface StageView {
  readonly group: Group;
  /** The hovering cards, which breathe a little. */
  update(time: number): void;
  dispose(): void;
}

export function buildStage(stage: Stage): StageView {
  const group = new Group();
  const trash: Array<BufferGeometry | Material | CanvasTexture> = [];
  const keep = <T extends BufferGeometry | Material | CanvasTexture>(thing: T): T => {
    trash.push(thing);
    return thing;
  };
  const add = (geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0): Mesh => {
    const mesh = new Mesh(keep(geometry), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const main = stage.platforms.find((platform) => platform.solid);
  if (main) {
    const metal = keep(new MeshStandardMaterial({ color: '#5d6475', metalness: 0.85, roughness: 0.32 }));
    const dark = keep(new MeshStandardMaterial({ color: '#12151d', roughness: 0.5 }));
    const slab = new ExtrudeGeometry(roundedRect(main.width - 0.16, PHONE_DEPTH - 0.16, 1), {
      depth: PHONE_THICK - 0.16,
      bevelEnabled: true,
      bevelSize: 0.08,
      bevelThickness: 0.08,
      bevelSegments: 4,
      curveSegments: 14,
    });
    // The shape is drawn standing up; lay it on its back with the top at y = 0.
    slab.rotateX(-Math.PI / 2);
    slab.translate(main.x, main.y - PHONE_THICK + 0.08, 0);
    add(slab, metal);

    const screen = keep(screenTexture());
    const glass = keep(
      new MeshPhysicalMaterial({
        // Mostly its own light: lit like paper, the sun washed the picture out.
        color: '#5a5a5a',
        map: screen,
        emissive: '#ffffff',
        emissiveMap: screen,
        emissiveIntensity: 0.5,
        roughness: 0.4,
        envMapIntensity: 0.25,
        clearcoat: 0.35,
        clearcoatRoughness: 0.15,
      }),
    );
    const width = main.width - 0.34;
    const depth = PHONE_DEPTH - 0.34;
    const face = new ShapeGeometry(roundedRect(width, depth, 0.88), 14);
    // Shape coordinates are metres; the picture wants 0..1.
    const uv = face.attributes['uv']!;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) / width + 0.5, uv.getY(i) / depth + 0.5);
    }
    face.rotateX(-Math.PI / 2);
    const top = add(face, glass, main.x, main.y + 0.004, 0);
    top.castShadow = false;

    // The edge that faces the room: keys, a charging port, speaker holes.
    const edge = PHONE_DEPTH / 2;
    const key = keep(new MeshStandardMaterial({ color: '#8b93a7', metalness: 0.9, roughness: 0.25 }));
    for (const [x, w] of [[-4.6, 1.5], [-2.8, 1.5], [3.4, 2]] as const) {
      add(new RoundedBoxGeometry(w, 0.34, 0.16, 3, 0.07), key, x, -0.5, edge);
    }
    add(new RoundedBoxGeometry(0.9, 0.26, 0.05, 3, 0.02), dark, 0, -0.5, edge);
    for (let i = 0; i < 5; i++) {
      for (const side of [-1, 1]) {
        const hole = add(new CylinderGeometry(0.06, 0.06, 0.04, 10), dark, side * (0.85 + i * 0.2), -0.5, edge);
        hole.rotation.x = Math.PI / 2;
      }
    }

    let y = -PHONE_THICK;
    const paper = keep(new MeshStandardMaterial({ map: keep(pagesTexture()), roughness: 0.95 }));
    for (const book of BOOKS) {
      const cover = keep(new MeshStandardMaterial({ color: book.color, roughness: 0.62 }));
      const spine = keep(new MeshStandardMaterial({ map: keep(spineTexture(book.title, book.color, book.w / book.h)), roughness: 0.62 }));
      const pile = new Group();
      const block = new Mesh(keep(new BoxGeometry(book.w - 0.3, book.h - 0.34, book.d - 0.3)), paper);
      const covers = keep(new RoundedBoxGeometry(book.w, 0.17, book.d, 2, 0.05));
      const upper = new Mesh(covers, cover);
      const lower = new Mesh(covers, cover);
      upper.position.y = book.h / 2 - 0.085;
      lower.position.y = -book.h / 2 + 0.085;
      const back = new Mesh(keep(new BoxGeometry(book.w, book.h, 0.17)), [cover, cover, cover, cover, spine, cover]);
      back.position.z = book.d / 2 - 0.085;
      for (const part of [block, upper, lower, back]) {
        part.castShadow = true;
        part.receiveShadow = true;
        pile.add(part);
      }
      pile.position.set(book.turn * 14, y - book.h / 2, 0);
      pile.rotation.y = book.turn;
      group.add(pile);
      y -= book.h;
    }
  }

  const cards: Group[] = [];
  const shell = keep(new MeshStandardMaterial({ color: '#f6f2ea', roughness: 0.42 }));
  stage.platforms
    .filter((platform) => !platform.solid)
    .forEach((platform, i) => {
      const notice = NOTICES[i % NOTICES.length]!;
      const card = new Group();
      const body = new Mesh(keep(new RoundedBoxGeometry(platform.width, CARD_THICK, CARD_DEPTH, 5, 0.2)), shell);
      body.position.y = -CARD_THICK / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      card.add(body);
      const label = new Mesh(
        keep(roundedPlane(platform.width - 0.24, CARD_THICK - 0.12, 0.16)),
        keep(new MeshStandardMaterial({ map: keep(noticeTexture(notice, (platform.width - 0.24) / (CARD_THICK - 0.12))), roughness: 0.5 })),
      );
      label.position.set(0, -CARD_THICK / 2, CARD_DEPTH / 2 + 0.004);
      card.add(label);
      // A lit edge underneath, so the card reads as hovering and not hanging.
      const glow = new Mesh(
        keep(new RoundedBoxGeometry(platform.width - 0.5, 0.06, CARD_DEPTH - 0.5, 2, 0.03)),
        keep(new MeshStandardMaterial({ color: notice.color, emissive: notice.color, emissiveIntensity: 1.6 })),
      );
      glow.position.y = -CARD_THICK - 0.02;
      card.add(glow);
      card.position.set(platform.x, platform.y, CARD_Z);
      group.add(card);
      cards.push(card);
    });

  const heights = cards.map((card) => card.position.y);
  return {
    group,
    update(time) {
      // Two centimetres: enough to be alive, too little to see feet leave it.
      cards.forEach((card, i) => {
        card.position.y = heights[i]! + Math.sin(time * 1.3 + i * 2) * 0.02;
      });
    },
    dispose() {
      for (const thing of trash) thing.dispose();
    },
  };
}

function roundedRect(width: number, height: number, radius: number): Shape {
  const x = width / 2;
  const y = height / 2;
  return new Shape()
    .moveTo(-x + radius, -y)
    .lineTo(x - radius, -y)
    .absarc(x - radius, -y + radius, radius, -Math.PI / 2, 0, false)
    .lineTo(x, y - radius)
    .absarc(x - radius, y - radius, radius, 0, Math.PI / 2, false)
    .lineTo(-x + radius, y)
    .absarc(-x + radius, y - radius, radius, Math.PI / 2, Math.PI, false)
    .lineTo(-x, -y + radius)
    .absarc(-x + radius, -y + radius, radius, Math.PI, Math.PI * 1.5, false) as Shape;
}

function roundedPlane(width: number, height: number, radius: number): ShapeGeometry {
  const geometry = new ShapeGeometry(roundedRect(width, height, radius), 8);
  const uv = geometry.attributes['uv']!;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) / width + 0.5, uv.getY(i) / height + 0.5);
  }
  return geometry;
}

/** Draw on a canvas and hand it over as a texture. */
export function paint(
  width: number,
  height: number,
  draw: (g: CanvasRenderingContext2D) => void,
): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (g) draw(g);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** The phone is running this very game's controller. */
function screenTexture(): CanvasTexture {
  return paint(2048, 1024, (g) => {
    const sky = g.createLinearGradient(0, 0, 2048, 1024);
    sky.addColorStop(0, '#1b2a6b');
    sky.addColorStop(0.45, '#7a3b8f');
    sky.addColorStop(0.75, '#e8615a');
    sky.addColorStop(1, '#ffb04d');
    g.fillStyle = sky;
    g.fillRect(0, 0, 2048, 1024);
    g.globalAlpha = 0.16;
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 9; i++) {
      g.beginPath();
      g.ellipse(1024, 1180, 420 + i * 150, 220 + i * 92, 0, 0, Math.PI * 2);
      g.lineWidth = 10;
      g.strokeStyle = '#ffffff';
      g.stroke();
    }
    g.globalAlpha = 1;

    // The stick on the left, four buttons on the right.
    g.lineWidth = 16;
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.beginPath();
    g.arc(420, 560, 210, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.beginPath();
    g.arc(420, 560, 96, 0, Math.PI * 2);
    g.fill();
    const buttons = [
      [1628, 400, '#ffd23f', '방어'],
      [1628, 720, '#3ddc97', '점프'],
      [1468, 560, '#3fa7ff', '공격'],
      [1788, 560, '#ff4d5e', '스매시'],
    ] as const;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const [x, y, color, label] of buttons) {
      g.fillStyle = color;
      g.beginPath();
      g.arc(x, y, 92, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#1b1530';
      g.font = `800 50px ${FONT}`;
      g.fillText(label, x, y + 4);
    }

    g.fillStyle = '#ffffff';
    g.font = `900 132px ${FONT}`;
    g.fillText('PhoneMote', 1024, 520);
    g.font = `700 52px ${FONT}`;
    g.globalAlpha = 0.85;
    g.fillText('책상 위에서 싸우지 마시오', 1024, 640);
    g.globalAlpha = 1;
    g.font = `700 44px ${FONT}`;
    g.textAlign = 'left';
    g.fillText('5:59', 110, 78);
    g.textAlign = 'right';
    g.fillText('3%', 1890, 78);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 6;
    g.strokeRect(1905, 58, 66, 38);
    g.fillStyle = '#ff4757';
    g.fillRect(1911, 64, 10, 26);
  });
}

function noticeTexture(notice: (typeof NOTICES)[number], aspect: number): CanvasTexture {
  const height = 128;
  return paint(Math.round(height * aspect), height, (g) => {
    const { width } = g.canvas;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, width, height);
    g.fillStyle = notice.color;
    g.beginPath();
    g.roundRect(20, 18, 92, 92, 24);
    g.fill();
    g.fillStyle = '#ffffff';
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    g.font = `900 60px ${FONT}`;
    g.fillText(notice.icon, 66, 68);
    g.textAlign = 'left';
    g.fillStyle = '#1b1a22';
    g.font = `900 66px ${FONT}`;
    g.fillText(notice.title, 136, 70);
    const used = g.measureText(notice.title).width;
    g.fillStyle = '#5b5868';
    g.font = `700 58px ${FONT}`;
    g.fillText(notice.text, 136 + used + 30, 70, width - 160 - used - 30);
  });
}

function spineTexture(title: string, color: string, aspect: number): CanvasTexture {
  const height = 192;
  return paint(Math.round(height * aspect), height, (g) => {
    const { width } = g.canvas;
    g.fillStyle = color;
    g.fillRect(0, 0, width, height);
    g.fillStyle = 'rgba(255,244,214,0.85)';
    g.fillRect(54, 0, 12, height);
    g.fillRect(width - 66, 0, 12, height);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 104px ${FONT}`;
    g.fillStyle = '#fff4d6';
    g.fillText(title, width / 2, height / 2 + 6);
  });
}

function pagesTexture(): CanvasTexture {
  return paint(64, 256, (g) => {
    g.fillStyle = '#efe4cc';
    g.fillRect(0, 0, 64, 256);
    for (let y = 0; y < 256; y += 4) {
      g.fillStyle = y % 12 === 0 ? '#cdbd9b' : '#e2d4b6';
      g.fillRect(0, y, 64, 1.5);
    }
  });
}
