// What the page can ask of the app: window.stepInside, typed as MacBridge in src/mac.ts.
// Everything goes through the app's main process (main.ts); the page itself gets no Node.
import { contextBridge, ipcRenderer } from 'electron';

type ToolCall = { id: number; name: string; args: Record<string, unknown> };
type ToolResult = { text: string; isError?: boolean; image?: { mediaType: string; data: string } };

const info = ipcRenderer.sendSync('app:info') as { version: string; folder: string };
let toolHandler: ((call: { name: string; args: Record<string, unknown> }) => Promise<ToolResult>) | null = null;

ipcRenderer.on('assistant:tool', async (_e, call: ToolCall) => {
  let result: ToolResult;
  try {
    result = toolHandler ? await toolHandler({ name: call.name, args: call.args ?? {} }) : { text: 'No home is open in Step Inside right now.', isError: true };
  } catch (error) {
    result = { text: `That did not work: ${error instanceof Error ? error.message : String(error)}`, isError: true };
  }
  ipcRenderer.send('assistant:tool-result', call.id, result);
});

contextBridge.exposeInMainWorld('stepInside', {
  version: info.version,
  folder: info.folder,
  store: {
    get: (key: string) => ipcRenderer.sendSync('store:get', key) as string | null,
    set: (key: string, value: string) => ipcRenderer.sendSync('store:set', key, value) as boolean,
    remove: (key: string) => void ipcRenderer.sendSync('store:remove', key),
  },
  assistant: {
    status: (refresh?: boolean) => ipcRenderer.invoke('assistant:status', !!refresh),
    send: (text: string, context: string, images?: unknown[]) => ipcRenderer.send('assistant:send', text, context, images ?? []),
    stop: () => ipcRenderer.send('assistant:stop'),
    reset: () => ipcRenderer.send('assistant:reset'),
    onEvent: (listener: (event: unknown) => void) => {
      ipcRenderer.removeAllListeners('assistant:event');
      ipcRenderer.on('assistant:event', (_e, event) => listener(event));
    },
    onToolCall: (handler: typeof toolHandler) => {
      toolHandler = handler;
    },
  },
  voice: {
    problem: () => ipcRenderer.invoke('voice:problem') as Promise<string | null>,
    start: () => ipcRenderer.send('voice:start'),
    stop: () => ipcRenderer.send('voice:stop'),
    onEvent: (listener: (event: unknown) => void) => {
      ipcRenderer.removeAllListeners('voice:event');
      ipcRenderer.on('voice:event', (_e, event) => listener(event));
    },
  },
  capture: {
    problem: () => ipcRenderer.invoke('capture:problem') as Promise<string | null>,
    pick: () => ipcRenderer.invoke('capture:pick') as Promise<string | null>,
    start: (folder: string) => ipcRenderer.send('capture:start', folder),
    stop: () => ipcRenderer.send('capture:stop'),
    onEvent: (listener: (event: unknown) => void) => {
      ipcRenderer.removeAllListeners('capture:event');
      ipcRenderer.on('capture:event', (_e, event) => listener(event));
    },
  },
  saveFile: (name: string, data: ArrayBuffer | string) => ipcRenderer.invoke('app:save-file', name, data),
  reveal: (sub = '') => ipcRenderer.send('app:reveal', sub),
});
