import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import FashionCameraLoop from './page';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apps: { app: 'https://app.genfeed.test' } },
}));
vi.mock('@web-components/home/_footer', () => ({ default: () => null }));
describe('fashion camera loop', () => {
  it('passes only the audience and selected workflow to Genfeed', async () => {
    render(
      await FashionCameraLoop({
        searchParams: Promise.resolve({ utm_source: 'vincentshipsit' }),
      }),
    );
    const link = new URL(
      (
        screen.getByRole('link', {
          name: 'Use in Genfeed',
        }) as HTMLAnchorElement
      ).href,
    );
    expect(link.origin + link.pathname).toBe(
      'https://app.genfeed.test/onboarding/post-signup',
    );
    expect(Object.fromEntries(link.searchParams)).toEqual({
      template: 'fashion-camera-loop',
      utm_source: 'vincentshipsit',
      utm_campaign: 'fashion-camera-loop',
      utm_medium: 'video',
      utm_content: 'fashion-camera-loop',
    });
    expect(
      screen.getByRole('link', { name: 'Test two moves' }).getAttribute('href'),
    ).toContain('template=camera-motion-test');
    expect(screen.getAllByRole('listitem')).toHaveLength(9);
  });
});
