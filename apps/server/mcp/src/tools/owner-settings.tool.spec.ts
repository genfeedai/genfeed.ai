import { describe, expect, it, vi } from 'vitest';
import {
  handleBrandSettingsTool,
  handleChannelSettingsTool,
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

describe('handleChannelSettingsTool', () => {
  function channelClient(scheduledPostsTotal = 2) {
    return {
      disconnectChannel: vi.fn(async () => undefined),
      previewChannelDisconnect: vi.fn(async () => ({
        channel: { handle: 'acme', id: 'cred-1', platform: 'instagram' },
        scheduledPosts: [],
        scheduledPostsTotal,
      })),
      readPostingTimes: vi.fn(async () => [{ hour: 9, minute: 0 }]),
      replacePostingTimes: vi.fn(async () => [{ hour: 18, minute: 30 }]),
    };
  }

  it('disconnects nothing on the first call and says what is at stake', async () => {
    const client = channelClient();

    const result = await handleChannelSettingsTool(client, {
      action: 'disconnect',
      credentialId: 'cred-1',
    });

    expect(client.disconnectChannel).not.toHaveBeenCalled();
    expect(result.structuredContent.data).toMatchObject({
      changed: false,
      needsConfirmation: true,
    });
    expect(result.content[0].text).toContain('2 scheduled posts');
    expect(result.content[0].text).toContain('confirmed true');
  });

  it('disconnects once the person has confirmed', async () => {
    const client = channelClient();

    const result = await handleChannelSettingsTool(client, {
      action: 'disconnect',
      confirmed: true,
      credentialId: 'cred-1',
    });

    expect(client.disconnectChannel).toHaveBeenCalledWith('cred-1');
    expect(result.structuredContent.data).toMatchObject({
      changed: true,
      scheduledPostsAffected: 2,
    });
  });

  it('reads posting times when none are sent and replaces them when sent', async () => {
    const client = channelClient();

    const read = await handleChannelSettingsTool(client, {
      action: 'posting_times',
      credentialId: 'cred-1',
    });
    const write = await handleChannelSettingsTool(client, {
      action: 'posting_times',
      credentialId: 'cred-1',
      times: [{ hour: 18, minute: 30 }],
    });

    expect(read.structuredContent.data).toMatchObject({
      times: [{ hour: 9, minute: 0 }],
    });
    expect(client.replacePostingTimes).toHaveBeenCalledWith('cred-1', [
      { hour: 18, minute: 30 },
    ]);
    expect(write.structuredContent.data).toMatchObject({ changed: true });
  });

  it('refuses an invalid clock time before any call', async () => {
    const client = channelClient();

    await expect(
      handleChannelSettingsTool(client, {
        action: 'posting_times',
        credentialId: 'cred-1',
        times: [{ hour: 25, minute: 0 }],
      }),
    ).rejects.toThrow();
    expect(client.replacePostingTimes).not.toHaveBeenCalled();
  });

  it('needs a channel: it never falls back to a default one', async () => {
    await expect(
      handleChannelSettingsTool(channelClient(), { action: 'disconnect' }),
    ).rejects.toThrow();
  });
});
