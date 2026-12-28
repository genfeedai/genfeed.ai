import { cn } from '@genfeedai/helpers';
import { CARD_SURFACE_BASE_CLASS } from '@ui/styles/card-surface';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import type { ElementType, ReactNode } from 'react';
import { createContext, use, useId } from 'react';

export interface SettingsSectionProps {
  /** Sits to the right of the title: a link, a button, a status. */
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Two columns from `sm` up, for a long list of switches. */
  columns?: 1 | 2;
  'data-testid'?: string;
  description?: ReactNode;
  /** Anchor target, so a deep link can scroll to the section. */
  id?: string;
  title?: ReactNode;
  /** The heading element, when the section is the page's title (`h1`). */
  titleAs?: ElementType;
  /**
   * `subsection` is a group inside another section: its title is a quiet
   * label, so the outer title stays the heading of the page region.
   */
  variant?: 'section' | 'subsection';
}

/** True under a section's surface, so a section inside it draws no second one. */
const SettingsSurfaceContext = createContext(false);

/**
 * The group's surface: one card per section, its rows ruled apart. Each child
 * is a row, so a row never draws a box of its own. A child that renders empty
 * takes no space.
 */
const SURFACE_CLASS = cn(
  CARD_SURFACE_BASE_CLASS,
  'flex flex-col divide-y divide-border/60 bg-gray-alpha-100 shadow-border',
  '[&>*]:px-4 [&>*]:py-3.5 [&>*:empty]:hidden',
);

/**
 * The same surface in two columns: each cell rules its own top and left edge,
 * and the surface clips the outer ones.
 */
const TWO_COLUMN_SURFACE_CLASS = cn(
  CARD_SURFACE_BASE_CLASS,
  'overflow-hidden bg-gray-alpha-100 shadow-border',
);
const TWO_COLUMN_GRID_CLASS =
  '-ml-px -mt-px grid sm:grid-cols-2 [&>*]:border-l [&>*]:border-t [&>*]:border-border/60 [&>*]:px-4 [&>*]:py-3.5';

/**
 * A titled group of settings rows. The title and description sit on the page;
 * the rows sit together on one surface, ruled apart, like a desktop app's
 * settings, so no input sits in a box of its own.
 *
 * A `subsection`, or a section inside another section's surface, draws no
 * surface: its rows belong to the surface around it.
 *
 * A settings page is a `flex flex-col gap-10` stack of these.
 */
export default function SettingsSection({
  action,
  children,
  className,
  columns = 1,
  'data-testid': dataTestId,
  description,
  id,
  title,
  titleAs,
  variant = 'section',
}: SettingsSectionProps) {
  const titleId = useId();
  const isInsideSurface = use(SettingsSurfaceContext);
  const hasSurface = variant === 'section' && !isInsideSurface;

  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className={cn('flex min-w-0 scroll-mt-20 flex-col gap-5', className)}
      data-testid={dataTestId}
      id={id}
    >
      {title || description || action ? (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            {!title ? null : variant === 'subsection' ? (
              <Heading
                as={titleAs ?? 'h4'}
                className="text-xs font-semibold text-muted-foreground"
                id={titleId}
                size="sm"
              >
                {title}
              </Heading>
            ) : (
              <Heading as={titleAs ?? 'h3'} id={titleId} size="sm">
                {title}
              </Heading>
            )}
            {description ? (
              <Text as="p" color="muted" size="sm">
                {description}
              </Text>
            ) : null}
          </div>
          {action}
        </div>
      ) : null}
      {!children ? null : hasSurface ? (
        <SettingsSurfaceContext value>
          {columns === 2 ? (
            <div className={TWO_COLUMN_SURFACE_CLASS} data-settings-surface="">
              <div className={TWO_COLUMN_GRID_CLASS}>{children}</div>
            </div>
          ) : (
            <div className={SURFACE_CLASS} data-settings-surface="">
              {children}
            </div>
          )}
        </SettingsSurfaceContext>
      ) : (
        <div className="flex flex-col gap-5">{children}</div>
      )}
    </section>
  );
}
