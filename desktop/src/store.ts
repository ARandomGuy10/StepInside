// What the page keeps between visits, as files on the Mac instead of in a browser.
//
// The page asks for keys, as it does of localStorage on the website (src/mac.ts):
// - "stepinside.kept.<home>" is a home as last kept (the Keep button). It goes in
//   ~/Documents/Step Inside/Homes/<home>.json, readable and easy to back up or send.
// - Everything else (units, saved views, notes, prices, your own pieces, which home was
//   open last) goes in settings.json in the app's own folder (~/Library/Application Support/Step Inside).
//
// Reads come from memory after the first one; every write goes straight to disk, through a
// temporary file, so a crash never leaves half a file.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KEPT = 'stepinside.kept.';

export interface Store {
  get(key: string): string | null;
  set(key: string, value: string): boolean;
  remove(key: string): void;
}

function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/** A home's file name: its id, with nothing that could leave the folder. */
export const homeFile = (key: string): string => `${key.slice(KEPT.length).replace(/[^a-zA-Z0-9_-]+/g, '-') || 'home'}.json`;

export function createStore(opts: { homesDir: string; settingsFile: string; now?: () => Date }): Store {
  const now = opts.now ?? (() => new Date());
  let settings: Record<string, string> | null = null;

  const loadSettings = (): Record<string, string> => {
    if (settings) return settings;
    try {
      const parsed: unknown = JSON.parse(readFileSync(opts.settingsFile, 'utf8'));
      settings = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
    } catch {
      settings = {};
    }
    return settings;
  };

  const saveSettings = (): boolean => {
    try {
      mkdirSync(join(opts.settingsFile, '..'), { recursive: true });
      writeAtomic(opts.settingsFile, `${JSON.stringify(loadSettings(), null, 2)}\n`);
      return true;
    } catch {
      return false;
    }
  };

  return {
    get(key) {
      if (!key.startsWith(KEPT)) return loadSettings()[key] ?? null;
      const file = join(opts.homesDir, homeFile(key));
      if (!existsSync(file)) return null;
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as { floors?: unknown[] };
        if (!Array.isArray(saved.floors)) return null;
        // The page keeps each floor as the text of a layout file (src/core/layout.ts).
        return JSON.stringify(saved.floors.map((f) => (typeof f === 'string' ? f : `${JSON.stringify(f, null, 2)}\n`)));
      } catch {
        return null;
      }
    },
    set(key, value) {
      if (!key.startsWith(KEPT)) {
        loadSettings()[key] = value;
        return saveSettings();
      }
      try {
        const floors = (JSON.parse(value) as unknown[]).map((f) => {
          try {
            return typeof f === 'string' ? JSON.parse(f) : f;
          } catch {
            return f;
          }
        });
        mkdirSync(opts.homesDir, { recursive: true });
        const home = key.slice(KEPT.length);
        writeAtomic(join(opts.homesDir, homeFile(key)), `${JSON.stringify({ home, savedAt: now().toISOString(), floors }, null, 2)}\n`);
        return true;
      } catch {
        return false;
      }
    },
    remove(key) {
      if (!key.startsWith(KEPT)) {
        delete loadSettings()[key];
        saveSettings();
        return;
      }
      rmSync(join(opts.homesDir, homeFile(key)), { force: true });
    },
  };
}
