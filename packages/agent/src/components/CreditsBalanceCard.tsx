'use client';

import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { CardGap, CardVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { Progress } from '@ui/primitives/progress';
import { DollarSign } from 'lucide-react';
import type { ReactElement } from 'react';

interface CreditsBalanceCardProps {
  action: AgentUiActionOf<'credits_balance_card'>;
}

export function CreditsBalanceCard({
  action,
}: CreditsBalanceCardProps): ReactElement {
  const { orgHref } = useOrgUrl();
  const billingHref = orgHref(APP_ROUTES.SETTINGS.CREDITS);
  const balance = action.balance ?? 0;
  const usagePercent = action.usagePercent ?? 0;
  const usageLabel = action.usageLabel ?? `${usagePercent}% used`;

  const barTone =
    usagePercent >= 90
      ? 'destructive'
      : usagePercent >= 70
        ? 'warning'
        : 'success';

  return (
    <Card className="my-2" gap={CardGap.NONE} variant={CardVariant.BORDERED}>
      <div className="mb-3 flex items-center gap-2">
        <DollarSign className="size-5 text-muted-foreground" />
        <h3 className="text-sm font-semibold">
          {action.title || 'Credits Balance'}
        </h3>
      </div>

      {action.description && (
        <p className="mb-3 text-xs text-muted-foreground">
          {action.description}
        </p>
      )}

      <div className="mb-3">
        <MetricCard
          appearance="inset"
          label="credits remaining"
          value={balance.toLocaleString()}
        />
      </div>

      {/* Usage bar */}
      <div className="mb-3">
        <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>{usageLabel}</span>
        </div>
        <Progress tone={barTone} value={Math.min(usagePercent, 100)} />
      </div>

      {/* Buy Credits CTA */}
      {action.ctas && action.ctas.length > 0 ? (
        <div className="flex gap-2">
          {action.ctas.map((cta) => (
            <a
              key={cta.label}
              href={cta.href}
              className="flex flex-1 items-center justify-center gap-1.5 bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              {cta.label}
            </a>
          ))}
        </div>
      ) : (
        <a
          href={billingHref}
          className="flex w-full items-center justify-center gap-1.5 bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <DollarSign className="size-4" />
          Buy Credits
        </a>
      )}
    </Card>
  );
}
