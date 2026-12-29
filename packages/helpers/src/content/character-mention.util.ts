import {
  allocateCharacterPictures,
  type CharacterPictureGroup,
  describeCutCharacterPictures,
  MAX_GENERATION_REFERENCES,
} from './character-picture-allocation.util';

const TRAILING_HANDLE_PUNCTUATION_PATTERN = /[.-]+$/u;

export const CHARACTERS_CHANGED_EVENT = 'genfeed:characters:changed';

export interface CharacterMentionToken {
  handle: string;
  id: string;
  label: string;
}

export interface CharacterMentionCatalogEntry {
  avatarIngredientId?: string | null;
  handle: string;
  hasReferenceImage: boolean;
  id: string;
  label: string;
  /** Duplicates merged into this character; their mentions mean it. */
  mergedFrom?: readonly { handle: string | null; id: string }[];
  /** Ordered reference images; sent to generation in this order. */
  referenceIngredientIds?: readonly string[];
}

export interface CharacterMentionDocumentNode {
  attrs?: {
    handle?: unknown;
    id?: unknown;
    label?: unknown;
  };
  content?: CharacterMentionDocumentNode[];
  type?: string;
}

export interface ResolvedCharacterReference {
  handle: string;
  id: string;
  label: string;
  notice?: string;
  referenceId?: string;
}

/** What the chosen model takes; unknown while Auto still has to choose one. */
export interface CharacterMentionModelLimit {
  label: string;
  maxReferences: number;
}

export interface CharacterMentionSubmitInput {
  catalog: readonly CharacterMentionCatalogEntry[];
  document: unknown;
  existingReferenceIds: readonly string[];
  modelLimit?: CharacterMentionModelLimit;
  text: string;
}

export interface CharacterMentionSubmitResult {
  notices: string[];
  referenceIds: string[];
  text: string;
}

export function serializeCharacterMentionDisplayName(
  token: CharacterMentionToken,
): string {
  return token.label?.trim() || token.handle;
}

export function characterMentionMissingReferenceNotice(
  token: CharacterMentionToken,
): string {
  const name = serializeCharacterMentionDisplayName(token);
  return `${name} has no canonical reference image and was omitted from references.`;
}

export function extractCharacterMentionTokens(
  document: unknown,
): CharacterMentionToken[] {
  const tokens: CharacterMentionToken[] = [];

  function walk(node: unknown): void {
    if (!node || typeof node !== 'object') {
      return;
    }

    const record = node as CharacterMentionDocumentNode;
    if (record.type === 'characterMention') {
      const id = typeof record.attrs?.id === 'string' ? record.attrs.id : '';
      const handle =
        typeof record.attrs?.handle === 'string' ? record.attrs.handle : '';
      const label =
        typeof record.attrs?.label === 'string' ? record.attrs.label : '';
      if (id) {
        tokens.push({ handle, id, label });
      }
    }

    if (Array.isArray(record.content)) {
      for (const child of record.content) {
        walk(child);
      }
    }
  }

  walk(document);
  return tokens;
}

const TYPED_MENTION_PATTERN = /@([\p{L}\p{N}_.-]+)/gu;

/** `@vincent.` ends a sentence; the handle is `vincent`. */
function trimTypedHandle(raw: string): string {
  return raw.replace(TRAILING_HANDLE_PUNCTUATION_PATTERN, '');
}

/**
 * A `@handle` typed out in the prompt instead of picked from the popup. Only
 * a handle that is in the catalog counts, matched without case, and a
 * character already present as a chip is not repeated.
 */
export function findTypedCharacterMentions(
  text: string,
  catalog: readonly CharacterMentionCatalogEntry[],
  existing: readonly CharacterMentionToken[] = [],
): CharacterMentionToken[] {
  // A live character's own handle wins over one that was merged away.
  const byHandle = new Map(
    [
      ...catalog.flatMap((item) =>
        (item.mergedFrom ?? []).map(({ handle }) => ({ handle, item })),
      ),
      ...catalog.map((item) => ({ handle: item.handle, item })),
    ].flatMap(({ handle, item }) =>
      handle ? [[handle.toLowerCase(), item] as const] : [],
    ),
  );
  const seen = new Set<string>();
  const typed: CharacterMentionToken[] = [];
  for (const match of text.matchAll(TYPED_MENTION_PATTERN)) {
    const handle = trimTypedHandle(match[1]).toLowerCase();
    const item = byHandle.get(handle);
    if (!item || seen.has(`${item.id}@${handle}`)) continue;
    if (existing.some((token) => token.id === item.id)) continue;
    seen.add(`${item.id}@${handle}`);
    typed.push({ handle, id: item.id, label: item.label });
  }
  return typed;
}

function replaceTypedHandle(text: string, token: CharacterMentionToken) {
  const displayName = serializeCharacterMentionDisplayName(token);
  return text.replace(TYPED_MENTION_PATTERN, (full, raw: string) => {
    const handle = trimTypedHandle(raw);
    return handle.toLowerCase() === token.handle.toLowerCase()
      ? `${displayName}${raw.slice(handle.length)}`
      : full;
  });
}

export function dedupeCharacterReferenceIds(
  existing: readonly string[],
  resolved: readonly string[],
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const id of [...existing, ...resolved]) {
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    merged.push(id);
  }
  return merged;
}

export function applyCharacterMentionsToSubmit(
  params: CharacterMentionSubmitInput,
): CharacterMentionSubmitResult {
  const chipTokens = extractCharacterMentionTokens(params.document);
  const catalogById = new Map(
    params.catalog.flatMap((item) =>
      [item.id, ...(item.mergedFrom ?? []).map(({ id }) => id)].map(
        (id) => [id, item] as const,
      ),
    ),
  );
  // A chip's own handle is the chip. Another handle of the same character, one
  // of a merged duplicate, still has to become a name in the text. So does the
  // chip's handle when somebody else has it now.
  const typedTokens = findTypedCharacterMentions(
    params.text,
    params.catalog,
  ).filter(
    ({ handle, id }) =>
      !chipTokens.some(
        (chip) =>
          chip.handle.toLowerCase() === handle &&
          (catalogById.get(chip.id)?.id ?? chip.id) === id,
      ),
  );
  const tokens = [...chipTokens, ...typedTokens];
  const seenCharacterIds = new Set<string>();
  const groups: CharacterPictureGroup[] = [];
  const notices: string[] = [];
  // Typed handles match whole words, so they go before a chip whose handle
  // starts one of them: `@anna` and `@anna-2`.
  let text = typedTokens.reduce(replaceTypedHandle, params.text);
  for (const chip of chipTokens) {
    if (chip.handle) {
      text = text
        .split(`@${chip.handle}`)
        .join(serializeCharacterMentionDisplayName(chip));
    }
  }

  for (const token of tokens) {
    const displayName = serializeCharacterMentionDisplayName(token);
    const catalogItem = catalogById.get(token.id);
    if (catalogItem && seenCharacterIds.has(catalogItem.id)) {
      continue;
    }
    seenCharacterIds.add(catalogItem?.id ?? token.id);
    // Every reference in priority order. Older catalogs only carry the primary.
    const referenceIds = catalogItem?.referenceIngredientIds?.length
      ? catalogItem.referenceIngredientIds
      : catalogItem?.avatarIngredientId
        ? [catalogItem.avatarIngredientId]
        : [];
    if (!catalogItem?.hasReferenceImage || referenceIds.length === 0) {
      notices.push(characterMentionMissingReferenceNotice(token));
      continue;
    }
    groups.push({ label: displayName, referenceIds });
  }

  const existingIds = dedupeCharacterReferenceIds(
    params.existingReferenceIds,
    [],
  );
  const maxReferences =
    params.modelLimit?.maxReferences ?? MAX_GENERATION_REFERENCES;
  const { cut, referenceIds } = allocateCharacterPictures({
    groups,
    sentReferenceIds: existingIds,
    slots: maxReferences - existingIds.length,
  });
  notices.push(
    ...describeCutCharacterPictures(
      cut,
      params.modelLimit?.label ?? 'A generation',
      maxReferences,
    ),
  );

  return {
    notices,
    referenceIds: [...existingIds, ...referenceIds],
    text,
  };
}
