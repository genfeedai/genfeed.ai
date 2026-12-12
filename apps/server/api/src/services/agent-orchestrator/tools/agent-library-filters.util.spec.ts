import {
  readAgentLibraryFilters,
  readCharacterFilterMisuse,
} from '@api/services/agent-orchestrator/tools/agent-library-filters.util';
import { LibraryAssetSort } from '@genfeedai/contracts';

describe('readAgentLibraryFilters', () => {
  it('reads sort, a trimmed name search and a folder', () => {
    expect(
      readAgentLibraryFilters({
        folderId: ' f1 ',
        q: '  launch ',
        sort: 'name',
      }),
    ).toMatchObject({
      folderId: 'f1',
      labelQuery: 'launch',
      sort: LibraryAssetSort.NAME,
    });
  });

  it('keeps folderId null as "in no folder" and leaves absent filters unset', () => {
    expect(readAgentLibraryFilters({ folderId: null, q: '   ' })).toEqual({
      folderId: null,
      labelQuery: undefined,
      origin: undefined,
      shelf: undefined,
      sort: undefined,
      tagMatch: undefined,
    });
    expect(readAgentLibraryFilters({})).toMatchObject({ folderId: undefined });
  });

  it('refuses an unknown sort, a blank folder and a non-text search', () => {
    expect(readAgentLibraryFilters({ sort: 'random' })).toEqual({
      error: 'sort must be newest, oldest, updated or name.',
    });
    expect(readAgentLibraryFilters({ folderId: ' ' })).toEqual({
      error: 'folderId must be a folder id or null.',
    });
    expect(readAgentLibraryFilters({ q: 42 })).toEqual({
      error: 'q must be text.',
    });
  });
});

describe('readCharacterFilterMisuse', () => {
  it('names each Library filter sent with type character', () => {
    expect(
      readCharacterFilterMisuse({ folderId: null, q: 'Ava', sort: 'name' }),
    ).toBe('sort do not apply to type character.');
    expect(
      readCharacterFilterMisuse({ folderId: 'f1', limit: 5, tags: ['t1'] }),
    ).toBe('folderId, limit, tags do not apply to type character.');
  });

  it('accepts a character listing with only a name search', () => {
    expect(readCharacterFilterMisuse({ q: 'Ava' })).toBeUndefined();
  });
});
