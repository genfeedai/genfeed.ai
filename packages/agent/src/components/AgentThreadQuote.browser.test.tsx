import { AgentThreadQuote } from '@genfeedai/agent/components/AgentThreadQuote';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { beforeEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

vi.mock('next-intl', () => ({ useTranslations: () => () => 'Quote' }));

const quoteButton = page.getByRole('button', { name: 'Quote' });

function renderThread(isReadOnly = false) {
  return render(
    <AgentThreadQuote isReadOnly={isReadOnly}>
      <div data-message-role="assistant">
        <table>
          <tbody>
            <tr>
              <td>Publishing</td>
              <td>Ten failed posts</td>
            </tr>
          </tbody>
        </table>
        <p>Fix publishing first.</p>
      </div>
      <p>Outside any message</p>
    </AgentThreadQuote>,
  );
}

beforeEach(() => {
  window.getSelection()?.removeAllRanges();
  useAgentChatStore.setState({ composerSeed: null });
});

it('quotes a whole table row after a double click', async () => {
  await renderThread();
  await userEvent.dblClick(page.getByText('Ten failed posts'));
  await quoteButton.click();

  const seed = useAgentChatStore.getState().composerSeed;
  expect(seed).toMatchObject({ isQuote: true });
  expect(seed?.content.split(/\s*\t\s*/)).toEqual([
    'Publishing',
    'Ten failed posts',
  ]);
  await expect.element(quoteButton).not.toBeInTheDocument();
});

it('quotes only the words that are selected', async () => {
  await renderThread();
  const text = page.getByText('Fix publishing first.').element().firstChild;
  if (!text) throw new Error('Missing text');
  window.getSelection()?.setBaseAndExtent(text, 4, text, 14);
  await quoteButton.click();

  expect(useAgentChatStore.getState().composerSeed?.content).toBe('publishing');
});

it('offers no quote outside a message or in an archived thread', async () => {
  const view = await renderThread();
  await userEvent.dblClick(page.getByText('Outside any message'));
  await expect.element(quoteButton).not.toBeInTheDocument();

  await view.unmount();
  await renderThread(true);
  await userEvent.dblClick(page.getByText('Fix publishing first.'));
  await expect.element(quoteButton).not.toBeInTheDocument();
});
