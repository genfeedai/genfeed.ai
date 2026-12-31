'use client';

import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  ThreadListRecencySectionsProps,
  ThreadListRowProps,
  ThreadListSectionProps,
  ThreadListStatus,
} from '@genfeedai/props/ui/lists/thread-list.props';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import Spinner from '@ui/primitives/spinner';
import {
  hoverConcealClassName,
  hoverRevealClassName,
} from '@ui/styles/hover-reveal';
import {
  ChevronDown,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleX,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  Fragment,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from 'react';
import { groupThreadsByRecency } from './group-by-recency';

const STATUS_TONES: Record<ThreadListStatus, string> = {
  attention: 'text-warning',
  done: 'text-success',
  failed: 'text-destructive',
  idle: 'text-muted-foreground',
  resolved: 'text-muted-foreground',
  running: 'text-info',
};

const STATUS_GLYPHS: Record<
  Exclude<ThreadListStatus, 'running'>,
  LucideIcon
> = {
  attention: CircleAlert,
  done: CircleCheck,
  failed: CircleX,
  idle: Circle,
  resolved: CircleCheck,
};

/**
 * Gives way to the control that hover or focus puts in its place. Touch has no
 * hover, so there it stays.
 */
const YIELDS_ON_HOVER = cn(hoverConcealClassName(), 'opacity-100');

/** The default outline is too faint to find on a hovered row. */
const CHECKBOX_OUTLINE = 'border-muted-foreground bg-background';

function ThreadListStatusIcon({
  isSmall = false,
  status,
}: {
  isSmall?: boolean;
  status: ThreadListStatus;
}): ReactElement {
  if (status === 'running') {
    return (
      <Spinner
        aria-hidden="true"
        className={STATUS_TONES.running}
        size={isSmall ? ComponentSize.XS : ComponentSize.SM}
      />
    );
  }
  const Glyph = STATUS_GLYPHS[status];
  return (
    <Glyph
      aria-hidden="true"
      className={cn(
        'shrink-0',
        isSmall ? 'size-3' : 'size-4',
        STATUS_TONES[status],
      )}
    />
  );
}

/**
 * One group of a flat thread list: a quiet header with the count, then plain
 * rows. The header folds the group away, and folded rows stay out of the
 * accessibility tree, except the row of the open thread. A group with nothing
 * in it, and nothing more to load, renders nothing.
 */
export function ThreadListSection({
  children,
  currentRow,
  hasMore = false,
  hasTrailingCount = false,
  isDefaultCollapsed = false,
  itemCount,
  selection,
  title,
  'data-testid': dataTestId,
}: ThreadListSectionProps): ReactElement | null {
  const listId = useId();
  const [isOpen, setIsOpen] = useState(!isDefaultCollapsed);

  if (itemCount === 0 && !hasMore) {
    return null;
  }

  const isShowingOnlyCurrent = !isOpen && Boolean(currentRow);
  const isListHidden = !isOpen && !isShowingOnlyCurrent;

  return (
    <section className="flex flex-col" data-testid={dataTestId}>
      <h3 className="relative m-0 text-xs font-normal">
        <Button
          aria-controls={listId}
          aria-expanded={isOpen}
          className={cn(
            'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground',
            hasTrailingCount && 'text-sm',
            hasTrailingCount && selection && 'pr-8',
          )}
          onClick={() => setIsOpen((current) => !current)}
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          <span className={cn(hasTrailingCount && 'min-w-0 flex-1 truncate')}>
            {title}
          </span>
          {itemCount > 0 ? (
            <span className="tabular-nums text-muted-foreground/70">
              {hasTrailingCount ? null : '· '}
              {itemCount}
              {hasMore ? '+' : null}
            </span>
          ) : null}
          <ChevronDown
            className={cn(
              'size-3.5 transition-transform motion-reduce:transition-none',
              !isOpen && '-rotate-90',
            )}
          />
        </Button>
        {selection ? (
          <Checkbox
            aria-label={selection.label}
            checked={
              selection.isAllSelected
                ? true
                : selection.isSomeSelected
                  ? 'indeterminate'
                  : false
            }
            className={cn(
              CHECKBOX_OUTLINE,
              'absolute right-2 top-1/2 -translate-y-1/2',
            )}
            onClick={selection.onToggle}
          />
        ) : null}
      </h3>
      <ul
        className={cn('flex flex-col', isListHidden && 'hidden')}
        hidden={isListHidden}
        id={listId}
      >
        {isShowingOnlyCurrent ? currentRow : children}
      </ul>
    </section>
  );
}

/**
 * The single quiet line under a thread's title: parts joined by a centred dot.
 * Each part stays its own element so it can be read and matched on its own.
 */
export function ThreadListSubtitle({
  parts,
}: {
  parts: readonly ReactNode[];
}): ReactElement {
  const visible = parts.filter(
    (part) =>
      part !== null &&
      part !== undefined &&
      typeof part !== 'boolean' &&
      part !== '',
  );

  return (
    <>
      {visible.map((part, index) => (
        // The parts are fixed per row, so their position is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: ordered, never reordered
        <Fragment key={index}>
          {index > 0 ? <span aria-hidden="true"> · </span> : null}
          <span>{part}</span>
        </Fragment>
      ))}
    </>
  );
}

/**
 * One thread: its picture, title, one quiet line and the date on the right. The
 * line starts with the named status, then the subtitle. An idle thread leaves
 * its status out when the subtitle has something to say. A row without a
 * picture shows the status as an icon in the picture's place. With a large
 * picture the status and the subtitle have a line each.
 *
 * With an `href` the row is a link. Without one it is a button that opens the
 * thread in place.
 *
 * No border or fill until hover. On hover or keyboard focus the date gives way
 * to the ⋯ menu; touch shows both. The menu sits beside the link, not inside
 * it, so the row stays valid markup and a click on the menu never opens the
 * thread.
 */
export function ThreadListRow({
  actions,
  actionsLabel,
  ariaLabel,
  badge,
  'data-testid': dataTestId,
  href,
  isCurrent = false,
  isDisabled = false,
  leading,
  marker,
  meta,
  onIntentChange,
  onSelect,
  pictureSize = 'md',
  selection,
  status = 'idle',
  statusLabel,
  subtitle,
  time,
  title,
}: ThreadListRowProps): ReactElement {
  const hasActions = actions !== undefined && actions.length > 0;
  const hasPicture = Boolean(leading);
  const hasTime = Boolean(time);
  const isCompact = pictureSize === 'sm';
  const isLarge = hasPicture && pictureSize === 'lg';
  const isChecked = selection?.isSelected === true;
  // While something is selected every row offers its checkbox, so the next
  // pick is one click. Otherwise it appears over the picture (or the status
  // icon) on hover or focus, and that yields to it.
  const isCheckboxPinned = selection?.isSelecting === true;
  const checkboxYieldClassName =
    selection && (isCheckboxPinned ? 'opacity-0' : YIELDS_ON_HOVER);
  const lineStatus =
    hasPicture && statusLabel && !(status === 'idle' && subtitle)
      ? status
      : null;

  const statusLine = lineStatus ? (
    <span className={STATUS_TONES[lineStatus]}>
      <span className="mr-1 inline-flex align-[-0.125em]">
        <ThreadListStatusIcon isSmall status={lineStatus} />
      </span>
      <span>{statusLabel}</span>
    </span>
  ) : null;
  const compactStatus =
    isCompact && status && statusLabel ? (
      <span
        className={cn(
          hasTime
            ? 'sr-only'
            : [
                'max-w-[50%] shrink-0 truncate text-xs',
                STATUS_TONES[status],
                hasActions && YIELDS_ON_HOVER,
              ],
        )}
      >
        {statusLabel}
      </span>
    ) : null;
  const timeLabel = hasTime ? (
    <span
      className={cn(
        'shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground',
        !isCompact && 'mt-0.5',
        hasActions && [YIELDS_ON_HOVER, 'min-w-8 text-right'],
      )}
    >
      {time}
    </span>
  ) : null;

  const intentProps = onIntentChange
    ? {
        onBlur: () => onIntentChange(false),
        onFocus: () => onIntentChange(true),
        onPointerEnter: () => onIntentChange(true),
        onPointerLeave: () => onIntentChange(false),
      }
    : undefined;
  const targetClassName = cn(
    'flex rounded-lg py-1.5 outline-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
    isCompact
      ? 'items-center gap-2 px-2 py-1 [@media(hover:none)]:min-h-11'
      : isLarge
        ? 'items-center gap-3 px-1.5'
        : 'items-start gap-2 px-2',
    // The menu always shows on touch and keeps its own space there. With a
    // hover pointer it covers the time, so the title gets that width.
    hasActions && 'pr-10',
    hasActions && (hasTime || compactStatus) && '[@media(hover:hover)]:pr-2',
  );
  const content = (
    <>
      {hasPicture ? (
        <span
          className={cn(
            'shrink-0 self-center transition-opacity',
            checkboxYieldClassName,
          )}
        >
          {leading}
        </span>
      ) : status ? (
        <span
          className={cn('mt-0.5 shrink-0', checkboxYieldClassName)}
          {...(statusLabel
            ? { 'aria-label': statusLabel, role: 'img' }
            : { 'aria-hidden': true })}
        >
          <ThreadListStatusIcon status={status} />
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        {isCompact ? (
          <span className="truncate text-sm text-foreground">{title}</span>
        ) : isLarge ? (
          <>
            <span className="flex items-start gap-2">
              {marker ? (
                <span className="flex h-5 shrink-0 items-center">{marker}</span>
              ) : null}
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                {title}
              </span>
              {timeLabel}
            </span>
            {statusLine ? (
              <span className="truncate text-xs">{statusLine}</span>
            ) : null}
            {badge ? (
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {subtitle}
                </span>
                <span className="shrink-0">{badge}</span>
              </span>
            ) : subtitle ? (
              <span className="truncate text-xs text-muted-foreground">
                {subtitle}
              </span>
            ) : null}
            {meta ? <span className="mt-1 min-w-0">{meta}</span> : null}
          </>
        ) : (
          <>
            <span className="truncate text-sm text-foreground">{title}</span>
            {statusLine || subtitle ? (
              <span className="truncate text-xs text-muted-foreground">
                {statusLine}
                {statusLine && subtitle ? (
                  <span aria-hidden="true"> · </span>
                ) : null}
                {subtitle}
              </span>
            ) : null}
          </>
        )}
      </span>
      {compactStatus}
      {isLarge ? null : timeLabel}
    </>
  );

  return (
    <li
      className={cn(
        'group relative rounded-lg transition-colors focus-within:bg-hover hover:bg-hover',
        (isChecked || isCurrent) && 'bg-hover',
      )}
      data-testid={dataTestId}
    >
      {href === undefined ? (
        <Button
          aria-pressed={isCurrent}
          ariaLabel={ariaLabel}
          className={cn(targetClassName, 'w-full text-left')}
          isDisabled={isDisabled}
          onClick={onSelect}
          // A title is what someone typed; buttons title-case by default.
          textTransform="none"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
          {...intentProps}
        >
          {content}
        </Button>
      ) : (
        <Link
          aria-current={isCurrent ? 'page' : undefined}
          aria-label={ariaLabel}
          className={targetClassName}
          href={href}
          onClick={
            onSelect
              ? (event) => {
                  // A modified click keeps the link's own behaviour (new tab).
                  if (
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    event.button !== 0
                  ) {
                    return;
                  }
                  event.preventDefault();
                  onSelect();
                }
              : undefined
          }
          {...intentProps}
        >
          {content}
        </Link>
      )}
      {selection ? (
        <Checkbox
          aria-label={selection.label}
          checked={isChecked}
          className={cn(
            CHECKBOX_OUTLINE,
            'absolute transition-opacity',
            // Centred on what it replaces.
            isCompact
              ? 'left-3 top-1/2 -translate-y-1/2'
              : isLarge
                ? 'left-6.5 top-1/2 -translate-y-1/2'
                : hasPicture
                  ? 'left-4 top-3.5'
                  : 'left-2 top-2',
            // Touch has no hover to reveal it: a selection starts from the menu.
            isCheckboxPinned
              ? 'opacity-100'
              : [
                  hoverRevealClassName({ focus: 'group' }),
                  '[@media(hover:none)]:hidden',
                ],
          )}
          onClick={(event) => selection.onToggle({ isRange: event.shiftKey })}
        />
      ) : null}
      {hasActions ? (
        <div
          className={cn(
            'absolute right-1.5 transition-opacity',
            isCompact ? 'top-1/2 -translate-y-1/2' : 'top-1.5',
            hoverRevealClassName({ focus: 'group' }),
          )}
        >
          <CollectionItemActions
            overflow={actions}
            overflowLabel={actionsLabel}
          />
        </div>
      ) : null}
    </li>
  );
}

function msUntilNextLocalMidnight(now: Date): number {
  return (
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() -
    now.getTime()
  );
}

/**
 * The current time, moved forward at each local midnight so a list that stays
 * open overnight regroups and relabels its rows without user input.
 */
export function useLocalDayClock(): Date {
  const [now, setNow] = useState(() => new Date());

  // use-effect-audit: ignore schedules a timer for the next local midnight
  useEffect(() => {
    const timer = setTimeout(
      () => setNow(new Date()),
      msUntilNextLocalMidnight(now),
    );
    return () => clearTimeout(timer);
  }, [now]);

  return now;
}

/**
 * Rows grouped under Today, Previous 7 days and Earlier, newest group first.
 * The caller passes items already sorted; the groups only split them. Rows get
 * the same clock, so their dates roll over at midnight with the groups.
 */
export function ThreadListRecencySections<TItem>({
  getDate,
  getKey,
  items,
  renderRow,
}: ThreadListRecencySectionsProps<TItem>): ReactElement {
  const translate = useTranslations('ui.threadList');
  const now = useLocalDayClock();

  return (
    <>
      {groupThreadsByRecency(items, getDate, now).map((bucket) => (
        <ThreadListSection
          itemCount={bucket.items.length}
          key={bucket.group}
          title={translate(bucket.group)}
        >
          {bucket.items.map((item) => (
            <Fragment key={getKey(item)}>{renderRow(item, now)}</Fragment>
          ))}
        </ThreadListSection>
      ))}
    </>
  );
}
