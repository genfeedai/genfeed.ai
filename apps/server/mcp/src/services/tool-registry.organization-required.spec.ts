import { AsyncLocalStorage } from 'node:async_hooks';
import { getToolsForSurface, toMcpTools } from '@genfeedai/actions';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

const ORGANIZATIONS = [
  { id: 'org-a', isActive: true, label: 'Acme', slug: 'acme' },
  { id: 'org-b', isActive: false, label: 'Beta', slug: 'beta' },
];

function build(canSwitchOrganizations: boolean) {
  // Nested and parallel scopes, like the real client.
  const activeOrganization = new AsyncLocalStorage<string>();
  const client = {
    canSwitchOrganizations: vi.fn().mockResolvedValue(canSwitchOrganizations),
    executeAgentTool: vi.fn(async () => ({
      creditsUsed: 0,
      data: { ok: true } as Record<string, unknown>,
      success: true,
    })),
    isApprovalRequired: vi.fn().mockResolvedValue(false),
    listBrands: vi.fn(async () =>
      activeOrganization.getStore() === 'org-b'
        ? [{ id: 'brand-b', label: 'Beta Studio' }]
        : [{ id: 'brand-a', label: 'Acme Main' }],
    ),
    listOrganizations: vi.fn().mockResolvedValue(ORGANIZATIONS),
    runInOrganization: vi.fn(
      (organizationId: string, work: () => Promise<unknown>) =>
        activeOrganization.run(organizationId, work),
    ),
  };
  const logger = createMockLogger();
  const registry = new ToolRegistryService(
    client as unknown as ClientService,
    logger,
    'user',
    undefined,
    'standard',
    canSwitchOrganizations,
  );
  return { client, registry };
}

const GENERATE_TEXT = {
  arguments: {
    action: 'content',
    input: { brandId: 'brand-a', prompt: 'a launch post' },
  },
  name: 'generate_text',
};

describe('connection covering several organizations', () => {
  it('refuses a call that names no organization and lists every organization with its brands', async () => {
    const { client, registry } = build(true);

    const result = (await registry.handleToolCall(GENERATE_TEXT)) as {
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
    };

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: 'organization_required',
      organizations: [
        {
          brands: [{ id: 'brand-a', label: 'Acme Main' }],
          id: 'org-a',
          slug: 'acme',
        },
        {
          brands: [{ id: 'brand-b', label: 'Beta Studio' }],
          id: 'org-b',
          slug: 'beta',
        },
      ],
    });
    const text = (result as { content: { text: string }[] }).content
      .map((part) => part.text)
      .join('\n');
    // People read the choices; the routing ids stay in structuredContent.
    expect(text).toContain('Acme: Acme Main');
    expect(text).toContain('Beta: Beta Studio');
    for (const routing of ['org-a', 'org-b', 'brand-a', 'brand-b', '[acme]']) {
      expect(text).not.toContain(routing);
    }
    expect(text).not.toMatch(/brandId|slug|Retry with/);
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it('runs a call that names its organization inside that organization', async () => {
    const { client, registry } = build(true);

    const result = (await registry.handleToolCall({
      ...GENERATE_TEXT,
      arguments: { ...GENERATE_TEXT.arguments, organization: 'beta' },
    })) as { isError?: boolean };

    expect(result.isError).toBeFalsy();
    expect(client.runInOrganization).toHaveBeenCalledWith(
      'org-b',
      expect.any(Function),
    );
    expect(client.executeAgentTool).toHaveBeenCalledOnce();
  });

  it('names the organization and brand a call acted in, in the text and the structured result', async () => {
    const { registry } = build(true);

    const result = (await registry.handleToolCall({
      ...GENERATE_TEXT,
      arguments: {
        action: 'content',
        input: { brandId: 'brand-b', prompt: 'a launch post' },
        organization: 'beta',
      },
    })) as {
      content: { text: string }[];
      structuredContent?: Record<string, unknown>;
    };

    expect(result.structuredContent).toMatchObject({
      brand: { id: 'brand-b', label: 'Beta Studio' },
      organization: { id: 'org-b', label: 'Beta', slug: 'beta' },
    });
    expect(result.content.map((part) => part.text)).toContain(
      'Organization: Beta. Brand: Beta Studio.',
    );
  });

  it('marks each card with the organization it was created in', async () => {
    const { client, registry } = build(true);
    client.executeAgentTool.mockResolvedValue({
      creditsUsed: 0,
      data: { items: [{ id: 'post-1', kind: 'post', title: 'Hello' }] },
      success: true,
    });

    const result = (await registry.handleToolCall({
      arguments: {
        action: 'posts',
        input: { brandId: 'brand-b' },
        organization: 'beta',
      },
      name: 'get_content',
    })) as {
      structuredContent?: {
        genfeedCards?: { cards?: { organization?: string }[] };
      };
    };

    expect(
      result.structuredContent?.genfeedCards?.cards?.[0]?.organization,
    ).toBe('org-b');
  });

  it('marks the named organization active in an organizations listing', async () => {
    const { registry } = build(true);

    const result = (await registry.handleToolCall({
      arguments: { action: 'organizations', organization: 'beta' },
      name: 'get_context',
    })) as { structuredContent?: { data?: Record<string, unknown> } };

    expect(result.structuredContent?.data).toMatchObject({
      activeOrganizationId: 'org-b',
      organizations: [
        { id: 'org-a', isActive: false },
        { id: 'org-b', isActive: true },
      ],
    });
  });

  it('refuses an unnamed account read, which would answer from a default organization', async () => {
    const { client, registry } = build(true);

    const result = (await registry.handleToolCall({
      arguments: { action: 'account' },
      name: 'get_context',
    })) as { isError?: boolean; structuredContent?: { code?: string } };

    expect(result.structuredContent?.code).toBe('organization_required');
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it.each([
    { arguments: { action: 'organizations' }, name: 'get_context' },
    { arguments: {}, name: 'find_tools' },
  ])('lets $name $arguments through without an organization', async (call) => {
    const { registry } = build(true);

    const result = (await registry.handleToolCall(call)) as {
      isError?: boolean;
      structuredContent?: { code?: string };
    };

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent?.code).not.toBe('organization_required');
  });

  it('reports the failure instead of guessing when the organizations cannot be listed', async () => {
    const { client, registry } = build(true);
    client.listOrganizations.mockRejectedValue(new Error('upstream down'));

    const result = (await registry.handleToolCall(GENERATE_TEXT)) as {
      isError?: boolean;
    };

    expect(result.isError).toBe(true);
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });
});

describe('connection limited to one organization', () => {
  it('runs a call that names no organization, without listing organizations', async () => {
    const { client, registry } = build(false);

    const result = (await registry.handleToolCall(GENERATE_TEXT)) as {
      isError?: boolean;
    };

    expect(result.isError).toBeFalsy();
    expect(client.executeAgentTool).toHaveBeenCalledOnce();
    expect(client.listOrganizations).not.toHaveBeenCalled();
  });
});

describe('organization argument in the tool list', () => {
  it('is declared by every listed tool', () => {
    const tools = toMcpTools(getToolsForSurface('mcp'));

    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(Object.keys(tool.inputSchema.properties), tool.name).toContain(
        'organization',
      );
    }
  });
});

describe('logos on the Workspace card', () => {
  const logoOf = (name: string) =>
    `https://cdn.genfeed.ai/logos/${name}?Expires=1&Signature=s`;
  const WITH_LOGOS = [
    {
      ...ORGANIZATIONS[0],
      brands: [
        {
          id: 'brand-a',
          label: 'Acme Main',
          logoUrl: logoOf('acme-main'),
          slug: 'acme-main',
        },
      ],
      logoUrl: logoOf('acme'),
    },
    {
      ...ORGANIZATIONS[1],
      brands: [
        {
          id: 'brand-b',
          label: 'Beta Studio',
          logoUrl: logoOf('beta-studio'),
          slug: 'beta-studio',
        },
        // A brand the connection cannot list never reaches the card.
        {
          id: 'brand-hidden',
          label: 'Hidden',
          logoUrl: logoOf('hidden'),
          slug: 'hidden',
        },
      ],
      logoUrl: null,
    },
  ];

  async function open(canSwitch: boolean, organization?: string) {
    const { client, registry } = build(canSwitch);
    client.listOrganizations.mockResolvedValue(WITH_LOGOS);
    const result = (await registry.handleToolCall({
      arguments: {
        action: 'organizations',
        ...(organization ? { organization } : {}),
      },
      name: 'get_context',
    })) as {
      content: unknown;
      structuredContent: {
        data: { organizations: Record<string, unknown>[] };
        genfeedCards: { cards: { avatarUrl?: string; title: string }[] };
      };
    };
    const { genfeedCards, ...modelData } = result.structuredContent;
    return {
      cards: genfeedCards.cards.map(({ avatarUrl, title }) => ({
        avatarUrl,
        title,
      })),
      organizations: modelData.data.organizations,
      read: JSON.stringify([result.content, modelData]),
    };
  }

  it.each([
    ['on first open', true, undefined, 'Acme Main', 'acme-main'],
    ['after switching', true, 'org-b', 'Beta Studio', 'beta-studio'],
    [
      'on a one-organization connection',
      false,
      undefined,
      'Acme Main',
      'acme-main',
    ],
  ])(
    'shows them %s and keeps every signed link from the model',
    async (_when, canSwitch, organization, title, logo) => {
      const { cards, organizations, read } = await open(
        canSwitch,
        organization,
      );

      expect(cards).toEqual([{ avatarUrl: logoOf(logo), title }]);
      expect(read).not.toContain('Signature');
      expect(read).not.toContain('logoUrl');
      expect(organizations.map(({ id }) => id)).toEqual(['org-a', 'org-b']);
    },
  );

  it('keeps the letter tile of a brand without a logo', async () => {
    const { client, registry } = build(true);
    client.listOrganizations.mockResolvedValue([
      {
        ...WITH_LOGOS[0],
        brands: [{ ...WITH_LOGOS[0].brands[0], logoUrl: null }],
      },
      WITH_LOGOS[1],
    ]);

    const result = await registry.handleToolCall({
      arguments: { action: 'organizations' },
      name: 'get_context',
    });

    expect(result).toMatchObject({
      structuredContent: {
        genfeedCards: { cards: [{ hasAvatar: true, title: 'Acme Main' }] },
      },
    });
    expect(JSON.stringify(result)).not.toContain('Signature');
  });
});
