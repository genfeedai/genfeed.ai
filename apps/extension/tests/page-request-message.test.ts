import { beforeEach, describe, expect, it, vi } from 'vitest';

const handleOutlierBaselineMessage = vi.hoisted(() => vi.fn());
const handlePageLibraryMessage = vi.hoisted(() => vi.fn());

vi.mock('~services/outlier-baseline-message', () => ({
  handleOutlierBaselineMessage,
}));
vi.mock('~services/page-library-message', () => ({
  PAGE_LIBRARY_EVENTS: new Set(['pageLibraryList']),
  handlePageLibraryMessage,
}));

import {
  handlePageRequestMessage,
  PAGE_REQUEST_EVENTS,
} from '~services/page-request-message';

describe('page requests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers library and outlier events, and nothing else', () => {
    expect([...PAGE_REQUEST_EVENTS].sort()).toEqual([
      'outlierBaselines',
      'pageLibraryList',
    ]);
  });

  it('sends an outlier request to the baseline handler only', () => {
    const respond = vi.fn();

    handlePageRequestMessage({ event: 'outlierBaselines' }, respond, vi.fn());

    expect(handleOutlierBaselineMessage).toHaveBeenCalledOnce();
    expect(handlePageLibraryMessage).not.toHaveBeenCalled();
  });

  it('sends a library request to the library handler only', () => {
    handlePageRequestMessage({ event: 'pageLibraryList' }, vi.fn(), vi.fn());

    expect(handlePageLibraryMessage).toHaveBeenCalledOnce();
    expect(handleOutlierBaselineMessage).not.toHaveBeenCalled();
  });
});
