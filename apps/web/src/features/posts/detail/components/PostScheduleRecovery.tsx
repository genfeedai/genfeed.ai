'use client';

import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
  IngredientCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { TIKTOK_SETTINGS_REJECTED_CODE } from '@genfeedai/contracts/interfaces';
import {
  isLegacyTikTokPrivacyRefusal,
  publishRecovery,
} from '@helpers/publisher/publish-recovery.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { PostsService } from '@services/content/posts.service';
import { CredentialsService } from '@services/organization/credentials.service';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { useFormatter, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

const posts = (token: string) => PostsService.getInstance(token);
/** Stopped before the channel was called, so the same post can take a new time. */
const RESCHEDULABLE_CODES = new Set([
  'publish_validation_failed',
  'schedule_missed',
  TIKTOK_SETTINGS_REJECTED_CODE,
]);
const credentials = (token: string) => CredentialsService.getInstance(token);

interface PostScheduleRecoveryProps {
  post: IPost;
  isFuture: boolean;
  onOpenDraft: (id: string) => void;
  onDelete: () => void;
  onPublish?: () => void;
  isPublishing?: boolean;
}

export default function PostScheduleRecovery({
  post,
  isFuture,
  onDelete,
  onOpenDraft,
  onPublish,
  isPublishing,
}: PostScheduleRecoveryProps) {
  const t = useTranslations('pages.posts.detail.needsYou');
  const format = useFormatter();
  const getPosts = useAuthedService(posts);
  const started = useRef(false);
  const [creating, setCreating] = useState(false);
  const [creationFailed, setCreationFailed] = useState(false);
  const credentialId = post.credentialId ?? '';
  const videos = (post.ingredients ?? [])
    .filter((asset) => asset.category === IngredientCategory.VIDEO)
    .map((asset) => asset.id);
  const quote = useAuthedQuery({
    queryKey: [
      'post-recovery-price',
      post.brandId,
      post.id,
      credentialId,
      post.updatedAt,
    ],
    service: posts,
    queryFn: (service, signal) => service.quoteRecovery(post.id, signal),
    refetchOnMount: 'always',
    retry: false,
  });
  const checks = useAuthedQuery({
    queryKey: ['channel-video', credentialId, 'post-recovery', ...videos],
    enabled: !!credentialId && videos.length > 0,
    service: credentials,
    queryFn: (service, signal) =>
      Promise.all(
        videos.map((id) =>
          service.getVideoConversion(credentialId, id, signal),
        ),
      ),
    refetchInterval: ({ state }) =>
      state.data?.some((item) => item.conversion?.state === 'processing')
        ? 5000
        : false,
  });
  const credits = quote.data?.credits;
  const draft = async () => {
    if (
      started.current ||
      quote.isFetching ||
      !quote.data?.version ||
      credits === undefined ||
      quote.isError
    )
      return;
    started.current = true;
    setCreating(true);
    setCreationFailed(false);
    try {
      const service = await getPosts();
      const created = await service.recoverDraft(post.id, {
        credits,
        version: quote.data.version,
      });
      onOpenDraft(created.id);
    } catch {
      setCreationFailed(true);
      await quote.refetch();
      started.current = false;
      setCreating(false);
    }
  };

  const channel = formatPlatformLabel(post.platform) ?? post.platform ?? '';
  const due = post.scheduledDate
    ? format.dateTime(new Date(post.scheduledDate), {
        day: 'numeric',
        month: 'long',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      })
    : null;
  const fix = publishRecovery(post.targetError);
  const reason =
    post.targetError?.message?.trim() ||
    (post.isConvertingVideo ? t('waitingForCopy') : t('unconfirmed'));
  const heldRules =
    post.targetError?.code === 'publish_validation_failed'
      ? (post.policyViolations ?? [])
          .filter(({ rule }) => rule !== 'guardrail')
          .map(({ detail }) => detail.trim())
          .filter(Boolean)
      : [];
  const canReschedule =
    post.targetExecutionState === TargetExecutionState.FAILED &&
    (RESCHEDULABLE_CODES.has(post.targetError?.code ?? '') ||
      isLegacyTikTokPrivacyRefusal(post.targetError));
  const problems =
    checks.data?.filter(
      (item) =>
        item.conversion?.state !== 'ready' &&
        (item.diagnostics.length > 0 || item.conversion?.state === 'failed'),
    ) ?? [];
  const waiting = checks.data?.some(
    (item) => item.conversion?.state === 'processing',
  );
  const canPost =
    !!onPublish &&
    !fix &&
    !waiting &&
    !checks.isError &&
    (!videos.length ||
      (!!checks.data && problems.every((item) => item.isConvertible)));
  return (
    <Alert
      variant="warning"
      className="[&_[data-slot=alert-actions-slot]]:w-full"
    >
      <AlertTitle>
        {t(isFuture ? 'stoppedTitle' : 'missedTitle', { channel })}
      </AlertTitle>
      <AlertDescription className="break-words">
        {due
          ? `${t(isFuture ? 'scheduledFor' : 'wasDue', { date: due })} `
          : null}
        {reason}
        {heldRules.length > 0 ? <p>{heldRules.join(' ')}</p> : null}
        {canReschedule ? <p>{t('keepPost')}</p> : null}
        {fix ? <p>{t(fix)}</p> : null}
        {waiting && !post.isConvertingVideo ? (
          <p>{t('waitingForCopy')}</p>
        ) : null}
        {checks.isError ? <p>{t('checkError')}</p> : null}
        {quote.isError ? <p>{t('priceError')}</p> : null}
        {creationFailed ? <p>{t('draftError')}</p> : null}
      </AlertDescription>
      <AlertActions>
        {canPost ? (
          <Button
            type="button"
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            isDisabled={isPublishing || creating}
            label={t(problems.length ? 'convertAndPost' : 'postNow')}
            onClick={onPublish}
          />
        ) : null}
        <Button
          type="button"
          size={ButtonSize.SM}
          variant={canPost ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT}
          isLoading={creating}
          isDisabled={
            quote.isFetching ||
            credits === undefined ||
            !quote.data?.version ||
            creating ||
            isPublishing ||
            quote.isError
          }
          label={
            credits === undefined
              ? t('makeDraft')
              : t('pricedDraft', { credits })
          }
          onClick={() => void draft()}
        />
        <Button
          type="button"
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          isDisabled={creating || isPublishing}
          label={t('deletePost')}
          onClick={onDelete}
        />
      </AlertActions>
    </Alert>
  );
}
