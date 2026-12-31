import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyStorePackage } from '../../scripts/verify-store-package.mjs';

/** Badges the pages it is told to, and fills a reply without sending it. */
const contentScript = (badgedHosts: RegExp) => `
  chrome.runtime.sendMessage({ type: 'PLATFORM_DETECTED' });
  if (${badgedHosts}.test(location.hostname)) {
    const badge = document.createElement('i');
    badge.setAttribute('data-genfeed-outlier-key', 'post');
    document.body.append(badge);
  }
  chrome.runtime.onMessage.addListener(({ content }, _sender, answer) => {
    document.querySelector('[contenteditable]').textContent = content;
    answer({ success: true });
  });
`;

const packages: string[] = [];

function packageWith(script: string): string {
  const root = mkdtempSync(join(tmpdir(), 'store-package-'));
  packages.push(root);
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify({ content_scripts: [{ js: ['content.js'] }] }),
  );
  writeFileSync(join(root, 'content.js'), script);
  return root;
}

describe('store package check', () => {
  afterEach(() => {
    for (const root of packages.splice(0)) rmSync(root, { recursive: true });
  });

  it('passes a package that leaves YouTube alone and keeps the rest', async () => {
    const root = packageWith(contentScript(/x\.com|instagram|tiktok/));

    expect(await verifyStorePackage(root)).toEqual([]);
  });

  it('refuses a package that reads or scores YouTube videos', async () => {
    const root = packageWith(`
      ${contentScript(/./)}
      document.querySelectorAll('yt-lockup-view-model');
    `);

    expect(await verifyStorePackage(root)).toEqual([
      'youtubeChannel: shows 1 outlier badges',
      'youtubeChannel: reads the video tiles: querySelectorAll(yt-lockup-view-model)',
    ]);
  });

  it('refuses a package that sends a reply itself', async () => {
    const root = packageWith(`
      ${contentScript(/x\.com|instagram|tiktok/)}
      chrome.runtime.onMessage.addListener(() => {
        document.querySelector('#submit-button button, [data-testid="tweetButtonInline"]').click();
      });
    `);

    expect(await verifyStorePackage(root)).toEqual([
      'youtubeComment: pressed a button on the page',
      'xReply: pressed a button on the page',
    ]);
  });
});
