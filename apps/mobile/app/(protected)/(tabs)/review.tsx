import type {
  IReviewInboxItem,
  ReviewInboxDecision,
} from '@genfeedai/contracts/interfaces';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';
import { useRouter } from 'expo-router';
import { Alert, RefreshControl, ScrollView, Text, View } from 'react-native';
import { ActionButton } from '@/components/ActionButton';
import { InlineNotice } from '@/components/InlineNotice';
import { MediaPreview } from '@/components/MediaPreview';
import {
  EmptyState,
  ErrorScreen,
  LoadingScreen,
} from '@/components/ScreenStates';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { useReviewInbox } from '@/hooks/use-review-inbox';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { formatDay, formatTime } from '@/utils/format-date';
import { recoverableErrorCopy } from '@/utils/request-error';

function formatMoment(value: string): string {
  return `${formatDay(value)}, ${formatTime(value)}`;
}

interface ReviewCardProps {
  isBusy: boolean;
  isPending: boolean;
  item: IReviewInboxItem;
  onDecide: (item: IReviewInboxItem, decision: ReviewInboxDecision) => void;
  onOpenBatch: (approvalId: string) => void;
}

function ReviewActions({
  isBusy,
  isPending,
  item,
  onDecide,
  onOpenBatch,
}: ReviewCardProps) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { approvalId } = item;

  if (item.question) {
    return (
      <Text style={styles.meta}>Answer this question on the web app.</Text>
    );
  }

  if (item.batchCount && approvalId) {
    return (
      <ActionButton
        isDisabled={isBusy}
        label={`Review ${item.batchCount} posts`}
        onPress={() => onOpenBatch(approvalId)}
      />
    );
  }

  return (
    <View style={styles.actions}>
      <ActionButton
        accessibilityLabel={`Reject ${item.actionTitle}`}
        isDisabled={isBusy || !item.isResolvable}
        label="Reject"
        onPress={() => onDecide(item, 'reject')}
        variant="danger"
      />
      <ActionButton
        accessibilityLabel={`Approve ${item.actionTitle}`}
        isDisabled={isBusy || !item.isResolvable}
        isLoading={isPending}
        label="Approve"
        onPress={() => onDecide(item, 'approve')}
      />
    </View>
  );
}

function ReviewCard(props: ReviewCardProps) {
  const { item } = props;
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const caption = stripHtmlToPlainText(item.preview?.caption ?? '');
  const context = [item.brandLabel, item.requestedByLabel, item.sourceLabel]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{item.actionTitle}</Text>
      {context ? <Text style={styles.meta}>{context}</Text> : null}
      {item.actionSummary ? (
        <Text style={styles.body}>{item.actionSummary}</Text>
      ) : null}
      {item.actionDetails ? (
        <Text style={styles.body}>{item.actionDetails}</Text>
      ) : null}
      {item.question ? (
        <Text style={styles.body}>{item.question.prompt}</Text>
      ) : null}
      <MediaPreview url={item.preview?.mediaUrl ?? null} />
      {caption ? <Text style={styles.body}>{caption}</Text> : null}
      {item.reasons.map((reason) => (
        <Text key={reason.code} style={styles.errorText}>
          {reason.message}
        </Text>
      ))}
      {item.estimatedCredits ? (
        <Text style={styles.meta}>
          Uses about {item.estimatedCredits} credits
        </Text>
      ) : null}
      {item.expiresAt ? (
        <Text style={styles.meta}>Expires {formatMoment(item.expiresAt)}</Text>
      ) : null}
      <ReviewActions {...props} />
    </View>
  );
}

export default function Review() {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const router = useRouter();
  const {
    decide,
    decisionError,
    error,
    isLoading,
    isRefreshing,
    items,
    pendingItemId,
    refresh,
  } = useReviewInbox();
  useRefreshOnFocus(() => void refresh());

  const confirmDecision = (
    item: IReviewInboxItem,
    decision: ReviewInboxDecision,
  ) => {
    const isApproval = decision === 'approve';
    Alert.alert(
      isApproval ? 'Approve this?' : 'Reject this?',
      isApproval
        ? `"${item.actionTitle}" will go ahead now.`
        : `"${item.actionTitle}" will be stopped.`,
      [
        { style: 'cancel', text: 'Cancel' },
        {
          onPress: () => void decide(item.id, decision),
          style: isApproval ? 'default' : 'destructive',
          text: isApproval ? 'Approve' : 'Reject',
        },
      ],
    );
  };

  if (isLoading) {
    return <LoadingScreen message="Loading reviews..." />;
  }

  if (error && items.length === 0) {
    const copy = recoverableErrorCopy(error);
    return (
      <ErrorScreen
        message={copy.message}
        onRetry={() => void refresh()}
        subMessage={copy.subMessage}
      />
    );
  }

  const problem = decisionError ?? error;

  return (
    <ScrollView
      contentContainerStyle={styles.contentContainer}
      refreshControl={
        <RefreshControl
          onRefresh={() => void refresh()}
          refreshing={isRefreshing}
        />
      }
      style={styles.container}
    >
      {problem ? <InlineNotice message={problem.message} tone="error" /> : null}
      {items.length === 0 ? (
        <EmptyState
          message="Content that needs your approval will show up here."
          title="Nothing to review"
        />
      ) : null}
      {items.map((item) => (
        <ReviewCard
          isBusy={pendingItemId !== null}
          isPending={pendingItemId === item.id}
          item={item}
          key={item.id}
          onDecide={confirmDecision}
          onOpenBatch={(approvalId) => router.push(`/batch/${approvalId}`)}
        />
      ))}
    </ScrollView>
  );
}
