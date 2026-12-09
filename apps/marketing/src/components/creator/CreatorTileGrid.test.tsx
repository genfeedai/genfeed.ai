import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorTileGrid from './CreatorTileGrid';

describe('CreatorTileGrid', () => {
  it('is two across on a phone and three from sm', () => {
    render(
      <CreatorTileGrid>
        <span>a</span>
      </CreatorTileGrid>,
    );

    const grid = screen.getByText('a').parentElement;
    expect(grid?.className).toContain('grid-cols-2');
    expect(grid?.className).toContain('sm:grid-cols-3');
    expect(grid?.className).not.toContain('lg:grid-cols-5');
  });

  it('lets a lone last card take the full row on a phone', () => {
    render(
      <CreatorTileGrid>
        <span>a</span>
      </CreatorTileGrid>,
    );

    expect(screen.getByText('a').parentElement?.className).toContain(
      'max-sm:[&>:last-child:nth-child(odd)]:col-span-2',
    );
  });

  it('adds a fifth column on a wide list', () => {
    render(
      <CreatorTileGrid isWide>
        <span>a</span>
      </CreatorTileGrid>,
    );

    expect(screen.getByText('a').parentElement?.className).toContain(
      'lg:grid-cols-5',
    );
  });
});
