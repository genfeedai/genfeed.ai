import {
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
  | 'readPostingTimes'
  | 'replacePostingTimes'
>;

export async function handleChannelSettingsTool(
  client: ChannelSettingsToolClient,
  args: Record<string, unknown>,
) {
  const input = channelSettingsInput.parse(args);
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
