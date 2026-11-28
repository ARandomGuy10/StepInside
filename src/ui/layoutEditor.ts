import type { Vec2 } from '../core/collision';
import { dot, length, sub } from '../core/geometry';
import { addOpening, edgeLength, facingEdges, lastLayoutProblem, moveOpening, moveWall, outwardNormal, removeOpening, resizeOpening } from '../core/layoutEdits';
import { formatArea, polygonArea } from '../core/areas';
import { formatLength, formatSize, roomSize, type Units } from '../core/measure';
import { toVec, type Opening, type Room, type Scene } from '../core/scene';

/** What the editor needs from the viewer. */
export interface LayoutHost {
  now(): Scene;
  /** Shows a change while a drag is under way; ended by `commit`. */
  begin(): void;
  preview(next: Scene): void;
  commit(): void;
  /** Applies a change in one step, or shows `blocked` when it is not possible. */
  apply(next: Scene, blocked: string): boolean;
  /** Plan coordinates under the mouse, on this storey's floor. */
  floorPoint(e: PointerEvent): [number, number] | undefined;
  /** Screen pixels for a plan point on this storey's floor. */
  toScreen(x: number, y: number): [number, number];
  units(): Units;
  toast(message: string): void;
  /** The room shown on its own, if any: only its walls get handles. */
  onlyRoom(): string | undefined;
}

type Picked = { kind: 'wall'; room: string; edge: number } | { kind: 'opening'; id: string } | null;

const SVG = 'http://www.w3.org/2000/svg';
/** Walls move in 5 cm steps, the way a drawing is usually dimensioned. */
const STEP = 0.05;

/**
 * Change the layout: walls drawn as handles over the plan, to drag in or
 * out, and doors and windows on them to slide along, resize or remove.
 * Lives in Plan mode while it is switched on.
 */
export class LayoutEditor {
  on = false;
  private readonly layer = document.createElementNS(SVG, 'svg');
  private picked: Picked = null;
  private withFurniture = false;
  private drawnFrom: Scene | null = null;
  private drawnFor = '';
  private drag: { base: Scene; start: Vec2; apply: (p: Vec2) => Scene } | null = null;
  private readonly readout = document.createElement('div');

  constructor(private readonly host: LayoutHost, private readonly pane: HTMLElement, private readonly onChange: () => void) {
    this.layer.id = 'layout-layer';
    this.layer.setAttribute('aria-hidden', 'true');
    this.layer.style.display = 'none';
    this.readout.id = 'layout-readout';
    this.readout.hidden = true;
    document.body.append(this.layer, this.readout);
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', () => this.release());
  }

  setOn(on: boolean): void {
    this.on = on;
    if (!on) this.picked = null;
    // Walls and doors are easier to judge in empty rooms, so the furniture
    // steps aside each time; the pane can bring it back.
    if (on) this.withFurniture = false;
    this.layer.style.display = on ? '' : 'none';
    this.drawnFrom = null;
    this.renderPane();
    this.onChange();
  }

  /** Whether the furniture is on show: always, except while changing the layout with the rooms emptied. */
  get furnitureShown(): boolean {
    return !this.on || this.withFurniture;
  }

  /** Esc: drop the pick first, then leave. Returns true when it used the key. */
  escape(): boolean {
    if (!this.on) return false;
    if (this.picked) {
      this.picked = null;
      this.drawnFrom = null;
      this.renderPane();
    } else this.setOn(false);
    this.onChange();
    return true;
  }

  /** Delete: take out the picked door or window. */
  deletePicked(): boolean {
    if (!this.on || this.picked?.kind !== 'opening') return false;
    const id = this.picked.id;
    if (this.host.apply(removeOpening(this.host.now(), id), 'Nothing to remove.')) this.picked = null;
    this.renderPane();
    return true;
  }

  /** Called every frame while the plan is on screen, so the drawing follows the camera. */
  place(visible: boolean): void {
    this.layer.style.display = this.on && visible ? '' : 'none';
    if (!this.on || !visible) return;
    const scene = this.host.now();
    const only = this.host.onlyRoom() ?? '';
    if (scene !== this.drawnFrom || only !== this.drawnFor) this.rebuild(scene);
    const at = (x: number, y: number): string => this.host.toScreen(x, y).map((n) => n.toFixed(1)).join(',');
    for (const el of this.layer.querySelectorAll<SVGElement>('[data-plan]')) {
      const [x1, y1, x2, y2] = (el.dataset.plan ?? '').split(',').map(Number);
      const a = this.host.toScreen(x1, y1);
      const b = this.host.toScreen(x2, y2);
      el.setAttribute('x1', String(a[0]));
      el.setAttribute('y1', String(a[1]));
      el.setAttribute('x2', String(b[0]));
      el.setAttribute('y2', String(b[1]));
    }
    for (const el of this.layer.querySelectorAll<SVGElement>('[data-poly]')) {
      const n = (el.dataset.poly ?? '').split(',').map(Number);
      const points: string[] = [];
      for (let i = 0; i < n.length; i += 2) points.push(at(n[i], n[i + 1]));
      el.setAttribute('points', points.join(' '));
    }
    for (const el of this.layer.querySelectorAll<SVGElement>('[data-at]')) {
      const [x, y] = (el.dataset.at ?? '').split(',').map(Number);
      const [sx, sy] = this.host.toScreen(x, y);
      if (el.tagName === 'circle') {
        el.setAttribute('cx', String(sx));
        el.setAttribute('cy', String(sy));
      } else el.setAttribute('transform', `translate(${sx.toFixed(1)} ${sy.toFixed(1)})`);
    }
  }

  /**
   * The drawing laid over the plan: every room as a light sheet with a clear
   * outline and its name and size in the middle, each wall as a dark line with a
   * round grip in its middle, and doors and windows as coloured bars. While a wall
   * is dragged, the room that grows turns green and the one that shrinks amber,
   * the wall's old place stays as a dashed line, and the changing walls show
   * their lengths.
   */
  private rebuild(scene: Scene): void {
    this.drawnFrom = scene;
    const only = this.host.onlyRoom();
    this.drawnFor = only ?? '';
    const units = this.host.units();
    const base = this.drag?.base;
    const make = <K extends keyof SVGElementTagNameMap>(tag: K, cls: string): SVGElementTagNameMap[K] => {
      const el = document.createElementNS(SVG, tag);
      el.setAttribute('class', cls);
      return el;
    };
    const rooms = make('g', 'rooms');
    const walls = make('g', 'walls');
    const grips = make('g', 'grips');
    const openings = make('g', 'openings');
    const labels = make('g', 'labels');
    const shown = scene.rooms.filter((r) => r.kind !== 'void' && (!only || r.id === only));
    // What a drag is doing to each room: grows, shrinks, or nothing.
    const change = new Map<string, 'grows' | 'shrinks'>();
    if (base) {
      for (const room of shown) {
        const before = base.rooms.find((r) => r.id === room.id);
        if (!before || before.polygon === room.polygon) continue;
        const delta = polygonArea(room.polygon) - polygonArea(before.polygon);
        if (Math.abs(delta) > 1e-4) change.set(room.id, delta > 0 ? 'grows' : 'shrinks');
      }
    }
    const pickedRooms = new Set<string>();
    if (this.picked?.kind === 'wall') {
      pickedRooms.add(this.picked.room);
      for (const f of facingEdges(scene, this.picked.room, this.picked.edge)) pickedRooms.add(f.room);
    }

    for (const room of shown) {
      const sheet = make('polygon', `room${change.has(room.id) ? ` ${change.get(room.id)}` : pickedRooms.has(room.id) ? ' near' : ''}`);
      sheet.dataset.poly = room.polygon.flat().join(',');
      sheet.dataset.room = room.id;
      rooms.append(sheet);

      const size = roomSize(room);
      const label = make('g', `label${change.has(room.id) ? ` ${change.get(room.id)}` : ''}`);
      label.dataset.at = size.center.join(',');
      const name = make('text', 'name');
      name.setAttribute('y', '-3');
      name.textContent = room.name ?? room.id;
      const dims = make('text', 'size');
      dims.setAttribute('y', '12');
      dims.textContent = formatSize(size.width, size.depth, units);
      label.append(name, dims);
      // While it changes, the room also says how much floor it gains or loses.
      const before = base?.rooms.find((r) => r.id === room.id);
      if (before && change.has(room.id)) {
        const gain = polygonArea(room.polygon) - polygonArea(before.polygon);
        const delta = make('text', 'delta');
        delta.setAttribute('y', '26');
        delta.textContent = `${gain > 0 ? '+' : '−'}${formatArea(Math.abs(gain), units)}`;
        label.append(delta);
      }
      labels.append(label);

      // The changing rooms show the length of each wall, just outside it, clear of the room's own label.
      if (change.has(room.id) || (!base && this.picked?.kind === 'wall' && this.picked.room === room.id)) {
        room.polygon.forEach((_, edge) => {
          const len = edgeLength(room, edge);
          if (len < 0.6) return;
          const [a, b] = ends(room, edge);
          const n = outwardNormal(room, edge);
          const tag = make('g', 'length');
          tag.dataset.at = [(a.x + b.x) / 2 + n.x * 0.55, (a.y + b.y) / 2 + n.y * 0.55].join(',');
          const t = make('text', '');
          t.setAttribute('y', '4');
          t.textContent = formatLength(len, units);
          tag.append(t);
          labels.append(tag);
        });
      }
    }

    // The picked wall's place before the drag, dashed, so the move reads at a glance.
    const wall = this.picked?.kind === 'wall' ? this.picked : null;
    if (base && wall) {
      const room = base.rooms.find((r) => r.id === wall.room);
      if (room) {
        const [a, b] = ends(room, wall.edge);
        const ghost = make('line', 'ghost');
        ghost.dataset.plan = [a.x, a.y, b.x, b.y].join(',');
        walls.append(ghost);
      }
    }

    const seen = new Set<string>();
    for (const room of shown) {
      room.polygon.forEach((_, edge) => {
        if (seen.has(`${room.id}/${edge}`) || edgeLength(room, edge) < 0.3) return;
        const behind = facingEdges(scene, room.id, edge);
        for (const f of behind) seen.add(`${f.room}/${f.edge}`);
        const [a, b] = ends(room, edge);
        const n = outwardNormal(room, edge);
        // Drawn in the middle of the wall: half the gap to the room behind, or 10 cm out.
        const half = behind.length ? gapTo(scene, room, edge, behind[0]) / 2 : 0.1;
        const picked = this.isPicked({ kind: 'wall', room: room.id, edge });
        const line = make('line', `wall${picked ? ' picked' : ''}`);
        line.dataset.plan = [a.x + n.x * half, a.y + n.y * half, b.x + n.x * half, b.y + n.y * half].join(',');
        const sides = [room.id, ...behind.map((f) => f.room)];
        const grab = (e: PointerEvent): void => this.grabWall(e, room.id, edge);
        line.addEventListener('pointerdown', grab);
        // Pointing at a wall lights up the rooms on both sides of it.
        const hover = (on: boolean): void => {
          if (this.drag) return;
          for (const id of sides) this.layer.querySelector(`polygon[data-room="${CSS.escape(id)}"]`)?.classList.toggle('hover', on);
        };
        line.addEventListener('pointerenter', () => hover(true));
        line.addEventListener('pointerleave', () => hover(false));
        walls.append(line);
        // A round grip in the middle, with a tick across it showing which way the wall moves.
        if (edgeLength(room, edge) >= 0.8) {
          const mid = { x: (a.x + b.x) / 2 + n.x * half, y: (a.y + b.y) / 2 + n.y * half };
          const grip = make('circle', `grip${picked ? ' picked' : ''}`);
          grip.setAttribute('r', '7');
          grip.dataset.at = [mid.x, mid.y].join(',');
          grip.addEventListener('pointerdown', grab);
          grip.addEventListener('pointerenter', () => hover(true));
          grip.addEventListener('pointerleave', () => hover(false));
          const tick = make('line', 'tick');
          tick.dataset.plan = [mid.x - n.x * 0.12, mid.y - n.y * 0.12, mid.x + n.x * 0.12, mid.y + n.y * 0.12].join(',');
          grips.append(grip, tick);
        }
      });
    }
    for (const o of scene.openings) {
      const room = scene.rooms.find((r) => r.id === o.room);
      if (!room) continue;
      // A door declared on the next room still shows when it is in this room's wall.
      if (only && room.id !== only && !facingEdges(scene, room.id, o.edge).some((f) => f.room === only)) continue;
      const [a, b] = ends(room, o.edge);
      const u = unit(sub(b, a));
      const n = outwardNormal(room, o.edge);
      const behind = facingEdges(scene, room.id, o.edge);
      const half = behind.length ? gapTo(scene, room, o.edge, behind[0]) / 2 : 0.1;
      const p0 = { x: a.x + u.x * o.offset + n.x * half, y: a.y + u.y * o.offset + n.y * half };
      const p1 = { x: p0.x + u.x * o.width, y: p0.y + u.y * o.width };
      const line = make('line', `${o.type}${this.isPicked({ kind: 'opening', id: o.id }) ? ' picked' : ''}`);
      line.dataset.plan = [p0.x, p0.y, p1.x, p1.y].join(',');
      line.addEventListener('pointerdown', (e) => this.grabOpening(e, o));
      openings.append(line);
    }
    this.layer.replaceChildren(rooms, walls, openings, grips, labels);
  }

  private isPicked(p: Picked): boolean {
    return JSON.stringify(p) === JSON.stringify(this.picked);
  }

  private grabWall(e: PointerEvent, roomId: string, edge: number): void {
    e.stopPropagation();
    e.preventDefault();
    this.picked = { kind: 'wall', room: roomId, edge };
    const start = this.host.floorPoint(e);
    const base = this.host.now();
    const room = base.rooms.find((r) => r.id === roomId)!;
    const n = outwardNormal(room, edge);
    if (start) {
      this.host.begin();
      this.drag = {
        base,
        start: toVec(start),
        apply: (p) => {
          const along = Math.round(dot(sub(p, toVec(start)), n) / STEP) * STEP;
          const next = moveWall(base, roomId, edge, along);
          this.showReadout(e, along === 0 ? '' : next === base ? lastLayoutProblem() || 'It cannot go there.' : `${along > 0 ? 'Out' : 'In'} ${formatLength(Math.abs(along), this.host.units())} · ${room.name} ${along > 0 ? 'grows' : 'shrinks'}`, next === base && along !== 0);
          return next;
        },
      };
    }
    this.drawnFrom = null;
    this.renderPane();
    this.onChange();
  }

  private grabOpening(e: PointerEvent, o: Opening): void {
    e.stopPropagation();
    e.preventDefault();
    this.picked = { kind: 'opening', id: o.id };
    const start = this.host.floorPoint(e);
    const base = this.host.now();
    const room = base.rooms.find((r) => r.id === o.room)!;
    const [a, b] = ends(room, o.edge);
    const u = unit(sub(b, a));
    if (start) {
      this.host.begin();
      this.drag = {
        base,
        start: toVec(start),
        apply: (p) => {
          const slide = Math.round(dot(sub(p, toVec(start)), u) / 0.01) * 0.01;
          const next = moveOpening(base, o.id, o.offset + slide);
          const moved = next.openings.find((x) => x.id === o.id)!;
          this.showReadout(e, `${formatLength(moved.offset, this.host.units())} from the corner`, false);
          return next;
        },
      };
    }
    this.drawnFrom = null;
    this.renderPane();
    this.onChange();
  }

  private move(e: PointerEvent): void {
    if (!this.drag) return;
    const p = this.host.floorPoint(e);
    if (!p) return;
    this.host.preview(this.drag.apply(toVec(p)));
    this.readout.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;
  }

  private release(): void {
    if (!this.drag) return;
    this.drag = null;
    this.readout.hidden = true;
    this.drawnFrom = null;
    this.host.commit();
    this.renderPane();
  }

  private showReadout(e: PointerEvent, text: string, wrong: boolean): void {
    this.readout.hidden = !text;
    this.readout.textContent = text;
    this.readout.classList.toggle('wrong', wrong);
    this.readout.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;
  }

  /** Shows or hides the furniture while the layout changes. Only the view: nothing is taken out. */
  private furnitureButton(): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quiet';
    b.textContent = this.withFurniture ? 'Hide furniture' : 'Show furniture';
    b.title = 'The rooms are shown empty while you change the layout; the furniture is still there.';
    b.addEventListener('click', () => {
      this.withFurniture = !this.withFurniture;
      b.blur();
      this.renderPane();
      this.onChange();
    });
    return b;
  }

  /** The panel's part: what is picked, and what can be done with it. */
  renderPane(): void {
    const scene = this.host.now();
    const units = this.host.units();
    const button = (label: string, run: () => void, quiet = false): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (quiet) b.className = 'quiet';
      b.addEventListener('click', () => {
        run();
        b.blur();
        this.renderPane();
      });
      return b;
    };
    const section = document.createElement('section');
    const title = document.createElement('h2');
    title.textContent = 'Change the layout';
    section.append(title);
    const text = (words: string, muted = false): void => {
      const p = document.createElement('p');
      p.textContent = words;
      if (muted) p.className = 'muted';
      section.append(p);
    };
    const row = (...buttons: HTMLButtonElement[]): void => {
      const div = document.createElement('div');
      div.className = 'row';
      div.append(...buttons);
      section.append(div);
    };

    if (!this.on) {
      text('Move walls, and add, move or remove doors and windows. Every change can be undone, and Keep saves it.', true);
      row(button('Change the layout', () => this.setOn(true)));
    } else if (!this.picked) {
      text('Drag a wall to move it. Click a wall to add a door or window to it. Drag a door or window along its wall.', true);
      row(button('Done', () => this.setOn(false)), this.furnitureButton());
    } else if (this.picked.kind === 'wall') {
      const { room: roomId, edge } = this.picked;
      const room = scene.rooms.find((r) => r.id === roomId);
      if (!room) {
        this.picked = null;
        return this.renderPane();
      }
      const behind = facingEdges(scene, roomId, edge).map((f) => scene.rooms.find((r) => r.id === f.room)?.name).filter(Boolean);
      text(`Wall of ${room.name}${behind.length ? ` and ${behind.join(', ')}` : ', outside'} · ${formatLength(edgeLength(room, edge), units)} long`);
      const along = edgeLength(room, edge) / 2;
      row(
        button('Add a door', () => this.add(roomId, edge, 'door', along)),
        button('Add a window', () => this.add(roomId, edge, 'window', along)),
      );
      const step = units === 'ft' ? 0.1524 : 0.1;
      const stepText = formatLength(step, units);
      row(
        button(`Out ${stepText}`, () => this.host.apply(moveWall(scene, roomId, edge, step), lastLayoutProblem() || 'The wall cannot go further out here.')),
        button(`In ${stepText}`, () => this.host.apply(moveWall(scene, roomId, edge, -step), lastLayoutProblem() || 'The wall cannot come further in here.')),
      );
      text(`"Out" makes ${room.name} bigger${behind.length ? ` and ${behind.join(', ')} smaller` : ''}.`, true);
      row(button('Done', () => this.setOn(false), true));
    } else {
      const id = this.picked.id;
      const o = scene.openings.find((x) => x.id === id);
      const room = o && scene.rooms.find((r) => r.id === o.room);
      if (!o || !room) {
        this.picked = null;
        return this.renderPane();
      }
      text(`${o.type === 'door' ? 'Door' : 'Window'} in ${room.name} · ${formatLength(o.width, units)} wide, ${formatLength(o.height, units)} high`);
      const step = units === 'ft' ? 0.1524 : 0.1;
      row(
        button('Narrower', () => this.host.apply(resizeOpening(scene, id, o.width - step), 'It cannot be any narrower.')),
        button('Wider', () => this.host.apply(resizeOpening(scene, id, o.width + step), 'There is no more wall to widen into.')),
        button('Remove', () => {
          if (this.host.apply(removeOpening(scene, id), 'Nothing to remove.')) this.picked = null;
        }, true),
      );
      text('Drag it along the wall to move it. Delete removes it.', true);
      row(button('Done', () => this.setOn(false), true));
    }
    this.pane.replaceChildren(section);
  }

  private add(roomId: string, edge: number, type: Opening['type'], at: number): void {
    const result = addOpening(this.host.now(), roomId, edge, type, at);
    if (this.host.apply(result.scene, lastLayoutProblem() || `No room for a ${type} on this wall.`) && result.id) {
      this.picked = { kind: 'opening', id: result.id };
      this.host.toast(`Added a ${type}. Drag it along the wall to place it.`);
    }
    this.drawnFrom = null;
  }
}

const ends = (room: Room, edge: number): [Vec2, Vec2] => [toVec(room.polygon[edge]), toVec(room.polygon[(edge + 1) % room.polygon.length])];
const unit = (v: Vec2): Vec2 => {
  const len = length(v) || 1;
  return { x: v.x / len, y: v.y / len };
};

/** The thickness of the wall between an edge and the facing edge of the room behind. */
function gapTo(scene: Scene, room: Room, edge: number, behind: { room: string; edge: number }): number {
  const other = scene.rooms.find((r) => r.id === behind.room);
  if (!other) return 0.2;
  const [a] = ends(room, edge);
  const [c] = ends(other, behind.edge);
  return Math.max(0, dot(sub(c, a), outwardNormal(room, edge)));
}
