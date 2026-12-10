import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  VersionReviewItemProps,
  VersionSplitProps,
  VersionsReviewProps,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { FactValue, FollowUpButtons, StatusText } from '@mcp/ui/card-parts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Progress } from '@ui/primitives/progress';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { useCallback, useState } from 'react';

const MORE_SUFFIX = '-more';
const FAILED_STATUSES = ['failed', 'error', 'cancelled', 'canceled'];

/**
 * One version, reviewed: the file on the left, its facts and the next steps on
 * the right. A narrow view stacks the two.
 */
export function VersionSplit({
  current,
  followUpState,
  isActionPending,
  hasMediaError,
  isUntrackable,
  media,
  onAction,
}: VersionSplitProps) {
  const isFailed =
    hasMediaError || FAILED_STATUSES.includes(current.status.toLowerCase());
  const facts = (current.facts ?? []).filter((fact) => fact.label !== 'Status');
  return (
    <Card
      data-testid="version-review"
      padding={CardPadding.NONE}
      className="overflow-hidden"
    >
      <div className="grid min-w-0 gap-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0 bg-muted/40 p-2">
          {current.isPending ? (
            <div className="pending flex flex-col gap-3 p-3">
              <Text
                as="p"
                role="status"
                aria-live="polite"
                size="xs"
                color="muted"
              >
                {current.stage || 'Generating'}
                {current.progress !== undefined && (
                  <span className="ml-2 tabular-nums">{current.progress}%</span>
                )}
              </Text>
              {(!isUntrackable || current.progress !== undefined) && (
                <Progress
                  isIndeterminate={
                    current.progress === undefined && !isUntrackable
                  }
                  value={current.progress}
                  aria-label="Generation progress"
                />
              )}
              <Text as="p" size="sm" color="muted">
                {isUntrackable
                  ? 'Status unavailable. Ask your assistant to check this job.'
                  : 'This preview updates when the version is ready.'}
              </Text>
            </div>
          ) : isFailed ? (
            <Text as="p" size="sm" color="muted" className="notice p-3">
              No file was produced. Ask your assistant to check the job status.
            </Text>
          ) : (
            media
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-3">
            <Heading as="h2" size="sm">
              {current.title}
            </Heading>
            {current.status ? (
              <StatusText
                status={current.isPending ? 'processing' : current.status}
              />
            ) : null}
          </div>
          {current.description ? (
            <Text
              as="p"
              size="xs"
              color="muted"
              className="whitespace-pre-line"
            >
              {current.description}
            </Text>
          ) : null}
          {facts.length > 0 ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {facts.map((fact) => (
                <div key={fact.label} className="contents">
                  <dt className="text-muted-foreground">{fact.label}</dt>
                  <dd className="min-w-0 text-right">
                    <FactValue fact={fact} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          <div className="mt-auto">
            <FollowUpButtons
              actions={current.actions}
              isDisabled={isActionPending}
              state={followUpState}
              onAction={onAction}
              title={current.title}
            />
          </div>
        </div>
      </div>
    </Card>
  );
}

/**
 * The versions of a brief: one picker over a single split review, so a long
 * list never turns into a long page. A lone version has no picker.
 */
export function VersionsReview({
  cards,
  followUps,
  isActionPending,
  onAction,
  renderVersion,
}: VersionsReviewProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [updates, setUpdates] = useState<ReadonlyMap<McpCard, McpCard>>(
    new Map(),
  );
  const onUpdate = useCallback<VersionReviewItemProps['onUpdate']>(
    (item, current) => {
      setUpdates((previous) => new Map(previous).set(item, current));
    },
    [],
  );
  const more = cards.find((card) => card.id.endsWith(MORE_SUFFIX));
  const versions = cards.filter((card) => card !== more);
  const selected = versions[Math.min(selectedIndex, versions.length - 1)];
  const moreAction = more?.actions?.find(
    (action) => action.kind === 'follow_up',
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {versions.length > 1 ? (
        <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0">
          <legend className="sr-only">Versions</legend>
          {versions.map((version, index) => {
            const current = updates.get(version) ?? version;
            return (
              <Button
                key={version.id}
                variant={
                  version === selected
                    ? ButtonVariant.DEFAULT
                    : ButtonVariant.SECONDARY
                }
                size={ButtonSize.SM}
                withWrapper={false}
                aria-pressed={version === selected}
                onClick={() => setSelectedIndex(index)}
              >
                {current.isPending
                  ? `${version.title} · Generating`
                  : FAILED_STATUSES.includes(current.status.toLowerCase())
                    ? `${version.title} · Failed`
                    : version.title}
              </Button>
            );
          })}
        </fieldset>
      ) : null}
      {selected
        ? renderVersion(selected, updates.get(selected) ?? selected, onUpdate)
        : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Text size="xs" color="muted">
          {versions.length} {versions.length === 1 ? 'version' : 'versions'}
        </Text>
        {moreAction ? (
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            withWrapper={false}
            isDisabled={
              isActionPending ||
              Boolean(more && followUps.get(more.id)?.status === 'pending')
            }
            onClick={() => onAction(moreAction, more?.id ?? '')}
          >
            {moreAction.label}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
