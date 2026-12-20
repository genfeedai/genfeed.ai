import { describe, expect, it, vi } from 'vitest';

type Respond = (response?: Record<string, unknown>) => void;

const answerAs = vi.hoisted(
  () => (handler: string) => (request: object, respond: Respond) =>
    respond({ handler, request }),
);

vi.mock('~services/ask-genfeed-message', () => ({
  handleAskGenfeedMessage: answerAs('ask'),
}));
vi.mock('~services/outlier-baseline-message', () => ({
  handleOutlierBaselineMessage: answerAs('outlier'),
}));
vi.mock('~services/page-library-message', () => ({
  PAGE_LIBRARY_EVENTS: new Set(['pageLibraryList']),
  handlePageLibraryMessage: answerAs('library'),
}));

import {
  handlePageRequestMessage,
  PAGE_REQUEST_EVENTS,
} from '~services/page-request-message';

describe('page requests', () => {
  it('answers ask, library and outlier events, and nothing else', () => {
    expect([...PAGE_REQUEST_EVENTS].sort()).toEqual([
      'askGenfeed',
      'outlierBaselines',
      'pageLibraryList',
    ]);
  });

  it.each([
    ['askGenfeed', 'ask'],
    ['outlierBaselines', 'outlier'],
    ['pageLibraryList', 'library'],
  ])('answers %s once, from the %s handler', (event, handler) => {
    const request = { event, prompt: 'Make a carousel' };
    const responses: unknown[] = [];

    handlePageRequestMessage(
      request,
      (response) => responses.push(response),
      async () => null,
    );

    expect(responses).toEqual([{ handler, request }]);
  });
});
