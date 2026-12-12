import { ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { FirstDraftsContextFormProps } from '@/features/onboarding/props/first-drafts.props';

const GOALS = ['grow', 'sell', 'authority'] as const;
const TONES = ['keep', 'casual', 'professional'] as const;
const MAX_GOALS = 3;
const MAX_SUGGESTIONS = 3;

function Suggestions({
  onPick,
  values,
}: {
  onPick: (value: string) => void;
  values: readonly string[];
}) {
  const t = useTranslations('pages.onboarding.firstDrafts.context');
  if (values.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">{t('suggested')}</span>
      {values.slice(0, MAX_SUGGESTIONS).map((value) => (
        <Button
          key={value}
          label={value}
          variant={ButtonVariant.SECONDARY}
          onClick={() => onPick(value)}
        />
      ))}
    </div>
  );
}

export default function ContextForm({
  audienceSuggestions,
  hasError,
  initial,
  isScanFailed,
  isWebsiteMissing,
  offerSuggestions,
  onCancel,
  onSubmit,
}: FirstDraftsContextFormProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const [audience, setAudience] = useState(initial?.audience ?? '');
  const [offer, setOffer] = useState(initial?.offer ?? '');
  const [goals, setGoals] = useState<(typeof GOALS)[number][]>([]);
  const [tone, setTone] = useState<(typeof TONES)[number]>('keep');

  return (
    <Form
      spacing="section"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({
          ...(audience.trim() ? { audience: audience.trim() } : {}),
          ...(offer.trim() ? { offer: offer.trim() } : {}),
          ...(goals.length > 0
            ? { goals: goals.map((goal) => t(`context.goals.${goal}`)) }
            : {}),
          tone,
        });
      }}
    >
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold">{t('context.title')}</h1>
        <p className="text-muted-foreground">
          {isScanFailed
            ? t('context.scanFailed')
            : isWebsiteMissing
              ? t('context.descriptionNoWebsite')
              : t('context.description')}
        </p>
      </div>

      <Field label={t('context.audience.label')}>
        <Input
          value={audience}
          placeholder={t('context.audience.placeholder')}
          maxLength={200}
          onChange={(event) => setAudience(event.target.value)}
        />
      </Field>
      <Suggestions values={audienceSuggestions} onPick={setAudience} />

      <Field label={t('context.offer.label')}>
        <Input
          value={offer}
          placeholder={t('context.offer.placeholder')}
          maxLength={200}
          onChange={(event) => setOffer(event.target.value)}
        />
      </Field>
      <Suggestions values={offerSuggestions} onPick={setOffer} />

      <Field label={t('context.goals.label')}>
        <OptionTileGroup
          ariaLabel={t('context.goals.label')}
          columns={2}
          onValueChange={(next) => setGoals(next.slice(0, MAX_GOALS))}
          type="multiple"
          value={goals}
        >
          {GOALS.map((goal) => (
            <OptionTile
              key={goal}
              size="sm"
              title={t(`context.goals.${goal}`)}
              value={goal}
            />
          ))}
        </OptionTileGroup>
      </Field>

      <Field label={t('context.tone.label')}>
        <OptionTileGroup
          ariaLabel={t('context.tone.label')}
          columns={2}
          onValueChange={setTone}
          value={tone}
        >
          {TONES.map((option) => (
            <OptionTile
              key={option}
              size="sm"
              title={t(`context.tone.${option}`)}
              value={option}
            />
          ))}
        </OptionTileGroup>
      </Field>

      {hasError ? (
        <InlineMessage tone="error">{t('errors.generate')}</InlineMessage>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" label={t('context.submit')} />
        {onCancel ? (
          <Button
            variant={ButtonVariant.GHOST}
            label={t('context.cancel')}
            onClick={onCancel}
          />
        ) : null}
      </div>
    </Form>
  );
}
