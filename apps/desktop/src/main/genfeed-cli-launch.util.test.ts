import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GENFEED_CLI_INSTALL_COMMAND,
  resolveGenfeedCliLaunch,
} from './genfeed-cli-launch.util';

const posixIt = process.platform === 'win32' ? it.skip : it;

describe('resolveGenfeedCliLaunch', () => {
  let root = '';

  const writeExecutable = (name: string, body: string): void => {
    const file = path.join(root, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  };

  const run = (
    extraEnv: Record<string, string> = {},
    input = '',
  ): { output: string; status: number | null } => {
    const { args, command } = resolveGenfeedCliLaunch('darwin');
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      env: {
        HOME: path.join(root, 'home'),
        PATH: `${root}:/usr/bin:/bin`,
        SHELL: path.join(root, 'fake-shell'),
        ...extraEnv,
      },
      input,
    });

    return { output: result.stdout + result.stderr, status: result.status };
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-cli-launch-'));
    writeExecutable('fake-shell', 'echo "user shell $*"');
  });

  afterEach(() => {
    fs.rmSync(root, { force: true, recursive: true });
  });

  posixIt(
    'prints the install command and opens a shell when gf is missing',
    () => {
      const { output } = run();

      expect(output).toContain('is not installed');
      expect(output).toContain(GENFEED_CLI_INSTALL_COMMAND);
      expect(output).toContain('user shell -l');
    },
  );

  posixIt(
    'does not hand the Desktop sign-in to the shell it opens when gf is missing',
    () => {
      writeExecutable(
        'fake-shell',
        'echo "key=[${GENFEED_API_KEY:-}] url=[${GENFEED_API_URL:-}]"',
      );

      const { output } = run({
        GENFEED_API_KEY: 'gf_secret',
        GENFEED_API_URL: 'https://api.genfeed.ai/v1',
      });

      expect(output).toContain('key=[] url=[]');
    },
  );

  posixIt('lets gf use the Desktop sign-in it was started with', () => {
    writeExecutable(
      'gf',
      'if [ "$1" = auth ]; then [ "$GENFEED_API_KEY" = gf_secret ] && echo "Logged in: yes"; else echo "gf started"; fi',
    );

    const { output } = run({ GENFEED_API_KEY: 'gf_secret' });

    expect(output).toContain('Genfeed CLI: signed in.');
  });

  posixIt('reports a signed-in CLI and then starts it', () => {
    writeExecutable(
      'gf',
      'if [ "$1" = auth ]; then echo "Logged in: yes"; else echo "gf started"; fi',
    );

    const { output } = run();

    expect(output).toContain('signed in.');
    expect(output).not.toContain('not signed in');
    expect(output).toContain('gf started');
  });

  posixIt(
    'tells a signed-out user how to sign in and still starts the CLI',
    () => {
      writeExecutable(
        'gf',
        'if [ "$1" = auth ]; then echo "Logged in: no"; else echo "gf started"; fi',
      );

      const { output } = run();

      expect(output).toContain('not signed in. Run: gf auth login');
      expect(output).toContain('gf started');
    },
  );

  // A stand-in for npm that records what it was asked and creates `gf` where a
  // real install with that prefix would.
  const writeFakeNpm = (): string => {
    const log = path.join(root, 'npm.log');
    writeExecutable(
      'npm',
      [
        `echo "$@" >> "${log}"`,
        'prefix=""',
        'while [ $# -gt 0 ]; do [ "$1" = --prefix ] && prefix="$2"; shift; done',
        'mkdir -p "$prefix/bin"',
        `printf '#!/bin/sh\\nif [ "$1" = auth ]; then echo "Logged in: no"; else echo "gf started"; fi\\n' > "$prefix/bin/gf"`,
        'chmod +x "$prefix/bin/gf"',
      ].join('\n'),
    );
    return log;
  };

  posixIt(
    'installs the CLI into its own folder only after a yes, then starts it',
    () => {
      const log = writeFakeNpm();

      const { output } = run({}, 'y\n');

      expect(output).toContain('Install it now? [y/N]');
      expect(fs.readFileSync(log, 'utf8')).toBe(
        `install -g --prefix ${path.join(root, 'home', '.genfeedai', 'cli')} @genfeedai/cli\n`,
      );
      expect(output).toContain('gf started');
      expect(output).not.toContain('user shell');
    },
  );

  posixIt(
    'installs nothing when the answer is no or there is no answer',
    () => {
      const log = writeFakeNpm();

      for (const input of ['n\n', '\n', '']) {
        const { output } = run({}, input);
        expect(output).toContain('user shell -l');
        expect(output).toContain(GENFEED_CLI_INSTALL_COMMAND);
      }
      expect(fs.existsSync(log)).toBe(false);
    },
  );

  posixIt('finds a CLI Desktop installed on an earlier launch', () => {
    const bin = path.join(root, 'home', '.genfeedai', 'cli', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(
      path.join(bin, 'gf'),
      '#!/bin/sh\nif [ "$1" = auth ]; then echo "Logged in: yes"; else echo "gf started"; fi\n',
      { mode: 0o755 },
    );

    const { output } = run();

    expect(output).toContain('signed in.');
    expect(output).toContain('gf started');
    expect(output).not.toContain('Install it now');
  });

  it('uses PowerShell on Windows', () => {
    const { args, command } = resolveGenfeedCliLaunch('win32');

    expect(command).toBe('powershell.exe');
    expect(args.join(' ')).toContain(GENFEED_CLI_INSTALL_COMMAND);
  });
});
