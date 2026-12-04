import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * These pages render on the server. Each used to be a client component only
 * to run the entrance animation, which shipped its whole tree as JavaScript
 * and hydrated it before the page answered a tap. The animation now lives in
 * the `MarketingEntrance` client island and interactive pieces in their own
 * islands; a `'use client'` creeping back into one of these files silently
 * undoes that for the whole page.
 */
const SERVER_RENDERED_PAGES = [
  '../../packages/agent/src/components/SafeMarkdown.tsx',
  'src/components/footers/SiteFooter.tsx',
  'app/creator-profile/[handle]/(showcase)/articles/[slug]/article-detail.tsx',
  'app/(public)/community/articles/articles-list.tsx',
  'app/(public)/about/about-content.tsx',
  'app/(public)/affiliates/affiliates-content.tsx',
  'app/(public)/agent-clients/agent-client-channel-content.tsx',
  'app/(public)/agent-clients/agent-client-content.tsx',
  'app/(public)/agent/agent-content.tsx',
  'app/(public)/benchmark/benchmark-content.tsx',
  'app/(public)/brand-os/brand-os-content.tsx',
  'app/(public)/calendar/calendar-content.tsx',
  'app/(public)/changelog/content.tsx',
  'app/(public)/cloud/cloud-content.tsx',
  'app/(public)/community/page.tsx',
  'app/(public)/desktop/desktop-content.tsx',
  'app/(public)/developers/developers-content.tsx',
  'app/(public)/experts/experts-content.tsx',
  'app/(public)/faq/faq-content.tsx',
  'app/(public)/features/features-page.tsx',
  'app/(public)/hire-agents/hire-agents-content.tsx',
  'app/(public)/integrations/integrations-content.tsx',
  'app/(public)/mcp/mcp-channel-content.tsx',
  'app/(public)/models/models-content.tsx',
  'app/(public)/pricing/pricing-content.tsx',
  'app/(public)/products/[slug]/app-product-content.tsx',
  'app/(public)/products/products-hub-content.tsx',
  'app/(public)/privacy/privacy-content.tsx',
  'app/(public)/research/research-content.tsx',
  'app/(public)/self-hosted/self-hosted-content.tsx',
  'app/(public)/skills/skills-content.tsx',
  'app/(public)/skills/success/skills-success-content.tsx',
  'app/(public)/terms/terms-page.tsx',
  'app/(public)/turbo/turbo-content.tsx',
  'app/(public)/tools/tools-content.tsx',
  'app/(public)/use-cases/use-cases-hub-content.tsx',
  'app/(public)/vs/vs-hub-content.tsx',
  'app/(x-player)/x/card/content.tsx',
  'app/creator-profile/[handle]/(showcase)/creator-view.tsx',
  'app/creator-profile/[handle]/(showcase)/layout.tsx',
  'app/creator-profile/[handle]/(showcase)/posts/[id]/page.tsx',
  'app/creator-profile/[handle]/invite/[token]/layout.tsx',
  'src/components/PageLayout.tsx',
  'src/components/creator/CreatorProfileLayout.tsx',
  'src/components/creator/CreatorHeader.tsx',
  'src/components/content/NeuralGrid.tsx',
  'src/components/content/PublicListPage.tsx',
  'src/components/landing/ServiceLandingPage.tsx',
  'src/components/creator/CreatorAccounts.tsx',
  'src/page-modules/posts/[id]/ingredient-posts.tsx',
  'src/page-modules/posts/ingredients/posts-ingredients-list.tsx',
];

/**
 * Client islands that call an API, copy text, or show a lab only after the
 * visitor acts. Each loads that code on use; a static import puts it back on
 * the route's first load.
 */
const DEFERRED_IMPORTS: ReadonlyArray<readonly [string, RegExp]> = [
  // axios, the HTTP interceptors and the JSON:API models (~20 KB gzip).
  [
    'app/(public)/brand-os/brand-os-funnel.tsx',
    /from '@services\/external\/public\.service'/,
  ],
  [
    'app/(public)/tools/youtube-clipper/youtube-clipper-content.tsx',
    /from '@services\/external\/public\.service'/,
  ],
  [
    'app/(public)/tools/youtube-outliers/youtube-outliers-content.tsx',
    /from '@services\/external\/public\.service'/,
  ],
  // The API services and the Better Auth client.
  [
    'app/(public)/tools/youtube-long-form/youtube-long-form-content.tsx',
    /from '@services\/(?:content|external)\/|from '@genfeedai\/hooks\/auth\//,
  ],
  // The clipboard service loads the toast library only after its write, so
  // every copy button (imported statically, inside the click) stays light.
  [
    '../../packages/services/core/clipboard.service.ts',
    /from '@services\/core\/notifications\.service'/,
  ],
  // The clipboard service brings the toast library through notifications.
  [
    'app/creator-profile/[handle]/(showcase)/articles/[slug]/article-content.tsx',
    /from '@services\/core\/clipboard\.service'|from '\.\/article-experience'/,
  ],
  [
    'src/components/creator/CopyLinkButton.tsx',
    /from '@services\/core\/clipboard\.service'/,
  ],
  // Radix Tooltip and Floating UI, on every page that renders a button.
  ['../../packages/ui/src/primitives/button.tsx', /from '\.\/tooltip'/],
];

function readSource(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

describe('server-rendered marketing pages', () => {
  it.each(SERVER_RENDERED_PAGES)('%s stays a server component', (path) => {
    // Multiline: a directive after a leading comment still counts.
    expect(readSource(path)).not.toMatch(/^\s*['"]use client['"]/m);
  });

  // The app's context providers bring its API service layer, pino and the
  // Sentry SDK with them. Profile tiles are read-only and read neither;
  // `ProfileMedia.test.tsx` renders them with no providers at all.
  it.each([
    'app/creator-profile/[handle]/(showcase)/layout.tsx',
    'app/creator-profile/[handle]/invite/[token]/layout.tsx',
  ])('keeps the public profile layout %s free of app providers', (path) => {
    expect(readSource(path)).not.toMatch(/@providers\//);
  });

  it.each(DEFERRED_IMPORTS)(
    '%s loads its on-demand code lazily',
    (path, staticImport) => {
      expect(readSource(path)).not.toMatch(staticImport);
    },
  );

  // The app's `Container` (section topbar, tabs, help popover) and its client
  // pagination, which reads totals only the app's client fetches record, so on
  // the website it could never link past page one.
  it('renders public lists without the app container or client pagination', () => {
    for (const path of [
      'app/(public)/community/articles/articles-list.tsx',
      'src/page-modules/posts/[id]/ingredient-posts.tsx',
      'src/page-modules/posts/ingredients/posts-ingredients-list.tsx',
    ]) {
      const source = readSource(path);
      expect(source).not.toContain('@ui/layout/container/Container');
      expect(source).not.toContain('AutoPagination');
    }
  });

  it('never sanitizes article HTML in the browser', () => {
    // The sanitizer (sanitize-html + htmlparser2) runs in article-detail on
    // the server; the client island only receives its output.
    expect(
      readSource(
        'app/creator-profile/[handle]/(showcase)/articles/[slug]/article-content.tsx',
      ),
    ).not.toContain('createMarkup');
    expect(
      readSource(
        'app/creator-profile/[handle]/(showcase)/articles/[slug]/article-detail.tsx',
      ),
    ).toContain('createMarkup(');
  });

  it('keeps GSAP ScrollTrigger out of marketing scroll-reveal entrances', () => {
    const entranceSource = readSource(
      '../../packages/hooks/ui/use-gsap-entrance/use-gsap-entrance.ts',
    );
    expect(entranceSource).not.toContain('gsap/ScrollTrigger');
    const entranceBody = entranceSource.slice(
      entranceSource.indexOf('export function useGsapEntrance'),
      entranceSource.indexOf('export function useGsapTimeline'),
    );
    expect(entranceBody).not.toMatch(/import\(['"]gsap/);
  });

  it('scopes Tailwind @source directives in app/styles.css to packages marketing actually renders', () => {
    const styles = readSource('app/styles.css');
    expect(styles).not.toMatch(
      /@source\s+["']\.\.\/\.\.\/\.\.\/packages\/workflows["'];/,
    );
    expect(styles).not.toMatch(
      /@source\s+["']\.\.\/\.\.\/\.\.\/packages\/contexts["'];/,
    );
    expect(styles).not.toMatch(
      /@source\s+["']\.\.\/\.\.\/\.\.\/packages\/hooks["'];/,
    );
    expect(styles).not.toMatch(
      /@source\s+["']\.\.\/\.\.\/\.\.\/packages\/auth-client["'];/,
    );
    expect(styles).not.toMatch(
      /@source\s+["']\.\.\/\.\.\/\.\.\/packages\/ui["'];/,
    );
    expect(styles).not.toMatch(
      /@source\s+["']\.\.\/\.\.\/\.\.\/packages\/agent["'];/,
    );
  });
});
