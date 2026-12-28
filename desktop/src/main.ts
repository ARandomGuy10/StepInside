// Step Inside for Mac.
//
// The window shows the same viewer as the website (studio.html, built by Vite), served from inside
// the app at app://stepinside/ so nothing listens on the network. What only an app can do is here:
// homes and settings kept as files (store.ts), pictures and layout files saved straight into
// ~/Documents/Step Inside, and Claude, run on the Claude Code installed on this Mac (assistant.ts).
// The page reaches these through preload.ts; src/mac.ts is the page's side.
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell, type MenuItemConstructorOptions } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanImages, createAssistant, type AssistantEvent, type ToolResult } from './assistant';
import { claudeFinder } from './claude';
import { createStore } from './store';
import { createCapture, createVoice, type CaptureEvent, type VoiceEvent } from './native';

const here = join(fileURLToPath(import.meta.url), '..'); // dist/, next to web/ and preload.cjs
const web = join(here, 'web');
const ORIGIN = 'app://stepinside';

app.setName('Step Inside');
// The 3D view is the whole app: always use the faster graphics chip of a Mac that has two,
// and don't let an old list of troublesome GPUs turn off WebGL features.
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

// app:// behaves like a website's own address: fetch, storage and modules all work.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();

const folder = join(app.getPath('documents'), 'Step Inside');
const store = createStore({ homesDir: join(folder, 'Homes'), settingsFile: join(app.getPath('userData'), 'settings.json') });
const claude = claudeFinder();
let win: BrowserWindow | null = null;

// ---- Claude: tool calls go to the window and come back with what happened ----

const pending = new Map<number, (r: ToolResult) => void>();
let nextCall = 1;
const callTool = (name: string, args: Record<string, unknown>): Promise<ToolResult> =>
  new Promise((resolve) => {
    if (!win || win.isDestroyed()) return resolve({ text: 'The Step Inside window is closed.', isError: true });
    const id = nextCall++;
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ text: 'The window did not answer. The owner may have switched to another home.', isError: true });
    }, 30_000);
    pending.set(id, (r) => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(r);
    });
    win.webContents.send('assistant:tool', { id, name, args });
  });
ipcMain.on('assistant:tool-result', (_e, id: number, result: ToolResult) =>
  pending.get(id)?.({ text: String(result?.text ?? ''), isError: !!result?.isError, image: cleanImages(result?.image ? [result.image] : [])[0] }),
);

const emit = (event: AssistantEvent): void => {
  if (win && !win.isDestroyed()) win.webContents.send('assistant:event', event);
};
const assistant = createAssistant({
  cwd: app.getPath('userData'),
  status: () => claude.status(),
  env: () => claude.env(),
  callTool,
  emit,
});

ipcMain.handle('assistant:status', (_e, refresh: boolean) => claude.status(!!refresh));
ipcMain.on('assistant:send', (_e, text: string, context: string, images: unknown) => void assistant.send(String(text), String(context), cleanImages(images)));
ipcMain.on('assistant:stop', () => assistant.stop());

// ---- Hold-to-talk ----

const voice = createVoice(here, (e: VoiceEvent) => {
  if (win && !win.isDestroyed()) win.webContents.send('voice:event', e);
});
ipcMain.handle('voice:problem', () => voice.problem());
ipcMain.on('voice:start', () => voice.start());
ipcMain.on('voice:stop', () => voice.stop());
app.on('will-quit', () => voice.quit());

// ---- A real piece of furniture from photos (Object Capture) ----

const captures = join(folder, 'Captures');
const capture = createCapture(here, captures, (e: CaptureEvent) => {
  if (win && !win.isDestroyed()) win.webContents.send('capture:event', e);
});
ipcMain.handle('capture:problem', () => capture.problem());
ipcMain.handle('capture:pick', async () => {
  const options = { title: 'The folder of photos of your piece', buttonLabel: 'Make the piece', properties: ['openDirectory' as const] };
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? null : (r.filePaths[0] ?? null);
});
ipcMain.on('capture:start', (_e, dir: string) => {
  mkdirSync(captures, { recursive: true });
  capture.start(String(dir));
});
ipcMain.on('capture:stop', () => capture.stop());
app.on('will-quit', () => capture.stop());
ipcMain.on('assistant:reset', () => assistant.reset());

// ---- Files ----

ipcMain.on('store:get', (e, key: string) => (e.returnValue = store.get(String(key))));
ipcMain.on('store:set', (e, key: string, value: string) => (e.returnValue = store.set(String(key), String(value))));
ipcMain.on('store:remove', (e, key: string) => {
  store.remove(String(key));
  e.returnValue = true;
});
ipcMain.on('app:info', (e) => (e.returnValue = { version: app.getVersion(), folder }));

/** Which folder of ~/Documents/Step Inside a file goes in, by its kind. */
export function subfolderFor(name: string): string {
  const ext = extname(name).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return 'Pictures';
  if (['.webm', '.mp4', '.mov'].includes(ext)) return 'Videos';
  if (ext === '.json') return 'Layouts';
  if (ext === '.pdf') return 'Drawings';
  return 'Files';
}

/** A free name in the folder: "plan.pdf", then "plan 2.pdf". */
function freePath(dir: string, name: string): string {
  const ext = extname(name);
  const stem = basename(name, ext);
  let path = join(dir, name);
  for (let n = 2; existsSync(path); n++) path = join(dir, `${stem} ${n}${ext}`);
  return path;
}

ipcMain.handle('app:save-file', async (_e, name: string, data: ArrayBuffer | string) => {
  try {
    const safe = basename(String(name)).replace(/[/\\:]/g, '-') || 'file';
    const dir = join(folder, subfolderFor(safe));
    mkdirSync(dir, { recursive: true });
    const path = freePath(dir, safe);
    await writeFile(path, typeof data === 'string' ? data : Buffer.from(data));
    return path;
  } catch {
    return null;
  }
});
ipcMain.on('app:reveal', (_e, sub: string) => {
  const dir = join(folder, ['Homes', 'Pictures', 'Layouts', 'Videos', 'Drawings'].includes(sub) ? sub : '');
  mkdirSync(dir, { recursive: true });
  void shell.openPath(dir);
});

// ---- The window ----

function openWindow(): void {
  const last = store.get('stepinside.lastHome');
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 680,
    title: 'Step Inside',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 13 },
    backgroundColor: '#2b2824',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: join(here, 'preload.cjs') },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => {
    win = null;
    assistant.stop();
  });
  // Links to other sites open in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(`${ORIGIN}/`)) return;
    e.preventDefault();
    if (/^https?:/.test(url)) void shell.openExternal(url);
  });
  void win.loadURL(`${ORIGIN}/studio.html${last ? `?home=${encodeURIComponent(last)}` : ''}`);
}

function serveApp(): void {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let path = decodeURIComponent(url.pathname);
    if (path === '/' || path === '') path = '/studio.html';
    // The website's own pages (landing, sign-up, account) aren't part of the app.
    if (/^\/(index|signup|login|account|request)\.html$/.test(path)) path = '/studio.html';
    // Pieces made from photos live in Documents › Step Inside › Captures.
    const made = /^\/captures\/(capture-[a-z0-9]+\.usdz)$/.exec(path);
    if (made) {
      const model = join(folder, 'Captures', made[1]);
      return existsSync(model) ? net.fetch(pathToFileURL(model).toString()) : new Response('Not found', { status: 404 });
    }
    const file = normalize(join(web, path));
    if (!file.startsWith(web + sep) || !existsSync(file)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

/** Pictures, tour videos, PDFs and layout files go straight into ~/Documents/Step Inside, no dialog. */
function saveDownloads(): void {
  session.defaultSession.on('will-download', (_e, item) => {
    const dir = join(folder, subfolderFor(item.getFilename()));
    mkdirSync(dir, { recursive: true });
    item.setSavePath(freePath(dir, item.getFilename()));
  });
}

function setMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'Show Step Inside Folder', accelerator: 'Cmd+Shift+O', click: () => void shell.openPath((mkdirSync(folder, { recursive: true }), folder)) },
        { label: 'Show Saved Homes', click: () => void shell.openPath((mkdirSync(join(folder, 'Homes'), { recursive: true }), join(folder, 'Homes'))) },
        { label: 'Show Pictures', click: () => void shell.openPath((mkdirSync(join(folder, 'Pictures'), { recursive: true }), join(folder, 'Pictures'))) },
        { type: 'separator' },
        { label: 'All Homes', click: () => void win?.loadURL(`${ORIGIN}/studio.html?all`) },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on('second-instance', () => {
  if (!win) return openWindow();
  if (win.isMinimized()) win.restore();
  win.focus();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (!win) openWindow();
});

void app.whenReady().then(() => {
  serveApp();
  saveDownloads();
  setMenu();
  openWindow();
  // Looked for now, so the first question doesn't wait for it.
  void claude.status();
});
