import {
  pinSources,
  SOURCE_NAMESPACES,
  type SourceNamespace,
} from '../src/i18n/copy/source-pins';
import {
  LOCALIZED_MARKETING_LOCALES,
  type LocalizedMarketingLocale,
} from '../src/i18n/locale-codes';

/**
 * `bun run i18n:pin [namespace...] [locale...]`
 *
 * Records that the translations have been brought up to the current English.
 * Run it only after the French, German and Spanish copy were updated.
 */
const args = process.argv.slice(2);
const namespaces = args.filter((arg): arg is SourceNamespace =>
  (SOURCE_NAMESPACES as readonly string[]).includes(arg),
);
const locales = args.filter((arg): arg is LocalizedMarketingLocale =>
  (LOCALIZED_MARKETING_LOCALES as readonly string[]).includes(arg),
);
const unknown = args.filter(
  (arg) =>
    !namespaces.includes(arg as SourceNamespace) &&
    !locales.includes(arg as LocalizedMarketingLocale),
);

if (unknown.length > 0) {
  process.stderr.write(
    `Unknown: ${unknown.join(', ')}. Namespaces: ${SOURCE_NAMESPACES.join(', ')}. Locales: ${LOCALIZED_MARKETING_LOCALES.join(', ')}.\n`,
  );
  process.exit(1);
}

pinSources(
  namespaces.length > 0 ? namespaces : undefined,
  locales.length > 0 ? locales : undefined,
);
process.stdout.write('Pinned the translations to the current English.\n');
