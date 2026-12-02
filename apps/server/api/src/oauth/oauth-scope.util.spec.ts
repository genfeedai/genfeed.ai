import { clampMcpScopes } from '@api/oauth/oauth-scope.util';
import { describe, expect, it } from 'vitest';

const standard = 'https://mcp.genfeed.ai/mcp';

describe('clampMcpScopes', () => {
  it('gives a standard resource the Brand Kit scope when no scope is asked for', () => {
    expect(clampMcpScopes(undefined, standard)).toContain('brand-kit:write');
  });

  it('keeps a standard client to exactly what it asked for', () => {
    expect(clampMcpScopes('brands:read', standard)).toEqual(['brands:read']);
    expect(clampMcpScopes('brands:read brand-kit:write', standard)).toEqual([
      'brands:read',
      'brand-kit:write',
    ]);
  });

  it.each([`${standard}/claude`, `${standard}/admin`])(
    'drops the Brand Kit scope on %s',
    (resource) => {
      expect(clampMcpScopes('brands:read brand-kit:write', resource)).toEqual([
        'brands:read',
      ]);
      expect(clampMcpScopes(undefined, resource)).not.toContain(
        'brand-kit:write',
      );
    },
  );
});
