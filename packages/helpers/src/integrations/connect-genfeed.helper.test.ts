import {
  buildConnectGenfeedChatPrompt,
  buildConnectGenfeedInstructions,
  buildConnectOnboardingPrompt,
  buildGenfeedAgentSetupPrompt,
} from './connect-genfeed.helper';

describe('buildGenfeedAgentSetupPrompt', () => {
  it('sets up only the chosen client and verifies without content writes', () => {
    const prompt = buildGenfeedAgentSetupPrompt(
      'https://mcp.genfeed.ai/mcp/',
      'Codex',
    );
    expect(prompt).toContain('for Codex.');
    expect(prompt).toContain('npx skills add genfeedai/agent');
    expect(prompt).toContain(
      'Skip this step if the playbook is already available',
    );
    expect(prompt).toContain('Authenticate only the selected client');
    expect(prompt).toContain('read-only get_account and get_brands');
    expect(prompt).toContain(
      'Do not generate content, schedule, publish, or resolve approvals',
    );
    expect(prompt).not.toMatch(/GENFEED_API_KEY|Bearer/);
  });

  it('uses quoted endpoints in commands and rejects unsupported protocols', () => {
    const prompt = buildGenfeedAgentSetupPrompt(
      'https://mcp.genfeed.ai/mcp?toolsets=content',
    );
    expect(prompt).toContain(
      "--url 'https://mcp.genfeed.ai/mcp?toolsets=content'",
    );
    expect(() => buildGenfeedAgentSetupPrompt('file:///tmp/mcp')).toThrow();
  });
});

describe('Claude uses the full-access endpoint', () => {
  it.each([
    ['https://mcp.genfeed.ai/mcp'],
    ['https://mcp.genfeed.ai/mcp/'],
    ['https://mcp.genfeed.ai/mcp/claude'],
    ['https://mcp.genfeed.ai/MCP/Claude/?profile=full'],
    ['https://mcp.genfeed.ai/mcp?toolsets=content'],
  ])('shows the same Claude Code command from %s', (endpoint) => {
    expect(
      buildConnectGenfeedInstructions('claude-code', endpoint).primaryCommand,
    ).toBe(
      'claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp',
    );
  });

  it.each([
    'https://mcp.genfeed.ai/mcp',
    'https://mcp.genfeed.ai/mcp/claude/?profile=full',
    'https://mcp.genfeed.ai/MCP/Claude/?profile=full',
  ])(
    'writes the setup prompt for %s without the Claude endpoint',
    (endpoint) => {
      const prompt = buildGenfeedAgentSetupPrompt(endpoint, 'Claude Code');

      expect(prompt).toContain('Endpoint: https://mcp.genfeed.ai/mcp\n');
      expect(prompt).toContain(
        'Only if the selected client is Claude Code: claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp\n',
      );
      expect(prompt).toContain(
        'Only if the selected client is Codex: codex mcp add genfeed --url https://mcp.genfeed.ai/mcp\n',
      );
      expect(prompt).toContain(
        'Claude and Cowork use the same endpoint as every other client',
      );
      expect(prompt).not.toMatch(
        /\/claude|genfeed-media|Genfeed Studio|plugin install genfeed/i,
      );
      expect(prompt).toContain('Claude requires OAuth');
      expect(prompt).toContain('Never run skills add for any Claude client');
      expect(prompt).toContain('For non-Claude clients, install');
    },
  );
});

describe('buildConnectGenfeedChatPrompt', () => {
  it('names the normalized endpoint and OAuth without requesting a secret', () => {
    const prompt = buildConnectGenfeedChatPrompt('https://mcp.genfeed.ai/mcp/');

    expect(prompt).toContain('MCP server URL: https://mcp.genfeed.ai/mcp\n');
    expect(prompt).toContain('OAuth');
    expect(prompt).toContain('list my Genfeed brands');
    expect(prompt).not.toMatch(/GENFEED_API_KEY|Bearer/);
  });

  it('rejects non-HTTP endpoints', () => {
    expect(() => buildConnectGenfeedChatPrompt('file:///tmp/mcp')).toThrow(
      'The MCP endpoint must use HTTP or HTTPS.',
    );
  });
});

describe('buildConnectOnboardingPrompt', () => {
  it('carries the standard endpoint, OAuth only and the payment link ask', () => {
    const prompt = buildConnectOnboardingPrompt(
      'https://mcp.genfeed.ai/mcp/claude/',
    );

    expect(prompt).toContain(
      'Genfeed MCP server URL: https://mcp.genfeed.ai/mcp\n',
    );
    expect(prompt).toContain('add it yourself if you can');
    expect(prompt).toContain(
      'sign up or sign in and approve access in my browser',
    );
    expect(prompt).toContain(
      'If my account still needs its first payment, send me the payment link',
    );
    expect(prompt).toContain(
      'Show me every post and wait for my approval before you publish anything.',
    );
    expect(prompt).not.toMatch(/trial/i);
    expect(prompt).not.toMatch(/credits|weekly/i);
    expect(prompt).not.toMatch(/GENFEED_API_KEY|Bearer/);
  });

  it('lets an agent open the workspace first and keeps the MCP connection as the way back', () => {
    const prompt = buildConnectOnboardingPrompt('https://mcp.genfeed.ai/mcp');

    expect(prompt).toContain('ask me whether I have a Genfeed account');
    expect(prompt).toContain(
      'read https://genfeed.ai/auth.md and follow "Start before the user signs up"',
    );
    expect(prompt).toContain(
      "If that isn't available, connect the MCP server instead.",
    );
  });

  it('rejects non-HTTP endpoints', () => {
    expect(() => buildConnectOnboardingPrompt('file:///tmp/mcp')).toThrow(
      'The MCP endpoint must use HTTP or HTTPS.',
    );
  });
});

describe('buildConnectGenfeedInstructions', () => {
  it.each(['codex', 'claude-code', 'generic'] as const)(
    'defaults %s to browser authorization without secret requirements',
    (client) => {
      const instructions = buildConnectGenfeedInstructions(
        client,
        'https://custom.example/mcp/',
      );
      expect(instructions.authMethod).toBe('oauth');
      expect(instructions.environmentCommand).toBe('');
      expect(instructions.configuration).toContain(
        'https://custom.example/mcp',
      );
      expect(JSON.stringify(instructions)).not.toMatch(
        /GENFEED_API_KEY|Bearer|bearer_token_env_var/,
      );
      expect(instructions.authorizationInstruction).toContain('browser');
    },
  );

  it('provides the supported client authorization steps', () => {
    const codex = buildConnectGenfeedInstructions(
      'codex',
      'https://mcp.genfeed.ai/mcp',
    );
    const claude = buildConnectGenfeedInstructions(
      'claude-code',
      'https://mcp.genfeed.ai/mcp',
    );
    expect(codex.primaryCommand).toBe(
      'codex mcp add genfeed --url https://mcp.genfeed.ai/mcp',
    );
    expect(codex.authorizationInstruction).toContain('codex mcp login genfeed');
    expect(claude.primaryCommand).toBe(
      'claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp',
    );
    expect(claude.authorizationInstruction).toContain('/mcp');
  });

  it('quotes configured endpoints with shell metacharacters', () => {
    const instructions = buildConnectGenfeedInstructions(
      'codex',
      'https://custom.example/mcp?x=1&y=2',
    );
    expect(instructions.primaryCommand).toBe(
      "codex mcp add genfeed --url 'https://custom.example/mcp?x=1&y=2'",
    );
  });

  it('requires OAuth for Claude Code even when a manual key is asked for', () => {
    const instructions = buildConnectGenfeedInstructions(
      'claude-code',
      'https://mcp.genfeed.ai/mcp?profile=full',
      'manual-key',
    );
    expect(instructions.authMethod).toBe('oauth');
    expect(instructions.environmentCommand).toBe('');
    expect(JSON.parse(instructions.configuration).url).toBe(
      'https://mcp.genfeed.ai/mcp',
    );
    expect(JSON.stringify(instructions)).not.toMatch(
      /GENFEED_API_KEY|Bearer|manual-key|profile/,
    );
  });

  it('moves a pasted Claude endpoint to the standard endpoint for any client', () => {
    const instructions = buildConnectGenfeedInstructions(
      'generic',
      'https://custom.example/mcp/claude/',
      'manual-key',
    );
    expect(instructions.authMethod).toBe('manual-key');
    expect(JSON.parse(instructions.configuration).url).toBe(
      'https://custom.example/mcp',
    );
  });

  it('builds Codex CLI and TOML configuration from the same endpoint', () => {
    const instructions = buildConnectGenfeedInstructions(
      'codex',
      'http://localhost:3014/mcp/',
      'manual-key',
    );

    expect(instructions.primaryCommand).toBe(
      'codex mcp add genfeed --url http://localhost:3014/mcp --bearer-token-env-var GENFEED_API_KEY',
    );
    expect(instructions.configuration).toContain(
      'url = "http://localhost:3014/mcp"',
    );
    expect(instructions.configuration).toContain(
      'bearer_token_env_var = "GENFEED_API_KEY"',
    );
  });

  it('builds generic Streamable HTTP configuration without a real key', () => {
    const instructions = buildConnectGenfeedInstructions(
      'generic',
      'https://mcp.genfeed.ai/mcp',
      'manual-key',
    );

    expect(JSON.parse(instructions.configuration)).toEqual({
      headers: {
        Authorization: ['Bearer $', '{GENFEED_API_KEY}'].join(''),
      },
      transport: 'streamable-http',
      url: 'https://mcp.genfeed.ai/mcp',
    });
    expect(instructions.configuration).not.toContain('gf_');
  });

  it('rejects non-HTTP endpoints', () => {
    expect(() =>
      buildConnectGenfeedInstructions('codex', 'file:///tmp/mcp'),
    ).toThrow('The MCP endpoint must use HTTP or HTTPS.');
  });

  it('removes a long run of trailing slashes from a valid endpoint', () => {
    const instructions = buildConnectGenfeedInstructions(
      'codex',
      `https://mcp.genfeed.ai/mcp${'/'.repeat(50_000)}`,
      'manual-key',
    );

    expect(instructions.primaryCommand).toContain(
      'https://mcp.genfeed.ai/mcp --bearer-token-env-var',
    );
  });
});
