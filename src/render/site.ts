import * as THREE from 'three';
import { applySurface, meadowTexture, type Pattern } from './textures';

/**
 * The surroundings of a plot: a street along the front (the bottom of
 * the plan) with a pavement, and a path from the pavement to the gate.
 * Flat coloured slabs are enough to place the home in a street.
 */
export function buildStreet(bounds: THREE.Box2, wall: number, reach: number, gateX: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'street';
  const front = bounds.max.y + wall;
  // The street runs on past the plot, out to the photographed field's horizon.
  const x0 = bounds.min.x - Math.max(reach, 150);
  const x1 = bounds.max.x + Math.max(reach, 150);
  const strip = (
    name: string,
    color: string,
    fromX: number,
    toX: number,
    fromY: number,
    toY: number,
    top: number,
    surface?: [Pattern | 'meadow', number],
  ): void => {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.95 });
    if (surface) {
      // A box's top is one unit of texture across, whatever its size: tile it by metres.
      const [kind, span] = surface;
      const across = (toX - fromX) / span;
      const along = (toY - fromY) / span;
      if (kind === 'meadow') {
        applySurface(material, 'lawn', across, along);
        material.map = meadowTexture(1);
        material.map.repeat.set(across, along);
      } else applySurface(material, kind, across, along);
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(toX - fromX, 0.04, toY - fromY), material);
    mesh.name = name;
    mesh.position.set((fromX + toX) / 2, top - 0.02, (fromY + toY) / 2);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  // The grass verge matches the field round the home; the pavement is laid in small
  // concrete setts; the road is asphalt: grit far finer than a pebble bed, so the
  // pebbles photo is laid at a tenth of its size.
  strip('verge', '#9fb878', x0, x1, front, front + 1.6, -0.012, ['meadow', 1.5]);
  strip('pavement', '#d8d3c8', x0, x1, front + 1.6, front + 3.4, -0.004, ['setts', 1.6]);
  strip('kerb', '#bdb8ad', x0, x1, front + 3.4, front + 3.55, -0.03);
  strip('road', '#5d6066', x0, x1, front + 3.55, Math.min(front + 11, bounds.max.y + reach), -0.06, ['pebbles', 0.1]);
  strip('path', '#e3dccb', gateX - 0.75, gateX + 0.75, front, front + 1.6, -0.006, ['setts', 1.6]);
  return group;
}
