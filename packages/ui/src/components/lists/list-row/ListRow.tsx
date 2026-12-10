import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  ListRowFrameProps,
  ListRowProps,
} from '@genfeedai/props/ui/lists/list-row.props';
import { Button as BaseButton } from '@ui/primitives/button';
import Link from 'next/link';
import type { ReactElement } from 'react';

const DENSITY_CLASSES: Record<'compact' | 'comfortable', string> = {
  comfortable: 'p-4',
  compact: 'px-4 py-2.5 sm:px-5',
};

const BASE_CLASSES =
  'block w-full border-b border-border text-left transition-colors duration-150 last:border-b-0';

function ListRowContent({
  description,
  leading,
  meta,
  title,
  trailing,
}: Pick<
  ListRowProps,
  'description' | 'leading' | 'meta' | 'title' | 'trailing'
>) {
  return (
    <div className="flex items-start gap-3">
      {leading}

      <div className="min-w-0 flex-1">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
          {title}
        </p>
        {description ? (
          <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
            {description}
          </p>
        ) : null}
        {meta ? (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {meta}
          </div>
        ) : null}
      </div>

      {trailing ? <div className="shrink-0 self-center">{trailing}</div> : null}
    </div>
  );
}

export function ListRow(props: ListRowProps): ReactElement {
  const {
    className,
    density = 'comfortable',
    description,
    leading,
    meta,
    title,
    trailing,
    'data-testid': dataTestId,
  } = props;

  const rowClassName = cn(
    BASE_CLASSES,
    DENSITY_CLASSES[density],
    Boolean(props.onClick || props.href) && 'hover:bg-hover',
    className,
  );

  if (props.onClick) {
    return (
      <BaseButton
        ariaLabel={props.ariaLabel}
        className={rowClassName}
        data-testid={dataTestId}
        onClick={() => props.onClick?.()}
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
      >
        <ListRowContent
          description={description}
          leading={leading}
          meta={meta}
          title={title}
          trailing={trailing}
        />
      </BaseButton>
    );
  }

  if (props.href) {
    return (
      <Link
        aria-label={props.ariaLabel}
        className={rowClassName}
        data-testid={dataTestId}
        href={props.href}
      >
        <ListRowContent
          description={description}
          leading={leading}
          meta={meta}
          title={title}
          trailing={trailing}
        />
      </Link>
    );
  }

  return (
    <div className={rowClassName} data-testid={dataTestId}>
      <ListRowContent
        description={description}
        leading={leading}
        meta={meta}
        title={title}
        trailing={trailing}
      />
    </div>
  );
}

/**
 * The bordered frame a list of rows sits in: rounded border, card surface,
 * rows divided by their own bottom border. For things you can add or open
 * (providers, agents), never records: records use the shared table.
 */
export function ListRowFrame({
  children,
  'data-testid': dataTestId,
}: ListRowFrameProps): ReactElement {
  return (
    <div
      className="overflow-hidden rounded-card border border-border bg-card"
      data-testid={dataTestId}
    >
      {children}
    </div>
  );
}

export default ListRow;
