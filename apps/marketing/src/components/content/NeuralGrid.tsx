import { cn } from '@helpers/formatting/cn/cn.util';
import type {
  CtaSectionProps,
  WebSectionProps,
} from '@props/website/neural-grid.props';
import {
  GridFrame,
  GridFrameCell,
  type GridFrameColumns,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import type { VariantProps } from 'class-variance-authority';
import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { neuralGridItemVariants } from './neural-grid.variants';

/* NeuralGrid */

export interface NeuralGridProps extends HTMLAttributes<HTMLDivElement> {
  /** Columns at the widest breakpoint; the grid stacks on phones. */
  columns?: GridFrameColumns;
}

/**
 * A `GridFrame` with one row: cells are split by single 1px rules and the
 * frame carries its corner crosshairs. `className` lands on the grid itself,
 * so callers can still hang `gsap-grid` or a breakpoint override on it.
 */
function NeuralGrid({
  children,
  className,
  columns = 3,
  ref,
  ...props
}: NeuralGridProps & { ref?: Ref<HTMLDivElement> }) {
  return (
    <GridFrame>
      <GridFrameRow
        className={className}
        columns={columns}
        ref={ref}
        {...props}
      >
        {children}
      </GridFrameRow>
    </GridFrame>
  );
}
NeuralGrid.displayName = 'NeuralGrid';

/* NeuralGridItem */

export interface NeuralGridItemProps
  extends Omit<HTMLAttributes<HTMLElement>, 'title'>,
    VariantProps<typeof neuralGridItemVariants> {
  /** Optional icon component */
  icon?: React.ComponentType<{ className?: string }>;
  /** Item title */
  title?: ReactNode;
  /** Item description */
  description?: ReactNode;
}

function NeuralGridItem({
  className,
  padding,
  align,
  icon: Icon,
  title,
  description,
  children,
  ref,
  ...props
}: NeuralGridItemProps & { ref?: Ref<HTMLElement> }) {
  return (
    <GridFrameCell
      className={cn(neuralGridItemVariants({ align, padding }), className)}
      isInteractive
      padding="none"
      ref={ref}
      {...props}
    >
      {Icon && (
        <Icon className="mb-4 size-5 text-muted-foreground transition-colors group-hover:text-foreground" />
      )}
      {title && (
        <Heading as="h3" className="mb-2" size="lg">
          {title}
        </Heading>
      )}
      {description && (
        <Text as="p" color="muted" size="sm">
          {description}
        </Text>
      )}
      {children}
    </GridFrameCell>
  );
}
NeuralGridItem.displayName = 'NeuralGridItem';

/* WebSection */

const bgClasses = {
  bordered: 'border-t border-border',
  default: '',
  subtle: 'bg-gray-100',
} as const;

/**
 * Section rhythm. Each step halves below `md`: 128px of air above and below a
 * section is a chapter break on a desktop, but on a phone it is most of a
 * screen of nothing between two headings.
 */
const pyClasses = {
  lg: 'py-16 md:py-32',
  md: 'py-12 md:py-20',
  // For a section that has to sit high on the page — a pricing table a visitor
  // came to read, not a chapter break.
  sm: 'py-8 md:py-10',
  xl: 'py-20 md:py-40',
} as const;

const maxWidthClasses = {
  full: '',
  lg: 'max-w-5xl',
  md: 'max-w-4xl',
  sm: 'max-w-3xl',
  xl: 'max-w-6xl',
} as const;

function WebSection({
  className,
  bg = 'default',
  py = 'lg',
  maxWidth = 'lg',
  children,
  ref,
  ...props
}: WebSectionProps & { ref?: Ref<HTMLElement> }) {
  return (
    <section
      className={cn(pyClasses[py], bgClasses[bg], className)}
      ref={ref}
      {...props}
    >
      <div className="container mx-auto px-6">
        <div
          className={cn(
            maxWidthClasses[maxWidth],
            maxWidth !== 'full' && 'mx-auto',
          )}
        >
          {children}
        </div>
      </div>
    </section>
  );
}
WebSection.displayName = 'WebSection';

/* CtaSection */

/**
 * The closing call to action: one framed cell, so the last thing on a page
 * reads as a deliberate plate rather than loose type on the background.
 */
function CtaSection({
  className,
  title,
  description,
  bg = 'default',
  beforeButtons,
  children,
  ref,
  ...props
}: CtaSectionProps & { ref?: Ref<HTMLElement> }) {
  return (
    <section
      className={cn(
        'py-16 md:py-32',
        bg === 'subtle' && 'bg-gray-100',
        className,
      )}
      ref={ref}
      {...props}
    >
      <div className="container mx-auto px-6">
        <GridFrame className="mx-auto max-w-5xl">
          <GridFrameRow>
            <GridFrameCell
              className="px-6 py-12 text-center sm:px-12 md:py-20"
              padding="none"
            >
              <div className="mx-auto max-w-3xl">
                <Heading as="h2" className="mb-8" size="section">
                  {title}
                </Heading>
                {description && (
                  <Text as="p" className="mb-8 sm:mb-12" variant="lede">
                    {description}
                  </Text>
                )}
                {beforeButtons}
                <div className="flex flex-col justify-center gap-4 sm:flex-row">
                  {children}
                </div>
              </div>
            </GridFrameCell>
          </GridFrameRow>
        </GridFrame>
      </div>
    </section>
  );
}
CtaSection.displayName = 'CtaSection';

export type {
  CtaSectionProps,
  WebSectionProps,
} from '@props/website/neural-grid.props';

export { CtaSection, NeuralGrid, NeuralGridItem, WebSection };
