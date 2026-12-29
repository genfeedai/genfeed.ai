'use client';

import { cn } from '@genfeedai/helpers';
import {
  SegmentedControlItem,
  SegmentedControl as SegmentedRadioGroup,
} from '@ui-sdk/react/segmented-control';
import { Toggle, ToggleGroup } from '@ui-sdk/react/toggle';
import type { VariantProps } from 'class-variance-authority';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactElement, ReactNode } from 'react';
import { Suspense } from 'react';
import ButtonTooltip from './button-tooltip';
import {
  getActiveRouteValue,
  type SegmentedRouteMatchMode,
} from './segmented-control.route';
import {
  segmentedItemVariants,
  segmentedListVariants,
} from './segmented-control.variants';

export interface SegmentedControlOption<TValue extends string = string> {
  /** Accessible name when the option has no text (icon-only options). */
  ariaLabel?: string;
  /** Shown after the label, such as a count. */
  badge?: ReactNode;
  icon?: ReactNode;
  isDisabled?: boolean;
  label?: ReactNode;
  testId?: string;
  /** Hint shown on hover and focus; use it instead of a native `title`. */
  tooltip?: string;
  value: TValue;
}

/** An option that is a link to its own page or to a query on the same page. */
export interface SegmentedControlLinkOption<TValue extends string = string>
  extends SegmentedControlOption<TValue> {
  href: string;
  /** `exact` only matches the link's own path; `prefix` also matches below it. */
  matchMode?: SegmentedRouteMatchMode;
  /** Extra paths (or path plus query) that count as this option. */
  matchPaths?: readonly string[];
  /**
   * `false` keeps the page where it is when the link navigates. Next scrolls a
   * changed page to its top by default, which throws a reader who switched a
   * section back out of the content they were reading.
   */
  scroll?: boolean;
}

interface SegmentedControlBaseProps<TValue extends string>
  extends VariantProps<typeof segmentedListVariants> {
  ariaLabel: string;
  /** Layout only: width, margin, alignment. */
  className?: string;
  isDisabled?: boolean;
  testId?: string;
}

interface ChoiceProps<TValue extends string>
  extends SegmentedControlBaseProps<TValue> {
  options: readonly SegmentedControlOption<TValue>[];
}

interface LinkProps<TValue extends string>
  extends SegmentedControlBaseProps<TValue> {
  options: readonly SegmentedControlLinkOption<TValue>[];
}

interface SingleSelection<TValue extends string> {
  isDeselectable?: false;
  onValueChange: (value: TValue) => void;
  type?: 'single';
  value: TValue | undefined;
}

interface DeselectableSelection<TValue extends string> {
  isDeselectable: true;
  onValueChange: (value: TValue | undefined) => void;
  type?: 'single';
  value: TValue | undefined;
}

interface MultipleSelection<TValue extends string> {
  isDeselectable?: never;
  onValueChange: (value: TValue[]) => void;
  type: 'multiple';
  value: readonly TValue[];
}

/**
 * Links to pages, the active one given. It renders on the server, so it fits
 * public pages whose sections have to stay crawlable.
 */
interface LinkSelection<TValue extends string> {
  isDeselectable?: never;
  onValueChange?: never;
  type: 'link';
  value: TValue | undefined;
}

/** Links to pages, the active one read from the current URL. */
interface RouteSelection {
  isDeselectable?: never;
  onValueChange?: never;
  type: 'route';
  value?: never;
}

export type SegmentedControlProps<TValue extends string = string> =
  | (ChoiceProps<TValue> &
      (
        | SingleSelection<TValue>
        | DeselectableSelection<TValue>
        | MultipleSelection<TValue>
      ))
  | (LinkProps<TValue> & (LinkSelection<TValue> | RouteSelection));

/** Space left beside the active option, so its neighbour shows as well. */
const ACTIVE_OPTION_MARGIN = 24;

/**
 * Keeps the active option in view when the bar is wider than its place, as on a
 * phone: opening a page would otherwise put the bar back at its start, with the
 * open tab out of sight. It moves the bar only, never the page.
 */
function revealActiveOption(item: HTMLElement | null): void {
  const list = item?.parentElement;
  if (!item || !list || list.scrollWidth <= list.clientWidth) {
    return;
  }
  const itemBox = item.getBoundingClientRect();
  const listBox = list.getBoundingClientRect();
  if (itemBox.left < listBox.left) {
    list.scrollLeft += itemBox.left - listBox.left - ACTIVE_OPTION_MARGIN;
  } else if (itemBox.right > listBox.right) {
    list.scrollLeft += itemBox.right - listBox.right + ACTIVE_OPTION_MARGIN;
  }
}

function OptionContent({ option }: { option: SegmentedControlOption }) {
  return (
    <>
      {option.icon}
      {option.label}
      {option.badge}
    </>
  );
}

function LinkSegmentedControl<TValue extends string>({
  ariaLabel,
  className,
  isFullWidth,
  options,
  size,
  testId,
  value,
}: LinkProps<TValue> & { value: TValue | undefined }) {
  const itemClassName = segmentedItemVariants({ isFullWidth, size });
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(segmentedListVariants({ isFullWidth, size }), className)}
      data-testid={testId}
    >
      {options.map((option) => {
        const isActive = option.value === value;
        const item = option.isDisabled ? (
          <span
            aria-disabled="true"
            className={itemClassName}
            data-disabled=""
            data-state="inactive"
            data-testid={option.testId}
            key={option.value}
          >
            <OptionContent option={option} />
          </span>
        ) : (
          <Link
            aria-current={isActive ? 'page' : undefined}
            aria-label={option.ariaLabel}
            className={itemClassName}
            data-state={isActive ? 'active' : 'inactive'}
            data-testid={option.testId}
            href={option.href}
            key={option.value}
            ref={isActive ? revealActiveOption : undefined}
            scroll={option.scroll}
          >
            <OptionContent option={option} />
          </Link>
        );
        return option.tooltip ? (
          <ButtonTooltip
            key={option.value}
            label={option.tooltip}
            position="bottom"
          >
            {item}
          </ButtonTooltip>
        ) : (
          item
        );
      })}
    </nav>
  );
}

function RouteSegmentedControl<TValue extends string>(
  props: LinkProps<TValue>,
) {
  const pathname = usePathname() ?? '';
  const search = useSearchParams()?.toString() ?? '';
  const value = getActiveRouteValue(
    props.options.map((option) => ({
      href: option.href,
      isDisabled: option.isDisabled,
      matchMode: option.matchMode,
      matchPaths: option.matchPaths,
      value: option.value,
    })),
    pathname,
    search,
  ) as TValue | undefined;
  return <LinkSegmentedControl {...props} value={value} />;
}

/**
 * The one choice control: a joined bar of segments, the selected one lifted.
 * It is the page-header tab bar, the view switcher, a single or multiple
 * choice and the section links of a page, so nothing else draws that look.
 *
 * - Single (default) keeps one option selected unless `isDeselectable` is set.
 * - `multiple` toggles each option independently.
 * - `link` makes each option a link and takes the active one as `value`; it
 *   renders on the server.
 * - `route` makes each option a link and reads the active one from the URL.
 */
function SegmentedControl<TValue extends string = string>(
  props: SegmentedControlProps<TValue>,
) {
  if (props.type === 'link') {
    return <LinkSegmentedControl {...props} />;
  }
  if (props.type === 'route') {
    return (
      <Suspense fallback={null}>
        <RouteSegmentedControl {...props} />
      </Suspense>
    );
  }
  return <ChoiceSegmentedControl {...props} />;
}

function ChoiceSegmentedControl<TValue extends string = string>(
  props: ChoiceProps<TValue> &
    (
      | SingleSelection<TValue>
      | DeselectableSelection<TValue>
      | MultipleSelection<TValue>
    ),
) {
  const {
    ariaLabel,
    className,
    isDisabled,
    isFullWidth,
    options,
    size,
    testId,
  } = props;

  const itemClassName = segmentedItemVariants({
    isFullWidth,
    size,
  });
  const listClassName = cn(
    segmentedListVariants({ isFullWidth, size }),
    className,
  );
  const withTooltip = (
    option: SegmentedControlOption<TValue>,
    item: ReactElement,
  ) =>
    option.tooltip ? (
      <ButtonTooltip
        key={option.value}
        label={option.tooltip}
        position="bottom"
      >
        {item}
      </ButtonTooltip>
    ) : (
      item
    );

  // Single choice that always keeps one option: a radio group, so each option
  // reads as a radio and the arrow keys move the choice.
  if (props.type !== 'multiple' && !props.isDeselectable) {
    const { onValueChange } = props;
    return (
      <SegmentedRadioGroup
        aria-label={ariaLabel}
        className={listClassName}
        data-testid={testId}
        disabled={isDisabled}
        onValueChange={(next) => {
          // ui-sdk reports null when code clears the group; the owner of the
          // value already knows.
          if (next !== null) {
            onValueChange(next);
          }
        }}
        value={props.value ?? null}
      >
        {options.map((option) =>
          withTooltip(
            option,
            <SegmentedControlItem
              aria-label={option.ariaLabel}
              className={itemClassName}
              data-testid={option.testId}
              disabled={option.isDisabled}
              key={option.value}
              ref={
                option.value === props.value ? revealActiveOption : undefined
              }
              value={option.value}
            >
              <OptionContent option={option} />
            </SegmentedControlItem>,
          ),
        )}
      </SegmentedRadioGroup>
    );
  }

  // Several options at once, or one that can be pressed again to clear: toggle
  // buttons that each report whether they are pressed.
  const isMultiple = props.type === 'multiple';
  const pressed = isMultiple
    ? [...props.value]
    : props.value === undefined
      ? []
      : [props.value];
  return (
    <ToggleGroup
      aria-label={ariaLabel}
      className={listClassName}
      data-testid={testId}
      deselectable={isMultiple ? undefined : true}
      disabled={isDisabled}
      multiple={isMultiple}
      onValueChange={(next) => {
        if (props.type === 'multiple') {
          // ui-sdk reports the pressed values in option order. Callers read the
          // order as the order the person chose in (export columns, say), so
          // keep the kept values where they were and append the new ones.
          const kept = props.value.filter((entry) => next.includes(entry));
          const added = next.filter((entry) => !props.value.includes(entry));
          props.onValueChange([...kept, ...added]);
          return;
        }
        if (props.isDeselectable) {
          props.onValueChange(next[0]);
        }
      }}
      value={pressed}
    >
      {options.map((option) =>
        withTooltip(
          option,
          <Toggle
            aria-label={option.ariaLabel}
            className={itemClassName}
            data-testid={option.testId}
            disabled={option.isDisabled}
            key={option.value}
            value={option.value}
          >
            <OptionContent option={option} />
          </Toggle>,
        ),
      )}
    </ToggleGroup>
  );
}

export { SegmentedControl };
