import { readAgentLibraryFilters } from '@api/services/agent-orchestrator/tools/agent-library-filters.util';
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
