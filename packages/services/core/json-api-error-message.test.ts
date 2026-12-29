import { describe, expect, it } from 'vitest';
import {
  getJsonApiErrorMember,
  getJsonApiErrorMessage,
  getJsonApiErrorMetaBoolean,
  getJsonApiErrorMetaCode,
  getJsonApiErrorMetaNumber,
  getPersistedVideoIngredientIds,
} from './json-api-error-message';

describe('getJsonApiErrorMetaCode', () => {
  const refusal = (reason: unknown) => ({
    errors: [{ meta: { email: 'user@example.com', reason } }],
  });

  it('reads a machine-readable reason code', () => {
    expect(
      getJsonApiErrorMetaCode(refusal('MENTION_NEEDS_SHARE'), 'reason'),
    ).toBe('MENTION_NEEDS_SHARE');
  });

  it.each([
    ['free text', refusal('Marco cannot open this thread')],
    ['a number', refusal(409)],
    ['a missing key', { errors: [{ meta: {} }] }],
    ['a non-document', new Error('boom')],
  ])('returns undefined for %s', (_label, error) => {
    expect(getJsonApiErrorMetaCode(error, 'reason')).toBeUndefined();
  });

  it('never reads a personal value stored under another key', () => {
    expect(
      getJsonApiErrorMetaCode(refusal('MENTION_NEEDS_SHARE'), 'email'),
    ).toBeUndefined();
  });
});

describe('getJsonApiErrorMessage', () => {
  it('uses actionable JSON:API detail from plain-object service failures', () => {
    expect(
      getJsonApiErrorMessage(
        {
          errors: [
            {
              detail: 'Reload the remix brief before saving again.',
              title: 'Stale remix revision',
            },
          ],
        },
        'Fallback',
      ),
    ).toBe('Reload the remix brief before saving again.');
  });

  it('exposes the first JSON:API member without private meta', () => {
    expect(
      getJsonApiErrorMember({
        errors: [
          {
            code: '422',
            detail: 'Unsorted shelf is temporarily unavailable',
            meta: { email: 'user@example.com' },
            title: 'Ingredient query failed',
          },
        ],
      }),
    ).toEqual({
      code: '422',
      detail: 'Unsorted shelf is temporarily unavailable',
      status: 422,
      title: 'Ingredient query failed',
    });
  });

  it.each([
    [
      'a server fault',
      { errors: [{ detail: 'Prisma P2002 on posts', status: '500' }] },
    ],
    [
      'an unavailable upstream',
      { errors: [{ detail: 'upstream connect error', status: '503' }] },
    ],
    [
      'a decode failure',
      new TypeError('Invalid JSON:API document: expected resource data'),
    ],
    ['a property read', new TypeError('Cannot read properties of undefined')],
    ['a JSON parse failure', new SyntaxError('Unexpected token < in JSON')],
    [
      'the production HTTP error',
      Object.assign(new Error('Request failed with status 404 (Not Found)'), {
        status: 404,
        statusText: 'Not Found',
      }),
    ],
    [
      'a raw HTTP client error',
      Object.assign(new Error('Request failed with status code 502'), {
        isAxiosError: true,
      }),
    ],
    [
      'an agent API server fault',
      Object.assign(new Error('Failed to run: 500 - stack'), {
        detail: 'stack',
        status: 500,
      }),
    ],
    [
      'an agent API network failure',
      Object.assign(new Error('Failed to fetch'), { status: 0 }),
    ],
    [
      'an agent API decode failure',
      Object.assign(new Error('Failed to decode JSON response'), {
        name: 'AgentApiDecodeError',
      }),
    ],
  ])('shows the fallback for %s', (_label, error) => {
    expect(getJsonApiErrorMessage(error, 'Fallback')).toBe('Fallback');
  });

  it('keeps the server words of a refused request', () => {
    expect(
      getJsonApiErrorMessage(
        { errors: [{ detail: 'Pick a voice first.', status: '422' }] },
        'Fallback',
      ),
    ).toBe('Pick a voice first.');
    expect(
      getJsonApiErrorMessage(
        Object.assign(new Error('Failed to run: 409 - Already running.'), {
          detail: 'Already running.',
          status: 409,
        }),
        'Fallback',
      ),
    ).toBe('Already running.');
  });

  it('keeps the connection copy the interceptor wrote for users', () => {
    const offline = Object.assign(
      new Error('Network error. Please check your connection and try again.'),
      { isNetworkError: true, status: 500 },
    );
    expect(getJsonApiErrorMessage(offline, 'Fallback')).toBe(offline.message);
  });

  it('falls back through title, Error message, and the supplied default', () => {
    expect(
      getJsonApiErrorMessage(
        { errors: [{ title: 'Source is unauthorized' }] },
        'Fallback',
      ),
    ).toBe('Source is unauthorized');
    expect(
      getJsonApiErrorMessage(new Error('Network failed'), 'Fallback'),
    ).toBe('Network failed');
    expect(getJsonApiErrorMessage({}, 'Fallback')).toBe('Fallback');
  });

  describe('meta primitives', () => {
    const document = {
      errors: [
        {
          code: 'billing_provider_unavailable',
          meta: {
            email: 'user@example.com',
            isRetryable: true,
            maxRetries: 1,
            retryAfterSeconds: 5,
          },
        },
      ],
    };

    it('reads a named number and boolean', () => {
      expect(getJsonApiErrorMetaNumber(document, 'retryAfterSeconds')).toBe(5);
      expect(getJsonApiErrorMetaNumber(document, 'maxRetries')).toBe(1);
      expect(getJsonApiErrorMetaBoolean(document, 'isRetryable')).toBe(true);
    });

    it('never hands back a value of the wrong primitive type', () => {
      // The privacy guarantee of these readers is that only the named
      // primitive can come out; a string in `meta` is not a number.
      expect(getJsonApiErrorMetaNumber(document, 'email')).toBeUndefined();
      expect(getJsonApiErrorMetaBoolean(document, 'email')).toBeUndefined();
      expect(
        getJsonApiErrorMetaNumber(document, 'isRetryable'),
      ).toBeUndefined();
    });

    it.each([
      ['an absent key', { errors: [{ meta: {} }] }],
      ['no meta at all', { errors: [{ code: 'x' }] }],
      ['no errors', {}],
      ['a non-document', new Error('boom')],
      ['null', null],
    ])('returns undefined for %s', (_label, error) => {
      expect(getJsonApiErrorMetaNumber(error, 'maxRetries')).toBeUndefined();
      expect(getJsonApiErrorMetaBoolean(error, 'isRetryable')).toBeUndefined();
    });
  });
});

interface InvalidPersistedVideoIdsCase {
  readonly label: string;
  readonly ids: readonly unknown[];
}

const invalidPersistedVideoIdsCases: readonly InvalidPersistedVideoIdsCase[] = [
  { label: 'empty list', ids: [] },
  { label: 'empty ID', ids: [''] },
  { label: 'duplicate IDs', ids: ['a', 'a'] },
  { label: 'leading whitespace', ids: [' a'] },
  { label: 'trailing whitespace', ids: ['a '] },
  { label: 'newline control', ids: ['a\n'] },
  { label: 'null control', ids: ['a\u0000'] },
  { label: 'oversized ID', ids: ['a'.repeat(129)] },
  { label: 'oversized list', ids: ['a', 'b', 'c', 'd', 'e'] },
  { label: 'numeric ID', ids: [1] },
  { label: 'mixed null ID', ids: ['a', null] },
];

describe('persisted video identity reader', () => {
  it('reads only the first actual member, direct/Axios documents and sanitized Error', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const document = {
      errors: [
        null,
        { meta: { persistedVideoIngredientIds: ids } },
        { meta: { persistedVideoIngredientIds: ['other'] } },
      ],
    };
    expect(getPersistedVideoIngredientIds(document)).toEqual(ids);
    expect(
      getPersistedVideoIngredientIds({ response: { data: document } }),
    ).toEqual(ids);
    expect(getPersistedVideoIngredientIds(document)).not.toBe(ids);
    expect(
      getPersistedVideoIngredientIds(
        Object.assign(new Error('sanitized'), {
          persistedVideoIngredientIds: ['a'],
        }),
      ),
    ).toEqual(['a']);
    expect(
      getPersistedVideoIngredientIds({
        errors: [{}, { meta: { persistedVideoIngredientIds: ids } }],
      }),
    ).toEqual([]);
  });
  it.each(invalidPersistedVideoIdsCases)(
    'refuses invalid complete envelope: $label',
    ({ ids }) => {
      expect(
        getPersistedVideoIngredientIds({
          errors: [{ meta: { persistedVideoIngredientIds: ids } }],
        }),
      ).toEqual([]);
      expect(
        getPersistedVideoIngredientIds(
          Object.assign(new Error('sanitized'), {
            persistedVideoIngredientIds: ids,
          }),
        ),
      ).toEqual([]);
    },
  );
});
