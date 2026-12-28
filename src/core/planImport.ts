/**
 * A new home from a floor plan: Claude reads a picture of a plan and
 * describes it room by room, and this turns that description into scene
 * files the viewer can open, one per storey.
 *
 * Rooms are given on the centre lines of their walls, the way a plan is
 * usually measured, so two rooms side by side share an edge. Each room is
 * then drawn half a wall inside its lines, which leaves the walls between
 * them. Lengths are metres; x runs to the right of the page, y down it.
 */
import { parseScene, SceneError, type Opening, type Point, type Room, type Scene } from './scene';
import { polygonSelfIntersects, signedArea } from './geometry';

export interface PlanRoom {
  id: string;
  name: string;
  kind?: 'room' | 'balcony' | 'void';
  /** Corners on the walls' centre lines, in order round the room. */
  corners: Point[];
}

export interface PlanOpening {
  room: string;
  /** Wall number: wall i runs from corner i to corner i + 1. */
  wall: number;
  /** Metres from the wall's first corner to the middle of the opening. */
  at: number;
  width?: number;
  height?: number;
  /** Windows: height of the sill above the floor. */
  sill?: number;
}

export interface PlanFloor {
  name: string;
  /** Floor to ceiling, metres. */
  ceiling_height?: number;
  rooms: PlanRoom[];
  doors?: PlanOpening[];
  windows?: PlanOpening[];
}

export interface PlanSpec {
  title: string;
  /** How sizes are shown in the app. */
  units?: 'ft' | 'm' | 'cm';
  /** Which way the bottom edge of the plan faces, usually the street side. */
  front?: 'north' | 'east' | 'south' | 'west';
  /** Thickness of the walls between rooms, metres. */
  wall_thickness?: number;
  floors: PlanFloor[];
}

/** One storey, ready to open. */
export interface BuiltLevel {
  name: string;
  elevation: number;
  json: Scene;
}

const SLAB = 0.15;
const CEILING = 2.9;

/** Degrees clockwise from up the page to north, for a plan whose bottom edge faces `front`. */
const NORTH: Record<NonNullable<PlanSpec['front']>, number> = { south: 0, west: 90, north: 180, east: 270 };

const round = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * Moves every edge of a polygon `d` metres towards its inside, corners
 * meeting where the moved edges cross (a mitre). Made for the square-cornered
 * rooms of a plan; a corner sharper than about 30° is clipped.
 */
export function shrink(points: readonly Point[], d: number): Point[] {
  const n = points.length;
  const pts = points.map(([x, y]) => ({ x, y }));
  // Which way is inside depends on the way round the corners are listed.
  const side = signedArea(pts) > 0 ? 1 : -1;
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const here = pts[i];
    const next = pts[(i + 1) % n];
    const normal = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      // Inward for a positive area with y down the page.
      return { x: (-(b.y - a.y) / len) * side, y: ((b.x - a.x) / len) * side };
    };
    const n1 = normal(prev, here);
    const n2 = normal(here, next);
    const bis = { x: n1.x + n2.x, y: n1.y + n2.y };
    const dot = bis.x * n1.x + bis.y * n1.y;
    const scale = dot > 0.25 ? d / dot : d / 0.25;
    out.push([round(here.x + bis.x * scale), round(here.y + bis.y * scale)]);
  }
  return out;
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'room';

/**
 * Builds the storeys of a home from a plan. Throws a SceneError listing
 * every problem found, worded so Claude can fix the plan and try again.
 */
export function buildHome(spec: PlanSpec): BuiltLevel[] {
  const problems: string[] = [];
  if (!spec || !Array.isArray(spec.floors) || spec.floors.length === 0) throw new SceneError(['floors: give at least one floor']);
  const wall = Math.min(0.4, Math.max(0.05, spec.wall_thickness ?? 0.115));
  const northDeg = NORTH[spec.front ?? 'south'] ?? 0;
  let elevation = 0;
  const levels: BuiltLevel[] = [];

  spec.floors.forEach((floor, f) => {
    const where = `floors[${f}] (${floor?.name ?? 'no name'})`;
    const ceiling = Math.min(6, Math.max(2.2, floor.ceiling_height ?? CEILING));
    const ids = new Set<string>();
    const rooms: Room[] = [];
    /** The ids Claude gave, to the ids used in the scene file. */
    const given = new Map<string, string>();
    for (const [r, room] of (floor.rooms ?? []).entries()) {
      const at = `${where}.rooms[${r}]`;
      const corners = (room.corners ?? []).filter((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) as Point[];
      if (corners.length < 3) {
        problems.push(`${at}: needs at least three corners as [x, y] in metres`);
        continue;
      }
      if (polygonSelfIntersects(corners.map(([x, y]) => ({ x, y })))) {
        problems.push(`${at} (${room.name}): its corners cross over; list them in order round the room`);
        continue;
      }
      let id = slug(room.id || room.name);
      while (ids.has(id)) id = `${id}-2`;
      ids.add(id);
      given.set(room.id ?? room.name, id);
      const kind = room.kind === 'balcony' || room.kind === 'void' ? room.kind : undefined;
      // A balcony has a railing, not a wall, on its open sides; it is still drawn inside its lines.
      rooms.push({ id, name: room.name || id, ...(kind ? { kind } : {}), polygon: shrink(corners, wall / 2) });
    }
    const openings: Opening[] = [];
    const place = (o: PlanOpening, type: 'door' | 'window', i: number): void => {
      const at = `${where}.${type}s[${i}]`;
      const roomId = given.get(o.room) ?? slug(o.room ?? '');
      const room = rooms.find((r) => r.id === roomId);
      if (!room) return void problems.push(`${at}: no room "${o.room}" on this floor`);
      const n = room.polygon.length;
      if (!Number.isInteger(o.wall) || o.wall < 0 || o.wall >= n) return void problems.push(`${at}: wall must be 0 to ${n - 1} for ${room.name}`);
      const [a, b] = [room.polygon[o.wall], room.polygon[(o.wall + 1) % n]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const width = Math.min(o.width ?? (type === 'door' ? 0.9 : 1.2), Math.max(0.3, length - 0.1));
      const offset = round(Math.min(Math.max(0.05, (o.at ?? length / 2) - wall / 2 - width / 2), Math.max(0, length - width - 0.05)));
      const height = o.height ?? (type === 'door' ? 2.1 : 1.35);
      const sill = type === 'window' ? (o.sill ?? 0.9) : undefined;
      openings.push({
        id: `${type}-${room.id}-${openings.filter((x) => x.room === room.id && x.type === type).length + 1}`,
        type,
        room: room.id,
        edge: o.wall,
        offset,
        width: round(width),
        height: round(Math.min(height, ceiling - (sill ?? 0) - 0.05)),
        ...(sill !== undefined ? { sill } : {}),
      });
    };
    (floor.doors ?? []).forEach((o, i) => place(o, 'door', i));
    (floor.windows ?? []).forEach((o, i) => place(o, 'window', i));

    const scene = {
      schemaVersion: 1,
      name: `${spec.title}, ${floor.name}`,
      units: 'm',
      northDeg,
      sun: { azimuthDeg: 200, elevationDeg: 45, intensity: 3, color: '#fff4e5' },
      defaults: {
        ceilingHeight: ceiling,
        exteriorWallThickness: Math.max(wall, 0.2),
        railingHeight: 1.05,
        wallColor: '#f2eee7',
        floorColor: '#d8cfc0',
        ceilingColor: '#f8f6f1',
        exteriorColor: '#e8e2d8',
      },
      ...(f === 0 ? { site: { margin: 12, color: '#9db57f' } } : {}),
      rooms,
      openings,
      furniture: [],
    };
    try {
      levels.push({ name: floor.name || `Floor ${f + 1}`, elevation: round(elevation), json: parseScene(scene) });
    } catch (error) {
      if (error instanceof SceneError) problems.push(...error.issues.map((i) => `${where}: ${i}`));
      else throw error;
    }
    elevation += ceiling + SLAB;
  });
  if (problems.length) throw new SceneError(problems);
  return levels;
}
