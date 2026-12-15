import type { LibraryAssetMoveRefusalReason } from '@genfeedai/contracts/interfaces';

/** Why a Library asset was not moved, as the tool text and its card say it. */
export const MOVE_REFUSAL_TEXT: Record<LibraryAssetMoveRefusalReason, string> =
  {
    already_in_brand: 'already in that brand',
    in_progress: 'still generating',
    move_failed: 'failed and rolled back',
    not_editable: 'not editable by this member',
    not_found: 'not found in this organization',
    used_by_brand: 'used by a brand or organization setting',
    used_by_character: 'used by a character',
    used_by_library_element: 'used by a saved Library element',
    used_by_post: 'used by a post; detach it first',
  };
