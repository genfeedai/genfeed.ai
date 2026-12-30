import type {
  AgentThreadUiActionState,
  AgentUiAction,
  AgentUiActionOf,
} from '@genfeedai/contracts/interfaces';
import {
  getAgentUiActionStateKey,
  readAgentMutationApprovalData,
} from '@genfeedai/contracts/interfaces';
import { type ReactNode, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { ActionButton } from '@/components/ActionButton';
import { InlineNotice } from '@/components/InlineNotice';
import { MediaPreview } from '@/components/MediaPreview';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { threadWebLink } from '@/constants/web-links';
import { useAsyncItem } from '@/hooks/use-async-data';
import { useGeneratedAsset } from '@/hooks/use-generated-asset';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { fetchImageQuote } from '@/services/api/generation-quote';
import { type CardMedia, readCard } from '@/utils/card-content';
import { imageRequest, publishRequest } from '@/utils/card-requests';
import { formatDay, formatTime } from '@/utils/format-date';

interface CardProps<TCard extends AgentUiAction = AgentUiAction> {
  card: TCard;
  isBusy: boolean;
  onPress: (action: string, payload: Record<string, unknown>) => void;
  onSay: (prompt: string) => void;
  stateOf: (
    action: string,
    sourceId: string,
  ) => AgentThreadUiActionState['status'] | undefined;
  threadId: string;
}

/** True for an unreadable time too. */
const hasPassed = (time: number) => !(time > Date.now());

function CardFrame({
  children,
  title,
}: {
  children: ReactNode;
  title?: string;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  return (
    <View style={styles.card}>
      {title ? (
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

function WebLink({ label, threadId }: { label: string; threadId: string }) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL(threadWebLink(threadId))}
    >
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

function Rows({
  rows,
}: {
  rows: { detail?: string; id: string; title: string }[];
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  return rows.map(({ detail, id, title }) => (
    <View key={id} style={{ gap: 2 }}>
      <Text selectable style={[styles.body, { fontWeight: '600' }]}>
        {title}
      </Text>
      {detail ? (
        <Text selectable style={styles.meta}>
          {detail}
        </Text>
      ) : null}
    </View>
  ));
}

function PendingMedia({
  assetId,
  kind,
}: {
  assetId: string;
  kind: CardMedia['kind'];
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { data, error } = useGeneratedAsset(assetId);
  if (data) return <MediaPreview kind={kind} url={data} />;
  return (
    <Text accessibilityLiveRegion="polite" style={styles.meta}>
      {error?.message ?? `Making the ${kind}…`}
    </Text>
  );
}

function Media({ media }: { media: CardMedia[] }) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  return media.map(({ assetId, kind, label, url }) => (
    <View key={assetId ?? url} style={{ gap: 6 }}>
      {label ? <Text style={styles.meta}>{label}</Text> : null}
      {assetId ? (
        <PendingMedia assetId={assetId} kind={kind} />
      ) : (
        <MediaPreview kind={kind} url={url ?? null} />
      )}
    </View>
  ));
}

/** Something the agent wants to do, and waits to be allowed. */
function ApprovalCard({
  card,
  isBusy,
  onPress,
  stateOf,
  threadId,
}: CardProps<AgentUiActionOf<'mutation_approval_card'>>) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const approval = readAgentMutationApprovalData(card.data);
  const [isExpired, setIsExpired] = useState(() =>
    hasPassed(Date.parse(approval?.expiresAt ?? '')),
  );
  if (!approval) {
    return (
      <CardFrame title={card.title}>
        <WebLink label="Review on the web" threadId={threadId} />
      </CardFrame>
    );
  }

  const { approvalId, sourceActionId } = approval;
  const payload = { approvalId, sourceActionId };
  const expiresAt = Date.parse(approval.expiresAt);
  const status =
    approval.status !== 'pending'
      ? approval.status
      : stateOf('confirm_mutation', sourceActionId) === 'completed'
        ? 'approved'
        : stateOf('decline_mutation', sourceActionId) === 'completed'
          ? 'declined'
          : 'pending';

  function decide(action: 'confirm_mutation' | 'decline_mutation') {
    // It may have expired while the card was open.
    if (hasPassed(expiresAt)) setIsExpired(true);
    else onPress(action, payload);
  }

  return (
    <CardFrame title={approval.summary}>
      {approval.publishNotice ? (
        <InlineNotice message={approval.publishNotice} />
      ) : null}
      {approval.postPreviews?.map((post, index) => (
        <View
          key={`${post.platform}:${post.credentialId ?? index}`}
          style={{ gap: 8 }}
        >
          <Text style={[styles.meta, { textTransform: 'capitalize' }]}>
            {post.platform}
          </Text>
          <Text selectable style={styles.body}>
            {post.caption}
          </Text>
          {post.mediaUrls.map((url) => (
            <MediaPreview key={url} url={url} />
          ))}
        </View>
      ))}
      {approval.items.map(({ label, value }) => (
        <View key={`${label}:${value}`} style={{ gap: 2 }}>
          <Text style={styles.meta}>{label}</Text>
          <Text selectable style={styles.body}>
            {value}
          </Text>
        </View>
      ))}
      {status !== 'pending' ? (
        approval.executionStatus === 'failed' ? (
          <InlineNotice
            message={approval.error || 'This was approved, but it failed.'}
            tone="error"
          />
        ) : (
          <Text style={styles.meta}>
            {status === 'approved' ? 'Approved' : 'Declined'}
          </Text>
        )
      ) : isExpired ? (
        <>
          <InlineNotice message="This approval has expired." />
          <ActionButton
            isDisabled={isBusy}
            label="Prepare again"
            onPress={() => onPress('reprepare_mutation', payload)}
          />
        </>
      ) : (
        <View style={styles.actions}>
          <ActionButton
            isDisabled={isBusy}
            label="Decline"
            onPress={() => decide('decline_mutation')}
            variant="secondary"
          />
          <ActionButton
            isDisabled={isBusy}
            label="Approve"
            onPress={() => decide('confirm_mutation')}
          />
        </View>
      )}
    </CardFrame>
  );
}

/** A post that is ready to go out, now or at its time. */
function PublishCard({
  card,
  isBusy,
  onPress,
  stateOf,
  threadId,
}: CardProps<AgentUiActionOf<'publish_post_card'>>) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  const request = publishRequest(card, checkedAt);
  const isSent = stateOf('confirm_publish_post', card.id) === 'completed';
  const targets = (card.targets ?? []).filter(
    ({ isSelected }) => isSelected !== false,
  );

  function publish() {
    // The time may have passed while the card was open.
    const now = Date.now();
    const current = publishRequest(card, now);
    if (current) onPress('confirm_publish_post', current);
    else setCheckedAt(now);
  }

  return (
    <CardFrame title={card.title}>
      {targets.map((target) => (
        <View key={target.id} style={{ gap: 4 }}>
          <Text style={styles.meta}>{target.label}</Text>
          <Text selectable style={styles.body}>
            {target.caption?.trim() || card.textContent}
          </Text>
          {target.blockers.map(({ code, message }) => (
            <Text key={code} style={styles.errorText}>
              {message}
            </Text>
          ))}
        </View>
      ))}
      <Text style={styles.meta}>
        {card.scheduledAt
          ? `${formatDay(card.scheduledAt)}, ${formatTime(card.scheduledAt)}`
          : 'Goes out as soon as you publish it'}
      </Text>
      {isSent ? (
        <Text style={styles.meta}>
          {card.scheduledAt ? 'Scheduled' : 'Sent to publish'}
        </Text>
      ) : request ? (
        <ActionButton
          isDisabled={isBusy}
          label={card.scheduledAt ? 'Schedule' : 'Publish now'}
          onPress={publish}
        />
      ) : null}
      {isSent ? null : (
        <WebLink
          label={request ? 'Edit on the web' : 'Finish it on the web'}
          threadId={threadId}
        />
      )}
    </CardFrame>
  );
}

function GenerateButton({
  card,
  image,
  isBusy,
  onPress,
}: Pick<
  CardProps<AgentUiActionOf<'generation_action_card'>>,
  'card' | 'isBusy' | 'onPress'
> & { image: NonNullable<ReturnType<typeof imageRequest>> }) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const {
    data: quote,
    error,
    isLoading,
    refetch,
  } = useAsyncItem(fetchImageQuote, JSON.stringify(image), 'price');
  if (error) {
    return (
      <>
        <Text style={styles.errorText}>{error.message}</Text>
        <ActionButton label="Try again" onPress={() => void refetch()} />
      </>
    );
  }
  return (
    <ActionButton
      isDisabled={isBusy || !quote}
      isLoading={isLoading}
      label={quote ? `Generate for ${quote.credits} credits` : 'Generate'}
      onPress={() => {
        if (!quote) return;
        onPress('confirm_generate_media', {
          ...image,
          generationType: 'image',
          model: quote.model,
          sourceActionId: card.id,
        });
      }}
    />
  );
}

/** Media the agent wants to make. The price is shown before anything runs. */
function GenerationCard({
  card,
  isBusy,
  onPress,
  stateOf,
  threadId,
}: CardProps<AgentUiActionOf<'generation_action_card'>>) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const image = imageRequest(card);
  const decision =
    card.data?.decision === 'approved' ||
    stateOf('confirm_generate_media', card.id) === 'completed'
      ? 'Approved'
      : card.data?.decision === 'declined' ||
          stateOf('decline_generate_media', card.id) === 'completed'
        ? 'Declined'
        : null;

  return (
    <CardFrame title={card.title}>
      {card.generationParams?.prompt ? (
        <Text selectable style={styles.body}>
          {card.generationParams.prompt}
        </Text>
      ) : null}
      {decision ? (
        <Text style={styles.meta}>{decision}</Text>
      ) : (
        <>
          {image ? (
            <GenerateButton
              card={card}
              image={image}
              isBusy={isBusy}
              onPress={onPress}
            />
          ) : null}
          <ActionButton
            isDisabled={isBusy}
            label="Decline"
            onPress={() =>
              onPress('decline_generate_media', { sourceActionId: card.id })
            }
            variant="secondary"
          />
          <WebLink
            label={image ? 'Change it on the web' : 'Generate it on the web'}
            threadId={threadId}
          />
        </>
      )}
    </CardFrame>
  );
}

/** Results and suggestions. What the app cannot show opens on the web. */
function ResultCard({ card, isBusy, onSay, threadId }: CardProps) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { isComplete, media, prompts, rows, texts, title } = readCard(card);
  return (
    <CardFrame title={title}>
      {texts.map((text) => (
        <Text key={text} selectable style={styles.body}>
          {text}
        </Text>
      ))}
      <Media media={media} />
      <Rows rows={rows} />
      {prompts.map(({ label, prompt }, index) => (
        <ActionButton
          isDisabled={isBusy}
          key={`${label}:${prompt}`}
          label={label}
          onPress={() => onSay(prompt)}
          variant={index === 0 ? 'primary' : 'secondary'}
        />
      ))}
      {isComplete ? null : (
        <WebLink label="Open on the web" threadId={threadId} />
      )}
    </CardFrame>
  );
}

function AgentCard(props: CardProps) {
  const { card } = props;
  switch (card.type) {
    case 'mutation_approval_card':
      return <ApprovalCard {...props} card={card} />;
    case 'publish_post_card':
      return <PublishCard {...props} card={card} />;
    case 'generation_action_card':
      return <GenerationCard {...props} card={card} />;
    default:
      return <ResultCard {...props} />;
  }
}

/** The cards of one reply. */
export function AgentCards({
  cards,
  states,
  ...props
}: Omit<CardProps, 'card' | 'stateOf'> & {
  cards: AgentUiAction[];
  states: Record<string, AgentThreadUiActionState>;
}) {
  // A summary beside the result itself says the same thing twice.
  const hasResult = cards.some(
    ({ type }) => type === 'content_preview_card' || type === 'versions_card',
  );
  const shown = cards.filter(
    ({ type }) => !hasResult || type !== 'completion_summary_card',
  );
  return shown.map((card) => (
    <AgentCard
      {...props}
      card={card}
      key={card.id}
      stateOf={(action, sourceId) =>
        states[getAgentUiActionStateKey(action, sourceId)]?.status
      }
    />
  ));
}
