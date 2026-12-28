import { describe, expect, it, vi } from 'vitest';
import type {
  ContentAgentSummary,
  DailyVideoPlan,
} from '../services/client/owner-settings.client';
import {
  handleBrandSettingsTool,
  handleChannelSettingsTool,
  handleContentAgentTool,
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
      postSpacing: vi.fn(async (_id: string, minutes?: number | null) => ({
        minimumGapMinutes: minutes ?? 60,
        usesDefault: minutes == null,
      })),
      readPostingTimes: vi.fn(async () => [{ hour: 9, minute: 0 }]),
      replacePostingTimes: vi.fn(async () => [{ hour: 18, minute: 30 }]),
    };
  }

  it('sets, disables and restores the account spacing recommendation', async () => {
    const client = channelClient();
    const settings = { action: 'post_spacing', credentialId: 'cred-1' };
    for (const minutes of [90, 0]) {
      const result = await handleChannelSettingsTool(client, {
        ...settings,
        minimumGapMinutes: minutes,
      });
      expect(result.structuredContent.data).toMatchObject({
        changed: true,
        minimumGapMinutes: minutes,
        usesDefault: false,
      });
    }
    const reset = await handleChannelSettingsTool(client, {
      ...settings,
      reset: true,
    });
    expect(reset.structuredContent.data).toMatchObject({
      changed: true,
      minimumGapMinutes: 60,
      usesDefault: true,
    });
    await expect(
      handleChannelSettingsTool(client, { ...settings, minimumGapMinutes: -1 }),
    ).rejects.toThrow();
  });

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

describe('handleContentAgentTool', () => {
  const plan = { action: 'daily_videos', agentId: 'a1', brandId: 'b1' };

  /** An API holding one agent, so a test can read what was really saved. */
  function agentApi(extra: Partial<ContentAgentSummary> = {}) {
    const agent: ContentAgentSummary = {
      autoPublishEnabled: false,
      dailyCreditBudget: 100,
      id: 'a1',
      isActive: true,
      label: 'Daily agent',
      platforms: ['twitter'],
      postsPerDay: 1,
      postsPerWeek: 7,
      publishingCeilingPerWeek: null,
      readyDraftReserve: null,
      runFrequency: 'daily',
      weeklyCreditBudget: 700,
      videoPreset: null,
      videosPerDay: 0,
      ...extra,
    };
    return {
      agent,
      client: {
        listContentAgents: async () => [{ ...agent }],
        pauseContentAgent: async () => ({
          ...Object.assign(agent, { isActive: false }),
        }),
        updateDailyVideoPlan: async (
          _brandId: string,
          _agentId: string,
          change: DailyVideoPlan,
        ) => ({ ...Object.assign(agent, change) }),
      },
    };
  }

  it('lists every limit of an agent', async () => {
    const { client } = agentApi({ isActive: false });

    const result = await handleContentAgentTool(client, {
      action: 'list',
      brandId: 'b1',
    });

    expect(result.content[0]?.text).toContain(
      '"Daily agent" (off): at most 7 posts a week and 1 a day, runs daily, up to 100 credits a day and 700 a week, channels: twitter, every post waits for review',
    );
  });

  it.each([
    ['starting daily videos', { videosPerDay: 5 }],
    ['raising the budget', { dailyCreditBudget: 500 }],
    [
      'more videos on a smaller budget',
      { dailyCreditBudget: 50, videosPerDay: 1 },
    ],
  ])('saves nothing before the person agrees to %s', async (_name, change) => {
    const { agent, client } = agentApi();
    const before = { ...agent };

    const asked = await handleContentAgentTool(client, { ...plan, ...change });

    expect(asked.structuredContent.data).toMatchObject({
      changed: false,
      needsConfirmation: true,
      proposed: change,
    });
    expect(agent).toEqual(before);

    const saved = await handleContentAgentTool(client, {
      ...plan,
      ...change,
      confirmed: true,
    });

    expect(saved.structuredContent.data).toMatchObject({ changed: true });
    expect(agent).toMatchObject(change);
  });

  it('says what the daily spend comes to', async () => {
    const asked = await handleContentAgentTool(agentApi().client, {
      ...plan,
      dailyCreditBudget: 500,
      videoPreset: 'ugc',
      videosPerDay: 5,
    });

    expect(asked.content[0]?.text).toContain(
      'up to 5 videos a day for review in the ugc style, with up to 500 credits a day ($5.00, about $150.00 a month)',
    );
  });

  it.each([
    ['a smaller budget', { dailyCreditBudget: 50 }],
    ['fewer videos', { videosPerDay: 0 }],
    ['another style', { videoPreset: 'cinematic' }],
  ])('saves %s at once', async (_name, change) => {
    const { agent, client } = agentApi({ videosPerDay: 3 });

    await handleContentAgentTool(client, { ...plan, ...change });

    expect(agent).toMatchObject(change);
  });

  it('pauses at once, and says a paused agent is resumed in the app', async () => {
    const { agent, client } = agentApi();

    await handleContentAgentTool(client, {
      action: 'pause',
      agentId: 'a1',
      brandId: 'b1',
    });
    expect(agent.isActive).toBe(false);

    const saved = await handleContentAgentTool(client, {
      ...plan,
      dailyCreditBudget: 50,
    });
    expect(saved.content[0]?.text).toContain('resumed in the Genfeed app');
  });

  it('changes nothing for an agent the brand does not have', async () => {
    const { agent, client } = agentApi();
    const before = { ...agent };

    const result = await handleContentAgentTool(client, {
      ...plan,
      agentId: 'other',
      confirmed: true,
      videosPerDay: 5,
    });

    expect(result.structuredContent.data).toMatchObject({ changed: false });
    expect(agent).toEqual(before);
  });

  it.each([
    ['no change', {}],
    ['too many videos', { videosPerDay: 50 }],
    ['an unknown style', { videoPreset: 'anime' }],
    ['resuming', { isActive: true, videosPerDay: 1 }],
  ])('refuses %s', async (_name, change) => {
    await expect(
      handleContentAgentTool(agentApi().client, { ...plan, ...change }),
    ).rejects.toThrow();
  });
});
