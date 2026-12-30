'use client';

import TargetPreview from '@/components/previews/TargetPreview';
import { useTikTokPrivacyOptions } from '@/features/posts/components/posts/tiktok-publishing/use-tiktok-privacy-options';
import type { TargetPreviewProps } from '@/props/ui/previews.props';

/**
 * The post's preview beside its channel settings. Its status follows the
 * privacy levels the TikTok form was given, so both say the same.
 */
export default function PostDetailTargetPreview(props: TargetPreviewProps) {
  const tiktokPrivacyOptions = useTikTokPrivacyOptions(
    props.target.credentialId,
  );

  return (
    <TargetPreview
      hasAccountLinks
      {...props}
      tiktokPrivacyOptions={tiktokPrivacyOptions}
    />
  );
}
