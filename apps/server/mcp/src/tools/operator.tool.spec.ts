import type { OperatorClient } from '@mcp/services/client/operator.client';
import {
  creditGrantIdempotencyKey,
  handleOperatorTool,
} from '@mcp/tools/operator.tool';

function build() {
  const client = {
    addMember: vi.fn().mockResolvedValue({ memberId: 'm-1' }),
    approveBrandOs: vi.fn().mockResolvedValue({ status: 'APPROVED' }),
    createBrand: vi.fn().mockResolvedValue({ label: 'Gobl' }),
    creditLedger: vi.fn().mockResolvedValue([{ amount: 5 }]),
    creditUsage: vi.fn().mockResolvedValue({ balance: 40 }),
    getBrand: vi
      .fn()
      .mockResolvedValue({ label: 'Gobl', primaryColor: '#000000' }),
    grantCredits: vi.fn().mockResolvedValue({ balance: 140 }),
    listApps: vi.fn().mockResolvedValue([]),
    listBrands: vi.fn().mockResolvedValue([{ id: 'b-1', label: 'Gobl' }]),
    listMembers: vi
      .fn()
      .mockResolvedValue([{ email: 'a@example.com', roleKey: 'admin' }]),
    listOrganizations: vi.fn().mockResolvedValue([{ slug: 'acme' }]),
    updateBrand: vi.fn().mockResolvedValue({ primaryColor: '#111111' }),
  };
  return client;
}

const previewOf = (result: {
  structuredContent: { data: unknown };
}): { brandIds?: string[]; changes: unknown; effect: string } =>
  (
    result.structuredContent.data as {
      preview: { brandIds?: string[]; changes: unknown; effect: string };
    }
  ).preview;

const run = (
  client: ReturnType<typeof build>,
  name: string,
  args: Record<string, unknown>,
) => handleOperatorTool(client as unknown as OperatorClient, name, args);

describe('get_operator', () => {
  it('lists organizations with paging', async () => {
    const client = build();

    const result = await run(client, 'get_operator', {
      action: 'organizations',
      limit: 10,
      page: 2,
    });

    expect(client.listOrganizations).toHaveBeenCalledWith({
      limit: 10,
      page: 2,
    });
    expect(result.structuredContent.data).toEqual([{ slug: 'acme' }]);
  });

  it('reads one organization with its brands, members and credit usage', async () => {
    const client = build();

    const result = await run(client, 'get_operator', {
      action: 'organization',
      organizationId: 'org-1',
    });

    expect(result.structuredContent.data).toEqual({
      brands: [{ id: 'b-1', label: 'Gobl' }],
      creditUsage: { balance: 40 },
      members: [{ email: 'a@example.com', roleKey: 'admin' }],
      organizationId: 'org-1',
    });
  });

  it('reads one brand when brandId is given', async () => {
    const client = build();

    await run(client, 'get_operator', {
      action: 'brands',
      brandId: 'b-1',
      organizationId: 'org-1',
    });

    expect(client.getBrand).toHaveBeenCalledWith('org-1', 'b-1');
    expect(client.listBrands).not.toHaveBeenCalled();
  });

  it('reads the ledger for a window', async () => {
    const client = build();

    await run(client, 'get_operator', {
      action: 'credit_ledger',
      from: '2026-11-01T00:00:00Z',
      organizationId: 'org-1',
      to: '2026-11-20T00:00:00Z',
    });

    expect(client.creditLedger).toHaveBeenCalledWith('org-1', {
      from: '2026-11-01T00:00:00Z',
      to: '2026-11-20T00:00:00Z',
    });
  });

  it('asks for the organization on an organization read', async () => {
    await expect(
      run(build(), 'get_operator', { action: 'members' }),
    ).rejects.toThrow('organizationId required');
  });
});

describe('manage_operator', () => {
  const grant = {
    action: 'credit_grant',
    amount: 100,
    organizationId: 'org-1',
    reason: 'Launch goodwill credit',
  };

  it('previews a credit grant and changes nothing', async () => {
    const client = build();

    const result = await run(client, 'manage_operator', grant);

    expect(client.grantCredits).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('Nothing was changed');
    expect(result.structuredContent.data).toMatchObject({
      action: 'credit_grant',
      preview: { amount: 100, currentUsage: { balance: 40 } },
    });
  });

  it('applies a confirmed grant with a retry key derived from what it is', async () => {
    const client = build();

    await run(client, 'manage_operator', { ...grant, confirmed: true });
    await run(client, 'manage_operator', { ...grant, confirmed: true });

    const [first, second] = client.grantCredits.mock.calls;
    expect(first[0]).toBe('org-1');
    expect(first[1].idempotencyKey).toBe(second[1].idempotencyKey);
    expect(first[1]).toMatchObject({ amount: 100, expiresInDays: 365 });
  });

  it('gives a different retry key to a grant with another reason, size or organization', () => {
    const base = {
      amount: 100,
      expiresInDays: 365,
      organizationId: 'org-1',
      reason: 'Launch goodwill credit',
    };
    const keys = new Set([
      creditGrantIdempotencyKey(base),
      creditGrantIdempotencyKey({ ...base, reason: 'Second goodwill credit' }),
      creditGrantIdempotencyKey({ ...base, amount: 101 }),
      creditGrantIdempotencyKey({ ...base, organizationId: 'org-2' }),
    ]);
    expect(keys.size).toBe(4);
  });

  it.each([
    [{ amount: 0 }, 'amount must be a whole number'],
    [{ amount: 1.5 }, 'amount must be a whole number'],
    [{ amount: 100_001 }, 'amount must be a whole number'],
    [{ reason: 'short' }, 'reason must be at least 8 characters'],
    [{ expiresInDays: 0 }, 'expiresInDays must be a whole number'],
  ])(
    'refuses a grant with %j before touching the API',
    async (patch, message) => {
      const client = build();

      await expect(
        run(client, 'manage_operator', { ...grant, ...patch, confirmed: true }),
      ).rejects.toThrow(message);
      expect(client.grantCredits).not.toHaveBeenCalled();
    },
  );

  it('previews that an existing member keeps one membership', async () => {
    const client = build();

    const result = await run(client, 'manage_operator', {
      action: 'member_add',
      email: 'A@Example.com',
      organizationId: 'org-1',
    });

    expect(client.addMember).not.toHaveBeenCalled();
    expect(previewOf(result).effect).toContain('Already a member');
  });

  it('adds a member only when confirmed, lower-casing the email', async () => {
    const client = build();

    await run(client, 'manage_operator', {
      action: 'member_add',
      confirmed: true,
      email: 'New@Example.com',
      organizationId: 'org-1',
      roleKey: 'member',
    });

    expect(client.addMember).toHaveBeenCalledWith('org-1', {
      email: 'new@example.com',
      roleKey: 'member',
    });
  });

  it('assigns the chosen brands to the member it adds', async () => {
    const client = build();
    const args = {
      action: 'member_add',
      brandIds: ['brand-1'],
      email: 'new@example.com',
      organizationId: 'org-1',
      roleKey: 'member',
    };

    const preview = await run(client, 'manage_operator', args);
    await run(client, 'manage_operator', { ...args, confirmed: true });

    expect(previewOf(preview).brandIds).toEqual(['brand-1']);
    expect(client.addMember).toHaveBeenCalledWith('org-1', {
      brandIds: ['brand-1'],
      email: 'new@example.com',
      roleKey: 'member',
    });
  });

  it('refuses to create a brand whose name already exists, even when confirmed', async () => {
    const client = build();

    await expect(
      run(client, 'manage_operator', {
        action: 'brand_create',
        confirmed: true,
        fields: { label: 'gobl' },
        organizationId: 'org-1',
      }),
    ).rejects.toThrow('already exists');
    expect(client.createBrand).not.toHaveBeenCalled();
  });

  it('creates a new brand after confirmation', async () => {
    const client = build();

    await run(client, 'manage_operator', {
      action: 'brand_create',
      confirmed: true,
      fields: { label: 'Second' },
      organizationId: 'org-1',
    });

    expect(client.createBrand).toHaveBeenCalledWith('org-1', {
      label: 'Second',
    });
  });

  it('previews only what changes on a brand update', async () => {
    const client = build();

    const result = await run(client, 'manage_operator', {
      action: 'brand_update',
      brandId: 'b-1',
      fields: { label: 'Gobl', primaryColor: '#111111' },
      organizationId: 'org-1',
    });

    expect(client.updateBrand).not.toHaveBeenCalled();
    expect(previewOf(result).changes).toEqual({
      primaryColor: { from: '#000000', to: '#111111' },
    });
  });

  it('refuses a brand field it does not know', async () => {
    await expect(
      run(build(), 'manage_operator', {
        action: 'brand_update',
        brandId: 'b-1',
        fields: { organizationId: 'org-2' },
        organizationId: 'org-1',
      }),
    ).rejects.toThrow('Unknown fields: organizationId');
  });

  it('approves the Brand OS draft only when confirmed', async () => {
    const client = build();
    const args = {
      action: 'brand_os_approve',
      brandId: 'b-1',
      fields: { voiceTone: 'Dry and direct' },
      organizationId: 'org-1',
    };

    await run(client, 'manage_operator', args);
    expect(client.approveBrandOs).not.toHaveBeenCalled();

    await run(client, 'manage_operator', { ...args, confirmed: true });
    expect(client.approveBrandOs).toHaveBeenCalledWith('org-1', 'b-1', {
      voiceTone: 'Dry and direct',
    });
  });

  it('does not treat a truthy non-boolean as confirmation', async () => {
    const client = build();

    await run(client, 'manage_operator', { ...grant, confirmed: 'true' });

    expect(client.grantCredits).not.toHaveBeenCalled();
  });

  it('names the allowed actions for an unknown one', async () => {
    await expect(
      run(build(), 'manage_operator', {
        action: 'delete_everything',
        organizationId: 'org-1',
      }),
    ).rejects.toThrow('credit_grant, member_add');
  });
});
