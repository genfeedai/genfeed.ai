import type {
  IScheduledReleaseBatchReview,
  ReviewInboxDecision,
} from '@genfeedai/contracts/interfaces';
import { postPlatformLabel } from '@genfeedai/helpers/content/public-post.helper';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { ActionButton } from '@/components/ActionButton';
import { InlineNotice } from '@/components/InlineNotice';
import { MediaPreview } from '@/components/MediaPreview';
import { ErrorScreen, LoadingScreen } from '@/components/ScreenStates';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { useReviewBatch } from '@/hooks/use-review-inbox';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { formatDay, formatTime } from '@/utils/format-date';
import { recoverableErrorCopy } from '@/utils/request-error';

type BatchPost = IScheduledReleaseBatchReview['posts'][number];
type BatchChannel = Pick<
  BatchPost,
  'accountHandle' | 'accountLabel' | 'platform' | 'scheduledAt' | 'text'
>;

const STATUS_COPY: Record<IScheduledReleaseBatchReview['status'], string> = {
  declined: 'This batch was declined.',
  expired: 'This batch expired before anyone approved it.',
  partially_scheduled: 'Some posts were scheduled. The rest need attention.',
  pending: 'Waiting for your approval.',
  scheduled: 'These posts are scheduled.',
  scheduling: 'These posts are being scheduled.',
};

function ChannelText({ channel }: { channel: BatchChannel }) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const account = channel.accountHandle || channel.accountLabel;

  return (
    <View>
      <Text style={styles.meta}>
        {[postPlatformLabel(channel.platform) ?? channel.platform, account]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      {channel.scheduledAt ? (
        <Text style={styles.meta}>
          {formatDay(channel.scheduledAt)}, {formatTime(channel.scheduledAt)}
        </Text>
      ) : null}
      <Text style={styles.body}>
        {stripHtmlToPlainText(channel.text ?? '')}
      </Text>
    </View>
  );
}

interface BatchPostCardProps {
  isEditable: boolean;
  isExcluded: boolean;
  onToggle: () => void;
  position: number;
  post: BatchPost;
}

function BatchPostCard({
  isEditable,
  isExcluded,
  onToggle,
  position,
  post,
}: BatchPostCardProps) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const channels: BatchChannel[] = post.channels?.length
    ? post.channels
    : [post];

  return (
    <View style={[styles.card, isExcluded && styles.cardRemoved]}>
      <Text style={styles.title}>{post.title || `Post ${position}`}</Text>
      {post.media.map((media) => (
        <MediaPreview kind={media.kind} key={media.assetId} url={media.url} />
      ))}
      {channels.map((channel) => (
        <ChannelText
          channel={channel}
          key={`${channel.platform}:${channel.accountHandle ?? channel.accountLabel}`}
        />
      ))}
      {post.error ? <Text style={styles.errorText}>{post.error}</Text> : null}
      {isExcluded ? <Text style={styles.meta}>Removed</Text> : null}
      {isEditable ? (
        <ActionButton
          accessibilityLabel={`${isExcluded ? 'Keep' : 'Remove'} post ${position}`}
          label={isExcluded ? 'Keep this post' : 'Remove this post'}
          onPress={onToggle}
          variant="secondary"
        />
      ) : null}
    </View>
  );
}

function BatchReviewContent({ approvalId }: { approvalId: string }) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const router = useRouter();
  const {
    batch,
    decide,
    decisionError,
    error,
    isLoading,
    isSubmitting,
    refetch,
  } = useReviewBatch(approvalId);
  const [excludedIndexes, setExcludedIndexes] = useState<number[]>([]);
  useRefreshOnFocus(() => void refetch());

  if (!batch) {
    if (isLoading) {
      return <LoadingScreen message="Loading posts..." />;
    }

    const copy = recoverableErrorCopy(
      error ?? new Error('This batch could not be read.'),
    );
    return (
      <ErrorScreen
        message={copy.message}
        onRetry={() => void refetch()}
        subMessage={copy.subMessage}
      />
    );
  }

  const isPending = batch.status === 'pending';
  const keptCount = batch.posts.length - excludedIndexes.length;
  const problem = decisionError ?? error;

  const toggle = (index: number) =>
    setExcludedIndexes((current) =>
      current.includes(index)
        ? current.filter((value) => value !== index)
        : [...current, index],
    );

  const submit = async (decision: ReviewInboxDecision) => {
    const result = await decide(
      decision,
      decision === 'approve' ? excludedIndexes : [],
    );
    if (!result) {
      return;
    }

    if (result.scheduled) {
      const { created, failed } = result.scheduled;
      Alert.alert(
        failed > 0 ? 'Some posts were not scheduled' : 'Posts scheduled',
        failed > 0
          ? `${created} scheduled, ${failed} failed.`
          : `${created} scheduled.`,
      );
    }
    router.dismissTo('/review');
  };

  const confirm = (decision: ReviewInboxDecision) => {
    const isApproval = decision === 'approve';
    Alert.alert(
      isApproval ? `Schedule ${keptCount} posts?` : 'Decline this batch?',
      isApproval
        ? 'They will be published at the times shown.'
        : 'None of these posts will be scheduled.',
      [
        { style: 'cancel', text: 'Cancel' },
        {
          onPress: () => void submit(decision),
          style: isApproval ? 'default' : 'destructive',
          text: isApproval ? 'Schedule' : 'Decline',
        },
      ],
    );
  };

  return (
    <ScrollView
      contentContainerStyle={styles.contentContainer}
      style={styles.container}
    >
      <Text style={styles.meta}>
        {STATUS_COPY[batch.status]} Times are in your phone's time zone.
      </Text>
      {problem ? <InlineNotice message={problem.message} tone="error" /> : null}
      {batch.posts.map((post, position) => (
        <BatchPostCard
          isEditable={isPending && !isSubmitting}
          isExcluded={post.isRemoved || excludedIndexes.includes(post.index)}
          key={post.index}
          onToggle={() => toggle(post.index)}
          position={position + 1}
          post={post}
        />
      ))}
      {isPending ? (
        <View style={styles.actions}>
          <ActionButton
            isDisabled={isSubmitting}
            label="Decline all"
            onPress={() => confirm('reject')}
            variant="danger"
          />
          <ActionButton
            isDisabled={keptCount === 0}
            isLoading={isSubmitting}
            label={`Schedule ${keptCount}`}
            onPress={() => confirm('approve')}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

export default function BatchReview() {
  const params = useLocalSearchParams<{ approvalId: string | string[] }>();
  const approvalId = Array.isArray(params.approvalId)
    ? params.approvalId[0]
    : params.approvalId;

  if (!approvalId) {
    return (
      <ErrorScreen message="Not found" subMessage="That batch was not found." />
    );
  }

  return <BatchReviewContent approvalId={approvalId} />;
}
