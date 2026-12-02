import { describe, expect, it, vi } from 'vitest';
import { handleOrganizationSettingsTool } from './owner-settings.tool';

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
