/**
 * Homes made in the app, such as one Claude built from a floor plan
 * picture. They are kept with the owner's settings (on the Mac, in
 * Application Support; on the website, in the browser) and listed after
 * the homes that ship with Step Inside.
 */
import type { HomeEntry } from './homes';
import type { BuiltLevel } from './core/planImport';
import { keep } from './mac';

const KEY = 'stepinside.homes';

interface Stored {
  id: string;
  title: string;
  about: string;
  units?: HomeEntry['units'];
  levels: BuiltLevel[];
  made: string;
}

function read(): Stored[] {
  try {
    const parsed: unknown = JSON.parse(keep.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as Stored[]).filter((h) => h && typeof h.id === 'string' && Array.isArray(h.levels) && h.levels.length > 0) : [];
  } catch {
    return [];
  }
}

export function customHomes(): HomeEntry[] {
  return read().map((h) => ({ id: h.id, title: h.title, about: h.about, units: h.units, levels: h.levels.map((l) => ({ name: l.name, elevation: l.elevation, json: l.json })) }));
}

/** Keeps a new home and returns its id, which is new even if the title is not. */
export function saveCustomHome(home: { title: string; about: string; units?: HomeEntry['units']; levels: BuiltLevel[] }, taken: readonly string[]): string {
  const all = read();
  const base = `my-${home.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'home'}`;
  const used = new Set([...taken, ...all.map((h) => h.id)]);
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  all.push({ id, ...home, made: new Date().toISOString() });
  keep.setItem(KEY, JSON.stringify(all));
  return id;
}
