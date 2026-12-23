'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Download } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import type { SignedOutThreadProps } from './props/signed-out-start.props';
import SignedOutComposer from './SignedOutComposer';

const SUGGESTION_KEYS = [
  'suggestions.reel',
  'suggestions.clips',
  'suggestions.trends',
  'suggestions.weekly',
] as const;

function scrollReplyIntoView(reply: HTMLDivElement | null) {
  reply?.scrollIntoView({ block: 'nearest' });
}

export default function SignedOutThread({
  draft,
  isDesktop,
  messages,
  onDraftChange,
  onSend,
  signInHref,
}: SignedOutThreadProps) {
  const t = useTranslations('common.signedOutStart');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  function sendDraft() {
    const message = draft.trim();
    if (message) {
      onSend(message);
      onDraftChange('');
    }
  }

  function fillDraft(suggestion: string) {
    onDraftChange(suggestion);
    textareaRef.current?.focus();
  }

  const composer = (
    <SignedOutComposer
      onChange={onDraftChange}
      onSend={sendDraft}
      textareaRef={textareaRef}
      value={draft}
    />
  );

  if (messages.length === 0) {
    return (
      <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-center gap-5 px-4 py-8">
        <h1 className="text-center text-2xl font-semibold">{t('title')}</h1>
        {composer}
        <div className="grid gap-2 sm:grid-cols-2">
          {SUGGESTION_KEYS.map((key) => (
            <Button
              key={key}
              className="h-auto min-h-9 justify-start whitespace-normal text-left"
              onClick={() => fillDraft(t(key))}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              {t(key)}
            </Button>
          ))}
        </div>
        {isDesktop ? null : (
          <Card
            as="section"
            bodyClassName="flex-row flex-wrap items-center justify-between"
            gap={CardGap.MD}
          >
            <div className="text-sm">
              <h2 className="font-medium">{t('macTitle')}</h2>
              <p className="text-muted-foreground">{t('macDescription')}</p>
            </div>
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <a
                href={DESKTOP_DOWNLOAD_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                <Download aria-hidden="true" className="size-4" />
                {t('download')}
              </a>
            </Button>
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col gap-4 px-4 py-4">
      <div className="scroll-fade-bottom flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
        <ol className="flex flex-col gap-3">
          {messages.map((message, index) => (
            <Card
              // biome-ignore lint/suspicious/noArrayIndexKey: messages are only ever appended, and two can be equal
              key={index}
              as="li"
              className="w-fit max-w-[85%] self-end"
              gap={CardGap.NONE}
              padding={CardPadding.SM}
              variant={CardVariant.INSET}
            >
              <p className="ph-no-capture ph-mask whitespace-pre-wrap break-words text-sm leading-6">
                {message}
              </p>
            </Card>
          ))}
        </ol>
        <div
          key={messages.length}
          ref={scrollReplyIntoView}
          className="flex flex-col gap-3"
        >
          <InlineMessage>{t('notSignedIn')}</InlineMessage>
          <div className="flex flex-wrap gap-2">
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
            >
              <Link href={signInHref}>{t('signInAndBuy')}</Link>
            </Button>
            {isDesktop ? null : (
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                <a
                  href={DESKTOP_DOWNLOAD_URL}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {t('getMacApp')}
                </a>
              </Button>
            )}
          </div>
          <InlineMessage role="none" size="xs" tone="muted">
            {t('messageKept')}
          </InlineMessage>
        </div>
      </div>
      {composer}
    </div>
  );
}
