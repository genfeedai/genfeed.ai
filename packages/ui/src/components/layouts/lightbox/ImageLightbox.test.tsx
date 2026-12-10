import { render, screen } from '@testing-library/react';
import ImageLightbox from '@ui/layouts/lightbox/ImageLightbox';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/dynamic', async () => {
  const { default: View } = await import('./ImageLightboxView');
  return { default: () => View };
});

const items = [
  { alt: 'Christmas card 1', src: 'https://example.com/1.jpg' },
  { alt: 'Christmas card 2', src: 'https://example.com/2.jpg' },
];

describe('ImageLightbox', () => {
  it('renders nothing while closed', () => {
    const { container } = render(
      <ImageLightbox index={0} items={items} onClose={vi.fn()} open={false} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('opens the chosen photo full size with a zoom control', async () => {
    render(<ImageLightbox index={1} items={items} onClose={vi.fn()} open />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(
      await screen.findByRole('img', { name: 'Christmas card 2' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Zoom in' }),
    ).toBeInTheDocument();
  });
});
