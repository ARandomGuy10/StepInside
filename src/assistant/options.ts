/**
 * Design options: Claude makes two to four versions of a change ("three
 * ideas for the living room"), and they sit side by side in a strip over
 * the view, each a picture from the same spot. Clicking one puts it on the
 * home, live in 3D, as one undoable change; clicking another swaps it; the
 * Original card goes back. Move the view and "Pictures from here" retakes
 * every picture from where you now stand, so they compare from any angle.
 */
import type { History } from '../core/history';
import type { Scene } from '../core/scene';
import { icon } from '../ui/icons';
import { pictureOf } from './pictures';

export interface DesignOption {
  name: string;
  about: string;
  scenes: readonly Scene[];
  picture?: string;
}

export interface OptionsHost {
  history: History<readonly Scene[]>;
  /** The view on screen, drawn on the next frame. */
  look(): Promise<HTMLCanvasElement>;
  still(): Promise<void>;
  focus(): { x: number; y: number; w: number; h: number };
  toast(text: string): void;
}

const PICTURE = 520;

export class OptionsStrip {
  private readonly el = document.createElement('section');
  private readonly cards = document.createElement('div');
  private options: DesignOption[] = [];
  private base: readonly Scene[] | null = null;
  /** The option on the home now, as one change on top of `base`; -1 for the original. */
  private shown = -1;
  private basePicture: string | undefined;
  private busy = false;

  constructor(private readonly host: OptionsHost) {
    this.el.id = 'design-options';
    this.el.hidden = true;
    this.el.setAttribute('aria-label', 'Design options');
    const head = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = 'Options';
    const hint = document.createElement('span');
    hint.textContent = 'Click one to see it on the home. Undo or Original goes back.';
    const retake = document.createElement('button');
    retake.type = 'button';
    retake.title = 'Take every picture again from where you are looking now';
    retake.append(icon('camera'), 'Pictures from here');
    retake.addEventListener('click', () => void this.retake());
    const close = document.createElement('button');
    close.type = 'button';
    close.title = 'Close the options and keep what is on the home';
    close.setAttribute('aria-label', close.title);
    close.append(icon('close'));
    close.addEventListener('click', () => this.close());
    head.append(title, hint, retake, close);
    this.cards.className = 'option-cards';
    this.el.append(head, this.cards);
    document.body.append(this.el);
    // Something else changed the home: the strip no longer knows what is on it.
    host.history.subscribe((value) => {
      if (this.busy || this.el.hidden) return;
      const expected = this.shown === -1 ? this.base : this.options[this.shown]?.scenes;
      if (value !== expected) this.shown = -2;
      this.mark();
    });
  }

  /** A new set starts from the home as it is before Claude's answer. */
  begin(base: readonly Scene[]): void {
    this.close();
    this.options = [];
    this.base = base;
    this.shown = -1;
    this.basePicture = undefined;
  }

  get count(): number {
    return this.options.length;
  }

  /** Keeps what is on the home now as an option. Its picture is taken once all are made, from one spot. */
  async save(name: string, about: string): Promise<number> {
    const scenes = this.host.history.current;
    const option: DesignOption = { name: name.trim() || `Option ${this.options.length + 1}`, about: about.trim(), scenes };
    this.options.push(option);
    return this.options.length;
  }

  /** The home as it was when the answer began. */
  get original(): readonly Scene[] | null {
    return this.base;
  }

  /** Shows the strip once the answer is done, with the original back on the home. */
  async present(): Promise<void> {
    if (!this.options.length || !this.base) return;
    this.busy = true;
    this.host.history.preview(this.base);
    this.busy = false;
    this.shown = -1;
    this.draw();
    this.el.hidden = false;
    // Let the view finish flying to the room, then take every picture from where it stops.
    await Promise.race([this.host.still(), new Promise((r) => setTimeout(r, 6000))]);
    await this.retake();
  }

  close(): void {
    this.el.hidden = true;
  }

  /** Puts option i (or the original, -1) on the home as one undoable change. */
  show(i: number): void {
    if (!this.base || i === this.shown) return;
    const h = this.host.history;
    this.busy = true;
    // Back to the original first, taking back the option shown before, so flipping never piles up changes.
    if (this.shown >= 0 && h.current === this.options[this.shown].scenes && h.canUndo) h.undo();
    if (h.current !== this.base) h.set(this.base);
    if (i >= 0) h.set(this.options[i].scenes);
    this.busy = false;
    this.shown = i;
    this.mark();
  }

  private async picture(): Promise<string | undefined> {
    const area = this.host.focus();
    const view = await Promise.race([this.host.look(), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
    return view ? (await pictureOf(cropTo(view, area), PICTURE)).url : undefined;
  }

  /** Every picture again, from the view as it is now. */
  private async retake(): Promise<void> {
    if (!this.base || this.busy) return;
    const h = this.host.history;
    const showing = h.current;
    this.busy = true;
    this.el.classList.add('working');
    try {
      h.preview(this.base);
      this.basePicture = await this.picture();
      for (const o of this.options) {
        h.preview(o.scenes);
        o.picture = await this.picture();
      }
    } finally {
      h.preview(showing);
      this.busy = false;
      this.el.classList.remove('working');
      this.draw();
    }
  }

  private draw(): void {
    const card = (i: number, name: string, about: string, picture?: string): HTMLElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'option-card';
      b.dataset.index = String(i);
      const img = document.createElement('img');
      img.alt = '';
      if (picture) img.src = picture;
      const title = document.createElement('strong');
      title.textContent = name;
      const p = document.createElement('span');
      p.textContent = about;
      b.append(img, title, p);
      b.addEventListener('click', () => {
        this.show(i);
        b.blur();
      });
      return b;
    };
    this.cards.replaceChildren(
      card(-1, 'Original', 'As it was before', this.basePicture),
      ...this.options.map((o, i) => card(i, o.name, o.about, o.picture)),
    );
    this.mark();
  }

  private mark(): void {
    for (const c of this.cards.querySelectorAll<HTMLElement>('.option-card')) {
      const on = Number(c.dataset.index) === this.shown;
      c.classList.toggle('active', on);
      c.setAttribute('aria-pressed', String(on));
    }
  }
}

/** The part of the view worth comparing, widened to the cards' 16:10. Areas are in CSS pixels. */
function cropTo(view: HTMLCanvasElement, area: { x: number; y: number; w: number; h: number }): HTMLCanvasElement {
  const k = view.width / (view.clientWidth || window.innerWidth);
  let { x, y, w, h } = area;
  const want = 16 / 10;
  if (w / h < want) {
    const grow = h * want - w;
    x -= grow / 2;
    w += grow;
  } else {
    const grow = w / want - h;
    y -= grow / 2;
    h += grow;
  }
  const W = view.width / k;
  const H = view.height / k;
  w = Math.min(w, W);
  h = Math.min(h, H);
  x = Math.min(Math.max(0, x), W - w);
  y = Math.min(Math.max(0, y), H - h);
  const out = document.createElement('canvas');
  out.width = Math.round(w * k);
  out.height = Math.round(h * k);
  out.getContext('2d')!.drawImage(view, x * k, y * k, w * k, h * k, 0, 0, out.width, out.height);
  return out;
}
