import {
  AmbientLight,
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  HalfFloatType,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoToneMapping,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  TorusGeometry,
  Vector2,
  WebGLRenderTarget,
  type BufferGeometry,
  type WebGLRenderer,
} from 'three';

/**
 * The room behind the desk, photographed out of focus.
 *
 * The room is built from plain boxes and cylinders, rendered once in high
 * dynamic range, and blurred with a disc rather than a Gaussian, so every small
 * bright thing opens into a round bokeh light. What is left is one textured
 * plane: a lens effect that would cost a pass per frame costs nothing here,
 * because nothing in the room moves.
 */

/** Where the plane stands and how much of it there is, metres. */
const DEPTH = -40;
const HEIGHT = 58;
const ASPECT = 2.3;
/** Where the fight camera sits by default; the room is photographed from there. */
const EYE = { y: 5, z: 25 };

export function photographRoom(renderer: WebGLRenderer, low: boolean): Mesh {
  const height = low ? 288 : 720;
  const width = Math.round(height * ASPECT);
  const target = new WebGLRenderTarget(width, height, { type: HalfFloatType });
  const blurred = new WebGLRenderTarget(width, height, { type: HalfFloatType });

  const room = buildRoom();
  const eye = new PerspectiveCamera(
    (2 * Math.atan(HEIGHT / 2 / (EYE.z - DEPTH)) * 180) / Math.PI,
    ASPECT,
    1,
    200,
  );
  eye.position.set(0, EYE.y, EYE.z);

  const toneMapping = renderer.toneMapping;
  renderer.toneMapping = NoToneMapping;
  renderer.setRenderTarget(target);
  renderer.render(room, eye);

  const lens = new ShaderMaterial({
    uniforms: {
      image: { value: target.texture },
      radius: { value: new Vector2(0.024 / ASPECT, 0.024) },
    },
    vertexShader: /* glsl */ `
      varying vec2 at;
      void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D image;
      uniform vec2 radius;
      varying vec2 at;
      void main() {
        vec3 sum = vec3(0.0);
        // A sunflower's seeds: even cover of a disc at any count.
        for (int i = 0; i < 160; i++) {
          float r = sqrt((float(i) + 0.5) / 160.0);
          float a = float(i) * 2.39996323;
          sum += texture2D(image, at + radius * r * vec2(cos(a), sin(a))).rgb;
        }
        gl_FragColor = vec4(sum / 160.0, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), lens);
  const flat = new Scene();
  flat.add(quad);
  const flatEye = new OrthographicCamera();
  renderer.setRenderTarget(blurred);
  renderer.render(flat, flatEye);
  // Twice more, smaller each time: the first disc's seeds leave fine stripes
  // along hard edges, and these take them out without closing the bokeh.
  let from = blurred;
  let to = target;
  for (const radius of [0.0075, 0.003]) {
    lens.uniforms['image']!.value = from.texture;
    (lens.uniforms['radius']!.value as Vector2).set(radius / ASPECT, radius);
    renderer.setRenderTarget(to);
    renderer.render(flat, flatEye);
    [from, to] = [to, from];
  }
  renderer.setRenderTarget(null);
  renderer.toneMapping = toneMapping;

  room.traverse((node) => {
    if (node instanceof Mesh) {
      (node.geometry as BufferGeometry).dispose();
      (node.material as MeshStandardMaterial).dispose();
    }
  });
  lens.dispose();
  quad.geometry.dispose();
  target.dispose();

  const plane = new Mesh(
    new PlaneGeometry(HEIGHT * ASPECT, HEIGHT),
    new MeshBasicMaterial({ map: blurred.texture, depthWrite: false }),
  );
  plane.position.set(0, EYE.y, DEPTH);
  plane.renderOrder = -10;
  return plane;
}

function buildRoom(): Scene {
  const scene = new Scene();
  scene.background = new Color('#5a3a2c');
  scene.add(new AmbientLight('#ffd9b8', 1.1));
  const sun = new DirectionalLight('#ffb765', 3.4);
  sun.position.set(14, 16, -10);
  scene.add(sun);
  const fill = new DirectionalLight('#8fb4ff', 0.5);
  fill.position.set(-10, 8, 20);
  scene.add(fill);

  const put = (
    geometry: BufferGeometry,
    color: string,
    x: number,
    y: number,
    z: number,
    glow = 0,
  ): Mesh => {
    const material =
      glow > 0
        ? new MeshBasicMaterial({ color: new Color(color).multiplyScalar(glow) })
        : new MeshStandardMaterial({ color, roughness: 0.7 });
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  };

  // The wall, and the desk running back to it.
  put(new PlaneGeometry(260, 120), '#d8b48e', 0, 20, -90);
  put(new BoxGeometry(260, 2, 110), '#9a6a45', 0, -10, -40);

  // A window with the sun going down in it.
  put(new PlaneGeometry(46, 44), '#ffcf86', 26, 26, -88, 2.1);
  put(new PlaneGeometry(46, 16), '#ff9a56', 26, 11, -87.8, 1.9);
  put(new IcosahedronGeometry(5, 3), '#fff0c4', 33, 20, -87, 9);
  for (const x of [3, 26, 49]) put(new BoxGeometry(1.8, 46, 1.5), '#f3dfc2', x, 26, -86);
  for (const y of [3, 26, 49]) put(new BoxGeometry(48, 1.8, 1.5), '#f3dfc2', 26, y, -86);
  put(new BoxGeometry(12, 56, 2), '#e2603f', 56, 24, -85);
  put(new BoxGeometry(8, 56, 2), '#c94e33', -2, 24, -85);

  // Fairy lights, which is what the lens is for.
  const bulbs = ['#ffd27a', '#ff9d6b', '#ffe9b8', '#8fe3ff', '#ffb0d0'];
  for (let i = 0; i < 30; i++) {
    const t = i / 29;
    const sag = Math.sin(t * Math.PI * 3) ** 2;
    put(
      new IcosahedronGeometry(0.55, 1),
      bulbs[i % bulbs.length]!,
      -78 + t * 156,
      41 - sag * 9,
      -80,
      15,
    );
  }

  // A shelf of books on the left, a monitor, and what collects on a desk.
  put(new BoxGeometry(46, 1.6, 8), '#6d3b20', -42, 18, -84);
  const spines = ['#2f6f8f', '#e0b13a', '#b8402f', '#3d7d55', '#efe3cc', '#54417c', '#d9733a'];
  let x = -63;
  for (let i = 0; i < 13; i++) {
    const w = 1.8 + ((i * 7) % 5) * 0.35;
    const h = 8 + ((i * 5) % 7) * 0.8;
    put(new BoxGeometry(w, h, 6), spines[i % spines.length]!, x + w / 2, 18.8 + h / 2, -84);
    x += w + 0.15;
  }
  put(new BoxGeometry(30, 18, 1.4), '#1b1f2a', -26, 5, -62);
  put(new PlaneGeometry(28, 16), '#24406e', -26, 5, -61.2, 0.9);
  for (let i = 0; i < 6; i++) {
    put(new PlaneGeometry(6 + ((i * 5) % 9), 0.9), i % 2 ? '#8dffcf' : '#ffd37a', -33 + (i % 3), 10.4 - i * 2, -61, 1.8);
  }
  put(new CylinderGeometry(2, 5, 1, 24), '#1b1f2a', -26, -8.4, -62);
  put(new CylinderGeometry(1, 1, 6, 12), '#1b1f2a', -26, -6, -62);

  // Mug.
  put(new CylinderGeometry(4, 3.7, 9, 32), '#f4f0e6', 21, -4.5, -34);
  put(new CylinderGeometry(3.5, 3.5, 0.2, 32), '#4a2413', 21, -0.1, -34);
  const handle = put(new TorusGeometry(2.4, 0.7, 12, 24), '#f4f0e6', 25.6, -4.5, -34);
  handle.scale.y = 1.15;

  // A cactus in a pot, and a cup of pencils.
  put(new CylinderGeometry(3.6, 2.6, 5, 24), '#d2693c', -40, -6.5, -38);
  put(new IcosahedronGeometry(4, 3), '#4f9a5b', -40, -0.6, -38).scale.set(0.9, 1.5, 0.9);
  put(new IcosahedronGeometry(1, 2), '#ff7fa8', -40, 5.4, -38, 1.4);
  put(new CylinderGeometry(3, 3, 7, 24), '#2f6f8f', 38, -5.5, -44);
  ['#ffc93c', '#ff5964', '#3ddc97', '#f7f3e9'].forEach((color, i) => {
    const pencil = put(new CylinderGeometry(0.45, 0.45, 12, 8), color, 36.6 + i, 2, -44 + (i % 2));
    pencil.rotation.z = (1.5 - i) * 0.1;
    const tip = put(new ConeGeometry(0.45, 1.4, 8), '#f1cf9c', 36.6 + i - (1.5 - i) * 0.68, 8.6, -44 + (i % 2));
    tip.rotation.z = pencil.rotation.z;
  });

  // A desk lamp, on.
  put(new CylinderGeometry(4, 4.4, 1, 24), '#2b2f3a', 58, -8.6, -52);
  put(new CylinderGeometry(0.5, 0.5, 26, 10), '#2b2f3a', 58, 4, -52);
  const shade = put(new ConeGeometry(6, 7, 28, 1, true), '#e8b93a', 53, 17, -51);
  shade.rotation.z = -0.5;
  put(new IcosahedronGeometry(2.4, 2), '#fff1cf', 52, 14.4, -50, 12);
  return scene;
}
