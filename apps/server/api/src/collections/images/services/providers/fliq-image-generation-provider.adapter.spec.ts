import { FliqImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fliq-image-generation-provider.adapter';
import { describe, expect, it, vi } from 'vitest';

function request(overrides: Record<string, unknown> = {}) {
  return {
    abortSignal: new AbortController().signal,
    model: 'fal-ai/seedream-5.5',
    modelEndpoint: 'dola-seedream-5-5-261028',
    modelProvider: 'fliq',
    onProviderSubmissionStarted: vi.fn(),
    prompt: 'A sunrise',
    promptId: 'prompt-1',
    routedInput: { size: '2736x1536' },
    ...overrides,
  } as never;
}

describe('FliqImageGenerationProviderAdapter', () => {
  it('generates one image from the routed size and the prompt', async () => {
    const generateImage = vi
      .fn()
      .mockResolvedValue('https://cdn.example.com/image.png');
    const adapter = new FliqImageGenerationProviderAdapter({
      generateImage,
    } as never);
    const input = request();

    const prepared = await adapter.prepare(input);
    const result = await prepared.generate();

    expect(generateImage).toHaveBeenCalledWith(
      'dola-seedream-5-5-261028',
      { prompt: 'A sunrise', size: '2736x1536' },
      (input as { onProviderSubmissionStarted: unknown })
        .onProviderSubmissionStarted,
      (input as { abortSignal: unknown }).abortSignal,
      undefined,
    );
    expect(result).toEqual({
      externalId: 'https://cdn.example.com/image.png',
      kind: 'external-id',
      outputUrls: ['https://cdn.example.com/image.png'],
      promptId: 'prompt-1',
    });
    expect(prepared.completionKind).toBe('background-only');
    expect(prepared.outputStrategy).toBe('sequential');
  });

  it.each([
    ['no routed size', { routedInput: undefined }],
    ['no endpoint', { modelEndpoint: undefined }],
    ['an unbound key', { apiKeyOverride: 'byok' }],
  ])('refuses to run with %s', async (_label, overrides) => {
    const generateImage = vi.fn();
    const adapter = new FliqImageGenerationProviderAdapter({
      generateImage,
    } as never);

    await expect(adapter.prepare(request(overrides))).rejects.toThrow(
      'needs a routed offer and a Fliq credential',
    );
    expect(generateImage).not.toHaveBeenCalled();
  });
});
