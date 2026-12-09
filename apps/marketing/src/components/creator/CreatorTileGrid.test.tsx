import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorTileGrid from './CreatorTileGrid';

const grid = () => screen.getByText('a').parentElement;

describe('CreatorTileGrid', () => {
  it('wraps its tiles and lets each grow, so the last row has no gap', () => {
    render(
      <CreatorTileGrid>
        <span>a</span>
      </CreatorTileGrid>,
    );

    expect(grid()?.className).toContain('flex-wrap');
    expect(grid()?.className).toContain('[&>*]:grow');
  });

  it('sizes a tile at one of two columns on a phone and one of three from sm', () => {
    render(
      <CreatorTileGrid>
        <span>a</span>
      </CreatorTileGrid>,
    );

    expect(grid()?.className).toContain(
      '[&>*]:basis-[calc((100%_-_0.5rem)/2_-_0.5px)]',
    );
    expect(grid()?.className).toContain(
      'sm:[&>*]:basis-[calc((100%_-_1.5rem)/3_-_0.5px)]',
    );
    expect(grid()?.className).not.toContain('lg:[&>*]:basis');
  });

  it('adds a fifth column on a wide list', () => {
    render(
      <CreatorTileGrid isWide>
        <span>a</span>
      </CreatorTileGrid>,
    );

    expect(grid()?.className).toContain(
      'lg:[&>*]:basis-[calc((100%_-_3rem)/5_-_0.5px)]',
    );
  });
});
