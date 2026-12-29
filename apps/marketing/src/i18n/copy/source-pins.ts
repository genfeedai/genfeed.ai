import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelPrices } from '@data/model-prices';
import {
  LOCALIZED_MARKETING_LOCALES,
  type LocalizedMarketingLocale,
} from '../locale-codes';
import { getAgentCopy } from './agent';
import { getAgentClientsCopy } from './agent-clients';
import { getChristmasCopy } from './christmas';
import { getChromeCopy } from './chrome';
import { getFaqCategories, getFaqPageCopy } from './faq';
import { getFeaturesCopy } from './features';
import { getHomeCopy } from './home';
import { getPricingCopy } from './pricing';

/**
 * Each translation is pinned to the English it was written from. When English
 * changes, the pin no longer matches and `source-pins.test.ts` fails until the
 * translations are updated and re-pinned, so a rewrite of English copy cannot
 * reach only one language.
 *
 * Numbers are masked: a price or a limit comes from the pricing package and is
 * the same in every language, so repricing a plan is not a copy change.
 */
export type SourceNamespace =
  | 'agent'
  | 'agentClients'
  | 'christmas'
  | 'chrome'
  | 'faq'
  | 'features'
  | 'home'
  | 'pricing';

export type SourcePins = Record<
  SourceNamespace,
  Record<LocalizedMarketingLocale, string>
>;

export const SOURCE_NAMESPACES: readonly SourceNamespace[] = [
  'agent',
  'agentClients',
  'christmas',
  'chrome',
  'faq',
  'features',
  'home',
  'pricing',
];

/** Relative to `apps/marketing`, where the tests and `bun run i18n:pin` run. */
export const SOURCE_PINS_PATH = join(
  process.cwd(),
  'src/i18n/copy/source-pins.json',
);

const NUMBER_PATTERN = /\d+(?:[.,]\d+)*/g;

/** Builders take values; hand them markers so their wording is part of the fingerprint. */
const BUILDER_ARGUMENTS = ['§1', '§2', '§3'];

function canonical(value: unknown): unknown {
  if (typeof value === 'function') {
    return canonical(value(...BUILDER_ARGUMENTS));
  }
  if (typeof value === 'string') {
    return value.replace(NUMBER_PATTERN, '#');
  }
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  }
  return value;
}

/** Any numbers: they are masked, and only show the answers that quote a price. */
const PRICED: ModelPrices = {
  avatar4s: { maxCredits: 2, minCredits: 1 },
  image1kTo2k: { maxCredits: 2, minCredits: 1 },
  image4k: { maxCredits: 2, minCredits: 1 },
  markupPercent: 1,
  video8s: { maxCredits: 2, minCredits: 1 },
  voice1kCharacters: { maxCredits: 2, minCredits: 1 },
};

function englishSource(namespace: SourceNamespace): unknown {
  switch (namespace) {
    case 'agent':
      return getAgentCopy('en');
    case 'agentClients':
      return getAgentClientsCopy('en');
    case 'christmas':
      return getChristmasCopy('en');
    case 'chrome':
      return getChromeCopy('en');
    case 'faq':
      return [
        getFaqPageCopy('en'),
        getFaqCategories('en'),
        getFaqCategories('en', PRICED),
      ];
    case 'features':
      return getFeaturesCopy('en');
    case 'home':
      return getHomeCopy('en');
    case 'pricing':
      return getPricingCopy('en');
  }
}

export function englishFingerprint(namespace: SourceNamespace): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(englishSource(namespace))))
    .digest('hex')
    .slice(0, 16);
}

export function readSourcePins(): SourcePins {
  return JSON.parse(readFileSync(SOURCE_PINS_PATH, 'utf8')) as SourcePins;
}

/** Pins `namespaces` for `locales` to the English as it is now. */
export function pinSources(
  namespaces: readonly SourceNamespace[] = SOURCE_NAMESPACES,
  locales: readonly LocalizedMarketingLocale[] = LOCALIZED_MARKETING_LOCALES,
): SourcePins {
  const pins = readSourcePins();

  for (const namespace of namespaces) {
    const fingerprint = englishFingerprint(namespace);
    for (const locale of locales) {
      pins[namespace][locale] = fingerprint;
    }
  }

  writeFileSync(SOURCE_PINS_PATH, `${JSON.stringify(pins, null, 2)}\n`);
  return pins;
}
