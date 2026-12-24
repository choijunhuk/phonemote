import { CylinderGeometry, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, SphereGeometry } from 'three';

/** A balloon on a string, its middle at the origin. */
export function makeBalloon(color: string): Group {
  const group = new Group();
  const skin = new MeshPhysicalMaterial({ color, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.2 });
  const body = new Mesh(new SphereGeometry(0.62, 28, 20), skin);
  body.scale.y = 1.18;
  const knot = new Mesh(new CylinderGeometry(0.04, 0.13, 0.16, 12), skin);
  knot.position.y = -0.79;
  const string = new Mesh(new CylinderGeometry(0.014, 0.014, 1.5, 6), new MeshStandardMaterial({ color: '#fff4dc' }));
  string.position.y = -1.6;
  group.add(body, knot, string);
  return group;
}
