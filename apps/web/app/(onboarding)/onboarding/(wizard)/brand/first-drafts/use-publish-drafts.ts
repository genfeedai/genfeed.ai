import { TargetExecutionState } from '@genfeedai/contracts';
import { needsScheduleRecovery } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  IPost,
  IPublishingProviderReadiness,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { PostsService } from '@services/content/posts.service';
import { ReleaseGroupsService } from '@services/content/release-groups.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type {
  PublishDraftChannel,
  PublishDraftStatus,
  PublishDraftsState,
  UsePublishDraftsOptions,
} from '@/features/onboarding/props/first-drafts.props';

const PUBLISHING_POLL_MS = 4_000;

const posts = (token: string) => PostsService.getInstance(token);
const releases = (token: string) => ReleaseGroupsService.getInstance(token);
const credentials = (token: string) => CredentialsService.getInstance(token);

export function resolvePublishStatus(
  post: IPost,
  now: number,
): PublishDraftStatus {
  const state = post.targetExecutionState;
  if (needsScheduleRecovery(post, now)) return 'failed';
  switch (state) {
    case TargetExecutionState.PUBLISHED:
      return 'published';
    case TargetExecutionState.PUBLISHING:
      return 'publishing';
    case TargetExecutionState.SCHEDULED:
      // "Publish now" is a schedule for this moment.
      return post.scheduledDate && Date.parse(post.scheduledDate) > now
        ? 'scheduled'
        : 'publishing';
    case TargetExecutionState.DRAFT:
      return 'draft';
    default:
      return 'failed';
  }
}

/**
 * The account a post would go out on. A post without one takes the brand's
 * only account on its channel; between several, the member has to choose.
 */
export function resolvePublishChannel(
  post: IPost,
  platform: string,
  readiness: readonly IPublishingProviderReadiness[],
): PublishDraftChannel {
  const accounts = readiness.filter(
    (row) =>
      row.credentialId && String(row.providerKey).toLowerCase() === platform,
  );
  const account = post.credentialId
    ? accounts.find((row) => row.credentialId === post.credentialId)
    : accounts[0];
  if (!account?.credentialId) return { state: 'missing' };
  if (!post.credentialId && accounts.length > 1) return { state: 'several' };
  return {
    credentialId: account.credentialId,
    state: account.canSchedule ? 'ready' : 'reconnect',
  };
}

/** Reads the drafts and their channels, and publishes or schedules one. */
export function usePublishDrafts({
  brandId,
  drafts,
}: UsePublishDraftsOptions): PublishDraftsState {
  const t = useTranslations('pages.onboarding.firstDrafts.publish');
  const getPosts = useAuthedService(posts);
  const getReleases = useAuthedService(releases);
  const [busyPostId, setBusyPostId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const isRunning = useRef(false);
  const postIds = drafts.map((draft) => draft.postId);

  const saved = useAuthedQuery({
    enabled: postIds.length > 0,
    // A post finished while this step is open joins the ones already shown.
    keepPreviousDataWithin: ['onboarding-publish-posts', brandId],
    queryFn: (service, signal) =>
      Promise.all(postIds.map((id) => service.findOne(id, {}, signal))),
    queryKey: ['onboarding-publish-posts', brandId, ...postIds],
    refetchInterval: ({ state }) =>
      state.data?.some(
        (post) => resolvePublishStatus(post, Date.now()) === 'publishing',
      )
        ? PUBLISHING_POLL_MS
        : false,
    refetchOnMount: 'always',
    service: posts,
  });
  const readiness = useAuthedQuery({
    queryFn: (service, signal) =>
      service.listBrandPublishingReadiness(brandId, signal),
    queryKey: ['onboarding-publish-channels', brandId],
    // The member may just be back from connecting one.
    refetchOnMount: 'always',
    service: credentials,
  });

  const items = drafts.flatMap((draft) => {
    const post = saved.data?.find((item) => item.id === draft.postId);
    return post && readiness.data
      ? [
          {
            channel: resolvePublishChannel(
              post,
              draft.platform,
              readiness.data,
            ),
            draft,
            error: errors[draft.postId],
            post,
            status: resolvePublishStatus(post, Date.now()),
          },
        ]
      : [];
  });

  /** Without a date the post goes out now. */
  const send = async (postId: string, scheduledAt?: string) => {
    const item = items.find(({ post }) => post.id === postId);
    if (isRunning.current || !item?.channel.credentialId) return;
    const { channel, post } = item;
    isRunning.current = true;
    setBusyPostId(postId);
    setErrors(({ [postId]: _cleared, ...rest }) => rest);
    const fail = (message: string) =>
      setErrors((current) => ({ ...current, [postId]: message }));
    try {
      if (!post.credentialId)
        await (await getPosts()).patch(postId, {
          credentialId: channel.credentialId,
        });
      const service = await getReleases();
      const { id: groupId } = await service.ensureFromPost(postId);
      const release = scheduledAt
        ? await service.scheduleTarget(groupId, postId, scheduledAt)
        : await service.publishTargetNow(
            groupId,
            postId,
            needsScheduleRecovery(post, Date.now())
              ? {
                  scheduledDate: post.scheduledDate
                    ? new Date(post.scheduledDate).toISOString()
                    : null,
                  state: post.targetExecutionState,
                }
              : undefined,
          );
      const target = release.targets?.find(({ id }) => id === postId);
      if (target?.error) fail(target.error.message);
    } catch (error) {
      logger.error('Failed to publish from onboarding', error);
      fail(getJsonApiErrorMessage(error, t('requestFailed')));
    } finally {
      await saved.refetch();
      isRunning.current = false;
      setBusyPostId(null);
    }
  };

  return {
    busyPostId,
    hasLoadError: saved.isError || readiness.isError,
    isLoading: saved.isLoading || readiness.isLoading,
    items,
    onReload: () => {
      void saved.refetch();
      void readiness.refetch();
    },
    send,
  };
}
