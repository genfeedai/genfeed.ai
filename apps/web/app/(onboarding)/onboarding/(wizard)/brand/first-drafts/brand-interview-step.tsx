import { AGENT_CONVERSATION_TRACK_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import { ButtonVariant } from '@genfeedai/contracts';
import {
  ONBOARDING_BRAND_INTERVIEW_FIELDS,
  ONBOARDING_BRAND_INTERVIEW_INPUT_LIMIT,
  ONBOARDING_BRAND_INTERVIEW_OPTIONS,
} from '@genfeedai/contracts/constants';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import Spinner from '@ui/primitives/spinner';
import PromptBarSuggestions from '@ui/prompt-bars/components/suggestions/PromptBarSuggestions';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { FirstDraftsInterviewProps } from '@/features/onboarding/props/first-drafts.props';
import { useBrandInterview } from '@/hooks/utils/use-brand-interview/use-brand-interview';
import BrandInterviewTranscript from './brand-interview-transcript';
import StepHeader from './step-header';

export default function BrandInterviewStep({
  brandId,
  onComplete,
  initialAnswers,
}: FirstDraftsInterviewProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.interview');
  const interview = useBrandInterview(brandId, true);
  const [inputField, setInputField] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const answers = ONBOARDING_BRAND_INTERVIEW_FIELDS.every(
    (key) => initialAnswers[key],
  )
    ? initialAnswers
    : interview.answeredFields;
  const field = ONBOARDING_BRAND_INTERVIEW_FIELDS.find((key) => !answers[key]);
  const canInput = field === 'description' || field === 'audience';
  const complete = !field || interview.status === 'complete';
  const active = !complete && interview.status === 'in_progress';
  const submit = async (value: string) => {
    if (!field) return;
    const result = await interview.submitAnswer(value, field, true);
    if (result?.isComplete) onComplete(result.answeredFields ?? {});
  };
  return (
    <section
      className="mx-auto flex max-w-3xl flex-col gap-6"
      aria-label={t('title')}
    >
      <StepHeader title={t('title')} description={t('description')} />
      <BrandInterviewTranscript
        answers={answers}
        activeField={active ? field : undefined}
      />
      <div className={`${AGENT_CONVERSATION_TRACK_CLASS} flex flex-col gap-4`}>
        {interview.error && (
          <Alert variant="destructive">
            <AlertDescription>{t('error')}</AlertDescription>
          </Alert>
        )}
        {interview.isLoading ? (
          <Spinner ariaLabel={t('saving')} />
        ) : !complete && interview.status === 'idle' ? (
          <Button
            onClick={() => void interview.startInterview()}
            label={t('start')}
          />
        ) : null}
        {active && field && (
          <>
            <PromptBarSuggestions
              variant="cards"
              isDisabled={interview.isLoading}
              suggestions={ONBOARDING_BRAND_INTERVIEW_OPTIONS[field].map(
                (value, index) => ({
                  id: `${field}-${index}`,
                  label: t(`fields.${field}.options.${index}`),
                  prompt: value,
                }),
              )}
              onSuggestionSelect={(item) => void submit(item.prompt)}
            />
            {canInput && inputField !== field && (
              <Button
                variant={ButtonVariant.SECONDARY}
                isDisabled={interview.isLoading}
                label={t('input')}
                onClick={() => {
                  setInput('');
                  setInputField(field);
                }}
              />
            )}
            {canInput && inputField === field && (
              <Form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (input.trim()) void submit(input.trim());
                }}
              >
                <Field label={t(`fields.${field}.question`)}>
                  <Input
                    value={input}
                    maxLength={ONBOARDING_BRAND_INTERVIEW_INPUT_LIMIT}
                    onChange={(event) => setInput(event.target.value)}
                    disabled={interview.isLoading}
                    autoFocus
                  />
                </Field>
                <p className="text-xs text-muted-foreground">
                  {t('limit', {
                    count: ONBOARDING_BRAND_INTERVIEW_INPUT_LIMIT,
                  })}
                </p>
                <Button
                  type="submit"
                  isDisabled={!input.trim() || interview.isLoading}
                  label={t('save')}
                />
              </Form>
            )}
          </>
        )}
        {complete && (
          <Button onClick={() => onComplete(answers)} label={t('review')} />
        )}
      </div>
    </section>
  );
}
