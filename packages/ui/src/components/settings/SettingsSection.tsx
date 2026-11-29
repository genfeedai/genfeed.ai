import { cn } from '@genfeedai/helpers';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import type { ElementType, ReactNode } from 'react';
import { useId } from 'react';

export interface SettingsSectionProps {
  /** Sits to the right of the title: a link, a button, a status. */
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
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

/**
 * A titled group of settings rows on the page background. It has no surface:
 * the title names the group and the rows underneath are the controls, so no
 * input sits in a box of its own. Rows are spaced, never ruled.
 *
 * A settings page is a `flex flex-col gap-10` stack of these.
 */
export default function SettingsSection({
  action,
  children,
  className,
  'data-testid': dataTestId,
  description,
  id,
  title,
  titleAs,
  variant = 'section',
}: SettingsSectionProps) {
  const titleId = useId();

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
                className="text-xs font-semibold uppercase tracking-label text-muted-foreground"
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
      {children ? <div className="flex flex-col gap-5">{children}</div> : null}
    </section>
  );
}
