import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorMasonry from './CreatorMasonry';

describe('CreatorMasonry', () => {
  it('lays tiles out as one column on a phone, widening to three and no more', () => {
    render(
      <CreatorMasonry
        items={[
          { id: 'a', node: <span>First</span> },
          { id: 'b', node: <span>Second</span> },
        ]}
      />,
    );

    const list = screen.getByRole('list');
    expect(list).toHaveClass('columns-1', 'sm:columns-2', 'lg:columns-3');
    expect(list.className).not.toMatch(/columns-4|xl:columns|md:columns/);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('keeps a tile whole instead of splitting it between columns', () => {
    render(<CreatorMasonry items={[{ id: 'a', node: <span>Only</span> }]} />);

    expect(screen.getByRole('listitem')).toHaveClass('break-inside-avoid');
  });

  it('renders nothing for an empty list', () => {
    const { container } = render(<CreatorMasonry items={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
