import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { LlmStructuredOutputError } from '@api/services/integrations/llm/llm-structured-output.error';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { z } from 'zod';

vi.mock('replicate', () => ({
  default: class Replicate {
    predictions = { create: vi.fn() };
    wait = vi.fn();
  },
}));

type TextCompletion = ReplicateService['generateTextCompletionWithUsage'];

const schema = z.object({
  score: z.number(),
  suggested: z.array(z.string()),
});

describe('ReplicateService.generateStructuredTextSync', () => {
  let service: ReplicateService;
  let completion: Mock<TextCompletion>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReplicateService,
        { provide: PlatformSettingsService, useValue: runtimeSettingsMock() },
        {
          provide: ConfigService,
          useValue: { get: vi.fn().mockReturnValue('r8-test') },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get(ReplicateService);
    completion = vi.fn<TextCompletion>();
    service.generateTextCompletionWithUsage = completion;
  });

  it('puts the JSON schema in the prompt and returns validated data', async () => {
    completion.mockResolvedValue({ text: '{"score":80,"suggested":["#ai"]}' });

    const result = await service.generateStructuredTextSync('owner/model', {
      input: { max_completion_tokens: 512 },
      prompt: 'Suggest hashtags',
      schema,
      schemaName: 'hashtag_suggestions',
    });

    expect(result).toEqual({ score: 80, suggested: ['#ai'] });
    const [, sentInput] = completion.mock.calls[0] as [
      string,
      { prompt: string },
    ];
    expect(sentInput.prompt).toContain('hashtag_suggestions');
    expect(sentInput.prompt).toContain('"additionalProperties":false');
  });

  it('unwraps a markdown-fenced answer rather than failing on transport', async () => {
    completion.mockResolvedValue({
      text: '```json\n{"score":80,"suggested":["#ai"]}\n```',
    });

    const result = await service.generateStructuredTextSync('owner/model', {
      input: {},
      prompt: 'Suggest hashtags',
      schema,
      schemaName: 'hashtag_suggestions',
    });

    expect(result).toEqual({ score: 80, suggested: ['#ai'] });
    expect(completion).toHaveBeenCalledTimes(1);
  });

  it('repairs once and bills every attempt at the usage each one reported', async () => {
    const firstUsage = {
      completion_tokens: 12,
      cost: 0.0004,
      prompt_tokens: 90,
    };
    const repairUsage = {
      completion_tokens: 9,
      cost: 0.0006,
      prompt_tokens: 140,
    };
    completion
      .mockResolvedValueOnce({
        text: '{"score":"high","suggested":[]}',
        usage: firstUsage,
      })
      .mockResolvedValueOnce({
        text: '{"score":80,"suggested":["#ai"]}',
        usage: repairUsage,
      });
    const onAttempt = vi.fn();

    const result = await service.generateStructuredTextSync('owner/model', {
      input: {},
      onAttempt,
      prompt: 'Suggest hashtags',
      schema,
      schemaName: 'hashtag_suggestions',
    });

    expect(result).toEqual({ score: 80, suggested: ['#ai'] });
    expect(completion).toHaveBeenCalledTimes(2);
    expect(onAttempt).toHaveBeenCalledTimes(2);
    expect(onAttempt.mock.calls[0]?.[2]).toBe(firstUsage);
    expect(onAttempt.mock.calls[1]?.[2]).toBe(repairUsage);
  });

  it('throws the typed error when the repair also fails', async () => {
    completion.mockResolvedValue({ text: '{"score":"high","suggested":[]}' });

    await expect(
      service.generateStructuredTextSync('owner/model', {
        input: {},
        prompt: 'Suggest hashtags',
        schema,
        schemaName: 'hashtag_suggestions',
      }),
    ).rejects.toBeInstanceOf(LlmStructuredOutputError);
    expect(completion).toHaveBeenCalledTimes(2);
  });
  it('rejects admission before any provider call', async () => {
    await expect(
      service.generateStructuredTextSync('owner/model', {
        input: {},
        prompt: 'Suggest hashtags',
        schema,
        schemaName: 'hashtags',
        beforeAttempt: () => {
          throw new Error('Budget exhausted');
        },
      }),
    ).rejects.toThrow();
    expect(completion).not.toHaveBeenCalled();
  });
  it('requires fresh admission for a repair after one billed attempt', async () => {
    completion.mockResolvedValue({
      text: '{"score":"invalid","suggested":[]}',
    });
    const admission = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Budget exhausted'));
    const onAttempt = vi.fn();
    await expect(
      service.generateStructuredTextSync('owner/model', {
        input: {},
        prompt: 'Suggest hashtags',
        schema,
        schemaName: 'hashtags',
        beforeAttempt: admission,
        onAttempt,
      }),
    ).rejects.toThrow();
    expect(completion).toHaveBeenCalledOnce();
    expect(onAttempt).toHaveBeenCalledOnce();
  });
});
