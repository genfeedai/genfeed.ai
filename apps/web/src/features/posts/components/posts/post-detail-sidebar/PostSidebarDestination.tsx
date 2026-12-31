'use client';

import { CredentialPlatform, TargetExecutionState } from '@genfeedai/contracts';
import { isProviderDraftDelivered } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import AccountPicker from '@ui/display/connected-account/AccountPicker';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { Badge } from '@ui/primitives/badge';
import DateText from '@ui/time/DateText';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import { Fragment, type ReactNode } from 'react';
import ReleaseTargetStateBadge from '@/features/posts/shared/ReleaseTargetStateBadge';
import { useAccountLinks } from '@/features/posts/shared/use-account-links';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';
import type { PostSidebarDestinationProps } from '@/props/components/post-detail-sidebar.props';

export function getPlatformLabel(
  platform: string | undefined,
  unknownLabel: string,
): string {
  return platform
    ? platform.charAt(0).toUpperCase() + platform.slice(1)
    : unknownLabel;
}

interface DestinationFact {
  id: string;
  node: ReactNode;
}

/**
 * Where this post goes: platform, account, status, and the post's own known
 * facts (category, scheduled or published time, SEO score) on one muted line.
 * Not collapsible; it replaces the old platform card and the page fact line.
 */
export default function PostSidebarDestination({
  action,
  post,
  credential,
  isPublished,
  channelOptions,
  onAnswerLiveCheck,
  onSelectChannel,
}: PostSidebarDestinationProps) {
  const translate = useTranslations('ui.postDetailInspector');
  const accountLinks = useAccountLinks(credential);
  const platformLabel = getPlatformLabel(
    post.platform,
    translate('unknownPlatform'),
  );
  const providerDraftLabel = useProviderDraftLabel();
  const isLive = isPublished && !isProviderDraftDelivered(post);
  const whenValue = isLive ? post.publicationDate : post.scheduledDate;
  const isTikTokProcessing =
    post.platform === CredentialPlatform.TIKTOK &&
    post.targetExecutionState === TargetExecutionState.PUBLISHING;

  // A draft can sit with no channel; until one is chosen the header asks for it
  // instead of naming an account the post does not have.
  const isChannelPickable =
    !isPublished &&
    !credential &&
    !post.credentialId &&
    Boolean(onSelectChannel) &&
    (channelOptions?.length ?? 0) > 0;

  const facts: DestinationFact[] = [];

  if (post.category) {
    facts.push({
      id: 'category',
      node: <span className="capitalize">{post.category}</span>,
    });
  }

  if (whenValue) {
    facts.push({
      id: 'when',
      node: (
        <>
          {isLive ? translate('publishedPrefix') : translate('scheduledPrefix')}
          <DateText value={whenValue} />
        </>
      ),
    });
  }

  if (typeof post.seoScore === 'number') {
    facts.push({
      id: 'seo',
      node: translate('seoSummary', { score: Math.round(post.seoScore) }),
    });
  }

  return (
    <div
      className="flex flex-col gap-2 border-b border-border pb-4"
      data-testid="post-destination"
    >
      <div className="flex items-center justify-between gap-3">
        {isChannelPickable && onSelectChannel ? (
          <div
            className="flex min-w-0 flex-col gap-1"
            data-testid="post-channel-picker"
          >
            <span className="text-xs text-muted-foreground">
              {translate('channelPickerLabel')}
            </span>
            <AccountPicker
              ariaLabel={translate('channelPickerAriaLabel')}
              className="-m-1"
              items={(channelOptions ?? []).map((option) => ({
                ...toConnectedAccount(option),
                id: option.id,
              }))}
              onValueChange={(id) => {
                if (id) {
                  void onSelectChannel(id);
                }
              }}
              size="md"
              type="single"
              value={undefined}
            />
          </div>
        ) : (
          <ConnectedAccount
            account={
              credential
                ? {
                    ...toConnectedAccount(credential),
                    platform: post.platform ?? credential.platform,
                  }
                : { name: platformLabel, platform: post.platform ?? '' }
            }
            handleHref={accountLinks.handleHref}
            layout="stacked"
            nameHref={accountLinks.nameHref}
            size="lg"
          />
        )}

        <div className="flex shrink-0 items-center gap-2">
          {isProviderDraftDelivered(post) ? (
            <Badge shape="text" variant="info" className="shrink-0">
              {providerDraftLabel(post.platform)}
            </Badge>
          ) : isTikTokProcessing ? (
            <Badge shape="text" variant="info" className="shrink-0">
              {translate('tiktokProcessing')}
            </Badge>
          ) : post.targetExecutionState ? (
            // The sweep publishes by execution state, so a paused post reads
            // Paused even while its legacy status still says scheduled.
            <ReleaseTargetStateBadge
              className="shrink-0"
              executionState={post.targetExecutionState}
              isConvertingVideo={post.isConvertingVideo}
              platform={post.platform}
              analyticsFailureCount={post.analyticsFailureCount}
              onAnswerLiveCheck={onAnswerLiveCheck}
              removedFromPlatformAt={post.removedFromPlatformAt}
              url={post.platformUrl}
            />
          ) : (
            <Badge shape="text" status={post.status} className="shrink-0">
              {post.status}
            </Badge>
          )}
          {action}
        </div>
      </div>

      <MetaLine
        as="p"
        items={facts.map((fact) => (
          <Fragment key={fact.id}>{fact.node}</Fragment>
        ))}
      />
    </div>
  );
}
