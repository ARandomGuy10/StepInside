import { describe, expect, it } from 'vitest';
import { compassOf, describeHome, runTool, TOOLS, type HomeState } from '../src/assistant/tools';
import { parseScene } from '../src/core/scene';
import { HOMES } from '../src/homes';

const villaD = HOMES.find((h) => h.id === 'villa-d')!;

function state(): HomeState {
  return {
    home: { title: villaD.title, design: villaD.design?.name, units: 'ft', floors: villaD.levels.map((l) => l.name) },
    scenes: villaD.levels.map((l) => parseScene(l.json)),
    level: 0,
    mode: 'explore',
  };
}

const firstRoom = (s: HomeState) => s.scenes[0].rooms.find((r) => r.kind !== 'void' && r.kind !== 'balcony')!;

describe('the tool list', () => {
  it('has unique names, and every tool runs', () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    for (const t of TOOLS) expect(runTool(state(), t.name, {}).text).toBeTruthy();
  });
});

describe('compass', () => {
  it('reads the plan with north up the page', () => {
    expect(compassOf(0, -1, 0)).toBe('north');
    expect(compassOf(1, 0, 0)).toBe('east');
    expect(compassOf(0, 1, 0)).toBe('south');
  });
  it('turns with the plan', () => {
    // North pointing right on the plan: up the page is west.
    expect(compassOf(0, -1, 90)).toBe('west');
  });
});

describe('reading the home', () => {
  it('lists every floor and room', () => {
    const text = describeHome(state());
    for (const name of villaD.levels.map((l) => l.name)) expect(text).toContain(name);
    expect(text).toContain(firstRoom(state()).id);
  });
  it('describes a room with its walls and pieces', () => {
    const s = state();
    const room = firstRoom(s);
    const out = runTool(s, 'get_room', { room: room.id });
    expect(out.isError).toBeFalsy();
    expect(out.text).toContain('wall 0:');
  });
  it('finds a room by its name too', () => {
    const s = state();
    const room = firstRoom(s);
    expect(runTool(s, 'get_room', { room: room.name.toUpperCase() }).isError).toBeFalsy();
  });
});

describe('changing the home', () => {
  it('paints a room and leaves the other floors alone', () => {
    const s = state();
    const room = firstRoom(s);
    const out = runTool(s, 'paint_walls', { room: room.id, color: '#C46A4A' });
    expect(out.isError).toBeFalsy();
    const painted = out.scenes![0].rooms.find((r) => r.id === room.id)!;
    expect(painted.walls!.every((w) => w.color === '#c46a4a')).toBe(true);
    expect(out.scenes![1]).toBe(s.scenes[1]);
    // The scenes it was given are untouched.
    expect(s.scenes[0].rooms.find((r) => r.id === room.id)).toBe(room);
  });

  it('refuses a colour that is not one, and says how to give it', () => {
    const out = runTool(state(), 'paint_walls', { room: firstRoom(state()).id, color: 'terracotta' });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('#rrggbb');
    expect(out.scenes).toBeUndefined();
  });

  it('applies a style to every floor', () => {
    const s = state();
    const out = runTool(s, 'apply_style', { style: 'japandi', all_floors: true });
    expect(out.isError).toBeFalsy();
    expect(out.scenes!.filter((x, i) => x !== s.scenes[i]).length).toBeGreaterThan(1);
  });

  it('adds a piece from the catalogue inside the room', () => {
    const s = state();
    const room = firstRoom(s);
    const out = runTool(s, 'add_piece', { room: room.id, key: 'armchair' });
    expect(out.isError).toBeFalsy();
    const added = out.scenes![0].furniture.find((f) => !s.scenes[0].furniture.some((g) => g.id === f.id))!;
    expect(added.room).toBe(room.id);
  });

  it('says what the catalogue has when a key is wrong', () => {
    const out = runTool(state(), 'add_piece', { room: firstRoom(state()).id, key: 'throne' });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('list_catalogue');
  });

  it('turns a piece to an angle', () => {
    const s = state();
    const piece = s.scenes[0].furniture.find((f) => !f.fixed && !f.removed && f.mount !== 'wall')!;
    const target = (piece.rotationDeg + 90) % 360;
    const out = runTool(s, 'turn_piece', { piece: piece.id, angle: target });
    if (!out.isError) expect(out.scenes![0].furniture.find((f) => f.id === piece.id)!.rotationDeg).toBe(target);
    else expect(out.text).toContain('no room to turn');
  });

  it('will not move a piece that is part of the building', () => {
    const s = state();
    const fixed = s.scenes.flatMap((x) => x.furniture).find((f) => f.fixed);
    if (!fixed) return;
    const level = s.scenes.findIndex((x) => x.furniture.includes(fixed));
    const out = runTool(s, 'move_piece', { floor: level, piece: fixed.id, to: [1, 1] });
    expect(out.isError).toBe(true);
  });

  it('works on another floor when asked', () => {
    const s = state();
    const upstairs = s.scenes[1].rooms.find((r) => r.kind !== 'void' && r.kind !== 'balcony')!;
    const out = runTool(s, 'paint_ceiling', { floor: 1, room: upstairs.id, color: '#ffffff' === (upstairs.ceiling?.color ?? '') ? '#fafafa' : '#ffffff' });
    expect(out.isError).toBeFalsy();
    expect(out.scenes![0]).toBe(s.scenes[0]);
    expect(out.scenes![1]).not.toBe(s.scenes[1]);
  });

  it('refuses a floor that is not there', () => {
    expect(runTool(state(), 'get_room', { floor: 9, room: 'x' }).isError).toBe(true);
  });

  it('lists arrangements before applying one', () => {
    const s = state();
    for (const room of s.scenes[0].rooms) {
      const list = runTool(s, 'arrange_room', { room: room.id });
      if (list.isError) continue;
      expect(list.scenes).toBeUndefined();
      expect(list.text).toMatch(/^0: /);
      return;
    }
  });

  it('shows a room without changing anything', () => {
    const s = state();
    const out = runTool(s, 'show_room', { room: firstRoom(s).id });
    expect(out.scenes).toBeUndefined();
    expect(out.show).toEqual({ level: 0, room: firstRoom(s).id });
  });
});
