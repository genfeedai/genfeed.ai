'use client';

import { CredentialPlatform } from '@genfeedai/contracts';
import { youtubeOwnedVideoAnalyticsSignalSchema } from '@genfeedai/contracts/api-types/contracts/youtube-authorized-signals.contract';
import type { SocialWarmupCheckItemProps } from '@props/social/social-warmup-program.props';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { Switch } from '@ui/primitives/switch';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { z } from 'zod';
import TikTokWarmupEvidence from './TikTokWarmupEvidence';

const analyticsEvidenceSchema = z.object({
  value: z.object({ videos: z.array(youtubeOwnedVideoAnalyticsSignalSchema) }),
});

type CheckState = SocialWarmupCheckItemProps['check']['state'];
type CheckProvenance = SocialWarmupCheckItemProps['check']['provenance'];

const STATE_MESSAGE_KEYS: Partial<Record<CheckState, string>> = {
  empty: 'checkEmpty',
  failed: 'checkFailed',
  loading: 'checkLoading',
  missing: 'checkMissing',
  permission_limited: 'checkPermissionLimited',
  reconnect: 'checkReconnect',
  stale: 'checkStale',
};

const SOURCE_KEYS: Record<CheckProvenance, string> = {
  genfeed_observed: 'sourceGenfeed',
  platform_verified: 'sourcePlatform',
  user_confirmed: 'sourceUser',
};

export default function SocialWarmupCheckItem({
  check,
  focusedCheckId,
  isPending = false,
  onComplete,
  onReopen,
  platform,
  platformLabel,
}: SocialWarmupCheckItemProps) {
  const translate = useTranslations('pages.socialWarmup');
  const isFocused = focusedCheckId === check.id;
  // The row opens when the "unresolved" list points at it; the user's own
  // click wins from then on.
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const isOpen = manualOpen ?? isFocused;

  const analyticsEvidence = analyticsEvidenceSchema.safeParse(
    check.signal?.evidence,
  );
  const analyticsVideos =
    check.completionKey === 'owned-video-analytics-snapshot' &&
    (check.state === 'complete' || check.state === 'stale') &&
    analyticsEvidence.success
      ? analyticsEvidence.data.value.videos
      : [];

  const isUserConfirmed = check.provenance === 'user_confirmed';
  const stateMessageKey = isUserConfirmed
    ? undefined
    : STATE_MESSAGE_KEYS[check.state];

  return (
    <article
      aria-labelledby={`warmup-check-title-${check.id}`}
      className={`border-t border-border/70 first:border-t-0 ${
        isFocused ? 'bg-primary/5' : ''
      }`}
      data-check-state={check.state}
      id={`warmup-check-${check.id}`}
      tabIndex={-1}
    >
      <Collapsible onOpenChange={setManualOpen} open={isOpen}>
        <div className="flex items-start gap-3">
          <CollapsibleTrigger className="items-start gap-3 py-3 text-left hover:no-underline [&>svg]:mt-1 [&>svg]:text-muted-foreground">
            <span className="min-w-0 flex-1 space-y-1">
              <span
                className="block text-sm font-medium"
                id={`warmup-check-title-${check.id}`}
              >
                {check.title}
              </span>
              <span className="block text-xs leading-5 font-normal text-muted-foreground">
                {check.description}
              </span>
            </span>
          </CollapsibleTrigger>
          <div className="shrink-0 pt-3.5">
            <Switch
              aria-label={check.title}
              checked={check.isComplete}
              isDisabled={isPending || !isUserConfirmed}
              onCheckedChange={(isChecked) =>
                isChecked ? onComplete(check.id) : onReopen(check.id)
              }
            />
          </div>
        </div>

        <CollapsibleContent>
          <div className="space-y-2 text-xs leading-5 text-muted-foreground">
            <p>
              {translate(SOURCE_KEYS[check.provenance], {
                platform: platformLabel,
              })}
            </p>
            {stateMessageKey ? (
              <p>{translate(stateMessageKey, { platform: platformLabel })}</p>
            ) : null}
            {platform === CredentialPlatform.TIKTOK ? (
              <TikTokWarmupEvidence check={check} />
            ) : null}
            {analyticsVideos.map((video) => (
              <section
                key={video.id}
                aria-label={translate('youtubeAnalytics.video', {
                  id: video.id,
                })}
                className="space-y-2 rounded-md border border-border p-3"
              >
                <h5 className="break-all font-medium text-foreground">
                  {translate('youtubeAnalytics.video', { id: video.id })}
                </h5>
                <dl className="grid grid-cols-2 gap-3">
                  <div>
                    <dt>{translate('youtubeAnalytics.views')}</dt>
                    <dd className="font-medium text-foreground">
                      {video.views ?? translate('youtubeAnalytics.unavailable')}
                    </dd>
                  </div>
                  <div>
                    <dt>{translate('youtubeAnalytics.averageViewDuration')}</dt>
                    <dd className="font-medium text-foreground">
                      {video.averageViewDurationSeconds === undefined
                        ? translate('youtubeAnalytics.unavailable')
                        : translate('youtubeAnalytics.seconds', {
                            value: video.averageViewDurationSeconds,
                          })}
                    </dd>
                  </div>
                  <div>
                    <dt>{translate('youtubeAnalytics.averageViewed')}</dt>
                    <dd className="font-medium text-foreground">
                      {video.averageViewPercentage === undefined
                        ? translate('youtubeAnalytics.unavailable')
                        : translate('youtubeAnalytics.percentage', {
                            value: video.averageViewPercentage,
                          })}
                    </dd>
                  </div>
                  <div>
                    <dt>{translate('youtubeAnalytics.ctr')}</dt>
                    <dd className="font-medium text-foreground">
                      {video.impressionsClickThroughRate ??
                        translate('youtubeAnalytics.unavailable')}
                    </dd>
                  </div>
                </dl>
              </section>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </article>
  );
}
