/**
 * "Ask Claude": a chat card over the 3D view, in the Mac app only.
 *
 * The owner types what they want ("make the master bedroom calmer"), the app
 * runs the Claude Code installed on this Mac (desktop/src/assistant.ts), and
 * Claude changes the home through the tools in tools.ts. Each change goes
 * into the undo history like any other, so it shows at once, Undo takes it
 * back, and the tape at the bottom of the panel offers Keep and Discard.
 */
import type { History } from '../core/history';
import type { Scene } from '../core/scene';
import type { HomeEntry } from '../homes';
import { mac, type AssistantEvent, type ClaudeStatus } from '../mac';
import { icon } from '../ui/icons';
import { runTool, type HomeState } from './tools';
import { Attachments, openCamera, pictureOf, type Picture } from './pictures';
import { OptionsStrip } from './options';
import { connectVoice } from './voice';
import { buildHome, type PlanSpec } from '../core/planImport';
import { SceneError } from '../core/scene';
import { HOMES } from '../homes';
import { customHomes, saveCustomHome } from '../customHomes';
import './assistant.css';

export interface AssistantHost {
  home: HomeEntry;
  history: History<readonly Scene[]>;
  level(): number;
  room(): string | undefined;
  mode(): string;
  selected(): string | undefined;
  /** Puts a floor, or one room of it, on screen. */
  show(level: number, room?: string): void;
  toast(text: string): void;
  /** A picture of the view on screen, as a canvas, drawn on the next frame. */
  look(): Promise<HTMLCanvasElement>;
  /** The part of the view worth showing, in CSS pixels of the view: the room on its own, or beside the panel. */
  focus(): { x: number; y: number; w: number; h: number };
  /** Resolves once the view has stopped moving, such as after flying to a room. */
  still(): Promise<void>;
  /** What the owner is pointing at and what is in the middle of the view, in words for Claude. */
  pointing(): string[];
}

const IDEAS = [
  'Give me three ideas for this room',
  'Turn a floor plan picture into a new home',
  'What isn\'t working in this room?',
  'Make the living room feel warmer',
  'Add a reading chair to the master bedroom',
];

const INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash';

export function connectAssistant(host: AssistantHost): void {
  if (!mac) return;
  const bridge = mac;

  // ---- The page ----

  const open = document.createElement('button');
  open.id = 'ask-claude';
  open.title = 'Ask Claude to change the home (⌘K)';
  open.append(icon('ask'), 'Ask Claude');

  const card = document.createElement('section');
  card.id = 'assistant';
  card.hidden = true;
  card.setAttribute('aria-label', 'Ask Claude');

  const head = document.createElement('header');
  const title = document.createElement('strong');
  title.textContent = 'Claude';
  const status = document.createElement('span');
  status.className = 'assistant-status';
  const fresh = document.createElement('button');
  fresh.title = 'New conversation';
  fresh.setAttribute('aria-label', fresh.title);
  fresh.append(icon('new-chat'));
  const close = document.createElement('button');
  close.title = 'Close (Esc)';
  close.setAttribute('aria-label', 'Close');
  close.append(icon('close'));
  head.append(title, status, fresh, close);

  const log = document.createElement('div');
  log.className = 'assistant-log';
  log.setAttribute('role', 'log');
  log.setAttribute('aria-live', 'polite');

  const form = document.createElement('form');
  const input = document.createElement('textarea');
  input.rows = 1;
  input.placeholder = 'What should change?';
  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'assistant-send';
  const tool = (name: string, title: string): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'assistant-tool';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.append(icon(name));
    return b;
  };
  const attach = tool('image', 'Attach a photo: a room you like, a sofa, a tile, or a floor plan. You can also drop or paste one.');
  const camera = tool('take-photo', 'Take a photo with your iPhone or the Mac\'s camera');
  const files = document.createElement('input');
  files.type = 'file';
  files.accept = 'image/*';
  files.multiple = true;
  files.hidden = true;
  const tray = new Attachments();
  const box = document.createElement('div');
  box.className = 'assistant-box';
  const tools = document.createElement('div');
  tools.className = 'assistant-tools';
  tools.append(attach, camera);
  box.append(tray.el, input);
  form.append(tools, box, send, files);
  card.append(head, log, form);
  document.body.append(open, card);

  const options = new OptionsStrip({ history: host.history, look: host.look, focus: host.focus, still: host.still, toast: host.toast });

  // ---- State ----

  let busy = false;
  let changes = 0;
  let current: HTMLElement | null = null;
  let activity: HTMLElement | null = null;
  let claude: ClaudeStatus | null = null;

  const scrollDown = (): void => {
    log.scrollTop = log.scrollHeight;
  };
  const setBusy = (on: boolean): void => {
    busy = on;
    card.classList.toggle('busy', on);
    send.replaceChildren(icon(on ? 'stop' : 'send'));
    send.title = on ? 'Stop' : 'Send (Return)';
    send.setAttribute('aria-label', send.title);
    status.textContent = on ? 'Working…' : (claude?.version ? `Claude Code ${claude.version}` : '');
  };
  setBusy(false);

  const bubble = (who: 'you' | 'claude' | 'note', text = '', pictures: readonly Picture[] = []): HTMLElement => {
    const el = document.createElement('div');
    el.className = `msg ${who}`;
    if (pictures.length) {
      const row = document.createElement('div');
      row.className = 'pictures';
      for (const p of pictures) {
        const img = document.createElement('img');
        img.src = p.url;
        img.alt = '';
        row.append(img);
      }
      el.append(row);
    }
    if (text) write(el, text);
    log.append(el);
    scrollDown();
    return el;
  };

  const showIdeas = (): void => {
    const box = document.createElement('div');
    box.className = 'assistant-ideas';
    const lead = document.createElement('p');
    lead.textContent = `Ask for a change to ${host.home.title} in your own words${bridge.voice ? ', or hold Space and say it as you walk around' : ''}. Attach a photo of a room you like to match it. Claude changes the home on screen; Undo, Keep and Discard work as usual.`;
    box.append(lead);
    for (const idea of IDEAS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = idea;
      b.addEventListener('click', () => {
        // This one needs the plan first: pick the picture, then say what to do with it.
        if (/floor plan picture/.test(idea)) {
          input.value = 'Build this floor plan as a new home.';
          fit();
          files.click();
          return;
        }
        ask(idea);
      });
      box.append(b);
    }
    log.append(box);
  };

  const showSetup = (s: ClaudeStatus): void => {
    log.replaceChildren();
    const box = document.createElement('div');
    box.className = 'assistant-setup';
    const p = document.createElement('p');
    const code = document.createElement('code');
    const again = document.createElement('button');
    again.type = 'button';
    again.textContent = 'Check again';
    again.addEventListener('click', () => void check(true));
    if (!s.found) {
      p.textContent = 'Step Inside uses the Claude Code on this Mac, with your own Claude plan. It is not installed yet. In Terminal, run:';
      code.textContent = INSTALL;
      const then = document.createElement('p');
      then.textContent = 'then claude auth login to sign in with your Claude plan, and come back here.';
      box.append(p, code, then, again);
    } else {
      p.textContent = 'Claude Code is installed but not signed in. In Terminal, run:';
      code.textContent = 'claude auth login';
      box.append(p, code, again);
    }
    log.append(box);
  };

  async function check(refresh = false): Promise<boolean> {
    status.textContent = 'Looking for Claude Code…';
    claude = await bridge.assistant.status(refresh).catch(() => ({ found: false }));
    setBusy(busy);
    const ready = claude.found && claude.signedIn !== false;
    form.hidden = !ready;
    if (!ready) showSetup(claude);
    else if (!log.childElementCount) showIdeas();
    return ready;
  }

  const show = (on: boolean): void => {
    card.hidden = !on;
    open.hidden = on;
    if (on) {
      void check();
      input.focus();
    }
  };

  // ---- Talking ----

  function context(): string {
    const lines = [
      `Home: ${host.home.title}${host.home.design ? `, ${host.home.design.name}` : ''}`,
      `Floor on screen: ${host.home.levels[host.level()]?.name} (floor ${host.level()})`,
      `Room on its own: ${host.room() ?? 'none'}`,
      `Mode: ${host.mode()}`,
      `Selected piece: ${host.selected() ?? 'none'}`,
      ...host.pointing(),
    ];
    return lines.join('\n');
  }

  function ask(text: string): void {
    const pictures = tray.count ? tray.take() : [];
    const words = text.trim() || (pictures.length ? 'Make the room on screen look like this.' : '');
    if (!words || busy) return;
    log.querySelector('.assistant-ideas')?.remove();
    bubble('you', text.trim(), pictures);
    input.value = '';
    fit();
    changes = 0;
    current = null;
    activity = bubble('note', 'Thinking…');
    setBusy(true);
    // Everything Claude changes in one answer undoes as one step.
    host.history.beginGesture();
    options.begin(host.history.current);
    bridge.assistant.send(words, context(), pictures.map(({ mediaType, data }) => ({ mediaType, data })));
  }

  bridge.assistant.onEvent((e: AssistantEvent) => {
    if (e.type === 'text') {
      activity?.remove();
      activity = null;
      current = bubble('claude', e.text);
    } else if (e.type === 'activity' || e.type === 'status') {
      if (!activity) activity = bubble('note');
      activity.textContent = e.text;
      scrollDown();
    } else if (e.type === 'done') {
      // With options, the home goes back to how it was and the options sit side by side to pick from.
      const offered = options.count > 0 && options.original;
      if (offered) host.history.preview(offered);
      host.history.endGesture();
      if (offered) {
        changes = 0;
        void options.present();
      }
      activity?.remove();
      activity = null;
      if (e.error) bubble('note', e.error).classList.add('error');
      else if (changes > 0) {
        bubble('note', `${changes} ${changes === 1 ? 'change' : 'changes'} on screen. One Undo (⌘Z) takes back this whole answer; Keep in the panel saves it.`).classList.add('changed');
      }
      if (offered) bubble('note', `${options.count} options side by side at the top of the view. Click one to see it on the home.`).classList.add('changed');
      else if (!current && !e.error && changes === 0) bubble('note', 'Done.');
      setBusy(false);
      input.focus();
    }
  });

  bridge.assistant.onToolCall(async (call) => {
    if (call.name === 'build_home') {
      const spec = call.args as unknown as PlanSpec;
      let levels;
      try {
        levels = buildHome(spec);
      } catch (error) {
        if (error instanceof SceneError) return { text: `Not built yet. Fix these and call build_home again:\n- ${error.issues.join('\n- ')}`, isError: true };
        throw error;
      }
      const rooms = levels.reduce((n, l) => n + l.json.rooms.length, 0);
      const id = saveCustomHome(
        { title: String(spec.title || 'New home'), about: `Built by Claude from a floor plan: ${levels.length} ${levels.length === 1 ? 'floor' : 'floors'}, ${rooms} rooms.`, units: spec.units, levels },
        [...HOMES, ...customHomes()].map((h) => h.id),
      );
      // Open it once Claude has its answer.
      window.setTimeout(() => {
        const next = new URLSearchParams(window.location.search);
        next.set('home', id);
        next.delete('all');
        window.location.search = next.toString();
      }, 2500);
      return { text: `Built "${spec.title}" with ${levels.length} floor(s) and ${rooms} rooms. It is kept in the app's list of homes and opens on screen in a moment, so end your answer here; further changes wait for the owner's next message.` };
    }
    if (call.name === 'save_option') {
      const n = await options.save(String(call.args.name ?? ''), String(call.args.about ?? ''));
      return { text: `Saved option ${n}. Call start_over before making the next one.` };
    }
    if (call.name === 'start_over') {
      const base = options.original;
      if (!base) return { text: 'Nothing to start over from.', isError: true };
      host.history.preview(base);
      return { text: `The home is back as it was. ${options.count} option${options.count === 1 ? '' : 's'} saved.` };
    }
    if (call.name === 'look') {
      await Promise.race([host.still(), new Promise((r) => setTimeout(r, 4000))]);
      const view = await Promise.race([host.look(), new Promise<null>((r) => setTimeout(() => r(null), 5000))]);
      if (!view) return { text: 'The view did not draw. Try again in a moment.', isError: true };
      const p = await pictureOf(view, 1280);
      return { text: 'The view on screen now. Room names and sizes are not drawn in it; get_home has them.', image: { mediaType: p.mediaType, data: p.data } };
    }
    const state: HomeState = {
      home: {
        title: host.home.title,
        design: host.home.design?.name,
        units: host.home.units ?? 'm',
        floors: host.home.levels.map((l) => l.name),
      },
      scenes: host.history.current,
      level: host.level(),
      room: host.room(),
      mode: host.mode(),
      selected: host.selected(),
    };
    const out = runTool(state, call.name, call.args);
    if (out.scenes) {
      host.history.preview(out.scenes);
      changes++;
    }
    if (out.show) host.show(out.show.level, out.show.room);
    return { text: out.text, isError: out.isError };
  });

  // ---- Talking: hold Space, speak, let go ----

  const talk = connectVoice(bridge, {
    heard: (text) => {
      if (card.hidden) show(true);
      // While Claude is still answering, the words wait in the box.
      if (busy) {
        input.value = text;
        fit();
      } else {
        ask(text);
      }
    },
    note: () => {},
  });
  if (talk) tools.append(talk.button);

  // ---- Controls ----

  const fit = (): void => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
    input.style.overflowY = input.scrollHeight > 140 ? 'auto' : 'hidden';
  };
  input.addEventListener('input', fit);
  input.addEventListener('keydown', (e) => {
    // Keys typed here are words, not the viewer's shortcuts (W A S D, T, numbers).
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      ask(input.value);
    } else if (e.key === 'Escape') {
      show(false);
    }
  });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  tray.onChange(() => {
    input.placeholder = tray.count ? 'What should change? (or just send: match this)' : 'What should change?';
    scrollDown();
  });
  const added = (n: number): void => {
    if (!n) host.toast('That is not a picture Step Inside can read. Try a JPEG or PNG.');
    input.focus();
  };
  attach.addEventListener('click', () => files.click());
  files.addEventListener('change', () => {
    const chosen = [...(files.files ?? [])];
    files.value = '';
    void tray.addFiles(chosen).then(added);
  });
  camera.addEventListener('click', () => {
    openCamera(
      card,
      (p) => {
        tray.add(p);
        input.focus();
      },
      (why) => bubble('note', why).classList.add('error'),
    );
  });
  input.addEventListener('paste', (e) => {
    const pics = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!pics.length) return;
    e.preventDefault();
    void tray.addFiles(pics).then(added);
  });
  // Pictures dropped anywhere on the card, or on the view while the card is open.
  const dropping = (e: DragEvent): boolean => !card.hidden && !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragover', (e) => {
    if (!dropping(e)) return;
    e.preventDefault();
    card.classList.add('drop');
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) card.classList.remove('drop');
  });
  window.addEventListener('drop', (e) => {
    card.classList.remove('drop');
    if (!dropping(e)) return;
    e.preventDefault();
    void tray.addFiles([...(e.dataTransfer?.files ?? [])]).then(added);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) bridge.assistant.stop();
    else ask(input.value);
  });
  open.addEventListener('click', () => show(true));
  close.addEventListener('click', () => show(false));
  fresh.addEventListener('click', () => {
    if (busy) bridge.assistant.stop();
    bridge.assistant.reset();
    log.replaceChildren();
    void check();
  });
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      show(card.hidden === true);
    }
  });
}

/** Claude's answer as paragraphs and lists, with **bold**. Text only: nothing in it can run. */
function write(el: HTMLElement, text: string): void {
  let list: HTMLUListElement | null = null;
  for (const line of text.split('\n')) {
    const bullet = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      if (!list) {
        list = document.createElement('ul');
        el.append(list);
      }
      const li = document.createElement('li');
      inline(li, bullet[1]);
      list.append(li);
      continue;
    }
    list = null;
    if (!line.trim()) continue;
    const p = document.createElement('p');
    inline(p, line.replace(/^#+\s*/, ''));
    el.append(p);
  }
}

function inline(el: HTMLElement, text: string): void {
  text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).forEach((part) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) {
      const b = document.createElement('strong');
      b.textContent = part.slice(2, -2);
      el.append(b);
    } else if (/^`[^`]+`$/.test(part)) {
      const c = document.createElement('code');
      c.textContent = part.slice(1, -1);
      el.append(c);
    } else if (part) {
      el.append(part);
    }
  });
}
