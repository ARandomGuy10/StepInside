import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createStore, homeFile } from '../src/store';

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'stepinside-'));
  return { dir, store: createStore({ homesDir: join(dir, 'Homes'), settingsFile: join(dir, 'app', 'settings.json'), now: () => new Date('2026-12-28T10:00:00Z') }) };
};

describe('the store', () => {
  it('keeps a home as a readable file and gives it back as the page wrote it', () => {
    const { dir, store } = fresh();
    const floors = [`${JSON.stringify({ name: 'Ground', rooms: [] }, null, 2)}\n`, `${JSON.stringify({ name: 'First', rooms: [] }, null, 2)}\n`];
    expect(store.set('stepinside.kept.villa-d', JSON.stringify(floors))).toBe(true);
    const file = JSON.parse(readFileSync(join(dir, 'Homes', 'villa-d.json'), 'utf8'));
    expect(file).toEqual({ home: 'villa-d', savedAt: '2026-12-28T10:00:00.000Z', floors: [{ name: 'Ground', rooms: [] }, { name: 'First', rooms: [] }] });
    expect(JSON.parse(store.get('stepinside.kept.villa-d')!)).toEqual(floors);
  });

  it('keeps everything else in settings, across restarts', () => {
    const { dir, store } = fresh();
    store.set('stepinside.units', 'ft');
    const again = createStore({ homesDir: join(dir, 'Homes'), settingsFile: join(dir, 'app', 'settings.json') });
    expect(again.get('stepinside.units')).toBe('ft');
    again.remove('stepinside.units');
    expect(again.get('stepinside.units')).toBeNull();
  });

  it('answers null for what was never kept, and removes a home', () => {
    const { dir, store } = fresh();
    expect(store.get('stepinside.kept.apartment')).toBeNull();
    store.set('stepinside.kept.apartment', JSON.stringify(['{}']));
    store.remove('stepinside.kept.apartment');
    expect(existsSync(join(dir, 'Homes', 'apartment.json'))).toBe(false);
  });

  it('never writes outside the Homes folder', () => {
    expect(homeFile('stepinside.kept.../../etc/passwd')).toBe('-etc-passwd.json');
  });
});
