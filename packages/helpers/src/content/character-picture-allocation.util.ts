/** Most reference images one generation request may carry. */
export const MAX_GENERATION_REFERENCES = 10;

export interface CharacterPictureGroup {
  label: string;
  /** Every reference image of the character, main one first. */
  referenceIds: readonly string[];
}

export interface CharacterPictureAllocationInput {
  groups: readonly CharacterPictureGroup[];
  /** Images the request already sends; they use no further slot. */
  sentReferenceIds?: readonly string[];
  /** Reference slots left for the characters. */
  slots: number;
}

export interface CharacterPictureShare {
  label: string;
  sent: number;
  total: number;
}

export interface CharacterPictureAllocation {
  /** Characters some of whose pictures did not fit. */
  cut: CharacterPictureShare[];
  referenceIds: string[];
}

/**
 * Shares the reference slots of a model between the characters of a request.
 * Each character gets its main picture before any gets a second one, so a
 * character with many pictures never pushes another out. The result keeps the
 * pictures of one character together, in their own order.
 */
export function allocateCharacterPictures({
  groups,
  sentReferenceIds = [],
  slots,
}: CharacterPictureAllocationInput): CharacterPictureAllocation {
  const taken = new Set(sentReferenceIds);
  const pending = groups.map((group) => {
    const ids: string[] = [];
    for (const id of group.referenceIds) {
      if (!taken.has(id)) {
        taken.add(id);
        ids.push(id);
      }
    }
    return ids;
  });
  const quotas = pending.map(() => 0);
  let left = Math.max(0, slots);
  for (let round = 0; left > 0; round += 1) {
    const waiting = pending.flatMap((ids, index) =>
      ids.length > round ? [index] : [],
    );
    if (waiting.length === 0) {
      break;
    }
    for (const index of waiting.slice(0, left)) {
      quotas[index] = round + 1;
    }
    left -= Math.min(left, waiting.length);
  }

  return {
    cut: groups.flatMap(({ label, referenceIds }, index) => {
      const total = new Set(referenceIds).size;
      const missing = pending[index].length - quotas[index];
      return missing > 0 ? [{ label, sent: total - missing, total }] : [];
    }),
    referenceIds: pending.flatMap((ids, index) => ids.slice(0, quotas[index])),
  };
}

/** One sentence per character that lost pictures to the model's limit. */
export function describeCutCharacterPictures(
  cut: readonly CharacterPictureShare[],
  modelLabel: string,
  maxReferences: number,
): string[] {
  const limit = `${modelLabel} takes ${maxReferences} reference ${maxReferences === 1 ? 'image' : 'images'} here`;
  return cut.map(({ label, sent, total }) =>
    sent === 0
      ? `${limit}, so no picture of ${label} was sent.`
      : `${limit}, so ${sent} of ${total} pictures of ${label} ${sent === 1 ? 'was' : 'were'} sent.`,
  );
}
