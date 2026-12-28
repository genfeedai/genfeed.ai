import type { PersonaWithReferences } from '@api/collections/personas/services/persona-references.types';
import { orderedReferenceIdsFromRow } from '@api/collections/personas/utils/persona-references.util';
import type {
  CharacterHandlePictures,
  CharacterHandleResolution,
} from '@genfeedai/contracts/interfaces';

/** The requested handles, each with the pictures of the character found for it. */
export function orderHandlePictures(
  requested: readonly string[],
  rows: readonly (PersonaWithReferences & {
    handle: string | null;
    id: string;
  })[],
): CharacterHandleResolution {
  // Every live reference of each handle, primary first.
  const byHandle = new Map<string, { id: string; ingredientIds: string[] }>();
  for (const row of rows) {
    if (!row.handle) {
      continue;
    }
    byHandle.set(row.handle.toLowerCase(), {
      id: row.id,
      ingredientIds: orderedReferenceIdsFromRow(row),
    });
  }

  // Handles in request order, each contributing all of its references in
  // position order. A caller that caps them uses `characters`, so one
  // character's pictures never push out another's. A character named by its
  // own handle and by a merged one is still one character.
  const characters: CharacterHandlePictures[] = [];
  const seenCharacterIds = new Set<string>();
  const resolvedIngredientIds: string[] = [];
  const unresolvedHandles: string[] = [];
  const seenIds = new Set<string>();
  const seenUnresolved = new Set<string>();
  for (const handle of requested) {
    const normalized = handle.toLowerCase();
    const character = byHandle.get(normalized);
    if (!character || character.ingredientIds.length === 0) {
      if (!seenUnresolved.has(normalized)) {
        seenUnresolved.add(normalized);
        unresolvedHandles.push(handle);
      }
      continue;
    }
    const { id, ingredientIds } = character;
    if (!seenCharacterIds.has(id)) {
      seenCharacterIds.add(id);
      characters.push({ handle: normalized, ingredientIds });
    }
    for (const ingredientId of ingredientIds) {
      if (seenIds.has(ingredientId)) {
        continue;
      }
      seenIds.add(ingredientId);
      resolvedIngredientIds.push(ingredientId);
    }
  }
  return { characters, resolvedIngredientIds, unresolvedHandles };
}
