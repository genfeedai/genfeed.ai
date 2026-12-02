import { assertBrandKitWriteGrant } from '@api/collections/api-keys/utils/brand-kit-write-grant.util';
import { ActionOrigin } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const scopes = ['brands:read', 'brand-kit:write'];
const metadata = {
  kind: 'mcp-oauth-session',
  mcpAccessMode: 'standard',
  resource: 'https://mcp.genfeed.ai/mcp',
};
const refusal = /Brand Kit write permission requires an OAuth grant/;

function grant(
  overrides: Partial<Parameters<typeof assertBrandKitWriteGrant>[0]> = {},
) {
  return () =>
    assertBrandKitWriteGrant(
      { metadata, scopes, ...overrides },
      ActionOrigin.MCP,
    );
}

describe('assertBrandKitWriteGrant', () => {
  it('lets a key without the scope through', () => {
    expect(
      grant({ allowedBrandIds: ['a', 'b'], scopes: ['brands:read'] }),
    ).not.toThrow();
  });

  it.each([
    ['one selected brand', { allowedBrandIds: ['a'], defaultBrandId: 'a' }],
    ['all brands in one organization', {}],
    [
      'all brands in all organizations',
      {
        metadata: { ...metadata, canSwitchOrganizations: true },
      },
    ],
  ])('accepts a grant for %s on the standard endpoint', (_name, overrides) => {
    expect(grant(overrides)).not.toThrow();
  });

  it.each([
    [
      'one brand that can switch organizations',
      {
        allowedBrandIds: ['a'],
        defaultBrandId: 'a',
        metadata: { ...metadata, canSwitchOrganizations: true },
      },
    ],
    ['several brands', { allowedBrandIds: ['a', 'b'], defaultBrandId: 'a' }],
    ['a default brand without a limit', { defaultBrandId: 'a' }],
    [
      'the Claude connector',
      {
        metadata: {
          ...metadata,
          mcpAccessMode: 'claude',
          resource: 'https://mcp.genfeed.ai/mcp/claude',
        },
      },
    ],
    [
      'the admin endpoint',
      {
        metadata: {
          ...metadata,
          mcpAccessMode: 'admin',
          resource: 'https://mcp.genfeed.ai/mcp/admin',
        },
      },
    ],
    ['a plain key', { metadata: {} }],
  ])('refuses %s', (_name, overrides) => {
    expect(grant(overrides)).toThrow(refusal);
  });

  it('refuses a grant that did not come from the MCP consent flow', () => {
    const input = { metadata, scopes };
    expect(() => assertBrandKitWriteGrant(input, ActionOrigin.UI)).toThrow(
      refusal,
    );
    expect(() => assertBrandKitWriteGrant(input)).toThrow(refusal);
  });
});
