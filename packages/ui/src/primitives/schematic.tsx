import { CardVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import {
  CARD_SURFACE_BASE_CLASS,
  CARD_SURFACE_VARIANT_CLASSES,
} from '@ui/styles/card-surface';
import type { ElementType, HTMLAttributes, ReactNode, Ref } from 'react';

export type SchematicPadding = 'lg' | 'md' | 'none' | 'sm';
export type SchematicConnectorOrientation = 'horizontal' | 'vertical';

const SCHEMATIC_PADDING_CLASSES: Record<SchematicPadding, string> = {
  lg: 'p-8',
  md: 'p-6',
  none: 'p-0',
  sm: 'p-4',
};

/** 1px dots on a 16px pitch, drawn in the border token. */
const SCHEMATIC_DOT_GRID_CLASS =
  'bg-[radial-gradient(hsl(var(--border))_1px,transparent_1px)] bg-[size:16px_16px]';

export interface SchematicProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
  padding?: SchematicPadding;
  ref?: Ref<HTMLDivElement>;
}

/** Dot-grid canvas for node-and-wire diagrams of how the product works. */
function Schematic({
  children,
  className,
  padding = 'md',
  ref,
  ...props
}: SchematicProps) {
  return (
    <div
      className={cn(
        'relative bg-background',
        SCHEMATIC_DOT_GRID_CLASS,
        SCHEMATIC_PADDING_CLASSES[padding],
        className,
      )}
      data-slot="schematic"
      ref={ref}
      {...props}
    >
      {children}
    </div>
  );
}

Schematic.displayName = 'Schematic';

export interface SchematicNodeProps extends HTMLAttributes<HTMLElement> {
  as?: ElementType;
  children?: ReactNode;
  /** Marks the node on the live path with a stronger ring. */
  isActive?: boolean;
  ref?: Ref<HTMLElement>;
}

function SchematicNode({
  as: Component = 'div',
  children,
  className,
  isActive = false,
  ref,
  ...props
}: SchematicNodeProps) {
  return (
    <Component
      className={cn(
        CARD_SURFACE_BASE_CLASS,
        CARD_SURFACE_VARIANT_CLASSES[CardVariant.DEFAULT],
        'p-3',
        isActive && 'shadow-border-strong',
        className,
      )}
      data-active={isActive ? 'true' : undefined}
      data-slot="schematic-node"
      ref={ref}
      {...props}
    >
      {children}
    </Component>
  );
}

SchematicNode.displayName = 'SchematicNode';

export interface SchematicConnectorProps
  extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  isActive?: boolean;
  isDashed?: boolean;
  orientation?: SchematicConnectorOrientation;
  ref?: Ref<HTMLSpanElement>;
}

/**
 * A 1px wire between two nodes, with a dot at each end. It stretches to fill
 * its flex or grid track along its orientation.
 */
function SchematicConnector({
  className,
  isActive = false,
  isDashed = false,
  orientation = 'horizontal',
  ref,
  ...props
}: SchematicConnectorProps) {
  const isHorizontal = orientation === 'horizontal';
  const endpointClassNames = isHorizontal
    ? ['left-0 top-0', 'right-0 top-0']
    : ['left-0 top-0', 'bottom-0 left-0'];

  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative block shrink-0',
        isHorizontal ? 'h-[5px] w-full min-w-6' : 'h-full min-h-6 w-[5px]',
        isActive
          ? 'stroke-foreground text-foreground'
          : 'stroke-border-strong text-border-strong',
        className,
      )}
      data-active={isActive ? 'true' : undefined}
      data-orientation={orientation}
      data-slot="schematic-connector"
      ref={ref}
      {...props}
    >
      <svg
        aria-hidden="true"
        className="absolute inset-0 size-full overflow-visible"
        data-slot="schematic-connector-wire"
        fill="none"
        focusable="false"
      >
        <line
          strokeDasharray={isDashed ? '4 3' : undefined}
          strokeWidth={1}
          x1={isHorizontal ? '0' : '50%'}
          x2={isHorizontal ? '100%' : '50%'}
          y1={isHorizontal ? '50%' : '0'}
          y2={isHorizontal ? '50%' : '100%'}
        />
      </svg>
      {endpointClassNames.map((positionClassName) => (
        <svg
          aria-hidden="true"
          className={cn('absolute', positionClassName)}
          data-slot="schematic-connector-endpoint"
          fill="currentColor"
          focusable="false"
          height={5}
          key={positionClassName}
          viewBox="0 0 5 5"
          width={5}
        >
          <circle cx={2.5} cy={2.5} r={2.5} />
        </svg>
      ))}
    </span>
  );
}

SchematicConnector.displayName = 'SchematicConnector';

export { Schematic, SchematicConnector, SchematicNode };
