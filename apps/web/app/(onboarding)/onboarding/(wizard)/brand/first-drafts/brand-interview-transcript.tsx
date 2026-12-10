import { AgentChatMessage } from '@genfeedai/agent/components/AgentChatMessage';
import { AGENT_CONVERSATION_TRACK_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import {
  ONBOARDING_BRAND_INTERVIEW_FIELDS,
  ONBOARDING_BRAND_INTERVIEW_OPTIONS,
  type OnboardingBrandInterviewField,
} from '@genfeedai/contracts/constants';
import { useTranslations } from 'next-intl';
import { Fragment } from 'react';
import type { FirstDraftsInterviewTranscriptProps } from '@/features/onboarding/props/first-drafts.props';

export default function BrandInterviewTranscript({
  answers,
  activeField,
}: FirstDraftsInterviewTranscriptProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.interview');
  const label = (field: OnboardingBrandInterviewField, value: string) => {
    const options: readonly string[] =
      ONBOARDING_BRAND_INTERVIEW_OPTIONS[field];
    const index = options.indexOf(value);
    return index < 0 ? value : t(`fields.${field}.options.${index}`);
  };
  return (
    <div className={`${AGENT_CONVERSATION_TRACK_CLASS} flex flex-col gap-5`}>
      {ONBOARDING_BRAND_INTERVIEW_FIELDS.map((field) => {
        const answer = answers[field];
        if (!answer && activeField !== field) return null;
        return (
          <Fragment key={field}>
            <AgentChatMessage
              isReadOnly
              showFooter={false}
              message={{
                id: `${field}-question`,
                threadId: 'brand-interview',
                role: 'assistant',
                content: t(`fields.${field}.question`),
                createdAt: '',
              }}
            />
            {answer && (
              <AgentChatMessage
                isReadOnly
                showFooter={false}
                message={{
                  id: `${field}-answer`,
                  threadId: 'brand-interview',
                  role: 'user',
                  content: Array.isArray(answer)
                    ? answer.map((value) => label(field, value)).join(', ')
                    : label(field, answer),
                  createdAt: '',
                }}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
