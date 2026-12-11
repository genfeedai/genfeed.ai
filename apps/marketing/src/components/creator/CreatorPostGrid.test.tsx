import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorPostGrid from './CreatorPostGrid';

describe('CreatorPostGrid', () => {
  it('packs its tiles on the shared masonry, not a fixed-height grid', () => {
    render(
      <CreatorPostGrid>
        <span>a</span>
        <span>b</span>
      </CreatorPostGrid>,
    );

    const grid = screen.getByText('a').closest('[data-masonry-layout]');
    expect(grid).not.toBeNull();
    expect(grid?.querySelectorAll('.masonry-item')).toHaveLength(2);
    expect(grid?.className ?? '').not.toContain('flex-wrap');
  });

  it('keeps a lone post wide enough to watch, not one column of many', () => {
    render(
      <CreatorPostGrid>
        <span>only</span>
      </CreatorPostGrid>,
    );

    // The shared masonry falls back to columns of this width before it measures.
    const grid = screen.getByText('only').closest('[data-masonry-layout]');
    expect((grid as HTMLElement).style.gridTemplateColumns).toContain(
      'minmax(max(min(100%, 240px)',
    );
  });
});
