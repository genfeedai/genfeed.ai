import type { ReactNode } from 'react';

/** The title and one sentence that open every onboarding step. */
export default function StepHeader({
  description,
  title,
}: {
  description?: ReactNode;
  title: string;
}) {
  return (
    <header className="flex min-w-0 flex-col gap-2">
      <h1 className="text-balance text-2xl font-semibold tracking-tight text-foreground">
        {title}
      </h1>
      {description ? (
        <p className="max-w-xl text-sm text-muted-foreground">{description}</p>
      ) : null}
    </header>
  );
}
