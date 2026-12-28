// Finds the Claude Code installed on this Mac, and whether it is signed in.
//
// Step Inside never bundles Claude Code and never signs anyone in: it runs the one the owner
// installed, on their own Claude plan. A Mac app opened from the Dock gets a bare PATH
// (/usr/bin:/bin), so the PATH a Terminal window would have is asked of the login shell, and the
// usual install folders are added (Claude's own installer puts it in ~/.local/bin).
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

export interface ClaudeStatus {
  found: boolean;
  path?: string;
  version?: string;
  signedIn?: boolean;
}

export interface RunResult {
  code: number;
  stdout: string;
}
export type Runner = (file: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number) => Promise<RunResult>;

export const run: Runner = (file, args, env, timeoutMs) =>
  new Promise((resolve) => {
    execFile(file, args, { env, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 127) : 0;
      resolve({ code, stdout: String(stdout ?? '') });
    });
  });

export function extraPaths(home = homedir()): string[] {
  return [join(home, '.local', 'bin'), join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.npm-global', 'bin'), '/usr/bin', '/bin'];
}

/** The login shell's PATH and CLAUDE_CONFIG_DIR (when the owner moved Claude's sign-in), then the usual folders. */
export async function shellEnv(runner: Runner = run, env = process.env, home = homedir()): Promise<{ PATH: string; CLAUDE_CONFIG_DIR?: string }> {
  const marker = '__STEPINSIDE__';
  const shell = env.SHELL || '/bin/zsh';
  const r = await runner(shell, ['-ilc', `printf '${marker}%s${marker}%s${marker}' "$PATH" "$CLAUDE_CONFIG_DIR"`], env, 5000);
  const [, found = '', config = ''] = r.code === 0 ? r.stdout.split(marker) : [];
  const seen = new Set<string>();
  const PATH = [...(found || env.PATH || '').split(delimiter), ...extraPaths(home)].filter((p) => p && !seen.has(p) && seen.add(p)).join(delimiter);
  return { PATH, ...(config ? { CLAUDE_CONFIG_DIR: config } : {}) };
}

export function which(bin: string, path: string, exists: (p: string) => boolean = existsSync): string | undefined {
  for (const dir of path.split(delimiter)) {
    if (dir && exists(join(dir, bin))) return join(dir, bin);
  }
  return undefined;
}

/** Reads `claude auth status` (JSON, exit 1 when signed out). Undefined when it can't tell. */
export function readSignedIn(stdout: string, code: number): boolean | undefined {
  try {
    const parsed = JSON.parse(stdout) as { loggedIn?: unknown };
    if (typeof parsed.loggedIn === 'boolean') return parsed.loggedIn;
  } catch {
    // An older Claude Code answers in words.
  }
  if (/not (logged|signed) in/i.test(stdout)) return false;
  return code === 0 ? true : undefined;
}

export function claudeFinder(runner: Runner = run, exists: (p: string) => boolean = existsSync) {
  let env: Promise<{ PATH: string; CLAUDE_CONFIG_DIR?: string }> | undefined;
  let last: Promise<ClaudeStatus> | undefined;
  const childEnv = async (): Promise<NodeJS.ProcessEnv> => ({ ...process.env, ...(await (env ??= shellEnv(runner))) });

  async function look(): Promise<ClaudeStatus> {
    const e = await childEnv();
    const path = which('claude', e.PATH ?? '', exists);
    if (!path) return { found: false };
    const v = await runner(path, ['--version'], e, 15_000);
    const version = /(\d+\.\d+\.\d+)/.exec(v.stdout)?.[1];
    const auth = await runner(path, ['auth', 'status', '--json'], e, 15_000);
    const signedIn = readSignedIn(auth.stdout, auth.code);
    return { found: true, path, ...(version ? { version } : {}), ...(signedIn !== undefined ? { signedIn } : {}) };
  }

  return {
    env: childEnv,
    /** Looks once and remembers; `refresh` looks again (after the owner installed or signed in). */
    status(refresh = false): Promise<ClaudeStatus> {
      if (refresh) env = undefined;
      if (refresh || !last) last = look().catch(() => ({ found: false }));
      return last;
    },
  };
}
