'use client';

import { TargetExecutionState } from '@genfeedai/contracts';
import PlatformPreview from '@ui/posts/platform-preview/PlatformPreview';
import { useTranslations } from 'next-intl';
import { useAccountLinks } from '@/features/posts/shared/use-account-links';
import type { TargetPreviewProps } from '@/props/ui/previews.props';
import { buildTargetPreview } from './preview.helpers';

export default function TargetPreview({
  className,
  hasAccountLinks = false,
  presentation,
  ...props
}: TargetPreviewProps) {
  const translate = useTranslations('ui.platformPreview');
  const accountLinks = useAccountLinks(
    hasAccountLinks && props.credential.externalHandle?.trim()
      ? props.credential
      : null,
  );
  const isPublished =
    props.target.executionState === TargetExecutionState.PUBLISHED;
  return (
    <PlatformPreview
      accountLinks={hasAccountLinks ? accountLinks : undefined}
      className={className}
      isPublished={isPublished}
      presentation={presentation}
      showValidation={!isPublished}
      statusLabel={isPublished ? translate('published') : undefined}
      target={buildTargetPreview(props)}
    />
  );
}
