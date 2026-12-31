import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type GeneratedMedia,
  handleGeneratedMediaMessage,
  openGeneratedMedia,
} from '~services/generated-media-message';

describe('openGeneratedMedia', () => {
  let tabs: unknown[];
  let downloads: unknown[];

  const original = { downloads: chrome.downloads, tabs: chrome.tabs };

  beforeEach(() => {
    tabs = [];
    downloads = [];
    Object.assign(chrome, {
      downloads: {
        download: async (options: unknown) => downloads.push(options),
      },
      tabs: { create: async (options: unknown) => tabs.push(options) },
    });
  });

  afterEach(() => {
    Object.assign(chrome, original);
  });

  it('opens a link in a tab', async () => {
    await openGeneratedMedia({ url: 'https://cdn.example/v.mp4' });

    expect(tabs).toEqual([{ url: 'https://cdn.example/v.mp4' }]);
    expect(downloads).toEqual([]);
  });

  it('downloads a file under its own name', async () => {
    await openGeneratedMedia({
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      filename: 'genfeed-image.png',
    });

    expect(downloads).toEqual([
      {
        filename: 'genfeed-image.png',
        url: 'data:image/png;base64,iVBORw0KGgo=',
      },
    ]);
    expect(tabs).toEqual([]);
  });

  it.each([
    { url: 'javascript:alert(1)' },
    { dataUrl: 'https://cdn.example/a.png', filename: 'a.png' },
  ])('refuses %o', async (media) => {
    await expect(openGeneratedMedia(media)).rejects.toThrow();
    expect([...tabs, ...downloads]).toEqual([]);
  });

  it('tells the page whether it worked, and leaves other messages alone', async () => {
    const answer = (media: GeneratedMedia) =>
      new Promise((resolve) => {
        handleGeneratedMediaMessage(
          { event: 'openGeneratedMedia', media },
          resolve,
        );
      });

    expect(await answer({ url: 'https://cdn.example/v.mp4' })).toEqual({
      success: true,
    });
    expect(await answer({ url: 'http://cdn.example/v.mp4' })).toMatchObject({
      success: false,
    });
    expect(handleGeneratedMediaMessage({ event: 'checkAuth' }, () => {})).toBe(
      false,
    );
  });
});
