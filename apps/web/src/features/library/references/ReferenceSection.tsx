import type { ReactNode } from 'react';

/** A heading with its one action on the right, and what it names under it. */
export default function ReferenceSection({
  action,
  children,
  title,
}: {
  readonly action?: ReactNode;
  readonly children: ReactNode;
  readonly title: string;
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="min-w-0 truncate text-sm font-medium text-foreground">
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}
