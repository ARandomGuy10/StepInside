// The app's small Swift helpers (desktop/native/), built by scripts/build.mjs with the Mac's own swiftc:
//   stepinside-listen   hold-to-talk, with the Mac's speech recognition
//   stepinside-capture  a 3D model of a real piece of furniture from photos (Apple's Object Capture)
// In the installed app they sit outside the app's archive (asarUnpack), where they can run.
import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export function helperPath(here: string, name: string): string {
  return join(here, 'native', name).replace(`app.asar${'/'}`, `app.asar.unpacked/`);
}

/** Why a helper can't be used here, or null when it can. */
export function helperProblem(here: string, name: string, what: string): string | null {
  if (process.platform !== 'darwin') return `${what} needs a Mac.`;
  if (!existsSync(helperPath(here, name))) {
    return `${what} needs the Xcode command line tools to build. In Terminal run xcode-select --install, then build the app again with ./scripts/mac-app.sh.`;
  }
  return null;
}

export type VoiceEvent =
  | { type: 'listening' }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  | { type: 'error'; message: string; denied?: boolean };

/**
 * Hold-to-talk. The helper starts on first use and stays running, so the
 * next press starts listening at once; it quits with the app.
 */
export function createVoice(here: string, emit: (e: VoiceEvent) => void) {
  const NAME = 'stepinside-listen';
  let child: ChildProcessWithoutNullStreams | null = null;

  const problem = (): string | null => {
    const p = helperProblem(here, NAME, 'Talking to Claude');
    if (p) return p;
    // macOS asks the app for permission to use speech recognition, and the plain Electron
    // that `npm start` opens doesn't say what it is for, so macOS would stop the helper.
    if (!app.isPackaged && !process.env.STEPINSIDE_VOICE) {
      return 'Talking to Claude works in the installed app. Build it with ./scripts/mac-app.sh (without --run).';
    }
    return null;
  };

  const ensure = (): ChildProcessWithoutNullStreams => {
    if (child && child.exitCode === null) return child;
    const c = spawn(helperPath(here, NAME), [], { stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: c.stdout }).on('line', (line) => {
      try {
        const e = JSON.parse(line) as VoiceEvent | { type: 'ready' };
        if (e.type !== 'ready') emit(e);
      } catch {
        // not a line meant for us
      }
    });
    c.stderr.on('data', () => {});
    c.on('exit', (code, signal) => {
      if (child === c) child = null;
      // Stopped by macOS: usually permission for the microphone or speech was refused.
      if (signal === 'SIGABRT' || signal === 'SIGKILL') {
        emit({ type: 'error', denied: true, message: 'macOS stopped listening. Allow Step Inside in System Settings › Privacy & Security › Microphone and Speech Recognition, then try again.' });
      } else if (code) {
        emit({ type: 'error', message: 'Listening stopped unexpectedly. Try again.' });
      }
    });
    c.on('error', (error) => emit({ type: 'error', message: `Listening could not start: ${error.message}` }));
    child = c;
    return c;
  };

  return {
    problem,
    start(): void {
      const p = problem();
      if (p) return emit({ type: 'error', message: p });
      ensure().stdin.write('start\n');
    },
    stop(): void {
      if (child && child.exitCode === null) child.stdin.write('stop\n');
    },
    quit(): void {
      if (child && child.exitCode === null) child.stdin.write('quit\n');
      child = null;
    },
  };
}

export type CaptureEvent =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; id: string; size: [number, number, number] }
  | { type: 'error'; message: string };

/**
 * Object Capture: photos of a real piece, all round it, into a 3D model.
 * One at a time; the model goes into ~/Documents/Step Inside/Captures/<id>.usdz.
 */
export function createCapture(here: string, captures: string, emit: (e: CaptureEvent) => void) {
  const NAME = 'stepinside-capture';
  let child: ChildProcessWithoutNullStreams | null = null;
  return {
    problem: (): string | null => helperProblem(here, NAME, 'Making a piece from photos'),
    start(folder: string): void {
      const p = helperProblem(here, NAME, 'Making a piece from photos');
      if (p) return emit({ type: 'error', message: p });
      if (child) return emit({ type: 'error', message: 'A piece is already being made. Wait for it, or stop it first.' });
      const id = `capture-${Date.now().toString(36)}`;
      const out = join(captures, `${id}.usdz`);
      let finished = false;
      const c = spawn(helperPath(here, NAME), [folder, out], { stdio: ['pipe', 'pipe', 'pipe'] });
      child = c;
      createInterface({ input: c.stdout }).on('line', (line) => {
        try {
          const e = JSON.parse(line) as { type: string; fraction?: number; size?: number[]; message?: string };
          if (e.type === 'progress') emit({ type: 'progress', fraction: Number(e.fraction) || 0 });
          else if (e.type === 'done') {
            finished = true;
            const [w, h, d] = (e.size ?? []).map(Number);
            emit({ type: 'done', id, size: [w || 1, h || 1, d || 1] });
          } else if (e.type === 'error') {
            finished = true;
            emit({ type: 'error', message: String(e.message) });
          }
        } catch {
          // not a line meant for us
        }
      });
      c.stderr.on('data', () => {});
      c.on('exit', () => {
        if (child === c) child = null;
        if (!finished) emit({ type: 'error', message: 'Making the piece stopped before it finished.' });
      });
      c.on('error', (error) => emit({ type: 'error', message: `Could not start: ${error.message}` }));
    },
    stop(): void {
      child?.stdin.end();
      child?.kill();
      child = null;
    },
  };
}
