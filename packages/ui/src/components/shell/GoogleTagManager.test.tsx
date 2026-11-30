import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GoogleTagManager from './GoogleTagManager';

const mocks = vi.hoisted(() => ({ isSaaS: vi.fn() }));

vi.mock('@genfeedai/config/deployment', () => ({ isSaaS: mocks.isSaaS }));

describe('GoogleTagManager', () => {
  beforeEach(() => {
    mocks.isSaaS.mockReturnValue(true);
  });

  it('renders the noscript iframe for the container on Cloud', () => {
    const markup = renderToStaticMarkup(
      <GoogleTagManager containerId="GTM-ABC123" />,
    );

    expect(markup).toContain(
      '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-ABC123" height="0" width="0"',
    );
  });

  it('renders nothing on self-hosted and desktop builds', () => {
    mocks.isSaaS.mockReturnValue(false);

    expect(
      renderToStaticMarkup(<GoogleTagManager containerId="GTM-ABC123" />),
    ).toBe('');
  });
});
