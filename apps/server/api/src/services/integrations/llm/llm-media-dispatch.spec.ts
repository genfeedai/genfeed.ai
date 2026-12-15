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

  it.each([
    ['openai/gpt-6.3-astra', 'input_video', 'openai'],
    ['google/test', 'input_video', 'openrouter'],
    ['openai/gpt-6.3-astra', 'input_audio', 'openrouter'],
  ] as const)(
    'runs %s on %s through %s with that provider key',
    async (model, type, provider) => {
      const answer = {
        id: 'answer',
        model,
        choices: [{ message: { content: '{"score":7}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      };
      const openai = { videoCompletion: vi.fn().mockResolvedValue(answer) };
      const router = { mediaCompletion: vi.fn().mockResolvedValue(answer) };
      const telemetry = {
        beginWorkflowOperation: vi.fn(),
        recordCompletion: vi.fn(),
      };
      const service = new LlmDispatcherService(
        { error: vi.fn() } as never,
        {} as never,
        {} as never,
        openai as never,
        {} as never,
        router as never,
        {
          resolveApiKey: vi.fn(
            async (_organizationId: string, byok: string) => ({
              apiKey: `${byok}-key`,
            }),
          ),
        } as never,
        telemetry as never,
        {} as never,
      );
      await service.completeMediaStructured(
        {
          model,
          instructions: 'Judge',
          prompt: 'brief',
          media:
            type === 'input_video'
              ? { type, video_url: 'data:video/mp4;base64,dmlkZW8=' }
              : { type, input_audio: { data: 'YXVkaW8=', format: 'wav' } },
          maxOutputTokens: 100,
          schemaName: 'media_test',
          schema: z.object({ score: z.number() }),
        },
        'org',
      );
      const [used, unused] =
        provider === 'openai'
          ? [openai.videoCompletion, router.mediaCompletion]
          : [router.mediaCompletion, openai.videoCompletion];
      expect(used.mock.calls[0][1]).toBe(`${provider}-key`);
      expect(unused).not.toHaveBeenCalled();
      expect(telemetry.recordCompletion.mock.calls[0][0]).toMatchObject({
        provider,
      });
    },
  );
});
