import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LlmDispatcherService } from './llm-dispatcher.service';

describe('metered media dispatch', () => {
  it('uses the organization router key and records actual usage for every structured-output attempt', async () => {
    const router = {
      mediaCompletion: vi
        .fn()
        .mockResolvedValueOnce({
          id: 'first',
          model: 'served-version',
          choices: [{ message: { content: '{}' } }],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 2,
            total_tokens: 12,
            cost: 0.001,
          },
        })
        .mockResolvedValueOnce({
          id: 'repair',
          model: 'served-version',
          choices: [{ message: { content: '{"score":7}' } }],
          usage: {
            prompt_tokens: 20,
            completion_tokens: 3,
            total_tokens: 23,
            cost: 0.002,
          },
        }),
    };
    const byok = {
      resolveApiKey: vi.fn().mockResolvedValue({ apiKey: 'tenant-router-key' }),
    };
    const telemetry = {
      beginWorkflowOperation: vi.fn(),
      recordCompletion: vi.fn(),
    };
    const service = new LlmDispatcherService(
      { error: vi.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      router as never,
      byok as never,
      telemetry as never,
      {} as never,
    );
    const attempts: number[] = [];
    const result = await service.completeMediaStructured(
      {
        model: 'google/test',
        instructions: 'Judge audio',
        prompt: 'brief',
        media: {
          type: 'input_audio',
          input_audio: { data: 'YXVkaW8=', format: 'wav' },
        },
        maxOutputTokens: 100,
        schemaName: 'media_test',
        schema: z.object({ score: z.number() }),
        onAttempt: (response) => {
          attempts.push(response.usage.total_tokens);
        },
      },
      'org',
    );
    expect(result.score).toBe(7);
    expect(attempts).toEqual([12, 23]);
    expect(
      router.mediaCompletion.mock.calls.every(
        (call) => call[1] === 'tenant-router-key',
      ),
    ).toBe(true);
    expect(
      telemetry.recordCompletion.mock.calls.map((call) => call[0].model),
    ).toEqual(['served-version', 'served-version']);
  });
});
