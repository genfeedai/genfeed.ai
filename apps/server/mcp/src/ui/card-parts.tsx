import type {
  FactValueProps,
  FollowUpState,
  MetricListProps,
  StatusBadgeProps,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import { Badge } from '@ui/primitives/badge';
import { getBadgeStatus } from '@ui/primitives/badge.status';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';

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
                    item.avatarUrl || item.hasAvatar ? (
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
  return <span className="break-words">{fact.value}</span>;
}

const TREND_ICONS = { down: TrendingDown, flat: Minus, up: TrendingUp };

/** Headline figures: the first one large, the rest in a row beneath it. */
export function MetricList({ metrics }: MetricListProps) {
  const primary = metrics.find((metric) => metric.isPrimary) ?? metrics[0];
  const rest = metrics.filter((metric) => metric !== primary);
  if (!primary) return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <Text size="xs" color="muted">
          {primary.label}
        </Text>
        <Heading as="p" size="2xl" className="tabular-nums">
          {primary.value}
        </Heading>
      </div>
      {rest.length ? (
        <dl className="grid grid-cols-2 gap-3 border-t border-border pt-3">
          {rest.map((metric) => {
            const TrendIcon = metric.trend
              ? TREND_ICONS[metric.trend.direction]
              : undefined;
            return (
              <div key={metric.label} className="flex min-w-0 flex-col gap-0.5">
                <Text as="dt" size="xs" color="muted">
                  {metric.label}
                </Text>
                <dd className="flex flex-wrap items-center gap-2 text-sm font-medium tabular-nums">
                  {metric.value}
                  {metric.trend && TrendIcon ? (
                    <Badge variant="info" icon={<TrendIcon />}>
                      {metric.trend.label}
                    </Badge>
                  ) : null}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}
    </div>
  );
}
