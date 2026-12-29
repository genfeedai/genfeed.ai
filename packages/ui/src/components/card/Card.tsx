import {
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { CardProps } from '@genfeedai/props/ui/ui.props';
import CardIcon from '@ui/card/icon/CardIcon';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Button, type ButtonProps } from '@ui/primitives/button';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import {
  CARD_SURFACE_BASE_CLASS,
  CARD_SURFACE_VARIANT_CLASSES,
} from '@ui/styles/card-surface';
import { createElement, memo, type ReactNode, type Ref } from 'react';

const INTERACTIVE_VARIANT_CLASSES: Record<CardVariant, string> = {
  [CardVariant.DEFAULT]: 'hover:shadow-border-strong',
  [CardVariant.BORDERED]: 'hover:border-border-strong',
  [CardVariant.INSET]: 'hover:bg-muted',
  // A raised card opens through its title link, so the card wears its focus.
  [CardVariant.RAISED]:
    'hover:border-border-strong has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-background',
};

const PADDING_CLASSES: Record<CardPadding, string> = {
  [CardPadding.NONE]: 'p-0',
  [CardPadding.SM]: 'p-3',
  [CardPadding.MD]: 'p-4',
  [CardPadding.LG]: 'p-5',
  [CardPadding.XL]: 'p-6',
};

const GAP_CLASSES: Record<CardGap, string> = {
  [CardGap.NONE]: 'gap-0',
  [CardGap.SM]: 'gap-2',
  [CardGap.MD]: 'gap-3',
  [CardGap.LG]: 'gap-4',
};

function hasRenderableContent(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false;
}

const Card = memo(function Card({
  index = 0,
  variant = CardVariant.DEFAULT,
  padding = CardPadding.MD,
  gap = CardGap.MD,
  as: surfaceTag = 'div',
  tone: _tone,
  isCentered = false,
  isSelected = false,
  isInteractive = false,
  children,
  actions,
  headerAction,
  className,
  bodyClassName,
  icon,
  iconWrapperClassName,
  iconClassName,
  id,
  label,
  labelAs: LabelTag = 'h3',
  isLabelWrapped = false,
  isHeaderInside = false,
  description,
  isDisabled,
  isLoading = false,
  isPressed,
  loadingLabel,
  onClick,
  'data-testid': dataTestId,
  ref,
  ...surfaceProps
}: CardProps) {
  // A static panel with a title puts the title and its action above the
  // surface, like a collection section. Tiles (clickable, centered) and cards
  // without a body keep their title in the surface, because there it is the
  // thing the card shows.
  const hasBody = hasRenderableContent(children);
  const hasLabel = hasRenderableContent(label);
  const hasHeaderAction = hasRenderableContent(headerAction);
  const hasIcon =
    icon !== undefined && icon !== null && typeof icon !== 'boolean';
  const hasActions = hasRenderableContent(actions);
  const hasOuterHeader =
    !isHeaderInside &&
    (hasLabel || hasHeaderAction) &&
    hasBody &&
    !onClick &&
    !isInteractive &&
    !isCentered;
  const hasHeader =
    hasIcon || hasLabel || Boolean(description) || hasHeaderAction;
  const hasInnerHeader = hasHeader && !hasOuterHeader;

  const cardClasses = cn(
    CARD_SURFACE_BASE_CLASS,
    'text-start transition-[border-color,background-color,box-shadow,opacity] duration-150 ease-out',
    // With the header above the surface the wrapper is the anchor target.
    id && !hasOuterHeader && 'scroll-mt-20',
    CARD_SURFACE_VARIANT_CLASSES[variant],
    onClick && !isDisabled && !isLoading && 'cursor-pointer',
    isDisabled && 'cursor-not-allowed opacity-60',
    (onClick || isInteractive) && INTERACTIVE_VARIANT_CLASSES[variant],
    isSelected && 'ring-1 ring-inset ring-primary/50',
    // A wrapped card gives its layout classes to the wrapper.
    !hasOuterHeader && className,
    hasOuterHeader && 'grow',
  );

  const cardHeaderContent = (
    <>
      {hasIcon ? (
        <CardIcon
          icon={icon}
          className={iconWrapperClassName}
          iconClassName={iconClassName}
        />
      ) : null}

      {(hasLabel || Boolean(description) || hasHeaderAction) && (
        <div className="min-w-0 flex-1">
          {(hasLabel || hasHeaderAction) && (
            <div className="flex items-start justify-between gap-3">
              {hasLabel ? (
                <LabelTag
                  className={cn(
                    'min-w-0 text-sm font-semibold tracking-normal',
                    isLabelWrapped ? 'break-words' : 'truncate',
                  )}
                >
                  {label}
                </LabelTag>
              ) : null}
              {hasHeaderAction ? (
                <div className={cn('shrink-0', !hasLabel && 'ml-auto')}>
                  {headerAction}
                </div>
              ) : null}
            </div>
          )}
          {description ? (
            <p className="mt-0.5 line-clamp-2 min-h-[2lh] text-xs leading-snug text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
      )}
    </>
  );

  const cardContent = (
    <>
      <div
        aria-hidden={isLoading || undefined}
        inert={isLoading || undefined}
        className={cn(
          'relative z-10 flex flex-col',
          GAP_CLASSES[gap],
          PADDING_CLASSES[padding],
          isCentered && 'items-center text-center',
          isLoading && 'invisible',
          bodyClassName,
        )}
      >
        {hasInnerHeader && (
          <div className={cn('flex items-start gap-3', hasBody && 'mb-1')}>
            {cardHeaderContent}
          </div>
        )}

        {children}

        {hasActions && (
          <div className="flex items-center gap-2 border-t border-border pt-3">
            {actions}
          </div>
        )}
      </div>
      {isLoading ? (
        <SkeletonCard
          className="absolute inset-0 z-20 size-full rounded-[inherit]"
          label={
            loadingLabel ??
            (typeof label === 'string' ? `Loading ${label}` : 'Loading card')
          }
          showImage={false}
          showTitle={false}
          showDescription={false}
          showActions={false}
        />
      ) : null}
    </>
  );

  if (onClick) {
    const {
      'aria-label': ariaLabel,
      'aria-busy': ariaBusy,
      ...buttonSurfaceProps
    } = surfaceProps;
    return (
      <Button
        {...(buttonSurfaceProps as Partial<ButtonProps>)}
        ref={ref as Ref<HTMLButtonElement> | undefined}
        ariaLabel={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
        aria-pressed={isPressed}
        aria-busy={isLoading || ariaBusy || undefined}
        data-card-index={index}
        data-testid={dataTestId}
        id={id}
        onClick={onClick}
        isDisabled={isDisabled || isLoading}
        textTransform="none"
        className={cn(
          cardClasses,
          focusRingClassName,
          isLoading && !isDisabled && 'cursor-progress opacity-100',
        )}
        type="button"
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
      >
        {cardContent}
      </Button>
    );
  }

  if (hasOuterHeader) {
    // The caller's style belongs to the bordered surface, not the wrapper.
    const { style: surfaceStyle, ...wrapperProps } = surfaceProps;
    return createElement(
      surfaceTag,
      {
        ...wrapperProps,
        ref,
        'aria-busy': isLoading || wrapperProps['aria-busy'] || undefined,
        className: cn(
          'flex min-w-0 flex-col gap-3',
          id && 'scroll-mt-20',
          className,
        ),
        'data-card-index': index,
        'data-testid': dataTestId,
        id,
      },
      <div className="flex items-start gap-3">{cardHeaderContent}</div>,
      <div className={cardClasses} style={surfaceStyle}>
        {cardContent}
      </div>,
    );
  }

  return createElement(
    surfaceTag,
    {
      ...surfaceProps,
      ref,
      'aria-busy': isLoading || surfaceProps['aria-busy'] || undefined,
      className: cardClasses,
      'data-card-index': index,
      'data-testid': dataTestId,
      id,
    },
    cardContent,
  );
});

export default Card;
