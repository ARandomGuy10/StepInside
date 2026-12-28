/**
 * Talk while you walk: hold Space, say what should change ("make this wall
 * darker", "swap that sofa for a corner one"), let go, and it goes to Claude
 * as if typed. The Mac turns speech into words (desktop/native/listen.swift),
 * on the Mac itself where it can. What is under the pointer and in the
 * middle of the view goes with it, so "this" and "that" mean something.
 */
import type { MacBridge, VoiceEvent } from '../mac';
import { icon } from '../ui/icons';

export interface VoiceHost {
  /** Sends what was said to Claude. */
  heard(text: string): void;
  note(text: string): void;
}

const typing = (el: EventTarget | null): boolean =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);

export function connectVoice(bridge: MacBridge, host: VoiceHost): { button: HTMLButtonElement } | null {
  const voice = bridge.voice;
  if (!voice) return null;

  const pill = document.createElement('div');
  pill.id = 'talk';
  pill.hidden = true;
  pill.setAttribute('role', 'status');
  pill.setAttribute('aria-live', 'polite');
  const dot = document.createElement('span');
  dot.className = 'talk-dot';
  dot.append(icon('mic'));
  const words = document.createElement('span');
  words.className = 'talk-words';
  pill.append(dot, words);
  document.body.append(pill);

  // The mic button beside the box does the same as holding Space: press and hold it.
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'assistant-tool';
  button.title = 'Hold to talk (or hold Space anywhere in the view)';
  button.setAttribute('aria-label', button.title);
  button.append(icon('mic'));

  let held = false;
  let heard = '';
  let hideTimer = 0;

  const show = (text: string, state: 'listening' | 'thinking' | 'error'): void => {
    window.clearTimeout(hideTimer);
    pill.hidden = false;
    pill.dataset.state = state;
    words.textContent = text;
  };
  const hide = (after = 0): void => {
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => (pill.hidden = true), after);
  };

  const start = (): void => {
    if (held) return;
    held = true;
    heard = '';
    button.classList.add('on');
    show('Listening… let go when you are done', 'listening');
    voice.start();
  };
  const stop = (): void => {
    if (!held) return;
    held = false;
    button.classList.remove('on');
    show(heard || 'Getting the words…', 'thinking');
    voice.stop();
  };

  voice.onEvent((e: VoiceEvent) => {
    if (e.type === 'partial') {
      heard = e.text;
      show(e.text, held ? 'listening' : 'thinking');
    } else if (e.type === 'final') {
      const text = e.text.trim();
      if (text) {
        hide();
        host.heard(text);
      } else {
        show('Didn\u2019t catch that. Hold Space and speak, then let go.', 'error');
        hide(2500);
      }
    } else if (e.type === 'error') {
      held = false;
      button.classList.remove('on');
      show(e.message, 'error');
      hide(6000);
      host.note(e.message);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
    e.preventDefault();
    start();
  });
  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !held) return;
    e.preventDefault();
    stop();
  });
  // Letting go of the window counts as letting go of the key.
  window.addEventListener('blur', stop);
  button.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    start();
  });
  button.addEventListener('pointerup', stop);
  button.addEventListener('pointercancel', stop);
  return { button };
}
