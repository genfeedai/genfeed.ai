import type {
  PublishPostCardCaptionGroup,
  PublishPostCardChannel,
} from '@genfeedai/agent/components/publish-post-card.types';
import type {
  AgentPublishSettingField,
  AgentPublishTargetProposal,
  AgentPublishValidationIssue,
} from '@genfeedai/agent/models/agent-chat.model';
import { PostVisibility } from '@genfeedai/contracts';
import { validateChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import type { AgentWhatWorkedMedia } from '@genfeedai/contracts/interfaces';
import type { ConnectedAccountData } from '@genfeedai/props/ui/display/connected-account.props';
import { isRecord, readString } from '@genfeedai/utils/data/extract.util';

const VISIBILITY_VALUES = [
  PostVisibility.PRIVATE,
  PostVisibility.PUBLIC,
  PostVisibility.UNLISTED,
] as const;

function readVisibility(value: unknown): PostVisibility {
  return value === PostVisibility.PRIVATE ||
    value === PostVisibility.PUBLIC ||
    value === PostVisibility.UNLISTED
    ? value
    : PostVisibility.PUBLIC;
}

function readSettingDefault(
  value: unknown,
): boolean | number | string | string[] | undefined {
  if (
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string'
  ) {
    return value;
  }
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return value;
  }
  return undefined;
}

function readSettingFields(value: unknown): AgentPublishSettingField[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }
    const key = readString(item.key);
    const label = readString(item.label);
    const type = item.type;
    if (
      !key ||
      !label ||
      (type !== 'boolean' &&
        type !== 'multi_select' &&
        type !== 'number' &&
        type !== 'select' &&
        type !== 'string' &&
        type !== 'text' &&
        type !== 'url')
    ) {
      return [];
    }

    const options = Array.isArray(item.options)
      ? item.options.flatMap((option) => {
          if (!isRecord(option)) {
            return [];
          }
          const optionLabel = readString(option.label);
          const optionValue = readString(option.value);
          return optionLabel && optionValue
            ? [{ label: optionLabel, value: optionValue }]
            : [];
        })
      : undefined;
    const defaultValue = readSettingDefault(item.defaultValue);

    return [
      {
        ...(defaultValue !== undefined ? { defaultValue } : {}),
        ...(readString(item.description)
          ? { description: readString(item.description) }
          : {}),
        key,
        label,
        ...(options ? { options } : {}),
        ...(typeof item.required === 'boolean'
          ? { required: item.required }
          : {}),
        type,
      },
    ];
  });
}

function readIssues(value: unknown): AgentPublishValidationIssue[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }
    const code = readString(item.code);
    const message = readString(item.message);
    if (
      !code ||
      !message ||
      (item.severity !== 'error' && item.severity !== 'warning')
    ) {
      return [];
    }

    return [
      {
        code,
        ...(readString(item.field) ? { field: readString(item.field) } : {}),
        message,
        severity: item.severity,
      },
    ];
  });
}

function readMedia(value: unknown): AgentPublishTargetProposal['media'] {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const media = value.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }
    const kind = item.kind;
    if (
      kind !== 'carousel' &&
      kind !== 'image' &&
      kind !== 'link' &&
      kind !== 'short_video' &&
      kind !== 'video'
    ) {
      return [];
    }

    const mediaKind: NonNullable<
      AgentPublishTargetProposal['media']
    >[number]['kind'] = kind;

    return [
      {
        ...(readString(item.id) ? { id: readString(item.id) } : {}),
        ...(typeof item.isAnimated === 'boolean'
          ? { isAnimated: item.isAnimated }
          : {}),
        kind: mediaKind,
      },
    ];
  });

  return media.length > 0 ? media : undefined;
}

export function readPublishTargetProposals(
  value: unknown,
): AgentPublishTargetProposal[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }

    const credentialId = readString(item.credentialId);
    const platform = readString(item.platform);
    const id = readString(item.id) ?? credentialId;
    if (!credentialId || !platform || !id) {
      return [];
    }

    const settings = isRecord(item.settings) ? { ...item.settings } : {};

    return [
      {
        avatarUrl: readString(item.avatarUrl),
        blockers: readIssues(item.blockers),
        caption: readString(item.caption),
        captionMaxLength:
          typeof item.captionMaxLength === 'number'
            ? item.captionMaxLength
            : undefined,
        credentialId,
        handle: readString(item.handle),
        id,
        isCaptionRequired:
          typeof item.isCaptionRequired === 'boolean'
            ? item.isCaptionRequired
            : undefined,
        isSelected:
          typeof item.isSelected === 'boolean' ? item.isSelected : undefined,
        label: readString(item.label) ?? platform,
        media: readMedia(item.media),
        name: readString(item.name),
        platform,
        settingFields: readSettingFields(item.settingFields),
        settings,
        signatureIds: Array.isArray(item.signatureIds)
          ? item.signatureIds.filter(
              (signatureId): signatureId is string =>
                typeof signatureId === 'string' &&
                signatureId.trim().length > 0,
            )
          : undefined,
        scheduledAt:
          readString(item.scheduledAt) ?? readString(item.scheduledDate),
        timezone: readString(item.timezone),
        visibility: readVisibility(item.visibility),
        warnings: readIssues(item.warnings),
        referenceState: readString(item.referenceState),
      },
    ];
  });
}

/** The connected account a publish target posts to, for the shared account display. */
export function targetAccount(
  target: AgentPublishTargetProposal,
): ConnectedAccountData {
  return {
    avatarUrl: target.avatarUrl,
    handle: target.handle,
    name: target.name,
    platform: target.platform,
  };
}

export function resolveEffectiveCaption(
  sharedCaption: string,
  override: string | undefined,
): string | undefined {
  const trimmedOverride = override?.trim();
  if (trimmedOverride) {
    return trimmedOverride;
  }
  const trimmedShared = sharedCaption.trim();
  return trimmedShared.length > 0 ? trimmedShared : undefined;
}

export function resolveLiveTargetBlockers(params: {
  caption?: string;
  credentialId: string;
  media: AgentPublishTargetProposal['media'];
  platform: string;
  publishMode: 'draft' | 'publish_now' | 'scheduled';
  settings: Record<string, unknown>;
  visibility: PostVisibility;
}): AgentPublishValidationIssue[] {
  const result = validateChannelTargetSettings({
    caption: params.caption,
    credentialId: params.credentialId,
    media: params.media,
    platform: params.platform,
    publishMode: params.publishMode,
    settings: params.settings,
    visibility: params.visibility,
  });

  return result.errors.map((issue) => ({
    code: issue.code,
    ...(issue.field ? { field: issue.field } : {}),
    message: issue.message,
    severity: issue.severity,
  }));
}

export function readPostVisibilityValue(value: string): PostVisibility {
  const match = VISIBILITY_VALUES.find((candidate) => candidate === value);
  return match ?? PostVisibility.PUBLIC;
}

export { VISIBILITY_VALUES };

/** Channels that share a caption together, so the same copy shows once. */
export function groupChannelsByCaption(
  channels: PublishPostCardChannel[],
): PublishPostCardCaptionGroup[] {
  const groups = new Map<string, PublishPostCardCaptionGroup>();
  for (const channel of channels) {
    const key = channel.caption ?? '';
    const group = groups.get(key);
    if (group) {
      group.channels.push(channel);
    } else {
      groups.set(key, { caption: channel.caption, channels: [channel] });
    }
  }
  return [...groups.values()];
}

/** The finished asset behind the card, for its thumbnail. */
export function resolvePublishCardMedia(
  contentId: string | undefined,
  targets: AgentPublishTargetProposal[],
): AgentWhatWorkedMedia | undefined {
  const kind = targets[0]?.media?.[0]?.kind;
  if (!contentId || !kind || kind === 'link') {
    return undefined;
  }
  return {
    ingredientId: contentId,
    kind: kind === 'video' || kind === 'short_video' ? 'video' : 'image',
  };
}
