import {
  Box3,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import anchorUrl from '../models/anchor.glb?url';
import boltUrl from '../models/bolt.glb?url';
import mochiUrl from '../models/mochi.glb?url';
import pepperUrl from '../models/pepper.glb?url';
import { FIGHTER_KEYS, type FighterKey } from '../types.js';
import { AT, type Pose } from './poses.js';
import { Rig } from './rig.js';

/** The four generated toys, shared by the brawl and the kart race. */

const URLS: Readonly<Record<FighterKey, string>> = {
  bolt: boltUrl,
  mochi: mochiUrl,
  pepper: pepperUrl,
  anchor: anchorUrl,
};

export type ToyModels = Readonly<Record<FighterKey, Object3D>>;

/** Fetched once per page; both games and every rematch reuse them. */
let loading: Promise<ToyModels> | null = null;

export function loadToys(onProgress: (done: number) => void = () => {}): Promise<ToyModels> {
  loading ??= (async () => {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    let done = 0;
    const fetchToy = async (key: FighterKey): Promise<Object3D> => {
      const { scene } = await loader.loadAsync(URLS[key]);
      onProgress(++done / FIGHTER_KEYS.length);
      return scene;
    };
    const [bolt, mochi, pepper, anchor] = await Promise.all([
      fetchToy('bolt'),
      fetchToy('mochi'),
      fetchToy('pepper'),
      fetchToy('anchor'),
    ]);
    return { bolt, mochi, pepper, anchor };
  })();
  // A failed download must not be remembered: the next try has to be a new one.
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** Light catching the outline, in the player's colour, set per toy. */
interface Glow {
  readonly rim: { value: Color };
  readonly flash: { value: Color };
}

/**
 * One toy, standing with its feet at the origin and facing +x.
 *
 * `root` is where the caller puts it. Inside, one group turns it, one spins and
 * squashes it about its middle, and the rig moves its limbs.
 */
export class Toy {
  readonly root = new Group();
  /** The skeleton's hands, for things that come out of them. */
  private readonly turner = new Group();
  private readonly spinner = new Group();
  private readonly model: Object3D;
  private readonly rig: Rig;
  private readonly size: number;
  private readonly materials: Material[] = [];
  private readonly glow: Glow = {
    rim: { value: new Color(0, 0, 0) },
    flash: { value: new Color(0, 0, 0) },
  };
  private readonly rimBase = new Color();

  constructor(
    models: ToyModels,
    readonly key: FighterKey,
    readonly height: number,
    color: string,
  ) {
    this.model = clone(models[key]);
    this.size = new Box3().setFromObject(this.model).getSize(new Vector3()).y;
    this.rig = new Rig(this.model);
    this.rimBase.set(color);
    this.model.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      node.castShadow = true;
      node.receiveShadow = true;
      // Skinned bounds are measured at rest; a punch would be culled at the edge.
      node.frustumCulled = false;
      node.material = this.paint(node.material as MeshStandardMaterial);
    });
    const scale = height / this.size;
    this.model.scale.setScalar(scale);
    this.model.position.y = -height / 2;
    this.spinner.add(this.model);
    this.spinner.position.y = height / 2;
    this.turner.add(this.spinner);
    this.root.add(this.turner);
    this.setRim(0.5);
  }

  /** Vinyl: a little gloss, and an outline that catches the player's colour. */
  private paint(source: MeshStandardMaterial): MeshStandardMaterial {
    const map: Texture | null = source.map;
    const material = new MeshStandardMaterial({ map, roughness: 0.46, metalness: 0, envMapIntensity: 1.1 });
    const { rim, flash } = this.glow;
    material.onBeforeCompile = (shader) => {
      shader.uniforms['rimColor'] = rim;
      shader.uniforms['flashColor'] = flash;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 rimColor;\nuniform vec3 flashColor;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          totalEmissiveRadiance += rimColor * pow(1.0 - facing, 2.6) + flashColor;`,
        );
    };
    this.materials.push(material);
    return material;
  }

  setRim(strength: number): void {
    this.glow.rim.value.copy(this.rimBase).multiplyScalar(strength);
  }

  /** Add light to the whole body: white when hit, warm while charging. */
  setFlash(color: string, strength: number): void {
    this.glow.flash.value.set(color).multiplyScalar(strength);
  }

  /**
   * Pose it.
   *
   * `yaw` faces it about the vertical in degrees, 0 looking along +x; `squash` multiplies the
   * pose's own stretch; `stand` puts the lowest foot on the floor.
   */
  pose(
    target: Pose,
    options: { rate: number; dt: number; yaw: number; stand: boolean; squash: number },
  ): void {
    const { rig, model, spinner } = this;
    rig.apply(target, options.rate, options.dt);
    const pose = rig.current;
    const stretch = Math.max(0.4, pose[AT.stretch]! * options.squash);
    const wide = 1 / Math.sqrt(stretch);
    spinner.scale.set(wide, stretch, wide);
    spinner.rotation.z = (-pose[AT.spin]! * Math.PI) / 180;
    model.rotation.y = (pose[AT.turn]! * Math.PI) / 180;
    this.turner.rotation.y = (options.yaw * Math.PI) / 180;

    const scale = this.height / this.size;
    model.position.y = -this.height / 2;
    let lift = 0;
    if (options.stand) {
      // Measured with the model upright and unsquashed: the foot lock is about
      // knees and hips, and the squash below already keeps the soles down.
      spinner.rotation.z = 0;
      spinner.scale.setScalar(1);
      lift = -rig.footDrop() * scale;
      spinner.rotation.z = (-pose[AT.spin]! * Math.PI) / 180;
      spinner.scale.set(wide, stretch, wide);
    }
    model.position.y = -this.height / 2 + lift;
    // Squash towards the floor when standing, towards the middle in the air.
    const middle = options.stand ? (this.height / 2) * stretch : this.height / 2;
    spinner.position.set(pose[AT.dx]! * this.height, middle + pose[AT.dy]! * this.height, 0);
  }

  dispose(): void {
    for (const material of this.materials) material.dispose();
    this.root.removeFromParent();
  }
}
