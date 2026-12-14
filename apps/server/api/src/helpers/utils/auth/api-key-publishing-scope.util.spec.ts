import {
  assertApiKeyAgentPublishingScope,
  assertApiKeyPublishingScope,
  isPublishingMcpApprovalTool,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { ForbiddenException } from '@nestjs/common';

describe('API key publishing scope policy', () => {
  describe.each([
    'record_external_publication',
    'track_post_link',
    'create_newsletter_draft',
    'update_newsletter_draft',
  ])('%s', (toolName) => {
    it('accepts draft capability without publishing capability', () => {
      expect(() =>
        assertApiKeyAgentPublishingScope(
          { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
          toolName,
          {},
        ),
      ).not.toThrow();
    });
    it.each([
      { scopes: [] },
      { scopes: [ApiKeyScope.ANALYTICS_READ] },
      { scopes: [ApiKeyScope.POSTS_PUBLISH] },
      { scopes: [ApiKeyScope.POSTS_SCHEDULE] },
    ])('rejects missing draft capability: %j', ({ scopes }) => {
      expect(() =>
        assertApiKeyAgentPublishingScope(
          { isApiKey: true, scopes },
          toolName,
          {},
        ),
      ).toThrow(ForbiddenException);
    });
  });
  it.each([{}, { scheduledFor: '2099-01-15T09:00:00Z' }])(
    'needs the schedule scope to request a newsletter send: %j',
    (parameters) => {
      const assertSend = (scopes: string[]) => () =>
        assertApiKeyAgentPublishingScope(
          { isApiKey: true, scopes },
          'send_newsletter',
          parameters,
        );
      expect(assertSend([ApiKeyScope.POSTS_SCHEDULE])).not.toThrow();
      expect(assertSend([ApiKeyScope.POSTS_DRAFT])).toThrow(ForbiddenException);
    },
  );
  it('accepts the canonical draft scope', () => {
    expect(() =>
      assertApiKeyPublishingScope(
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
        'draft',
      ),
    ).not.toThrow();
  });

  it.each([
    ['schedule', ApiKeyScope.POSTS_SCHEDULE],
    ['approve', ApiKeyScope.POSTS_APPROVE],
    ['publish', ApiKeyScope.POSTS_PUBLISH],
  ] as const)('requires the exact %s scope', (capability, scope) => {
    expect(() =>
      assertApiKeyPublishingScope(
        { isApiKey: true, scopes: [scope] },
        capability,
      ),
    ).not.toThrow();
    expect(() =>
      assertApiKeyPublishingScope(
        { isApiKey: true, scopes: [` ${scope}`] },
        capability,
      ),
    ).toThrow(ForbiddenException);
  });

  it('fails closed when API key scope metadata is missing', () => {
    let thrown: unknown;
    try {
      assertApiKeyPublishingScope(
        { isApiKey: true, scopes: undefined },
        'draft',
      );
    } catch (error: unknown) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
      }),
    });
  });

  it('does not change Better Auth or local identity behavior', () => {
    expect(() =>
      assertApiKeyPublishingScope(
        { isApiKey: false, scopes: undefined },
        'publish',
      ),
    ).not.toThrow();
    expect(() =>
      assertApiKeyPublishingScope(
        { isApiKey: undefined, scopes: undefined },
        'publish',
      ),
    ).not.toThrow();
  });

  it('identifies only deferred MCP tools that can publish', () => {
    expect(isPublishingMcpApprovalTool('create_scheduled_release')).toBe(true);
    expect(isPublishingMcpApprovalTool('post_social_reply')).toBe(true);
    expect(isPublishingMcpApprovalTool('send_newsletter')).toBe(true);
    expect(isPublishingMcpApprovalTool('create_newsletter_draft')).toBe(false);
    expect(isPublishingMcpApprovalTool('create_article')).toBe(false);
    expect(isPublishingMcpApprovalTool('generate')).toBe(false);
    expect(isPublishingMcpApprovalTool('schedule_post')).toBe(false);
  });
});

describe('publication credential link API-key policy', () => {
  it.each([ApiKeyScope.POSTS_DRAFT])(
    'accepts %s for linking without publish capability',
    (scope) => {
      expect(() =>
        assertApiKeyAgentPublishingScope(
          { isApiKey: true, scopes: [scope] },
          'link_external_publication_credential',
          {},
        ),
      ).not.toThrow();
    },
  );
  it.each([
    { scopes: [] },
    { scopes: [ApiKeyScope.ANALYTICS_READ] },
    { scopes: [ApiKeyScope.POSTS_PUBLISH] },
    { scopes: [ApiKeyScope.POSTS_SCHEDULE] },
  ])('rejects linking without draft capability: %j', ({ scopes }) => {
    expect(() =>
      assertApiKeyAgentPublishingScope(
        { isApiKey: true, scopes },
        'link_external_publication_credential',
        {},
      ),
    ).toThrow(ForbiddenException);
  });
});
