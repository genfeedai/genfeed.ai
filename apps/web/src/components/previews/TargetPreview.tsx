'use client';

import PlatformPreview from '@ui/posts/platform-preview/PlatformPreview';
import { useTranslations } from 'next-intl';
import { isTargetLive } from '@/features/posts/shared/release-status.helpers';
import { useAccountLinks } from '@/features/posts/shared/use-account-links';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';
import type { TargetPreviewProps } from '@/props/ui/previews.props';
import { buildTargetPreview } from './preview.helpers';

export default function TargetPreview({
  className,
  hasAccountLinks = false,
  mediaMaxHeight,
  presentation,
  ...props
}: TargetPreviewProps) {
  const translate = useTranslations('ui.platformPreview');
  const providerDraftLabel = useProviderDraftLabel();
  const accountLinks = useAccountLinks(
    hasAccountLinks && props.credential.externalHandle?.trim()
      ? props.credential
      : null,
  );
  const isPublished = isTargetLive(props.target);
  const isDelivered = props.target.isProviderDraft === true;
  // Whatever surrounds the card says that its network lost the post.
  const isRemoved = Boolean(props.target.removedFromPlatformAt);
  const statusLabel = isDelivered
    ? providerDraftLabel(props.target.platform)
    : isPublished && !isRemoved
      ? translate('published')
      : undefined;
  return (
    <PlatformPreview
      accountLinks={hasAccountLinks ? accountLinks : undefined}
      className={className}
      isPublished={isPublished}
      mediaMaxHeight={mediaMaxHeight}
      presentation={presentation}
      showValidation={!isPublished && !isDelivered}
      statusLabel={statusLabel}
      statusTone={isDelivered ? 'info' : undefined}
      target={buildTargetPreview(props)}
    />
  );
}
