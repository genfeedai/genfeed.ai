import { cn } from '@genfeedai/helpers';
import CardIcon from '@ui/card/icon/CardIcon';
import type { ReactNode } from 'react';

export interface LinkCardProps {
  className?: string;
  description?: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  /** Large icon style (for prominent cards) */
  prominent?: boolean;
  trailingIcon?: ReactNode;
}

/** Clickable external link card */
export function LinkCard({
  className,
  description,
  href,
  icon: Icon,
  title,
  prominent,
  trailingIcon,
}: LinkCardProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'flex items-center gap-3 rounded-card shadow-border transition hover:shadow-border-strong hover:bg-muted/20',
        prominent ? 'p-4' : 'p-3',
        className,
      )}
    >
      {prominent ? (
        <CardIcon
          tone="primary"
          size="lg"
          icon={<Icon className="size-5 text-primary" />}
        />
      ) : (
        <Icon className="size-5 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1">
        <div className="font-medium text-foreground">{title}</div>
        {description ? (
          <p
            className={cn(
              prominent ? 'text-sm' : 'text-xs',
              'text-muted-foreground',
            )}
          >
            {description}
          </p>
        ) : null}
      </div>
      {trailingIcon}
    </a>
  );
}
