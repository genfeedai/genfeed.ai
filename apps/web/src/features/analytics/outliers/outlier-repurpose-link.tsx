'use client';

import { Platform } from '@genfeedai/contracts';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useRef } from 'react';
import { LazyModalPostRepurpose } from '@/components/lazy/modal/LazyModal';
import { useOutlierRepurpose } from '@/features/analytics/hooks/use-outlier-repurpose/use-outlier-repurpose';
import type { OutlierRepurposeLinkProps } from '@/features/analytics/props/analytics-outliers.props';

/** A breakout notification links to Outliers with the post to repurpose. */
const POST_PARAM = 'repurposePostId';
const SOURCE_POST_PARAM = 'repurposeSourcePostId';
const FROM_PARAM = 'repurposeFrom';
const TO_PARAM = 'repurposeTo';
const LINK_PARAMS = [POST_PARAM, SOURCE_POST_PARAM, FROM_PARAM, TO_PARAM];
const PLATFORM_VALUES = new Set<string>(Object.values(Platform));

function readPlatformParam(value: string | null): Platform | undefined {
  return value && PLATFORM_VALUES.has(value) ? (value as Platform) : undefined;
}

/**
 * Opens the repurpose picker straight from the link, with the suggested
 * channel picked. Closing it drops the link so a refresh does not reopen it.
 */
export default function OutlierRepurposeLink({
  brandId,
}: OutlierRepurposeLinkProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const submitRepurpose = useOutlierRepurpose();
  // A saved draft navigates away; the link must not override that.
  const isSubmittedRef = useRef(false);

  const postId = searchParams.get(POST_PARAM);
  const sourcePostId = searchParams.get(SOURCE_POST_PARAM);
  const sourceId = postId ?? sourcePostId;
  // An import is saved under the page's brand, so wait for the scope.
  if (!sourceId || (!postId && !brandId)) {
    return null;
  }

  const from = searchParams.get(FROM_PARAM);
  const initialPlatform = readPlatformParam(searchParams.get(TO_PARAM));
  const target = {
    brandId,
    initialPlatform,
    platform: from,
    postId,
    sourcePostId,
  };

  const clearLink = () => {
    if (isSubmittedRef.current) {
      return;
    }
    const next = new URLSearchParams(searchParams.toString());
    for (const param of LINK_PARAMS) {
      next.delete(param);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  };

  return (
    <LazyModalPostRepurpose
      isOpen
      openKey={sourceId}
      source={{ id: sourceId, initialPlatform, platform: from }}
      onSubmit={async (platform, mode) => {
        await submitRepurpose(target, platform, mode);
        isSubmittedRef.current = true;
      }}
      onClose={clearLink}
    />
  );
}
