import {
  AGENT_VIDEO_PRESETS,
  MAX_AGENT_VIDEOS_PER_DAY,
} from '@genfeedai/contracts/constants';
import {
  type ContentAgentSummary,
  type DailyVideoPlan,
  ORGANIZATION_SECRET_SETTINGS,
  type OrganizationSettingsValues,
  type OwnerSettingsClient,
} from '@mcp/services/client/owner-settings.client';
import { z } from 'zod';

const organizationSettingsInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({
    action: z.literal('update'),
    confirmed: z.boolean().optional(),
    settings: z
      .record(z.string(), z.unknown())
      .refine(
        (settings) => Object.keys(settings).length > 0,
        'At least one setting is required',
      ),
  }),
]);

type OwnerSettingsToolClient = Pick<
  OwnerSettingsClient,
  'readOrganizationSettings' | 'updateOrganizationSettings'
>;

function toolResult(data: Record<string, unknown>, text: string) {
  return {
    structuredContent: { data },
    content: [{ type: 'text' as const, text }],
  };
}

function secretFields(settings: OrganizationSettingsValues): string[] {
  return Object.keys(settings).filter((key) =>
    ORGANIZATION_SECRET_SETTINGS.has(key),
  );
}

export async function handleOrganizationSettingsTool(
  client: OwnerSettingsToolClient,
  args: Record<string, unknown>,
) {
  const input = organizationSettingsInput.parse(args);
  if (input.action === 'read') {
    const { organizationId, settings } =
      await client.readOrganizationSettings();
    return toolResult(
      { action: 'read', organizationId, settings },
      'Read the organization settings. Provider keys and webhook secrets are never shown here.',
    );
  }

  const refused = secretFields(input.settings);
  if (refused.length > 0) {
    return toolResult(
      { action: 'update', changed: false, refusedFields: refused },
      `Nothing was changed. ${refused.join(', ')} hold${refused.length === 1 ? 's' : ''} a key, secret or webhook endpoint, and those are only changed in the Genfeed app (Settings), never through a tool.`,
    );
  }
  if (
    input.settings.isMcpApprovalRequired === false &&
    input.confirmed !== true
  ) {
    return toolResult(
      {
        action: 'update',
        changed: false,
        needsConfirmation: true,
        pending: input.settings,
      },
      'Nothing was changed yet. Turning MCP approvals off lets requests that spend credits run without waiting in the approvals queue. Ask the person to confirm, in this conversation, that they want this. Only after they agree, repeat this call with confirmed true. Never set confirmed on your own.',
    );
  }

  const { organizationId, settings } = await client.updateOrganizationSettings(
    input.settings,
  );
  return toolResult(
    {
      action: 'update',
      changed: true,
      organizationId,
      settings,
      updatedFields: Object.keys(input.settings),
    },
    `Saved ${Object.keys(input.settings).join(', ')}.`,
  );
}

const brandSettingsInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('update'),
    brandId: z.string().trim().min(1),
    settings: z
      .record(z.string(), z.unknown())
      .refine(
        (settings) => Object.keys(settings).length > 0,
        'At least one setting is required',
      ),
  }),
  z.strictObject({
    action: z.literal('delete'),
    brandId: z.string().trim().min(1),
    confirmed: z.boolean().optional(),
  }),
]);

type BrandSettingsToolClient = Pick<
  OwnerSettingsClient,
  'deleteBrand' | 'readBrand' | 'updateBrandSettings'
>;

export async function handleBrandSettingsTool(
  client: BrandSettingsToolClient,
  args: Record<string, unknown>,
) {
  const input = brandSettingsInput.parse(args);
  if (input.action === 'update') {
    const brand = await client.updateBrandSettings(
      input.brandId,
      input.settings,
    );
    return toolResult(
      {
        action: 'update',
        brand,
        brandId: input.brandId,
        changed: true,
        updatedFields: Object.keys(input.settings),
      },
      `Saved ${Object.keys(input.settings).join(', ')} for the brand.`,
    );
  }

  const brand = await client.readBrand(input.brandId);
  if (input.confirmed !== true) {
    const name = brand.label ? `"${brand.label}"` : 'this brand';
    return toolResult(
      {
        action: 'delete',
        brand,
        brandId: input.brandId,
        changed: false,
        needsConfirmation: true,
      },
      `Nothing was deleted yet. Deleting ${name} removes it from the organization; members on it move to another brand, and an organization's last brand cannot be deleted. Ask the person to confirm, in this conversation, that this brand is deleted. Only after they agree, repeat this call with confirmed true. Never set confirmed on your own.`,
    );
  }
  await client.deleteBrand(input.brandId);
  return toolResult(
    { action: 'delete', brand, brandId: input.brandId, changed: true },
    `Deleted ${brand.label ? `"${brand.label}"` : 'the brand'}.`,
  );
}

const clockTime = z.strictObject({
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
});

const channelSettingsInput = z.discriminatedUnion('action', [
  z
    .strictObject({
      action: z.literal('post_spacing'),
      credentialId: z.string().trim().min(1),
      minimumGapMinutes: z.number().int().min(0).max(1440).optional(),
      reset: z.boolean().optional(),
    })
    .refine(
      (input) => !input.reset || input.minimumGapMinutes === undefined,
      'Choose reset or minimumGapMinutes',
    ),
  z.strictObject({
    action: z.literal('disconnect'),
    confirmed: z.boolean().optional(),
    credentialId: z.string().trim().min(1),
  }),
  z.strictObject({
    action: z.literal('posting_times'),
    credentialId: z.string().trim().min(1),
    times: z.array(clockTime).max(48).optional(),
  }),
]);

type ChannelSettingsToolClient = Pick<
  OwnerSettingsClient,
  | 'disconnectChannel'
  | 'previewChannelDisconnect'
  | 'postSpacing'
  | 'readPostingTimes'
  | 'replacePostingTimes'
>;

export async function handleChannelSettingsTool(
  client: ChannelSettingsToolClient,
  args: Record<string, unknown>,
) {
  const input = channelSettingsInput.parse(args);
  if (input.action === 'post_spacing') {
    const minutes = input.reset ? null : input.minimumGapMinutes;
    const setting = await client.postSpacing(input.credentialId, minutes);
    return toolResult(
      {
        action: input.action,
        credentialId: input.credentialId,
        changed: minutes !== undefined,
        ...setting,
      },
      setting.minimumGapMinutes
        ? `The recommended gap is ${setting.minimumGapMinutes} minutes.`
        : 'Spacing warnings are off for this account.',
    );
  }
  if (input.action === 'posting_times') {
    if (!input.times) {
      const times = await client.readPostingTimes(input.credentialId);
      return toolResult(
        { action: 'posting_times', credentialId: input.credentialId, times },
        `The channel has ${times.length} posting time${times.length === 1 ? '' : 's'}.`,
      );
    }
    const times = await client.replacePostingTimes(
      input.credentialId,
      input.times,
    );
    return toolResult(
      {
        action: 'posting_times',
        changed: true,
        credentialId: input.credentialId,
        times,
      },
      `Saved ${times.length} posting time${times.length === 1 ? '' : 's'} for the channel.`,
    );
  }

  const preview = await client.previewChannelDisconnect(input.credentialId);
  if (input.confirmed !== true) {
    const handle = preview.channel.handle
      ? `${preview.channel.platform ?? 'the'} channel @${preview.channel.handle}`
      : 'this channel';
    const stranded =
      preview.scheduledPostsTotal > 0
        ? `${preview.scheduledPostsTotal} scheduled post${preview.scheduledPostsTotal === 1 ? '' : 's'} will not publish until a channel is connected again.`
        : 'No scheduled post uses it.';
    return toolResult(
      {
        action: 'disconnect',
        changed: false,
        credentialId: input.credentialId,
        needsConfirmation: true,
        preview,
      },
      `Nothing was disconnected yet. Disconnecting ${handle} removes it from the brand; posts already published stay. ${stranded} Ask the person to confirm, in this conversation, that this channel is disconnected. Only after they agree, repeat this call with confirmed true. Never set confirmed on your own.`,
    );
  }
  await client.disconnectChannel(input.credentialId);
  return toolResult(
    {
      action: 'disconnect',
      changed: true,
      credentialId: input.credentialId,
      scheduledPostsAffected: preview.scheduledPostsTotal,
    },
    'Disconnected the channel.',
  );
}

const contentAgentInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('list'),
    brandId: z.string().trim().min(1),
  }),
  z
    .strictObject({
      action: z.literal('daily_videos'),
      agentId: z.string().trim().min(1),
      brandId: z.string().trim().min(1),
      confirmed: z.boolean().optional(),
      dailyCreditBudget: z.number().int().min(1).max(100000).optional(),
      videoPreset: z.enum(AGENT_VIDEO_PRESETS).optional(),
      videosPerDay: z
        .number()
        .int()
        .min(0)
        .max(MAX_AGENT_VIDEOS_PER_DAY)
        .optional(),
    })
    .refine(
      (input) =>
        input.dailyCreditBudget !== undefined ||
        input.videoPreset !== undefined ||
        input.videosPerDay !== undefined,
      'Send dailyCreditBudget, videosPerDay or videoPreset',
    ),
  z.strictObject({
    action: z.literal('pause'),
    agentId: z.string().trim().min(1),
    brandId: z.string().trim().min(1),
  }),
]);

type ContentAgentToolClient = Pick<
  OwnerSettingsClient,
  'listContentAgents' | 'pauseContentAgent' | 'updateDailyVideoPlan'
>;

const CREDITS_PER_DOLLAR = 100;
const DAYS_PER_MONTH = 30;

function dollars(credits: number): string {
  return `$${(credits / CREDITS_PER_DOLLAR).toFixed(2)}`;
}

function describePlan(agent: ContentAgentSummary): string {
  const name = agent.label ? `"${agent.label}"` : 'The agent';
  const videos =
    agent.videosPerDay > 0
      ? `makes up to ${agent.videosPerDay} video${agent.videosPerDay === 1 ? '' : 's'} a day for review${agent.videoPreset ? ` in the ${agent.videoPreset} style` : ''}`
      : 'has daily videos off';
  const budget = agent.dailyCreditBudget;
  return `${name} ${videos}, with up to ${budget} credits a day (${dollars(budget)}, about ${dollars(budget * DAYS_PER_MONTH)} a month).`;
}

/** Every limit the agent works under, on one line. */
function describeLimits(agent: ContentAgentSummary): string {
  const posts =
    agent.postsPerWeek === null
      ? 'no weekly post limit'
      : agent.publishingCeilingPerWeek !== null
        ? `aims for ${agent.postsPerWeek} posts a week and publishes at most ${agent.publishingCeilingPerWeek}`
        : agent.postsPerDay === null
          ? `aims for ${agent.postsPerWeek} posts a week`
          : `at most ${agent.postsPerWeek} posts a week and ${agent.postsPerDay} a day`;
  return [
    `${agent.label ? `"${agent.label}"` : agent.id} (${agent.isActive ? 'on' : 'off'}): ${posts}`,
    agent.readyDraftReserve
      ? `keeps ${agent.readyDraftReserve} drafts ready`
      : undefined,
    agent.runFrequency
      ? `runs ${agent.runFrequency.replaceAll('_', ' ')}`
      : undefined,
    agent.videosPerDay > 0 ? `${agent.videosPerDay} videos a day` : undefined,
    `up to ${agent.dailyCreditBudget} credits a day and ${agent.weeklyCreditBudget} a week`,
    agent.platforms.length > 0
      ? `channels: ${agent.platforms.join(', ')}`
      : 'no channel set',
    agent.autoPublishEnabled
      ? 'may publish on its own'
      : 'every post waits for review',
  ]
    .filter(Boolean)
    .join(', ');
}

const PAUSED_NOTE =
  'The agent is paused, so it spends nothing until it is resumed in the Genfeed app (Automation, Agents).';

export async function handleContentAgentTool(
  client: ContentAgentToolClient,
  args: Record<string, unknown>,
) {
  const input = contentAgentInput.parse(args);
  const { action, brandId } = input;
  if (input.action === 'list') {
    const agents = await client.listContentAgents(brandId);
    return toolResult(
      { action, agents, brandId },
      agents.length > 0
        ? [
            `The brand has ${agents.length} content agent${agents.length === 1 ? '' : 's'}.`,
            ...agents.map(describeLimits),
          ].join('\n')
        : 'The brand has no content agent yet. Create one in the Genfeed app (Automation, Agents).',
    );
  }
  if (input.action === 'pause') {
    const agent = await client.pauseContentAgent(brandId, input.agentId);
    return toolResult(
      { action, agent, brandId, changed: true },
      'Paused the agent. Resume it in the Genfeed app (Automation, Agents).',
    );
  }

  const current = (await client.listContentAgents(brandId)).find(
    (agent) => agent.id === input.agentId,
  );
  if (!current) {
    return toolResult(
      { action, brandId, changed: false },
      'Nothing was changed. This brand has no content agent with that agentId; use list to see its agents.',
    );
  }
  const plan: DailyVideoPlan = {
    ...(input.dailyCreditBudget !== undefined && {
      dailyCreditBudget: input.dailyCreditBudget,
    }),
    ...(input.videoPreset !== undefined && { videoPreset: input.videoPreset }),
    ...(input.videosPerDay !== undefined && {
      videosPerDay: input.videosPerDay,
    }),
  };
  const proposed: ContentAgentSummary = { ...current, ...plan };
  const isSpendRaised =
    proposed.dailyCreditBudget > current.dailyCreditBudget ||
    proposed.videosPerDay > current.videosPerDay;
  if (isSpendRaised && input.confirmed !== true) {
    return toolResult(
      {
        action,
        brandId,
        changed: false,
        current,
        needsConfirmation: true,
        proposed,
      },
      `Nothing was changed yet. With this change: ${describePlan(proposed)} ${current.isActive ? 'The spending repeats every day until the agent is paused.' : PAUSED_NOTE} Ask the person to confirm, in this conversation, that they want this daily spend. Only after they agree, repeat this call with confirmed true. Never set confirmed on your own.`,
    );
  }
  const agent = await client.updateDailyVideoPlan(brandId, input.agentId, plan);
  return toolResult(
    { action, agent, brandId, changed: true },
    `Saved. ${describePlan(agent)}${agent.isActive ? '' : ` ${PAUSED_NOTE}`}`,
  );
}
