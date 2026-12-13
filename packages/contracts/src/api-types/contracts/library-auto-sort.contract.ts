/**
 * Library auto-sort contract (#13075).
 *
 * Auto-sort suggests a folder for each unfiled image the brand imported or
 * uploaded, and moves nothing until the member applies the suggestion. A folder
 * is where a human filed an asset, so the suggestion is reviewed first and an
 * applied sort can be undone.
 *
 * Each asset is classified once into a {@link LibraryAutoSortKind}: free rules
 * first (a character reference, a screenshot file name), then a vision model
 * that the organization pays for in credits. A vision answer is cached per
 * asset, so the same image is never billed twice.
 */

import { z } from 'zod';

/** What an imported image is. Each kind but `other` has a default folder. */
export const LIBRARY_AUTO_SORT_KINDS = [
  'person',
  'character',
  'product',
  'announcement',
  'marketing',
  'screenshot',
  'illustration',
  'photo',
  'other',
] as const;

export const libraryAutoSortKindSchema = z.enum(LIBRARY_AUTO_SORT_KINDS);

export type LibraryAutoSortKind = z.infer<typeof libraryAutoSortKindSchema>;

/** The kinds that are filed; `other` stays unfiled for the member to sort. */
export type LibraryAutoSortFiledKind = Exclude<LibraryAutoSortKind, 'other'>;

/**
 * The folder each kind is suggested into, matched case-insensitively against
 * the brand's folders and created only when none matches.
 */
export const LIBRARY_AUTO_SORT_FOLDER_LABELS: Record<
  LibraryAutoSortFiledKind,
  string
> = {
  announcement: 'Announcements',
  character: 'Characters',
  illustration: 'Illustrations',
  marketing: 'Marketing',
  person: 'People',
  photo: 'Photography',
  product: 'Products',
  screenshot: 'Screenshots',
};

/** Most unfiled images one click reads. */
export const LIBRARY_AUTO_SORT_MAX_CANDIDATES = 200;

/** Most images one click sends to the vision model; the rest wait for the next click. */
export const LIBRARY_AUTO_SORT_MAX_VISION_CALLS = 24;

/** Most assets one apply or undo moves. */
export const LIBRARY_AUTO_SORT_MAX_APPLY = 500;

export const LIBRARY_AUTO_SORT_CLASSIFICATION_SCHEMA_NAME =
  'library_auto_sort_classification';

/** The vision model's answer for one image. */
export const libraryAutoSortClassificationSchema = z.object({
  kind: libraryAutoSortKindSchema,
  confidence: z.number().min(0).max(1),
  reason: z.string().max(200),
});

export type LibraryAutoSortClassification = z.infer<
  typeof libraryAutoSortClassificationSchema
>;

/**
 * Where a suggestion came from:
 * - `rule`: a free signal (a character reference, a screenshot file name).
 * - `vision`: the vision model, billed on the click that first asked.
 * - `cache`: a vision answer from an earlier click, free this time.
 */
export type LibraryAutoSortSource = 'cache' | 'rule' | 'vision';

export interface ILibraryAutoSortItem {
  id: string;
  kind: LibraryAutoSortKind;
  confidence: number;
  reason: string;
  source: LibraryAutoSortSource;
  thumbnailUrl: string | null;
}

/** The assets suggested into one folder. */
export interface ILibraryAutoSortGroup {
  kind: LibraryAutoSortFiledKind;
  /** The suggested folder's label: the existing folder's, or the default. */
  folderLabel: string;
  /** The brand's matching folder, or null when applying creates it. */
  folderId: string | null;
  items: ILibraryAutoSortItem[];
}

export interface ILibraryAutoSortSuggestion {
  groups: ILibraryAutoSortGroup[];
  /** Classified as `other`, or not readable by the model: left unfiled. */
  unsorted: ILibraryAutoSortItem[];
  /** Unfiled images left for the next click (the vision cap was reached). */
  remaining: number;
  /** Credits this click cost; zero when every answer was free or cached. */
  creditsCharged: number;
}

/** Move these assets into an existing folder, or into one with this label. */
export interface ILibraryAutoSortApplyGroup {
  folderId?: string;
  label?: string;
  ingredientIds: string[];
}

export interface ILibraryAutoSortApplyRequest {
  groups: ILibraryAutoSortApplyGroup[];
}

/** The assets one folder received, as undo needs them. */
export interface ILibraryAutoSortMove {
  folderId: string;
  ingredientIds: string[];
}

export interface ILibraryAutoSortApplyResult {
  moves: ILibraryAutoSortMove[];
  /** Folders the apply created; undo removes them again when left empty. */
  createdFolderIds: string[];
  /** Not moved: not found, not editable, or already filed. */
  skippedIds: string[];
}

export type ILibraryAutoSortUndoRequest = Omit<
  ILibraryAutoSortApplyResult,
  'skippedIds'
>;

export interface ILibraryAutoSortUndoResult {
  /** Assets returned to unfiled. One a member has moved since stays put. */
  restoredIds: string[];
  removedFolderIds: string[];
}
