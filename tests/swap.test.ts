import { describe, expect, it } from 'vitest';
import { CATALOGUE } from '../src/core/catalogue';
import { addFurniture, swapFurniture } from '../src/core/edits';
import { parseScene } from '../src/core/scene';
import { applyStyle, STYLES } from '../src/core/styles';
import { twoRooms } from './fixtures';

const item = (key: string) => CATALOGUE.find((c) => c.key === key)!;

describe('swapping a piece', () => {
  it('puts the new piece where the old one stood, turned the same way', () => {
    const start = addFurniture(parseScene(twoRooms()), item('sofa-2'), [1.5, 1.5], 90, 'a');
    const old = start.scene.furniture.find((f) => f.id === start.id)!;
    const swapped = swapFurniture(start.scene, start.id!, item('armchair'));
    expect(swapped.id).toBeDefined();
    const piece = swapped.scene.furniture.find((f) => f.id === swapped.id)!;
    expect(piece.model).toBe('armchair');
    expect(piece.room).toBe('a');
    expect(piece.rotationDeg).toBe(old.rotationDeg);
    expect(Math.hypot(piece.position[0] - old.position[0], piece.position[1] - old.position[1])).toBeLessThan(0.3);
    expect(swapped.scene.furniture.some((f) => f.id === start.id && f.model === 'sofa')).toBe(false);
    expect(swapped.scene.furniture).toHaveLength(start.scene.furniture.length);
  });

  it('leaves the home alone when the new piece cannot fit', () => {
    const raw = twoRooms();
    raw.rooms[0].polygon = [[0, 0], [1.2, 0], [1.2, 1.2], [0, 1.2]];
    raw.openings = raw.openings.filter((o: { room: string }) => o.room !== 'a');
    const start = addFurniture(parseScene(raw), item('side-table'), [0.6, 0.6], 0, 'a');
    expect(start.id).toBeDefined();
    const result = swapFurniture(start.scene, start.id!, item('sofa-l'));
    expect(result.id).toBeUndefined();
    expect(result.scene).toBe(start.scene);
  });
});

describe('a style on one room', () => {
  it('changes only that room', () => {
    const scene = parseScene(twoRooms());
    const style = STYLES[0];
    const next = applyStyle(scene, style, 'a');
    expect(next.rooms[0].floor?.color).toBe(style.floor.color);
    expect(next.rooms[1]).toBe(scene.rooms[1]);
  });
});
