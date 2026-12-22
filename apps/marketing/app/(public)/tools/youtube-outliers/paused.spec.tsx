import { FREE_PUBLIC_TOOLS } from '@data/llms-text.data';
import { getToolRelatedLinks } from '@data/related-links.data';
import { IS_YOUTUBE_OUTLIERS_PAUSED } from '@genfeedai/contracts';
import { SITE_DIRECTORY } from '@public/sitemap/sitemap-content';
import ToolsContent from '@public/tools/tools-content';
import YoutubeOutliersPage from '@public/tools/youtube-outliers/page';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

const PATH = '/tools/youtube-outliers';

describe.runIf(IS_YOUTUBE_OUTLIERS_PAUSED)('paused outlier finder', () => {
  it('shows a notice, no tool form and links to the other tools', () => {
    const { container } = render(<YoutubeOutliersPage />);

    expect(screen.getByText(/This tool is paused for now/)).toBeInTheDocument();
    expect(
      screen.queryByRole('textbox', { name: /YouTube channel/ }),
    ).toBeNull();
    expect(
      container.querySelector('a[href="/tools/youtube-clipper"]'),
    ).not.toBeNull();
  });

  it('is not offered on the tools page, in the directory, related links or llms text', () => {
    const { container } = render(<ToolsContent />);

    expect(container.querySelector(`a[href="${PATH}"]`)).toBeNull();
    expect(container.textContent).not.toMatch(/breakout|outlier/i);
    expect(
      SITE_DIRECTORY.flatMap(({ links }) => links.map(({ href }) => href)),
    ).not.toContain(PATH);
    expect(
      getToolRelatedLinks('/tools/youtube-clipper').map(({ href }) => href),
    ).not.toContain(PATH);
    expect(FREE_PUBLIC_TOOLS.map(({ path }) => path)).not.toContain(PATH);
  });
});
