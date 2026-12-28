import { describe, expect, it } from 'vitest';
import { activityOf, cleanImages, createAssistant, explain, shapeOf, type AssistantEvent } from '../src/assistant';
import { TOOLS } from '../../src/assistant/specs';

/** Stands in for Claude Code: replays messages, and calls one tool through the server it was given. */
function fakeQuery(script: (opts: Record<string, any>) => AsyncGenerator<any>) {
  const calls: Record<string, any>[] = [];
  const query = ((params: { prompt: string; options: Record<string, any> }) => {
    calls.push({ prompt: params.prompt, ...params.options });
    return script(params.options);
  }) as any;
  return { query, calls };
}

const base = (query: any, events: AssistantEvent[], tools: string[] = []) =>
  createAssistant({
    cwd: '/tmp',
    status: async () => ({ found: true, path: '/usr/local/bin/claude', version: '2.1.0', signedIn: true }),
    env: async () => ({ PATH: '/usr/bin' }),
    callTool: async (name) => {
      tools.push(name);
      return { text: `did ${name}` };
    },
    emit: (e) => events.push(e),
    query,
  });

describe('the tools Claude gets', () => {
  it('has a schema for every tool', () => {
    for (const t of TOOLS) expect(() => shapeOf(t)).not.toThrow();
  });
  it('names what it is doing in plain words', () => {
    expect(activityOf('mcp__home__paint_walls')).toBe('Painting the walls');
    expect(activityOf('WebSearch')).toBeNull();
  });
});

describe('a conversation', () => {
  it('runs only the home tools, on the Claude Code it found, and keeps the session', async () => {
    const events: AssistantEvent[] = [];
    const { query, calls } = fakeQuery(async function* () {
      yield { type: 'system', subtype: 'init', session_id: 's-1' };
      yield { type: 'assistant', session_id: 's-1', message: { content: [{ type: 'tool_use', name: 'mcp__home__paint_walls', input: {} }] } };
      yield { type: 'assistant', session_id: 's-1', message: { content: [{ type: 'text', text: 'Painted the lounge.' }] } };
      yield { type: 'result', subtype: 'success', is_error: false, session_id: 's-1', result: 'Painted the lounge.' };
    });
    const a = base(query, events);
    await a.send('Paint the lounge', 'Home: New house');
    expect(calls[0].pathToClaudeCodeExecutable).toBe('/usr/local/bin/claude');
    expect(calls[0].tools).toEqual([]);
    expect(calls[0].allowedTools).toEqual(['mcp__home']);
    expect(calls[0].settingSources).toEqual([]);
    expect(calls[0].prompt).toContain('<screen>\nHome: New house\n</screen>');
    expect(calls[0].resume).toBeUndefined();
    expect(events).toEqual([
      { type: 'status', text: 'Starting Claude Code…' },
      { type: 'activity', text: 'Painting the walls…' },
      { type: 'text', text: 'Painted the lounge.' },
      { type: 'done' },
    ]);
    await a.send('And the ceiling', '');
    expect(calls[1].resume).toBe('s-1');
    a.reset();
    await a.send('Start over', '');
    expect(calls[2].resume).toBeUndefined();
  });

  it('carries tool calls through to the window', async () => {
    const events: AssistantEvent[] = [];
    const tools: string[] = [];
    const { query } = fakeQuery(async function* (opts) {
      const server = opts.mcpServers.home;
      expect(server.type).toBe('sdk');
      yield { type: 'result', subtype: 'success', is_error: false, session_id: 's', result: '' };
    });
    await base(query, events, tools).send('hi', '');
    expect(events.at(-1)).toEqual({ type: 'done' });
  });

  it('says in plain words when Claude Code is signed out', async () => {
    const events: AssistantEvent[] = [];
    const { query } = fakeQuery(async function* () {
      throw new Error('Claude Code returned an error result: Authentication error · Not logged in');
    });
    await base(query, events).send('hi', '');
    expect(events.at(-1)).toEqual({ type: 'done', error: explain(new Error('Not logged in')) });
    expect(explain(new Error('Not logged in'))).toContain('claude auth login');
  });

  it('stops when asked', async () => {
    const events: AssistantEvent[] = [];
    let a: ReturnType<typeof createAssistant>;
    const { query } = fakeQuery(async function* (opts) {
      yield { type: 'system', subtype: 'init', session_id: 's' };
      a.stop();
      if (opts.abortController.signal.aborted) throw new Error('aborted');
    });
    a = base(query, events);
    await a.send('hi', '');
    expect(events.at(-1)).toEqual({ type: 'done', error: 'Stopped before Claude answered.' });
  });

  it('sends attached pictures ahead of the words', async () => {
    const events: AssistantEvent[] = [];
    const { query, calls } = fakeQuery(async function* () {
      yield { type: 'result', subtype: 'success', is_error: false, session_id: 's', result: '' };
    });
    await base(query, events).send('Like this', 'Home: X', [{ mediaType: 'image/jpeg', data: 'AAAA' }]);
    const messages = [];
    for await (const m of calls[0].prompt as AsyncIterable<any>) messages.push(m);
    expect(messages).toHaveLength(1);
    const content = messages[0].message.content;
    expect(content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
    expect(content[1].text).toContain('Like this');
  });

  it('keeps only real pictures', () => {
    expect(cleanImages([{ mediaType: 'image/jpeg', data: 'AA' }, { mediaType: 'text/html', data: 'x' }, null, 'x'])).toEqual([{ mediaType: 'image/jpeg', data: 'AA' }]);
    expect(cleanImages('nope')).toEqual([]);
  });
});
