import {
  extractKnowledgeRefreshSourceText,
  KnowledgeSourceUnavailableException,
} from '@api/collections/contexts/utils/knowledge-refresh-source-error.util';
import { HttpExceptionFilter } from '@api/helpers/filters/http-exception/http-exception.filter';
import { KnowledgeBaseCategory } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ArgumentsHost } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: vi.fn(),
}));

describe('knowledge refresh source HTTP contract', () => {
  it('returns the safe production JSON:API 422 without reporting to Sentry', async () => {
    const failure = await extractKnowledgeRefreshSourceText({
      category: KnowledgeBaseCategory.URL,
      referenceUrl: 'https://private.invalid/path?token=secret',
      fetchImpl: async () => {
        throw Object.assign(new Error('DNS private.invalid token=secret'), {
          code: 'ENOTFOUND',
        });
      },
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KnowledgeSourceUnavailableException);
    if (!(failure instanceof KnowledgeSourceUnavailableException))
      throw new Error('Expected source exception');
    const logged: string[] = [];
    const logger = createMockLogger({
      error: (message: string) => logged.push(`error: ${message}`),
    });
    const sent: { body?: unknown; status?: number } = {};
    const response = {
      json: (body: unknown) => {
        sent.body = body;
      },
      status(code: number) {
        sent.status = code;
        return this;
      },
    };
    const request = {
      method: 'POST',
      url: '/v1/knowledge-sources/source-1/refresh',
      originalUrl: '/v1/knowledge-sources/source-1/refresh',
      headers: {},
      body: {},
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    };
    const filter = new HttpExceptionFilter(
      logger,
      asConfigService({
        get: (key: string) =>
          key === 'NODE_ENV' || key === 'SENTRY_ENVIRONMENT'
            ? 'production'
            : undefined,
      }),
    );

    filter.catch(failure, host as ArgumentsHost);

    expect(sent.status).toBe(422);
    expect(sent.body).toEqual({
      errors: [
        expect.objectContaining({
          code: '422',
          title: 'Knowledge source unavailable',
          detail:
            'The source could not be reached. Check its URL and availability, then try again.',
        }),
      ],
    });
    expect(JSON.stringify(sent.body)).not.toMatch(
      /private\.invalid|token=secret|ENOTFOUND/,
    );
    expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([]);
    expect(logged).toEqual([]);
  });
});
