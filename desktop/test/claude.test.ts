import { describe, expect, it } from 'vitest';
import { claudeFinder, readSignedIn, shellEnv, type Runner } from '../src/claude';

describe('signed in', () => {
  it('reads the JSON of claude auth status', () => {
    expect(readSignedIn('{"loggedIn": true, "authMethod": "claude.ai"}', 0)).toBe(true);
    expect(readSignedIn('{"loggedIn": false}', 1)).toBe(false);
  });
  it('reads words from an older Claude Code', () => {
    expect(readSignedIn('Not logged in', 1)).toBe(false);
    expect(readSignedIn('???', 2)).toBeUndefined();
  });
});

describe('finding Claude Code', () => {
  const runner = (stdout: Record<string, string>): Runner => async (file, args) => {
    if (args[0] === '-ilc') return { code: 0, stdout: '__STEPINSIDE__/usr/bin:/custom/bin__STEPINSIDE____STEPINSIDE__' };
    return { code: 0, stdout: stdout[args.join(' ')] ?? '' };
  };

  it('uses the PATH of the login shell plus the usual folders', async () => {
    const env = await shellEnv(runner({}), { SHELL: '/bin/zsh', PATH: '/usr/bin' }, '/Users/me');
    expect(env.PATH.split(':')).toEqual(['/usr/bin', '/custom/bin', '/Users/me/.local/bin', '/Users/me/.claude/local', '/opt/homebrew/bin', '/usr/local/bin', '/Users/me/.npm-global/bin', '/bin']);
  });

  it('finds it with its version and sign-in', async () => {
    const finder = claudeFinder(runner({ '--version': '2.1.358 (Claude Code)', 'auth status --json': '{"loggedIn":true}' }), (p) => p === '/custom/bin/claude');
    expect(await finder.status()).toEqual({ found: true, path: '/custom/bin/claude', version: '2.1.358', signedIn: true });
  });

  it('says when it is not there', async () => {
    const finder = claudeFinder(runner({}), () => false);
    expect(await finder.status()).toEqual({ found: false });
  });
});
