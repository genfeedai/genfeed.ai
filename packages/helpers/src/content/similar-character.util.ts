export interface CharacterName {
  handle?: string | null;
  label?: string | null;
}

/** Shortest run-together name that may match the start of a longer one. */
const MIN_PREFIX_LENGTH = 5;

const NOT_LETTERS_PATTERN = /[^\p{L}]+/u;
const ACCENTS_PATTERN = /\p{M}/gu;

/** `Vincent-2` and `VINCENT (new)` give `['vincent']` and `['vincent', 'new']`. */
function nameWords(value: string | null | undefined): string[] {
  return (value ?? '')
    .normalize('NFKD')
    .replace(ACCENTS_PATTERN, '')
    .toLowerCase()
    .split(NOT_LETTERS_PATTERN)
    .filter((word) => word.length > 0);
}

function isSameName(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) {
    return false;
  }
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  // A lone initial or two letters says too little about who it is.
  const isTelling = shorter.join('').length > 2;
  if (isTelling && shorter.every((word) => longer.includes(word))) {
    return true;
  }
  const [short, long] = [a.join(''), b.join('')].sort(
    (first, second) => first.length - second.length,
  );
  return (
    short === long ||
    (short.length >= MIN_PREFIX_LENGTH && long.startsWith(short))
  );
}

/**
 * True when two characters read like the same person: one name holds every
 * word of the other, or starts with it, ignoring case, accents, digits and
 * punctuation. `Vincent`, `vincent-2` and `Vincent (office)` match; `Anna
 * Smith` and `Anna Jones` do not.
 */
export function isSimilarCharacter(a: CharacterName, b: CharacterName) {
  const first = [nameWords(a.label), nameWords(a.handle)];
  const second = [nameWords(b.label), nameWords(b.handle)];
  // Full names that differ settle it, whatever short handles they share.
  const [firstLabel, secondLabel] = [first[0] ?? [], second[0] ?? []];
  if (
    firstLabel.length > 1 &&
    secondLabel.length > 1 &&
    !isSameName(firstLabel, secondLabel)
  ) {
    return false;
  }
  return first.some((name) => second.some((other) => isSameName(name, other)));
}
