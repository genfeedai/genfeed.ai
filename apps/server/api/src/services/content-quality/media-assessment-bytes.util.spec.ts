import { safeFetch } from '@libs/security/destination-guard';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MEDIA_ASSESSMENT_MAX_BYTES,
  readAssessmentMedia,
} from './media-assessment-bytes.util';

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));
afterEach(() => vi.useRealTimers());

describe('bounded assessment input', () => {
  it('reads the actual bounded bytes and normalized media type', async () => {
    vi.mocked(safeFetch).mockResolvedValue(
      new Response('waveform', {
        headers: { 'content-type': 'audio/wav; charset=binary' },
      }),
    );
    const result = await readAssessmentMedia('https://cdn.example/clip');
    expect(result.bytes.toString()).toBe('waveform');
    expect(result.mimeType).toBe('audio/wav');
  });
  it('rejects a streaming body that exceeds the limit without a length header', async () => {
    vi.mocked(safeFetch).mockResolvedValue(
      new Response(new Uint8Array(MEDIA_ASSESSMENT_MAX_BYTES + 1)),
    );
    await expect(
      readAssessmentMedia('https://cdn.example/clip'),
    ).rejects.toThrow('12 MB');
  });
  it('aborts a stalled body instead of waiting forever', async () => {
    vi.useFakeTimers();
    let bodyController: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        bodyController = controller;
      },
      cancel() {
        bodyController.close();
      },
    });
    vi.mocked(safeFetch).mockResolvedValue(new Response(body));
    const result = expect(
      readAssessmentMedia('https://cdn.example/clip'),
    ).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(30_001);
    await result;
  });
});
