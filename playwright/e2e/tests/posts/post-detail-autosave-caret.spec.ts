import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { testPosts } from '../../fixtures/test-data.fixture';
import { PostsPage } from '../../pages/posts.page';

/**
 * Typing into the title and the body of /publishing/posts/[id] across an
 * auto-save keeps the caret and the text. The save used to come back and
 * rewrite the controlled title and the editor with the server's copy, which
 * trimmed the title, dropped what was typed while the request ran and threw
 * the caret to the end.
 *
 * All API calls are mocked. Each PATCH is held until the test releases it and
 * answers with the trimmed title, like the API.
 */
test.describe('Post detail auto-save caret', () => {
  const post = { ...testPosts[0], platform: 'instagram' };
  const label = 'Launch day title';
  const description = '<p>First line of the draft</p><p>Second line.</p>';

  test('keeps caret and text when an auto-save lands mid-typing', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });

    const saved = { description, label };
    const received: Array<Record<string, unknown>> = [];
    const gates: Array<() => void> = [];
    let answered = 0;

    // Lets the oldest held save answer and waits until the page has taken the
    // response in (the PATCH response, then two frames for React to render).
    const answerSave = async (): Promise<void> => {
      const target = answered + 1;
      await expect.poll(() => gates.length, { timeout: 15_000 }).toBe(target);
      const response = page.waitForResponse(
        (candidate) => candidate.request().method() === 'PATCH',
      );
      gates[target - 1]?.();
      await response;
      await expect.poll(() => answered, { timeout: 10_000 }).toBe(target);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      );
    };

    await page.route(
      `**/api.genfeed.ai/**/posts/${post.id}**`,
      async (route) => {
        const method = route.request().method();
        if (method === 'PATCH') {
          const body = route.request().postDataJSON() as {
            data?: { attributes?: Record<string, unknown> };
          } & Record<string, unknown>;
          const sent = body.data?.attributes ?? body;
          received.push(sent);
          if (typeof sent.label === 'string') saved.label = sent.label.trim();
          if (typeof sent.description === 'string') {
            saved.description = sent.description;
          }
          await new Promise<void>((resolve) => gates.push(resolve));
        } else if (method !== 'GET') {
          await route.abort();
          return;
        }
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                category: post.category,
                createdAt: new Date().toISOString(),
                description: saved.description,
                label: saved.label,
                platform: post.platform,
                scheduledDate: null,
                status: post.status,
                totalComments: 0,
                totalLikes: 0,
                totalViews: 0,
                updatedAt: new Date().toISOString(),
              },
              id: post.id,
              type: 'posts',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
        if (method === 'PATCH') answered += 1;
      },
    );

    await new PostsPage(page).gotoPostDetail(post.id);

    const title = page.locator('input[name="postTitle"]');
    const editor = page.locator('.ProseMirror').first();
    await expect(title).toHaveValue(label);
    await expect(editor).toContainText('First line of the draft');

    const caretOf = (input: typeof title) =>
      input.evaluate((el: HTMLInputElement) => el.selectionStart);

    // Title: caret after "Launch", type, and let the save start.
    await title.click();
    await title.evaluate((el: HTMLInputElement) => el.setSelectionRange(6, 6));
    await page.keyboard.type('AB');
    await expect.poll(() => gates.length, { timeout: 15_000 }).toBe(1);

    // The request is in flight: keep typing at the same spot, then let it land.
    await page.keyboard.type('CD');
    await answerSave();
    await expect(title).toHaveValue('LaunchABCD day title');
    expect(await caretOf(title)).toBe('LaunchABCD'.length);

    // Typing on after the response carries on from the caret.
    await page.keyboard.type('EF');
    await expect(title).toHaveValue('LaunchABCDEF day title');
    await answerSave();
    await expect(title).toHaveValue('LaunchABCDEF day title');
    expect(await caretOf(title)).toBe('LaunchABCDEF'.length);

    // The API trims the title it saves; the space typed after it stays.
    await title.evaluate((el: HTMLInputElement) =>
      el.setSelectionRange(el.value.length, el.value.length),
    );
    await page.keyboard.type('Z ');
    await answerSave();
    expect(saved.label).toBe('LaunchABCDEF day titleZ');
    await expect(title).toHaveValue('LaunchABCDEF day titleZ ');

    // Body: the same in the editor.
    // Click right after "First", as a person would.
    const spot = await editor
      .locator('p')
      .first()
      .evaluate((paragraph) => {
        const text = paragraph.firstChild;
        if (!text) throw new Error('editor paragraph missing');
        paragraph.scrollIntoView({ block: 'center' });
        const range = document.createRange();
        range.setStart(text, 'First'.length);
        range.collapse(true);
        const caretBox = range.getBoundingClientRect();
        const box = paragraph.getBoundingClientRect();
        return {
          x: caretBox.left - box.left,
          y: caretBox.top + caretBox.height / 2 - box.top,
        };
      });
    // The editor puts its own selection back 20 ms after it first gets focus. On
    // a slow machine that can undo the click, so type only once the editor
    // itself has the caret there. A second click finds it already focused.
    await expect(async () => {
      await editor.locator('p').first().click({ position: spot });
      await expect
        .poll(
          () =>
            editor.evaluate(
              (el) =>
                (
                  el as HTMLElement & {
                    editor?: { state: { selection: { from: number } } };
                  }
                ).editor?.state.selection.from,
            ),
          { timeout: 1_000 },
        )
        .toBe('First'.length + 1);
    }).toPass({ timeout: 15_000 });
    await page.keyboard.type('12');
    await expect.poll(() => gates.length, { timeout: 15_000 }).toBe(4);
    await page.keyboard.type('34');
    await answerSave();
    await page.keyboard.type('56');

    await expect(editor.locator('p').first()).toHaveText(
      'First123456 line of the draft',
    );
    await expect(editor.locator('p').nth(1)).toHaveText('Second line.');
    const caret = await page.evaluate(() => {
      const selection = window.getSelection();
      return {
        offset: selection?.anchorOffset ?? -1,
        text: selection?.anchorNode?.textContent ?? '',
      };
    });
    expect(caret.text).toBe('First123456 line of the draft');
    expect(caret.offset).toBe('First123456'.length);
    expect(received.length).toBeGreaterThanOrEqual(4);
  });
});
