import { render, screen } from '@testing-library/react';
import Masonry from '@ui/display/masonry/Masonry';
import { describe, expect, it } from 'vitest';

describe('Masonry', () => {
  it('preserves native media ratios in one full-width layout', () => {
    const { container } = render(
      <Masonry>
        <div key="portrait" style={{ aspectRatio: '9 / 16' }}>
          Portrait
        </div>
        <div key="landscape" style={{ aspectRatio: '16 / 9' }}>
          Landscape
        </div>
        <div key="square" style={{ aspectRatio: '1 / 1' }}>
          Square
        </div>
      </Masonry>,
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
      <Masonry minColumnWidth={420} maxColumns={2} gap={24}>
        <div key="post">Post</div>
      </Masonry>,
    );
    expect(
      container.querySelector('[data-masonry-layout="ordered"]'),
    ).toHaveStyle({
      gap: '24px',
      gridTemplateColumns:
        'repeat(auto-fill, minmax(max(min(100%, 420px), calc((100% - 24px) / 2)), 1fr))',
    });
  });

  it('caps the server-rendered fallback grid at maxColumns', () => {
    const { container } = render(
      <Masonry maxColumns={3}>
        <div key="post">Post</div>
      </Masonry>,
    );
    expect(
      container.querySelector('[data-masonry-layout="ordered"]'),
    ).toHaveStyle({
      gridTemplateColumns:
        'repeat(auto-fill, minmax(max(min(100%, 240px), calc((100% - 16px) / 3)), 1fr))',
    });
  });

  it('exposes list roles only when isList is set', () => {
    const { container, rerender } = render(
      <Masonry isList>
        <div key="a">A</div>
        <div key="b">B</div>
      </Masonry>,
    );
    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    rerender(
      <Masonry>
        <div key="a">A</div>
      </Masonry>,
    );
    expect(container.querySelector('[role="list"]')).toBeNull();
    expect(container.querySelector('[role="listitem"]')).toBeNull();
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
    const { rerender } = render(<Masonry>{[first, second]}</Masonry>);
    const firstButton = screen.getByRole('button', { name: 'First' });
    const secondButton = screen.getByRole('button', { name: 'Second' });

    rerender(<Masonry>{[second, first]}</Masonry>);

    expect(screen.getAllByRole('button')).toEqual([secondButton, firstButton]);
    expect(screen.getByRole('button', { name: 'First' })).toBe(firstButton);
  });

  it('removes every tile when the results become empty', () => {
    const { container, rerender } = render(
      <Masonry>
        <div key="result">Result</div>
      </Masonry>,
    );
    expect(screen.getByText('Result')).toBeInTheDocument();

    rerender(<Masonry>{[]}</Masonry>);

    expect(container.querySelector('[data-masonry-item]')).toBeNull();
    expect(screen.queryByText('Result')).not.toBeInTheDocument();
  });
});
