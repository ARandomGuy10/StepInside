/**
 * What Claude can do to the home on screen, in the Mac app.
 *
 * The tool list (TOOLS) is shared with the app's main process, which hands
 * it to Claude Code. When Claude calls a tool, the call comes back to the
 * page and runTool() carries it out on the home as it is now, using the same
 * edits the panel's buttons use. Every function here is pure: it takes the
 * scenes and returns new ones, and the page puts them in the undo history,
 * where Keep and Discard work as for any other change.
 *
 * Lengths in tools are always metres, on the plan: x to the right, y down
 * the page. The descriptions tell Claude which way that is on the compass.
 */
import { addFurniture, swapFurniture, moveFurniture, paint, paintRoomWalls, putBack, resizeFurniture, rotateFurniture, setMaterial, setRoomWallsMaterial, setIndoorFloors, takeOut, emptyRoom, type CatalogueItem } from '../core/edits';
import { CATALOGUE } from '../core/catalogue';
import { STYLES, applyStyle } from '../core/styles';
import { FLOOR_MATERIALS, WALL_MATERIALS, type Furniture, type Room, type Scene } from '../core/scene';
export { TOOLS, type ToolSpec, type ParamSpec } from './specs';
import { addOpening, edgeLength, facingEdges, lastLayoutProblem, moveOpening, moveWall, outwardNormal, removeOpening, resizeOpening } from '../core/layoutEdits';
import { layoutsFor, withRoomFrom } from '../core/arrange';
import { fitKitchen, KITCHEN_DEFAULTS } from '../core/kitchen';
import { formatLength, roomSize, type Units } from '../core/measure';
import { polygonArea } from '../core/areas';
import { paintName } from '../core/paints';

// ---- Carrying out a call ----

export interface HomeInfo {
  title: string;
  design?: string;
  units: Units;
  floors: readonly string[];
}

export interface HomeState {
  home: HomeInfo;
  scenes: readonly Scene[];
  /** The floor on screen. */
  level: number;
  /** The room shown on its own, if any. */
  room?: string;
  /** What the owner is doing: explore, plan, finishes or furnish. */
  mode: string;
  /** The piece of furniture selected, if any. */
  selected?: string;
}

export interface ToolOutcome {
  text: string;
  isError?: boolean;
  /** The home after the change. Missing when nothing changed. */
  scenes?: readonly Scene[];
  /** What to put on screen. */
  show?: { level: number; room?: string };
}

class Refused extends Error {}
const refuse = (text: string): never => {
  throw new Refused(text);
};

export function runTool(state: HomeState, name: string, args: Record<string, unknown>): ToolOutcome {
  try {
    return run(state, name, args);
  } catch (error) {
    if (error instanceof Refused) return { text: error.message, isError: true };
    return { text: `That did not work: ${error instanceof Error ? error.message : String(error)}`, isError: true };
  }
}

function run(state: HomeState, name: string, args: Record<string, unknown>): ToolOutcome {
  const units = state.home.units;
  const level = floorOf(state, args.floor);
  const scene = state.scenes[level];
  const withScene = (next: Scene): readonly Scene[] => state.scenes.map((s, i) => (i === level ? next : s));
  /** Puts a changed storey back, or says why nothing changed. */
  const changed = (next: Scene, done: string, refusedWhy: string): ToolOutcome =>
    next === scene ? { text: refusedWhy, isError: true } : { text: done, scenes: withScene(next) };
  const theRoom = (): Room => roomOf(scene, args.room);
  const thePiece = (): Furniture => pieceOf(scene, args.piece);

  switch (name) {
    case 'get_home':
      return { text: describeHome(state) };
    case 'get_room':
      return { text: describeRoom(scene, theRoom(), units) };
    case 'list_catalogue':
      return { text: CATALOGUE.map((c) => `${c.key}: ${c.name}, ${c.size.map((v) => v.toFixed(2)).join(' × ')} m${c.mount === 'wall' ? ', hangs on a wall' : ''} (${c.group})`).join('\n') };
    case 'list_styles':
      return {
        text: [
          'Styles:',
          ...STYLES.map((s) => `${s.key}: ${s.name}, ${s.about}`),
          `Floor materials: ${FLOOR_MATERIALS.join(', ')}`,
          `Wall materials: ${WALL_MATERIALS.join(', ')}`,
        ].join('\n'),
      };
    case 'show_room': {
      const r = theRoom();
      return { text: `Showing ${r.name ?? r.id}.`, show: { level, room: r.id } };
    }
    case 'show_floor':
      return { text: `Showing ${state.home.floors[level]}.`, show: { level } };

    case 'paint_walls': {
      const r = theRoom();
      const c = colorOf(args.color);
      if (args.wall !== undefined) {
        const e = edgeOf(r, args.wall);
        return changed(paint(scene, { kind: 'wall', room: r.id, edge: e }, c), `Painted wall ${e} of ${r.name} ${named(c)}.`, 'That wall already has that colour.');
      }
      return changed(paintRoomWalls(scene, r.id, c), `Painted the walls of ${r.name} ${named(c)}.`, 'The walls already have that colour.');
    }
    case 'paint_floor': {
      const r = theRoom();
      const c = colorOf(args.color);
      let next = paint(scene, { kind: 'floor', room: r.id }, c);
      if (args.material !== undefined) next = setMaterial(next, { kind: 'floor', room: r.id }, materialArg(args.material, FLOOR_MATERIALS));
      return changed(next, `Gave ${r.name} a ${named(c)} ${args.material && args.material !== 'none' ? `${args.material} ` : ''}floor.`, 'The floor is already like that.');
    }
    case 'paint_ceiling': {
      const r = theRoom();
      const c = colorOf(args.color);
      return changed(paint(scene, { kind: 'ceiling', room: r.id }, c), `Painted the ceiling of ${r.name} ${named(c)}.`, 'The ceiling already has that colour.');
    }
    case 'set_wall_material': {
      const r = theRoom();
      const m = materialArg(args.material, WALL_MATERIALS);
      const next = args.wall !== undefined ? setMaterial(scene, { kind: 'wall', room: r.id, edge: edgeOf(r, args.wall) }, m) : setRoomWallsMaterial(scene, r.id, m);
      return changed(next, `Walls of ${r.name} are now ${m ?? 'plain paint'}.`, 'The walls already have that material.');
    }
    case 'set_all_floors': {
      const c = colorOf(args.color);
      const m = materialArg(args.material, FLOOR_MATERIALS);
      return changed(setIndoorFloors(scene, m, c), `Every indoor floor of ${state.home.floors[level]} is now ${m ?? 'plain'} in ${named(c)}.`, 'The floors are already like that.');
    }
    case 'apply_style': {
      const style = STYLES.find((s) => s.key === args.style) ?? refuse(`There is no style "${String(args.style)}". Keys: ${STYLES.map((s) => s.key).join(', ')}.`);
      const only = args.room !== undefined ? theRoom() : undefined;
      const next = state.scenes.map((s, i) => (only ? (i === level ? applyStyle(s, style, only.id) : s) : args.all_floors === true || i === level ? applyStyle(s, style) : s));
      if (next.every((s, i) => s === state.scenes[i])) return { text: only ? `${only.name} already has that style, or is outdoors.` : 'The home already has that style.', isError: true };
      return { text: `Applied ${style.name} to ${only ? only.name : args.all_floors === true ? 'every floor' : state.home.floors[level]}.`, scenes: next };
    }
    case 'paint_piece': {
      const p = thePiece();
      const c = colorOf(args.color);
      return changed(paint(scene, { kind: 'furniture', id: p.id }, c), `Made ${p.name ?? p.id} ${named(c)}.`, p.fixed ? `${p.name ?? p.id} is part of the building.` : 'It already has that colour.');
    }

    case 'add_piece': {
      const r = theRoom();
      const item: CatalogueItem = CATALOGUE.find((c) => c.key === args.key) ?? refuse(`There is no "${String(args.key)}" in the catalogue. Call list_catalogue for the keys.`);
      const near = args.near !== undefined ? pointOf(args.near) : roomSize(r).center;
      const result = addFurniture(scene, item, near, numberOf(args.turn ?? 0, 'turn'), r.id);
      if (!result.id) return { text: `There is no space for a ${item.name.toLowerCase()} in ${r.name}.`, isError: true };
      const added = result.scene.furniture.find((f) => f.id === result.id)!;
      return { text: `Added ${item.name} as ${result.id} at ${pointText(added.position)}, turned ${added.rotationDeg}°.`, scenes: withScene(result.scene) };
    }
    case 'swap_piece': {
      const p = movable(thePiece());
      const item: CatalogueItem = CATALOGUE.find((c) => c.key === args.key) ?? refuse(`There is no "${String(args.key)}" in the catalogue. Call list_catalogue for the keys.`);
      const result = swapFurniture(scene, p.id, item);
      if (!result.id) return { text: `A ${item.name.toLowerCase()} does not fit where ${p.name ?? p.id} stands.`, isError: true };
      const added = result.scene.furniture.find((f) => f.id === result.id)!;
      return { text: `Swapped ${p.name ?? p.id} for ${item.name} (${result.id}) at ${pointText(added.position)}, turned ${added.rotationDeg}°.`, scenes: withScene(result.scene) };
    }
    case 'move_piece': {
      const p = movable(thePiece());
      const to = pointOf(args.to);
      return changed(moveFurniture(scene, p.id, to), `Moved ${p.name ?? p.id} to ${pointText(to)}.`, `${p.name ?? p.id} does not fit there: it would stand in a wall, a doorway or on another piece.`);
    }
    case 'turn_piece': {
      const p = movable(thePiece());
      const angle = numberOf(args.angle, 'angle');
      const delta = ((((angle - p.rotationDeg) % 360) + 540) % 360) - 180;
      if (Math.abs(delta) < 0.5) return { text: `${p.name ?? p.id} already faces that way.` };
      return changed(rotateFurniture(scene, p.id, delta), `Turned ${p.name ?? p.id} to ${Math.round(angle)}°.`, `${p.name ?? p.id} has no room to turn there. Move it first.`);
    }
    case 'resize_piece': {
      const p = movable(thePiece());
      const size = sizeOf(args.size);
      return changed(resizeFurniture(scene, p.id, size), `${p.name ?? p.id} is now ${size.map((v) => formatLength(v, units)).join(' × ')}.`, `${p.name ?? p.id} would not fit at that size where it stands.`);
    }
    case 'take_out_piece': {
      const p = movable(thePiece());
      return changed(takeOut(scene, p.id), `Took out ${p.name ?? p.id}.`, 'It is already taken out.');
    }
    case 'put_back_piece': {
      const p = thePiece();
      if (!p.removed) return { text: `${p.name ?? p.id} is in the home already.`, isError: true };
      return changed(putBack(scene, p.id, args.near !== undefined ? pointOf(args.near) : undefined), `Put ${p.name ?? p.id} back.`, 'There is no space to put it back there.');
    }
    case 'empty_room': {
      const r = theRoom();
      return changed(emptyRoom(scene, r.id), `Emptied ${r.name}.`, `${r.name} has nothing to take out.`);
    }
    case 'arrange_room': {
      const r = theRoom();
      const options = layoutsFor(scene, r.id);
      if (!options.length) return { text: `No arrangement rules fit ${r.name} and what is in it.`, isError: true };
      if (args.option === undefined) return { text: options.map((o, i) => `${i}: ${o.name}. ${o.why}`).join('\n') };
      const pick = options[integerOf(args.option, 'option')] ?? refuse(`Pick a number from 0 to ${options.length - 1}.`);
      return changed(withRoomFrom(scene, pick.scene, r.id), `Arranged ${r.name}: ${pick.name}.`, 'The room is already arranged that way.');
    }
    case 'fit_kitchen': {
      const r = theRoom();
      return changed(fitKitchen(scene, r.id, edgeOf(r, args.wall), KITCHEN_DEFAULTS), `Fitted kitchen units along wall ${String(args.wall)} of ${r.name}.`, 'The units do not fit along that wall (doors, windows or too short).');
    }

    case 'move_wall': {
      const r = theRoom();
      const e = edgeOf(r, args.wall);
      const d = numberOf(args.distance, 'distance');
      const next = moveWall(scene, r.id, e, d);
      return changed(next, `Moved wall ${e} of ${r.name} ${d > 0 ? 'out' : 'in'} by ${formatLength(Math.abs(d), units)}.`, `The wall cannot move there: ${lastLayoutProblem() || 'rooms would overlap or get too small'}.`);
    }
    case 'add_opening': {
      const r = theRoom();
      const e = edgeOf(r, args.wall);
      const type = args.type === 'window' ? 'window' : args.type === 'door' ? 'door' : refuse('Type must be door or window.');
      const result = addOpening(scene, r.id, e, type, numberOf(args.at, 'at'));
      if (!result.id) return { text: `The ${type} does not fit there: ${lastLayoutProblem() || 'too close to a corner or another opening'}.`, isError: true };
      return { text: `Added ${type} ${result.id} to wall ${e} of ${r.name}.`, scenes: withScene(result.scene) };
    }
    case 'change_opening': {
      const id = String(args.opening);
      if (!scene.openings.some((o) => o.id === id)) refuse(`There is no door or window "${id}" on this floor.`);
      let next = scene;
      if (args.offset !== undefined) next = moveOpening(next, id, numberOf(args.offset, 'offset'));
      if (args.width !== undefined) next = resizeOpening(next, id, numberOf(args.width, 'width'));
      return changed(next, `Changed ${id}.`, `That does not fit: ${lastLayoutProblem() || 'it would run off the wall or into another opening'}.`);
    }
    case 'remove_opening': {
      const id = String(args.opening);
      return changed(removeOpening(scene, id), `Removed ${id}.`, `There is no door or window "${id}" on this floor.`);
    }
    default:
      return { text: `There is no tool "${name}".`, isError: true };
  }
}

// ---- Reading the arguments ----

function floorOf(state: HomeState, value: unknown): number {
  if (value === undefined || value === null) return state.level;
  const n = integerOf(value, 'floor');
  if (n < 0 || n >= state.scenes.length) refuse(`Floors are numbered 0 to ${state.scenes.length - 1}.`);
  return n;
}

function roomOf(scene: Scene, value: unknown): Room {
  const id = String(value ?? '');
  const found = scene.rooms.find((r) => r.id === id) ?? scene.rooms.find((r) => r.name?.toLowerCase() === id.toLowerCase());
  return found ?? refuse(`There is no room "${id}" on this floor. Rooms: ${scene.rooms.map((r) => r.id).join(', ')}.`);
}

function pieceOf(scene: Scene, value: unknown): Furniture {
  const id = String(value ?? '');
  return scene.furniture.find((f) => f.id === id) ?? refuse(`There is no piece "${id}" on this floor. get_room lists the pieces of a room.`);
}

function movable(f: Furniture): Furniture {
  if (f.fixed) refuse(`${f.name ?? f.id} is part of the building and cannot be moved.`);
  if (f.removed) refuse(`${f.name ?? f.id} is taken out. Put it back first.`);
  return f;
}

function edgeOf(room: Room, value: unknown): number {
  const e = integerOf(value, 'wall');
  if (e < 0 || e >= room.polygon.length) refuse(`${room.name} has walls 0 to ${room.polygon.length - 1}.`);
  return e;
}

function colorOf(value: unknown): string {
  const c = String(value ?? '').trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(c)) return `#${[...c.slice(1)].map((ch) => ch + ch).join('')}`.toLowerCase();
  return refuse(`"${c}" is not a colour. Give it as #rrggbb.`);
}

function materialArg(value: unknown, allowed: readonly string[]): string | undefined {
  if (value === 'none' || value === null) return undefined;
  const m = String(value);
  if (!allowed.includes(m)) refuse(`Materials are ${allowed.join(', ')} or none.`);
  return m;
}

function numberOf(value: unknown, what: string): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) refuse(`${what} must be a number.`);
  return n;
}

function integerOf(value: unknown, what: string): number {
  const n = numberOf(value, what);
  if (!Number.isInteger(n)) refuse(`${what} must be a whole number.`);
  return n;
}

function pointOf(value: unknown): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) return refuse('A point is [x, y] in metres.');
  return [numberOf(value[0], 'x'), numberOf(value[1], 'y')];
}

function sizeOf(value: unknown): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) return refuse('A size is [width, height, depth] in metres.');
  const size = value.map((v, i) => numberOf(v, ['width', 'height', 'depth'][i])) as [number, number, number];
  if (size.some((v) => v < 0.02 || v > 12)) refuse('Each size must be between 0.02 and 12 metres.');
  return size;
}

// ---- Describing the home in words ----

const m2 = (v: number): string => v.toFixed(2);
const pointText = (p: readonly [number, number]): string => `[${m2(p[0])}, ${m2(p[1])}]`;
const named = (c: string): string => {
  const n = paintName(c);
  return n ? `${n} (${c})` : c;
};

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** The compass direction of a plan direction, given where north points on the plan. */
export function compassOf(dx: number, dy: number, northDeg: number): string {
  // Clockwise from up the page, then from north.
  const fromUp = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const bearing = (((fromUp - northDeg) % 360) + 360) % 360;
  return COMPASS[Math.round(bearing / 45) % 8];
}

export function describeHome(state: HomeState): string {
  const { home, scenes } = state;
  const lines: string[] = [
    `Home: ${home.title}${home.design ? ` (${home.design})` : ''}.`,
    `The owner reads sizes in ${home.units === 'ft' ? 'feet and inches' : home.units === 'cm' ? 'centimetres' : 'metres'}; tools take metres.`,
  ];
  const north = scenes[0]?.northDeg ?? 0;
  lines.push(`On the plan, +x (right) points ${compassOf(1, 0, north)} and +y (down the page) points ${compassOf(0, 1, north)}.`);
  lines.push(`On screen: ${home.floors[state.level]} (floor ${state.level})${state.room ? `, room ${state.room} on its own` : ''}, ${state.mode} mode${state.selected ? `, piece ${state.selected} selected` : ''}.`);
  scenes.forEach((scene, i) => {
    lines.push('', `Floor ${i}: ${home.floors[i]}`);
    for (const r of scene.rooms) {
      if (r.kind === 'void') {
        lines.push(`- ${r.id}: open to the floor below (${r.name})`);
        continue;
      }
      const s = roomSize(r);
      const pieces = scene.furniture.filter((f) => f.room === r.id && !f.removed).length;
      const floorText = `${r.floor?.material ?? 'plain'} ${r.floor?.color ?? scene.defaults.floorColor}`;
      const wall = r.walls?.find((w) => w.color)?.color ?? scene.defaults.wallColor;
      lines.push(
        `- ${r.id}: ${r.name}${r.kind === 'balcony' ? ' (open air)' : ''}, ${formatLength(s.width, home.units)} × ${formatLength(s.depth, home.units)} (${m2(s.width)} × ${m2(s.depth)} m, ${polygonArea(r.polygon).toFixed(1)} m²), floor ${floorText}, walls ${wall}, ${pieces} ${pieces === 1 ? 'piece' : 'pieces'}`,
      );
    }
  });
  return lines.join('\n');
}

export function describeRoom(scene: Scene, r: Room, units: Units): string {
  const s = roomSize(r);
  const xs = r.polygon.map((p) => p[0]);
  const ys = r.polygon.map((p) => p[1]);
  const lines = [
    `${r.name} (${r.id}), ${formatLength(s.width, units)} × ${formatLength(s.depth, units)}, ${polygonArea(r.polygon).toFixed(1)} m².`,
    `Spans x ${m2(Math.min(...xs))} to ${m2(Math.max(...xs))}, y ${m2(Math.min(...ys))} to ${m2(Math.max(...ys))}; centre ${pointText(s.center)}.`,
    `Corners: ${r.polygon.map(pointText).join(', ')}.`,
    `Floor: ${r.floor?.material ?? 'plain'}, ${r.floor?.color ?? scene.defaults.floorColor}. Ceiling: ${r.ceiling?.color ?? scene.defaults.ceilingColor}.`,
    'Walls:',
  ];
  r.polygon.forEach((_, e) => {
    const n = outwardNormal(r, e);
    const w = r.walls?.find((x) => x.edge === e);
    const behind = facingEdges(scene, r.id, e).map((f) => `${f.room} (its wall ${f.edge})`);
    lines.push(
      `- wall ${e}: on the ${compassOf(n.x, n.y, scene.northDeg)} side, ${formatLength(edgeLength(r, e), units)} (${m2(edgeLength(r, e))} m), colour ${w?.color ?? scene.defaults.wallColor}${w?.material ? `, ${w.material}` : ''}, behind it: ${behind.length ? behind.join(', ') : 'outside'}`,
    );
  });
  const openings = scene.openings.filter((o) => o.room === r.id);
  lines.push(openings.length ? 'Doors and windows:' : 'No doors or windows of its own.');
  for (const o of openings) lines.push(`- ${o.id}: ${o.type} in wall ${o.edge}, ${m2(o.offset)} m from its first corner, ${m2(o.width)} m wide`);
  const pieces = scene.furniture.filter((f) => f.room === r.id);
  lines.push(pieces.length ? 'Furniture (position is the centre; turn is clockwise, 0 faces +y):' : 'No furniture.');
  for (const f of pieces) {
    const notes = [f.fixed ? 'part of the building' : '', f.removed ? 'TAKEN OUT' : '', f.mount === 'wall' ? `hangs on a wall ${m2(f.elevation ?? 0)} m up` : ''].filter(Boolean);
    lines.push(`- ${f.id}: ${f.name ?? f.model} at ${pointText(f.position)}, turned ${Math.round(f.rotationDeg)}°, ${f.size.map(m2).join(' × ')} m, colour ${f.color ?? 'its own'}${notes.length ? ` (${notes.join(', ')})` : ''}`);
  }
  return lines.join('\n');
}
