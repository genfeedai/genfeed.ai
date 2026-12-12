import type { AgentLibraryFilters } from '@api/services/agent-orchestrator/interfaces/agent-library-tools.interface';
import {
  parseIngredientOrigin,
  parseLibraryAssetSort,
  parseLibraryShelf,
  parseTagMatchMode,
} from '@genfeedai/contracts';

export function readAgentLibraryFilters(
  params: Record<string, unknown>,
): AgentLibraryFilters | { error: string } {
  const rawOrigin = params.origin;
  const hasOrigin =
    rawOrigin !== undefined && rawOrigin !== null && rawOrigin !== '';
  const origin = hasOrigin ? parseIngredientOrigin(rawOrigin) : undefined;
  if (hasOrigin && !origin) {
    return {
      error: 'origin must be UPLOADED, GENERATED, IMPORTED or UNKNOWN.',
    };
  }

  const hasShelf =
    params.shelf !== undefined && params.shelf !== null && params.shelf !== '';
  const shelf = hasShelf ? parseLibraryShelf(params.shelf) : undefined;
  if (hasShelf && !shelf) {
    return { error: 'shelf must be a valid Library shelf.' };
  }

  const rawTagMatch = params.tagMatch;
  const hasTagMatch =
    rawTagMatch !== undefined && rawTagMatch !== null && rawTagMatch !== '';
  const tagMatch = hasTagMatch ? parseTagMatchMode(rawTagMatch) : undefined;
  if (hasTagMatch && !tagMatch) {
    return { error: 'tagMatch must be any or all.' };
  }

  const hasSort =
    params.sort !== undefined && params.sort !== null && params.sort !== '';
  const sort = hasSort ? parseLibraryAssetSort(params.sort) : undefined;
  if (hasSort && !sort) {
    return { error: 'sort must be newest, oldest, updated or name.' };
  }

  // `folderId: null` asks for unfiled assets, so null is a value here.
  const rawFolderId = params.folderId;
  if (
    rawFolderId !== undefined &&
    rawFolderId !== null &&
    (typeof rawFolderId !== 'string' || rawFolderId.trim() === '')
  ) {
    return { error: 'folderId must be a folder id or null.' };
  }
  const folderId =
    typeof rawFolderId === 'string' ? rawFolderId.trim() : rawFolderId;

  const rawQuery = params.q;
  if (
    rawQuery !== undefined &&
    rawQuery !== null &&
    typeof rawQuery !== 'string'
  ) {
    return { error: 'q must be text.' };
  }
  const labelQuery =
    typeof rawQuery === 'string' && rawQuery.trim()
      ? rawQuery.trim()
      : undefined;

  return { folderId, labelQuery, origin, shelf, sort, tagMatch };
}

/** Library filters that have no meaning for type character. */
const NON_CHARACTER_FILTERS = [
  'characterIds',
  'folderId',
  'limit',
  'offset',
  'origin',
  'shelf',
  'sort',
  'tagMatch',
  'tags',
] as const;

/**
 * The refusal for Library filters sent with type character, or undefined when
 * none was sent.
 */
export function readCharacterFilterMisuse(
  params: Record<string, unknown>,
): string | undefined {
  const misused = NON_CHARACTER_FILTERS.filter(
    (key) => params[key] !== undefined && params[key] !== null,
  );
  return misused.length > 0
    ? `${misused.join(', ')} do not apply to type character.`
    : undefined;
}
