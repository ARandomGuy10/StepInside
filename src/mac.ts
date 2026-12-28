/**
 * The Mac app's side of the page. In the Mac app (desktop/), a small
 * preload script puts `window.stepInside` on the page: the things only the
 * app can do, such as keeping homes as files in ~/Documents/Step Inside and
 * running Claude. In a browser it is missing, and everything falls back to
 * what the website does.
 */

/** One thing the assistant tells the page while it answers. */
export type AssistantEvent =
  | { type: 'text'; text: string }
  | { type: 'activity'; text: string }
  | { type: 'done'; error?: string }
  | { type: 'status'; text: string };

/** What the Mac heard while the Talk key is held. */
export type VoiceEvent =
  | { type: 'listening' }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  | { type: 'error'; message: string; denied?: boolean };

/** How making a piece from photos is going. `size` is the model's own, in metres when the photos had depth. */
export type CaptureEvent =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; id: string; size: [number, number, number] }
  | { type: 'error'; message: string };

/** A tool call from Claude, carried out by the page on the home on screen. */
export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

/** A picture for Claude, as base64 without the data: prefix. */
export interface AssistantImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  data: string;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
  /** A picture to show Claude with the answer, such as the view on screen. */
  image?: AssistantImage;
}

/** What the app found of Claude Code on this Mac. */
export interface ClaudeStatus {
  found: boolean;
  path?: string;
  version?: string;
  /** False when Claude Code is there but not signed in. Undefined when it could not tell. */
  signedIn?: boolean;
}

export interface MacBridge {
  readonly version: string;
  /** Where homes and pictures are kept, such as /Users/surya/Documents/Step Inside. */
  readonly folder: string;
  store: {
    get(key: string): string | null;
    set(key: string, value: string): boolean;
    remove(key: string): void;
  };
  assistant: {
    status(refresh?: boolean): Promise<ClaudeStatus>;
    /** Starts an answer. Events arrive through onEvent until one of type "done". */
    send(text: string, context: string, images?: AssistantImage[]): void;
    stop(): void;
    /** Forgets the conversation, so the next message starts a new one. */
    reset(): void;
    onEvent(listener: (event: AssistantEvent) => void): void;
    /** The page carries out Claude's tool calls; the app waits for the answer. */
    onToolCall(handler: (call: ToolCall) => Promise<ToolResult>): void;
  };
  /** Hold-to-talk, with the Mac's speech recognition. Missing in older builds of the app. */
  voice?: {
    /** Why talking can't work here, or null when it can. */
    problem(): Promise<string | null>;
    start(): void;
    stop(): void;
    onEvent(listener: (event: VoiceEvent) => void): void;
  };
  /** Object Capture: a 3D model of a real piece from photos of it. Missing in older builds of the app. */
  capture?: {
    /** Why it can't work on this Mac, or null when it can. */
    problem(): Promise<string | null>;
    /** Asks for the folder of photos; null if the owner cancels. */
    pick(): Promise<string | null>;
    start(folder: string): void;
    stop(): void;
    onEvent(listener: (event: CaptureEvent) => void): void;
  };
  /** Saves a file into the Step Inside folder and returns where it went, or null. */
  saveFile(name: string, data: ArrayBuffer | string): Promise<string | null>;
  /** Opens a folder of the Step Inside folder in Finder: "", "Homes" or "Pictures". */
  reveal(sub?: string): void;
}

export const mac: MacBridge | undefined = (window as { stepInside?: MacBridge }).stepInside;

/**
 * Keeps small things between visits: localStorage in a browser, files on
 * the Mac in the app. A browser can refuse to store; so can a full disk.
 */
export const keep = {
  getItem(key: string): string | null {
    if (mac) return mac.store.get(key);
    return localStorage.getItem(key);
  },
  setItem(key: string, value: string): void {
    if (mac) {
      if (!mac.store.set(key, value)) throw new Error('The Mac would not save it');
      return;
    }
    localStorage.setItem(key, value);
  },
  removeItem(key: string): void {
    if (mac) mac.store.remove(key);
    else localStorage.removeItem(key);
  },
};
