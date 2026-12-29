import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { buildGenerationEtaSnapshot } from '@helpers/generation-eta.helper';
import type {
  McpCard,
  McpCardAction,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  FactValueProps,
  FollowUpState,
  MetricListProps,
  OrganizationSwitcherProps,
  PendingPreviewProps,
  ReloadPreviewButtonProps,
  StatusBadgeProps,
  StatusCheckLineProps,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { ReplyHint, useReplyMode } from '@mcp/ui/card-replies';
import { replyFor } from '@mcp/ui/card-tool-calls';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import GenerationPlaceholder from '@ui/feedback/generation-placeholder/GenerationPlaceholder';
import ModelLogo from '@ui/models/ModelLogo';
import { Badge } from '@ui/primitives/badge';
import { getBadgeStatus } from '@ui/primitives/badge.status';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import { ColorSwatch } from '@ui/primitives/color-swatch';
import { Progress } from '@ui/primitives/progress';
import { SelectField } from '@ui/primitives/select';
import { Text } from '@ui/typography/text';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { useState } from 'react';

const UNTRACKABLE_NOTICE =
  'Status unavailable. Ask your assistant to check this job.';

/**
 * A media job that has no file yet. An image or video holds its frame with
 * the dotted placeholder and a percentage: the job's own when it reports one,
 * otherwise an estimate from the model's usual duration. Other kinds, and a
 * job nothing can follow, keep the stage line.
 */
export function PendingPreview({
  current,
  isUntrackable,
  waitingNotice,
}: PendingPreviewProps) {
  const [mountedAt] = useState(() => Date.now());
  const stage = current.stage || 'Generating';
  const notice = (
    <Text as="p" size="sm" color="muted" className="notice">
      {isUntrackable ? UNTRACKABLE_NOTICE : waitingNotice}
    </Text>
  );
  const visualKind =
    current.kind === 'image' || current.kind === 'video'
      ? current.kind
      : undefined;
  if (visualKind && (!isUntrackable || current.progress !== undefined)) {
    const createdAt = Date.parse(current.date);
    return (
      <div className="pending flex flex-col gap-3">
        <GenerationPlaceholder
          aspectRatio={visualKind === 'video' ? '16 / 9' : '1 / 1'}
          estimatedDurationMs={
            buildGenerationEtaSnapshot({ type: visualKind })
              ?.estimatedDurationMs
          }
          label={`${visualKind === 'video' ? 'Video' : 'Image'} generation in progress`}
          progress={current.progress}
          startedAt={
            Number.isFinite(createdAt) && createdAt <= mountedAt
              ? createdAt
              : mountedAt
          }
        >
          <Text
            as="p"
            role="status"
            aria-live="polite"
            size="xs"
            color="muted"
            className="rounded-full bg-background/80 px-3 py-1"
          >
            {stage}
          </Text>
        </GenerationPlaceholder>
        {notice}
      </div>
    );
  }
  const isIndeterminate = current.progress === undefined && !isUntrackable;
  return (
    <div className="pending flex flex-col gap-3">
      <Text as="p" role="status" aria-live="polite" size="xs" color="muted">
        {stage}
        {current.progress !== undefined && (
          <span className="ml-2 tabular-nums">{current.progress}%</span>
        )}
      </Text>
      {(!isUntrackable || current.progress !== undefined) && (
        <Progress
          isIndeterminate={isIndeterminate}
          value={current.progress}
          aria-label="Generation progress"
          className={`bar ${isIndeterminate ? 'indeterminate' : ''}`}
        />
      )}
      {notice}
    </div>
  );
}

const STATUS_CHECK_LABELS: Partial<Record<McpCard['kind'], string>> = {
  audio: 'Audio',
  image: 'Image',
  video: 'Video',
};

/**
 * What a check on a running job found, in one line. It is a moment in time,
 * so it neither polls nor holds a preview frame: the job's own card does.
 */
export function StatusCheckLine({
  current,
  onShowPreview,
}: StatusCheckLineProps) {
  const progress =
    current.progress === undefined ? '' : ` · ${current.progress}%`;
  return (
    <div className="flex items-center justify-between gap-3">
      <Text as="p" role="status" size="xs" color="muted">
        {`${STATUS_CHECK_LABELS[current.kind] ?? 'Media'} still generating when checked${progress}`}
      </Text>
      <Button
        size={ButtonSize.SM}
        variant={ButtonVariant.LINK}
        withWrapper={false}
        onClick={onShowPreview}
      >
        Show preview
      </Button>
    </div>
  );
}

/** Asks the host for a fresh link when a preview would not load. */
export function ReloadPreviewButton({
  isReloading,
  onReload,
}: ReloadPreviewButtonProps) {
  if (!onReload) return null;
  return (
    <Button
      size={ButtonSize.SM}
      variant={ButtonVariant.SECONDARY}
      withWrapper={false}
      isDisabled={isReloading}
      onClick={onReload}
    >
      Reload preview
    </Button>
  );
}

export function followUpLabel(label: string, state?: FollowUpState): string {
  if (!state || label !== state.label) return label;
  if (state.status === 'pending') return `${label} · Sending…`;
  if (state.status === 'accepted') return `${label} · Accepted`;
  if (state.status === 'failed') return `Retry ${label.toLowerCase()}`;
  return `${label} · Awaiting confirmation`;
}

export function FollowUpFeedback({ state }: { state?: FollowUpState }) {
  if (!state) return null;
  return (
    <Text
      as="p"
      size="xs"
      color="muted"
      role={state.status === 'failed' ? 'alert' : 'status'}
      aria-live="polite"
    >
      {state.status === 'pending'
        ? 'Sending your request…'
        : state.status === 'accepted'
          ? 'Accepted. Follow the next steps in the conversation.'
          : state.status === 'failed'
            ? 'Request was not accepted. Retry the selected action or choose another.'
            : 'No confirmation received. Check the conversation before starting another request.'}
    </Text>
  );
}

/** Costs credits, so it reads as a quiet link below the main choices. */
const QUIET_FOLLOW_UP_LABELS: ReadonlySet<string> = new Set([
  'Make variations',
]);

/**
 * Whether a button can no longer be sent. One answer settles a card, except
 * for independent buttons: those wait for a reply, then only the sent one locks.
 */
export function isFollowUpLocked(
  action: Extract<McpCardAction, { kind: 'follow_up' }>,
  state?: FollowUpState,
): boolean {
  if (!state || state.status === 'failed') return false;
  if (!action.isIndependent || state.status !== 'accepted') return true;
  return state.prompt === action.prompt;
}

/**
 * The buttons that continue the work from a finished result: the first is the
 * one pick, the rest share equal-width rows, and the paid one is a quiet link.
 */
export function FollowUpButtons({
  actions,
  isDisabled,
  state,
  onAction,
  title,
}: {
  actions?: McpCardAction[];
  isDisabled: boolean;
  state?: FollowUpState;
  onAction(action: McpCardAction): void;
  title: string;
}) {
  const isReplyMode = useReplyMode();
  const followUps = (actions ?? []).filter(
    (action): action is Extract<McpCardAction, { kind: 'follow_up' }> =>
      action.kind === 'follow_up',
  );
  if (!followUps.length) return null;
  if (isReplyMode)
    return (
      <ReplyHint replies={followUps.map((action) => replyFor(action, title))} />
    );
  const [primary, ...rest] = followUps;
  const quiet = rest.filter((action) =>
    QUIET_FOLLOW_UP_LABELS.has(action.label),
  );
  const choices = rest.filter(
    (action) => !QUIET_FOLLOW_UP_LABELS.has(action.label),
  );
  const renderButton = (
    action: Extract<McpCardAction, { kind: 'follow_up' }>,
    variant: ButtonVariant,
    className?: string,
  ) => (
    <Button
      key={action.label}
      variant={variant}
      size={ButtonSize.SM}
      className={className}
      withWrapper={false}
      isDisabled={isDisabled || isFollowUpLocked(action, state)}
      aria-pressed={state?.prompt === action.prompt}
      ariaLabel={`${action.label} ${title}`}
      onClick={() => onAction(action)}
    >
      {followUpLabel(action.label, state)}
    </Button>
  );
  return (
    <div className="flex flex-col gap-2" data-testid="follow-ups">
      {primary && renderButton(primary, ButtonVariant.DEFAULT, 'w-full')}
      {choices.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {choices.map((action) =>
            renderButton(action, ButtonVariant.SECONDARY, 'w-full'),
          )}
        </div>
      )}
      {quiet.length > 0 && (
        <div className="flex justify-center">
          {quiet.map((action) => renderButton(action, ButtonVariant.LINK))}
        </div>
      )}
      <FollowUpFeedback state={state} />
    </div>
  );
}

const WHITESPACE_RUNS_PATTERN = /\s+/g;

/**
 * Domain states the shared Badge has no wording for: a channel that can
 * publish is "Ready", a validated target is "Valid". Each maps onto a
 * canonical tone and keeps its own label.
 */
const STATUS_ALIASES: Readonly<
  Record<string, { label: string; status: string }>
> = {
  degraded: { label: 'Degraded', status: 'needs_attention' },
  hidden: { label: 'Unavailable', status: 'planned' },
  invalid: { label: 'Invalid', status: 'failed' },
  publish_capable: { label: 'Ready', status: 'healthy' },
  published: { label: 'Published', status: 'published' },
  supported: { label: 'Supported', status: 'completed' },
  valid: { label: 'Valid', status: 'completed' },
};

const SEPARATORS_PATTERN = /[_-]+/;

/** "pending_approval" reads "Pending approval": sentence case, never shouted. */
function sentenceCase(value: string): string {
  const isShouted =
    SEPARATORS_PATTERN.test(value) || value === value.toUpperCase();
  const words = (isShouted ? value.replace(/[_-]+/g, ' ') : value).trim();
  const body = isShouted ? words.toLowerCase() : words;
  return body.charAt(0).toUpperCase() + body.slice(1);
}

const DOT_TONES = [
  'destructive',
  'info',
  'secondary',
  'success',
  'warning',
] as const;
type DotTone = (typeof DOT_TONES)[number];

/** A status's plain label and the colour of its dot. */
export function presentStatus(status: string): {
  label: string;
  variant: DotTone;
} {
  const key = status.trim().toLowerCase().replace(WHITESPACE_RUNS_PATTERN, '_');
  const alias = STATUS_ALIASES[key];
  const { variant } = getBadgeStatus(alias?.status ?? key);
  return {
    label: alias?.label ?? sentenceCase(status),
    variant: DOT_TONES.find((tone) => tone === variant) ?? 'secondary',
  };
}

/** "2 Published", "1 Scheduled": what the loaded posts really are. */
export function countByStatus(posts: readonly McpCard[]) {
  const counts = new Map<string, { count: number; status: string }>();
  for (const { status } of posts) {
    const label = status ? presentStatus(status).label : '';
    const entry = counts.get(label);
    if (entry) entry.count += 1;
    else counts.set(label, { count: 1, status });
  }
  return [...counts].map(([label, { count, status }]) => ({
    label: label
      ? `${count} ${label.toLowerCase()}`
      : `${count} ${count === 1 ? 'post' : 'posts'}`,
    status,
  }));
}

/**
 * Every status on every card, the way the app shows one inside a row: a
 * dot in the status colour and the label in plain full-contrast text. No fill, no
 * border and no uppercase, so a card never holds a chip inside a chip.
 */
export function StatusText({ label, status }: StatusBadgeProps) {
  const presented = presentStatus(status);
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-foreground">
      <Badge aria-hidden="true" isDot variant={presented.variant} />
      {label ?? presented.label}
    </span>
  );
}

/** A fact's value: a quiet status, a list of accounts or tags, or plain text. */
export function FactValue({ fact }: FactValueProps) {
  if (fact.status)
    return <StatusText status={fact.status} label={fact.value} />;
  if (fact.items?.length) {
    const accounts = fact.items.filter((item) => item.platform);
    const tags = fact.items.filter((item) => !item.platform);
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {accounts.length ? (
          <ul className="flex min-w-0 flex-col gap-2">
            {accounts.map((item) => (
              <li
                key={`${item.platform}-${item.label}`}
                className="flex min-w-0 items-center justify-between gap-3"
              >
                <ConnectedAccount
                  account={item.account ?? { platform: item.platform ?? '' }}
                  className="text-sm"
                  size="xs"
                />
                {item.status ? <StatusText status={item.status} /> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {tags.length ? (
          <ul className="flex min-w-0 flex-wrap gap-1.5">
            {tags.map((item) => (
              <li key={item.label} className="flex min-w-0">
                <Badge
                  variant="outline"
                  casing="normal"
                  size="lg"
                  isTruncated
                  icon={
                    item.maker ? (
                      <ModelLogo maker={item.maker} size="2xs" />
                    ) : item.color ? (
                      <ColorSwatch color={item.color} isBordered />
                    ) : item.avatarUrl || item.hasAvatar ? (
                      <BrandAvatar
                        name={item.label}
                        size="2xs"
                        src={item.avatarUrl}
                      />
                    ) : undefined
                  }
                >
                  {item.label}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }
  return <span className="whitespace-pre-line break-words">{fact.value}</span>;
}

const TREND_ICONS = { down: TrendingDown, flat: Minus, up: TrendingUp };

/** Headline figures as tiles, the one that matters most first and larger. */
export function MetricList({ metrics }: MetricListProps) {
  const primary = metrics.find((metric) => metric.isPrimary) ?? metrics[0];
  if (!primary) return null;
  const ordered = [primary, ...metrics.filter((metric) => metric !== primary)];
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.25rem),1fr))] gap-2">
      {ordered.map((metric) => {
        const TrendIcon = metric.trend
          ? TREND_ICONS[metric.trend.direction]
          : undefined;
        return (
          <div
            key={metric.label}
            className="flex min-w-0 flex-col justify-between gap-1 rounded-lg bg-foreground/5 p-3"
          >
            <Text as="dt" size="xs" color="muted">
              {metric.label}
            </Text>
            <dd className="flex flex-col gap-2">
              <span
                className={`flex flex-wrap items-center gap-2 font-semibold tabular-nums ${metric === primary ? 'text-2xl' : 'text-lg'}`}
              >
                {metric.value}
                {metric.trend && TrendIcon ? (
                  <Badge variant="info" icon={<TrendIcon />}>
                    {metric.trend.label}
                  </Badge>
                ) : null}
              </span>
              {metric.progress === undefined ? null : (
                <Progress value={metric.progress} aria-label={metric.label} />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function OrganizationSwitcher({
  error,
  isSwitching,
  onSwitch,
  switcher,
}: OrganizationSwitcherProps) {
  const active = switcher.choices.find(
    (choice) => choice.id === switcher.activeId,
  );
  return (
    <div className="mb-3 space-y-1.5">
      {switcher.canSwitch ? (
        <SelectField
          isDisabled={isSwitching}
          isTextCaseKept
          label="Organization"
          name="mcp-organization"
          value={switcher.activeId || undefined}
          onChange={(event) => onSwitch(event.target.value)}
        >
          {switcher.choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}
            </option>
          ))}
        </SelectField>
      ) : (
        <>
          <Text size="xs" color="muted">
            Organization
          </Text>
          <Text as="p" size="sm">
            {active?.label || 'Not available'}
          </Text>
        </>
      )}
      {switcher.choices.length > 1 && !switcher.canSwitch && (
        <Text size="xs" color="muted">
          This connection is limited to one organization. Reconnect and choose
          &ldquo;All organizations&rdquo; to move between them.
        </Text>
      )}
      {error && (
        <Text as="p" role="alert" size="xs" color="destructive">
          {error}
        </Text>
      )}
    </div>
  );
}
