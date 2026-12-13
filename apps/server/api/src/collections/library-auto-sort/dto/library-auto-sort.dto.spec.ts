import {
  LibraryAutoSortApplyDto,
  LibraryAutoSortUndoDto,
} from '@api/collections/library-auto-sort/dto/library-auto-sort.dto';
import { LIBRARY_AUTO_SORT_MAX_APPLY } from '@genfeedai/contracts/api-types/contracts';
import { testId, testIds } from '@helpers/testing/test-id.helper';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

function applyErrors(groups: unknown[]) {
  return validate(plainToInstance(LibraryAutoSortApplyDto, { groups }));
}

describe('LibraryAutoSortApplyDto', () => {
  it('accepts a group named by folder or by label', async () => {
    expect(
      await applyErrors([
        { folderId: testId('folder'), ingredientIds: [testId('asset')] },
        { ingredientIds: [testId('asset', 2)], label: 'Products' },
      ]),
    ).toEqual([]);
  });

  it('refuses a group with neither a folder nor a label', async () => {
    expect(
      await applyErrors([{ ingredientIds: [testId('asset')] }]),
    ).not.toEqual([]);
  });

  it('refuses malformed ids and oversized groups', async () => {
    expect(
      await applyErrors([{ ingredientIds: ['not-an-id'], label: 'People' }]),
    ).not.toEqual([]);
    expect(
      await applyErrors([
        {
          ingredientIds: testIds('asset', LIBRARY_AUTO_SORT_MAX_APPLY + 1),
          label: 'People',
        },
      ]),
    ).not.toEqual([]);
  });

  it('refuses an empty request', async () => {
    expect(await applyErrors([])).not.toEqual([]);
  });
});

describe('LibraryAutoSortUndoDto', () => {
  it('accepts the result of an apply', async () => {
    const dto = plainToInstance(LibraryAutoSortUndoDto, {
      createdFolderIds: [testId('folder')],
      moves: [{ folderId: testId('folder'), ingredientIds: [testId('asset')] }],
    });
    expect(await validate(dto)).toEqual([]);
  });

  it('refuses a move without a folder', async () => {
    const dto = plainToInstance(LibraryAutoSortUndoDto, {
      createdFolderIds: [],
      moves: [{ ingredientIds: [testId('asset')] }],
    });
    expect(await validate(dto)).not.toEqual([]);
  });
});
