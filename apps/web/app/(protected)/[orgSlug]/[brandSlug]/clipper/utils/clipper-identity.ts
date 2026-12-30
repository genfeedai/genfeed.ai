import type {
  ClipperProjectReadResponse,
  IBrand,
  IOrganizationSetting,
} from '@genfeedai/contracts/interfaces';
import { readString } from '@genfeedai/utils/data/extract.util';
import { podcastSettings } from '@genfeedai/workflows/contracts';
import type {
  AvatarProvider,
  StudioClipperIdentityContext,
  StudioClipperIdentityDefaults,
  StudioClipperIdentityField,
} from '@/props/studio/clipper.props';

function isHeygenProvider(provider?: string | null): boolean {
  return provider?.toLowerCase() === 'heygen';
}

function resolveHeygenVoiceRef(
  ref:
    | NonNullable<IBrand['agentConfig']>['defaultVoiceRef']
    | IOrganizationSetting['defaultVoiceRef']
    | undefined,
): string | undefined {
  if (
    ref?.source !== 'catalog' ||
    !isHeygenProvider(ref.provider) ||
    !ref.externalVoiceId
  ) {
    return undefined;
  }

  return readString(ref.externalVoiceId);
}

/**
 * Mirrors the API's legacy voice fallback (`defaultVoiceProvider` +
 * `defaultVoiceId`) so a brand configured that way is not blocked locally
 * before the server resolver ever runs.
 */
function resolveHeygenVoiceFallback(
  provider?: string | null,
  voiceId?: string | null,
): string | undefined {
  return isHeygenProvider(provider) ? readString(voiceId) : undefined;
}

export function resolveStudioClipperIdentityDefaults({
  selectedBrand,
  settings,
}: StudioClipperIdentityContext): StudioClipperIdentityDefaults {
  const brandConfig = selectedBrand?.agentConfig;
  const brandAvatarId =
    readString(brandConfig?.defaultAvatarRef?.lookId) ??
    readString(brandConfig?.heygenAvatarId);
  const organizationAvatarId = readString(settings?.defaultAvatarRef?.lookId);
  const brandVoiceId =
    readString(brandConfig?.heygenVoiceId) ??
    resolveHeygenVoiceRef(brandConfig?.defaultVoiceRef) ??
    resolveHeygenVoiceFallback(
      brandConfig?.defaultVoiceProvider,
      brandConfig?.defaultVoiceId,
    );
  const organizationVoiceId =
    resolveHeygenVoiceRef(settings?.defaultVoiceRef) ??
    resolveHeygenVoiceFallback(
      settings?.defaultVoiceProvider,
      settings?.defaultVoiceId,
    );
  const avatarId = brandAvatarId ?? organizationAvatarId;
  const voiceId = brandVoiceId ?? organizationVoiceId;
  const missing: StudioClipperIdentityField[] = [];

  if (!avatarId) {
    missing.push('avatar');
  }

  if (!voiceId) {
    missing.push('voice');
  }

  return {
    avatarId,
    avatarProvider: 'heygen',
    isComplete: missing.length === 0,
    missing,
    source:
      brandAvatarId || brandVoiceId
        ? 'brand'
        : organizationAvatarId || organizationVoiceId
          ? 'organization'
          : 'missing',
    voiceId,
  };
}

export function resolveQuickAvatarIdentity({
  avatarId,
  avatarProvider,
  identityDefaults,
  voiceId,
}: {
  avatarId: string;
  avatarProvider: string;
  identityDefaults: StudioClipperIdentityDefaults;
  voiceId: string;
}): { avatarId?: string; voiceId?: string } {
  const usesIdentityDefaults =
    avatarProvider === identityDefaults.avatarProvider;

  return {
    avatarId:
      avatarId ||
      (usesIdentityDefaults ? identityDefaults.avatarId : undefined),
    voiceId:
      voiceId || (usesIdentityDefaults ? identityDefaults.voiceId : undefined),
  };
}

/**
 * What a replacement for a failed project takes from it: the avatar and voice
 * it was started with, and the name tag the API reads the podcast preset from.
 */
export function readReplacedProject({
  name,
  settings,
}: ClipperProjectReadResponse) {
  const isPodcast = settings?.preset === 'podcast';
  return {
    identity:
      settings?.avatarId || settings?.voiceId
        ? {
            avatarId: settings.avatarId ?? '',
            avatarProvider: settings.avatarProvider ?? 'heygen',
            voiceId: settings.voiceId ?? '',
          }
        : undefined,
    name: isPodcast
      ? podcastSettings(name).preset
        ? name
        : `[podcast] ${name ?? ''}`.trim().slice(0, 160)
      : undefined,
  };
}

export function resolveAvatarProviderSelection({
  avatarProvider,
  identityDefaults,
  provider,
}: {
  avatarProvider: AvatarProvider;
  identityDefaults: StudioClipperIdentityDefaults;
  provider: AvatarProvider;
}): { avatarId: string; voiceId: string } | null {
  if (provider === avatarProvider) {
    return null;
  }

  return provider === identityDefaults.avatarProvider
    ? {
        avatarId: identityDefaults.avatarId ?? '',
        voiceId: identityDefaults.voiceId ?? '',
      }
    : { avatarId: '', voiceId: '' };
}
