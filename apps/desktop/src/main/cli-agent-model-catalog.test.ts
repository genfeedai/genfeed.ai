import { describe, expect, it } from 'bun:test';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import {
  CliAgentModelCatalog,
  type CliAgentModelCatalogOptions,
} from './cli-agent-model-catalog';

const CLAUDE_REPLY = [
  JSON.stringify({ subtype: 'hook_started', type: 'system' }),
  JSON.stringify({
    response: {
      request_id: 'genfeed-models',
      response: {
        account: { email: 'person@example.com', organization: 'Example' },
        models: [
          {
            description: 'Picks for you',
            displayName: 'Auto',
            value: 'default',
          },
          {
            description: 'Most capable',
            displayName: 'Opus 5.5',
            value: 'opus',
          },
          { displayName: 'Broken', value: '--dangerous flag' },
          { value: 'claude-sonnet-5' },
        ],
      },
      subtype: 'success',
    },
    type: 'control_response',
  }),
].join('\n');

const CODEX_REPLY = JSON.stringify({
  models: [
    {
      description: 'Frontier',
      display_name: 'GPT-6.3-Astra',
      slug: 'gpt-6.3-astra',
      visibility: 'list',
    },
    { display_name: 'Internal', slug: 'codex-review', visibility: 'hide' },
  ],
});

interface FakeRun {
  code?: number;
  hasNoReply?: boolean;
  output?: string;
}

function createCatalog(
  runs: FakeRun[],
  options: Partial<CliAgentModelCatalogOptions> = {},
) {
  const spawned: { args: string[]; command: string }[] = [];
  const killed: ChildProcess[] = [];
  const catalog = new CliAgentModelCatalog({
    killProcessTree: (child) => killed.push(child),
    spawnProcess: (command, args) => {
      const run = runs[spawned.length] ?? {};
      spawned.push({ args, command });
      const stdout = new PassThrough();
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout,
      });
      if (!run.hasNoReply) {
        stdout.once('end', () => child.emit('close', run.code ?? 0));
        setImmediate(() => stdout.end(run.output ?? ''));
      }
      return child as unknown as ChildProcess;
    },
    workspaceDir: '/workspace',
    ...options,
  });
  return { catalog, killed, spawned };
}

describe('CliAgentModelCatalog', () => {
  it('lists Claude Code models without its default row, unusable names or account data', async () => {
    const { catalog } = createCatalog([{ output: CLAUDE_REPLY }]);

    expect(await catalog.list('claude', {})).toEqual([
      { description: 'Most capable', id: 'opus', label: 'Opus 5.5' },
      { id: 'claude-sonnet-5', label: 'claude-sonnet-5' },
    ]);
  });

  it('lists the models Codex shows and leaves out the hidden ones', async () => {
    const { catalog } = createCatalog([{ output: CODEX_REPLY }]);

    expect(await catalog.list('codex', {})).toEqual([
      { description: 'Frontier', id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
    ]);
  });

  it('asks the CLI again only after the list expires or on a forced refresh', async () => {
    let now = 0;
    const { catalog, spawned } = createCatalog(
      [
        { output: CODEX_REPLY },
        { output: CODEX_REPLY },
        { output: CODEX_REPLY },
      ],
      { now: () => now },
    );

    await catalog.list('codex', {});
    await catalog.list('codex', {});
    expect(spawned).toHaveLength(1);

    await catalog.list('codex', {}, true);
    expect(spawned).toHaveLength(2);

    now = 5 * 60_000;
    await catalog.list('codex', {});
    expect(spawned).toHaveLength(3);
  });

  it('reports no models when the CLI fails, then retries the next time', async () => {
    const { catalog } = createCatalog([
      { code: 1, output: CODEX_REPLY },
      { output: 'not json' },
      { output: CODEX_REPLY },
    ]);

    expect(await catalog.list('codex', {})).toEqual([]);
    expect(await catalog.list('codex', {})).toEqual([]);
    expect(await catalog.list('codex', {})).toHaveLength(1);
  });

  it('reports no models when the CLI cannot be started', async () => {
    const { catalog } = createCatalog([], {
      spawnProcess: () => {
        throw new Error('spawn ENOENT');
      },
    });

    expect(await catalog.list('claude', {})).toEqual([]);
  });

  it('stops a CLI that never answers', async () => {
    const { catalog, killed } = createCatalog([{ hasNoReply: true }], {
      timeoutMs: 5,
    });

    expect(await catalog.list('claude', {})).toEqual([]);
    expect(killed).toHaveLength(1);
  });
});
