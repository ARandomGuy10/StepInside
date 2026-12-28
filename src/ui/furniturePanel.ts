import { CATALOGUE, GROUPS } from '../core/catalogue';
import './restyle.css';
import { TIGHT, OPEN_FLOOR } from '../core/fit';
import { formatLength, formatSize, type Units } from '../core/measure';
import type { Furniture, Room, Scene } from '../core/scene';
import { STYLES } from '../core/styles';
import { Thumbnails } from './thumbnails';
import { PAINT_GROUPS, paintName as nameOfPaint } from '../core/paints';
import { floorSurface, swatchSource, wallSurface } from '../render/textures';

/**
 * What the panel is showing. 'explore' and 'plan' change nothing; 'paint' and
 * 'style' are the two tabs of Finishes; 'furniture' is Furnish.
 */
export type Mode = 'explore' | 'plan' | 'furniture' | 'paint' | 'style';

/** Material choices offered in the paint tab. `undefined` is a plain surface. */
const FLOOR_CHOICES: readonly [string | undefined, string][] = [
  ['laminate', 'Wood'], ['tile', 'Tiles'], ['large-tile', 'Large tiles'], ['stone', 'Stone'],
  ['concrete', 'Concrete'], ['decking', 'Decking'], [undefined, 'Plain'],
];
const WALL_CHOICES: readonly [string | undefined, string][] = [
  [undefined, 'Paint'], ['stone', 'Stone'], ['wood', 'Wood panels'], ['tile', 'Tiles'],
];

export interface PanelActions {
  setMode(mode: Mode): void;
  turn(deltaDeg: number): void;
  raise(delta: number): void;
  /** New width, height and depth in metres, typed into the size boxes. */
  resize(size: [number, number, number]): void;
  takeOut(): void;
  putBack(id: string): void;
  add(key: string): void;
  /** Puts a catalogue piece in place of the selected one. */
  swap(key: string): void;
  emptyRoom(): void;
  reset(): void;
  /** `done` is false while the colour picker is still being dragged. */
  paint(color: string, done: boolean): void;
  paintRoomWalls(color: string): void;
  resetPaint(): void;
  /** Gives the picked floor or wall a material; undefined makes it plain. */
  setMaterial(material: string | undefined): void;
  setRoomWallsMaterial(material: string | undefined): void;
  /** Gives every indoor floor of this storey the picked floor's material and colour. */
  setIndoorFloors(): void;
  /** Restyles this floor, or the whole home when `allFloors` is set. */
  /** Restyles the room being worked on, the floor on screen, or every floor. */
  applyStyle(key: string, scope: StyleScope): void;
  save(): void;
  /** Called with the text of a file the user chose to load. */
  load(text: string): void;
  undo(): void;
  redo(): void;
  toggleTopView(): void;
}

/** How much of the home a style changes. */
export type StyleScope = 'room' | 'floor' | 'all';

export interface PanelState {
  scene: Scene;
  mode: Mode;
  selected: Furniture | undefined;
  room: Room | undefined;
  /** What the paint tab has picked: its label and current colour. */
  paint: { label: string; color: string; isWall: boolean; material?: { kind: 'floor' | 'wall'; current: string | undefined } } | undefined;
  /** True when the home has more than one storey. */
  storeys: boolean;
  canUndo: boolean;
  canRedo: boolean;
  topView: boolean;
  units: Units;
  /** Metres free in front of the selected piece; null when that does not apply. */
  fit: number | null;
}

/** The data type used when dragging a taken-out piece onto the canvas. */
export const DRAG_TYPE = 'application/x-furniture-id';
/** The data type used when dragging a catalogue card onto the canvas. */
export const CATALOGUE_DRAG = 'application/x-catalogue-key';


const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export const labelOf = (f: Furniture): string => f.name ?? f.id;

/**
 * The side panel with its Furniture and Paint tabs. It is plain HTML: the
 * markup lives in index.html and this class fills it in from the current
 * state on every change.
 */
export class FurniturePanel {
  private toastTimer: number | undefined;
  private removedKey = '';
  private materialKey = '';
  /** The material the picked wall has, for "use on all walls". */
  private wallMaterial: string | undefined;
  private readonly thumbs = new Thumbnails();
  private catalogueUnits: Units | null = null;
  /** The units the size boxes were last filled in. */
  private sizeUnits: Units = 'cm';
  private drawingKey = '';
  /** What a style changes, as picked; "room" falls back to the floor when no room is open. */
  private styleScope: StyleScope = 'all';
  private hasRoom = false;
  private hasStoreys = true;
  /** True while the next catalogue card swaps the selected piece instead of adding one. */
  private swapping = false;
  private selectedModel: { name: string; group?: string } | undefined;

  constructor(readonly actions: PanelActions) {
    const on = (id: string, run: () => void): void => {
      byId(id).addEventListener('click', (e) => {
        run();
        // Give the keyboard back to the page, so W A S D keeps walking.
        (e.currentTarget as HTMLElement).blur();
      });
    };
    on('tab-paint', () => actions.setMode('paint'));
    on('tab-style', () => actions.setMode('style'));
    on('btn-reset-style', () => actions.resetPaint());
    on('btn-material-room', () => actions.setRoomWallsMaterial(this.wallMaterial));
    on('btn-material-floors', () => actions.setIndoorFloors());

    const scopeButtons = [...byId('style-scope').querySelectorAll<HTMLButtonElement>('button')];
    for (const b of scopeButtons) {
      b.addEventListener('click', () => {
        this.styleScope = b.dataset.scope as StyleScope;
        this.showScope();
        b.blur();
      });
    }
    byId('styles').replaceChildren(
      ...STYLES.map((style) => {
        const button = document.createElement('button');
        button.className = 'style-card';
        button.dataset.key = style.key;
        const strip = document.createElement('span');
        strip.className = 'strip';
        for (const color of [style.wall, style.floor.color, style.fabric, style.wood, style.kitchen]) {
          const swatch = document.createElement('i');
          swatch.style.background = color;
          strip.append(swatch);
        }
        const name = document.createElement('strong');
        name.textContent = style.name;
        const about = document.createElement('span');
        about.textContent = style.about;
        button.append(strip, name, about);
        button.addEventListener('click', () => {
          actions.applyStyle(style.key, this.effectiveScope());
          button.blur();
        });
        return button;
      }),
    );
    on('btn-top', () => actions.toggleTopView());
    on('btn-turn-left', () => actions.turn(-15));
    on('btn-turn-right', () => actions.turn(15));
    on('btn-turn-90', () => actions.turn(90));
    on('btn-raise', () => actions.raise(0.05));
    on('btn-lower', () => actions.raise(-0.05));
    on('btn-take-out', () => actions.takeOut());
    on('btn-swap', () => this.startSwap());
    on('btn-swap-cancel', () => this.stopSwap());
    on('btn-empty', () => actions.emptyRoom());
    on('btn-reset', () => actions.reset());
    on('btn-undo', () => actions.undo());
    on('btn-redo', () => actions.redo());
    on('btn-reset-paint', () => actions.resetPaint());
    on('btn-save', () => actions.save());
    // The Load button opens the browser's file chooser through a hidden input.
    const file = byId<HTMLInputElement>('file-load');
    on('btn-load', () => file.click());
    file.addEventListener('change', () => {
      const chosen = file.files?.[0];
      file.value = ''; // so choosing the same file again fires "change"
      if (chosen) void chosen.text().then((text) => actions.load(text));
    });

    // The size boxes show inches when the home is in feet, centimetres
    // otherwise; the scene file stores metres.
    const sizeBoxes = ['size-w', 'size-h', 'size-d'].map((id) => byId<HTMLInputElement>(id));
    for (const box of sizeBoxes) {
      box.addEventListener('change', () => {
        const per = boxUnit(this.sizeUnits).metres;
        const [w, h, d] = sizeBoxes.map((b) => Number(b.value) * per);
        actions.resize([w, h, d]);
      });
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') box.blur(); // leaving the box applies the change
      });
    }

    const picker = byId<HTMLInputElement>('paint-color');
    // "input" fires while the picker is dragged, "change" when it closes.
    picker.addEventListener('input', () => actions.paint(picker.value, false));
    picker.addEventListener('change', () => actions.paint(picker.value, true));
    on('btn-paint-room', () => actions.paintRoomWalls(picker.value));

    // The ready-made paints, a row of chips per group with the group's name above.
    byId('palette').replaceChildren(
      ...PAINT_GROUPS.flatMap((group) => {
        const title = document.createElement('h4');
        title.textContent = group.name;
        const row = document.createElement('div');
        row.className = 'paint-row';
        row.append(
          ...group.paints.map((p) => {
            const button = document.createElement('button');
            button.style.background = p.hex;
            button.title = p.name;
            button.setAttribute('aria-label', p.name);
            button.dataset.color = p.hex;
            button.addEventListener('click', () => {
              actions.paint(p.hex, true);
              button.blur();
            });
            return button;
          }),
        );
        return [title, row];
      }),
    );

    const search = byId<HTMLInputElement>('catalogue-search');
    search.addEventListener('input', () => this.filterCatalogue(search.value));
    search.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing a name must not walk or switch tools
      if (e.key === 'Escape') {
        search.value = '';
        this.filterCatalogue('');
        search.blur();
      }
    });
  }

  private effectiveScope(): StyleScope {
    if (this.styleScope === 'room' && !this.hasRoom) return 'floor';
    if (this.styleScope === 'all' && !this.hasStoreys) return 'floor';
    return this.styleScope;
  }

  /** The scope buttons: This room only when a room is open, Whole home only with more than one floor. */
  private showScope(): void {
    const scope = this.effectiveScope();
    for (const b of byId('style-scope').querySelectorAll<HTMLButtonElement>('button')) {
      const s = b.dataset.scope as StyleScope;
      b.hidden = (s === 'room' && !this.hasRoom) || (s === 'all' && !this.hasStoreys);
      b.classList.toggle('active', s === scope);
      b.setAttribute('aria-pressed', String(s === scope));
    }
  }

  /** Swapping starts: the next card clicked takes the selected piece's place. */
  startSwap(): void {
    if (!this.selectedModel) return;
    this.swapping = true;
    this.showSwap();
    byId('swap-note').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  stopSwap(): void {
    this.swapping = false;
    byId('swap-note').hidden = true;
    byId('catalogue').classList.remove('swapping');
    for (const c of document.querySelectorAll('#catalogue .same-shelf')) c.classList.remove('same-shelf');
  }

  get isSwapping(): boolean {
    return this.swapping;
  }

  private showSwap(): void {
    const note = byId('swap-note');
    note.hidden = false;
    note.querySelector('span')!.textContent = `Pick what goes in place of the ${this.selectedModel?.name.toLowerCase() ?? 'piece'}.`;
    byId('catalogue').classList.add('swapping');
    const group = this.selectedModel?.group;
    for (const shelf of document.querySelectorAll<HTMLElement>('#catalogue .shelf')) {
      for (const c of shelf.querySelectorAll('.cat-card')) c.classList.toggle('same-shelf', !!group && shelf.dataset.group === group);
    }
  }

  /** The catalogue as cards on shelves. Rebuilt when the units change, so sizes read right. */
  private buildCatalogue(units: Units): void {
    this.catalogueUnits = units;
    const shelves = GROUPS.map((group) => {
      const items = CATALOGUE.filter((item) => item.group === group);
      const shelf = document.createElement('section');
      shelf.className = 'shelf';
      shelf.dataset.group = group;
      const title = document.createElement('h3');
      title.textContent = group;
      const cards = document.createElement('div');
      cards.className = 'cards';
      cards.append(
        ...items.map((item) => {
          const card = document.createElement('button');
          card.className = 'cat-card';
          card.dataset.key = item.key;
          card.dataset.find = item.name.toLowerCase();
          card.draggable = true;
          const [w, h, d] = item.size;
          card.title = `Add: ${item.name}. ${formatSize(w, d, units)}, ${formatLength(h, units)} high`;
          const picture = document.createElement('span');
          picture.className = 'picture';
          const name = document.createElement('strong');
          name.textContent = item.name;
          const size = document.createElement('span');
          size.className = 'size';
          size.textContent = item.mount === 'wall' ? formatSize(w, h, units) : formatSize(w, d, units);
          card.append(picture, name, size);
          card.addEventListener('click', () => {
            if (this.swapping) {
              this.stopSwap();
              this.actions.swap(item.key);
            } else {
              this.actions.add(item.key);
            }
            card.blur();
          });
          card.addEventListener('dragstart', (e) => {
            e.dataTransfer?.setData(CATALOGUE_DRAG, item.key);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
            const img = picture.querySelector('img');
            if (img && e.dataTransfer) e.dataTransfer.setDragImage(img, 36, 36);
          });
          return card;
        }),
      );
      shelf.append(title, cards);
      return shelf;
    });
    byId('catalogue').replaceChildren(...shelves);
    this.filterCatalogue(byId<HTMLInputElement>('catalogue-search').value);
    this.drawPictures();
  }

  /** Draws the card pictures a few at a time, so opening Furnish stays smooth. */
  private drawPictures(): void {
    const waiting = [...document.querySelectorAll<HTMLElement>('#catalogue .picture:empty')];
    const next = (): void => {
      const started = performance.now();
      while (waiting.length && performance.now() - started < 12) {
        const slot = waiting.shift()!;
        const item = CATALOGUE.find((c) => c.key === slot.parentElement?.dataset.key);
        if (!item) continue;
        const img = document.createElement('img');
        img.alt = '';
        img.draggable = false;
        slot.append(img);
        this.thumbs.of(item.key, item, (url) => (img.src = url));
      }
      if (waiting.length) requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  }

  private filterCatalogue(text: string): void {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const shelf of document.querySelectorAll<HTMLElement>('#catalogue .shelf')) {
      let any = false;
      for (const card of shelf.querySelectorAll<HTMLElement>('.cat-card')) {
        const hit = words.every((w) => card.dataset.find!.includes(w));
        card.hidden = !hit;
        any ||= hit;
        if (hit) shown++;
      }
      shelf.hidden = !any;
    }
    byId('catalogue-none').hidden = shown > 0;
  }

  /** "Fits, 85 cm clear in front", or a warning when it is tight. */
  private renderFit(selected: Furniture | undefined, fit: number | null, units: Units): void {
    const el = byId('selected-fit');
    el.hidden = !selected || selected.fixed === true || fit === null;
    if (el.hidden) return;
    const tight = fit! < TIGHT;
    el.className = tight ? 'fit tight' : 'fit';
    el.textContent = fit! >= OPEN_FLOOR
      ? `Fits, with open floor in front.`
      : tight
        ? `Tight: ${formatLength(fit!, units)} clear in front. Most people want about ${formatLength(TIGHT, units)} to walk past or sit.`
        : `Fits, with ${formatLength(fit!, units)} clear in front.`;
  }

  /** The front and side of the selected piece, drawn flat with its sizes. */
  private renderDrawing(selected: Furniture | undefined, units: Units): void {
    const box = byId('selected-drawing');
    const key = selected && !selected.fixed ? `${selected.model}|${selected.size.join(',')}|${selected.color}|${units}` : '';
    box.hidden = !key;
    if (key === this.drawingKey) return;
    this.drawingKey = key;
    if (!selected || !key) return box.replaceChildren();
    const [w, h, d] = selected.size;
    const withSide = d >= 0.1;
    const gap = 46;
    const room = { width: 236 - (withSide ? gap : 0) - 30, height: 96 };
    const scale = Math.min(room.width / (w + (withSide ? d : 0)), room.height / h, 140);
    const fw = w * scale;
    const sw = d * scale;
    const ht = h * scale;
    const left = 30;
    const top = 6;
    const total = { w: left + fw + (withSide ? gap + sw : 0) + 4, h: top + ht + 30 };
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${total.w} ${total.h}`);
    svg.setAttribute('width', String(total.w));
    svg.setAttribute('height', String(total.h));
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Front and side of ${labelOf(selected)}`);
    const add = (tag: string, attrs: Record<string, string | number>, text?: string): void => {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      if (text) el.textContent = text;
      svg.append(el);
    };
    const view = (x: number, width: number, side: 'front' | 'side', label: string): void => {
      add('line', { x1: x - 4, y1: top + ht, x2: x + width + 4, y2: top + ht, class: 'ground' });
      // An outline first; the picture covers it once it is drawn.
      add('rect', { x, y: top, width, height: ht, class: 'outline' });
      const outline = svg.lastElementChild!;
      const picture = document.createElementNS(NS, 'image');
      for (const [k, v] of Object.entries({ x, y: top, width, height: ht })) picture.setAttribute(k, String(v));
      svg.append(picture);
      this.thumbs.elevation(selected, side, scale * 2, (url) => {
        picture.setAttribute('href', url);
        outline.remove();
      });
      add('text', { x: x + width / 2, y: top + ht + 26, class: 'view' }, label);
    };
    /** A tape-style size line with ticks at both ends. */
    const tape = (x1: number, y1: number, x2: number, y2: number, text: string, upright = false): void => {
      add('line', { x1, y1, x2, y2, class: 'dim' });
      const tick = 3;
      if (upright) {
        add('line', { x1: x1 - tick, y1, x2: x1 + tick, y2: y1, class: 'dim' });
        add('line', { x1: x2 - tick, y1: y2, x2: x2 + tick, y2, class: 'dim' });
        add('text', { x: x1 - 5, y: (y1 + y2) / 2, class: 'size', transform: `rotate(-90 ${x1 - 5} ${(y1 + y2) / 2})` }, text);
      } else {
        add('line', { x1, y1: y1 - tick, x2: x1, y2: y1 + tick, class: 'dim' });
        add('line', { x1: x2, y1: y2 - tick, x2, y2: y2 + tick, class: 'dim' });
        add('text', { x: (x1 + x2) / 2, y: y1 + 10, class: 'size' }, text);
      }
    };
    view(left, fw, 'front', 'Front');
    tape(left, top + ht + 6, left + fw, top + ht + 6, formatLength(w, units));
    tape(left - 10, top, left - 10, top + ht, formatLength(h, units), true);
    if (withSide) {
      const sx = left + fw + gap;
      view(sx, sw, 'side', 'Side');
      tape(sx, top + ht + 6, sx + sw, top + ht + 6, formatLength(d, units));
    }
    box.replaceChildren(svg);
  }

  render(state: PanelState): void {
    const { scene, selected, room } = state;

    byId('tab-paint').classList.toggle('active', state.mode === 'paint');
    byId('pane-explore').hidden = state.mode !== 'explore';
    byId('pane-plan').hidden = state.mode !== 'plan';
    byId('finish-tabs').hidden = state.mode !== 'paint' && state.mode !== 'style';
    byId('pane-furniture').hidden = state.mode !== 'furniture';
    // The cards are built the first time Furnish opens, and again for new units.
    if (state.mode === 'furniture' && this.catalogueUnits !== state.units) this.buildCatalogue(state.units);
    if (state.mode === 'furniture') {
      this.renderFit(selected, state.fit, state.units);
      this.renderDrawing(selected, state.units);
    }
    byId('pane-paint').hidden = state.mode !== 'paint';
    byId('tab-style').classList.toggle('active', state.mode === 'style');
    byId('pane-style').hidden = state.mode !== 'style';
    this.hasRoom = !!state.room;
    this.hasStoreys = state.storeys;
    this.showScope();
    const piece = selected && !selected.fixed ? selected : undefined;
    this.selectedModel = piece ? { name: labelOf(piece), group: CATALOGUE.find((c) => c.model === piece.model)?.group } : undefined;
    if (this.swapping && (!piece || state.mode !== 'furniture')) this.stopSwap();
    else if (this.swapping) this.showSwap();

    const name = byId('selected-name');
    name.textContent = selected
      ? labelOf(selected)
      : 'Click a piece to select it, then drag it along the floor.';
    name.classList.toggle('muted', !selected);
    // A fixed piece, such as a staircase, has nothing to turn or resize.
    const movable = !!selected && !selected.fixed;
    byId('selected-actions').hidden = !movable;
    byId('selected-size').hidden = !movable;
    const onWall = selected?.mount === 'wall';
    if (selected) {
      this.sizeUnits = state.units;
      const unit = boxUnit(state.units);
      byId('size-unit').textContent = unit.label;
      // A painting's depth is only how far it stands off the wall.
      byId('size-d-label').textContent = onWall ? 'Thick' : 'Deep';
      // Scene order is width, height, depth. Leave a box alone while it is typed in.
      ['size-w', 'size-h', 'size-d'].forEach((id, i) => {
        const box = byId<HTMLInputElement>(id);
        box.step = unit.step;
        if (document.activeElement !== box) box.value = String(Math.round((selected.size[i] / unit.metres) * 10) / 10);
      });
    }
    for (const id of ['btn-turn-left', 'btn-turn-right', 'btn-turn-90']) byId(id).hidden = onWall;
    for (const id of ['btn-raise', 'btn-lower']) byId(id).hidden = !onWall;

    // With no room picked, the room's own buttons step aside instead of sitting greyed out.
    byId('room-name').textContent = room?.name ?? '';
    byId('room-pick').hidden = !!room;
    byId('btn-empty').hidden = !room || !scene.furniture.some((f) => f.room === room.id && !f.removed && !f.fixed);
    byId('btn-layouts').hidden = !room;
    byId<HTMLButtonElement>('btn-undo').disabled = !state.canUndo;
    byId<HTMLButtonElement>('btn-redo').disabled = !state.canRedo;
    byId('btn-top').classList.toggle('active', state.topView);
    byId('btn-top').textContent = state.topView ? 'Walk view' : 'Top view';

    const paintName = byId('paint-name');
    paintName.textContent = state.paint?.label ?? 'Click a wall, floor, ceiling or piece of furniture to pick it.';
    paintName.classList.toggle('muted', !state.paint);
    byId('paint-controls').hidden = !state.paint;
    if (state.paint) {
      const color = state.paint.color.toLowerCase();
      const picker = byId<HTMLInputElement>('paint-color');
      // Leave the picker alone while it is the thing being dragged.
      if (document.activeElement !== picker) picker.value = color;
      const named = nameOfPaint(color);
      byId('paint-hex').textContent = named ? `${named} · ${color}` : `Your own mix · ${color}`;
      byId('btn-paint-room').hidden = !state.paint.isWall;
      for (const button of byId('palette').querySelectorAll<HTMLElement>('button')) {
        button.classList.toggle('current', button.dataset.color === color);
      }
    }
    this.renderMaterials(state.paint?.material, state.paint?.color);

    const removed = scene.furniture.filter((f) => f.removed);
    byId('removed-empty').hidden = removed.length > 0;
    byId('removed-help').hidden = removed.length === 0;
    // Only rebuild the list when it changed, so a drag in progress survives.
    const key = removed.map((f) => f.id).join('|');
    if (key !== this.removedKey) {
      this.removedKey = key;
      byId('removed').replaceChildren(...removed.map((f) => this.removedItem(f)));
    }
  }

  /** The material swatches for a picked floor or wall, each shown in the surface's colour. */
  private renderMaterials(material: { kind: 'floor' | 'wall'; current: string | undefined } | undefined, color = '#ffffff'): void {
    byId('material-box').hidden = !material;
    if (!material) return;
    this.wallMaterial = material.kind === 'wall' ? material.current : undefined;
    byId('btn-material-room').hidden = material.kind !== 'wall';
    byId('btn-material-floors').hidden = material.kind !== 'floor';
    const choices = material.kind === 'floor' ? FLOOR_CHOICES : WALL_CHOICES;
    // A floor of a material not on the list (a lawn) shows it as an extra choice.
    const list = choices.some(([key]) => key === material.current)
      ? choices
      : [...choices, [material.current, material.current ?? 'Plain'] as [string | undefined, string]];
    const key = `${material.kind}|${list.map(([k]) => k).join(',')}|${color}`;
    if (key !== this.materialKey) {
      this.materialKey = key;
      byId('materials').replaceChildren(
        ...list.map(([value, label]) => {
          const button = document.createElement('button');
          button.className = 'swatch-tile';
          button.dataset.material = value ?? '';
          button.title = label;
          const tile = document.createElement('canvas');
          tile.width = 112;
          tile.height = 112;
          drawSwatch(tile, material.kind === 'floor' ? floorSurface(value) : wallSurface(value), color);
          const name = document.createElement('span');
          name.textContent = label;
          button.append(tile, name);
          button.addEventListener('click', () => {
            this.actions.setMaterial(value);
            button.blur();
          });
          return button;
        }),
      );
    }
    for (const button of byId('materials').children) {
      button.classList.toggle('current', (button as HTMLElement).dataset.material === (material.current ?? ''));
    }
  }

  toast(message: string): void {
    const el = byId('toast');
    el.textContent = message;
    el.hidden = false;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (el.hidden = true), 2600);
  }

  private removedItem(f: Furniture): HTMLLIElement {
    const li = document.createElement('li');
    li.draggable = true;
    li.title = 'Drag onto the floor to put it back';
    li.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(DRAG_TYPE, f.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });

    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = f.color ?? '#8a8f98';

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = labelOf(f);

    const button = document.createElement('button');
    button.textContent = 'Put back';
    button.className = 'small';
    button.title = 'Put it back where it stood';
    button.addEventListener('click', () => this.actions.putBack(f.id));

    li.append(swatch, name, button);
    return li;
  }
}

/**
 * A square of a material at roughly its real scale in a 40 cm patch, tinted
 * the way the 3D view tints it: the pattern's light greys times the colour.
 */
function drawSwatch(tile: HTMLCanvasElement, surface: ReturnType<typeof floorSurface>, color: string): void {
  const ctx = tile.getContext('2d');
  if (!ctx) return;
  const size = tile.width;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
  if (!surface) return;
  const [kind, repeat] = surface;
  const source = swatchSource(kind);
  // `repeat` copies of the pattern per metre; the tile shows 0.4 m.
  const copies = Math.max(0.15, repeat * 0.4);
  const width = (source as { width: number }).width;
  const height = (source as { height: number }).height;
  try {
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(source, 0, 0, width * copies, height * copies, 0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  } catch {
    // An image that is not ready yet: the plain colour stays.
  }
}

/** What the size boxes count in: inches for a home in feet, centimetres otherwise. */
function boxUnit(units: Units): { label: string; metres: number; step: string } {
  return units === 'ft' ? { label: 'in', metres: 0.0254, step: '0.5' } : { label: 'cm', metres: 0.01, step: '1' };
}
