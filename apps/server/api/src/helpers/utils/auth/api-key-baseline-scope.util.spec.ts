import {
  assertApiKeyAgentToolBaselineAccess,
  resolveApiKeyMethodAccess,
} from '@api/helpers/utils/auth/api-key-baseline-scope.util';
import { getMcpCatalogOperations } from '@genfeedai/actions';
import { ApiKeyScope } from '@genfeedai/contracts';
import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';
import { ForbiddenException } from '@nestjs/common';

const READ = [...API_KEY_SCOPE_PRESETS.read];
const MCP = [...API_KEY_SCOPE_PRESETS.mcp];

describe('resolveApiKeyMethodAccess', () => {
  it.each([
    ['GET', 'read'],
    ['get', 'read'],
    ['HEAD', 'read'],
    ['OPTIONS', 'read'],
    ['POST', 'write'],
    ['PATCH', 'write'],
    ['PUT', 'write'],
    ['DELETE', 'write'],
    [undefined, 'write'],
  ] as const)('%s is a %s', (method, expected) => {
    expect(resolveApiKeyMethodAccess(method)).toBe(expected);
  });
});

describe('assertApiKeyAgentToolBaselineAccess', () => {
  it.each([
    ['a read-preset key', READ, 'get_brands'],
    ['an mcp-preset key', MCP, 'get_brands'],
    ['an mcp-preset key', MCP, 'create_post'],
    ['an admin key', [ApiKeyScope.ADMIN], 'create_post'],
    ['a read-preset key', READ, 'get_posts'],
    ['a posts:read key', [ApiKeyScope.POSTS_READ], 'get_posts'],
    ['a drafting key', [ApiKeyScope.POSTS_DRAFT], 'get_posts'],
    [
      'a Brand Kit grant',
      [ApiKeyScope.BRAND_KIT_WRITE],
      'draft_brand_voice_profile',
    ],
    [
      'a Brand Kit grant',
      [ApiKeyScope.BRAND_KIT_WRITE],
      'save_brand_voice_profile',
    ],
  ])('lets %s run %s', (_label, scopes, tool) => {
    expect(() =>
      assertApiKeyAgentToolBaselineAccess({ isApiKey: true, scopes }, tool, {}),
    ).not.toThrow();
  });

  // Changing ads lives in `manage_ads`, so it never costs a read key its reads.
  it.each([
    'get_ads',
    ...getMcpCatalogOperations('get_ads').map((entry) => entry.executionName),
  ])('lets a read-preset key run the ad read %s', (tool) => {
    expect(() =>
      assertApiKeyAgentToolBaselineAccess(
        { isApiKey: true, scopes: READ },
        tool,
        {},
      ),
    ).not.toThrow();
  });

  it.each([
    'manage_ads',
    ...getMcpCatalogOperations('manage_ads').map(
      (entry) => entry.executionName,
    ),
  ])('refuses a read-preset key running the ad change %s', (tool) => {
    expect(() =>
      assertApiKeyAgentToolBaselineAccess(
        { isApiKey: true, scopes: READ },
        tool,
        {},
      ),
    ).toThrow(ForbiddenException);
  });

  it('leaves session callers to their role checks', () => {
    expect(() =>
      assertApiKeyAgentToolBaselineAccess(
        { isApiKey: false, scopes: [] },
        'create_post',
        {},
      ),
    ).not.toThrow();
  });

  it.each([
    ['a read-preset key', READ, 'create_post'],
    ['a read-preset key', READ, 'transform_media'],
    ['a Brand Kit grant', [ApiKeyScope.BRAND_KIT_WRITE], 'create_post'],
    ['an existing MCP key', MCP, 'save_brand_voice_profile'],
    ['a key without scopes', [], 'get_brands'],
    [
      'a key without a posts scope',
      [ApiKeyScope.IMAGES_READ, ApiKeyScope.ANALYTICS_READ],
      'get_posts',
    ],
  ])('refuses %s running %s', (_label, scopes, tool) => {
    expect(() =>
      assertApiKeyAgentToolBaselineAccess({ isApiKey: true, scopes }, tool, {}),
    ).toThrow(ForbiddenException);
  });

  // `transform_media` also holds free edits, so its baseline alone would let a
  // posting key start paid dubbing that the HTTP route refuses it.
  describe('translating a video', () => {
    const run = (scopes: string[], operation: string) => () =>
      assertApiKeyAgentToolBaselineAccess(
        { isApiKey: true, scopes },
        'transform_media',
        { operation },
      );

    it.each([
      ['videos:create', [ApiKeyScope.VIDEOS_CREATE]],
      ['admin', [ApiKeyScope.ADMIN]],
    ])('is open to a key with %s', (_label, scopes) => {
      expect(run(scopes, 'translate')).not.toThrow();
    });

    it('is closed to a posting key that may run the other transforms', () => {
      expect(run([ApiKeyScope.POSTS_DRAFT], 'mirror')).not.toThrow();
      expect(run([ApiKeyScope.POSTS_DRAFT], 'translate')).toThrow(
        ForbiddenException,
      );
    });
  });

  it.each([
    'get_newsletter_subscribers',
    'get_newsletter_results',
    'get_social_conversations',
    'get_social_conversation',
  ])('holds %s to a posts scope', (tool) => {
    const run = (scopes: string[]) => () =>
      assertApiKeyAgentToolBaselineAccess({ isApiKey: true, scopes }, tool, {});

    expect(run(['images:read', 'images:create'])).toThrow(ForbiddenException);
    expect(run(MCP)).not.toThrow();
  });

  it.each([
    'create_outreach_sequence',
    'start_outreach_sequence',
    'pause_outreach_sequence',
    'complete_outreach_sequence',
    'get_outreach_sequence_analytics',
    'create_livestream_bot',
    'manage_livestream_bot',
  ])('holds %s to an admin key', (tool) => {
    const run = (scopes: string[]) => () =>
      assertApiKeyAgentToolBaselineAccess({ isApiKey: true, scopes }, tool, {});

    expect(run([...API_KEY_SCOPE_PRESETS.full])).toThrow(ForbiddenException);
    expect(run([ApiKeyScope.ADMIN])).not.toThrow();
  });
});
