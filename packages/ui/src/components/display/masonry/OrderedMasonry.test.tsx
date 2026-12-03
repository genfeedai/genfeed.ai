import { render, screen } from '@testing-library/react';
import OrderedMasonry from '@ui/display/masonry/OrderedMasonry';
import { describe, expect, it } from 'vitest';

describe('OrderedMasonry', () => {
  it('preserves native media ratios in one full-width layout', () => {
    const { container } = render(
      <OrderedMasonry>
        <div key="portrait" style={{ aspectRatio: '9 / 16' }}>
          Portrait
        </div>
        <div key="landscape" style={{ aspectRatio: '16 / 9' }}>
          Landscape
        </div>
        <div key="square" style={{ aspectRatio: '1 / 1' }}>
          Square
        </div>
      </OrderedMasonry>,
    );

    const masonry = container.querySelector('[data-masonry-layout="ordered"]');
    expect(masonry).toHaveStyle({ gap: '8px', width: '100%' });
    expect(screen.getByText('Portrait')).toHaveStyle({ aspectRatio: '9 / 16' });
    expect(screen.getByText('Landscape')).toHaveStyle({
      aspectRatio: '16 / 9',
    });
    expect(screen.getByText('Square')).toHaveStyle({ aspectRatio: '1 / 1' });
    expect(
      Array.from(masonry?.children ?? [], (item) => item.textContent),
    ).toEqual(['Portrait', 'Landscape', 'Square']);
  });

  it('supports readable preview columns without changing the library defaults', () => {
    const { container } = render(
      <OrderedMasonry minColumnWidth={420} maxColumns={2} gap={24}>
        <div key="post">Post</div>
      </OrderedMasonry>,
    );
    expect(
      container.querySelector('[data-masonry-layout="ordered"]'),
    ).toHaveStyle({
      gap: '24px',
      gridTemplateColumns:
        'repeat(auto-fill, minmax(max(min(100%, 420px), calc((100% - 24px) / 2)), 1fr))',
    });
  });

  it('never paints more than maxColumns columns before the layout is measured', () => {
    const { container } = render(
      <OrderedMasonry maxColumns={3}>
        <div key="tile">Tile</div>
      </OrderedMasonry>,
    );

    expect(
      container.querySelector('[data-masonry-layout="ordered"]'),
    ).toHaveStyle({
      gridTemplateColumns:
        'repeat(auto-fill, minmax(max(min(100%, 240px), calc((100% - 16px) / 3)), 1fr))',
    });
  });

  it('keeps keyed tile identity and keyboard order when the sort changes', () => {
    const first = (
      <button key="first" type="button">
        First
      </button>
    );
    const second = (
      <button key="second" type="button">
        Second
      </button>
    );
    const { rerender } = render(
      <OrderedMasonry>{[first, second]}</OrderedMasonry>,
    );
    const firstButton = screen.getByRole('button', { name: 'First' });
    const secondButton = screen.getByRole('button', { name: 'Second' });

    rerender(<OrderedMasonry>{[second, first]}</OrderedMasonry>);

    expect(screen.getAllByRole('button')).toEqual([secondButton, firstButton]);
    expect(screen.getByRole('button', { name: 'First' })).toBe(firstButton);
  });

  it('removes every tile when the results become empty', () => {
    const { container, rerender } = render(
      <OrderedMasonry>
        <div key="result">Result</div>
      </OrderedMasonry>,
    );
    expect(screen.getByText('Result')).toBeInTheDocument();

    rerender(<OrderedMasonry>{[]}</OrderedMasonry>);

    expect(container.querySelector('[data-masonry-item]')).toBeNull();
    expect(screen.queryByText('Result')).not.toBeInTheDocument();
  });
});
