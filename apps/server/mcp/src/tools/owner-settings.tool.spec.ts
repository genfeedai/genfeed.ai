import { describe, expect, it, vi } from 'vitest';
import {
  handleBrandSettingsTool,
  handleOrganizationSettingsTool,
} from './owner-settings.tool';

function build() {
  const client = {
    readOrganizationSettings: vi.fn(async () => ({
      organizationId: 'org-1',
      settings: { isWatermarkEnabled: true },
    })),
    updateOrganizationSettings: vi.fn(async () => ({
      organizationId: 'org-1',
      settings: { isWatermarkEnabled: false },
    })),
  };
  return client;
}

describe('handleOrganizationSettingsTool', () => {
  it('reads the stored settings', async () => {
    const client = build();

    const result = await handleOrganizationSettingsTool(client, {
      action: 'read',
    });

    expect(result.structuredContent.data).toMatchObject({
      organizationId: 'org-1',
      settings: { isWatermarkEnabled: true },
    });
  });

  it('changes only the fields sent and reads the stored value back', async () => {
    const client = build();

    const result = await handleOrganizationSettingsTool(client, {
      action: 'update',
      settings: { isWatermarkEnabled: false },
    });

    expect(client.updateOrganizationSettings).toHaveBeenCalledWith({
      isWatermarkEnabled: false,
    });
    expect(result.structuredContent.data).toMatchObject({
      changed: true,
      settings: { isWatermarkEnabled: false },
      updatedFields: ['isWatermarkEnabled'],
    });
  });

  it('changes nothing on the first call that turns MCP approvals off', async () => {
    const client = build();

    const result = await handleOrganizationSettingsTool(client, {
      action: 'update',
      settings: { isMcpApprovalRequired: false },
    });

    expect(client.updateOrganizationSettings).not.toHaveBeenCalled();
    expect(result.structuredContent.data).toMatchObject({
      changed: false,
      needsConfirmation: true,
    });
  });

  it('turns MCP approvals off once the person has confirmed', async () => {
    const client = build();

    await handleOrganizationSettingsTool(client, {
      action: 'update',
      confirmed: true,
      settings: { isMcpApprovalRequired: false },
    });

    expect(client.updateOrganizationSettings).toHaveBeenCalledWith({
      isMcpApprovalRequired: false,
    });
  });

  it('turning approvals on needs no confirmation', async () => {
    const client = build();

    await handleOrganizationSettingsTool(client, {
      action: 'update',
      settings: { isMcpApprovalRequired: true },
    });

    expect(client.updateOrganizationSettings).toHaveBeenCalledOnce();
  });

  it.each([
    'webhookSecret',
    'webhookEndpoint',
    'byokOpenrouterApiKey',
    'isByokEnabled',
  ])('never sends %s: secrets are changed in the app', async (field) => {
    const client = build();

    const result = await handleOrganizationSettingsTool(client, {
      action: 'update',
      confirmed: true,
      settings: { isWatermarkEnabled: false, [field]: 'value' },
    });

    expect(client.updateOrganizationSettings).not.toHaveBeenCalled();
    expect(result.structuredContent.data).toMatchObject({
      changed: false,
      refusedFields: [field],
    });
  });

  it('passes a billing-controlled field on, so the API answers with its own message', async () => {
    const client = build();

    await handleOrganizationSettingsTool(client, {
      action: 'update',
      settings: { subscriptionTier: 'pro' },
    });

    expect(client.updateOrganizationSettings).toHaveBeenCalledWith({
      subscriptionTier: 'pro',
    });
  });

  it('refuses an update that names no setting', async () => {
    await expect(
      handleOrganizationSettingsTool(build(), {
        action: 'update',
        settings: {},
      }),
    ).rejects.toThrow('At least one setting is required');
  });
});

describe('handleBrandSettingsTool', () => {
  function buildBrand() {
    return {
      deleteBrand: vi.fn(async () => undefined),
      readBrand: vi.fn(async () => ({
        id: 'brand-1',
        label: 'Acme',
        slug: 'acme',
      })),
      updateBrandSettings: vi.fn(async () => ({
        id: 'brand-1',
        label: 'Acme',
        slug: 'acme-co',
      })),
    };
  }

  it('changes the named brand and returns it', async () => {
    const client = buildBrand();

    const result = await handleBrandSettingsTool(client, {
      action: 'update',
      brandId: 'brand-1',
      settings: { slug: 'acme-co' },
    });

    expect(client.updateBrandSettings).toHaveBeenCalledWith('brand-1', {
      slug: 'acme-co',
    });
    expect(result.structuredContent.data).toMatchObject({
      brand: { slug: 'acme-co' },
      changed: true,
    });
  });

  it('needs a brand: it never falls back to a default one', async () => {
    await expect(
      handleBrandSettingsTool(buildBrand(), {
        action: 'update',
        settings: { slug: 'x' },
      }),
    ).rejects.toThrow();
  });

  it('deletes nothing on the first call and returns what to confirm', async () => {
    const client = buildBrand();

    const result = await handleBrandSettingsTool(client, {
      action: 'delete',
      brandId: 'brand-1',
    });

    expect(client.deleteBrand).not.toHaveBeenCalled();
    expect(result.structuredContent.data).toMatchObject({
      brand: { label: 'Acme' },
      changed: false,
      needsConfirmation: true,
    });
  });

  it('deletes once the person has confirmed', async () => {
    const client = buildBrand();

    const result = await handleBrandSettingsTool(client, {
      action: 'delete',
      brandId: 'brand-1',
      confirmed: true,
    });

    expect(client.deleteBrand).toHaveBeenCalledWith('brand-1');
    expect(result.structuredContent.data).toMatchObject({ changed: true });
  });
});
