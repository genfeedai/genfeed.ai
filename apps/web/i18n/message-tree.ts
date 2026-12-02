import type { IntlMessageTree } from '../src/props/providers/intl-provider.props';

export function mergeMessageTrees(
  inherited: IntlMessageTree,
  selected: IntlMessageTree,
): IntlMessageTree {
  const messages = { ...inherited };
  for (const [key, value] of Object.entries(selected)) {
    const previous = inherited[key];
    messages[key] =
      typeof value === 'string' || typeof previous !== 'object'
        ? value
        : mergeMessageTrees(previous, value);
  }
  return messages;
}

/**
 * Resolve a partial locale pack key by key against the English source, so a
 * key with no translation degrades to English instead of a blank string.
 */
export function fillFromEnglish(
  english: IntlMessageTree,
  localized: IntlMessageTree,
): IntlMessageTree {
  const merged: Record<string, IntlMessageTree | string> = {};

  for (const [key, englishValue] of Object.entries(english)) {
    const localizedValue = localized[key];

    if (typeof englishValue === 'string') {
      merged[key] =
        typeof localizedValue === 'string' ? localizedValue : englishValue;
      continue;
    }

    merged[key] = fillFromEnglish(
      englishValue,
      typeof localizedValue === 'object' ? localizedValue : {},
    );
  }

  return merged;
}
