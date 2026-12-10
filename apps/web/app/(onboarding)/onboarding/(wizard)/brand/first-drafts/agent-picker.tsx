'use client';

import {
  STARTER_PAY_USD,
  STARTER_VALUE_USD,
} from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { CardPadding } from '@genfeedai/contracts';
import { CONNECT_CLIENTS } from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';
import { formatPrice } from '@genfeedai/pricing';
import { useThemeLogo } from '@hooks/ui/use-theme-logo/use-theme-logo';
import Card from '@ui/card/Card';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { ChevronRight } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { FirstDraftsAgentPickerProps } from '@/features/onboarding/props/first-drafts.props';
import AgentClientMark from './agent-client-mark';
import StepHeader from './step-header';

/**
 * The first screen for a member who never paid: Genfeed runs inside their AI
 * agent, so they pick the one they work in, or stay right here. The $5 trial
 * shows here, before any choice, so nobody finds out after connecting.
 */
export default function AgentPicker({
  onPick,
  onUseHere,
}: FirstDraftsAgentPickerProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.agents');
  const logoUrl = useThemeLogo();

  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-5 py-2">
      <StepHeader description={t('description')} title={t('title')} />
      <Alert variant="warning">
        <AlertTitle>
          {t('trialTitle', {
            pay: formatPrice(STARTER_PAY_USD),
            value: formatPrice(STARTER_VALUE_USD),
          })}
        </AlertTitle>
        <AlertDescription>{t('trialBody')}</AlertDescription>
      </Alert>
      <ul
        aria-label={t('listLabel')}
        className="grid grid-cols-1 gap-2 sm:grid-cols-3"
      >
        {CONNECT_CLIENTS.map((client) => (
          <li key={client.id}>
            <Card
              aria-label={client.label}
              className="w-full"
              data-testid={`onboarding-agent-${client.id}`}
              onClick={() => onPick(client.id)}
              padding={CardPadding.SM}
            >
              <span className="flex items-center gap-3">
                <AgentClientMark client={client} />
                <span className="text-sm font-medium">{client.label}</span>
              </span>
            </Card>
          </li>
        ))}
      </ul>
      <Card
        aria-label={t('hereTitle')}
        className="w-full"
        data-testid="onboarding-agent-here"
        onClick={onUseHere}
        padding={CardPadding.MD}
      >
        <span className="flex items-center gap-3">
          <span className="inline-grid size-9 shrink-0 place-items-center rounded-md border border-border bg-background">
            {logoUrl && (
              <Image
                alt=""
                className="dark:invert"
                height={20}
                src={logoUrl}
                width={20}
              />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">{t('hereTitle')}</span>
            <span className="text-xs text-muted-foreground">
              {t('hereDescription')}
            </span>
          </span>
          <ChevronRight
            aria-hidden="true"
            className="size-4 text-muted-foreground"
          />
        </span>
      </Card>
    </div>
  );
}
