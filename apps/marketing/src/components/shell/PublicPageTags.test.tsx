import GoogleTagManager from '@ui/shell/GoogleTagManager';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import PublicPageTags from './PublicPageTags';

const pathname = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: pathname }));
vi.mock('@genfeedai/config/deployment', () => ({ isSaaS: () => true }));

describe('marketing tag manager', () => {
  it.each(['/christmas', '/de/christmas/parents'])(
    'includes tags on %s',
    (path) => {
      pathname.mockReturnValue(path);
      expect(
        renderToStaticMarkup(
          <PublicPageTags>
            <GoogleTagManager containerId="GTM-ABC123" />
          </PublicPageTags>,
        ),
      ).toContain('googletagmanager.com');
    },
  );

  it.each([
    null,
    '/christmas/thanks',
    '/es/christmas/film/key',
    '/fr/christmas/photos/key',
    '/@team/invite/key',
    '/@team/articles/launch/preview',
  ])('omits the container and its noscript fallback on %s', (path) => {
    pathname.mockReturnValue(path);
    expect(
      renderToStaticMarkup(
        <PublicPageTags>
          <GoogleTagManager containerId="GTM-ABC123" />
        </PublicPageTags>,
      ),
    ).toBe('');
  });
});
