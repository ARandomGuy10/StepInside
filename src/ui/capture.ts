/**
 * Your own furniture in the house: photograph a real sofa or chair all
 * round, and the Mac builds a 3D model of it with Apple's Object Capture
 * (desktop/native/capture.swift). Give it its real width, and it joins My
 * pieces, ready to place in any room like a catalogue piece.
 *
 * Only in the Mac app, on a Mac that can run Object Capture (Apple silicon).
 * It takes a few minutes; quality depends on the photos, so try one piece first.
 */
import type { CatalogueItem } from '../core/edits';
import { formatLength, type Units } from '../core/measure';
import type { MacBridge, CaptureEvent } from '../mac';
import { icon } from './icons';

export interface CaptureHost {
  units(): Units;
  /** Keeps the piece in My pieces and puts one in the room. */
  use(item: CatalogueItem): void;
}

const UNIT: Record<Units, { name: string; metres: number }> = {
  ft: { name: 'inches', metres: 0.0254 },
  m: { name: 'cm', metres: 0.01 },
  cm: { name: 'cm', metres: 0.01 },
};

export function connectCapture(bridge: MacBridge, host: CaptureHost): void {
  const capture = bridge.capture;
  const anchor = document.getElementById('catalogue-search');
  if (!capture || !anchor) return;

  const open = document.createElement('button');
  open.type = 'button';
  open.id = 'btn-capture';
  open.append(icon('capture'), 'Your own piece, from photos');
  open.title = 'Photograph a real sofa, chair or table all round, and the Mac makes a 3D model of it';

  const box = document.createElement('div');
  box.id = 'capture-box';
  box.hidden = true;
  anchor.before(open, box);

  let busy = false;
  const say = (...parts: (Node | string)[]): void => {
    box.hidden = false;
    box.replaceChildren(...parts);
  };
  const p = (text: string, cls = ''): HTMLParagraphElement => {
    const el = document.createElement('p');
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const button = (text: string, run: () => void, main = false): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    if (main) b.className = 'main';
    b.addEventListener('click', run);
    return b;
  };
  const row = (...buttons: HTMLButtonElement[]): HTMLDivElement => {
    const r = document.createElement('div');
    r.className = 'row';
    r.append(...buttons);
    return r;
  };
  const close = (): void => {
    box.hidden = true;
    open.hidden = false;
  };

  const intro = async (): Promise<void> => {
    open.hidden = true;
    const problem = await capture.problem();
    if (problem) return say(p(problem), row(button('OK', close)));
    const steps = document.createElement('ol');
    for (const line of [
      'Put the piece somewhere with even light and space to walk round it.',
      'Take 30 to 80 photos with your iPhone, walking all the way round at two heights, the piece filling most of each photo.',
      'AirDrop them to this Mac, all in one folder.',
    ]) {
      const li = document.createElement('li');
      li.textContent = line;
      steps.append(li);
    }
    say(p('Make a 3D model of something you own:'), steps, row(button('Cancel', close), button('Pick the folder', () => void pick(), true)));
  };

  const pick = async (): Promise<void> => {
    const folder = await capture.pick();
    if (!folder) return;
    busy = true;
    const bar = document.createElement('progress');
    bar.max = 1;
    bar.value = 0;
    const note = p('Making the model. This takes a few minutes; you can keep working.');
    say(note, bar, row(button('Stop', () => {
      capture.stop();
      busy = false;
      close();
    })));
    capture.start(folder);
  };

  const finish = (id: string, size: [number, number, number]): void => {
    busy = false;
    const units = host.units();
    const unit = UNIT[units];
    // With depth photos (most iPhones) the model is already in metres; take that width if it looks like furniture.
    const metric = size[0] > 0.15 && size[0] < 5;
    const name = document.createElement('input');
    name.type = 'text';
    name.value = 'My piece';
    const width = document.createElement('input');
    width.type = 'number';
    width.min = '1';
    width.step = '1';
    width.value = metric ? String(Math.round(size[0] / unit.metres)) : '';
    width.placeholder = `Width in ${unit.name}`;
    for (const input of [name, width]) input.addEventListener('keydown', (e) => e.stopPropagation());
    const label = (text: string, input: HTMLInputElement): HTMLLabelElement => {
      const l = document.createElement('label');
      l.append(text, input);
      return l;
    };
    const add = button('Add it', () => {
      const w = Number(width.value) * unit.metres;
      if (!(w > 0.05 && w < 10)) {
        width.focus();
        return;
      }
      // Keep the model's own proportions; the width sets the scale.
      const k = w / (size[0] || 1);
      const item = {
        key: id,
        name: name.value.trim() || 'My piece',
        model: id,
        size: [w, size[1] * k, size[2] * k].map((v) => Math.round(v * 1000) / 1000) as [number, number, number],
        // Photographed: its own colours, not paint.
        color: null as unknown as string,
      } satisfies CatalogueItem;
      host.use(item);
      close();
    }, true);
    say(
      p(`Made. It is ${metric ? `about ${formatLength(size[0], units)} wide` : 'ready'}: give it a name and its real width, and it goes in My pieces.`),
      label('Name', name),
      label(`Width (${unit.name})`, width),
      row(button('Not now', close), add),
    );
    name.select();
  };

  capture.onEvent((e: CaptureEvent) => {
    if (e.type === 'progress') {
      const bar = box.querySelector('progress');
      if (bar) bar.value = e.fraction;
      const note = box.querySelector('p');
      if (note && busy) note.textContent = `Making the model: ${Math.round(e.fraction * 100)}%. You can keep working.`;
    } else if (e.type === 'done') {
      finish(e.id, e.size);
    } else {
      busy = false;
      say(p(e.message, 'error'), row(button('OK', close), button('Try other photos', () => void pick(), true)));
    }
  });

  open.addEventListener('click', () => void intro());
}
