import { test as base } from '@playwright/test';

/** A clip file, or the website's redirect to one (`/media/<id>/video`). */
const VIDEO_REQUEST_PATTERN =
  /(?:\.(?:mp4|webm)|\/media\/[^/?#]+\/video)(?:[?#]|$)/;

interface WebsiteFixtureOptions {
  /** Downloads the real clips. Only for a test that reads or plays one. */
  hasRealVideos: boolean;
}

/**
 * Website specs open pages that carry real public videos from the production
 * CDN. Each test starts with an empty browser cache, so a run downloaded about
 * 4 GB of clips that nothing looked at. Video requests are refused unless a
 * test asks for them; the page still lays out every tile and poster.
 */
export const test = base.extend<WebsiteFixtureOptions>({
  context: async ({ context, hasRealVideos }, use) => {
    if (!hasRealVideos) {
      await context.route(VIDEO_REQUEST_PATTERN, (route) => route.abort());
    }
    await use(context);
  },
  hasRealVideos: [false, { option: true }],
});

export { expect, type Locator, type Page } from '@playwright/test';
