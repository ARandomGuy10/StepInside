import { describe, expect, it } from 'vitest';
import { buildHome, shrink } from '../src/core/planImport';
import { SceneError } from '../src/core/scene';

const FT = 0.3048;
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

describe('a home from a floor plan', () => {
  it('draws each room half a wall inside its centre lines', () => {
    expect(shrink(rect(0, 0, 4, 3), 0.1)).toEqual([[0.1, 0.1], [3.9, 0.1], [3.9, 2.9], [0.1, 2.9]]);
    // listed the other way round, it still shrinks
    expect(shrink([[0, 0], [0, 3], [4, 3], [4, 0]], 0.1)).toEqual([[0.1, 0.1], [0.1, 2.9], [3.9, 2.9], [3.9, 0.1]]);
    // an L-shaped room keeps its inside corner square
    const l = shrink([[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]], 0.1);
    expect(l[3]).toEqual([1.9, 1.9]);
  });

  it('builds storeys with rooms, doors and windows that the viewer accepts', () => {
    const levels = buildHome({
      title: 'Test house',
      units: 'ft',
      front: 'east',
      floors: [
        {
          name: 'Ground floor',
          rooms: [
            { id: 'living', name: 'Living', corners: rect(0, 0, 14 * FT, 12 * FT) },
            { id: 'kitchen', name: 'Kitchen', corners: rect(14 * FT, 0, 24 * FT, 12 * FT) },
          ],
          doors: [{ room: 'living', wall: 1, at: 6 * FT }],
          windows: [{ room: 'kitchen', wall: 0, at: 5 * FT, width: 1.2 }],
        },
        { name: 'First floor', rooms: [{ id: 'bed', name: 'Bedroom', corners: rect(0, 0, 14 * FT, 12 * FT) }] },
      ],
    });
    expect(levels).toHaveLength(2);
    expect(levels[1].elevation).toBeCloseTo(3.05);
    expect(levels[0].json.northDeg).toBe(270);
    expect(levels[0].json.rooms.map((r) => r.id)).toEqual(['living', 'kitchen']);
    expect(levels[0].json.openings).toHaveLength(2);
    // The gap between living and kitchen is one wall thick.
    const gap = levels[0].json.rooms[1].polygon[0][0] - levels[0].json.rooms[0].polygon[1][0];
    expect(gap).toBeCloseTo(0.115);
  });

  it('lists every problem so the plan can be fixed', () => {
    try {
      buildHome({ title: 'x', floors: [{ name: 'G', rooms: [{ id: 'a', name: 'A', corners: [[0, 0], [1, 1]] }], doors: [{ room: 'zz', wall: 0, at: 1 }] }] });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SceneError);
      const issues = (error as SceneError).issues.join('\n');
      expect(issues).toContain('three corners');
      expect(issues).toContain('no room "zz"');
    }
  });

  it('refuses rooms drawn on top of each other', () => {
    expect(() => buildHome({ title: 'x', floors: [{ name: 'G', rooms: [{ id: 'a', name: 'A', corners: rect(0, 0, 4, 4) }, { id: 'b', name: 'B', corners: rect(2, 2, 6, 6) }] }] })).toThrow(SceneError);
  });
});
