import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import type { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { HeyGenVideoToolsService } from '@api/services/integrations/heygen/services/heygen-video-tools.service';
import type { PollUntilService } from '@api/shared/services/poll-until/poll-until.service';
import type { HttpService } from '@nestjs/axios';
import { BadRequestException } from '@nestjs/common';
import { AxiosError, type AxiosResponse } from 'axios';
import { type Observable, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('axios');

interface Reply {
  data: unknown;
}

/**
 * Answers each URL from a table; a POST answers with `posted`, or fails with
 * `rejection`.
 */
function createService(
  replies: Record<string, unknown>,
  posted: unknown,
  rejection?: Error,
) {
  const sent: { body: unknown; url: string }[] = [];
  const idempotencyKeys: unknown[] = [];
  const httpService = {
    get: (url: string) => of<Reply>({ data: replies[url] }),
    post: (
      url: string,
      body: unknown,
      config?: { headers?: Record<string, unknown> },
    ): Observable<Reply> => {
      sent.push({ body, url });
      idempotencyKeys.push(config?.headers?.['Idempotency-Key']);
      return rejection
        ? throwError(() => rejection)
        : of<Reply>({ data: posted });
    },
  } as unknown as HttpService;
  const pollUntilService = {
    poll: async <T>(read: () => Promise<T>) => ({ value: await read() }),
  } as unknown as PollUntilService;
  const heyGenService = {
    recordSubmissionStatus: vi.fn(),
    resolveOrganizationConnection: async () => ({ apiKey: 'platform-key' }),
  } as unknown as HeyGenService;
  return {
    idempotencyKeys,
    sent,
    service: new HeyGenVideoToolsService(
      httpService,
      pollUntilService,
      heyGenService,
    ),
  };
}

describe('HeyGenVideoToolsService', () => {
  it('returns the finished video of a completed Video Agent session', async () => {
    const { sent, service } = createService(
      {
        'https://api.heygen.com/v3/video-agents/s1': {
          data: { status: 'completed', video_id: 'v1' },
        },
        'https://api.heygen.com/v3/videos/v1': {
          data: { status: 'completed', video_url: 'https://cdn.test/v1.mp4' },
        },
      },
      { data: { session_id: 's1' } },
    );
    await expect(
      service.generateVideoAgentVideo({ prompt: 'a launch ad' }),
    ).resolves.toEqual({ videoUrl: 'https://cdn.test/v1.mp4' });
    expect(sent).toEqual([
      {
        body: { prompt: 'a launch ad' },
        url: 'https://api.heygen.com/v3/video-agents',
      },
    ]);
  });

  it('reports the failure message of a failed Video Agent session', async () => {
    const { service } = createService(
      {
        'https://api.heygen.com/v3/video-agents/s1': {
          data: { failure_message: 'no credits', status: 'failed' },
        },
      },
      { data: { session_id: 's1' } },
    );
    await expect(
      service.generateVideoAgentVideo({ prompt: 'a launch ad' }),
    ).rejects.toThrow('no credits');
  });

  it('submits a translation and returns a reference to its own endpoint', async () => {
    const { sent, service } = createService(
      {},
      { data: { video_translation_ids: ['t1'] } },
    );
    await expect(
      service.submitVideoTranslation({
        apiKey: 'key',
        language: 'es',
        requestId: 'output-1',
        videoUrl: 'https://cdn.test/source.mp4',
      }),
    ).resolves.toBe('heygen-translation:t1');
    expect(sent[0]?.body).toEqual({
      callback_id: 'output-1',
      output_languages: ['Spanish'],
      video: { type: 'url', url: 'https://cdn.test/source.mp4' },
    });
  });

  it('sends one output under one provider key, so a repeat cannot pay twice', async () => {
    const { idempotencyKeys, service } = createService(
      {},
      { data: { video_translation_ids: ['t1'] } },
    );
    const submit = (requestId: string) =>
      service.submitVideoTranslation({
        apiKey: 'key',
        language: 'es',
        requestId,
        videoUrl: 'https://cdn.test/source.mp4',
      });
    await submit('output-1');
    await submit('output-1');
    await submit('output-2');

    expect(idempotencyKeys[0]).toBeTruthy();
    expect(idempotencyKeys[1]).toBe(idempotencyKeys[0]);
    expect(idempotencyKeys[2]).not.toBe(idempotencyKeys[0]);
  });

  it('fails a translation HeyGen accepted without an id', async () => {
    const { service } = createService({}, { data: {} });
    await expect(
      service.submitVideoTranslation({
        apiKey: 'key',
        language: 'es',
        requestId: 'output-1',
        videoUrl: 'https://cdn.test/source.mp4',
      }),
    ).rejects.toThrow('no translation id');
  });

  it.each([
    [400, BadRequestException],
    [402, HeyGenSubmissionRejectedError],
    [422, BadRequestException],
    [429, BadRequestException],
  ])(
    'reports HTTP %i as a final refusal, so the credits can be refunded',
    async (status, expected) => {
      const { service } = createService(
        {},
        {},
        new AxiosError('refused', undefined, undefined, undefined, {
          data: { error: { code: 'invalid_parameter', param: 'video' } },
          status,
        } as AxiosResponse),
      );
      await expect(
        service.submitVideoTranslation({
          apiKey: 'key',
          language: 'es',
          requestId: 'output-1',
          videoUrl: 'https://cdn.test/source.mp4',
        }),
      ).rejects.toBeInstanceOf(expected);
    },
  );

  it.each([
    [
      'a server error',
      new AxiosError('down', undefined, undefined, undefined, {
        data: {},
        status: 503,
      } as AxiosResponse),
    ],
    ['a dropped connection', new AxiosError('timeout', 'ECONNABORTED')],
  ])(
    'leaves %s unresolved, because the job may have started',
    async (_label, rejection) => {
      const { service } = createService({}, {}, rejection);
      await expect(
        service.submitVideoTranslation({
          apiKey: 'key',
          language: 'es',
          requestId: 'output-1',
          videoUrl: 'https://cdn.test/source.mp4',
        }),
      ).rejects.toBe(rejection);
    },
  );

  it('refuses an insecure source before calling HeyGen', async () => {
    const { sent, service } = createService({}, {});
    await expect(
      service.submitVideoTranslation({
        apiKey: 'key',
        language: 'es',
        requestId: 'output-1',
        videoUrl: 'http://cdn.test/source.mp4',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(sent).toEqual([]);
  });
});
