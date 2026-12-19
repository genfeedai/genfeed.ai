import * as PageModule from '@app/(public)/login/start/page';
import { runPageModuleTests } from '@shared/pages/pageTestUtils';
import { describe, expect, it } from 'vitest';

runPageModuleTests('app/(public)/login/start/page', PageModule);

describe('signed-out start metadata', () => {
  it('stays out of search results', () => {
    expect(PageModule.metadata.robots).toEqual({ follow: false, index: false });
  });
});
