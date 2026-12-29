import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { GENERATION_OUTPUT_TERMINAL_EVENT } from '@api/collections/credits/constants/generation-output-events.constants';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { GenerationJudgeListener } from '@api/services/generation-judge/generation-judge.listener';
import { GenerationJudgeService } from '@api/services/generation-judge/generation-judge.service';
import { MediaVendorCostLedgerService } from '@api/services/media-vendor-cost/media-vendor-cost-ledger.service';
import { ScriptGenerationService } from '@api/services/script-generation/script-generation.service';
import { WhisperService } from '@api/services/whisper/whisper.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

const SOURCE = join(__dirname, '../../..');
const WORKERS = join(SOURCE, '../../workers/src');
const CHECKS = 'services/output-check/';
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

/** Delivers one finished file to every listener that hears of finished files. */
async function deliver(category: string) {
  const inspectVideoQa = vi.fn(async () => {
    throw new Error('not needed here');
  });
  const generateCaptions = vi.fn();
  const row = {
    category,
    cdnUrl: 'https://cdn.test/file',
    generationHarness: {
      adDialogue: { script: 'What is said.', status: 'pending' },
      enhancedPrompt: 'What was asked for.',
    },
    id: 'file-1',
  };
  const module = await Test.createTestingModule({
    imports: [EventEmitterModule.forRoot()],
    providers: [
      GenerationJudgeListener,
      GenerationJudgeService,
      { provide: FilesClientService, useValue: { inspectVideoQa } },
      { provide: LoggerService, useValue: { error: vi.fn(), warn: vi.fn() } },
      { provide: MediaVendorCostLedgerService, useValue: { record: vi.fn() } },
      {
        provide: PrismaService,
        useValue: {
          ingredient: {
            findFirst: async ({ where }: { where: { category?: string } }) =>
              where.category === category ? row : null,
            updateMany: vi.fn(),
          },
        },
      },
      { provide: WhisperService, useValue: { generateCaptions } },
    ],
  }).compile();
  await module.init();
  await module.get(EventEmitter2).emitAsync(GENERATION_OUTPUT_TERMINAL_EVENT, {
    ingredientId: 'file-1',
    organizationId: 'org-1',
    outcome: 'settled',
  });
  await new Promise((resolve) => setImmediate(resolve));
  await module.close();
  return {
    looks: inspectVideoQa.mock.calls.length,
    transcriptions: generateCaptions.mock.calls.length,
  };
}

describe('output checks start only when an operator starts them', () => {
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

  it.each(['IMAGE', 'VOICE', 'AVATAR'])(
    'checks nothing when a finished %s is delivered',
    async (category) => {
      expect(await deliver(category)).toEqual({ looks: 0, transcriptions: 0 });
    },
  );

  it('keeps the one free look at a generated clip and pays for nothing', async () => {
    expect(await deliver('VIDEO')).toEqual({ looks: 1, transcriptions: 0 });
  });

  it('has no way in from anywhere but the operator endpoint', () => {
    const files = [SOURCE, WORKERS].flatMap(sources).map((path) => ({
      name: relative(SOURCE, path),
      text: readFileSync(path, 'utf8'),
    }));
    const users = files
      .filter(
        ({ name, text }) =>
          !name.startsWith(CHECKS) && text.includes('/output-check/'),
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
    // No one that hears of a finished file can transcribe it.
    const listeners = files.filter(({ text }) =>
      text.includes('@OnEvent(GENERATION_OUTPUT_TERMINAL_EVENT'),
    );
    expect(listeners.length).toBeGreaterThan(0);
    expect(
      listeners.filter(({ text }) => /whisper|transcri/i.test(text)),
    ).toEqual([]);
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
