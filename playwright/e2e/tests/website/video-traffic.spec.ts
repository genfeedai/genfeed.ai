import { expect, test } from '../../fixtures/website.fixture';

/** Website specs must not download the production clips by accident. */
for (const path of ['/', '/@genfeedai']) {
  test(`${path} downloads no video in a test that does not need one`, async ({
    page,
  }) => {
    const videos: string[] = [];
    page.on('response', (response) => {
      if (response.headers()['content-type']?.startsWith('video/')) {
        videos.push(response.url().split('?')[0]);
      }
    });
    await page.goto(path, { waitUntil: 'load' });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForLoadState('networkidle');

    expect(videos).toEqual([]);
  });
}
