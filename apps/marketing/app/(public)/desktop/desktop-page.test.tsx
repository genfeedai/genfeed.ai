import { DesktopOs } from '@genfeedai/contracts';
import DesktopContent from '@public/desktop/desktop-content';
import DesktopMacDownloadCard, {
  detectClientDesktopOs,
} from '@public/desktop/desktop-mac-download-card';
import DesktopPage, {
  dynamic,
  generateMetadata,
  revalidate,
} from '@public/desktop/page';
import DownloadPage from '@public/download/page';
import { act, render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import type { ReactNode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getBuild, permanentRedirect } = vi.hoisted(() => ({
  getBuild: vi.fn(),
  permanentRedirect: vi.fn(),
}));

vi.mock('@data/desktop-release.data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@data/desktop-release.data')>()),
  getLatestDesktopBuild: getBuild,
}));
vi.mock('next/navigation', () => ({ permanentRedirect }));
vi.mock('@web-components/MarketingEntrance', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    description,
    heroActions,
    heroDetails,
    title,
  }: {
    children: ReactNode;
    description: ReactNode;
    heroActions: ReactNode;
    heroDetails: ReactNode;
    title: ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      <p>{description}</p>
      {heroActions}
      {heroDetails}
      {children}
    </main>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  getBuild.mockResolvedValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('Desktop product landing', () => {
  it('stays statically cacheable with 5-minute ISR revalidation', () => {
    expect(dynamic).toBe('force-static');
    expect(revalidate).toBe(300);
  });

  it('uses one permanent landing alias without resolving a release', () => {
    DownloadPage();
    expect(permanentRedirect).toHaveBeenCalledExactlyOnceWith('/desktop');
    expect(getBuild).not.toHaveBeenCalled();
  });

  it('renders the current validated release without reading request headers', async () => {
    const downloadUrl =
      'https://github.com/genfeedai/genfeed.ai/releases/download/desktop-v0.2.0/Genfeed-0.2.0-arm64.dmg';
    getBuild.mockResolvedValue({
      downloadUrl,
      fileSizeBytes: 104857600,
      version: '0.2.0',
    });
    render(await DesktopPage());
    expect(
      screen.getByRole('link', { name: /Download for macOS/ }),
    ).toHaveAttribute('href', downloadUrl);
    expect(
      screen.getByRole('link', { name: /Download \.dmg/ }),
    ).toHaveAttribute('href', downloadUrl);
    expect(screen.getAllByText(/macOS 13 Ventura or later/)).toHaveLength(1);
    expect(getBuild).toHaveBeenCalledOnce();
  });

  it('shows no download and no coming-soon placeholder when there is no published build', async () => {
    render(await DesktopPage());
    expect(
      screen.queryByRole('link', { name: /Download/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Use it in the browser' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/brew install/)).not.toBeInTheDocument();
  });

  it('does not offer an invented Windows release', () => {
    render(
      <DesktopContent
        detectedOs={DesktopOs.WINDOWS}
        downloadUrl={null}
        fileSize={null}
        version={null}
      />,
    );
    expect(screen.queryByText(/windows/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();
  });

  it('hydrates static HTML without mismatch and highlights the macOS card on macOS clients', async () => {
    const downloadUrl =
      'https://github.com/genfeedai/genfeed.ai/releases/download/desktop-v0.2.0/Genfeed-0.2.0-arm64.dmg';
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
    );
    const tree = (
      <DesktopMacDownloadCard
        downloadUrl={downloadUrl}
        fileSize="105 MB"
        requirement="macOS 13 Ventura or later · Apple Silicon"
      />
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree);
    document.body.append(container);

    // Server HTML uses the OS-neutral fallback (no macOS highlight surface).
    expect(container.firstElementChild?.classList.contains('bg-card')).toBe(
      false,
    );

    const onRecoverableError = vi.fn();
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, tree, { onRecoverableError });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.firstElementChild?.classList.contains('bg-card')).toBe(
      true,
    );

    await act(async () => root.unmount());
  });

  it('points canonical and sharing metadata at the product landing', async () => {
    const parent = Promise.resolve({ openGraph: null }) as ResolvingMetadata;
    const metadata = await generateMetadata({}, parent);
    expect(metadata.alternates?.canonical).toBe('https://genfeed.ai/desktop');
    expect(metadata.openGraph?.url).toBe('https://genfeed.ai/desktop');
    expect(metadata.openGraph?.images).toEqual([
      expect.objectContaining({
        url: 'https://genfeed.ai/og/download?v=giants-1',
      }),
    ]);
  });
});

describe('detectClientDesktopOs', () => {
  it('trusts userAgentData.platform over userAgent', () => {
    expect(
      detectClientDesktopOs({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        userAgentData: { platform: 'macOS' },
      }),
    ).toBe(DesktopOs.MAC_OS);

    expect(
      detectClientDesktopOs({
        userAgentData: { platform: 'Windows' },
      }),
    ).toBe(DesktopOs.WINDOWS);
  });

  it('treats every other hinted platform as unsupported', () => {
    for (const platform of ['Linux', 'Android', 'Chrome OS', 'Unknown']) {
      expect(detectClientDesktopOs({ userAgentData: { platform } })).toBe(
        DesktopOs.OTHER,
      );
    }
  });

  it('falls back to userAgent when userAgentData is absent', () => {
    expect(
      detectClientDesktopOs({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
      }),
    ).toBe(DesktopOs.MAC_OS);

    expect(
      detectClientDesktopOs({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:130.0) Gecko/20100101 Firefox/130.0',
      }),
    ).toBe(DesktopOs.WINDOWS);
  });

  it('does not read iOS as macOS', () => {
    expect(
      detectClientDesktopOs({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      }),
    ).toBe(DesktopOs.OTHER);
  });

  it('reports unsupported rather than guessing when nothing matches', () => {
    expect(detectClientDesktopOs({})).toBe(DesktopOs.OTHER);
    expect(detectClientDesktopOs({ userAgent: 'curl/8.7.1' })).toBe(
      DesktopOs.OTHER,
    );
    expect(detectClientDesktopOs(undefined)).toBe(DesktopOs.OTHER);
  });
});
