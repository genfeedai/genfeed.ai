import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import BrandProfileHeader, {
  hasBrandProfileHeaderOverlap,
} from './BrandProfileHeader';

describe('BrandProfileHeader', () => {
  it('shows the banner and the logo tile together', () => {
    render(
      <BrandProfileHeader
        bannerUrl="https://cdn.example/banner.png"
        label="Genfeed"
        logoUrl="https://cdn.example/logo.png"
      />,
    );

    expect(screen.getByRole('img', { name: 'Genfeed banner' })).toBeTruthy();
    expect(screen.getByTestId('brand-profile-header')).toBeTruthy();
  });

  it('shows the logo initials and no banner when the brand has neither picture', () => {
    render(<BrandProfileHeader label="Genfeed" />);

    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('G')).toBeTruthy();
  });

  it('renders the slots in place of the read-only pictures', () => {
    render(
      <BrandProfileHeader
        bannerSlot={<button type="button">Upload banner</button>}
        bannerUrl="https://cdn.example/banner.png"
        label="Genfeed"
        logoSlot={<button type="button">Upload logo</button>}
        logoUrl="https://cdn.example/logo.png"
      />,
    );

    expect(screen.getByRole('button', { name: 'Upload banner' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload logo' })).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByTestId('brand-profile-banner-fade')).toBeNull();
  });

  it('fades only the lower half of the banner, so its corner actions stay clear', () => {
    render(
      <BrandProfileHeader
        bannerSlot={<div>banner</div>}
        hasFade
        label="Genfeed"
      />,
    );

    const fade = screen.getByTestId('brand-profile-banner-fade');

    expect(fade.className).toContain('bottom-0');
    expect(fade.className).toContain('h-1/2');
    expect(fade.className).not.toContain('inset-0');
    expect(fade.getAttribute('aria-hidden')).toBe('true');
  });

  it('overlaps a faded banner less on a phone and paints the logo above it', () => {
    render(
      <BrandProfileHeader
        bannerSlot={<div>banner</div>}
        hasFade
        label="Genfeed"
        logoSlot={<button type="button">Upload logo</button>}
      />,
    );

    const logoWrapper = screen.getByTestId('brand-profile-logo');

    expect(logoWrapper.contains(screen.getByRole('button'))).toBe(true);
    for (const name of ['relative', 'z-10', '-mt-8', 'sm:-mt-16']) {
      expect(logoWrapper.className).toContain(name);
    }
  });

  it.each([
    ['https://cdn.example/banner.png', true],
    [null, false],
    [undefined, false],
  ])('needs content clearance for banner %s: %s', (bannerUrl, expected) => {
    expect(hasBrandProfileHeaderOverlap(bannerUrl)).toBe(expected);
  });
});
