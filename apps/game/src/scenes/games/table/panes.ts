import { PerspectiveCamera, Vector3 } from 'three';
import { Shake } from '../brawl/view/camera.js';

/** A part of the screen, 0..1 from the top left. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

type Spot = readonly [number, number, number];

const point = new Vector3();

/** ToyWorld's camera, once per player: the same easing, shake and field of view. */
export class PaneCamera {
  readonly camera = new PerspectiveCamera(36, 16 / 9, 0.3, 700);
  readonly shake = new Shake();
  rect: Rect = { x: 0, y: 0, w: 1, h: 1 };
  /** Where this pane's shadows are: x, z and how far each way. */
  lit: [number, number, number] = [0, 0, 14];
  /** Called before this pane is drawn: show what belongs to it alone. */
  before: () => void = () => {};
  private readonly eye = new Vector3();
  private readonly target = new Vector3();
  private placed = false;

  /** As ToyWorld.aim: `ease` 0 cuts. */
  aim(eye: Spot, target: Spot, ease: number, dt: number, fov = 36): void {
    const k = ease > 0 && this.placed ? 1 - Math.exp(-ease * dt) : 1;
    this.placed = true;
    this.eye.lerp(point.set(...eye), k);
    this.target.lerp(point.set(...target), k);
    this.camera.fov += (fov - this.camera.fov) * k;
  }

  /** The camera for this frame, in a pane `aspect` wide to one high. */
  frame(dt: number, aspect: number): PerspectiveCamera {
    const { camera, eye, target } = this;
    const shake = this.shake.update(dt);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    camera.position.set(eye.x + shake.x, eye.y + shake.y, eye.z);
    camera.lookAt(target.x + shake.x * 0.4, target.y + shake.y * 0.4, target.z);
    camera.rotateZ(shake.roll);
    return camera;
  }

  /** Where a spot is on the whole screen, 0..1, for DOM that points at it. */
  onScreen(at: Spot): { x: number; y: number } {
    point.set(...at).project(this.camera);
    return { x: this.rect.x + ((point.x + 1) / 2) * this.rect.w, y: this.rect.y + ((1 - point.y) / 2) * this.rect.h };
  }
}
