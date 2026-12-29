import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { isSharedVoice } from '@helpers/voice/voice-brand.helper';
import { getVoiceName } from '@helpers/voice/voice-name.helper';
import type { Voice } from '@models/ingredients/voice.model';
import ListRowSound from '@ui/lists/row-sound/ListRowSound';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { VoiceCatalogRowProps } from '@/features/library/props/voice-catalog-row.props';

const HYPHENS_PATTERN = /-/g;

// The API now returns SCREAMING_SNAKE VoiceProvider labels, while older rows and
// links still carry the lower-cased product spelling — normalize before matching.
function getProviderLabel(provider?: string): string {
  switch (provider?.toUpperCase().replace(HYPHENS_PATTERN, '_')) {
    case 'ELEVENLABS':
      return 'ElevenLabs';
    case 'HEYGEN':
      return 'HeyGen';
    case 'GENFEED_AI':
      return 'Genfeed';
    default:
      return provider ?? 'Unknown';
  }
}

function getVoiceSourceLabel(voice: Voice): string {
  if (voice.isCloned || voice.voiceSource === 'cloned') {
    return 'Cloned';
  }

  if (voice.voiceSource === 'imported') {
    return 'Imported';
  }

  return 'Generated';
}

function getProviderMeta(voice: Voice): string | null {
  const index = voice.providerData?.index;
  return typeof index === 'number' ? `Index ${index}` : null;
}

function getVoicePreview(voice: Voice): string | null {
  return voice.sampleAudioUrl ?? null;
}

function getVoiceSubtitle(voice: Voice): string {
  const metadata = voice.metadata as
    | {
        description?: string;
      }
    | undefined;

  return metadata?.description || voice.externalVoiceId || voice.id;
}

export default function VoiceCatalogRow({
  isBrandDefault,
  isOrgDefault,
  isSavingBrandDefault,
  isSavingOrgDefault,
  isSharing,
  onDelete,
  onSaveBrandDefault,
  onSaveOrganizationDefault,
  onShare,
  selectedBrandLabel,
  voice,
}: VoiceCatalogRowProps) {
  const translateAsset = useTranslations('ui.assetLabel');
  const translateShare = useTranslations('pages.library.shareVoice');
  const name = getVoiceName(voice) || translateAsset('untitledVoice');
  const badges = useMemo(
    () => (
      <>
        <Badge variant="secondary">{getProviderLabel(voice.provider)}</Badge>
        <Badge variant="secondary">{getVoiceSourceLabel(voice)}</Badge>
        {isSharedVoice(voice) ? (
          <Badge variant="secondary">{translateShare('badge')}</Badge>
        ) : null}
        {voice.cloneStatus ? (
          <Badge variant="outline">{voice.cloneStatus}</Badge>
        ) : null}
        {voice.isFeatured ? <Badge variant="default">Featured</Badge> : null}
        {isOrgDefault ? <Badge variant="success">Org Default</Badge> : null}
        {isBrandDefault ? (
          <Badge variant="default">
            {selectedBrandLabel ?? 'Brand'} Default
          </Badge>
        ) : null}
      </>
    ),
    [voice, isOrgDefault, isBrandDefault, selectedBrandLabel, translateShare],
  );

  const metaPrimary = useMemo(
    () => (
      <div className="space-y-1">
        <div>{voice.externalVoiceId ?? voice.id}</div>
        {voice.isDefaultSelectable === false ? (
          <div className="text-xs text-warning">Not default selectable</div>
        ) : null}
      </div>
    ),
    [voice.externalVoiceId, voice.id, voice.isDefaultSelectable],
  );

  const stats = useMemo(
    () => (
      <div className="flex flex-wrap items-center gap-2">
        <MediaPlayer src={getVoicePreview(voice)} label={name} />
      </div>
    ),
    [name, voice],
  );

  return (
    <ListRowSound
      className="grid-cols-1 items-start gap-3 lg:grid-cols-[auto_minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_auto] lg:items-center"
      isActive={isOrgDefault || isBrandDefault}
      title={name}
      subtitle={getVoiceSubtitle(voice)}
      badges={badges}
      metaPrimary={metaPrimary}
      metaSecondary={getProviderMeta(voice)}
      stats={stats}
      actions={
        <>
          <Button
            isDisabled={
              isSavingOrgDefault || voice.isDefaultSelectable === false
            }
            onClick={onSaveOrganizationDefault}
            size={ButtonSize.SM}
            variant={
              isOrgDefault ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY
            }
            withWrapper={false}
          >
            {isOrgDefault ? 'Organization Default' : 'Set Org Default'}
          </Button>

          {onSaveBrandDefault ? (
            <Button
              isDisabled={
                isSavingBrandDefault || voice.isDefaultSelectable === false
              }
              onClick={onSaveBrandDefault}
              size={ButtonSize.SM}
              variant={
                isBrandDefault ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY
              }
              withWrapper={false}
            >
              {isBrandDefault
                ? `${selectedBrandLabel ?? 'Brand'} Default`
                : `Set ${selectedBrandLabel ?? 'Brand'} Default`}
            </Button>
          ) : null}

          {onShare ? (
            <Button
              isDisabled={isSharing}
              onClick={onShare}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              {translateShare('action')}
            </Button>
          ) : null}

          {onDelete ? (
            <Button
              ariaLabel={`Delete ${name}`}
              className="hover:text-destructive"
              onClick={onDelete}
              size={ButtonSize.XS}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              <Trash2 className="size-4" />
            </Button>
          ) : null}
        </>
      }
    />
  );
}
