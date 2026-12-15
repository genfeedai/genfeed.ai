'use client';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { MetaLine } from '@ui/typography/meta-line';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { filmCopy } from './film-copy';
import type { FilmPerson } from './film-draft';
import { LOOKS_NOTE_LENGTH, REQUIRED_LOOKS } from './film-flow';
import { flowCopy, LOOKS, local } from './film-flow-copy';

export interface FilmLooksFieldProps {
  locale: MarketingLocale;
  person: FilmPerson;
  onChange: (looks: FilmPerson['looks']) => void;
}

/** What a character looks like, tapped instead of described. */
export function FilmLooksField({
  locale,
  person,
  onChange,
}: FilmLooksFieldProps) {
  const t = flowCopy(locale);
  const { looks, name } = person;
  const label = (field: keyof typeof LOOKS) =>
    field === 'age' ? filmCopy(locale).t('age') : t(field);
  const tiles = (field: keyof typeof LOOKS) =>
    Object.entries(LOOKS[field]).map(([value, look]) => (
      <OptionTile
        key={value}
        className="w-auto min-h-11"
        title={local(look.label, locale)}
        value={value}
      />
    ));
  return (
    <fieldset className="space-y-4 rounded-xl border border-border p-4">
      <legend className="px-1 text-lg font-semibold">{name}</legend>
      {REQUIRED_LOOKS.map((field) => (
        <div className="space-y-2" key={field}>
          <p className="text-sm font-medium">{label(field)}</p>
          <OptionTileGroup
            ariaLabel={`${name}: ${label(field)}`}
            value={looks[field]}
            onValueChange={(value) => onChange({ ...looks, [field]: value })}
          >
            {tiles(field)}
          </OptionTileGroup>
        </div>
      ))}
      <div className="space-y-2">
        <MetaLine
          as="p"
          className="text-sm font-medium"
          isInline
          items={[label('details'), filmCopy(locale).t('optional')]}
        />
        <OptionTileGroup
          ariaLabel={`${name}: ${label('details')}`}
          type="multiple"
          value={(looks.details ?? '').split(' ').filter(Boolean)}
          onValueChange={(values) =>
            onChange({ ...looks, details: values.join(' ') })
          }
        >
          {tiles('details')}
        </OptionTileGroup>
      </div>
      <Input
        aria-label={`${name}: ${t('note')}`}
        maxLength={LOOKS_NOTE_LENGTH}
        placeholder={t('note')}
        size="touch"
        value={looks.note ?? ''}
        onChange={(e) => onChange({ ...looks, note: e.target.value })}
      />
    </fieldset>
  );
}
