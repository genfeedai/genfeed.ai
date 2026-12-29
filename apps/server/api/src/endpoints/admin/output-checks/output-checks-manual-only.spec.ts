import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ScriptGenerationService } from '@api/services/script-generation/script-generation.service';
import { describe, expect, it, vi } from 'vitest';

const SOURCE = join(__dirname, '../../..');
const WORKERS = join(SOURCE, '../../workers/src');
const CHECKS = 'services/output-check/';
const POST_CHECK = 'services/post-check/';
const ENTRY = 'endpoints/admin/output-checks/';

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')
      ? [path]
      : [];
  });
}

const files = [SOURCE, WORKERS].flatMap(sources).map((path) => ({
  name: relative(SOURCE, path),
  text: readFileSync(path, 'utf8'),
}));

describe('nothing paid checks an output unless an operator starts it', () => {
  it('makes one model call for a script: the one that writes it', async () => {
    const calls: string[] = [];
    const service = new ScriptGenerationService(
      {
        formatBriefWithinBudget: () => 'The brief.',
        resolveTextBrief: async () => ({ guardrails: [] }),
      } as never,
      {
        chatCompletion: async () => {
          calls.push('chatCompletion');
          return { choices: [{ message: { content: 'A script.' } }] };
        },
        completeStructured: async () => calls.push('completeStructured'),
      } as never,
      { warn: vi.fn() } as never,
      { resolve: async () => 'writer' } as never,
    );
    await service.generate({
      brandId: 'brand-1',
      organizationId: 'org-1',
      topic: 'the mug',
      userId: 'user-1',
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual(['chatCompletion']);
  });

  it('checks nothing when a file is generated', () => {
    const listeners = files.filter(({ text }) =>
      text.includes('@OnEvent(GENERATION_OUTPUT_TERMINAL_EVENT'),
    );
    expect(listeners.length).toBeGreaterThan(0);
    expect(
      listeners.filter(({ text }) =>
        /inspectVideoQa|lookAtFile|output-check|post-check|whisper|transcri/i.test(
          text,
        ),
      ),
    ).toEqual([]);
  });

  it('checks a post by itself with the free look only', () => {
    const uses = files
      .filter(({ name }) => name.startsWith(POST_CHECK))
      .flatMap(({ text }) => [...text.matchAll(/from '([^']+)'/g)])
      .map(([, source]) => source);
    expect(
      [
        ...new Set(uses.filter((from) => from.includes('/output-check/'))),
      ].sort(),
    ).toEqual([
      '@api/services/output-check/file-check.util',
      '@api/services/output-check/file-look.util',
    ]);
    expect(
      uses.filter((from) =>
        /whisper|transcri|llm|openrouter|judge\.service|credits|vendor-cost/i.test(
          from,
        ),
      ),
    ).toEqual([]);
    // One scheduled task starts it; nothing else does.
    expect(
      files
        .filter(
          ({ name, text }) =>
            !name.startsWith(POST_CHECK) &&
            text.includes('/post-check.service'),
        )
        .map(({ name }) => name.split('/').at(-1)),
    ).toEqual(['cron.post-quality-check.service.ts']);
  });

  it('has no way in to the paid checks but the operator endpoint', () => {
    const users = files
      .filter(
        ({ name, text }) =>
          !name.startsWith(CHECKS) &&
          !name.startsWith(POST_CHECK) &&
          text.includes('/output-check/'),
      )
      .map(({ name }) => name);
    expect(users.sort()).toEqual([
      `${ENTRY}output-checks.controller.ts`,
      `${ENTRY}output-checks.module.ts`,
    ]);
    // The operator check is also the only one that compares speech with a script.
    const comparisons = files
      .filter(({ text }) => text.includes('constants/ad-dialogue-diff'))
      .map(({ name }) => name);
    expect(comparisons.sort()).toEqual([
      `${CHECKS}file-check.service.ts`,
      `${CHECKS}file-check.util.ts`,
    ]);
    // Nothing in them listens, runs on a schedule or takes jobs from a queue.
    const triggers = files.filter(
      ({ name, text }) =>
        (name.startsWith(CHECKS) || name.startsWith(ENTRY)) &&
        /@(OnEvent|Cron|Interval|Timeout|Processor)\(|OnModuleInit|OnApplicationBootstrap/.test(
          text,
        ),
    );
    expect(triggers).toEqual([]);
  });
});
