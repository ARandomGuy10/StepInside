/**
 * Pictures for Claude: ones the owner drops on the Ask Claude card, pastes,
 * picks from Finder or takes with a camera, and the view on screen.
 *
 * On a Mac with an iPhone nearby, the iPhone shows up as a camera of its own
 * (Apple's Continuity Camera), so "Take a photo" can use it straight away:
 * point the phone at a room, a sofa or a tile you like and press Take.
 */
import type { AssistantImage } from '../mac';
import { icon } from '../ui/icons';

/** The longest side of a picture sent to Claude. Larger ones cost more and are not seen better. */
const LONGEST = 1568;

/** A picture ready to send, with a small address to show it on the page. */
export interface Picture extends AssistantImage {
  url: string;
}

/** Shrinks a picture to at most LONGEST, the right way up, as a JPEG. */
export async function pictureOf(source: Blob | HTMLCanvasElement | HTMLVideoElement, longest = LONGEST): Promise<Picture> {
  let w: number;
  let h: number;
  let draw: CanvasImageSource;
  if (source instanceof Blob) {
    const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
    [w, h, draw] = [bitmap.width, bitmap.height, bitmap];
  } else if (source instanceof HTMLVideoElement) {
    [w, h, draw] = [source.videoWidth, source.videoHeight, source];
  } else {
    [w, h, draw] = [source.width, source.height, source];
  }
  if (!w || !h) throw new Error('The picture is empty.');
  const scale = Math.min(1, longest / Math.max(w, h));
  const out = document.createElement('canvas');
  out.width = Math.round(w * scale);
  out.height = Math.round(h * scale);
  const g = out.getContext('2d')!;
  g.fillStyle = '#fff'; // transparent PNGs get a white ground, not black
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(draw, 0, 0, out.width, out.height);
  if ('close' in draw && typeof draw.close === 'function') draw.close();
  const url = out.toDataURL('image/jpeg', 0.86);
  return { mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), url };
}

/** The pictures waiting to go with the next message, shown as small tiles over the box. */
export class Attachments {
  readonly el = document.createElement('div');
  private items: Picture[] = [];
  private changed: () => void = () => {};

  constructor(private readonly max = 6) {
    this.el.className = 'assistant-attachments';
    this.el.hidden = true;
  }

  onChange(run: () => void): void {
    this.changed = run;
  }

  get count(): number {
    return this.items.length;
  }

  add(p: Picture): boolean {
    if (this.items.length >= this.max) return false;
    this.items.push(p);
    this.draw();
    return true;
  }

  async addFiles(files: Iterable<File>): Promise<number> {
    let added = 0;
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      try {
        if (this.add(await pictureOf(file))) added++;
      } catch {
        // A file the browser cannot read as a picture (HEIC on an older Mac, say) is passed over.
      }
    }
    return added;
  }

  /** Hands over the pictures and empties the tray. */
  take(): Picture[] {
    const out = this.items;
    this.items = [];
    this.draw();
    return out;
  }

  private draw(): void {
    this.el.hidden = this.items.length === 0;
    this.el.replaceChildren(
      ...this.items.map((p, i) => {
        const tile = document.createElement('span');
        tile.className = 'tile';
        const img = document.createElement('img');
        img.src = p.url;
        img.alt = `Picture ${i + 1}`;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.title = 'Leave this picture out';
        remove.setAttribute('aria-label', remove.title);
        remove.append(icon('close'));
        remove.addEventListener('click', () => {
          this.items.splice(i, 1);
          this.draw();
        });
        tile.append(img, remove);
        return tile;
      }),
    );
    this.changed();
  }
}

/**
 * A camera view over the card: pick a camera (an iPhone nearby is one of
 * them), press Take, and the picture joins the message.
 */
export function openCamera(over: HTMLElement, done: (p: Picture) => void, fail: (why: string) => void): void {
  if (!navigator.mediaDevices?.getUserMedia) return fail('This Mac gives the app no camera.');
  const box = document.createElement('div');
  box.className = 'assistant-camera';
  const video = document.createElement('video');
  video.playsInline = true;
  video.muted = true;
  const pick = document.createElement('select');
  pick.setAttribute('aria-label', 'Camera');
  const hint = document.createElement('p');
  hint.textContent = 'Your iPhone shows up here as a camera when it is near this Mac, signed in to the same Apple Account.';
  const row = document.createElement('div');
  row.className = 'row';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  const take = document.createElement('button');
  take.type = 'button';
  take.className = 'assistant-send';
  take.append(icon('take-photo'), 'Take');
  row.append(pick, cancel, take);
  box.append(video, hint, row);
  over.append(box);
  over.classList.add('with-camera');
  take.disabled = true;
  video.addEventListener('playing', () => (take.disabled = false));

  let stream: MediaStream | null = null;
  const stop = (): void => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  };
  const close = (): void => {
    stop();
    box.remove();
    over.classList.remove('with-camera');
  };
  const start = async (deviceId?: string): Promise<void> => {
    stop();
    take.disabled = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1920 } } : { width: { ideal: 1920 } },
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
    } catch (error) {
      close();
      const name = error instanceof DOMException ? error.name : '';
      fail(
        name === 'NotAllowedError'
          ? 'Step Inside may not use the camera. Allow it in System Settings › Privacy & Security › Camera, then try again.'
          : name === 'NotFoundError'
            ? 'No camera found. Bring your iPhone near the Mac, or attach a photo instead.'
            : `The camera did not start: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    // Names of cameras are only given once one is in use.
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const current = stream?.getVideoTracks()[0]?.getSettings().deviceId;
    pick.replaceChildren(
      ...cameras.map((c, i) => {
        const o = document.createElement('option');
        o.value = c.deviceId;
        o.textContent = c.label || `Camera ${i + 1}`;
        o.selected = c.deviceId === current;
        return o;
      }),
    );
    pick.hidden = cameras.length < 2;
    // The first time, an iPhone beats the built-in camera: it takes the better photo.
    const phone = cameras.find((c) => /iphone|ipad|continuity/i.test(c.label));
    if (!deviceId && phone && phone.deviceId !== current) void start(phone.deviceId);
  };
  pick.addEventListener('change', () => void start(pick.value));
  cancel.addEventListener('click', close);
  take.addEventListener('click', () => {
    void pictureOf(video)
      .then((p) => {
        close();
        done(p);
      })
      .catch(() => fail('The camera gave no picture. Try again.'));
  });
  box.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  });
  void start();
}
