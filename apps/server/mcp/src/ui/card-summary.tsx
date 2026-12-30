import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import type {
  McpCard,
  McpCardFact,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  DescriptionProps,
  IconActionProps,
  PreviewBridge,
  SummaryCardProps,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { WORKFLOW_REVIEW_PREFIX } from '@mcp/ui/card-approval-proof';
import { BriefComposer } from '@mcp/ui/card-composer';
import {
  GENERATION_FACT_LABELS,
  GenerationSummary,
} from '@mcp/ui/card-generation';
import {
  FactValue,
  FollowUpFeedback,
  followUpLabel,
  isFollowUpLocked,
  MetricList,
  StatusText,
} from '@mcp/ui/card-parts';
import { PostList } from '@mcp/ui/card-post-list';
import { ReplyHint, useReplyMode } from '@mcp/ui/card-replies';
import { StoryboardReview } from '@mcp/ui/card-storyboard-review';
import { replyFor } from '@mcp/ui/card-tool-calls';
import { record, safeUrl, trustedImageUrl } from '@mcp/ui/card-urls';
import { rereadPosts } from '@mcp/ui/use-card-media';
import Card from '@ui/card/Card';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { Badge } from '@ui/primitives/badge';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { ExternalLink } from 'lucide-react';

export const LEADING_AT_SIGN_PATTERN = /^@/;
function openExternal(bridge: PreviewBridge, url: string) {
  bridge
    .request('ui/open-link', { url })
    .then((result) => {
      if (record(result).isError) throw new Error('blocked');
    })
    .catch(() =>
      bridge.notify(
        'The host could not open the link. Copy the link address to open it in your browser.',
      ),
    );
}
/** A card's header control: an icon that opens a link or runs an action. */
export function IconAction({
  label,
  icon,
  url,
  bridge,
  onClick,
}: IconActionProps) {
  return url ? (
    <Button
      asChild
      size={ButtonSize.ICON}
      variant={ButtonVariant.GHOST}
      withWrapper={false}
      ariaLabel={label}
      className="size-8 shrink-0"
    >
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => {
          event.preventDefault();
          openExternal(bridge, url);
        }}
      >
        {icon}
      </a>
    </Button>
  ) : (
    <Button
      size={ButtonSize.ICON}
      variant={ButtonVariant.GHOST}
      withWrapper={false}
      ariaLabel={label}
      className="size-8 shrink-0"
      onClick={(event) => onClick?.(event.currentTarget)}
    >
      {icon}
    </Button>
  );
}
export function Description({ content, bridge }: DescriptionProps) {
  if (!content) return null;
  const paragraph = (
    <Text
      as="p"
      size="sm"
      className="description whitespace-pre-wrap break-words"
    >
      {content}
    </Text>
  );
  return content.length > 500 ? (
    <>
      <Text
        as="p"
        size="sm"
        className="description whitespace-pre-wrap break-words"
      >
        {content.slice(0, 280)}…
      </Text>
      <Collapsible onOpenChange={bridge.resize}>
        <CollapsibleTrigger>Read more</CollapsibleTrigger>
        <CollapsibleContent className="max-h-72 overflow-auto">
          {paragraph}
        </CollapsibleContent>
      </Collapsible>
    </>
  ) : (
    paragraph
  );
}
/** What leads a summary card: the account it is about, a brand tile, or its title. */
function SummaryIdentity({
  bridge,
  hasIdentity,
  item,
}: {
  bridge: PreviewBridge;
  hasIdentity: boolean;
  item: McpCard;
}) {
  const account = item.account && {
    ...item.account,
    avatarUrl: trustedImageUrl(item.account.avatarUrl, bridge.origins),
  };
  const handle = item.facts?.find((fact) => fact.label === 'Handle')?.value;
  if (account)
    return (
      <ConnectedAccount
        account={account}
        layout="stacked"
        meta={
          item.title !== formatPlatformLabel(item.platform)
            ? item.title
            : undefined
        }
        size="lg"
      />
    );
  if (hasIdentity)
    return (
      <span className="flex min-w-0 items-center gap-3">
        <BrandAvatar
          name={item.title}
          onLoadingStatusChange={() => bridge.resize()}
          size="lg"
          src={trustedImageUrl(item.avatarUrl, bridge.origins)}
        />
        <span className="min-w-0 leading-tight">
          <Heading as="h2" size="sm" className="truncate">
            {item.title}
          </Heading>
          {handle ? (
            <Text as="p" size="xs" color="muted" className="truncate">
              @{handle.replace(LEADING_AT_SIGN_PATTERN, '')}
            </Text>
          ) : null}
        </span>
      </span>
    );
  return (
    <span className="flex min-w-0 items-center gap-3">
      {item.platform ? (
        <ConnectedAccountAvatar
          account={{ platform: item.platform }}
          size="lg"
        />
      ) : null}
      <Heading as="h2" size="sm" className="min-w-0">
        {item.title}
      </Heading>
    </span>
  );
}
/** A fact's avatars load only from a trusted origin, like every other avatar on a card. */
function withTrustedAvatars(
  fact: McpCardFact,
  origins: readonly string[],
): McpCardFact {
  if (!fact.items) return fact;
  return {
    ...fact,
    items: fact.items.map((item) => ({
      ...item,
      account: item.account && {
        ...item.account,
        avatarUrl: trustedImageUrl(item.account.avatarUrl, origins),
      },
      avatarUrl: trustedImageUrl(item.avatarUrl, origins),
    })),
  };
}
export function SummaryCard({
  renderMedia,
  item,
  bridge,
  isActionPending,
  isSelected,
  followUpState,
  followUps,
  onAction,
  resolvedDecision,
  when,
}: SummaryCardProps) {
  const hasIdentity = Boolean(
    item.actions?.some((action) => action.kind === 'select_brand') ||
      item.avatarUrl ||
      item.hasAvatar,
  );
  const link = safeUrl(item.url);
  const facts = (item.facts || []).filter(
    (fact) =>
      (!hasIdentity || fact.label !== 'Handle') &&
      (!item.generation || !GENERATION_FACT_LABELS.has(fact.label)),
  );
  const metrics = item.metrics ?? [];
  // Scheduling and workflow reviews both use Reject.
  const isReview = Boolean(
    item.actions?.some(
      (action) =>
        action.kind === 'resolve_approval' &&
        (action.decision === 'request_changes' ||
          action.approvalId.startsWith(WORKFLOW_REVIEW_PREFIX)),
    ),
  );
  const statusNode = resolvedDecision ? (
    <StatusText
      status={
        resolvedDecision === 'approve'
          ? 'approved'
          : resolvedDecision === 'request_changes'
            ? 'pending'
            : 'rejected'
      }
      label={
        resolvedDecision === 'approve'
          ? 'Approved'
          : resolvedDecision === 'request_changes'
            ? 'Changes requested'
            : isReview
              ? 'Rejected'
              : 'Declined'
      }
    />
  ) : item.status ? (
    <StatusText status={item.status} />
  ) : null;
  const isReplyMode = useReplyMode();
  const offered = item.actions && !resolvedDecision ? item.actions : [];
  // An approval button calls Genfeed itself, so it works everywhere.
  const actions = isReplyMode
    ? offered.filter((action) => action.kind === 'resolve_approval')
    : offered;
  const replies = isReplyMode
    ? offered
        .filter((action) => action.kind !== 'resolve_approval')
        .map((action) => replyFor(action, item.composer ? '' : item.title))
    : [];
  const issues = item.issues ?? [];
  return (
    <article className="content-card min-w-0">
      <Card
        data-testid="preview-card"
        className="h-full"
        bodyClassName="h-full"
      >
        {item.generation ? (
          <GenerationSummary
            bridge={bridge}
            followUpState={followUpState}
            generation={item.generation}
            isActionPending={isActionPending}
            item={item}
            onAction={onAction}
            renderMedia={renderMedia}
          />
        ) : (
          <div className="flex min-w-0 items-center justify-between gap-3">
            <SummaryIdentity
              bridge={bridge}
              hasIdentity={hasIdentity}
              item={item}
            />
            {statusNode || (link && item.linkLabel) ? (
              <div className="flex shrink-0 items-center gap-1">
                {statusNode}
                {link && item.linkLabel ? (
                  <IconAction
                    bridge={bridge}
                    icon={<ExternalLink aria-hidden="true" />}
                    label={item.linkLabel}
                    url={link}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        )}
        {item.description && !(resolvedDecision && item.isOnlyWhilePending) && (
          <Description content={item.description} bridge={bridge} />
        )}
        {item.media?.map(
          ({ id, kind, url }, index) =>
            url && (
              <div key={id} className="flex flex-col gap-1">
                {renderMedia({
                  ...item,
                  kind,
                  url,
                  title: `Reference ${index + 1}`,
                })}
                <Button
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                  onClick={() => openExternal(bridge, url)}
                >
                  Open reference {index + 1}
                </Button>
              </div>
            ),
        )}
        {item.composer && !resolvedDecision ? (
          <BriefComposer
            composer={item.composer}
            followUpState={followUpState}
            isActionPending={isActionPending}
            onAction={onAction}
          />
        ) : null}
        {issues.length ? (
          <ul className="flex flex-col gap-1.5">
            {issues.map((issue) => (
              <li
                key={`${issue.severity}-${issue.message}`}
                className="flex items-start gap-2 text-sm"
              >
                <Badge
                  aria-hidden="true"
                  isDot
                  variant={
                    issue.severity === 'error' ? 'destructive' : 'warning'
                  }
                  className="mt-1.5"
                />
                <span className="min-w-0 break-words">{issue.message}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {item.storyboard ? (
          <StoryboardReview
            bridge={bridge}
            organization={item.organization}
            storyboard={item.storyboard}
          />
        ) : null}
        {metrics.length ? <MetricList metrics={metrics} /> : null}
        {item.posts?.length ? (
          <PostList
            followUps={followUps}
            isActionPending={isActionPending}
            onAction={onAction}
            origins={bridge.origins}
            posts={item.posts}
            onResize={bridge.resize}
            onReread={item.reread ? () => rereadPosts(bridge, item) : undefined}
            renderLink={(url, label) => (
              <IconAction
                bridge={bridge}
                icon={<ExternalLink aria-hidden="true" />}
                label={label}
                url={url}
              />
            )}
          />
        ) : null}
        {facts.length ? (
          <DefinitionList
            variant="ruled"
            className="facts border-t border-foreground/10"
          >
            {facts.map((fact) => (
              <div
                key={fact.label}
                className="grid items-baseline gap-x-4 gap-y-1.5 py-2 last:pb-0 min-[26rem]:grid-cols-[8.5rem_minmax(0,1fr)]"
              >
                <DefinitionTerm>{fact.label}</DefinitionTerm>
                <DefinitionDetail className="min-w-0 text-sm text-foreground">
                  <FactValue fact={withTrustedAvatars(fact, bridge.origins)} />
                </DefinitionDetail>
              </div>
            ))}
          </DefinitionList>
        ) : null}
        {when && (
          <Text size="xs" color="muted">
            {when}
          </Text>
        )}
        {actions.length ? (
          <div className="flex flex-wrap items-center gap-2">
            {actions.map((action) => {
              const isBrand = action.kind === 'select_brand';
              const isDecline =
                action.kind === 'resolve_approval' &&
                action.decision !== 'approve';
              return (
                // ui-guard-allow:selection-button -- action button showing a state, not a choice group
                <Button
                  key={
                    action.kind === 'select_brand'
                      ? `${action.kind}-${action.brandId}`
                      : action.kind === 'resolve_approval'
                        ? `${action.kind}-${action.approvalId}-${action.decision}`
                        : `${action.kind}-${action.label}`
                  }
                  variant={
                    (isBrand && isSelected) || isDecline
                      ? ButtonVariant.SECONDARY
                      : ButtonVariant.DEFAULT
                  }
                  withWrapper={false}
                  isDisabled={
                    (isBrand && isSelected) ||
                    isActionPending ||
                    (action.kind === 'follow_up'
                      ? isFollowUpLocked(action, followUpState)
                      : Boolean(
                          followUpState && followUpState.status !== 'failed',
                        ))
                  }
                  aria-pressed={
                    action.kind === 'follow_up'
                      ? followUpState?.prompt === action.prompt
                      : undefined
                  }
                  ariaLabel={`${action.label} ${item.title}`}
                  onClick={() => onAction(action)}
                >
                  {isBrand && isSelected
                    ? 'Selected'
                    : followUpLabel(action.label, followUpState)}
                </Button>
              );
            })}
          </div>
        ) : null}
        <ReplyHint
          {...(item.composer ? { lead: 'Or reply:' } : {})}
          replies={replies}
        />
        <FollowUpFeedback state={followUpState} />
      </Card>
    </article>
  );
}
