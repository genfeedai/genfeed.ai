import { FILM_FORMATS, type FilmFormat } from '@genfeedai/contracts/constants';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { flowCopy } from './film-flow-copy';

/** Most people watch on the device they order from: a mouse means a wide screen. */
export function deviceFilmFormat(): FilmFormat {
  return window.matchMedia('(pointer: fine)').matches
    ? 'landscape'
    : 'portrait';
}

/** The one format the film is drawn and filmed in. */
export function FilmFormatField({
  isDisabled,
  locale,
  onChange,
  value,
}: {
  isDisabled?: boolean;
  locale: MarketingLocale;
  onChange: (format: FilmFormat) => void;
  value: FilmFormat;
}) {
  const f = flowCopy(locale);
  return (
    <section className="space-y-3">
      <h2 className="font-medium">{f('format')}</h2>
      <OptionTileGroup<FilmFormat>
        ariaLabel={f('format')}
        columns={2}
        isDisabled={isDisabled}
        onValueChange={onChange}
        value={value}
      >
        {FILM_FORMATS.map((format) => (
          <OptionTile
            description={f(`${format}Note`)}
            key={format}
            title={f(format)}
            value={format}
          />
        ))}
      </OptionTileGroup>
      <p className="text-sm text-foreground/70">{f('formatHelp')}</p>
    </section>
  );
}
