import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorSection from './CreatorSection';

describe('CreatorSection', () => {
  it('labels the kind and links to the rest of it with a full-width button', () => {
    render(
      <CreatorSection href="/@acme?type=images" title="Images" total={9}>
        <p>tiles</p>
      </CreatorSection>,
    );

    expect(screen.getByRole('heading', { name: 'Images' })).toBeVisible();
    const more = screen.getByRole('link', { name: 'View more images' });
    expect(more).toHaveAttribute('href', '/@acme?type=images');
    expect(more.className).toContain('w-full');
  });

  it('shows no button when the section already shows everything', () => {
    render(
      <CreatorSection title="Articles" total={2}>
        <p>tiles</p>
      </CreatorSection>,
    );

    expect(screen.queryByRole('link', { name: /view more/i })).toBeNull();
  });

  it('is left out when the creator has none of that kind', () => {
    render(
      <CreatorSection title="Videos" total={0}>
        <p>tiles</p>
      </CreatorSection>,
    );

    expect(screen.queryByRole('heading', { name: 'Videos' })).toBeNull();
  });
});
