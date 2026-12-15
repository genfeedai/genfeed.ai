'use client';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { Textarea } from '@ui/primitives/textarea';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { useState } from 'react';
import { type FilmChoiceStep, suggestionOf } from './film-flow';
import { flowCopy, local } from './film-flow-copy';
import type { FilmQuestion } from './film-questions';

const OWN = 'own';
const OPEN = 'open';

/** The buyer asked to write, so the keyboard opens with the field. */
const focusField = (field: HTMLTextAreaElement | null) => field?.focus();

export interface FilmChoiceFieldProps {
  /** Undefined until the buyer answers; empty when they leave it to us. */
  answer: string | undefined;
  locale: MarketingLocale;
  question: FilmQuestion;
  step: FilmChoiceStep;
  onChange: (answer: string | undefined) => void;
  /** A tap answers the question and moves on; the keyboard only answers. */
  onTap: (answer: string) => void;
}

/** One story question as tiles, with room for the buyer's own words. */
export function FilmChoiceField({
  answer,
  locale,
  question,
  step,
  onChange,
  onTap,
}: FilmChoiceFieldProps) {
  const t = flowCopy(locale);
  const ready = suggestionOf(step, answer);
  const isSuggested = step.suggestions !== undefined;
  const [isWriting, setIsWriting] = useState(
    isSuggested && Boolean(answer) && !ready,
  );
  const options = step.suggestions
    ? step.suggestions.map((words) => ({
        value: words[0],
        title: local(words, locale),
      }))
    : (question.options ?? []).map((o) => ({
        value: o.value,
        title: o.label[locale],
      }));
  const answerOf = (value: string) =>
    value === OPEN
      ? ''
      : (options.find((o) => o.value === value)?.[
          isSuggested ? 'title' : 'value'
        ] ?? '');
  const selected = isWriting
    ? OWN
    : ready
      ? ready[0]
      : isSuggested && answer === ''
        ? OPEN
        : answer;
  return (
    <>
      <OptionTileGroup
        ariaLabel={question.label[locale]}
        columns={1}
        value={selected}
        onValueChange={(value) => {
          setIsWriting(value === OWN);
          onChange(value === OWN ? undefined : answerOf(value));
        }}
        onValueTap={(value) => {
          if (value !== OWN) onTap(answerOf(value));
        }}
      >
        {options.map((o) => (
          <OptionTile key={o.value} size="lg" title={o.title} value={o.value} />
        ))}
        {step.isOpen && (
          <OptionTile size="lg" title={t('surprise')} value={OPEN} />
        )}
        {isSuggested && <OptionTile size="lg" title={t('own')} value={OWN} />}
      </OptionTileGroup>
      {isWriting && (
        <Textarea
          ref={focusField}
          aria-label={question.label[locale]}
          maxLength={question.maxLength ?? 400}
          value={answer ?? ''}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
      )}
    </>
  );
}
