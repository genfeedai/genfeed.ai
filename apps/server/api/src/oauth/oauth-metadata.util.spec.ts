import {
  buildOAuthAuthorizationServerMetadata,
  canonicalizeRequestedMcpResource,
  resolveAdvertisedMcpResource,
  resolveMcpResourceUrl,
  resolveOAuthIssuerUrl,
} from './oauth-metadata.util';

function config(values: Record<string, string | undefined>) {
  return {
    get: (key: string) => values[key],
  } as never;
}

describe('OAuth metadata', () => {
  it('uses the public API issuer instead of the internal service URL', () => {
    const serviceConfig = config({
      GENFEEDAI_API_PUBLIC_URL: 'https://api.genfeed.ai/',
      GENFEEDAI_API_URL: 'http://api.genfeed.internal:3010',
      GENFEEDAI_MCP_PUBLIC_URL: 'https://mcp.genfeed.ai/mcp',
    });
    const metadata = buildOAuthAuthorizationServerMetadata(serviceConfig);

    expect(metadata.issuer).toBe('https://api.genfeed.ai');
    expect(metadata).toMatchObject({
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    });
    expect(metadata.authorization_endpoint).toBe(
      'https://api.genfeed.ai/v1/oauth/authorize',
    );
    expect(metadata.code_challenge_methods_supported).toEqual(['S256']);
    expect(metadata).toMatchObject({
      op_policy_uri: 'https://genfeed.ai/privacy',
      op_tos_uri: 'https://genfeed.ai/terms',
      service_documentation: 'https://docs.genfeed.ai/api-reference/mcp',
    });
    expect(metadata.grant_types_supported).toEqual([
      'authorization_code',
      'refresh_token',
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
    ]);
    expect(metadata.token_endpoint_auth_methods_supported).toEqual(['none']);
    expect(metadata.revocation_endpoint).toBe(
      'https://api.genfeed.ai/v1/oauth/revoke',
    );
    expect(metadata.revocation_endpoint_auth_methods_supported).toEqual([
      'none',
    ]);
    expect(metadata.protected_resources).toEqual([
      'https://mcp.genfeed.ai/mcp',
      'https://mcp.genfeed.ai/mcp/claude',
      'https://mcp.genfeed.ai/mcp/chatgpt',
    ]);
    expect(metadata.agent_auth).toEqual({
      claim_endpoint: 'https://api.genfeed.ai/v1/agent/auth/claim',
      claim_uri: 'https://api.genfeed.ai/v1/agent/auth/claim',
      identity_endpoint: 'https://api.genfeed.ai/v1/agent/auth',
      identity_types_supported: ['identity_assertion', 'service_auth'],
      identity_assertion: {
        assertion_types_supported: ['verified_email'],
        credential_types_supported: ['api_key'],
      },
      register_uri: 'https://api.genfeed.ai/v1/agent/auth',
      revocation_uri: 'https://api.genfeed.ai/v1/agent/auth/revoke',
      service_auth: {
        credential_types_supported: ['api_key'],
      },
      skill: 'https://genfeed.ai/auth.md',
    });
  });

  it('lists registration without an email only while agent signup is open', () => {
    const serviceConfig = config({
      GENFEEDAI_API_PUBLIC_URL: 'https://api.genfeed.ai',
    });
    const supportedTypes = (isAgentSignupOpen: boolean) =>
      buildOAuthAuthorizationServerMetadata(serviceConfig, isAgentSignupOpen)
        .agent_auth.identity_types_supported;

    expect(supportedTypes(true)).toContain('anonymous');
    expect(supportedTypes(false)).not.toContain('anonymous');
  });

  it("advertises the operator's own policies and docs", () => {
    const metadata = buildOAuthAuthorizationServerMetadata(
      config({
        GENFEED_DOCS_URL: 'https://docs.example.test/',
        GENFEEDAI_API_PUBLIC_URL: 'https://api.example.test',
        GENFEEDAI_PUBLIC_URL: 'https://content.example.test',
      }),
    );

    expect(metadata).toMatchObject({
      op_policy_uri: 'https://content.example.test/privacy',
      op_tos_uri: 'https://content.example.test/terms',
      service_documentation: 'https://docs.example.test/api-reference/mcp',
    });
  });

  it('falls back to service URLs for self-hosted deployments', () => {
    const serviceConfig = config({
      GENFEEDAI_API_URL: 'http://genfeed.localhost:3010/',
      GENFEEDAI_MICROSERVICES_MCP_URL: 'http://genfeed.localhost:3014',
    });

    expect(resolveOAuthIssuerUrl(serviceConfig)).toBe(
      'http://genfeed.localhost:3010',
    );
    expect(resolveMcpResourceUrl(serviceConfig)).toBe(
      'http://genfeed.localhost:3014/mcp',
    );
  });

  describe('protected-resource identifier', () => {
    it.each([
      'https://mcp.genfeed.ai/mcp',
      'https://mcp.genfeed.ai',
      'https://mcp.genfeed.ai/',
      'https://mcp.genfeed.ai/mcp/',
    ])(
      'derives one identifier from GENFEEDAI_MCP_PUBLIC_URL=%s',
      (spelling) => {
        const serviceConfig = config({ GENFEEDAI_MCP_PUBLIC_URL: spelling });

        expect(resolveMcpResourceUrl(serviceConfig)).toBe(
          'https://mcp.genfeed.ai/mcp',
        );
        expect(
          buildOAuthAuthorizationServerMetadata(serviceConfig)
            .protected_resources,
        ).toEqual([
          'https://mcp.genfeed.ai/mcp',
          'https://mcp.genfeed.ai/mcp/claude',
          'https://mcp.genfeed.ai/mcp/chatgpt',
        ]);
      },
    );

    it('prefers the public URL over the internal service URL', () => {
      const serviceConfig = config({
        GENFEEDAI_MCP_PUBLIC_URL: 'https://mcp.genfeed.ai',
        GENFEEDAI_MICROSERVICES_MCP_URL: 'http://mcp.genfeed.internal:3014',
      });

      expect(resolveMcpResourceUrl(serviceConfig)).toBe(
        'https://mcp.genfeed.ai/mcp',
      );
    });

    it.each([
      'http://genfeed.localhost:3014',
      'http://genfeed.localhost:3014/',
      'http://genfeed.localhost:3014/mcp',
    ])(
      'still reads GENFEEDAI_MICROSERVICES_MCP_URL=%s as the fallback key',
      (spelling) => {
        const serviceConfig = config({
          GENFEEDAI_MICROSERVICES_MCP_URL: spelling,
        });

        expect(resolveMcpResourceUrl(serviceConfig)).toBe(
          'http://genfeed.localhost:3014/mcp',
        );
      },
    );

    it('uses the local MCP default when neither key is configured', () => {
      expect(resolveMcpResourceUrl(config({}))).toBe(
        'http://localhost:3014/mcp',
      );
    });

    it('fails naming the variable when the configured URL is invalid', () => {
      expect(() =>
        resolveMcpResourceUrl(
          config({ GENFEEDAI_MCP_PUBLIC_URL: 'mcp.genfeed.ai/mcp' }),
        ),
      ).toThrow(/GENFEEDAI_MCP_PUBLIC_URL/);
    });
  });
});

describe('canonicalizeRequestedMcpResource', () => {
  it.each([
    ['https://mcp.genfeed.ai/mcp?profile=full', 'https://mcp.genfeed.ai/mcp'],
    [
      'https://mcp.genfeed.ai/mcp?toolsets=core,generation',
      'https://mcp.genfeed.ai/mcp',
    ],
    [
      'https://mcp.genfeed.ai/mcp/?profile=directory&toolsets=core',
      'https://mcp.genfeed.ai/mcp',
    ],
    [
      'https://mcp.genfeed.ai/mcp?profile=studio&app=clipper,motion',
      'https://mcp.genfeed.ai/mcp',
    ],
  ])('drops MCP routing params from %s', (requested, canonical) => {
    expect(canonicalizeRequestedMcpResource(requested)).toBe(canonical);
  });

  it.each([
    'https://mcp.genfeed.ai/mcp',
    'https://mcp.genfeed.ai/mcp?profile=full&tenant=other',
    'https://mcp.genfeed.ai/mcp?profile=full#fragment',
    'https://mcp.genfeed.ai/mcp?profile=full#',
    'https://reviewer@mcp.genfeed.ai/mcp?profile=full',
    'https://evil.example/mcp?profile=full',
    'not a url',
  ])('leaves %s for the exact comparison to judge', (requested) => {
    const canonical = canonicalizeRequestedMcpResource(requested);
    expect(canonical === 'https://mcp.genfeed.ai/mcp').toBe(
      requested === 'https://mcp.genfeed.ai/mcp',
    );
  });
});

describe('resolveAdvertisedMcpResource', () => {
  const serviceConfig = config({
    GENFEEDAI_MCP_PUBLIC_URL: 'https://mcp.genfeed.ai/mcp',
  });

  it.each([
    'https://mcp.genfeed.ai/mcp',
    'https://mcp.genfeed.ai/mcp/claude',
    'https://mcp.genfeed.ai/mcp/chatgpt',
    'https://mcp.genfeed.ai/mcp/admin',
  ])('accepts %s', (requested) => {
    expect(resolveAdvertisedMcpResource(serviceConfig, requested)).toBe(
      requested,
    );
  });

  it.each([
    'https://mcp.genfeed.ai/mcp/other',
    'https://mcp.genfeed.ai/mcp/admin/extra',
    'https://other.example/mcp/chatgpt',
    'https://other.example/mcp/admin',
  ])('rejects %s', (requested) => {
    expect(resolveAdvertisedMcpResource(serviceConfig, requested)).toBe(
      undefined,
    );
  });

  it('keeps the admin endpoint out of the discoverable protected resources', () => {
    expect(
      buildOAuthAuthorizationServerMetadata(serviceConfig).protected_resources,
    ).toEqual([
      'https://mcp.genfeed.ai/mcp',
      'https://mcp.genfeed.ai/mcp/claude',
      'https://mcp.genfeed.ai/mcp/chatgpt',
    ]);
  });
});
