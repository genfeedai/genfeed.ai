import { execFileSync } from 'node:child_process';
import { it } from 'vitest';

// Keep the same Bun APIs, fake clock and process doubles as the Desktop suite
// when a repository check runs the tests under Vitest.
it('enforces access and sign-out in the Desktop main process', () => {
  execFileSync(
    'bun',
    [
      'test',
      '--tsconfig-override',
      './tsconfig.json',
      ...[
        'cli-agent-turn-hold',
        'cli-agent-runtime.service',
        'cloud.service',
        'desktop-remote-control.service',
        'desktop-remote-permissions',
        'session-refresh.service',
        'session.service',
        'release-qa',
      ].map((name) => `./src/main/${name}.test.ts`),
    ],
    { cwd: new URL('..', import.meta.url), stdio: 'pipe' },
  );
}, 60_000);
