'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import {
  Popover,
  PopoverPanelContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { AdMultiplierVoiceSelectProps } from '@/features/ad-multiplier/props/ad-multiplier.props';
import StudioIdentityVoiceRow from '@/features/studio/playground/components/StudioIdentityVoiceRow';
import { normalizeIdentityGender } from '@/features/studio/playground/utils/studio-identity-selection';

const PAGE_SIZE = 20;

/** Picks the voice of one new person, with a listen button on every voice. */
export default function AdMultiplierVoiceSelect({
  hasError,
  isLoading,
  onChange,
  person,
  voiceId,
  voices,
}: AdMultiplierVoiceSelectProps) {
  const translate = useTranslations('pages.adMultiplier');
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const matching = useMemo(() => {
    const text = query.trim().toLowerCase();
    const found = text
      ? voices.filter(({ name }) => name.toLowerCase().includes(text))
      : [...voices];
    // The character's own voice is the likeliest pick, so it leads the list.
    return found.sort(
      (a, b) =>
        Number(b.id === person.ownVoiceId) - Number(a.id === person.ownVoiceId),
    );
  }, [person.ownVoiceId, query, voices]);
  const selected = voices.find(({ id }) => id === voiceId);
  const selectedName = selected?.name ?? translate('originalVoice');

  const choose = (nextVoiceId: string | null) => {
    onChange(nextVoiceId);
    setIsOpen(false);
  };

  return (
    <Popover
      modal
      onOpenChange={(isNextOpen) => {
        setIsOpen(isNextOpen);
        setQuery('');
        setLimit(PAGE_SIZE);
      }}
      open={isOpen}
    >
      <PopoverTrigger asChild>
        <Button
          ariaLabel={translate('voiceOf', {
            person: person.name,
            voice: selectedName,
          })}
          className="max-w-48"
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        >
          <span className="truncate">{selectedName}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverPanelContent
        align="end"
        className="flex max-h-[min(26rem,60dvh)] w-[min(28rem,calc(100vw-2rem))] flex-col gap-3 p-3"
      >
        <Input
          aria-label={translate('searchVoices')}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(PAGE_SIZE);
          }}
          placeholder={translate('searchVoices')}
          value={query}
        />
        <div className="flex min-h-0 flex-col gap-1 overflow-y-auto">
          <StudioIdentityVoiceRow
            isSelected={!selected}
            name={translate('originalVoice')}
            onSelect={() => choose(null)}
            source={translate('originalVoiceHint')}
          />
          {matching.slice(0, limit).map((voice) => (
            <StudioIdentityVoiceRow
              gender={normalizeIdentityGender(voice.gender)}
              isSelected={voice.id === voiceId}
              key={voice.id}
              name={voice.name}
              onSelect={() => choose(voice.id)}
              previewUrl={voice.previewUrl}
              source={
                voice.id === person.ownVoiceId
                  ? translate('savedVoice')
                  : voice.source
              }
            />
          ))}
          {matching.length > limit ? (
            <Button
              label={translate('moreVoices')}
              onClick={() => setLimit((current) => current + PAGE_SIZE)}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
            />
          ) : null}
          {matching.length === 0 ? (
            <InlineMessage role="status" size="xs" tone="muted">
              {translate(
                hasError
                  ? 'voicesFailed'
                  : isLoading
                    ? 'voicesLoading'
                    : 'noVoices',
              )}
            </InlineMessage>
          ) : null}
        </div>
      </PopoverPanelContent>
    </Popover>
  );
}
