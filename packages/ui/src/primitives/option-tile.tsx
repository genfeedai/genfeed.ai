'use client';

import { cn } from '@genfeedai/helpers';
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import type { VariantProps } from 'class-variance-authority';
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useId,
  useRef,
} from 'react';
import {
  optionTileGroupVariants,
  optionTileVariants,
} from './option-tile.variants';

interface OptionTileGroupBaseProps
  extends VariantProps<typeof optionTileGroupVariants> {
  ariaLabel: string;
  children: ReactNode;
  /** Layout only: width, margin, alignment. */
  className?: string;
  isDisabled?: boolean;
  testId?: string;
}

interface SingleTileSelection<TValue extends string> {
  isDeselectable?: false;
  onValueChange: (value: TValue) => void;
  /**
   * A pointer tap on a tile, the selected one included. It follows
   * `onValueChange` and never fires for the keyboard, so a one-question form
   * can move on without taking arrow keys away. The second press of a double
   * tap is dropped: it would land on whatever the first one opened.
   */
  onValueTap?: (value: TValue) => void;
  type?: 'single';
  value: TValue | undefined;
}

interface DeselectableTileSelection<TValue extends string> {
  isDeselectable: true;
  onValueChange: (value: TValue | undefined) => void;
  type?: 'single';
  value: TValue | undefined;
}

interface MultipleTileSelection<TValue extends string> {
  isDeselectable?: never;
  onValueChange: (value: TValue[]) => void;
  type: 'multiple';
  value: readonly TValue[];
}

export type OptionTileGroupProps<TValue extends string = string> =
  OptionTileGroupBaseProps &
    (
      | SingleTileSelection<TValue>
      | DeselectableTileSelection<TValue>
      | MultipleTileSelection<TValue>
    );

const ARROW_KEYS = new Set([
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'End',
  'Home',
]);

/**
 * A radio group checks the radio an arrow key moves focus to. Radix moves the
 * focus only, so the tile that took focus is pressed here, unless it is
 * already checked, disabled, or unavailable.
 */
function selectFocusedRadio(
  event: FocusEvent<HTMLElement>,
  isArrowNavigation: { current: boolean },
): void {
  if (!isArrowNavigation.current) {
    return;
  }
  isArrowNavigation.current = false;
  const tile = event.target;
  if (
    tile.getAttribute('role') !== 'radio' ||
    tile.getAttribute('aria-checked') === 'true' ||
    tile.getAttribute('aria-disabled') === 'true' ||
    tile.hasAttribute('disabled')
  ) {
    return;
  }
  tile.click();
}

/**
 * A group of selectable `OptionTile`s: single choice (radio semantics, one
 * always selected) or multiple choice (independent toggles).
 */
function OptionTileGroup<TValue extends string = string>(
  props: OptionTileGroupProps<TValue>,
) {
  const { ariaLabel, children, className, columns, isDisabled, testId } = props;
  const groupClassName = cn(optionTileGroupVariants({ columns }), className);

  const isArrowNavigation = useRef(false);
  const onValueTap =
    props.type === 'multiple' || props.isDeselectable
      ? undefined
      : props.onValueTap;

  if (props.type === 'multiple') {
    const { onValueChange, value } = props;
    return (
      <ToggleGroupPrimitive.Root
        aria-label={ariaLabel}
        className={groupClassName}
        data-testid={testId}
        disabled={isDisabled}
        onValueChange={(next) => onValueChange(next as TValue[])}
        type="multiple"
        value={[...value]}
      >
        {children}
      </ToggleGroupPrimitive.Root>
    );
  }

  return (
    <ToggleGroupPrimitive.Root
      aria-label={ariaLabel}
      className={groupClassName}
      data-testid={testId}
      disabled={isDisabled}
      onBlur={(event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          isArrowNavigation.current = false;
        }
      }}
      onClick={(event: MouseEvent<HTMLDivElement>) => {
        // `detail` counts presses: 0 is the keyboard or a script.
        if (!onValueTap || event.detail !== 1) {
          return;
        }
        const tile = (event.target as HTMLElement).closest<HTMLElement>(
          '[role="radio"]:not([aria-disabled="true"])',
        );
        if (tile?.dataset.value !== undefined) {
          onValueTap(tile.dataset.value as TValue);
        }
      }}
      onClickCapture={(event: MouseEvent<HTMLDivElement>) => {
        if (onValueTap && event.detail > 1) {
          event.preventDefault();
        }
      }}
      onFocus={(event: FocusEvent<HTMLDivElement>) =>
        selectFocusedRadio(event, isArrowNavigation)
      }
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        isArrowNavigation.current = ARROW_KEYS.has(event.key);
      }}
      onPointerDown={() => {
        isArrowNavigation.current = false;
      }}
      role="radiogroup"
      onValueChange={(next) => {
        if (props.isDeselectable) {
          props.onValueChange((next || undefined) as TValue | undefined);
          return;
        }
        // Radix reports '' when the active tile is pressed again.
        if (next) {
          props.onValueChange(next as TValue);
        }
      }}
      type="single"
      value={props.value ?? ''}
    >
      {children}
    </ToggleGroupPrimitive.Root>
  );
}

export interface OptionTileProps
  extends VariantProps<typeof optionTileVariants> {
  /** Accessible name when the tile text does not describe it. */
  ariaLabel?: string;
  /** Custom content (thumbnails, previews). Rendered after the text slots. */
  children?: ReactNode;
  /** Layout only: width, margin, grid placement. */
  className?: string;
  description?: ReactNode;
  icon?: ReactNode;
  /** Marks the tile as mid-update for assistive tech (`aria-busy`). */
  isBusy?: boolean;
  isDisabled?: boolean;
  /**
   * Not choosable right now, but still focusable so keyboard and screen
   * reader users can reach the reason in `description`.
   */
  isUnavailable?: boolean;
  testId?: string;
  title?: ReactNode;
  /** Slot at the end of a row tile (a price, a check mark, a badge). */
  trailing?: ReactNode;
  value: string;
}

function OptionTile({
  ariaLabel,
  children,
  className,
  description,
  icon,
  isBusy,
  isDisabled,
  isUnavailable,
  layout,
  size,
  testId,
  title,
  trailing,
  value,
}: OptionTileProps) {
  const descriptionId = useId();
  const hasText = title !== undefined || description !== undefined;
  return (
    <ToggleGroupPrimitive.Item
      aria-busy={isBusy}
      aria-describedby={
        isUnavailable && description !== undefined ? descriptionId : undefined
      }
      aria-disabled={isUnavailable || undefined}
      aria-label={ariaLabel}
      className={cn(
        optionTileVariants({
          layout,
          rowAlign: description === undefined ? 'center' : 'start',
          size,
        }),
        className,
      )}
      data-testid={testId}
      data-value={value}
      disabled={isDisabled}
      onClick={(event) => {
        if (isUnavailable) {
          event.preventDefault();
        }
      }}
      value={value}
    >
      {icon}
      {hasText ? (
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {title !== undefined ? (
            <span className="text-sm font-medium text-foreground">{title}</span>
          ) : null}
          {description !== undefined ? (
            <span
              className="text-xs text-muted-foreground"
              id={isUnavailable ? descriptionId : undefined}
            >
              {description}
            </span>
          ) : null}
        </span>
      ) : null}
      {children}
      {trailing}
    </ToggleGroupPrimitive.Item>
  );
}

export { OptionTile, OptionTileGroup };
