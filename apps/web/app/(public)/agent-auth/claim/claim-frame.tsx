'use client';

import { CardGap, CardPadding } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import { KeyRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import AuthFormLayout from '@/components/layouts/auth/AuthFormLayout';
import type { AgentAuthClaimFrameProps } from '@/features/auth/props/workspace-claim.props';

/**
 * The claim page's own frame: logo, heading, card and footer. The loaded page
 * and the prerendered fallback share it, so the content swaps in without the
 * page moving (#10886).
 */
export default function AgentAuthClaimFrame({
  children,
  variant = 'claim',
}: AgentAuthClaimFrameProps) {
  const translate = useTranslations('common.agentAuth');

  return (
    <AuthFormLayout>
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 text-center">
          <CardIcon
            className="mb-5 inline-flex"
            tone="neutral"
            size="xl"
            isBordered
            icon={
              <KeyRound
                className="size-5 text-muted-foreground"
                aria-hidden="true"
              />
            }
          />
          <h1 className="mb-1.5 text-xl font-semibold tracking-tight text-balance">
            {translate(`${variant}.title`)}
          </h1>
          <p className="text-sm text-muted-foreground">
            {translate(`${variant}.description`)}
          </p>
        </div>

        <Card padding={CardPadding.XL} gap={CardGap.LG}>
          {children}
        </Card>

        <p className="mt-5 text-center text-2xs leading-relaxed text-muted-foreground/50">
          {translate(`${variant}.footer`)}
        </p>
      </div>
    </AuthFormLayout>
  );
}
