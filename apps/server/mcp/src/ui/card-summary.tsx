import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  DescriptionProps,
  IconActionProps,
  PreviewBridge,
  SummaryCardProps,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { BriefComposer } from '@mcp/ui/card-composer';
import { FollowUpFeedback, MetricList, StatusText } from '@mcp/ui/card-parts';
import { CardActionButtons, FactList, IssueList } from '@mcp/ui/card-sections';
import { record, safeUrl, trustedAvatarUrl } from '@mcp/ui/card-urls';
import Card from '@ui/card/Card';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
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
    avatarUrl: trustedAvatarUrl(item.account.avatarUrl, bridge.origins),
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
          src={trustedAvatarUrl(item.avatarUrl, bridge.origins)}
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
export function SummaryCard({
  item,
  bridge,
  isActionPending,
  isSelected,
  followUpState,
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
    (fact) => !hasIdentity || fact.label !== 'Handle',
  );
  const metrics = item.metrics ?? [];
  const statusNode = resolvedDecision ? (
    <StatusText
      status={resolvedDecision === 'approve' ? 'approved' : 'rejected'}
      label={resolvedDecision === 'approve' ? 'Approved' : 'Declined'}
    />
  ) : item.status ? (
    <StatusText status={item.status} />
  ) : null;
  const actions = item.actions && !resolvedDecision ? item.actions : [];
  const issues = item.issues ?? [];
  return (
    <article className="content-card min-w-0">
      <Card
        data-testid="preview-card"
        className="h-full"
        bodyClassName="h-full"
      >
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
        {item.description && (
          <Description content={item.description} bridge={bridge} />
        )}
        {item.composer && !resolvedDecision ? (
          <BriefComposer
            composer={item.composer}
            followUpState={followUpState}
            isActionPending={isActionPending}
            onAction={onAction}
          />
        ) : null}
        <IssueList issues={issues} />
        {metrics.length ? <MetricList metrics={metrics} /> : null}
        <FactList facts={facts} origins={bridge.origins} />
        {when && (
          <Text size="xs" color="muted">
            {when}
          </Text>
        )}
        <CardActionButtons
          actions={actions}
          followUpState={followUpState}
          isActionPending={isActionPending}
          isSelected={isSelected}
          onAction={onAction}
          title={item.title}
        />
        <FollowUpFeedback state={followUpState} />
      </Card>
    </article>
  );
}
