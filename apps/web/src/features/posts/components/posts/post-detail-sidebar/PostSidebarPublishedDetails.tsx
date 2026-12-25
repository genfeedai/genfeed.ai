'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import InspectorSection from '@/components/posts/post-detail-sidebar/InspectorSection';
import SettingSwitch from '@/components/ui/setting-switch';
import PostDetailPlatformEdit from '@/features/posts/detail/components/PostDetailPlatformEdit';
import type { PostSidebarPublishedPage } from '@/props/components/post-detail-sidebar.props';
import { getPlatformLabel } from './PostSidebarDestination';

export interface PostSidebarPublishedDetailsProps {
  platform: string | undefined;
  category: string | undefined;
  /** A draft on the provider is not public, so no profile can list it yet. */
  isProviderDraft: boolean;
  /** Its network no longer has it, so no public page lists it either. */
  isRemovedFromPlatform: boolean;
  /** Where the post came from, when a workflow made it. */
  sourceName?: string;
  published: PostSidebarPublishedPage;
  /** Lineage and media sections, which sit under the details. */
  children?: ReactNode;
}

/**
 * Everything the published post page keeps out of its body: the post's facts,
 * whether the public Genfeed profile lists it, and the edit on the network.
 * The post and its Performance cards are the page; these are its details.
 */
export default function PostSidebarPublishedDetails({
  platform,
  category,
  isProviderDraft,
  isRemovedFromPlatform,
  sourceName,
  published,
  children,
}: PostSidebarPublishedDetailsProps) {
  const translate = useTranslations('ui.postDetailInspector');
  const platformLabel = getPlatformLabel(
    platform,
    translate('unknownPlatform'),
  );
  const rowClassName = 'flex items-center justify-between gap-4 py-2 text-sm';
  const termClassName = 'text-muted-foreground';

  return (
    <div className="flex flex-col" data-testid="post-published-details">
      <InspectorSection
        isDefaultOpen
        testId="inspector-facts"
        title={translate('tabs.details')}
      >
        <dl className="divide-y divide-border pb-2">
          <div className={rowClassName}>
            <dt className={termClassName}>{translate('platform')}</dt>
            <dd>{platformLabel}</dd>
          </div>
          {category ? (
            <div className={rowClassName}>
              <dt className={termClassName}>{translate('type')}</dt>
              <dd className="capitalize">{category}</dd>
            </div>
          ) : null}
          {sourceName ? (
            <div className={rowClassName}>
              <dt className={termClassName}>{translate('source')}</dt>
              <dd className="text-right">{sourceName}</dd>
            </div>
          ) : null}
        </dl>
      </InspectorSection>
      {isProviderDraft || isRemovedFromPlatform ? null : (
        <InspectorSection
          isDefaultOpen
          testId="inspector-profile"
          title={translate('publicProfile')}
        >
          <div className="pb-3">
            <SettingSwitch
              description={translate('profileVisibility.hint')}
              isChecked={!published.isHiddenFromProfile}
              isDisabled={published.isUpdatingProfileVisibility}
              label={translate('profileVisibility.label')}
              onCheckedChange={(isShown) =>
                published.onHiddenFromProfileChange(!isShown)
              }
            />
          </div>
        </InspectorSection>
      )}
      {published.platformEdit ? (
        <div
          className="border-b border-border py-3"
          data-testid="inspector-platform-edit"
        >
          <PostDetailPlatformEdit {...published.platformEdit} />
        </div>
      ) : null}
      {children}
    </div>
  );
}
