import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import HomeLoop from './_loop';

describe('HomeLoop', () => {
  it('says the product runs the loop around the file', () => {
    render(<HomeLoop />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'It does not stop at the file',
      }),
    ).toBeInTheDocument();
  });

  it.each(['Trends', 'Create', 'Publish', 'Analytics'])(
    'names the %s step',
    (title) => {
      render(<HomeLoop />);

      expect(
        screen.getByRole('heading', { level: 3, name: title }),
      ).toBeInTheDocument();
    },
  );

  it('shows a post as a draft and then scheduled, from the real app', () => {
    render(<HomeLoop />);

    const images = screen.getAllByRole('img');
    expect(images.map((image) => image.getAttribute('src'))).toEqual([
      expect.stringContaining('/assets/site/home/app/post-draft-dark.webp'),
      expect.stringContaining('/assets/site/home/app/post-scheduled-dark.webp'),
    ]);
    for (const image of images) {
      expect(image).toHaveAttribute('loading', 'lazy');
    }
  });

  it('does not promise results', () => {
    render(<HomeLoop />);

    expect(
      screen.queryByText(/grow|viral|more views|reach/i),
    ).not.toBeInTheDocument();
  });
});
