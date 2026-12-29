'use client';

import { AgentChatStartLayout } from '@genfeedai/agent/components/AgentChatStartLayout';
import { AtSign, Globe, MessageCircleQuestion } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { OnboardingFirstQuestionProps } from '@/features/onboarding/props/first-drafts.props';
import OnboardingAccountAnswer from './onboarding-account-answer';
import OnboardingExamplePost from './onboarding-example-post';
import OnboardingStartOption from './onboarding-start-option';

/**
 * The first screen of the onboarding: one finished post, then one question with
 * three answers. A tap is enough; only a website and an account ask for more.
 */
export default function OnboardingFirstQuestion({
  brandId,
  entry,
  error,
  isBusy,
  link,
  onAnswer,
  onXHandle,
  submitLabel,
  websiteField,
}: OnboardingFirstQuestionProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.start');

  return (
    <AgentChatStartLayout
      composer={
        <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
          {entry === null ? (
            <>
              <OnboardingExamplePost />
              <div className="flex flex-col gap-2">
                <OnboardingStartOption
                  description={
                    link
                      ? t('website.found', { link })
                      : t('website.description')
                  }
                  icon={
                    <Globe aria-hidden="true" className="size-5 shrink-0" />
                  }
                  isDisabled={isBusy}
                  onClick={() => onAnswer('website')}
                  testId="onboarding-start-website"
                  title={t('website.title')}
                />
                <OnboardingStartOption
                  description={t('account.description')}
                  icon={
                    <AtSign aria-hidden="true" className="size-5 shrink-0" />
                  }
                  isDisabled={isBusy}
                  onClick={() => onAnswer('account')}
                  testId="onboarding-start-account"
                  title={t('account.title')}
                />
                <OnboardingStartOption
                  description={t('none.description')}
                  icon={
                    <MessageCircleQuestion
                      aria-hidden="true"
                      className="size-5 shrink-0"
                    />
                  }
                  isDisabled={isBusy}
                  onClick={() => onAnswer('no_website')}
                  testId="onboarding-start-none"
                  title={t('none.title')}
                />
              </div>
            </>
          ) : entry === 'website' ? (
            <div className="flex flex-col gap-3">
              <p className="text-center text-sm text-muted-foreground">
                {t('website.hint')}
              </p>
              {websiteField}
            </div>
          ) : (
            <OnboardingAccountAnswer
              brandId={brandId}
              isBusy={isBusy}
              onAnswer={onAnswer}
              onXHandle={onXHandle}
              submitLabel={submitLabel}
            />
          )}
          {error}
        </div>
      }
      title={t(
        entry === null
          ? 'question.title'
          : entry === 'website'
            ? 'website.question'
            : 'account.question',
      )}
    >
      {null}
    </AgentChatStartLayout>
  );
}
