// Claude inside Step Inside, on the owner's own Claude plan.
//
// It drives the Claude Code installed on this Mac through Anthropic's Agent SDK. Claude Code gets
// no shell, no files and none of the owner's own settings: only the home tools (src/assistant/specs.ts
// in the page's code). When Claude calls one, the call is passed to the window, which carries it out on
// the home on screen (src/assistant/tools.ts) and answers with what happened. A conversation is kept
// by its session id, so each message only waits for Claude Code to start, and New conversation forgets it.
import { createSdkMcpServer, query, tool, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { TOOLS, type ParamSpec, type ToolSpec } from '../../src/assistant/specs';
import type { ClaudeStatus } from './claude';

export type AssistantEvent =
  | { type: 'text'; text: string }
  | { type: 'activity'; text: string }
  | { type: 'status'; text: string }
  | { type: 'done'; error?: string };

/** A picture: one the owner attached, or the view on screen. Base64 without the data: prefix. */
export interface AssistantImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  data: string;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
  /** A picture that goes back to Claude with the text, such as the view from look. */
  image?: AssistantImage;
}

const MEDIA = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
/** Keeps only well-formed pictures, at most `max`, each under about 5 MB. */
export function cleanImages(images: unknown, max = 6): AssistantImage[] {
  if (!Array.isArray(images)) return [];
  return images
    .filter((i): i is AssistantImage => !!i && typeof i === 'object' && MEDIA.has((i as AssistantImage).mediaType) && typeof (i as AssistantImage).data === 'string' && (i as AssistantImage).data.length > 0 && (i as AssistantImage).data.length < 7_000_000)
    .slice(0, max)
    .map((i) => ({ mediaType: i.mediaType, data: i.data }));
}

export const SYSTEM_PROMPT = `You are the design assistant inside Step Inside, a Mac app where the owner walks through a 3D model of their home and redesigns it. The owner is usually designing a house that is not built yet.

You see and change the home only through the home tools. Call get_home at the start of a conversation, and get_room before you move furniture or walls in a room, so you use real ids and positions. Every change shows on screen at once.

How to work:
- Do what is asked without asking for permission: every change can be undone, and nothing is saved until the owner presses Keep. When a request can be read more than one way, pick the likeliest reading and say which you chose.
- Before changing a room the owner is not looking at, call show_room so they see it change.
- Choose real, livable colours and finishes, the way an interior designer would, and keep a room's colours working together.
- Tools take metres on the plan. Talk to the owner in their units (get_home says which) and in compass directions, not in x and y.
- If a tool refuses, say why in plain words and try a sensible alternative once.
- Answer questions about the home (sizes, sun, which room is where) from what the tools tell you. Never claim a change you did not make.

Seeing:
- look gives you a picture of the view on screen. Use it when the owner asks how something looks or what isn't working, when they say "this" or "here", and once after a big change to check it. Speak as a designer: what works, what doesn't, and the change you'd make.
- The owner may attach pictures: a room they like, a material, a piece of furniture, or a floor plan. To match a room to a picture, first say in a line what you see (palette, materials, style, key pieces), then change the home with the tools: colours taken from the picture, the nearest floor and wall materials, furniture recoloured or swapped. Say what the app can't do (a pattern, a material it doesn't have).
- <screen> may say what is in the middle of the view; "this wall" or "that sofa" usually means it.

Floor plans: when the owner attaches a floor plan and asks for it as a home, read it room by room, then call build_home once with every floor. Say in a line what you read (rooms, overall size) and anything you had to guess. The app opens the new home when it is built; furnishing and styling come after, when the owner asks.

Options: when the owner asks for ideas, options, alternatives or "a few looks", make two to four clearly different options. Show the room first (show_room) so the pictures show it. For each option make its changes, then save_option with a short name; call start_over before the next one, not after the last. The owner then sees them side by side and picks one. End with one short line per option.

When you are done, say what changed in one to three short sentences, or a short list. No headings, no preamble.`;

/** What the owner sees while Claude works, from the tool it calls. */
const ACTIVITY: Record<string, string> = {
  get_home: 'Looking at the home',
  get_room: 'Looking at the room',
  list_catalogue: 'Looking through the catalogue',
  list_styles: 'Looking at the styles',
  show_room: 'Showing the room',
  show_floor: 'Showing the floor',
  look: 'Looking at the view',
  save_option: 'Saving an option',
  start_over: 'Starting the next option',
  paint_walls: 'Painting the walls',
  paint_floor: 'Changing the floor',
  paint_ceiling: 'Painting the ceiling',
  set_wall_material: 'Changing the walls',
  set_all_floors: 'Changing the floors',
  apply_style: 'Restyling',
  paint_piece: 'Recolouring a piece',
  add_piece: 'Adding a piece',
  swap_piece: 'Swapping a piece',
  move_piece: 'Moving a piece',
  turn_piece: 'Turning a piece',
  resize_piece: 'Resizing a piece',
  take_out_piece: 'Taking a piece out',
  put_back_piece: 'Putting a piece back',
  empty_room: 'Emptying the room',
  arrange_room: 'Arranging the room',
  fit_kitchen: 'Fitting the kitchen',
  build_home: 'Building the home from the plan',
  move_wall: 'Moving a wall',
  add_opening: 'Adding an opening',
  change_opening: 'Changing an opening',
  remove_opening: 'Removing an opening',
};

export function activityOf(toolName: string): string | null {
  const m = /^mcp__home__(\w+)$/.exec(toolName);
  return m ? (ACTIVITY[m[1]] ?? 'Working on the home') : null;
}

const point = z.tuple([z.number(), z.number()]);
const opening = z.object({
  room: z.string().describe('Room id on this floor.'),
  wall: z.number().int().describe('Wall number: wall i runs from corner i to corner i + 1 of the room.'),
  at: z.number().describe('Metres from the wall\'s first corner to the middle of the opening.'),
  width: z.number().optional().describe('Metres. Doors default 0.9, windows 1.2.'),
  height: z.number().optional(),
  sill: z.number().optional().describe('Windows: metres above the floor. Default 0.9.'),
});
/** A floor plan as Claude reads it, for build_home. */
const FLOORS = z
  .array(
    z.object({
      name: z.string().describe('Such as "Ground floor".'),
      ceiling_height: z.number().optional().describe('Metres. Default 2.9.'),
      rooms: z.array(
        z.object({
          id: z.string().describe('Short id, such as "bed-1".'),
          name: z.string().describe('As written on the plan, such as "Master bedroom".'),
          kind: z.enum(['room', 'balcony', 'void']).optional().describe('balcony for open balconies and terraces; void for a stairwell or double-height space.'),
          corners: z.array(point).min(3).describe('Corners [x, y] in metres on the wall centre lines, in order round the room.'),
        }),
      ),
      doors: z.array(opening).optional(),
      windows: z.array(opening).optional(),
    }),
  )
  .min(1);

function zodOf(p: ParamSpec): z.ZodType {
  let t: z.ZodType;
  switch (p.type) {
    case 'string': t = z.string(); break;
    case 'number': t = z.number(); break;
    case 'integer': t = z.number().int(); break;
    case 'boolean': t = z.boolean(); break;
    case 'point': t = z.tuple([z.number(), z.number()]); break;
    case 'size': t = z.tuple([z.number(), z.number(), z.number()]); break;
    case 'enum': t = z.enum(p.values as [string, ...string[]]); break;
    case 'floors': t = FLOORS; break;
  }
  t = t.describe(p.description);
  return p.optional ? t.optional() : t;
}

export function shapeOf(spec: ToolSpec): Record<string, z.ZodType> {
  return Object.fromEntries(Object.entries(spec.params).map(([k, p]) => [k, zodOf(p)]));
}

/** Plain words for what went wrong, with what to do about it. */
export function explain(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/not (signed|logged) in|authenticat|login/i.test(text)) return 'Claude Code is not signed in. In Terminal, run claude auth login, then try again.';
  if (/usage limit|rate limit|limit reached/i.test(text)) return `Your Claude plan's limit was reached: ${text.replace(/^.*?:\s*/, '')}`;
  if (/ENOENT|spawn/i.test(text)) return 'Claude Code could not be started. Is it still installed? Close this and open it again to look for it.';
  return `Claude stopped: ${text.slice(0, 300)}`;
}

export interface AssistantDeps {
  /** Where Claude Code runs and keeps the conversation (the app's own folder). */
  cwd: string;
  status(): Promise<ClaudeStatus>;
  env(): Promise<NodeJS.ProcessEnv>;
  /** Carries out a tool call in the window. */
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  emit(event: AssistantEvent): void;
  /** Swappable for tests. */
  query?: typeof query;
}

export function createAssistant(deps: AssistantDeps) {
  const run = deps.query ?? query;
  let sessionId: string | undefined;
  let abort: AbortController | null = null;

  const server = () =>
    createSdkMcpServer({
      name: 'home',
      version: '1.0.0',
      tools: TOOLS.map((spec) =>
        tool(spec.name, spec.description, shapeOf(spec), async (args) => {
          const r = await deps.callTool(spec.name, args as Record<string, unknown>);
          const image = cleanImages(r.image ? [r.image] : [])[0];
          return {
            content: [
              { type: 'text' as const, text: r.text },
              ...(image ? [{ type: 'image' as const, data: image.data, mimeType: image.mediaType }] : []),
            ],
            ...(r.isError ? { isError: true } : {}),
          };
        }),
      ),
    });

  async function send(text: string, context: string, images: AssistantImage[] = []): Promise<void> {
    if (abort) return deps.emit({ type: 'done', error: 'Claude is still answering the last message.' });
    abort = new AbortController();
    const mine = abort;
    let said = false;
    try {
      const found = await deps.status();
      if (!found.found || !found.path) throw new Error('Claude Code is not installed (ENOENT).');
      deps.emit({ type: 'status', text: sessionId ? 'Thinking…' : 'Starting Claude Code…' });
      const words = `<screen>\n${context}\n</screen>\n\n${text}`;
      const pictures = cleanImages(images);
      // With pictures, the message is content blocks: the pictures first, then the words.
      const prompt: string | AsyncIterable<SDKUserMessage> = pictures.length
        ? (async function* () {
            yield {
              type: 'user',
              parent_tool_use_id: null,
              message: {
                role: 'user',
                content: [
                  ...pictures.map((p) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: p.mediaType, data: p.data } })),
                  { type: 'text' as const, text: words },
                ],
              },
            } as SDKUserMessage;
          })()
        : words;
      const q = run({
        prompt,
        options: {
          pathToClaudeCodeExecutable: found.path,
          cwd: deps.cwd,
          env: { ...(await deps.env()), CLAUDE_AGENT_SDK_CLIENT_APP: 'step-inside-mac/0.1' },
          settingSources: [],
          permissionMode: 'dontAsk',
          tools: [],
          allowedTools: ['mcp__home'],
          mcpServers: { home: server() },
          systemPrompt: SYSTEM_PROMPT,
          maxTurns: 60,
          abortController: mine,
          ...(sessionId ? { resume: sessionId } : {}),
        },
      });
      for await (const m of q as AsyncIterable<SDKMessage>) {
        if ('session_id' in m && typeof m.session_id === 'string' && m.session_id) sessionId = m.session_id;
        if (m.type === 'assistant') {
          for (const block of m.message.content) {
            if (block.type === 'text' && block.text.trim()) {
              said = true;
              deps.emit({ type: 'text', text: block.text.trim() });
            } else if (block.type === 'tool_use') {
              const line = activityOf(block.name);
              if (line) deps.emit({ type: 'activity', text: `${line}…` });
            }
          }
        } else if (m.type === 'result' && m.is_error) {
          throw new Error('errors' in m && Array.isArray(m.errors) && m.errors.length ? m.errors.join('; ') : ('result' in m ? String(m.result) : m.subtype));
        }
      }
      deps.emit({ type: 'done' });
    } catch (error) {
      if (mine.signal.aborted) deps.emit({ type: 'done', error: said ? 'Stopped.' : 'Stopped before Claude answered.' });
      else deps.emit({ type: 'done', error: explain(error) });
    } finally {
      if (abort === mine) abort = null;
    }
  }

  return {
    send,
    stop(): void {
      abort?.abort();
    },
    reset(): void {
      abort?.abort();
      sessionId = undefined;
    },
    get sessionId(): string | undefined {
      return sessionId;
    },
  };
}
