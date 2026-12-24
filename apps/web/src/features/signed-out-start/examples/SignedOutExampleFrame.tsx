'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import Container from '@ui/layout/container/Container';
import PromptBarSuggestions from '@ui/prompt-bars/components/suggestions/PromptBarSuggestions';
import { CalendarDays, ChartPie, Library } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { SignedOutExampleFrameProps } from '../props/signed-out-examples.props';
import { useSignedOutThread } from '../signed-out-thread.context';

const SECTIONS = {
  analytics: { icon: ChartPie, messageKey: 'appRail.analytics.label' },
  library: { icon: Library, messageKey: 'appRail.library.label' },
  publishing: { icon: CalendarDays, messageKey: 'appSidebar.calendar' },
} as const;

const IDEA_KEYS = ['first', 'second', 'third'] as const;

/** An app page before an account: whose work it shows and what to ask for. */
export default function SignedOutExampleFrame({
  children,
  left,
  right,
  section,
}: SignedOutExampleFrameProps) {
  const t = useTranslations('common.signedOutStart.examples');
  const translate = useTranslations('common');
  const router = useRouter();
  const { onSend } = useSignedOutThread();
  const { icon, messageKey } = SECTIONS[section];

  return (
    <Container
      icon={icon}
      label={translate(messageKey)}
      left={left}
      right={right}
    >
      <div className="max-w-6xl space-y-6">
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">{t(`${section}.title`)}</h2>
            <p className="text-sm text-muted-foreground">
              {t(`${section}.description`)}
            </p>
          </div>
          <PromptBarSuggestions
            className="justify-start"
            onSuggestionSelect={({ prompt }) => {
              onSend(prompt);
              router.push(APP_ROUTES.LOGIN_START);
            }}
            suggestions={IDEA_KEYS.map((key) => {
              const idea = t(`${section}.ideas.${key}`);
              return { id: key, label: idea, prompt: idea };
            })}
          />
        </div>
        {children}
      </div>
    </Container>
  );
}
