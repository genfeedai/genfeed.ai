import {
  SEO_DESCRIPTION_MAX_LENGTH,
  SEO_DESCRIPTION_MIN_LENGTH,
} from '@data/seo-copy';
import { describe, expect, it } from 'vitest';
import {
  releaseDescription,
  releaseNotes,
  releaseSummary,
} from './release-notes';

describe('release notes', () => {
  it('drops the linked version heading the row already shows', () => {
    const notes = releaseNotes(
      '\n## [0.1.76](https://github.com/genfeedai/genfeed.ai/releases/tag/v0.1.76) - 2026-09-25\n\n### Features\n\n- **app:** palette\n',
      'v0.1.76',
    );
    expect(notes.startsWith('### Features')).toBe(true);
    expect(notes).not.toContain('0.1.76');
  });

  it('drops a plain version heading and keeps the rest', () => {
    const notes = releaseNotes(
      '## v0.1.2\n\nPromotes staging.\n\n### Highlights\n\n- billing\n',
      'v0.1.2',
    );
    expect(notes.startsWith('Promotes staging.')).toBe(true);
    expect(releaseSummary(notes)).toBe('Highlights');
  });

  it('keeps a dated linked heading that does not match the release tag', () => {
    const notes = releaseNotes(
      '\n## [Migration guide](https://github.com/genfeedai/genfeed.ai/releases/tag/v0.1.76) - 2026-09-25\n\n### Features\n\n- **app:** palette\n',
      'v0.1.76',
    );
    expect(notes.startsWith('## [Migration guide]')).toBe(true);
    expect(notes).toContain('2026-09-25');
  });

  it('keeps older changelog headings and counts their items', () => {
    const notes = releaseNotes(
      "## What's Changed\n* fix(api): scope the lookup by @VincentShipsIt in https://github.com/genfeedai/genfeed.ai/pull/1\n* fix(app): align the row\n",
      'v0.1.64',
    );
    expect(notes.startsWith("## What's Changed")).toBe(true);
    expect(releaseSummary(notes)).toBe('2 changes');
  });

  it('summarizes the first three sections', () => {
    expect(
      releaseSummary(
        '### Features\n\n- one\n\n### Fixes\n\n- two\n\n### Performance\n\n- three\n\n### Internal\n\n- four\n',
      ),
    ).toBe('Features · Fixes · Performance · +1');
  });

  it.each([
    ['Features', 'v0.2.27', 'November 7, 2026'],
    ['Features · Fixes · Performance · +4', 'v0.3.10', 'November 29, 2026'],
    ['3 changes', 'desktop-v0.1.1', 'October 23, 2026'],
    ['', 'v0.2.16', 'October 12, 2026'],
  ])(
    'keeps the description of a release with summary "%s" in the SEO budget',
    (summary, tag, date) => {
      const description = releaseDescription(tag, date, summary);
      expect(description.length, description).toBeGreaterThanOrEqual(
        SEO_DESCRIPTION_MIN_LENGTH,
      );
      expect(description.length, description).toBeLessThanOrEqual(
        SEO_DESCRIPTION_MAX_LENGTH,
      );
      expect(description).toContain(`Genfeed ${tag} on ${date}`);
    },
  );
});
